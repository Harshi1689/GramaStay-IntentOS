(() => {
  "use strict";

  const form = document.getElementById("intentWorkspaceForm");
  const promptInput = document.getElementById("intentPromptInput");
  const previewBtn = document.getElementById("previewPlanBtn");
  const executeBtn = document.getElementById("executeIntentBtn");
  const statusText = document.getElementById("workspaceStatusText");
  const outputRoot = document.getElementById("intentOutputRoot");
  const recentList = document.getElementById("recentExecutionsList");

  if (!form || !promptInput || !outputRoot) return;

  function escapeHtml(val) {
    return String(val ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function formatStatusLabel(status) {
    return String(status || "pending").replace(/_/g, " ");
  }

  function renderConstraintTags(params = {}) {
    const chips = [];
    if (params.location) chips.push(`Destination: ${params.location}`);
    if (params.maxPrice !== undefined)
      chips.push(`Max Price: ₹${Number(params.maxPrice).toLocaleString("en-IN")}`);
    if (params.minPrice !== undefined)
      chips.push(`Min Price: ₹${Number(params.minPrice).toLocaleString("en-IN")}`);
    if (params.guests) chips.push(`Guests: ${params.guests}+`);
    if (params.propertyType) chips.push(`Type: ${params.propertyType}`);
    if (params.limit) chips.push(`Limit: ${params.limit}`);
    if (Array.isArray(params.amenities) && params.amenities.length) {
      chips.push(`Amenities: ${params.amenities.join(", ")}`);
    }
    if (params.listingTitle) chips.push(`Target: "${params.listingTitle}"`);
    if (params.listingId) chips.push(`ID: ${params.listingId}`);
    if (Array.isArray(params.compareBy) && params.compareBy.length) {
      chips.push(`Compare by: ${params.compareBy.join(", ")}`);
    }
    if (chips.length === 0) {
      return '<span class="small text-muted">No numeric/location filters extracted</span>';
    }
    return chips.map((c) => `<span class="gs-tag">${escapeHtml(c)}</span>`).join(" ");
  }

  function renderWorkflowSteps(steps = []) {
    return `
      <div class="gs-workflow-list">
        ${steps
          .map(
            (step, idx) => `
          <div class="gs-wf-step is-${escapeHtml(step.status)}">
            <div>
              <div class="fw-semibold small">${idx + 1}. ${escapeHtml(step.title)}</div>
              ${
                step.detail
                  ? `<div class="small text-muted mt-1">${escapeHtml(step.detail)}</div>`
                  : ""
              }
            </div>
            <div class="text-end">
              <span class="gs-status-badge gs-status-${escapeHtml(step.status)}">
                ${escapeHtml(formatStatusLabel(step.status))}
              </span>
              ${
                step.durationMs
                  ? `<div class="small text-muted mt-1">${step.durationMs} ms</div>`
                  : ""
              }
            </div>
          </div>
        `
          )
          .join("")}
      </div>
    `;
  }

  function renderComparisonPanel(comparison) {
    if (!comparison || !comparison.listings || comparison.listings.length === 0) {
      return "";
    }
    const items = comparison.listings;
    const idsParam = items.map((i) => i._id).join(",");
    const hl = comparison.highlights || {};

    return `
      <section class="gs-detail-panel">
        <div class="d-flex flex-column flex-sm-row justify-content-between align-items-sm-center gap-2 mb-3">
          <div>
            <div class="gs-eyebrow mb-1">Adaptive Comparison View</div>
            <h2 class="gs-detail-heading mb-0">Side-by-Side Comparison (${items.length} Stays)</h2>
          </div>
          <a href="/compare?ids=${encodeURIComponent(idsParam)}" class="gs-btn gs-btn-outline gs-btn-sm">
            Open Full Comparison Workspace
          </a>
        </div>

        ${
          comparison.differences && comparison.differences.length
            ? `
          <div class="gs-intent-banner mb-3">
            <strong>Key Differences:</strong>
            <ul class="mb-0 mt-1 ps-3">
              ${comparison.differences.map((d) => `<li>${escapeHtml(d)}</li>`).join("")}
            </ul>
          </div>
        `
            : ""
        }

        <div class="gs-compare-table-wrap">
          <table class="gs-compare-table">
            <thead>
              <tr>
                <th scope="col">Criteria</th>
                ${items
                  .map(
                    (l) => `
                  <th scope="col">
                    <img src="${escapeHtml(l.image?.url || "https://images.unsplash.com/photo-1566073771259-6a8506099945?w=800")}" alt="${escapeHtml(l.title)}" class="gs-compare-thumb" />
                    <a href="/listings/${escapeHtml(l._id)}" class="text-dark text-decoration-none d-block">${escapeHtml(l.title)}</a>
                    <div class="small fw-normal text-muted">${escapeHtml(l.location)}</div>
                  </th>
                `
                  )
                  .join("")}
              </tr>
            </thead>
            <tbody>
              <tr>
                <th>Price / Night</th>
                ${items
                  .map(
                    (l) => `
                  <td class="${String(l._id) === hl.lowestPriceId ? "gs-highlight-cell" : ""}">
                    &#8377;${Number(l.price).toLocaleString("en-IN")}
                    ${String(l._id) === hl.lowestPriceId ? '<div class="small text-success">Lowest rate</div>' : ""}
                  </td>
                `
                  )
                  .join("")}
              </tr>
              <tr>
                <th>Property Type</th>
                ${items.map((l) => `<td class="text-capitalize">${escapeHtml(l.propertyType || "homestay")}</td>`).join("")}
              </tr>
              <tr>
                <th>Capacity</th>
                ${items.map((l) => `<td>Up to ${escapeHtml(l.maxGuests || 2)} guests</td>`).join("")}
              </tr>
              <tr>
                <th>Verified Rating</th>
                ${items
                  .map((l) =>
                    l.rating !== null && l.rating !== undefined
                      ? `<td class="${String(l._id) === hl.highestRatedId ? "gs-highlight-cell" : ""}">${l.rating.toFixed(1)} / 5 (${l.reviewCount || 0})</td>`
                      : `<td class="text-muted">No ratings yet</td>`
                  )
                  .join("")}
              </tr>
              <tr>
                <th>Facilities</th>
                ${items
                  .map(
                    (l) => `
                  <td>
                    <div class="d-flex flex-wrap gap-1">
                      ${(l.amenities || []).map((a) => `<span class="gs-tag">${escapeHtml(a)}</span>`).join("") || '<span class="text-muted">None listed</span>'}
                    </div>
                  </td>
                `
                  )
                  .join("")}
              </tr>
              <tr>
                <th>Action</th>
                ${items
                  .map(
                    (l) => `
                  <td>
                    <a href="/listings/${escapeHtml(l._id)}" class="gs-btn gs-btn-primary gs-btn-sm">View Details</a>
                  </td>
                `
                  )
                  .join("")}
              </tr>
            </tbody>
          </table>
        </div>
      </section>
    `;
  }

  function renderListingCards(listings = []) {
    if (!listings.length) return "";
    return `
      <section class="gs-detail-panel">
        <div class="d-flex justify-content-between align-items-center mb-3">
          <h2 class="gs-detail-heading mb-0">Matched Accommodations (${listings.length})</h2>
          ${
            listings.length >= 2
              ? `<a href="/compare?ids=${encodeURIComponent(listings.slice(0, 4).map((l) => l._id).join(","))}" class="gs-btn gs-btn-outline gs-btn-sm">Compare These</a>`
              : ""
          }
        </div>
        <div class="row row-cols-1 row-cols-md-2 g-3">
          ${listings
            .map(
              (l) => `
            <div class="col">
              <article class="gs-stay-card">
                <a href="/listings/${escapeHtml(l._id)}" class="gs-stay-media">
                  <img src="${escapeHtml(l.image?.url || "https://images.unsplash.com/photo-1566073771259-6a8506099945?w=800")}" class="gs-stay-img" alt="${escapeHtml(l.title)}" />
                  <span class="gs-stay-type-pill">${escapeHtml(l.propertyType || "homestay")}</span>
                </a>
                <div class="gs-stay-body">
                  <div class="gs-stay-loc">${escapeHtml(l.location)}${l.state ? ", " + escapeHtml(l.state) : ""}</div>
                  <h3 class="gs-stay-title"><a href="/listings/${escapeHtml(l._id)}">${escapeHtml(l.title)}</a></h3>
                  <div class="gs-amenity-row">
                    <span class="gs-tag">Up to ${escapeHtml(l.maxGuests || 2)} guests</span>
                    ${(l.amenities || []).slice(0, 3).map((am) => `<span class="gs-tag">${escapeHtml(am)}</span>`).join("")}
                  </div>
                  <div class="gs-stay-footer">
                    <div class="gs-price">&#8377;${Number(l.price).toLocaleString("en-IN")} <span>/ night</span></div>
                    ${
                      l.rating !== null && l.rating !== undefined
                        ? `<div class="gs-rating"><i class="fa-solid fa-star text-success me-1"></i>${l.rating.toFixed(1)}</div>`
                        : ""
                    }
                  </div>
                </div>
              </article>
            </div>
          `
            )
            .join("")}
        </div>
      </section>
    `;
  }

  function renderAdaptiveOutput(exec) {
    const er = exec.executionResult || {};
    const ver = exec.verification || { checks: [] };
    const errs = exec.errors || [];

    let mainAdaptiveHtml = "";
    if (er.layoutMode === "comparison" && er.comparison) {
      mainAdaptiveHtml = renderComparisonPanel(er.comparison);
    } else if (er.listings && er.listings.length > 0 && er.layoutMode !== "confirmation_required" && er.layoutMode !== "diagnostic") {
      mainAdaptiveHtml = renderListingCards(er.listings);
    } else if (er.layoutMode === "diagnostic" && Array.isArray(er.diagnostics)) {
      mainAdaptiveHtml = `
        <section class="gs-detail-panel">
          <h2 class="gs-detail-heading">Listing Visibility Audit</h2>
          <div class="table-responsive">
            <table class="table table-sm align-middle small mb-0">
              <thead><tr><th>Property</th><th>Location</th><th>Diagnostic Finding</th><th>Action</th></tr></thead>
              <tbody>
                ${er.diagnostics
                  .map(
                    (d) => `
                  <tr>
                    <td class="fw-semibold">${escapeHtml(d.title)}</td>
                    <td>${escapeHtml(d.location || "—")}</td>
                    <td>${escapeHtml(d.issue)}</td>
                    <td>${d.fix ? `<a href="${escapeHtml(d.fix)}" class="gs-btn gs-btn-outline gs-btn-sm">Inspect</a>` : "—"}</td>
                  </tr>
                `
                  )
                  .join("")}
              </tbody>
            </table>
          </div>
        </section>
      `;
    } else if (er.layoutMode === "history" && Array.isArray(er.historyItems)) {
      mainAdaptiveHtml = `
        <section class="gs-detail-panel">
          <div class="d-flex justify-content-between align-items-center mb-3">
            <h2 class="gs-detail-heading mb-0">Recent Execution History</h2>
            <a href="/history" class="gs-btn gs-btn-outline gs-btn-sm">Open Full Audit Log</a>
          </div>
          <div class="table-responsive">
            <table class="table table-sm align-middle small mb-0">
              <thead><tr><th>Request</th><th>Intent</th><th>Status</th><th>Results</th></tr></thead>
              <tbody>
                ${er.historyItems
                  .map(
                    (h) => `
                  <tr>
                    <td>${escapeHtml(h.rawPrompt)}</td>
                    <td><span class="gs-tag">${escapeHtml(h.intentType)}</span></td>
                    <td><span class="gs-status-badge gs-status-${escapeHtml(h.status)}">${escapeHtml(h.status)}</span></td>
                    <td>${escapeHtml(h.executionResult?.matchedCount ?? 0)}</td>
                  </tr>
                `
                  )
                  .join("")}
              </tbody>
            </table>
          </div>
        </section>
      `;
    } else if (er.layoutMode === "confirmation_required" && er.confirmationPayload) {
      mainAdaptiveHtml = `
        <section class="gs-detail-panel border-danger-subtle">
          <h2 class="gs-detail-heading">Confirm Destructive Action</h2>
          <p class="small text-muted mb-3">
            Deleting <strong>${escapeHtml(er.confirmationPayload.listingTitle)}</strong> cannot be undone. Confirm below to execute the deletion workflow.
          </p>
          <button
            type="button"
            class="gs-btn gs-btn-danger-outline gs-btn-sm"
            id="confirmDestructiveBtn"
            data-prompt="${escapeHtml(er.confirmationPayload.rawPrompt)}"
            data-listing-id="${escapeHtml(er.confirmationPayload.listingId)}"
          >
            Confirm Permanent Deletion
          </button>
        </section>
      `;
    }

    const recoveryHtml =
      (er.recoveryActions && er.recoveryActions.length) || er.actionLink
        ? `
      <div class="d-flex flex-wrap gap-2 mt-3">
        ${
          er.actionLink
            ? `<a href="${escapeHtml(er.actionLink.href)}" class="gs-btn gs-btn-primary gs-btn-sm">${escapeHtml(er.actionLink.label)}</a>`
            : ""
        }
        ${(er.recoveryActions || [])
          .map(
            (act) => `
          <button type="button" class="gs-btn gs-btn-outline gs-btn-sm js-recovery-run" data-prompt="${escapeHtml(act.prompt)}">
            ${escapeHtml(act.label)}
          </button>
        `
          )
          .join("")}
      </div>
    `
        : "";

    outputRoot.innerHTML = `
      <section class="gs-detail-panel">
        <div class="d-flex flex-wrap justify-content-between align-items-center gap-2 pb-3 mb-3 border-bottom">
          <div>
            <div class="gs-eyebrow mb-1">Intent Classification &amp; Extracted Constraints</div>
            <div class="d-flex flex-wrap align-items-center gap-2">
              <span class="gs-tag fw-bold">${escapeHtml(exec.intentType)}</span>
              <span class="small text-muted">Parser: ${escapeHtml(exec.parserSource || "deterministic")}</span>
              <span class="small text-muted">Confidence: ${Math.round((exec.confidence || 0) * 100)}%</span>
            </div>
          </div>
          <span class="gs-status-badge gs-status-${escapeHtml(exec.status)}">
            ${escapeHtml(formatStatusLabel(exec.status))}
          </span>
        </div>

        <div class="d-flex flex-wrap gap-2 mb-3">
          ${renderConstraintTags(exec.extractedParams)}
        </div>

        <div class="gs-eyebrow mb-2">Workflow Execution Trace</div>
        ${renderWorkflowSteps(exec.workflowSteps)}
      </section>

      <section class="gs-detail-panel">
        <div class="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-2">
          <h2 class="gs-detail-heading mb-0">Verification &amp; Outcome</h2>
          <span class="gs-status-badge gs-status-${escapeHtml(ver.status || exec.status)}">
            ${escapeHtml(formatStatusLabel(ver.status || exec.status))}
          </span>
        </div>
        <p class="mb-2">${escapeHtml(er.summary || "")}</p>

        ${
          errs.length
            ? `
          <div class="alert alert-warning small mb-3">
            ${errs.map((e) => `<div><strong>${escapeHtml(e.code)}:</strong> ${escapeHtml(e.message)} ${e.recoveryHint ? `<br><span class="text-muted">${escapeHtml(e.recoveryHint)}</span>` : ""}</div>`).join("")}
          </div>
        `
            : ""
        }

        ${
          ver.checks && ver.checks.length
            ? `
          <ul class="list-unstyled small mb-0">
            ${ver.checks
              .map(
                (c) => `
              <li class="py-1">
                <i class="fa-solid ${c.passed ? "fa-check text-success" : "fa-circle-exclamation text-warning"} me-2"></i>
                <strong>${escapeHtml(c.name)}:</strong>
                <span class="text-muted">${escapeHtml(c.detail)}</span>
              </li>
            `
              )
              .join("")}
          </ul>
        `
            : ""
        }

        ${recoveryHtml}
      </section>

      ${mainAdaptiveHtml}
    `;

    wireDynamicActions();
  }

  function renderPlanPreview(parsed, workflowPlan) {
    const runningPreview = workflowPlan.map((s, idx) => ({
      ...s,
      status: idx === 0 ? "running" : "pending",
      detail: idx === 0 ? "Previewing planned workflow step..." : "",
    }));

    outputRoot.innerHTML = `
      <section class="gs-detail-panel">
        <div class="d-flex justify-content-between align-items-center gap-2 pb-3 mb-3 border-bottom">
          <div>
            <div class="gs-eyebrow mb-1">Planned Workflow Preview (Not Yet Executed)</div>
            <span class="gs-tag fw-bold">${escapeHtml(parsed.intentType)}</span>
            <span class="small text-muted ms-2">Parser: ${escapeHtml(parsed.parserSource || "deterministic")}</span>
          </div>
          <span class="gs-status-badge gs-status-pending">Pending Execution</span>
        </div>
        <div class="d-flex flex-wrap gap-2 mb-3">
          ${renderConstraintTags(parsed.params)}
        </div>
        ${renderWorkflowSteps(runningPreview)}
      </section>
    `;
  }

  async function refreshRecentHistory() {
    if (!recentList) return;
    try {
      const res = await fetch("/api/intent/history?limit=6");
      const data = await res.json();
      if (!data.ok || !Array.isArray(data.logs) || data.logs.length === 0) return;

      recentList.innerHTML = `
        <ul class="list-unstyled mb-0">
          ${data.logs
            .map(
              (log) => `
            <li class="py-2 border-bottom small">
              <div class="d-flex justify-content-between align-items-center gap-2 mb-1">
                <span class="gs-tag">${escapeHtml(log.intentType)}</span>
                <span class="gs-status-badge gs-status-${escapeHtml(log.status)}">${escapeHtml(log.status)}</span>
              </div>
              <button type="button" class="btn btn-link p-0 text-start text-dark text-decoration-none small js-ws-prompt" data-prompt="${escapeHtml(log.rawPrompt)}">
                &ldquo;${escapeHtml(log.rawPrompt)}&rdquo;
              </button>
            </li>
          `
            )
            .join("")}
        </ul>
      `;
      wirePromptChips(recentList);
    } catch (_) {}
  }

  async function runExecute(prompt, extra = {}) {
    const clean = String(prompt || "").trim();
    if (!clean) return;

    executeBtn.disabled = true;
    previewBtn.disabled = true;
    statusText.textContent = "Parsing intent & generating workflow...";

    try {
      // Phase 1: Preview real parsed plan in Running state
      const parseRes = await fetch("/api/intent/parse", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ prompt: clean }),
      });
      const parseData = await parseRes.json();
      if (parseData.ok) {
        renderPlanPreview(parseData.parsed, parseData.workflowPlan);
      }

      statusText.textContent = "Executing verified workflow against MongoDB...";

      // Phase 2: Execute real workflow & verification
      const execRes = await fetch("/api/intent/execute", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ prompt: clean, ...extra }),
      });
      const execData = await execRes.json();
      if (!execData.ok) {
        throw new Error(execData.error?.message || "Workflow execution failed.");
      }

      renderAdaptiveOutput(execData);
      statusText.textContent = `Completed (${execData.status})`;
      await refreshRecentHistory();
    } catch (err) {
      outputRoot.innerHTML = `
        <div class="alert alert-danger" role="alert">
          <strong>Execution Error:</strong> ${escapeHtml(err.message)}
        </div>
      `;
      statusText.textContent = "Failed";
    } finally {
      executeBtn.disabled = false;
      previewBtn.disabled = false;
    }
  }

  function wireDynamicActions() {
    outputRoot.querySelectorAll(".js-recovery-run").forEach((btn) => {
      btn.addEventListener("click", () => {
        const nextPrompt = btn.getAttribute("data-prompt");
        if (!nextPrompt) return;
        promptInput.value = nextPrompt;
        runExecute(nextPrompt);
      });
    });

    const confirmBtn = document.getElementById("confirmDestructiveBtn");
    if (confirmBtn) {
      confirmBtn.addEventListener("click", () => {
        const p = confirmBtn.getAttribute("data-prompt");
        const listingId = confirmBtn.getAttribute("data-listing-id");
        runExecute(p, { confirmed: true, listingId });
      });
    }
  }

  function wirePromptChips(root = document) {
    root.querySelectorAll(".js-ws-prompt").forEach((btn) => {
      btn.addEventListener("click", () => {
        const prompt = btn.getAttribute("data-prompt");
        if (!prompt) return;
        promptInput.value = prompt;
        runExecute(prompt);
      });
    });
  }

  form.addEventListener("submit", (e) => {
    e.preventDefault();
    runExecute(promptInput.value);
  });

  if (previewBtn) {
    previewBtn.addEventListener("click", async () => {
      const clean = promptInput.value.trim();
      if (!clean) return;
      statusText.textContent = "Parsing intent...";
      try {
        const res = await fetch("/api/intent/parse", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ prompt: clean }),
        });
        const data = await res.json();
        if (data.ok) {
          renderPlanPreview(data.parsed, data.workflowPlan);
          statusText.textContent = "Plan preview ready";
        }
      } catch (err) {
        statusText.textContent = err.message;
      }
    });
  }

  wirePromptChips(document);

  const initialEl = document.getElementById("initialExecutionData");
  if (initialEl) {
    try {
      const initialExec = JSON.parse(initialEl.textContent || "null");
      if (initialExec) {
        renderAdaptiveOutput(initialExec);
        statusText.textContent = `Completed (${initialExec.status})`;
      }
    } catch (_) {}
  }
})();
