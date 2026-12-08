(() => {
  "use strict";

  const form = document.getElementById("intentWorkspaceForm");
  const promptInput = document.getElementById("intentPromptInput");
  const previewBtn = document.getElementById("previewPlanBtn");
  const executeBtn = document.getElementById("executeIntentBtn");
  const clearContextBtn = document.getElementById("clearContextBtn");
  const contextIndicator = document.getElementById("contextIndicator");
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

  function formatParserBadge(parserSource) {
    if (parserSource === "local_rag") {
      return `<span class="gs-status-badge gs-status-completed">Local Vector RAG</span>`;
    }
    if (parserSource === "local_nlp") {
      return `<span class="gs-status-badge gs-status-completed">Local NLP Router</span>`;
    }
    if (parserSource === "deterministic_fallback") {
      return `<span class="gs-status-badge gs-status-partial">Deterministic Fallback</span>`;
    }
    return `<span class="gs-status-badge gs-status-completed">Local Deterministic Engine</span>`;
  }

  function renderConstraintTags(params = {}) {
    const chips = [];
    if (params.title) chips.push(`Title: ${params.title}`);
    if (params.location) {
      const fullLoc = [params.location, params.state, params.country].filter(Boolean).join(", ");
      chips.push(`Location: ${fullLoc}`);
    }
    const priceVal = params.price ?? params.maxPricePerNight ?? params.maxPrice;
    if (priceVal !== undefined && priceVal !== null) {
      chips.push(
        params.price !== undefined
          ? `Price/Night: ₹${Number(priceVal).toLocaleString("en-IN")}`
          : `Max Price/Night: ₹${Number(priceVal).toLocaleString("en-IN")}`
      );
    }
    if (params.minPrice !== undefined) {
      chips.push(`Min Price: ₹${Number(params.minPrice).toLocaleString("en-IN")}`);
    }
    const guestCount = params.maxGuests ?? params.guests;
    if (guestCount) chips.push(`Guests: ${guestCount}`);
    if (params.checkIn) chips.push(`Check-in: ${params.checkIn}`);
    if (params.checkOut) chips.push(`Check-out: ${params.checkOut}`);
    if (params.propertyType) chips.push(`Type: ${params.propertyType}`);
    if (params.hostName) chips.push(`Host: ${params.hostName}`);
    if (params.limit) chips.push(`Limit: ${params.limit}`);
    if (params.sort) chips.push(`Sort: ${params.sort}`);
    if (params.selection) chips.push(`Selection: ${params.selection}`);
    if (Array.isArray(params.amenities) && params.amenities.length) {
      chips.push(`Amenities: ${params.amenities.join(", ")}`);
    }
    if (params.listingTitle) chips.push(`Target: "${params.listingTitle}"`);
    if (params.listingId) chips.push(`Listing ID: ${params.listingId}`);
    if (Array.isArray(params.compareBy) && params.compareBy.length) {
      chips.push(`Compare by: ${params.compareBy.join(", ")}`);
    }
    if (chips.length === 0) {
      return '<span class="small text-muted">No static filters — using action chain / session context</span>';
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
            <div class="gs-wf-step-main">
              <div class="d-flex flex-wrap align-items-center gap-2 mb-1">
                <span class="gs-tag fw-semibold">${escapeHtml(step.workflowAction || step.action || step.operation)}</span>
                ${
                  Array.isArray(step.dependsOn) && step.dependsOn.length > 0
                    ? `<span class="small text-muted">dependsOn: <code>${escapeHtml(step.dependsOn.join(", "))}</code></span>`
                    : `<span class="small text-muted">root action</span>`
                }
              </div>
              <div class="fw-semibold small">${idx + 1}. ${escapeHtml(step.title)}</div>
              ${
                step.detail
                  ? `<div class="small text-muted mt-1 gs-readable-copy">${escapeHtml(step.detail)}</div>`
                  : ""
              }
            </div>
            <div class="gs-wf-step-meta">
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

  function renderSelectionPromptPanel(selectionPrompt, rawPrompt) {
    if (!selectionPrompt || !Array.isArray(selectionPrompt.options) || !selectionPrompt.options.length) {
      return "";
    }
    return `
      <section class="gs-detail-panel border-warning-subtle">
        <div class="gs-eyebrow mb-1">Selection Required</div>
        <h2 class="gs-detail-heading">Choose a Homestay to Save &amp; Book</h2>
        <p class="small text-muted gs-readable-copy mb-3">${escapeHtml(selectionPrompt.message)}</p>
        <div class="row row-cols-1 row-cols-md-3 g-3">
          ${selectionPrompt.options
            .map((opt) => {
              const isRec = String(opt._id) === String(selectionPrompt.recommendedId);
              return `
                <div class="col">
                  <div class="border rounded p-3 h-100 d-flex flex-column ${isRec ? "border-success bg-light" : "bg-white"}">
                    <div class="d-flex justify-content-between align-items-center gap-2 mb-1">
                      <span class="small fw-semibold" style="color: var(--brand-forest);">${escapeHtml(opt.location)}</span>
                      ${isRec ? '<span class="gs-status-badge gs-status-completed">Recommended</span>' : ""}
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
      return `
        <section class="gs-detail-panel border-success">
          <div class="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-2">
            <div>
              <div class="gs-eyebrow mb-1">Database Verified</div>
              <h2 class="gs-detail-heading mb-0">Booking Confirmed</h2>
            </div>
            <span class="gs-status-badge gs-status-completed">${escapeHtml(bookingRecord.status)}</span>
          </div>
          <p class="small text-muted mb-3">
            Your booking has been persisted and verified in MongoDB.
          </p>
          <div class="row g-2 small mb-3">
            <div class="col-sm-6"><strong>Reference:</strong> <code>${escapeHtml(bookingRecord.referenceCode)}</code></div>
            <div class="col-sm-6"><strong>Booking ID:</strong> <code>${escapeHtml(bookingRecord.bookingId)}</code></div>
            <div class="col-sm-6"><strong>Property:</strong> ${escapeHtml(bookingRecord.listingTitle)} (${escapeHtml(bookingRecord.location)})</div>
            <div class="col-sm-6"><strong>Guests:</strong> ${escapeHtml(bookingRecord.guests)}</div>
            <div class="col-sm-6"><strong>Check-in:</strong> ${escapeHtml(bookingRecord.checkIn)}</div>
            <div class="col-sm-6"><strong>Check-out:</strong> ${escapeHtml(bookingRecord.checkOut)} (${escapeHtml(bookingRecord.nights)} ${bookingRecord.nights === 1 ? "night" : "nights"})</div>
            <div class="col-sm-6"><strong>Total Paid / Quoted:</strong> &#8377;${Number(bookingRecord.totalPrice).toLocaleString("en-IN")}</div>
          </div>
          <div class="d-flex flex-wrap gap-2">
            <a href="/profile" class="gs-btn gs-btn-primary gs-btn-sm">View in Profile</a>
            <a href="/listings/${escapeHtml(bookingRecord.listingId)}" class="gs-btn gs-btn-outline gs-btn-sm">View Property</a>
          </div>
        </section>
      `;
    }

    if (!bookingSummary && !bookingConfirmationPayload) return "";
    const sum = bookingSummary || bookingConfirmationPayload;

    return `
      <section class="gs-detail-panel border-success-subtle">
        <div class="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-2">
          <div>
            <div class="gs-eyebrow mb-1">Booking Summary</div>
            <h2 class="gs-detail-heading mb-0">${escapeHtml(sum.title || sum.listingTitle)}</h2>
          </div>
          <span class="gs-status-badge gs-status-requires_clarification">
            ${bookingConfirmationPayload ? "Confirmation Required" : "Summary Ready"}
          </span>
        </div>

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
              id="confirmBookingBtn"
              class="gs-btn gs-btn-primary gs-btn-sm"
              data-prompt="${escapeHtml(bookingConfirmationPayload.rawPrompt)}"
              data-listing-id="${escapeHtml(bookingConfirmationPayload.listingId)}"
            >
              Confirm &amp; Book Stay (&#8377;${Number(bookingConfirmationPayload.totalPrice).toLocaleString("en-IN")})
            </button>
            <a
              href="/payment?listingId=${escapeHtml(bookingConfirmationPayload.listingId)}&checkIn=${escapeHtml(bookingConfirmationPayload.checkIn)}&checkOut=${escapeHtml(bookingConfirmationPayload.checkOut)}&guests=${escapeHtml(bookingConfirmationPayload.guests)}"
              class="gs-btn gs-btn-outline gs-btn-sm"
            >
              Proceed to Payment
            </a>
            <a href="/listings/${escapeHtml(bookingConfirmationPayload.listingId)}" class="gs-btn gs-btn-outline gs-btn-sm">
              Inspect Property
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
          <div>
            <div class="gs-eyebrow mb-1">Selected Property Spotlight</div>
            <h2 class="gs-detail-heading mb-0">${escapeHtml(listing.title)}</h2>
          </div>
          <div class="d-flex align-items-center gap-2">
            ${
              isAlsoSaved
                ? `<span class="gs-status-badge gs-status-completed"><i class="fa-solid fa-bookmark me-1"></i>Saved to Shortlist</span>`
                : ""
            }
            <a href="/listings/${escapeHtml(listing._id)}" class="gs-btn gs-btn-primary gs-btn-sm">
              Open Full Property Page
            </a>
          </div>
        </div>

        <div class="row g-3 align-items-center">
          <div class="col-md-5">
            <img
              src="${escapeHtml(listing.image?.url || "https://images.unsplash.com/photo-1566073771259-6a8506099945?w=800")}"
              alt="${escapeHtml(listing.title)}"
              class="w-100 rounded border"
              style="height: 210px; object-fit: cover;"
            />
          </div>
          <div class="col-md-7">
            <div class="gs-stay-loc mb-1">
              ${escapeHtml(listing.location)}${listing.state ? ", " + escapeHtml(listing.state) : ""}, ${escapeHtml(listing.country || "India")}
            </div>
            <p class="small text-muted mb-2">${escapeHtml(listing.description || "")}</p>
            <div class="d-flex flex-wrap gap-2 mb-2">
              <span class="gs-tag fw-bold">&#8377;${Number(listing.price).toLocaleString("en-IN")} / night</span>
              <span class="gs-tag text-capitalize">${escapeHtml(listing.propertyType || "homestay")}</span>
              <span class="gs-tag">Up to ${escapeHtml(listing.maxGuests || 2)} guests</span>
              ${
                listing.rating !== null && listing.rating !== undefined
                  ? `<span class="gs-tag"><i class="fa-solid fa-star text-success me-1"></i>${listing.rating.toFixed(1)} (${listing.reviewCount || 0})</span>`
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
                    ${String(l._id) === hl.lowestPriceId && items.length > 1 ? '<div class="small text-success">Lowest rate</div>' : ""}
                  </td>
                `
                  )
                  .join("")}
              </tr>
              ${
                comparison.nights
                  ? `
                <tr>
                  <th>Total (${comparison.nights} ${comparison.nights === 1 ? "night" : "nights"})</th>
                  ${items
                    .map(
                      (l) => `
                    <td class="${String(l._id) === hl.lowestPriceId ? "gs-highlight-cell" : ""}">
                      &#8377;${Number(l.totalPrice ?? l.price * comparison.nights).toLocaleString("en-IN")}
                      ${comparison.checkIn ? `<div class="small text-muted">${escapeHtml(comparison.checkIn)} &rarr; ${escapeHtml(comparison.checkOut)}</div>` : ""}
                    </td>
                  `
                    )
                    .join("")}
                </tr>
              `
                  : ""
              }
              <tr>
                <th>Availability</th>
                ${items
                  .map(
                    (l) =>
                      `<td>${escapeHtml(l.availabilityReason || (l.isAvailable !== false ? "Available" : "Unavailable"))}</td>`
                  )
                  .join("")}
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

  let lastExecuteCall = null;

  function buildPreservedDestinationPrompt(destination, preserved = {}) {
    const parts = [];
    if (preserved.limit) {
      parts.push(`Find ${preserved.limit} homestays in ${destination}`);
    } else {
      parts.push(`Find stays in ${destination}`);
    }
    if (preserved.guests) {
      parts.push(`for ${preserved.guests} guests`);
    }
    if (preserved.maxPricePerNight) {
      parts.push(`under ₹${Number(preserved.maxPricePerNight)}`);
    }
    if (Array.isArray(preserved.amenities) && preserved.amenities.length > 0) {
      parts.push(`with ${preserved.amenities.join(" and ")}`);
    }
    if (preserved.checkIn && preserved.checkOut) {
      parts.push(`check in ${preserved.checkIn} check out ${preserved.checkOut}`);
    }
    return parts.join(", ");
  }

  function getFriendlyStatusMeta(status, searchFeedback) {
    if (searchFeedback) {
      return {
        label: searchFeedback.statusLabel || "No matches",
        badgeClass: "gs-status-no_matches",
      };
    }
    if (status === "failed") {
      return { label: "Action needed", badgeClass: "gs-status-action_needed" };
    }
    if (status === "requires_clarification") {
      return { label: "Action needed", badgeClass: "gs-status-requires_clarification" };
    }
    if (status === "unavailable") {
      return { label: "Unavailable", badgeClass: "gs-status-action_needed" };
    }
    if (status === "partial" || status === "partial_match") {
      return { label: "Partial match", badgeClass: "gs-status-partial" };
    }
    return { label: formatStatusLabel(status), badgeClass: `gs-status-${status || "pending"}` };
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
          ? `
        <button type="button" class="gs-btn gs-btn-outline gs-btn-sm mt-3 js-toggle-all-dests" data-total="${destinations.length}">
          View all destinations (${destinations.length})
        </button>
      `
          : ""
      }
    `;
  }

  function renderSearchFeedbackCard(feedback) {
    if (!feedback) return "";
    const isUnsupported = feedback.type === "unsupported_destination";
    const isFilters = feedback.type === "restrictive_filters";
    const iconClass = isUnsupported
      ? "fa-location-dot"
      : isFilters
      ? "fa-sliders"
      : "fa-calendar-xmark";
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
          <span class="gs-status-badge gs-status-no_matches">
            ${escapeHtml(feedback.statusLabel || "No matches")}
          </span>
        </div>

        ${
          Array.isArray(feedback.suggestions) && feedback.suggestions.length > 0
            ? `
          <ul class="gs-empty-suggestions">
            ${feedback.suggestions.map((s) => `<li>${escapeHtml(s)}</li>`).join("")}
          </ul>
        `
            : ""
        }

        ${
          !isUnsupported
            ? `
          <div class="d-flex flex-wrap gap-2 mt-3">
            <button type="button" class="gs-btn gs-btn-primary gs-btn-sm js-edit-search-btn">
              Edit search
            </button>
            <button
              type="button"
              class="gs-btn gs-btn-outline gs-btn-sm js-clear-filters-btn"
              data-prompt="${escapeHtml(clearFiltersPrompt)}"
            >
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
      <section class="gs-empty-feedback" role="alert">
        <div class="gs-empty-feedback-top">
          <div class="d-flex align-items-start gap-3">
            <span class="gs-empty-icon-wrap" aria-hidden="true">
              <i class="fa-solid fa-wifi"></i>
            </span>
            <div>
              <h2 class="gs-empty-title">Something went wrong</h2>
              <p class="gs-empty-desc">We couldn't load your stays right now. Please try again.</p>
            </div>
          </div>
          <span class="gs-status-badge gs-status-action_needed">Action needed</span>
        </div>
        <div class="d-flex flex-wrap gap-2 mt-3">
          <button type="button" id="retryIntentBtn" class="gs-btn gs-btn-primary gs-btn-sm">
            Retry
          </button>
          <button type="button" class="gs-btn gs-btn-outline gs-btn-sm js-edit-search-btn">
            Edit search
          </button>
        </div>
      </section>
    `;
  }

  function renderListingDraftCard(draft, actionLink) {
    if (!draft || (!draft.title && !draft.location && !draft.price)) return "";
    const href = actionLink?.href || "/listings/new";
    const label = actionLink?.label || "Create Listing";
    return `
      <section class="gs-detail-panel border-success-subtle">
        <div class="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-3">
          <div>
            <div class="gs-eyebrow mb-1">Extracted Listing Draft</div>
            <h2 class="gs-detail-heading mb-0">${escapeHtml(draft.title || "New Stay Listing")}</h2>
          </div>
          <span class="gs-status-badge gs-status-completed">Ready to Review</span>
        </div>
        ${draft.description ? `<p class="small text-muted gs-readable-copy mb-3">${escapeHtml(draft.description)}</p>` : ""}
        <div class="row g-2 small mb-3">
          ${draft.location ? `<div class="col-sm-6"><strong>Location:</strong> ${escapeHtml([draft.location, draft.state, draft.country].filter(Boolean).join(", "))}</div>` : ""}
          ${draft.price !== undefined && draft.price !== null ? `<div class="col-sm-6"><strong>Nightly Price:</strong> &#8377;${Number(draft.price).toLocaleString("en-IN")}</div>` : ""}
          ${draft.propertyType ? `<div class="col-sm-6"><strong>Property Type:</strong> ${escapeHtml(draft.propertyType)}</div>` : ""}
          ${draft.maxGuests ? `<div class="col-sm-6"><strong>Max Guests:</strong> ${escapeHtml(draft.maxGuests)}</div>` : ""}
          ${draft.checkIn ? `<div class="col-sm-6"><strong>Check-in:</strong> ${escapeHtml(draft.checkIn)}</div>` : ""}
          ${draft.checkOut ? `<div class="col-sm-6"><strong>Check-out:</strong> ${escapeHtml(draft.checkOut)}</div>` : ""}
          ${draft.hostName ? `<div class="col-sm-6"><strong>Host Name:</strong> ${escapeHtml(draft.hostName)}</div>` : ""}
          ${Array.isArray(draft.houseRules) && draft.houseRules.length ? `<div class="col-12"><strong>House Rules:</strong> ${escapeHtml(draft.houseRules.join(", "))}</div>` : ""}
        </div>
        ${
          Array.isArray(draft.amenities) && draft.amenities.length
            ? `<div class="d-flex flex-wrap gap-1 mb-3">${draft.amenities.map((a) => `<span class="gs-tag">${escapeHtml(a)}</span>`).join("")}</div>`
            : ""
        }
        <a href="${escapeHtml(href)}" class="gs-btn gs-btn-primary gs-btn-sm js-open-create-form">
          ${escapeHtml(label)} &amp; Pre-fill Form
        </a>
      </section>
    `;
  }

  function renderRagAnswerPanel(ragAnswer) {
    if (!ragAnswer || !ragAnswer.answer) return "";
    return `
      <section class="gs-detail-panel border-success-subtle">
        <div class="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-2">
          <div>
            <div class="gs-eyebrow mb-1">Local Vector RAG Knowledge Answer</div>
            <h2 class="gs-detail-heading mb-0">${escapeHtml(ragAnswer.query)}</h2>
          </div>
          <span class="gs-status-badge gs-status-completed">Grounded Answer</span>
        </div>
        <div class="gs-readable-copy mb-3" style="white-space: pre-line;">${escapeHtml(ragAnswer.answer)}</div>
        ${
          Array.isArray(ragAnswer.sources) && ragAnswer.sources.length > 0
            ? `
          <div class="gs-eyebrow mb-2">Retrieved Sources</div>
          <div class="d-grid gap-2">
            ${ragAnswer.sources
              .map(
                (src) => `
              <div class="gs-rag-source-card d-flex flex-wrap justify-content-between align-items-center gap-2">
                <div>
                  <div class="fw-semibold small">${escapeHtml(src.title)}</div>
                  <div class="small text-muted">${escapeHtml(src.sourceType.replace(/_/g, " "))}${src.location ? ` &middot; ${escapeHtml(src.location)}` : ""} &middot; Relevance ${Math.round((src.score || 0) * 100)}%</div>
                </div>
                ${src.url ? `<a href="${escapeHtml(src.url)}" class="gs-btn gs-btn-outline gs-btn-sm">Open</a>` : ""}
              </div>
            `
              )
              .join("")}
          </div>
        `
            : ""
        }
      </section>
    `;
  }

  function renderAdaptiveOutput(exec) {
    const er = exec.executionResult || {};
    const ver = exec.verification || { checks: [] };
    const errs = exec.errors || [];
    const searchFeedback = er.searchFeedback || null;
    const statusMeta = getFriendlyStatusMeta(exec.status, searchFeedback);

    if (er.listingDraft) {
      try {
        sessionStorage.setItem("gs_pending_listing_draft", JSON.stringify(er.listingDraft));
      } catch (_) {}
    }

    const panels = [];

    if (er.redirectTo) {
      panels.push(`
        <section class="gs-detail-panel border-success-subtle">
          <div class="d-flex flex-wrap justify-content-between align-items-center gap-2">
            <div>
              <div class="gs-eyebrow mb-1">Natural-Language Navigation</div>
              <h2 class="gs-detail-heading mb-1">Opening ${escapeHtml(er.actionLink?.label || er.redirectTo)}</h2>
              <p class="small text-muted mb-0">Navigating automatically to <code>${escapeHtml(er.redirectTo)}</code>...</p>
            </div>
            <a href="${escapeHtml(er.redirectTo)}" class="gs-btn gs-btn-primary gs-btn-sm">
              Continue Now
            </a>
          </div>
        </section>
      `);
    }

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

    if (er.savedListing && !er.focusedListing) {
      panels.push(`
        <div class="alert alert-success d-flex justify-content-between align-items-center" role="alert">
          <div><strong>Saved to Shortlist:</strong> ${escapeHtml(er.savedListing.title)}</div>
          <a href="/saved" class="gs-btn gs-btn-outline gs-btn-sm">View Saved Stays</a>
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
      !(er.focusedListing && er.listings.length === 1)
    ) {
      panels.push(renderListingCards(er.listings));
    }

    if (er.layoutMode === "diagnostic" && Array.isArray(er.diagnostics)) {
      panels.push(`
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
      `);
    } else if (er.layoutMode === "history" && Array.isArray(er.historyItems)) {
      panels.push(`
        <section class="gs-detail-panel">
          <div class="d-flex justify-content-between align-items-center mb-3">
            <h2 class="gs-detail-heading mb-0">Recent Execution History</h2>
            <a href="/history" class="gs-btn gs-btn-outline gs-btn-sm">Open Full Audit Log</a>
          </div>
          <div class="table-responsive">
            <table class="table table-sm align-middle small mb-0">
              <thead><tr><th>Request</th><th>Objective</th><th>Status</th><th>Results</th></tr></thead>
              <tbody>
                ${er.historyItems
                  .map(
                    (h) => `
                  <tr>
                    <td>${escapeHtml(h.rawPrompt)}</td>
                    <td><span class="gs-tag">${escapeHtml(h.objective || h.intentType)}</span></td>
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
      `);
    } else if (er.layoutMode === "confirmation_required" && er.confirmationPayload) {
      panels.push(`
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
      `);
    }

    const recoveryHtml =
      (er.recoveryActions && er.recoveryActions.length) || er.actionLink
        ? `
      <div class="d-flex flex-wrap gap-2 mt-3">
        ${
          er.actionLink
            ? er.actionLink.href.startsWith("/login")
              ? `<button type="button" class="gs-btn gs-btn-primary gs-btn-sm js-ws-auth-resume" data-prompt="${escapeHtml(exec.rawPrompt)}">${escapeHtml(er.actionLink.label)}</button>`
              : `<a href="${escapeHtml(er.actionLink.href)}" class="gs-btn gs-btn-primary gs-btn-sm">${escapeHtml(er.actionLink.label)}</a>`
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

    const pipelineSectionHtml = `
      <section class="${searchFeedback ? "" : "gs-detail-panel"}">
        <div class="d-flex flex-wrap justify-content-between align-items-start gap-2 pb-3 mb-3 border-bottom">
          <div>
            <div class="gs-eyebrow mb-1">Parsed Objective &amp; Action Pipeline</div>
            <div class="fw-semibold mb-1">${escapeHtml(exec.objective || exec.rawPrompt)}</div>
            <div class="d-flex flex-wrap align-items-center gap-2">
              ${formatParserBadge(exec.parserSource, exec.llmInfo)}
              <span class="gs-tag">${escapeHtml((exec.actions || []).length || (exec.workflowSteps || []).length)} actions</span>
              <span class="small text-muted">Confidence: ${Math.round((exec.confidence || 0) * 100)}%</span>
            </div>
          </div>
          <span class="gs-status-badge ${escapeHtml(statusMeta.badgeClass)}">
            ${escapeHtml(statusMeta.label)}
          </span>
        </div>

        <div class="d-flex flex-wrap gap-2 mb-3">
          ${renderConstraintTags(exec.extractedParams)}
        </div>

        <div class="gs-eyebrow mb-2">Dependency-Ordered Execution Trace</div>
        ${renderWorkflowSteps(exec.workflowSteps)}
      </section>
    `;

    const nonSearchErrorHtml =
      !searchFeedback && errs.length
        ? `
      <div class="gs-empty-suggestions mt-2 mb-3">
        ${errs
          .map(
            (e) =>
              `<div class="small mb-1"><strong>${escapeHtml(e.message)}</strong>${
                e.recoveryHint ? ` <span class="text-muted">${escapeHtml(e.recoveryHint)}</span>` : ""
              }</div>`
          )
          .join("")}
      </div>
    `
        : "";

    const verificationSectionHtml = `
      <section class="${searchFeedback ? "mt-4 pt-3 border-top" : "gs-detail-panel"}">
        <div class="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-2">
          <h2 class="gs-detail-heading mb-0">Verification &amp; Outcome</h2>
          <span class="gs-status-badge ${escapeHtml(statusMeta.badgeClass)}">
            ${escapeHtml(statusMeta.label)}
          </span>
        </div>
        <p class="mb-2 gs-readable-copy">${escapeHtml(er.summary || "")}</p>

        ${nonSearchErrorHtml}

        ${
          ver.checks && ver.checks.length
            ? `
          <ul class="list-unstyled small mb-0">
            ${ver.checks
              .map(
                (c) => `
              <li class="py-1">
                <i class="fa-solid ${c.passed ? "fa-check text-success" : "fa-circle-info text-muted"} me-2"></i>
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

        ${!searchFeedback ? recoveryHtml : ""}
      </section>
    `;

    if (searchFeedback) {
      outputRoot.innerHTML = `
        ${renderSearchFeedbackCard(searchFeedback)}
        ${panels.join("")}
        <details class="gs-tech-details">
          <summary class="gs-tech-summary">
            <span>View workflow &amp; technical details</span>
            <span class="small fw-normal">Execution log &amp; parameters</span>
          </summary>
          ${pipelineSectionHtml}
          ${verificationSectionHtml}
        </details>
      `;
    } else {
      outputRoot.innerHTML = `
        ${pipelineSectionHtml}
        ${verificationSectionHtml}
        ${panels.join("")}
      `;
    }

    wireDynamicActions();

    if (er.savedListing || er.unsavedListing) {
      refreshNavSavedCount();
    }
    if (er.listings && er.listings.length > 0 && contextIndicator && clearContextBtn) {
      contextIndicator.classList.remove("d-none");
      clearContextBtn.classList.remove("d-none");
    }
  }

  function renderPlanPreview(parseResponse) {
    const { parsed, workflowPlan, objective, parserSource, llmInfo } = parseResponse;
    const runningPreview = (workflowPlan || []).map((s, idx) => ({
      ...s,
      status: idx === 0 ? "running" : "pending",
      detail: idx === 0 ? "Executing dependency graph..." : "",
    }));

    outputRoot.innerHTML = `
      <section class="gs-detail-panel">
        <div class="d-flex justify-content-between align-items-start gap-2 pb-3 mb-3 border-bottom">
          <div>
            <div class="gs-eyebrow mb-1">Planned Action Graph Preview</div>
            <div class="fw-semibold mb-1">${escapeHtml(objective || parsed.objective)}</div>
            <div class="d-flex flex-wrap align-items-center gap-2">
              ${formatParserBadge(parserSource, llmInfo)}
              <span class="gs-tag">${escapeHtml((parsed.actions || []).length)} actions</span>
            </div>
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
              <div class="d-flex justify-content-between align-items-center gap-2 mb-1">
                <span class="gs-tag">${escapeHtml(log.intentType)}</span>
                <span class="gs-status-badge gs-status-${escapeHtml(log.status)}">${escapeHtml(log.status)}</span>
              </div>
              <button type="button" class="gs-prompt-link-btn js-ws-prompt" data-prompt="${escapeHtml(log.rawPrompt)}">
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
    previewBtn.disabled = true;
    statusText.textContent = "Understanding objective with IntentOS...";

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
        renderPlanPreview(parseData);
      }

      statusText.textContent = "Executing action pipeline against MongoDB...";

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
      const statusMeta = getFriendlyStatusMeta(
        execData.status,
        execData.executionResult?.searchFeedback
      );
      statusText.textContent = statusMeta.label;
      await refreshRecentHistory();
      if (execData.executionResult?.requiresAuthRedirect && window.GramaStayAuthModal && !window.GRAMASTAY_USER) {
        const dest = execData.executionResult.intendedDestination || "/";
        window.GramaStayAuthModal.openLogin({ type: "navigate", href: dest });
      } else if (execData.executionResult?.redirectTo) {
        statusText.textContent = `Opening ${execData.executionResult.redirectTo}...`;
        window.location.assign(execData.executionResult.redirectTo);
      }
    } catch (err) {
      console.error("[IntentOS] Search/execution error:", err);
      outputRoot.innerHTML = renderServerErrorCard();
      wireDynamicActions();
      statusText.textContent = "Connection issue";
    } finally {
      executeBtn.disabled = false;
      previewBtn.disabled = false;
    }
  }

  function wireDynamicActions() {
    outputRoot
      .querySelectorAll(".js-recovery-run, .js-dest-suggestion-btn, .js-clear-filters-btn")
      .forEach((btn) => {
        btn.addEventListener("click", () => {
          const nextPrompt = btn.getAttribute("data-prompt");
          if (!nextPrompt) return;
          promptInput.value = nextPrompt;
          runExecute(nextPrompt);
        });
      });

    outputRoot.querySelectorAll(".js-toggle-all-dests").forEach((btn) => {
      btn.addEventListener("click", () => {
        const extras = outputRoot.querySelectorAll(".js-extra-dest-chip");
        const showingAll =
          extras.length > 0 && !extras[0].classList.contains("d-none");
        extras.forEach((el) => el.classList.toggle("d-none", showingAll));
        const total = btn.getAttribute("data-total") || "";
        btn.textContent = showingAll
          ? `View all destinations (${total})`
          : "Show fewer destinations";
      });
    });

    outputRoot.querySelectorAll(".js-edit-search-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        promptInput.focus();
        promptInput.select?.();
        promptInput.scrollIntoView({ behavior: "smooth", block: "center" });
      });
    });

    const retryBtn = document.getElementById("retryIntentBtn");
    if (retryBtn) {
      retryBtn.addEventListener("click", () => {
        if (lastExecuteCall) {
          runExecute(lastExecuteCall.prompt, lastExecuteCall.extra);
        } else {
          runExecute(promptInput.value);
        }
      });
    }

    outputRoot.querySelectorAll(".js-select-stay-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const listingId = btn.getAttribute("data-listing-id");
        const p = btn.getAttribute("data-prompt");
        if (!listingId || !p) return;
        runExecute(p, { selectedListingId: listingId });
      });
    });

    outputRoot.querySelectorAll(".js-ws-auth-resume").forEach((btn) => {
      btn.addEventListener("click", () => {
        const p = btn.getAttribute("data-prompt");
        if (window.GramaStayAuthModal && !window.GRAMASTAY_USER) {
          window.GramaStayAuthModal.openLogin({
            callback: () => p && runExecute(p),
          });
        } else if (p) {
          runExecute(p);
        }
      });
    });

    const confirmBookingBtn = document.getElementById("confirmBookingBtn");
    if (confirmBookingBtn) {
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
    }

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
      statusText.textContent = "Parsing objective...";
      try {
        const res = await fetch("/api/intent/parse", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ prompt: clean }),
        });
        const data = await res.json();
        if (data.ok) {
          renderPlanPreview(data);
          statusText.textContent = `Plan ready (${data.parserSource})`;
        }
      } catch (err) {
        console.error("[IntentOS] Plan preview error:", err);
        outputRoot.innerHTML = renderServerErrorCard();
        wireDynamicActions();
        statusText.textContent = "Connection issue";
      }
    });
  }

  if (clearContextBtn) {
    clearContextBtn.addEventListener("click", async () => {
      await fetch("/api/intent/context/clear", { method: "POST" });
      if (contextIndicator) contextIndicator.classList.add("d-none");
      clearContextBtn.classList.add("d-none");
      statusText.textContent = "Session context cleared";
    });
  }

  wirePromptChips(document);

  const initialEl = document.getElementById("initialExecutionData");
  if (initialEl) {
    try {
      const initialExec = JSON.parse(initialEl.textContent || "null");
      if (initialExec) {
        lastExecuteCall = { prompt: initialExec.rawPrompt || promptInput.value, extra: {} };
        renderAdaptiveOutput(initialExec);
        const statusMeta = getFriendlyStatusMeta(
          initialExec.status,
          initialExec.executionResult?.searchFeedback
        );
        statusText.textContent = statusMeta.label;
        if (initialExec.executionResult?.redirectTo) {
          window.location.assign(initialExec.executionResult.redirectTo);
        }
      }
    } catch (_) {}
  }
})();
