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
    const parsed = await parseIntent(cleanPrompt);
    initialExecution = await executeWorkflow({
      parsedIntent: parsed,
      rawPrompt: cleanPrompt,
      user: req.user || null,
      sessionId: req.sessionID || "",
      confirmed: false,
    });
  }

  res.render("intent/workspace.ejs", {
    initialPrompt: String(initialPrompt),
    initialExecution,
    recentLogs,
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

  const parsed = await parseIntent(prompt);
  const workflowPlan = buildWorkflowPlan(parsed);

  res.json({
    ok: true,
    rawPrompt: prompt,
    parsed,
    workflowPlan,
  });
};

exports.apiExecuteIntent = async (req, res) => {
  const prompt = req.body?.prompt ? String(req.body.prompt).trim() : "";
  if (!prompt) {
    throw new ExpressError(400, "Intent prompt is required");
  }

  const confirmed = Boolean(req.body?.confirmed);
  const parsed = await parseIntent(prompt);

  if (req.body?.listingId && /^[a-f0-9]{24}$/i.test(req.body.listingId)) {
    parsed.params = { ...parsed.params, listingId: req.body.listingId };
  }

  const execution = await executeWorkflow({
    parsedIntent: parsed,
    rawPrompt: prompt,
    user: req.user || null,
    sessionId: req.sessionID || "",
    confirmed,
  });

  res.json({
    ok: true,
    ...execution,
  });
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
