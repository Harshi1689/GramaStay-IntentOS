const { PROPERTY_TYPES, KNOWN_AMENITIES } = require("../models/listing");
const { INTENT_TYPES } = require("../models/intentLog");
const { resolveNaturalDates } = require("../utils/dateUtils");
const { resolveNavigationIntent } = require("./navigationService");
const { isInformationalRagQuery } = require("./localNlp");
const {
  SELECTION_MODES,
  SORT_MODES,
  validateActionPlan,
} = require("./actionRegistry");

const KNOWN_DESTINATIONS = [
  "Coorg",
  "Chikmagalur",
  "Wayanad",
  "Gokarna",
  "Hampi",
  "Munnar",
  "Alleppey",
  "Rishikesh",
  "Udaipur",
  "Spiti Valley",
  "Spiti",
  "Malibu",
  "New Hampshire",
  "Karnataka",
  "Kerala",
  "Uttarakhand",
  "Rajasthan",
  "Himachal Pradesh",
];

const AMENITY_PATTERNS = [
  { key: "wifi", regex: /\b(wi-?fi|wifi|internet|wireless)\b/i },
  { key: "parking", regex: /\b(parking|car\s+park)\b/i },
  { key: "breakfast", regex: /\b(breakfast|meals?)\b/i },
  { key: "kitchen", regex: /\b(kitchen|kitchenette|cooking)\b/i },
  { key: "ac", regex: /\b(ac|air\s*condition(ing|ed)?)\b/i },
  { key: "garden", regex: /\b(garden|lawn|courtyard)\b/i },
  { key: "mountain-view", regex: /\b(mountain|hill|valley)[\s-]+views?\b/i },
  { key: "pet-friendly", regex: /\b(pet[\s-]?friendly|pets?\s+allowed|dog)\b/i },
  { key: "workspace", regex: /\b(workspace|work\s*desk|remote\s*work)\b/i },
  { key: "bonfire", regex: /\b(bonfire|campfire|fireplace)\b/i },
  { key: "lake-view", regex: /\b(lake|backwater|river)[\s-]+views?\b/i },
  { key: "pool", regex: /\b(pool|swimming\s*pool)\b/i },
];

const WORD_NUMBERS = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
};

const NON_DESTINATION_STOPWORDS = new Set([
  "india",
  "budget",
  "price",
  "night",
  "wifi",
  "wi-fi",
  "parking",
  "breakfast",
  "kitchen",
  "details",
  "history",
  "saved",
  "list",
  "total",
  "general",
  "all",
  "this",
  "that",
  "these",
  "those",
  "today",
  "tomorrow",
]);

function extractWordOrDigitNumber(token) {
  if (!token) return null;
  const lower = String(token).toLowerCase().trim();
  if (WORD_NUMBERS[lower] !== undefined) return WORD_NUMBERS[lower];
  const n = Number(lower.replace(/,/g, ""));
  return Number.isFinite(n) ? n : null;
}

function extractLocation(text) {
  for (const dest of KNOWN_DESTINATIONS) {
    const rx = new RegExp(`\\b${dest.replace(/\s+/g, "\\s+")}\\b`, "i");
    if (rx.test(text)) {
      return dest === "Spiti" ? "Spiti Valley" : dest;
    }
  }

  const inMatch = text.match(
    /\b(?:in|at|near|around)\s+([A-Z][a-zA-Z]+(?:\s+[A-Z][a-zA-Z]+)?)/
  );
  if (inMatch) {
    const candidate = inMatch[1].trim();
    if (!NON_DESTINATION_STOPWORDS.has(candidate.toLowerCase())) {
      return candidate;
    }
  }

  const lowerInMatch = text.match(
    /\b(?:in|at|near|around)\s+([a-z]{3,20})\b(?=\s+(?:for|under|below|with|within|above|over|less|max|on|and|,|$))/i
  );
  if (lowerInMatch) {
    const cand = lowerInMatch[1].trim();
    if (!NON_DESTINATION_STOPWORDS.has(cand.toLowerCase())) {
      return cand.charAt(0).toUpperCase() + cand.slice(1).toLowerCase();
    }
  }

  return null;
}

function extractExplicitSelectionHint(text) {
  const lower = text.toLowerCase();
  if (/\b(cheapest|lowest\s+price|least\s+expensive)\b/i.test(lower)) {
    return "cheapest";
  }
  if (/\b(most\s+expensive|costliest|priciest)\b/i.test(lower)) {
    return "most_expensive";
  }
  if (/\b(highest\s+rated|best\s+rated|top\s+rated)\b/i.test(lower)) {
    return "highest_rated";
  }
  if (/\b(most\s+amenities|most\s+facilities|best\s+equipped)\b/i.test(lower)) {
    return "most_amenities";
  }
  if (/\b(first\s+one|first\s+option|first\s+homestay|first\s+stay)\b/i.test(lower)) {
    return "first";
  }
  if (/\b(last\s+one|last\s+option)\b/i.test(lower)) {
    return "last";
  }
  return null;
}

function extractListingId(text) {
  const match = text.match(/\b([a-f0-9]{24})\b/i);
  return match ? match[1] : null;
}

function extractQuotedOrTargetTitle(text) {
  const quoted = text.match(/["'“”]([^"'“”]{3,80})["'“”]/);
  return quoted ? quoted[1].trim() : null;
}

