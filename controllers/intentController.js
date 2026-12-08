const IntentLog = require("../models/intentLog");
const ExpressError = require("../utils/ExpressError");
const { parseIntent } = require("../services/intentParser");
const { buildWorkflowPlan } = require("../services/workflowPlanner");
const { executeWorkflow } = require("../services/workflowExecutor");

function buildHistoryScope(req) {
  if (req.user) {
    return {
      $or: [
        { user: req.user._id },
        ...(req.sessionID ? [{ sessionId: req.sessionID }] : []),
      ],
    };
  }
  if (req.sessionID) {
    return { sessionId: req.sessionID };
  }
  return { _id: null };
}

function stripInternalContext(execution) {
  const { nextContext, ...publicExecution } = execution;
  return publicExecution;
}

// ---------- SSR Controllers ----------

exports.renderWorkspace = async (req, res) => {
  const initialPrompt = req.query.q || req.query.prompt || "";
  const recentLogs = await IntentLog.find(buildHistoryScope(req))
    .sort({ createdAt: -1 })
    .limit(6)
    .lean();

  let initialExecution = null;
  if (initialPrompt && String(initialPrompt).trim()) {
    const cleanPrompt = String(initialPrompt).trim();
    const convCtx = req.session?.intentContext || null;
    const selectedListingId =
      req.query.selectedListingId && /^[a-f0-9]{24}$/i.test(req.query.selectedListingId)
        ? req.query.selectedListingId
        : null;
    const parsed = await parseIntent(cleanPrompt, convCtx, { selectedListingId });
    const fullExecution = await executeWorkflow({
      parsedIntent: parsed,
      rawPrompt: cleanPrompt,
      user: req.user || null,
      sessionId: req.sessionID || "",
      confirmed: false,
      conversationContext: convCtx,
    });
    if (req.session && fullExecution.nextContext) {
      req.session.intentContext = fullExecution.nextContext;
    }
    if (req.session && fullExecution.executionResult?.listingDraft) {
      req.session.listingDraft = fullExecution.executionResult.listingDraft;
    }
    if (req.session && fullExecution.executionResult?.intendedDestination) {
      req.session.returnTo = fullExecution.executionResult.intendedDestination;
    }
    initialExecution = stripInternalContext(fullExecution);
  }

  res.render("intent/workspace.ejs", {
    initialPrompt: String(initialPrompt),
    initialExecution,
    recentLogs,
    hasContext: Boolean(req.session?.intentContext?.lastListingIds?.length),
    intentContext: req.session?.intentContext || null,
  });
};

exports.renderHistory = async (req, res) => {
  const logs = await IntentLog.find(buildHistoryScope(req))
    .sort({ createdAt: -1 })
    .limit(30)
    .lean();

  res.render("intent/history.ejs", { logs });
};

// ---------- JSON API Controllers ----------

exports.apiParseIntent = async (req, res) => {
  const prompt = req.body?.prompt ? String(req.body.prompt).trim() : "";
  if (!prompt) {
    throw new ExpressError(400, "Intent prompt is required");
  }

  if (req.body?.resetContext && req.session) {
    delete req.session.intentContext;
  }

  const selectedListingId =
    req.body?.selectedListingId || req.body?.listingId || null;
  const convCtx = req.session?.intentContext || null;
  const parsed = await parseIntent(prompt, convCtx, {
    forceDeterministic: Boolean(req.body?.forceDeterministic),
    selectedListingId:
      selectedListingId && /^[a-f0-9]{24}$/i.test(selectedListingId)
        ? selectedListingId
        : null,
  });
  const workflowPlan = buildWorkflowPlan(parsed);

  res.json({
    ok: true,
    rawPrompt: prompt,
    objective: parsed.objective,
    parserSource: parsed.parserSource,
    llmInfo: parsed.llmInfo || null,
    dateResolution: parsed.dateResolution || null,
    parsed,
    workflowPlan,
  });
};

exports.apiExecuteIntent = async (req, res) => {
  const prompt = req.body?.prompt ? String(req.body.prompt).trim() : "";
  if (!prompt) {
    throw new ExpressError(400, "Intent prompt is required");
  }

  if (req.body?.resetContext && req.session) {
    delete req.session.intentContext;
  }

  const explicitConfirmed =
    typeof req.body?.confirmed === "boolean" ? req.body.confirmed : undefined;
  const confirmed = Boolean(req.body?.confirmed);
  const rawSelId = req.body?.selectedListingId || req.body?.listingId || null;
  const selectedListingId =
    rawSelId && /^[a-f0-9]{24}$/i.test(rawSelId) ? rawSelId : null;

  const convCtx = req.session?.intentContext || null;
  const parsed = await parseIntent(prompt, convCtx, {
    forceDeterministic: Boolean(req.body?.forceDeterministic),
    selectedListingId,
  });

  if (selectedListingId) {
    parsed.actions = (parsed.actions || []).map((a) => ({
      ...a,
      parameters: {
        ...a.parameters,
        ...( ["SAVE_PROPERTY", "UNSAVE_PROPERTY", "VIEW_PROPERTY", "SHOW_BOOKING_SUMMARY", "BOOK_STAY", "DELETE_LISTING", "UPDATE_LISTING"].includes(a.action)
          ? { listingId: selectedListingId, requiresExplicitSelection: false }
          : {}),
      },
    }));
    parsed.params = { ...parsed.params, listingId: selectedListingId };
  }

  const fullExecution = await executeWorkflow({
    parsedIntent: parsed,
    rawPrompt: prompt,
    user: req.user || null,
    sessionId: req.sessionID || "",
    confirmed,
    explicitConfirmed,
    conversationContext: convCtx,
  });

  if (req.session && fullExecution.nextContext) {
    req.session.intentContext = fullExecution.nextContext;
  }
  if (req.session && fullExecution.executionResult?.listingDraft) {
    req.session.listingDraft = fullExecution.executionResult.listingDraft;
  }
  if (req.session && fullExecution.executionResult?.intendedDestination) {
    req.session.returnTo = fullExecution.executionResult.intendedDestination;
  }

  res.json({
    ok: true,
    ...stripInternalContext(fullExecution),
  });
};

exports.apiClearContext = (req, res) => {
  if (req.session) {
    delete req.session.intentContext;
  }
  res.json({ ok: true, cleared: true });
};

exports.apiGetHistory = async (req, res) => {
  const limit = Math.min(50, Math.max(1, Number(req.query.limit) || 20));
  const logs = await IntentLog.find(buildHistoryScope(req))
    .sort({ createdAt: -1 })
    .limit(limit)
    .lean();

  res.json({
    ok: true,
    count: logs.length,
    logs,
  });
};
