(() => {
  "use strict";

  const claudeApp = document.getElementById("intentClaudeApp");
  const initialSlot = document.getElementById("composerInitialSlot");
  const composerDock = document.getElementById("intentComposerDock");
  const recentDrawerBtn = document.getElementById("toggleRecentDrawerBtn");
  const recentDrawer = document.getElementById("recentSessionsDrawer");
  const form = document.getElementById("intentWorkspaceForm");
  const promptInput = document.getElementById("intentPromptInput");
  const executeBtn = document.getElementById("executeIntentBtn");
  const clearContextBtn = document.getElementById("clearContextBtn");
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

  function setConversationMode(hasMessages) {
    if (!claudeApp) return;
    claudeApp.classList.toggle("has-messages", hasMessages);
    claudeApp.classList.toggle("is-initial", !hasMessages);
    if (composerDock) {
      if (!hasMessages && initialSlot) {
        initialSlot.appendChild(composerDock);
      } else {
        claudeApp.appendChild(composerDock);
      }
    }
    if (clearContextBtn) {
      clearContextBtn.classList.toggle("d-none", !hasMessages);
    }
  }

  function autoResizeTextarea() {
    promptInput.style.height = "auto";
    promptInput.style.height = `${Math.min(promptInput.scrollHeight, 180)}px`;
  }

  promptInput.addEventListener("input", autoResizeTextarea);
  promptInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      if (!executeBtn.disabled && promptInput.value.trim()) {
        runExecute(promptInput.value);
      }
    }
  });

  if (recentDrawerBtn && recentDrawer) {
    recentDrawerBtn.addEventListener("click", () => {
      const opening = recentDrawer.classList.contains("d-none");
      recentDrawer.classList.toggle("d-none", !opening);
      recentDrawerBtn.setAttribute("aria-expanded", opening ? "true" : "false");
    });
  }

  // =========================================================================
  // Friendly Execution Progress Labels
  // =========================================================================
  function getFriendlyProgressLabel(workflowPlan = []) {
    const actions = workflowPlan.map((s) => s.action);
    if (actions.includes("BOOK_STAY")) return "Preparing your booking...";
    if (actions.includes("SAVE_PROPERTY")) return "Saving your selected stay...";
    if (actions.includes("COMPARE_PROPERTIES")) return "Comparing properties...";
    if (actions.includes("CHECK_AVAILABILITY")) return "Checking stay availability...";
    if (actions.includes("NAVIGATE_PAGE") || actions.includes("INITIATE_PAYMENT")) {
      return "Opening your requested page...";
    }
    if (actions.includes("SEARCH_LISTINGS") || actions.includes("FILTER_LISTINGS") || actions.includes("RANK_LISTINGS")) {
      return "Searching for stays...";
    }
    return "Working on your request...";
  }

  // =========================================================================
  // Human-Friendly Conversational Summary & Single-Error Mapping
  // =========================================================================
  function buildFriendlyAssistantMessage(exec) {
    const er = exec.executionResult || {};
    const errs = exec.errors || [];
    const steps = Array.isArray(exec.workflowSteps) ? exec.workflowSteps : [];
    const failedStep = steps.find((s) => s.status === "failed" || s.status === "unavailable");

    // 1. Search feedback cards render their own heading/description cleanly
    if (er.searchFeedback) {
      return "";
    }

    // 2. Unsupported intent -> single warm conversational prompt
    const isUnsupported =
      exec.intentType === "UNKNOWN_INTENT" ||
      steps.some((s) => s.action === "UNKNOWN_INTENT") ||
      errs.some((e) => e.code === "UNSUPPORTED_ACTION");
    if (isUnsupported) {
      return "I couldn't understand that request. Could you rephrase it?";
    }

    // 3. Failure handling -> map once, never repeat or show raw backend jargon
    if (exec.status === "failed" || errs.length > 0) {
      const firstErr = errs[0] || {};
      const code = String(firstErr.code || "");
      const failedAction = failedStep?.action || "";

      if (code === "UNAUTHENTICATED") {
        return "Please sign in to continue with this request.";
      }
      if (code === "STAY_UNAVAILABLE") {
        return "That homestay isn't available for your selected dates. Please try different dates or choose another stay.";
      }
      if (failedAction === "BOOK_STAY" || code.includes("BOOKING")) {
        return "I couldn't complete your booking. Please try again.";
      }
      if (failedAction === "SAVE_PROPERTY") {
        return "I couldn't save that stay. Please try again.";
      }
      if (failedAction === "NAVIGATE_PAGE" || failedAction === "INITIATE_PAYMENT") {
        return "I couldn't open that page. Please try again.";
      }
      if (failedAction === "SEARCH_LISTINGS" || failedAction === "FILTER_LISTINGS") {
        return "No stays matched your requirements. Try changing your budget or location.";
      }
      return "I couldn't complete that action. Please try again.";
    }

    // 4. Clarification required -> friendly question without dev boilerplate
    if (exec.status === "requires_clarification") {
      if (er.selectionPrompt) {
        return "I found a few options for you. Choose a homestay below to continue:";
      }
      if (er.bookingConfirmationPayload) {
        return `Here is your booking summary for ${er.bookingConfirmationPayload.listingTitle}. Review and confirm below:`;
      }
      if (er.redirectTo && er.requiresAuthRedirect) {
        return "Please sign in to open that page.";
      }
      const clarifiedStep = steps.find((s) => s.status === "requires_clarification");
      if (clarifiedStep?.action === "CLARIFY_REQUEST") {
        const reason = clarifiedStep.detail || exec.clarificationQuestion || "";
        if (/destination|location|which/i.test(reason)) {
          return "I can help with that. Which location are you looking for?";
        }
        if (/check-in|check-out|date/i.test(reason)) {
          return reason;
        }
        return "I can help with that. Could you share a few more details like your destination or dates?";
      }
      return clarifiedStep?.detail || "I need a bit more information before continuing.";
    }

    // 5. Success -> natural conversational confirmation
    const params = exec.extractedParams || {};
    const constraintParts = [];
    if (params.location) constraintParts.push(`in ${params.location}`);
    if (params.maxPricePerNight) {
      constraintParts.push(`under ₹${Number(params.maxPricePerNight).toLocaleString("en-IN")} per night`);
    }
    const constraintPhrase = constraintParts.length ? ` ${constraintParts.join(" ")}` : "";
    const stayNoun = (count) => {
      const base = params.propertyType ? String(params.propertyType).toLowerCase() : "stay";
      return count === 1 ? base : `${base}s`;
    };

    if (er.ragAnswer?.answer) {
      return "";
    }
    if (er.redirectTo === "/saved" && er.bookingRecord?.status === "confirmed") {
      return `Your booking for ${er.bookingRecord.listingTitle} is confirmed. Opening your saved stays now...`;
    }
    if (er.redirectTo === "/saved" && er.savedListing) {
      return `Successfully saved ${er.savedListing.title}. Opening your saved stays now...`;
    }
    if (er.redirectTo === "/saved") {
      return "Here are your saved stays.";
    }
    if (er.redirectTo && er.redirectTo.startsWith("/payment") && er.bookingRecord) {
      return `Your booking for ${er.bookingRecord.listingTitle} has been created. Continue to payment.`;
    }
    if (er.redirectTo) {
      const destLabel = er.actionLink?.label || "your requested page";
      return `Opening ${destLabel} now...`;
    }
    if (er.bookingRecord?.status === "confirmed") {
      return `Your booking for ${er.bookingRecord.listingTitle} (${er.bookingRecord.checkIn} to ${er.bookingRecord.checkOut}) is confirmed.`;
    }
    if (er.bookingRecord?.status === "pending_payment") {
      return `Your booking for ${er.bookingRecord.listingTitle} has been created. Continue to payment.`;
    }
    if (er.bookingRecord?.status === "cancelled") {
      return `Your pending booking for ${er.bookingRecord.listingTitle} has been cancelled.`;
    }
    if (er.savedListing) {
      return `Successfully saved ${er.savedListing.title}.`;
    }
    if (er.unsavedListing) {
      return `Removed ${er.unsavedListing.title} from your saved stays.`;
    }
    if (er.comparison?.listings?.length) {
      const count = er.comparison.listings.length;
      const basedOn = /price|facilit|amenit/i.test(exec.rawPrompt || "")
        ? " I've compared them based on price and facilities."
        : " Here is a side-by-side comparison:";
      return `Here are ${count} ${stayNoun(count)}${constraintPhrase}.${basedOn}`;
    }
    if (er.focusedListing && (!er.listings || er.listings.length <= 1)) {
      return `Here are the details for ${er.focusedListing.title}:`;
    }
    if (er.listings?.length) {
      const count = er.listings.length;
      return `Found ${count} ${stayNoun(count)}${constraintPhrase} matching your requirements.`;
    }
    if (Array.isArray(er.listings) && er.listings.length === 0) {
      return "No stays matched your requirements. Try changing your budget or location.";
    }
    if (er.listingDraft) {
      return `I prepared your stay details for ${er.listingDraft.title || "your new listing"}. Review and continue below:`;
    }
    return "Done! Here is what I found for you.";
  }

  function isSavedStay(id) {
    const saved = window.GRAMASTAY_USER?.savedIds;
    return Array.isArray(saved) && saved.includes(String(id));
  }

  function renderSaveStayButton(listingId) {
    const saved = isSavedStay(listingId);
    const idAttr = escapeHtml(listingId);
    const authAttr = window.GRAMASTAY_USER ? "" : `data-auth-save="${idAttr}"`;
    return `
      <button
        type="button"
        class="gs-btn gs-btn-outline gs-btn-sm js-save-toggle ${saved ? "is-saved" : ""}"
        data-listing-id="${idAttr}"
        ${authAttr}
        title="${saved ? "Remove from saved" : "Save stay"}"
      >
        <i class="${saved ? "fa-solid" : "fa-regular"} fa-bookmark me-1"></i>
        <span class="js-save-label">${saved ? "Saved" : "Save Stay"}</span>
      </button>
    `;
  }

  function renderBookNowButton(listing) {
    return `
      <button
        type="button"
        class="gs-btn gs-btn-outline gs-btn-sm js-book-stay-btn"
        data-listing-id="${escapeHtml(listing._id)}"
        data-title="${escapeHtml(listing.title)}"
      >
        Book Now
      </button>
    `;
  }

  // =========================================================================
  // Clean Result Card Renderers
  // =========================================================================
  function renderSelectionPromptPanel(selectionPrompt, rawPrompt) {
    if (!selectionPrompt || !Array.isArray(selectionPrompt.options) || !selectionPrompt.options.length) {
      return "";
    }
    return `
      <section class="gs-detail-panel">
        <div class="row row-cols-1 row-cols-md-3 g-3">
          ${selectionPrompt.options
            .map((opt) => {
              const isRec = String(opt._id) === String(selectionPrompt.recommendedId);
              return `
                <div class="col">
                  <div class="border rounded p-3 h-100 d-flex flex-column ${isRec ? "border-success bg-light" : "bg-white"}">
                    <div class="d-flex justify-content-between align-items-center gap-2 mb-1">
                      <span class="small fw-semibold" style="color: var(--brand-forest);">${escapeHtml(opt.location)}</span>
                      ${isRec ? '<span class="gs-tag">Recommended</span>' : ""}
                    </div>
                    <div class="fw-semibold mb-1">${escapeHtml(opt.title)}</div>
                    <div class="small mb-2">
                      <strong>&#8377;${Number(opt.price).toLocaleString("en-IN")}</strong> / night
                      ${
                        opt.rating !== null && opt.rating !== undefined
                          ? ` &middot; ${opt.rating.toFixed(1)}&#9733;`
                          : ""
                      }
                    </div>
                    <div class="d-flex flex-wrap gap-1 mb-3">
                      ${(opt.amenities || []).slice(0, 4).map((a) => `<span class="gs-tag">${escapeHtml(a)}</span>`).join("")}
                    </div>
                    <button
                      type="button"
                      class="gs-btn ${isRec ? "gs-btn-primary" : "gs-btn-outline"} gs-btn-sm mt-auto js-select-stay-btn"
                      data-listing-id="${escapeHtml(opt._id)}"
                      data-prompt="${escapeHtml(rawPrompt)}"
                    >
                      Select &amp; Continue
                    </button>
                  </div>
                </div>
              `;
            })
            .join("")}
        </div>
      </section>
    `;
  }

  function renderBookingPanel(bookingSummary, bookingConfirmationPayload, bookingRecord) {
    if (bookingRecord) {
      const isPending = bookingRecord.status === "pending_payment";
      const isCancelled = bookingRecord.status === "cancelled";
      const heading = isPending
        ? "Booking Prepared — Opening Checkout"
        : isCancelled
        ? "Booking Cancelled"
        : "Booking Confirmed";

      return `
        <section class="gs-detail-panel ${isCancelled ? "" : "border-success"}">
          <div class="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-2">
            <h2 class="gs-detail-heading mb-0">${heading}</h2>
            <span class="gs-tag">Ref: ${escapeHtml(bookingRecord.referenceCode)}</span>
          </div>
          <div class="row g-2 small mb-3">
            <div class="col-sm-6"><strong>Stay:</strong> ${escapeHtml(bookingRecord.listingTitle)} (${escapeHtml(bookingRecord.location)})</div>
            <div class="col-sm-6"><strong>Guests:</strong> ${escapeHtml(bookingRecord.guests)}</div>
            <div class="col-sm-6"><strong>Check-in:</strong> ${escapeHtml(bookingRecord.checkIn)}</div>
            <div class="col-sm-6"><strong>Check-out:</strong> ${escapeHtml(bookingRecord.checkOut)} (${escapeHtml(bookingRecord.nights)} ${bookingRecord.nights === 1 ? "night" : "nights"})</div>
            <div class="col-sm-6"><strong>${isPending ? "Total Payable" : "Total"}:</strong> &#8377;${Number(bookingRecord.totalPrice).toLocaleString("en-IN")}</div>
          </div>
          <div class="d-flex flex-wrap gap-2">
            ${
              isPending
                ? `<a href="/payment?bookingId=${escapeHtml(bookingRecord.bookingId)}" class="gs-btn gs-btn-primary gs-btn-sm">Go to Payment</a>`
                : `<a href="/bookings" class="gs-btn gs-btn-primary gs-btn-sm">View My Bookings</a>`
            }
            <a href="/listings/${escapeHtml(bookingRecord.listingId)}" class="gs-btn gs-btn-outline gs-btn-sm">View Property</a>
          </div>
        </section>
      `;
    }

    if (!bookingSummary && !bookingConfirmationPayload) return "";
    const sum = bookingSummary || bookingConfirmationPayload;

    return `
      <section class="gs-detail-panel">
        <h2 class="gs-detail-heading mb-3">${escapeHtml(sum.title || sum.listingTitle)}</h2>
        <div class="row g-2 small mb-3">
          <div class="col-sm-6"><strong>Check-in:</strong> ${escapeHtml(sum.checkIn)}</div>
          <div class="col-sm-6"><strong>Check-out:</strong> ${escapeHtml(sum.checkOut)}</div>
          <div class="col-sm-6"><strong>Duration:</strong> ${escapeHtml(sum.nights)} ${sum.nights === 1 ? "night" : "nights"}</div>
          <div class="col-sm-6"><strong>Guests:</strong> ${escapeHtml(sum.guests)}</div>
          <div class="col-sm-6"><strong>Nightly Rate:</strong> &#8377;${Number(sum.pricePerNight).toLocaleString("en-IN")}</div>
          <div class="col-sm-6"><strong>Total Price:</strong> &#8377;${Number(sum.totalPrice).toLocaleString("en-IN")}</div>
        </div>
        ${
          bookingConfirmationPayload
            ? `
          <div class="d-flex flex-wrap gap-2">
            <button
              type="button"
              class="gs-btn gs-btn-primary gs-btn-sm js-confirm-booking-btn"
              data-prompt="${escapeHtml(bookingConfirmationPayload.rawPrompt)}"
              data-listing-id="${escapeHtml(bookingConfirmationPayload.listingId)}"
            >
              Confirm &amp; Book Stay (&#8377;${Number(bookingConfirmationPayload.totalPrice).toLocaleString("en-IN")})
            </button>
            <a href="/listings/${escapeHtml(bookingConfirmationPayload.listingId)}" class="gs-btn gs-btn-outline gs-btn-sm">
              View Property
            </a>
          </div>
        `
            : ""
        }
      </section>
    `;
  }

  function renderSpotlightCard(listing, savedListing) {
    if (!listing) return "";
    const isAlsoSaved =
      savedListing && String(savedListing._id) === String(listing._id);
    return `
      <section class="gs-detail-panel">
        <div class="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-3">
          <h2 class="gs-detail-heading mb-0">${escapeHtml(listing.title)}</h2>
          <div class="d-flex align-items-center gap-2">
            ${
              isAlsoSaved
                ? `<span class="gs-tag"><i class="fa-solid fa-bookmark me-1 text-success"></i>Saved</span>`
                : ""
            }
            <a href="/listings/${escapeHtml(listing._id)}" class="gs-btn gs-btn-primary gs-btn-sm">
              View Details
            </a>
            ${renderSaveStayButton(listing._id)}
            ${renderBookNowButton(listing)}
          </div>
        </div>

        <div class="row g-3 align-items-center">
          <div class="col-md-5">
            <img
              src="${escapeHtml(listing.image?.url || "https://images.unsplash.com/photo-1566073771259-6a8506099945?w=800")}"
              alt="${escapeHtml(listing.title)}"
              class="w-100 rounded border"
              style="height: 200px; object-fit: cover;"
            />
          </div>
          <div class="col-md-7">
            <div class="gs-stay-loc mb-1">
              ${escapeHtml(listing.location)}${listing.state ? ", " + escapeHtml(listing.state) : ""}
            </div>
            <p class="small text-muted mb-2">${escapeHtml(listing.description || "")}</p>
            <div class="d-flex flex-wrap gap-2 mb-2">
              <span class="gs-tag fw-bold">&#8377;${Number(listing.price).toLocaleString("en-IN")} / night</span>
              <span class="gs-tag text-capitalize">${escapeHtml(listing.propertyType || "homestay")}</span>
              <span class="gs-tag">Up to ${escapeHtml(listing.maxGuests || 2)} guests</span>
              ${
                listing.rating !== null && listing.rating !== undefined
                  ? `<span class="gs-tag"><i class="fa-solid fa-star text-success me-1"></i>${listing.rating.toFixed(1)}</span>`
                  : ""
              }
            </div>
            <div class="d-flex flex-wrap gap-1">
              ${(listing.amenities || []).map((a) => `<span class="gs-tag">${escapeHtml(a)}</span>`).join("")}
            </div>
          </div>
        </div>
      </section>
    `;
  }

  function renderComparisonPanel(comparison) {
    if (!comparison || !Array.isArray(comparison.listings) || !comparison.listings.length) {
      return "";
    }
    const items = comparison.listings;
    return `
      <section class="gs-detail-panel">
        <div class="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-3">
          <h2 class="gs-detail-heading mb-0">Side-by-Side Comparison (${items.length})</h2>
          <a href="/compare?ids=${encodeURIComponent(items.map((l) => l._id).join(","))}" class="gs-btn gs-btn-outline gs-btn-sm">
            Open Full Comparison
          </a>
        </div>

        ${
          Array.isArray(comparison.insights) && comparison.insights.length
            ? `
          <div class="p-3 rounded border mb-3" style="background-color: var(--bg-stone);">
            <ul class="mb-0 small ps-3">
              ${comparison.insights.map((ins) => `<li>${escapeHtml(ins)}</li>`).join("")}
            </ul>
          </div>
        `
            : ""
        }

        <div class="table-responsive">
          <table class="gs-compare-table">
            <thead>
              <tr>
                <th>Criteria</th>
                ${items
                  .map(
                    (l) => `
                  <td>
                    <img src="${escapeHtml(l.imageUrl || "https://images.unsplash.com/photo-1566073771259-6a8506099945?w=800")}" class="gs-compare-thumb" alt="${escapeHtml(l.title)}" />
                    <div class="fw-semibold">${escapeHtml(l.title)}</div>
                    <div class="small text-muted">${escapeHtml(l.location)}</div>
                  </td>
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
                    (l) =>
                      `<td class="fw-bold">&#8377;${Number(l.price).toLocaleString("en-IN")}</td>`
                  )
                  .join("")}
              </tr>
              ${
                comparison.nights
                  ? `
                <tr>
                  <th>${comparison.nights}-Night Total</th>
                  ${items
                    .map(
                      (l) =>
                        `<td class="fw-semibold" style="color: var(--brand-forest);">&#8377;${Number(l.totalPrice).toLocaleString("en-IN")}</td>`
                    )
                    .join("")}
                </tr>
              `
                  : ""
              }
              <tr>
                <th>Rating</th>
                ${items
                  .map(
                    (l) =>
                      `<td>${l.rating !== null && l.rating !== undefined ? `${l.rating.toFixed(1)} &#9733;` : "New"}</td>`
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
                      ${(l.amenities || []).map((a) => `<span class="gs-tag">${escapeHtml(a)}</span>`).join("") || '<span class="text-muted">—</span>'}
                    </div>
                  </td>
                `
                  )
                  .join("")}
              </tr>
              <tr>
                <th></th>
                ${items
                  .map(
                    (l) => `
                  <td>
                    <div class="d-flex flex-wrap gap-1">
                      <a href="/listings/${escapeHtml(l._id)}" class="gs-btn gs-btn-primary gs-btn-sm">View Details</a>
                      ${renderSaveStayButton(l._id)}
                      ${renderBookNowButton(l)}
                    </div>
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
          <h2 class="gs-detail-heading mb-0">Matching Stays (${listings.length})</h2>
          ${
            listings.length >= 2
              ? `<a href="/compare?ids=${encodeURIComponent(listings.slice(0, 4).map((l) => l._id).join(","))}" class="gs-btn gs-btn-outline gs-btn-sm">Compare Stays</a>`
              : ""
          }
        </div>
        <div class="row row-cols-1 row-cols-md-2 g-3">
          ${listings
            .map(
              (l) => `
            <div class="col">
              <article class="gs-stay-card h-100 d-flex flex-column">
                <a href="/listings/${escapeHtml(l._id)}" class="gs-stay-media">
                  <img src="${escapeHtml(l.image?.url || "https://images.unsplash.com/photo-1566073771259-6a8506099945?w=800")}" class="gs-stay-img" alt="${escapeHtml(l.title)}" />
                  <span class="gs-stay-type-pill">${escapeHtml(l.propertyType || "homestay")}</span>
                </a>
                <div class="gs-stay-body d-flex flex-column flex-grow-1">
                  <div class="gs-stay-loc">${escapeHtml(l.location)}${l.state ? ", " + escapeHtml(l.state) : ""}</div>
                  <h3 class="gs-stay-title"><a href="/listings/${escapeHtml(l._id)}">${escapeHtml(l.title)}</a></h3>
                  <div class="gs-amenity-row">
                    <span class="gs-tag">Up to ${escapeHtml(l.maxGuests || 2)} guests</span>
                    ${(l.amenities || []).slice(0, 3).map((am) => `<span class="gs-tag">${escapeHtml(am)}</span>`).join("")}
                  </div>
                  <div class="gs-stay-footer mb-2">
                    <div class="gs-price">&#8377;${Number(l.price).toLocaleString("en-IN")} <span>/ night</span></div>
                    ${
                      l.rating !== null && l.rating !== undefined
                        ? `<div class="gs-rating"><i class="fa-solid fa-star text-success me-1"></i>${l.rating.toFixed(1)}</div>`
                        : ""
                    }
                  </div>
                  <div class="d-flex flex-wrap gap-2 mt-auto pt-2 border-top">
                    <a href="/listings/${escapeHtml(l._id)}" class="gs-btn gs-btn-primary gs-btn-sm">View Details</a>
                    ${renderSaveStayButton(l._id)}
                    ${renderBookNowButton(l)}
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

  let lastExecuteCall = null;

  function buildPreservedDestinationPrompt(destination, preserved = {}) {
    const parts = [];
    if (preserved.limit) {
      parts.push(`Find ${preserved.limit} homestays in ${destination}`);
    } else {
      parts.push(`Find stays in ${destination}`);
    }
    if (preserved.guests) parts.push(`for ${preserved.guests} guests`);
    if (preserved.maxPricePerNight) parts.push(`under ₹${Number(preserved.maxPricePerNight)}`);
    if (Array.isArray(preserved.amenities) && preserved.amenities.length > 0) {
      parts.push(`with ${preserved.amenities.join(" and ")}`);
    }
    if (preserved.checkIn && preserved.checkOut) {
      parts.push(`check in ${preserved.checkIn} check out ${preserved.checkOut}`);
    }
    return parts.join(", ");
  }

  function renderDestinationChips(destinations = [], preservedParams = {}) {
    if (!Array.isArray(destinations) || destinations.length === 0) return "";
    const initialCount = 5;
    const hasMore = destinations.length > initialCount;

    return `
      <div class="gs-dest-section-heading">Explore available destinations</div>
      <div class="gs-dest-chip-grid" id="suggestedDestGrid">
        ${destinations
          .map((dest, idx) => {
            const prompt = buildPreservedDestinationPrompt(dest.location, preservedParams);
            const isExtra = idx >= initialCount;
            return `
              <button
                type="button"
                class="gs-dest-chip ${isExtra ? "d-none js-extra-dest-chip" : ""} js-dest-suggestion-btn"
                data-prompt="${escapeHtml(prompt)}"
              >
                <span class="gs-dest-chip-icon" aria-hidden="true">
                  <i class="fa-solid fa-location-dot"></i>
                </span>
                <div>
                  <div class="gs-dest-chip-name">${escapeHtml(dest.location)}</div>
                  <div class="gs-dest-chip-meta">
                    ${dest.count} ${dest.count === 1 ? "stay" : "stays"}${
              dest.minPrice ? ` &middot; from &#8377;${Number(dest.minPrice).toLocaleString("en-IN")}` : ""
            }
                  </div>
                </div>
              </button>
            `;
          })
          .join("")}
      </div>
      ${
        hasMore
          ? `<button type="button" class="gs-btn gs-btn-outline gs-btn-sm mt-3 js-toggle-all-dests" data-total="${destinations.length}">View all destinations (${destinations.length})</button>`
          : ""
      }
    `;
  }

  function renderSearchFeedbackCard(feedback) {
    if (!feedback) return "";
    const isUnsupported = feedback.type === "unsupported_destination";
    const isFilters = feedback.type === "restrictive_filters";
    const iconClass = isUnsupported ? "fa-location-dot" : isFilters ? "fa-sliders" : "fa-calendar-xmark";
    const preserved = feedback.preservedParams || {};
    const clearFiltersPrompt = feedback.requestedLocation
      ? `Find stays in ${feedback.requestedLocation}`
      : "Show available stays";

    return `
      <section class="gs-empty-feedback" aria-live="polite">
        <div class="gs-empty-feedback-top">
          <div class="d-flex align-items-start gap-3">
            <span class="gs-empty-icon-wrap" aria-hidden="true">
              <i class="fa-solid ${iconClass}"></i>
            </span>
            <div>
              <h2 class="gs-empty-title">${escapeHtml(feedback.heading)}</h2>
              <p class="gs-empty-desc">${escapeHtml(feedback.description)}</p>
            </div>
          </div>
        </div>

        ${
          Array.isArray(feedback.suggestions) && feedback.suggestions.length > 0
            ? `<ul class="gs-empty-suggestions">${feedback.suggestions.map((s) => `<li>${escapeHtml(s)}</li>`).join("")}</ul>`
            : ""
        }

        ${
          !isUnsupported
            ? `
          <div class="d-flex flex-wrap gap-2 mt-3">
            <button type="button" class="gs-btn gs-btn-primary gs-btn-sm js-edit-search-btn">Edit search</button>
            <button type="button" class="gs-btn gs-btn-outline gs-btn-sm js-clear-filters-btn" data-prompt="${escapeHtml(clearFiltersPrompt)}">
              ${feedback.requestedLocation ? `Show all stays in ${escapeHtml(feedback.requestedLocation)}` : "Clear filters"}
            </button>
          </div>
        `
            : ""
        }

        ${
          Array.isArray(feedback.suggestedDestinations) && feedback.suggestedDestinations.length > 0
            ? renderDestinationChips(feedback.suggestedDestinations, preserved)
            : ""
        }
      </section>
    `;
  }

  function renderServerErrorCard() {
    return `
      <p class="gs-claude-summary-lead mb-2">Something didn't connect cleanly right now. Please try again.</p>
      <div class="d-flex flex-wrap gap-2">
        <button type="button" id="retryIntentBtn" class="gs-btn gs-btn-primary gs-btn-sm">Try Again</button>
      </div>
    `;
  }

  function renderListingDraftCard(draft, actionLink) {
    if (!draft || (!draft.title && !draft.location && !draft.price)) return "";
    const href = actionLink?.href || "/listings/new";
    const label = actionLink?.label || "Review & Publish Stay";
    return `
      <section class="gs-detail-panel">
        <h2 class="gs-detail-heading mb-2">${escapeHtml(draft.title || "New Stay Draft")}</h2>
        ${draft.description ? `<p class="small text-muted mb-3">${escapeHtml(draft.description)}</p>` : ""}
        <div class="row g-2 small mb-3">
          ${draft.location ? `<div class="col-sm-6"><strong>Location:</strong> ${escapeHtml([draft.location, draft.state, draft.country].filter(Boolean).join(", "))}</div>` : ""}
          ${draft.price !== undefined && draft.price !== null ? `<div class="col-sm-6"><strong>Nightly Price:</strong> &#8377;${Number(draft.price).toLocaleString("en-IN")}</div>` : ""}
          ${draft.maxGuests ? `<div class="col-sm-6"><strong>Max Guests:</strong> ${escapeHtml(draft.maxGuests)}</div>` : ""}
          ${draft.checkIn && draft.checkOut ? `<div class="col-sm-6"><strong>Dates:</strong> ${escapeHtml(draft.checkIn)} to ${escapeHtml(draft.checkOut)}</div>` : ""}
        </div>
        <a href="${escapeHtml(href)}" class="gs-btn gs-btn-primary gs-btn-sm">${escapeHtml(label)}</a>
      </section>
    `;
  }

  function renderRagAnswerPanel(ragAnswer) {
    if (!ragAnswer || !ragAnswer.answer) return "";
    return `
      <div class="gs-claude-summary-lead mb-3" style="white-space: pre-line;">${escapeHtml(ragAnswer.answer)}</div>
      ${
        Array.isArray(ragAnswer.sources) && ragAnswer.sources.length > 0
          ? `
        <div class="d-flex flex-wrap gap-2">
          ${ragAnswer.sources
            .slice(0, 3)
            .map((src) => (src.url ? `<a href="${escapeHtml(src.url)}" class="gs-btn gs-btn-outline gs-btn-sm">${escapeHtml(src.title)}</a>` : ""))
            .join("")}
        </div>
      `
          : ""
      }
    `;
  }

  // =========================================================================
  // Clean Conversational Renderer (Zero Technical Debugging Clutter)
  // =========================================================================
  function renderAdaptiveOutput(exec) {
    const er = exec.executionResult || {};
    const searchFeedback = er.searchFeedback || null;

    if (er.listingDraft) {
      try {
        sessionStorage.setItem("gs_pending_listing_draft", JSON.stringify(er.listingDraft));
      } catch (_) {}
    }

    const panels = [];

    if (er.ragAnswer) {
      panels.push(renderRagAnswerPanel(er.ragAnswer));
    }
    if (er.listingDraft) {
      panels.push(renderListingDraftCard(er.listingDraft, er.actionLink));
    }
    if (er.bookingRecord || er.bookingSummary || er.bookingConfirmationPayload) {
      panels.push(
        renderBookingPanel(
          er.bookingSummary,
          er.bookingConfirmationPayload,
          er.bookingRecord
        )
      );
    }
    if (er.selectionPrompt) {
      panels.push(renderSelectionPromptPanel(er.selectionPrompt, exec.rawPrompt));
    }
    if (er.savedListing && window.GRAMASTAY_USER) {
      const set = new Set(window.GRAMASTAY_USER.savedIds || []);
      set.add(String(er.savedListing._id));
      window.GRAMASTAY_USER.savedIds = [...set];
    }
    if (er.unsavedListing && window.GRAMASTAY_USER && Array.isArray(window.GRAMASTAY_USER.savedIds)) {
      window.GRAMASTAY_USER.savedIds = window.GRAMASTAY_USER.savedIds.filter(
        (id) => id !== String(er.unsavedListing._id)
      );
    }

    if (er.savedListing && !er.focusedListing && !er.redirectTo) {
      panels.push(`
        <div class="d-flex flex-wrap justify-content-between align-items-center gap-2 p-3 rounded border bg-white mb-2">
          <span class="small fw-semibold">${escapeHtml(er.savedListing.title)} is in your saved stays.</span>
          <div class="d-flex flex-wrap gap-2">
            <a href="/listings/${escapeHtml(er.savedListing._id)}" class="gs-btn gs-btn-primary gs-btn-sm">View Details</a>
            <a href="/saved" class="gs-btn gs-btn-outline gs-btn-sm">Open Saved Stays</a>
            ${renderBookNowButton(er.savedListing)}
          </div>
        </div>
      `);
    }
    if (er.focusedListing && er.layoutMode !== "confirmation_required" && !er.bookingRecord) {
      panels.push(renderSpotlightCard(er.focusedListing, er.savedListing));
    }
    if (er.comparison) {
      panels.push(renderComparisonPanel(er.comparison));
    } else if (
      er.listings &&
      er.listings.length > 0 &&
      er.layoutMode !== "confirmation_required" &&
      er.layoutMode !== "diagnostic" &&
      !er.selectionPrompt &&
      !(er.focusedListing && er.listings.length === 1) &&
      !er.bookingRecord
    ) {
      panels.push(renderListingCards(er.listings));
    }

    if (er.layoutMode === "confirmation_required" && er.confirmationPayload) {
      panels.push(`
        <section class="gs-detail-panel">
          <p class="small text-muted mb-3">
            Are you sure you want to delete <strong>${escapeHtml(er.confirmationPayload.listingTitle)}</strong>? This cannot be undone.
          </p>
          <button
            type="button"
            class="gs-btn gs-btn-danger-outline gs-btn-sm js-confirm-destructive-btn"
            data-prompt="${escapeHtml(er.confirmationPayload.rawPrompt)}"
            data-listing-id="${escapeHtml(er.confirmationPayload.listingId)}"
          >
            Confirm Deletion
          </button>
        </section>
      `);
    }

    const friendlyMsg = buildFriendlyAssistantMessage(exec);
    const bodyHtml = searchFeedback
      ? `${renderSearchFeedbackCard(searchFeedback)}${panels.join("")}`
      : `
        ${friendlyMsg ? `<p class="gs-claude-summary-lead">${escapeHtml(friendlyMsg)}</p>` : ""}
        ${panels.join("")}
      `;

    renderToActiveTurn(bodyHtml, exec.rawPrompt);
    wireDynamicActions();

    if (er.savedListing || er.unsavedListing) {
      refreshNavSavedCount();
    }
  }

  let activeAssistantSlot = null;

  function renderAvatarBadge() {
    return `
      <div class="gs-claude-avatar gs-claude-avatar-md" aria-hidden="true">
        <img src="/images/gramastay-icon.png" alt="" onerror="this.style.display='none';this.nextElementSibling.style.display='inline-flex';">
        <i class="fa-solid fa-compass" style="display:none;"></i>
      </div>
    `;
  }

  function startConversationTurn(userPromptText) {
    setConversationMode(true);
    if (recentDrawer && !recentDrawer.classList.contains("d-none")) {
      recentDrawer.classList.add("d-none");
      recentDrawerBtn?.setAttribute("aria-expanded", "false");
    }

    const userRow = document.createElement("div");
    userRow.className = "gs-claude-user-turn";
    userRow.innerHTML = `<div class="gs-claude-user-bubble">${escapeHtml(userPromptText)}</div>`;
    outputRoot.appendChild(userRow);

    const assistantRow = document.createElement("article");
    assistantRow.className = "gs-claude-assistant-turn";
    assistantRow.innerHTML = `
      ${renderAvatarBadge()}
      <div class="gs-claude-assistant-body">
        <div class="gs-claude-assistant-head">
          <span class="gs-claude-assistant-name">GramaStay</span>
        </div>
        <div class="js-turn-content">
          <div class="d-flex align-items-center text-muted small py-1">
            <span class="gs-claude-typing-dots"><span></span><span></span><span></span></span>
            <span class="js-live-progress-text">Understanding your request...</span>
          </div>
        </div>
      </div>
    `;
    outputRoot.appendChild(assistantRow);
    activeAssistantSlot = assistantRow;
    assistantRow.scrollIntoView({ behavior: "smooth", block: "end" });
  }

  function updateLiveProgress(label) {
    if (!activeAssistantSlot) return;
    const progressEl = activeAssistantSlot.querySelector(".js-live-progress-text");
    if (progressEl) progressEl.textContent = label;
  }

  function renderToActiveTurn(innerHtml, fallbackPrompt = "") {
    if (!activeAssistantSlot || !outputRoot.contains(activeAssistantSlot)) {
      startConversationTurn(fallbackPrompt || "Request");
    }
    const contentEl = activeAssistantSlot.querySelector(".js-turn-content");
    if (contentEl) contentEl.innerHTML = innerHtml;
    activeAssistantSlot.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }

  async function refreshNavSavedCount() {
    const navCount = document.getElementById("navSavedCount");
    if (!navCount) return;
    try {
      const res = await fetch("/api/saved");
      if (!res.ok) return;
      const data = await res.json();
      if (data.ok && typeof data.count === "number") {
        navCount.textContent = String(data.count);
      }
    } catch (_) {}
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
              <button type="button" class="gs-prompt-link-btn js-ws-prompt text-start" data-prompt="${escapeHtml(log.rawPrompt)}">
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
    lastExecuteCall = { prompt: clean, extra };

    executeBtn.disabled = true;
    if (statusText) statusText.textContent = "";
    startConversationTurn(clean);
    promptInput.value = "";
    autoResizeTextarea();

    try {
      const parseRes = await fetch("/api/intent/parse", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          prompt: clean,
          ...(extra.selectedListingId ? { selectedListingId: extra.selectedListingId } : {}),
        }),
      });
      if (!parseRes.ok) {
        throw new Error(`Request failed (${parseRes.status})`);
      }
      const parseData = await parseRes.json();
      if (parseData.ok) {
        updateLiveProgress(getFriendlyProgressLabel(parseData.workflowPlan || []));
      }

      const execRes = await fetch("/api/intent/execute", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ prompt: clean, ...extra }),
      });
      if (!execRes.ok) {
        throw new Error(`Request failed (${execRes.status})`);
      }
      const execData = await execRes.json();
      if (!execData.ok) {
        throw new Error(execData.error?.message || "Workflow execution failed.");
      }

      renderAdaptiveOutput(execData);
      activeAssistantSlot = null;
      await refreshRecentHistory();

      if (execData.executionResult?.requiresAuthRedirect && window.GramaStayAuthModal && !window.GRAMASTAY_USER) {
        window.GramaStayAuthModal.openLogin({
          callback: () => runExecute(clean, extra),
        });
      } else if (execData.executionResult?.redirectTo) {
        const destUrl = execData.executionResult.redirectTo;
        setTimeout(() => {
          window.location.assign(destUrl);
        }, 350);
      }
    } catch (err) {
      console.error("[IntentOS] Execution error:", err);
      renderToActiveTurn(renderServerErrorCard(), clean);
      wireDynamicActions();
      activeAssistantSlot = null;
    } finally {
      executeBtn.disabled = false;
    }
  }

  function wireDynamicActions() {
    outputRoot
      .querySelectorAll(".js-recovery-run, .js-dest-suggestion-btn, .js-clear-filters-btn")
      .forEach((btn) => {
        if (btn.dataset.wired === "1") return;
        btn.dataset.wired = "1";
        btn.addEventListener("click", () => {
          const nextPrompt = btn.getAttribute("data-prompt");
          if (!nextPrompt) return;
          runExecute(nextPrompt);
        });
      });

    outputRoot.querySelectorAll(".js-toggle-all-dests").forEach((btn) => {
      if (btn.dataset.wired === "1") return;
      btn.dataset.wired = "1";
      btn.addEventListener("click", () => {
        const scope = btn.closest(".gs-empty-feedback") || outputRoot;
        const extras = scope.querySelectorAll(".js-extra-dest-chip");
        const showingAll = extras.length > 0 && !extras[0].classList.contains("d-none");
        extras.forEach((el) => el.classList.toggle("d-none", showingAll));
        const total = btn.getAttribute("data-total") || "";
        btn.textContent = showingAll ? `View all destinations (${total})` : "Show fewer destinations";
      });
    });

    outputRoot.querySelectorAll(".js-edit-search-btn").forEach((btn) => {
      if (btn.dataset.wired === "1") return;
      btn.dataset.wired = "1";
      btn.addEventListener("click", () => {
        promptInput.focus();
        promptInput.select?.();
      });
    });

    outputRoot.querySelectorAll("#retryIntentBtn").forEach((retryBtn) => {
      if (retryBtn.dataset.wired === "1") return;
      retryBtn.dataset.wired = "1";
      retryBtn.addEventListener("click", () => {
        if (lastExecuteCall) {
          runExecute(lastExecuteCall.prompt, lastExecuteCall.extra);
        }
      });
    });

    outputRoot.querySelectorAll(".js-select-stay-btn").forEach((btn) => {
      if (btn.dataset.wired === "1") return;
      btn.dataset.wired = "1";
      btn.addEventListener("click", () => {
        const listingId = btn.getAttribute("data-listing-id");
        const p = btn.getAttribute("data-prompt");
        if (!listingId || !p) return;
        runExecute(p, { selectedListingId: listingId });
      });
    });

    outputRoot.querySelectorAll(".js-confirm-booking-btn").forEach((confirmBookingBtn) => {
      if (confirmBookingBtn.dataset.wired === "1") return;
      confirmBookingBtn.dataset.wired = "1";
      confirmBookingBtn.addEventListener("click", () => {
        const p = confirmBookingBtn.getAttribute("data-prompt");
        const listingId = confirmBookingBtn.getAttribute("data-listing-id");
        if (!window.GRAMASTAY_USER && window.GramaStayAuthModal) {
          window.GramaStayAuthModal.openLogin({
            callback: () => runExecute(p, { confirmed: true, selectedListingId: listingId }),
          });
          return;
        }
        runExecute(p, { confirmed: true, selectedListingId: listingId });
      });
    });

    outputRoot.querySelectorAll(".js-book-stay-btn").forEach((bookBtn) => {
      if (bookBtn.dataset.wired === "1") return;
      bookBtn.dataset.wired = "1";
      bookBtn.addEventListener("click", () => {
        const listingId = bookBtn.getAttribute("data-listing-id");
        const title = bookBtn.getAttribute("data-title") || "this stay";
        if (!listingId) return;
        const promptText = `Book ${title}`;
        if (!window.GRAMASTAY_USER && window.GramaStayAuthModal) {
          window.GramaStayAuthModal.openLogin({
            callback: () => runExecute(promptText, { selectedListingId: listingId }),
          });
          return;
        }
        runExecute(promptText, { selectedListingId: listingId });
      });
    });

    outputRoot.querySelectorAll(".js-confirm-destructive-btn").forEach((confirmBtn) => {
      if (confirmBtn.dataset.wired === "1") return;
      confirmBtn.dataset.wired = "1";
      confirmBtn.addEventListener("click", () => {
        const p = confirmBtn.getAttribute("data-prompt");
        const listingId = confirmBtn.getAttribute("data-listing-id");
        runExecute(p, { confirmed: true, listingId });
      });
    });
  }

  function wirePromptChips(root = document) {
    root.querySelectorAll(".js-ws-prompt").forEach((btn) => {
      if (btn.dataset.wired === "1") return;
      btn.dataset.wired = "1";
      btn.addEventListener("click", () => {
        const prompt = btn.getAttribute("data-prompt");
        if (!prompt) return;
        runExecute(prompt);
      });
    });
  }

  form.addEventListener("submit", (e) => {
    e.preventDefault();
    runExecute(promptInput.value);
  });

  if (clearContextBtn) {
    clearContextBtn.addEventListener("click", async () => {
      await fetch("/api/intent/context/clear", { method: "POST" });
      outputRoot.innerHTML = "";
      activeAssistantSlot = null;
      promptInput.value = "";
      autoResizeTextarea();
      setConversationMode(false);
    });
  }

  wirePromptChips(document);

  const initialEl = document.getElementById("initialExecutionData");
  let bootedWithExecution = false;
  if (initialEl) {
    try {
      const initialExec = JSON.parse(initialEl.textContent || "null");
      if (initialExec) {
        bootedWithExecution = true;
        setConversationMode(true);
        lastExecuteCall = { prompt: initialExec.rawPrompt || promptInput.value, extra: {} };
        renderAdaptiveOutput(initialExec);
        activeAssistantSlot = null;
        if (initialExec.executionResult?.redirectTo) {
          const destUrl = initialExec.executionResult.redirectTo;
          setTimeout(() => {
            window.location.assign(destUrl);
          }, 350);
        }
      }
    } catch (_) {}
  }

  if (!bootedWithExecution) {
    setConversationMode(false);
  }
})();