function extractListingDraftFields(rawText, dateResolution = null) {
  const str = String(rawText || "").trim();
  const draft = {};

  const titleMatch = str.match(
    /(?:property\s+)?title\s+(?:is|to|:)\s+(.+?)(?=\s*(?:,\s*(?:and\s+for\b|and\s+description\b|for\s+the\s+description\b|description\b|set\b|use\b)|\.\s|$))/i
  );
  if (titleMatch) {
    draft.title = titleMatch[1].trim().replace(/^["']|["']$/g, "");
  }

  const descMatch = str.match(
    /(?:for\s+the\s+)?description\s*(?:,|is|:)?\s*(?:write\s+that\s+)?(.+?)(?=\s*\.\s+(?:Use|Set|Select|The\s+location|Finally|Price|Host)\b|$)/i
  );
  if (descMatch) {
    let desc = descMatch[1].trim();
    if (/^[a-z]/.test(desc)) {
      desc = desc.charAt(0).toUpperCase() + desc.slice(1);
    }
    if (desc && !/[.!?]$/.test(desc)) desc += ".";
    draft.description = desc;
  }

  const imgMatch = str.match(/\b(https?:\/\/[^\s"'<>]+)/i);
  if (imgMatch) {
    draft.imageUrl = imgMatch[1].replace(/[.,;)]$/, "");
  }

  const priceMatch = str.match(
    /(?:set\s+(?:the\s+)?)?price(?:\s+per\s+night)?\s*(?:to|is|of|:)?\s*(?:₹|INR|Rs\.?\s*)?(\d+(?:,\d{3})*)/i
  );
  if (priceMatch) {
    draft.price = Number(priceMatch[1].replace(/,/g, ""));
  }

  const typeExplicit = str.match(
    /(?:select\s+([a-z-]+)\s+as\s+(?:the\s+)?property\s+type|property\s+type\s*(?:is|to|:)\s*([a-z-]+))/i
  );
  if (typeExplicit) {
    const rawType = (typeExplicit[1] || typeExplicit[2] || "").trim().toLowerCase();
    if (PROPERTY_TYPES.includes(rawType)) draft.propertyType = rawType;
  }

  const guestsMatch = str.match(
    /max(?:imum)?\s+guests?\s*(?:to|is|of|:)?\s*(\d+)/i
  );
  if (guestsMatch) {
    draft.maxGuests = Number(guestsMatch[1]);
  }

  const locFullMatch = str.match(
    /(?:the\s+)?location\s*(?:is|to|:)\s*([^.]+?)(?=\s*(?:,\s*and\s+for\b|\.\s|$))/i
  );
  if (locFullMatch) {
    const parts = locFullMatch[1]
      .split(",")
      .map((p) => p.trim())
      .filter(Boolean);
    if (parts[0]) draft.location = parts[0];
    if (parts[1]) draft.state = parts[1];
    if (parts[2]) draft.country = parts[2];
  }

  const hostMatch = str.match(
    /(?:set\s+(?:the\s+)?)?host\s+name\s*(?:to|is|:)\s*(.+?)(?=\s*(?:,\s*and\b|\s+and\s+(?:the\s+)?house\s+rules|\.\s|$))/i
  );
  if (hostMatch) {
    draft.hostName = hostMatch[1].trim().replace(/[.,;]+$/, "");
  }

  const rulesMatch = str.match(
    /(?:the\s+)?house\s+rules?\s*(?:to|are|is|:)\s*(.+?)(?:\.)?$/i
  );
  if (rulesMatch) {
    const parsedRules = rulesMatch[1]
      .split(/\s*,\s*|\s*;\s*|\r?\n/)
      .map((r) => r.trim())
      .filter(Boolean);
    if (parsedRules.length > 0) {
      draft.houseRules = parsedRules;
    }
  }

  const ams = AMENITY_PATTERNS.filter((p) => p.regex.test(str)).map((p) => p.key);
  if (ams.length > 0) draft.amenities = ams;

  if (dateResolution?.valid && dateResolution.checkIn && dateResolution.checkOut) {
    draft.checkIn = dateResolution.checkIn;
    draft.checkOut = dateResolution.checkOut;
  }

  return draft;
}

/**
 * Ensures extracted parameters (location, guests, maxPricePerNight, amenities, checkIn,
 * checkOut, listingId) and required workflow steps (check_availability, show_booking_summary)
 * are consistently propagated across a validated plan.
 */
function enrichAndValidatePlan(plan, rawPrompt, dateResolution, options = {}, conversationContext = null) {
  let actions = [...(plan.actions || [])];
  const lower = String(rawPrompt || "").toLowerCase();

  // Handle CREATE_LISTING plans cleanly without injecting booking/availability search steps
  if (actions.some((a) => a.action === "CREATE_LISTING")) {
    const detDraft = extractListingDraftFields(rawPrompt, dateResolution);
    const createStep = actions.find((a) => a.action === "CREATE_LISTING");
    createStep.parameters = {
      ...detDraft,
      ...(createStep.parameters || {}),
    };
    // Fill any missing draft properties from deterministic extraction (e.g. long descriptions, rules, hostName)
    for (const [k, v] of Object.entries(detDraft)) {
      if (
        createStep.parameters[k] === undefined ||
        createStep.parameters[k] === null ||
        createStep.parameters[k] === "" ||
        (Array.isArray(createStep.parameters[k]) && createStep.parameters[k].length === 0)
      ) {
        createStep.parameters[k] = v;
      }
    }
    if (detDraft.checkIn && detDraft.checkOut) {
      createStep.parameters.checkIn = detDraft.checkIn;
      createStep.parameters.checkOut = detDraft.checkOut;
    }
    actions = [
      {
        ...createStep,
        dependsOn: [],
      },
    ];
    return validateActionPlan({ ...plan, actions }, rawPrompt);
  }

  // Propagate validated checkIn / checkOut from Asia/Kolkata date resolver
  const resolvedCheckIn = dateResolution?.valid ? dateResolution.checkIn : null;
  const resolvedCheckOut = dateResolution?.valid ? dateResolution.checkOut : null;

  const selectedListingId =
    options.selectedListingId && /^[a-f0-9]{24}$/i.test(options.selectedListingId)
      ? options.selectedListingId
      : extractListingId(rawPrompt || "");

  const explicitSelection = extractExplicitSelectionHint(rawPrompt || "");
  const quotedTitle = extractQuotedOrTargetTitle(rawPrompt || "");
  const hasExplicitTarget = Boolean(
    selectedListingId ||
      quotedTitle ||
      explicitSelection ||
      conversationContext?.lastSelectedId
  );

  // Detect payment intent on booking workflows (Part 4 & Part 11 automatic Payment navigation)
  const wantsPaymentFlow =
    /\b(proceed\s+to\s+payment|go\s+to\s+payment|open\s+payment(?:\s+page)?|pay\s+for\s+(?:this|the|my)?\s*(?:booking|stay|homestay|property)|continue\s+to\s+checkout|proceed\s+to\s+checkout|(?:book|reserve)\s+(?:it|this(?:\s+\w+)?)\s+and\s+pay|\band\s+pay\b|do\s+payment|make\s+payment)\b/i.test(
      lower
    );

  // If user wants to book without specifying explicit dates (no date expression at all), resolve default Asia/Kolkata today->tomorrow
  let effectiveCheckIn = resolvedCheckIn;
  let effectiveCheckOut = resolvedCheckOut;
  const wantsBook = /\b(book|reserve|booking)\b/i.test(lower) || actions.some((a) => a.action === "BOOK_STAY");
  if ((!effectiveCheckIn || !effectiveCheckOut) && wantsBook && !dateResolution?.hasDateExpression) {
    const defaultDates = resolveNaturalDates("check in today check out tomorrow", options.referenceDate || new Date());
    if (defaultDates.valid) {
      effectiveCheckIn = defaultDates.checkIn;
      effectiveCheckOut = defaultDates.checkOut;
    }
  }

  // Extract core search constraints defensively
  const topSearch = actions.find((a) =>
    ["SEARCH_LISTINGS", "FILTER_LISTINGS"].includes(a.action)
  );
  const sharedContextParams = {
    ...(topSearch?.parameters || {}),
    ...(effectiveCheckIn ? { checkIn: effectiveCheckIn } : {}),
    ...(effectiveCheckOut ? { checkOut: effectiveCheckOut } : {}),
  };
  if (selectedListingId) sharedContextParams.listingId = selectedListingId;

  // Ensure CHECK_AVAILABILITY is present whenever checkIn/checkOut or BOOK_STAY exist
  const hasAvailability = actions.some((a) => a.action === "CHECK_AVAILABILITY");
  const hasBookingOrSummary = actions.some((a) =>
    ["BOOK_STAY", "SHOW_BOOKING_SUMMARY"].includes(a.action)
  );

  if ((effectiveCheckIn && effectiveCheckOut && (topSearch || hasBookingOrSummary)) && !hasAvailability) {
    const searchIdx = actions.findIndex((a) =>
      ["SEARCH_LISTINGS", "FILTER_LISTINGS"].includes(a.action)
    );
    const insertIdx = searchIdx >= 0 ? searchIdx + 1 : 0;
    const availId = "step_check_availability";
    const depId = searchIdx >= 0 ? actions[searchIdx].id : null;
    actions.splice(insertIdx, 0, {
      id: availId,
      action: "CHECK_AVAILABILITY",
      parameters: {
        ...(sharedContextParams.location ? { location: sharedContextParams.location } : {}),
        ...(sharedContextParams.guests ? { guests: sharedContextParams.guests } : {}),
        checkIn: effectiveCheckIn,
        checkOut: effectiveCheckOut,
        ...(selectedListingId ? { listingId: selectedListingId } : {}),
      },
      dependsOn: depId ? [depId] : [],
    });

    // Wire subsequent rank/compare/save/summary/book steps to depend on availability if they depended on search
    for (let i = insertIdx + 1; i < actions.length; i++) {
      if (
        ["RANK_LISTINGS", "COMPARE_PROPERTIES", "SAVE_PROPERTY", "SHOW_BOOKING_SUMMARY", "BOOK_STAY"].includes(
          actions[i].action
        ) &&
        (!actions[i].dependsOn?.length || (depId && actions[i].dependsOn.includes(depId)))
      ) {
        actions[i].dependsOn = [availId];
      }
    }
  }

  // Ensure SHOW_BOOKING_SUMMARY exists AND precedes BOOK_STAY
  const bookIdx = actions.findIndex((a) => a.action === "BOOK_STAY");
  const summaryIdx = actions.findIndex((a) => a.action === "SHOW_BOOKING_SUMMARY");
  if (bookIdx >= 0 && summaryIdx > bookIdx) {
    const [summaryAction] = actions.splice(summaryIdx, 1);
    const updatedBookIdx = actions.findIndex((a) => a.action === "BOOK_STAY");
    const bookId = actions[updatedBookIdx].id;
    const prevStep = updatedBookIdx > 0 ? actions[updatedBookIdx - 1] : null;
    summaryAction.dependsOn = (summaryAction.dependsOn || []).filter(
      (d) => d !== bookId
    );
    if (summaryAction.dependsOn.length === 0 && prevStep) {
      summaryAction.dependsOn = [prevStep.id];
    }
    actions.splice(updatedBookIdx, 0, summaryAction);
    actions[updatedBookIdx + 1].dependsOn = [summaryAction.id];
  } else if ((bookIdx >= 0 || wantsBook) && summaryIdx === -1) {
    const targetBookIdx = bookIdx >= 0 ? bookIdx : actions.length;
    const prevStep = targetBookIdx > 0 ? actions[targetBookIdx - 1] : null;
    const summaryId = "step_booking_summary";
    actions.splice(targetBookIdx, 0, {
      id: summaryId,
      action: "SHOW_BOOKING_SUMMARY",
      parameters: {
        ...(sharedContextParams.guests ? { guests: sharedContextParams.guests } : {}),
        ...(effectiveCheckIn ? { checkIn: effectiveCheckIn } : {}),
        ...(effectiveCheckOut ? { checkOut: effectiveCheckOut } : {}),
        ...(selectedListingId ? { listingId: selectedListingId } : {}),
        ...(quotedTitle ? { listingTitle: quotedTitle } : {}),
        ...(explicitSelection ? { selection: explicitSelection } : {}),
        requiresExplicitSelection: !hasExplicitTarget,
      },
      dependsOn: prevStep ? [prevStep.id] : [],
    });
    if (bookIdx >= 0) {
      actions[targetBookIdx + 1].dependsOn = [summaryId];
    }
  }

  // Singular match ("Find a homestay ... book it and pay") can auto-pick single matched listing unless user explicitly asked to compare multiple or refer to "the selected ..."
  const explicitlySaysSelected = /\bselected\s+(?:homestay|stay|property|listing|one)\b/i.test(lower);
  const hasMultipleComparison =
    (topSearch?.parameters?.limit && topSearch.parameters.limit > 1) ||
    actions.some((a) => ["COMPARE_PROPERTIES", "RANK_LISTINGS"].includes(a.action));
  const isSingularDirectSearch =
    Boolean(topSearch) &&
    topSearch.parameters?.limit === 1 &&
    !explicitlySaysSelected &&
    !hasMultipleComparison;

  // Ensure relevant parameters flow into every action
  for (const act of actions) {
    if (
      [
        "SEARCH_LISTINGS",
        "FILTER_LISTINGS",
        "CHECK_AVAILABILITY",
        "COMPARE_PROPERTIES",
        "SHOW_BOOKING_SUMMARY",
        "BOOK_STAY",
        "INITIATE_PAYMENT",
      ].includes(act.action)
    ) {
      if (effectiveCheckIn && !act.parameters.checkIn) act.parameters.checkIn = effectiveCheckIn;
      if (effectiveCheckOut && !act.parameters.checkOut) act.parameters.checkOut = effectiveCheckOut;
      if (sharedContextParams.guests && !act.parameters.guests) {
        act.parameters.guests = sharedContextParams.guests;
      }
      if (sharedContextParams.location && !act.parameters.location) {
        act.parameters.location = sharedContextParams.location;
      }
    }

    if (
      ["SAVE_PROPERTY", "SHOW_BOOKING_SUMMARY", "BOOK_STAY", "VIEW_PROPERTY"].includes(
        act.action
      )
    ) {
      if (selectedListingId) {
        act.parameters.listingId = selectedListingId;
        act.parameters.requiresExplicitSelection = false;
      } else if (quotedTitle) {
        act.parameters.listingTitle = quotedTitle;
        act.parameters.requiresExplicitSelection = false;
      } else if (explicitSelection) {
        act.parameters.selection = explicitSelection;
        act.parameters.requiresExplicitSelection = false;
      } else if (conversationContext?.lastSelectedId && !/\b(?:find|search)\b/i.test(lower)) {
        act.parameters.listingId = conversationContext.lastSelectedId;
        act.parameters.requiresExplicitSelection = false;
      } else if (isSingularDirectSearch) {
        act.parameters.selection = "first";
        act.parameters.requiresExplicitSelection = false;
      } else if (
        explicitlySaysSelected ||
        act.action === "BOOK_STAY" ||
        act.action === "SHOW_BOOKING_SUMMARY"
      ) {
        // User has not yet picked which stay — clear any LLM-guessed default selection
        delete act.parameters.selection;
        act.parameters.requiresExplicitSelection = true;
      }
    }
  }

  // Ensure BOOK_STAY auto-executes when target is unambiguous, and INITIATE_PAYMENT handles payment flows cleanly
  const wantsNavSaved =
    /\b(?:open|go\s+to|navigate(?:\s+to)?|show(?:\s+me)?|view|take\s+me\s+to)\s+(?:the\s+|my\s+)?(?:saved(?:\s+(?:page|stays|properties|listings|homestays))?|shortlist|bookmarks?)\b/i.test(
      lower
    ) ||
    /\bthen\s+(?:open|show|view|go\s+to|navigate(?:\s+to)?)\s+(?:my\s+)?saved\b/i.test(lower);

  const finalBookStep = actions.find((a) => a.action === "BOOK_STAY");
  if (finalBookStep) {
    if (!finalBookStep.parameters.requiresExplicitSelection && !explicitlySaysSelected && !wantsPaymentFlow) {
      finalBookStep.parameters.autoConfirm = true;
    }
    if (wantsPaymentFlow) {
      finalBookStep.parameters.createPendingForCheckout = true;
      const hasPaymentStep = actions.some((a) => a.action === "INITIATE_PAYMENT");
      if (!hasPaymentStep) {
        actions.push({
          id: `step_${actions.length + 1}`,
          action: "INITIATE_PAYMENT",
          parameters: {
            targetUrl: "/payment",
            routeKey: "PAYMENT",
            pageTitle: "Payment & Checkout",
            ...(wantsNavSaved ? { nextAfterPayment: "/saved" } : {}),
            ...(selectedListingId ? { listingId: selectedListingId } : {}),
            ...(effectiveCheckIn ? { checkIn: effectiveCheckIn } : {}),
            ...(effectiveCheckOut ? { checkOut: effectiveCheckOut } : {}),
            ...(sharedContextParams.guests ? { guests: sharedContextParams.guests } : {}),
          },
          dependsOn: [finalBookStep.id],
        });
      } else {
        const payStep = actions.find((a) => a.action === "INITIATE_PAYMENT");
        if (!payStep.dependsOn.includes(finalBookStep.id)) {
          payStep.dependsOn = [...payStep.dependsOn, finalBookStep.id];
        }
        if (wantsNavSaved) payStep.parameters.nextAfterPayment = "/saved";
      }
    }
  }

  return validateActionPlan(
    {
      ...plan,
      actions,
    },
    rawPrompt
  );
}

/**
 * Deterministic + Local NLP multi-action parser (zero external AI API keys required).
 */
function deterministicParseIntent(
  rawPrompt,
  conversationContext = null,
  options = {}
) {
  const text = rawPrompt ? String(rawPrompt).trim() : "";
  const dateResolution = resolveNaturalDates(
    text,
    options.referenceDate || new Date()
  );

  if (!text) {
    return {
      ...validateActionPlan(
        {
          objective: "Clarify empty request",
          actions: [
            {
              id: "step_1",
              action: "CLARIFY_REQUEST",
              parameters: {
                reason:
                  "Please describe what you would like to do, such as searching, comparing, saving, or booking stays.",
              },
              dependsOn: [],
            },
          ],
          clarificationQuestion:
            "Please describe your accommodation goal (e.g., destination, budget, guests, dates).",
        },
        text
      ),
      dateResolution,
      parserSource: "deterministic",
      llmInfo: { provider: "deterministic", model: null, attempted: false },
    };
  }

  if (dateResolution.hasDateExpression && !dateResolution.valid) {
    return {
      ...validateActionPlan(
        {
          objective: "Validate check-in and check-out dates",
          actions: [
            {
              id: "step_1",
              action: "CLARIFY_REQUEST",
              parameters: { reason: dateResolution.errorMessage },
              dependsOn: [],
            },
          ],
          clarificationQuestion: dateResolution.errorMessage,
        },
        text
      ),
      dateResolution,
      parserSource: "deterministic",
      llmInfo: { provider: "deterministic", model: null, attempted: false },
    };
  }

  const lower = text.toLowerCase();
  const baseParams = {};

  const listingId =
    options.selectedListingId || extractListingId(text);
  if (listingId) baseParams.listingId = listingId;

  const quotedTitle = extractQuotedOrTargetTitle(text);
  if (quotedTitle) baseParams.listingTitle = quotedTitle;

  const location = extractLocation(text);
  if (location) baseParams.location = location;

  if (dateResolution.valid && dateResolution.checkIn) {
    baseParams.checkIn = dateResolution.checkIn;
  }
  if (dateResolution.valid && dateResolution.checkOut) {
    baseParams.checkOut = dateResolution.checkOut;
  }

  const underMatch = text.match(
    /(?:under|below|less\s+than|max(?:imum)?|within|up\s+to|budget(?:\s+of)?)\s*(?:₹|rs\.?|inr)?\s*([\d,]+)/i
  );
  if (underMatch) {
    const val = Number(underMatch[1].replace(/,/g, ""));
    if (Number.isFinite(val) && val > 0) {
      baseParams.maxPrice = val;
      baseParams.maxPricePerNight = val;
    }
  } else {
    const currencyMatch = text.match(/(?:₹|rs\.?|inr)\s*([\d,]+)/i);
    if (currencyMatch) {
      const val = Number(currencyMatch[1].replace(/,/g, ""));
      if (Number.isFinite(val) && val > 0) {
        baseParams.maxPrice = val;
        baseParams.maxPricePerNight = val;
      }
    } else if (/\b(affordable|budget|cheap|inexpensive|low\s*cost)\b/i.test(text)) {
      baseParams.maxPrice = 2000;
      baseParams.maxPricePerNight = 2000;
      baseParams.sort = "price_asc";
    }
  }

  const aboveMatch = text.match(
    /(?:above|over|more\s+than|min(?:imum)?|at\s+least)\s*(?:₹|rs\.?|inr)?\s*([\d,]+)/i
  );
  if (aboveMatch) {
    const minVal = Number(aboveMatch[1].replace(/,/g, ""));
    if (Number.isFinite(minVal) && minVal >= 0) baseParams.minPrice = minVal;
  }

  const guestMatch = text.match(
    /(?:for|guests?|people|persons?|travelers?)\s*(?:of\s*)?(\d+|one|two|three|four|five|six|seven|eight)\b|\b(\d+|one|two|three|four|five|six|seven|eight)\s+(?:people|persons?|guests?|travelers?)\b/i
  );
  if (guestMatch) {
    const g = extractWordOrDigitNumber(guestMatch[1] || guestMatch[2]);
    if (g && g >= 1) baseParams.guests = g;
  }

  const searchLimitMatch = text.match(
    /\b(?:find|search|show|get|fetch|list)\s+(?:me\s+)?(\d+|one|two|three|four|five|six|seven|eight|nine|ten)\s+(?:homestays?|stays?|properties|listings?|cottages?|villas?|accommodations?)\b/i
  );
  if (searchLimitMatch) {
    const lim = extractWordOrDigitNumber(searchLimitMatch[1]);
    if (lim && lim >= 1 && lim <= 20) baseParams.limit = lim;
  } else if (
    /\b(?:find|search|show|get|fetch|book)\s+a\s+(?:homestay|stay|property|listing|cottage|villa|accommodation)\b/i.test(
      text
    ) &&
    !/\bcompare\b/i.test(text)
  ) {
    baseParams.limit = 1;
  }

  const rankLimitMatch = text.match(
    /\b(?:compare|rank|pick|select|top|best)\s+(?:the\s+)?(\d+|one|two|three|four|five)\s+(?:cheapest|most\s+expensive|best|top|highest\s+rated|properties|stays|homestays)?\b|\b(\d+|one|two|three|four|five)\s+(?:cheapest|highest\s+rated|best)\b/i
  );
  const rankLimit = rankLimitMatch
    ? extractWordOrDigitNumber(rankLimitMatch[1] || rankLimitMatch[2])
    : null;

  const ordinalMatch = lower.match(/\b(second|2nd|third|3rd|fourth|4th|fifth|5th)\b/i);
  const ordinalMap = { second: 2, "2nd": 2, third: 3, "3rd": 3, fourth: 4, "4th": 4, fifth: 5, "5th": 5 };
  const requestedOrdinal = ordinalMatch ? ordinalMap[ordinalMatch[1].toLowerCase()] : null;
  const wantsRemainingCompare = /\bremaining\s+(?:properties|stays|homestays|listings|options)\b/i.test(lower);

  for (const pt of PROPERTY_TYPES) {
    const rx = new RegExp(`\\b${pt}s?\\b`, "i");
    if (rx.test(text)) {
      baseParams.propertyType = pt;
      break;
    }
  }

  const amenities = AMENITY_PATTERNS.filter((p) => p.regex.test(text)).map(
    (p) => p.key
  );
  if (amenities.length > 0) baseParams.amenities = amenities;

  const compareBy = [];
  if (/\bprice|cost|budget|rate|cheapest\b/i.test(text)) compareBy.push("price");
  if (/\bfacilit|amenit|feature\b/i.test(text)) compareBy.push("amenities");
  if (/\brating|review\b/i.test(text)) compareBy.push("rating");
  if (/\blocation|place|area\b/i.test(text)) compareBy.push("location");

  const wantsSearch =
    Boolean(
      baseParams.location ||
        baseParams.maxPrice !== undefined ||
        baseParams.minPrice !== undefined ||
        baseParams.amenities ||
        baseParams.guests ||
        baseParams.propertyType
    ) || /\b(find|search|discover|browse)\b/i.test(lower);

  const wantsRank =
    Boolean(rankLimit) ||
    Boolean(requestedOrdinal) ||
    /\b(cheapest|lowest\s+price|highest\s+rated|top\s+rated|rank|sort)\b/i.test(lower);

  const wantsAvailability =
    Boolean(baseParams.checkIn && baseParams.checkOut) ||
    /\b(availab|free\s+on|open\s+for)\b/i.test(lower);
  const wantsCompare = /\bcompare\b/i.test(lower);
  const wantsSave =
    /\b(save|bookmark|shortlist)\b/i.test(lower) &&
    !/\b(my\s+shortlist|open\s+shortlist|saved\s+stays\s+and\s+compare)\b/i.test(lower);
  const wantsNavigateSaved =
    /\b(?:open|go\s+to|navigate(?:\s+to)?|show(?:\s+me)?|view|take\s+me\s+to)\s+(?:the\s+|my\s+)?(?:saved(?:\s+(?:page|stays|properties|listings|homestays))?|shortlist|bookmarks?)\b/i.test(
      lower
    ) ||
    /\bthen\s+(?:open|show|view|go\s+to|navigate(?:\s+to)?)\s+(?:my\s+)?saved\b/i.test(
      lower
    );
  const wantsUnsave = /\b(unsave|remove\s+from\s+saved|remove\s+saved)\b/i.test(lower);
  const wantsBookingSummary = /\b(booking\s+summary|price\s+breakdown|total\s+cost)\b/i.test(lower);
  const isUnsupportedExternalRequest =
    /\b(?:book|order|reserve|buy)\s+(?:a|an|some)?\s*(?:flight|plane\s+ticket|airline|train|bus\s+ticket|cab|taxi|pizza|food|movie|concert|ticket)\b/i.test(
      lower
    ) && !/\b(homestay|stay|cottage|villa|listing|property|room|accommodation)\b/i.test(lower);
  const wantsBook = !isUnsupportedExternalRequest && /\b(book|reserve)\b/i.test(lower);
  const wantsPayment =
    !isUnsupportedExternalRequest &&
    /\b(proceed\s+to\s+payment|go\s+to\s+payment|open\s+payment(?:\s+page)?|pay\s+for\s+(?:this|the|my)?\s*(?:booking|stay|homestay|property)|continue\s+to\s+checkout|proceed\s+to\s+checkout|(?:book|reserve)\s+(?:it|this(?:\s+\w+)?)\s+and\s+pay|\band\s+pay\b|do\s+payment|make\s+payment)\b/i.test(
      lower
    );
  const wantsCancelBooking =
    /\bcancel\b/i.test(lower) &&
    /\b(pending|booking|reservation)\b/i.test(lower);
  const wantsViewDetails =
    /\b(show\s+(?:its|the)?\s*details|view\s+(?:its|the)?\s*(?:details|property|stay)|open\s+(?:it|details)|inspect)\b/i.test(
      lower
    );

  // If booking is requested without explicit date expression, default to today -> tomorrow (Asia/Kolkata)
  if ((!baseParams.checkIn || !baseParams.checkOut) && wantsBook && !dateResolution.hasDateExpression) {
    const defDates = resolveNaturalDates("check in today check out tomorrow", options.referenceDate || new Date());
    if (defDates.valid) {
      baseParams.checkIn = defDates.checkIn;
      baseParams.checkOut = defDates.checkOut;
    }
  }

  const actions = [];
  let clarificationQuestion = null;

  if (isUnsupportedExternalRequest) {
    clarificationQuestion =
      "That action is not supported or could not be mapped to an accommodation workflow. Try searching, comparing, checking availability, saving, or booking a stay.";
    actions.push({
      id: "step_1",
      action: "UNKNOWN_INTENT",
      parameters: { reason: clarificationQuestion },
      dependsOn: [],
    });
  } else if (
    /\b(why|not\s+appearing|not\s+showing|missing|hidden|invisible|diagnos)/i.test(
      lower
    ) &&
    /\b(listing|property|homestay|stay)\b/i.test(lower)
  ) {
    actions.push({
      id: "step_1",
      action: "DIAGNOSE_LISTING",
      parameters: {},
      dependsOn: [],
    });
  } else if (
    /\b(history|recent\s+(?:accommodation\s+)?searches|past\s+intents?|action\s+log|audit)\b/i.test(
      lower
    )
  ) {
    actions.push({
      id: "step_1",
      action: "VIEW_HISTORY",
      parameters: {},
      dependsOn: [],
    });
  } else if (wantsCancelBooking) {
    actions.push({
      id: "step_1",
      action: "CANCEL_BOOKING",
      parameters: baseParams.bookingId ? { bookingId: baseParams.bookingId } : {},
      dependsOn: [],
    });
  } else if (
    /\b(my\s+saved|saved\s+(?:properties|stays|listings|homestays)|shortlist|bookmarks?)\b/i.test(
      lower
    ) &&
    !wantsSearch &&
    !wantsRank &&
    !wantsSave
  ) {
    actions.push({
      id: "step_1",
      action: "VIEW_SAVED_PROPERTIES",
      parameters: {},
      dependsOn: [],
    });
    let lastSavedChainId = "step_1";
    if (wantsCompare) {
      const cmpId = `step_${actions.length + 1}`;
      actions.push({
        id: cmpId,
        action: "COMPARE_PROPERTIES",
        parameters: {
          compareBy: compareBy.length ? compareBy : ["price", "amenities", "rating"],
        },
        dependsOn: [lastSavedChainId],
      });
      lastSavedChainId = cmpId;
    }
    if (wantsBookingSummary || wantsBook) {
      const explicitSel = extractExplicitSelectionHint(text);
      const hasTarget = Boolean(
        baseParams.listingId ||
          baseParams.listingTitle ||
          explicitSel ||
          conversationContext?.lastSelectedId
      );
      if (baseParams.checkIn && baseParams.checkOut) {
        const availId = `step_${actions.length + 1}`;
        actions.push({
          id: availId,
          action: "CHECK_AVAILABILITY",
          parameters: {
            checkIn: baseParams.checkIn,
            checkOut: baseParams.checkOut,
            ...(baseParams.guests ? { guests: baseParams.guests } : {}),
            ...(baseParams.listingId ? { listingId: baseParams.listingId } : {}),
          },
          dependsOn: [lastSavedChainId],
        });
        lastSavedChainId = availId;
      }
      const summaryId = `step_${actions.length + 1}`;
      actions.push({
        id: summaryId,
        action: "SHOW_BOOKING_SUMMARY",
        parameters: {
          ...(baseParams.listingId ? { listingId: baseParams.listingId } : {}),
          ...(baseParams.listingTitle ? { listingTitle: baseParams.listingTitle } : {}),
          ...(explicitSel ? { selection: explicitSel } : {}),
          ...(baseParams.guests ? { guests: baseParams.guests } : {}),
          ...(baseParams.checkIn ? { checkIn: baseParams.checkIn } : {}),
          ...(baseParams.checkOut ? { checkOut: baseParams.checkOut } : {}),
          requiresExplicitSelection: !hasTarget,
        },
        dependsOn: [lastSavedChainId],
      });
      lastSavedChainId = summaryId;

      if (wantsBook) {
        const bookId = `step_${actions.length + 1}`;
        actions.push({
          id: bookId,
          action: "BOOK_STAY",
          parameters: {
            ...(baseParams.listingId ? { listingId: baseParams.listingId } : {}),
            ...(baseParams.listingTitle ? { listingTitle: baseParams.listingTitle } : {}),
            ...(explicitSel ? { selection: explicitSel } : {}),
            ...(baseParams.guests ? { guests: baseParams.guests } : {}),
            ...(baseParams.checkIn ? { checkIn: baseParams.checkIn } : {}),
            ...(baseParams.checkOut ? { checkOut: baseParams.checkOut } : {}),
            requiresExplicitSelection: !hasTarget,
            ...(wantsPayment ? { createPendingForCheckout: true } : {}),
          },
          dependsOn: [lastSavedChainId],
        });
        lastSavedChainId = bookId;

        if (wantsPayment) {
          actions.push({
            id: `step_${actions.length + 1}`,
            action: "INITIATE_PAYMENT",
            parameters: {
              targetUrl: "/payment",
              routeKey: "PAYMENT",
              pageTitle: "Payment & Checkout",
              ...(baseParams.listingId ? { listingId: baseParams.listingId } : {}),
              ...(baseParams.checkIn ? { checkIn: baseParams.checkIn } : {}),
              ...(baseParams.checkOut ? { checkOut: baseParams.checkOut } : {}),
              ...(baseParams.guests ? { guests: baseParams.guests } : {}),
            },
            dependsOn: [bookId],
          });
        }
      }
    }
  } else if (
    /\b(create|add|publish|list\s+(?:a|my)?\s*new)\b/i.test(lower) &&
    /\b(listing|property|homestay|stay|accommodation)\b/i.test(lower)
  ) {
    const draftFields = extractListingDraftFields(text, dateResolution);
    if (dateResolution.hasDateExpression && !dateResolution.valid) {
      clarificationQuestion = dateResolution.errorMessage;
      actions.push({
        id: "step_1",
        action: "CLARIFY_REQUEST",
        parameters: { reason: clarificationQuestion },
        dependsOn: [],
      });
    } else {
      actions.push({
        id: "step_1",
        action: "CREATE_LISTING",
        parameters: { ...baseParams, ...draftFields },
        dependsOn: [],
      });
    }
  } else if (
    /\b(update|edit|modify|change)\b/i.test(lower) &&
    /\b(listing|property|price|title|stay)\b/i.test(lower)
  ) {
    actions.push({
      id: "step_1",
      action: "UPDATE_LISTING",
      parameters: baseParams,
      dependsOn: [],
    });
  } else if (
    /\b(delete|remove)\b/i.test(lower) &&
    /\b(listing|property|stay|homestay)\b/i.test(lower) &&
    !/\bsaved\b/i.test(lower)
  ) {
    actions.push({
      id: "step_1",
      action: "DELETE_LISTING",
      parameters: baseParams,
      dependsOn: [],
    });
  } else if (
    wantsSearch ||
    wantsRank ||
    wantsAvailability ||
    wantsCompare ||
    wantsSave ||
    wantsUnsave ||
    wantsBookingSummary ||
    wantsBook ||
    wantsPayment ||
    wantsViewDetails
  ) {
    let lastWorkingSetStepId = null;

    const hasSearchConstraints = Boolean(
      baseParams.location ||
        baseParams.maxPrice !== undefined ||
        baseParams.minPrice !== undefined ||
        baseParams.guests ||
        baseParams.propertyType ||
        (baseParams.amenities && baseParams.amenities.length)
    );

    const hasSessionContext = Boolean(
      conversationContext &&
        Array.isArray(conversationContext.lastListingIds) &&
        conversationContext.lastListingIds.length > 0
    );

    if (
      !hasSearchConstraints &&
      !wantsSave &&
      !wantsUnsave &&
      !wantsViewDetails &&
      !wantsCompare &&
      !wantsBook &&
      !wantsBookingSummary &&
      !hasSessionContext &&
      text.split(/\s+/).length <= 3
    ) {
      clarificationQuestion =
        'Which destination, nightly budget, or amenities would you like? For example: "Find homestays in Coorg under ₹2,000 with Wi-Fi and parking."';
      actions.push({
        id: "step_1",
        action: "CLARIFY_REQUEST",
        parameters: { reason: clarificationQuestion },
        dependsOn: [],
      });
    } else {
      if (hasSearchConstraints || (!hasSessionContext && (wantsSearch || wantsCompare || wantsRank))) {
        const searchId = `step_${actions.length + 1}`;
        const hasOnlyFilters = !baseParams.location && hasSearchConstraints;
        let searchSort = baseParams.sort || undefined;
        if (wantsRank && !searchSort) {
          if (/\b(highest\s+rated|best\s+rated|top\s+rated)\b/i.test(lower)) searchSort = "rating_desc";
          else if (/\b(most\s+expensive)\b/i.test(lower)) searchSort = "price_desc";
          else if (/\b(most\s+amenities|most\s+facilities)\b/i.test(lower)) searchSort = "amenities_desc";
          else searchSort = "price_asc";
        }
        const effectiveSearchLimit =
          wantsRank && (!baseParams.limit || baseParams.limit === 1) && !wantsCompare
            ? 24
            : baseParams.limit || (wantsRank && rankLimit && !wantsSearch ? rankLimit : undefined);

        actions.push({
          id: searchId,
          action: hasOnlyFilters ? "FILTER_LISTINGS" : "SEARCH_LISTINGS",
          parameters: {
            ...baseParams,
            ...(searchSort ? { sort: searchSort } : {}),
            limit: effectiveSearchLimit,
          },
          dependsOn: [],
        });
        lastWorkingSetStepId = searchId;
      }

      const explicitSelHint = extractExplicitSelectionHint(text);
      const isSingleRankSelection = Boolean(
        wantsRank &&
          !rankLimit &&
          !wantsCompare &&
          (requestedOrdinal || explicitSelHint || wantsSave || wantsBook || wantsViewDetails)
      );

      if (wantsRank && (lastWorkingSetStepId || hasSessionContext)) {
        const rankId = `step_${actions.length + 1}`;
        let sortMode = baseParams.sort || "price_asc";
        if (/\b(highest\s+rated|best\s+rated|top\s+rated)\b/i.test(lower)) {
          sortMode = "rating_desc";
        } else if (/\b(most\s+expensive)\b/i.test(lower)) {
          sortMode = "price_desc";
        } else if (/\b(most\s+amenities|most\s+facilities)\b/i.test(lower)) {
          sortMode = "amenities_desc";
        }

        const resolvedOrdinal = requestedOrdinal || (isSingleRankSelection ? 1 : null);
        actions.push({
          id: rankId,
          action: "RANK_LISTINGS",
          parameters: {
            sort: sortMode,
            limit: rankLimit || (wantsCompare ? 3 : resolvedOrdinal || 5),
            ...(resolvedOrdinal ? { ordinal: resolvedOrdinal } : {}),
          },
          dependsOn: lastWorkingSetStepId ? [lastWorkingSetStepId] : [],
        });
        lastWorkingSetStepId = rankId;
      }

      if (wantsAvailability) {
        const availId = `step_${actions.length + 1}`;
        actions.push({
          id: availId,
          action: "CHECK_AVAILABILITY",
          parameters: {
            ...(baseParams.location ? { location: baseParams.location } : {}),
            ...(baseParams.guests ? { guests: baseParams.guests } : {}),
            ...(baseParams.checkIn ? { checkIn: baseParams.checkIn } : {}),
            ...(baseParams.checkOut ? { checkOut: baseParams.checkOut } : {}),
            ...(baseParams.listingId ? { listingId: baseParams.listingId } : {}),
          },
          dependsOn: lastWorkingSetStepId ? [lastWorkingSetStepId] : [],
        });
        lastWorkingSetStepId = availId;
      }

      if (wantsCompare) {
        const compareId = `step_${actions.length + 1}`;
        actions.push({
          id: compareId,
          action: "COMPARE_PROPERTIES",
          parameters: {
            compareBy: compareBy.length
              ? compareBy
              : ["price", "amenities", "rating"],
            limit: rankLimit || baseParams.limit || 3,
            ...(wantsRemainingCompare ? { excludeSelected: true } : {}),
            ...(baseParams.checkIn ? { checkIn: baseParams.checkIn } : {}),
            ...(baseParams.checkOut ? { checkOut: baseParams.checkOut } : {}),
          },
          dependsOn: lastWorkingSetStepId ? [lastWorkingSetStepId] : [],
        });
        lastWorkingSetStepId = compareId;
      }

      const explicitSel = explicitSelHint;
      const isSingularAuto =
        baseParams.limit === 1 &&
        !wantsCompare &&
        !/\bselected\s+(?:homestay|stay|property|listing|one)\b/i.test(lower);
      const hasExplicitTarget = Boolean(
        baseParams.listingId ||
          baseParams.listingTitle ||
          explicitSel ||
          conversationContext?.lastSelectedId ||
          requestedOrdinal ||
          isSingularAuto
      );

      let lastSelectionStepId = null;
      if (wantsSave) {
        const saveId = `step_${actions.length + 1}`;
        actions.push({
          id: saveId,
          action: "SAVE_PROPERTY",
          parameters: {
            ...(baseParams.listingId ? { listingId: baseParams.listingId } : {}),
            ...(baseParams.listingTitle
              ? { listingTitle: baseParams.listingTitle }
              : {}),
            ...(explicitSel ? { selection: explicitSel } : isSingularAuto ? { selection: "first" } : {}),
            requiresExplicitSelection: !hasExplicitTarget,
          },
          dependsOn: lastWorkingSetStepId ? [lastWorkingSetStepId] : [],
        });
        lastSelectionStepId = saveId;
      }

      if (wantsUnsave) {
        const unsaveId = `step_${actions.length + 1}`;
        actions.push({
          id: unsaveId,
          action: "UNSAVE_PROPERTY",
          parameters: {
            ...(baseParams.listingId ? { listingId: baseParams.listingId } : {}),
            ...(baseParams.listingTitle
              ? { listingTitle: baseParams.listingTitle }
              : {}),
            ...(explicitSel ? { selection: explicitSel } : {}),
          },
          dependsOn: lastWorkingSetStepId ? [lastWorkingSetStepId] : [],
        });
        lastSelectionStepId = unsaveId;
      }

      if (wantsBookingSummary || wantsBook) {
        const summaryId = `step_${actions.length + 1}`;
        const summaryDeps = lastSelectionStepId
          ? [lastSelectionStepId]
          : lastWorkingSetStepId
          ? [lastWorkingSetStepId]
          : [];
        actions.push({
          id: summaryId,
          action: "SHOW_BOOKING_SUMMARY",
          parameters: {
            ...(baseParams.listingId ? { listingId: baseParams.listingId } : {}),
            ...(baseParams.listingTitle ? { listingTitle: baseParams.listingTitle } : {}),
            ...(explicitSel ? { selection: explicitSel } : isSingularAuto ? { selection: "first" } : {}),
            ...(baseParams.guests ? { guests: baseParams.guests } : {}),
            ...(baseParams.checkIn ? { checkIn: baseParams.checkIn } : {}),
            ...(baseParams.checkOut ? { checkOut: baseParams.checkOut } : {}),
            requiresExplicitSelection: !hasExplicitTarget,
          },
          dependsOn: summaryDeps,
        });
        lastSelectionStepId = summaryId;
      }

      if (wantsBook) {
        const bookId = `step_${actions.length + 1}`;
        const canAutoConfirm =
          hasExplicitTarget &&
          !/\bselected\s+(?:homestay|stay|property|listing|one)\b/i.test(lower) &&
          !wantsPayment;
        actions.push({
          id: bookId,
          action: "BOOK_STAY",
          parameters: {
            ...(baseParams.listingId ? { listingId: baseParams.listingId } : {}),
            ...(baseParams.listingTitle ? { listingTitle: baseParams.listingTitle } : {}),
            ...(explicitSel ? { selection: explicitSel } : isSingularAuto ? { selection: "first" } : {}),
            ...(baseParams.guests ? { guests: baseParams.guests } : {}),
            ...(baseParams.checkIn ? { checkIn: baseParams.checkIn } : {}),
            ...(baseParams.checkOut ? { checkOut: baseParams.checkOut } : {}),
            requiresExplicitSelection: !hasExplicitTarget,
            ...(canAutoConfirm ? { autoConfirm: true } : {}),
            ...(wantsPayment ? { createPendingForCheckout: true } : {}),
          },
          dependsOn: lastSelectionStepId ? [lastSelectionStepId] : [],
        });
        lastSelectionStepId = bookId;

        if (wantsPayment) {
          const payId = `step_${actions.length + 1}`;
          actions.push({
            id: payId,
            action: "INITIATE_PAYMENT",
            parameters: {
              targetUrl: "/payment",
              routeKey: "PAYMENT",
              pageTitle: "Payment & Checkout",
              ...(wantsNavigateSaved ? { nextAfterPayment: "/saved" } : {}),
              ...(baseParams.listingId ? { listingId: baseParams.listingId } : {}),
              ...(baseParams.checkIn ? { checkIn: baseParams.checkIn } : {}),
              ...(baseParams.checkOut ? { checkOut: baseParams.checkOut } : {}),
              ...(baseParams.guests ? { guests: baseParams.guests } : {}),
            },
            dependsOn: [bookId],
          });
          lastSelectionStepId = payId;
        }
      } else if (wantsPayment) {
        const payId = `step_${actions.length + 1}`;
        actions.push({
          id: payId,
          action: "INITIATE_PAYMENT",
          parameters: {
            targetUrl: "/payment",
            routeKey: "PAYMENT",
            pageTitle: "Payment & Checkout",
            ...(wantsNavigateSaved ? { nextAfterPayment: "/saved" } : {}),
            ...(baseParams.listingId ? { listingId: baseParams.listingId } : {}),
            ...(baseParams.checkIn ? { checkIn: baseParams.checkIn } : {}),
            ...(baseParams.checkOut ? { checkOut: baseParams.checkOut } : {}),
            ...(baseParams.guests ? { guests: baseParams.guests } : {}),
          },
          dependsOn: lastSelectionStepId
            ? [lastSelectionStepId]
            : lastWorkingSetStepId
            ? [lastWorkingSetStepId]
            : [],
        });
        lastSelectionStepId = payId;
      }

      if (wantsNavigateSaved && !wantsPayment) {
        const navSavedId = `step_${actions.length + 1}`;
        const navDeps = lastSelectionStepId
          ? [lastSelectionStepId]
          : lastWorkingSetStepId
          ? [lastWorkingSetStepId]
          : [];
        actions.push({
          id: navSavedId,
          action: "NAVIGATE_PAGE",
          parameters: {
            targetUrl: "/saved",
            routeKey: "SAVED",
            pageTitle: "Saved Stays",
          },
          dependsOn: navDeps,
        });
      }

      if ((wantsViewDetails || (requestedOrdinal && !wantsCompare && !wantsSave && !wantsNavigateSaved)) && !wantsBook && !wantsNavigateSaved) {
        const viewId = `step_${actions.length + 1}`;
        const deps = lastSelectionStepId
          ? [lastSelectionStepId]
          : lastWorkingSetStepId
          ? [lastWorkingSetStepId]
          : [];
        actions.push({
          id: viewId,
          action: "VIEW_PROPERTY",
          parameters: {
            ...(baseParams.listingId ? { listingId: baseParams.listingId } : {}),
            ...(baseParams.listingTitle
              ? { listingTitle: baseParams.listingTitle }
              : {}),
            ...(explicitSel ? { selection: explicitSel } : {}),
            requiresExplicitSelection: requestedOrdinal ? false : !hasExplicitTarget,
          },
          dependsOn: deps,
        });
      }
    }
  } else {
    clarificationQuestion =
      "That action is not supported or could not be mapped to an accommodation workflow. Try searching, comparing, checking availability, saving, or booking a stay.";
    actions.push({
      id: "step_1",
      action: "UNKNOWN_INTENT",
      parameters: { reason: clarificationQuestion },
      dependsOn: [],
    });
  }

  const objective = actions
    .map((a) => (a.workflowAction || a.action).toLowerCase().replace(/_/g, " "))
    .join(" -> ");

  const validated =
    actions[0]?.action === "CLARIFY_REQUEST" ||
    actions[0]?.action === "UNKNOWN_INTENT"
      ? validateActionPlan(
          {
            objective,
            actions,
            confidence: actions[0]?.action === "UNKNOWN_INTENT" ? 0.35 : 0.7,
            clarificationQuestion,
          },
          text
        )
      : enrichAndValidatePlan(
          {
            objective,
            actions,
            confidence: 0.92,
            clarificationQuestion,
          },
          text,
          dateResolution,
          options,
          conversationContext
        );

  return {
    ...validated,
    dateResolution,
    parserSource: "deterministic",
    llmInfo: {
      provider: "deterministic",
      model: null,
      attempted: false,
      fallbackReason: null,
    },
  };
}

async function parseIntent(rawPrompt, conversationContext = null, options = {}) {
  const cleanPrompt = rawPrompt ? String(rawPrompt).trim() : "";
  const dateResolution = resolveNaturalDates(
    cleanPrompt,
    options.referenceDate || new Date()
  );

  // Never silently ignore invalid/incomplete date expressions
  if (dateResolution.hasDateExpression && !dateResolution.valid) {
    return deterministicParseIntent(cleanPrompt, conversationContext, options);
  }

  // Centralized Natural-Language Navigation & Checkout routing (Local NLP)
  if (cleanPrompt && !options.forceDeterministic) {
    const navMatch = resolveNavigationIntent(cleanPrompt);
    if (navMatch.matched) {
      const checkIn = dateResolution.valid ? dateResolution.checkIn : null;
      const checkOut = dateResolution.valid ? dateResolution.checkOut : null;
      const selectedId =
        options.selectedListingId && /^[a-f0-9]{24}$/i.test(options.selectedListingId)
          ? options.selectedListingId
          : extractListingId(cleanPrompt);
      const guestMatch = cleanPrompt.match(/(\d+)\s*(?:guests?|people|persons?)/i);

      const navPlan = validateActionPlan(
        {
          objective: navMatch.pageTitle
            ? `Navigate to ${navMatch.pageTitle}`
            : `Execute ${navMatch.action}`,
          actions: [
            {
              id: "step_1",
              action: navMatch.action,
              parameters: {
                targetUrl: navMatch.targetUrl,
                routeKey: navMatch.key,
                pageTitle: navMatch.pageTitle,
                ...(selectedId ? { listingId: selectedId } : {}),
                ...(checkIn ? { checkIn } : {}),
                ...(checkOut ? { checkOut } : {}),
                ...(guestMatch ? { guests: Number(guestMatch[1]) } : {}),
              },
              dependsOn: [],
            },
          ],
          confidence: navMatch.confidence || 0.92,
          clarificationQuestion: null,
        },
        cleanPrompt
      );

      return {
        ...navPlan,
        dateResolution,
        parserSource: "local_nlp",
        llmInfo: {
          provider: "local_nlp",
          model: "gramastay-intent-classifier-v2",
          attempted: false,
          fallbackReason: null,
        },
      };
    }

    // Local Vector RAG for factual accommodation, policy, amenity & FAQ queries
    if (isInformationalRagQuery(cleanPrompt)) {
      const loc = extractLocation(cleanPrompt);
      const ragPlan = validateActionPlan(
        {
          objective: "Answer query using Local Vector RAG knowledge base",
          actions: [
            {
              id: "step_1",
              action: "RETRIEVE_KNOWLEDGE",
              parameters: {
                query: cleanPrompt,
                ...(loc ? { location: loc } : {}),
              },
              dependsOn: [],
            },
          ],
          confidence: 0.9,
          clarificationQuestion: null,
        },
        cleanPrompt
      );

      return {
        ...ragPlan,
        dateResolution,
        parserSource: "local_rag",
        llmInfo: {
          provider: "local_rag",
          model: "local-256d-cosine-rag",
          attempted: false,
          fallbackReason: null,
        },
      };
    }
  }

  return deterministicParseIntent(cleanPrompt, conversationContext, options);
}

module.exports = {
  parseIntent,
  deterministicParseIntent,
  validateActionPlan,
  KNOWN_DESTINATIONS,
};
