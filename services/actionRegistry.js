const { PROPERTY_TYPES, KNOWN_AMENITIES } = require("../models/listing");
const { INTENT_TYPES } = require("../models/intentLog");
const {
  normalizeAmenitiesInput,
  normalizeHouseRulesInput,
} = require("../utils/listingValidator");
const { isValidISODate } = require("../utils/dateUtils");

const SELECTION_MODES = [
  "cheapest",
  "most_expensive",
  "highest_rated",
  "most_amenities",
  "first",
  "last",
];

const SORT_MODES = [
  "price_asc",
  "price_desc",
  "rating_desc",
  "amenities_desc",
  "newest",
];

const ACTION_ALIASES = {
  SEARCH_STAYS: "SEARCH_LISTINGS",
  FILTER_STAYS: "FILTER_LISTINGS",
  CHECK_AVAILABILITY: "CHECK_AVAILABILITY",
  COMPARE_STAYS: "COMPARE_PROPERTIES",
  SAVE_STAY: "SAVE_PROPERTY",
  UNSAVE_STAY: "UNSAVE_PROPERTY",
  SHOW_BOOKING_SUMMARY: "SHOW_BOOKING_SUMMARY",
  BOOK_STAY: "BOOK_STAY",
};

const ACTION_TO_WORKFLOW_NAME = {
  SEARCH_LISTINGS: "search_stays",
  FILTER_LISTINGS: "filter_stays",
  RANK_LISTINGS: "rank_stays",
  CHECK_AVAILABILITY: "check_availability",
  COMPARE_PROPERTIES: "compare_stays",
  VIEW_PROPERTY: "view_stay",
  SAVE_PROPERTY: "save_stay",
  UNSAVE_PROPERTY: "unsave_stay",
  VIEW_SAVED_PROPERTIES: "view_saved_stays",
  SHOW_BOOKING_SUMMARY: "show_booking_summary",
  BOOK_STAY: "book_stay",
  CANCEL_BOOKING: "cancel_booking",
  VIEW_BOOKINGS: "view_bookings",
  NAVIGATE_PAGE: "navigate_page",
  INITIATE_PAYMENT: "initiate_payment",
  RETRIEVE_KNOWLEDGE: "retrieve_knowledge",
  CREATE_LISTING: "create_listing",
  UPDATE_LISTING: "update_listing",
  DELETE_LISTING: "delete_listing",
  DIAGNOSE_LISTING: "diagnose_listing",
  VIEW_HISTORY: "view_history",
  CLARIFY_REQUEST: "clarify_request",
  UNKNOWN_INTENT: "unsupported_action",
};

const ALLOWLISTED_ACTIONS = {
  SEARCH_LISTINGS: {
    title: "Search verified accommodation listings",
    requiresAuth: false,
    requiresOwner: false,
    destructive: false,
  },
  FILTER_LISTINGS: {
    title: "Filter accommodation listings by constraints",
    requiresAuth: false,
    requiresOwner: false,
    destructive: false,
  },
  RANK_LISTINGS: {
    title: "Rank and select top matching listings",
    requiresAuth: false,
    requiresOwner: false,
    destructive: false,
  },
  CHECK_AVAILABILITY: {
    title: "Check date-specific stay availability in MongoDB",
    requiresAuth: false,
    requiresOwner: false,
    destructive: false,
  },
  COMPARE_PROPERTIES: {
    title: "Compare properties side-by-side",
    requiresAuth: false,
    requiresOwner: false,
    destructive: false,
  },
  VIEW_PROPERTY: {
    title: "Display selected property details",
    requiresAuth: false,
    requiresOwner: false,
    destructive: false,
  },
  SAVE_PROPERTY: {
    title: "Save selected stay to user shortlist",
    requiresAuth: true,
    requiresOwner: false,
    destructive: false,
  },
  UNSAVE_PROPERTY: {
    title: "Remove stay from user shortlist",
    requiresAuth: true,
    requiresOwner: false,
    destructive: false,
  },
  VIEW_SAVED_PROPERTIES: {
    title: "Retrieve user saved accommodations",
    requiresAuth: true,
    requiresOwner: false,
    destructive: false,
  },
  SHOW_BOOKING_SUMMARY: {
    title: "Prepare booking summary with dates, guests, and total price",
    requiresAuth: false,
    requiresOwner: false,
    destructive: false,
  },
  BOOK_STAY: {
    title: "Create confirmed or checkout-pending booking in MongoDB",
    requiresAuth: true,
    requiresOwner: false,
    destructive: false,
  },
  CANCEL_BOOKING: {
    title: "Cancel pending or active stay booking in MongoDB",
    requiresAuth: true,
    requiresOwner: false,
    destructive: false,
  },
  VIEW_BOOKINGS: {
    title: "Open user bookings & trip history",
    requiresAuth: true,
    requiresOwner: false,
    destructive: false,
  },
  NAVIGATE_PAGE: {
    title: "Navigate to the requested GramaStay page",
    requiresAuth: false,
    requiresOwner: false,
    destructive: false,
  },
  INITIATE_PAYMENT: {
    title: "Prepare secure Razorpay checkout & redirect to Payment",
    requiresAuth: true,
    requiresOwner: false,
    destructive: false,
  },
  RETRIEVE_KNOWLEDGE: {
    title: "Retrieve grounded policy, FAQ, and property information via Local RAG",
    requiresAuth: false,
    requiresOwner: false,
    destructive: false,
  },
  CREATE_LISTING: {
    title: "Prepare or create new host listing",
    requiresAuth: true,
    requiresOwner: true,
    destructive: false,
  },
  UPDATE_LISTING: {
    title: "Verify ownership & prepare listing update",
    requiresAuth: true,
    requiresOwner: true,
    destructive: false,
  },
  DELETE_LISTING: {
    title: "Delete verified owner listing (requires confirmation)",
    requiresAuth: true,
    requiresOwner: true,
    destructive: true,
  },
  DIAGNOSE_LISTING: {
    title: "Audit owner listings for visibility issues",
    requiresAuth: true,
    requiresOwner: false,
    destructive: false,
  },
  VIEW_HISTORY: {
    title: "Retrieve auditable workflow execution history",
    requiresAuth: false,
    requiresOwner: false,
    destructive: false,
  },
  CLARIFY_REQUEST: {
    title: "Request clarification for missing or ambiguous details",
    requiresAuth: false,
    requiresOwner: false,
    destructive: false,
  },
  UNKNOWN_INTENT: {
    title: "Mark unsupported action as unavailable",
    requiresAuth: false,
    requiresOwner: false,
    destructive: false,
  },
};

function canonicalizeActionName(rawAction) {
  const upper = String(rawAction || "").trim().toUpperCase();
  return ACTION_ALIASES[upper] || upper;
}

function sanitizeActionParameters(rawParams = {}) {
  if (!rawParams || typeof rawParams !== "object" || Array.isArray(rawParams)) {
    return {};
  }

  const clean = {};

  if (typeof rawParams.location === "string" && rawParams.location.trim()) {
    clean.location = rawParams.location.trim().slice(0, 60);
  }
  if (typeof rawParams.q === "string" && rawParams.q.trim()) {
    clean.q = rawParams.q.trim().slice(0, 100);
  }

  const rawMax =
    rawParams.maxPricePerNight !== undefined && rawParams.maxPricePerNight !== null
      ? rawParams.maxPricePerNight
      : rawParams.maxPrice;
  if (rawMax !== undefined && rawMax !== null) {
    const maxP = Number(rawMax);
    if (Number.isFinite(maxP) && maxP > 0) {
      clean.maxPrice = maxP;
      clean.maxPricePerNight = maxP;
    }
  }

  if (rawParams.minPrice !== undefined && rawParams.minPrice !== null) {
    const minP = Number(rawParams.minPrice);
    if (Number.isFinite(minP) && minP >= 0) clean.minPrice = minP;
  }
  if (rawParams.guests !== undefined && rawParams.guests !== null) {
    const g = Number(rawParams.guests);
    if (Number.isInteger(g) && g >= 1 && g <= 30) clean.guests = g;
  }
  if (rawParams.limit !== undefined && rawParams.limit !== null) {
    const l = Number(rawParams.limit);
    if (Number.isInteger(l) && l >= 1 && l <= 20) clean.limit = l;
  }
  if (typeof rawParams.propertyType === "string") {
    const pt = rawParams.propertyType.trim().toLowerCase();
    if (PROPERTY_TYPES.includes(pt)) clean.propertyType = pt;
  }
  if (Array.isArray(rawParams.amenities)) {
    const normalized = normalizeAmenitiesInput(rawParams.amenities).filter((a) =>
      KNOWN_AMENITIES.includes(a)
    );
    if (normalized.length > 0) clean.amenities = normalized;
  }
  if (typeof rawParams.sort === "string" && SORT_MODES.includes(rawParams.sort)) {
    clean.sort = rawParams.sort;
  }
  if (
    typeof rawParams.selection === "string" &&
    SELECTION_MODES.includes(rawParams.selection.trim().toLowerCase())
  ) {
    clean.selection = rawParams.selection.trim().toLowerCase();
  }
  if (typeof rawParams.requiresExplicitSelection === "boolean") {
    clean.requiresExplicitSelection = rawParams.requiresExplicitSelection;
  }
  if (typeof rawParams.createPendingForCheckout === "boolean") {
    clean.createPendingForCheckout = rawParams.createPendingForCheckout;
  }
  if (typeof rawParams.autoConfirm === "boolean") {
    clean.autoConfirm = rawParams.autoConfirm;
  }
  if (
    typeof rawParams.nextAfterPayment === "string" &&
    /^\/[a-z0-9\-_/?=&%]*$/i.test(rawParams.nextAfterPayment.trim())
  ) {
    clean.nextAfterPayment = rawParams.nextAfterPayment.trim().slice(0, 120);
  }
  if (typeof rawParams.excludeSelected === "boolean") {
    clean.excludeSelected = rawParams.excludeSelected;
  }
  if (rawParams.ordinal !== undefined && rawParams.ordinal !== null) {
    const ord = Number(rawParams.ordinal);
    if (Number.isInteger(ord) && ord >= 1 && ord <= 20) clean.ordinal = ord;
  }
  if (
    typeof rawParams.listingId === "string" &&
    /^[a-f0-9]{24}$/i.test(rawParams.listingId.trim())
  ) {
    clean.listingId = rawParams.listingId.trim();
  }
  if (
    typeof rawParams.listingTitle === "string" &&
    rawParams.listingTitle.trim()
  ) {
    clean.listingTitle = rawParams.listingTitle.trim().slice(0, 100);
  }
  if (typeof rawParams.checkIn === "string" && isValidISODate(rawParams.checkIn.trim())) {
    clean.checkIn = rawParams.checkIn.trim();
  }
  if (typeof rawParams.checkOut === "string" && isValidISODate(rawParams.checkOut.trim())) {
    clean.checkOut = rawParams.checkOut.trim();
  }
  if (Array.isArray(rawParams.compareBy)) {
    const filtered = rawParams.compareBy
      .map((x) => String(x).trim().toLowerCase())
      .filter((x) =>
        ["price", "amenities", "facilities", "rating", "ratings", "location"].includes(
          x
        )
      )
      .map((x) => {
        if (x === "facilities") return "amenities";
        if (x === "ratings") return "rating";
        return x;
      });
    if (filtered.length > 0) clean.compareBy = [...new Set(filtered)];
  }
  if (typeof rawParams.title === "string" && rawParams.title.trim()) {
    clean.title = rawParams.title.trim().slice(0, 140);
  }
  if (typeof rawParams.description === "string" && rawParams.description.trim()) {
    clean.description = rawParams.description.trim().slice(0, 2000);
  }
  const rawImg =
    typeof rawParams.imageUrl === "string"
      ? rawParams.imageUrl
      : rawParams.image && typeof rawParams.image.url === "string"
      ? rawParams.image.url
      : null;
  if (rawImg && /^https?:\/\/\S+$/i.test(rawImg.trim())) {
    clean.imageUrl = rawImg.trim().slice(0, 500);
  }
  if (rawParams.price !== undefined && rawParams.price !== null) {
    const pVal = Number(rawParams.price);
    if (Number.isFinite(pVal) && pVal >= 0) clean.price = pVal;
  }
  if (rawParams.maxGuests !== undefined && rawParams.maxGuests !== null) {
    const mg = Number(rawParams.maxGuests);
    if (Number.isInteger(mg) && mg >= 1 && mg <= 30) clean.maxGuests = mg;
  }
  if (rawParams.bedrooms !== undefined && rawParams.bedrooms !== null) {
    const bd = Number(rawParams.bedrooms);
    if (Number.isInteger(bd) && bd >= 1 && bd <= 20) clean.bedrooms = bd;
  }
  if (typeof rawParams.state === "string" && rawParams.state.trim()) {
    clean.state = rawParams.state.trim().slice(0, 60);
  }
  if (typeof rawParams.country === "string" && rawParams.country.trim()) {
    clean.country = rawParams.country.trim().slice(0, 60);
  }
  if (typeof rawParams.hostName === "string" && rawParams.hostName.trim()) {
    clean.hostName = rawParams.hostName.trim().slice(0, 80);
  }
  if (rawParams.houseRules) {
    const rules = normalizeHouseRulesInput(rawParams.houseRules);
    if (rules && rules.length > 0) clean.houseRules = rules.slice(0, 12);
  }
  if (
    typeof rawParams.targetUrl === "string" &&
    /^\/[a-z0-9\-_/?=&%]*$/i.test(rawParams.targetUrl.trim())
  ) {
    clean.targetUrl = rawParams.targetUrl.trim();
  }
  if (typeof rawParams.routeKey === "string" && rawParams.routeKey.trim()) {
    clean.routeKey = rawParams.routeKey.trim().toUpperCase().slice(0, 40);
  }
  if (typeof rawParams.pageTitle === "string" && rawParams.pageTitle.trim()) {
    clean.pageTitle = rawParams.pageTitle.trim().slice(0, 80);
  }
  if (
    typeof rawParams.bookingId === "string" &&
    /^[a-f0-9]{24}$/i.test(rawParams.bookingId.trim())
  ) {
    clean.bookingId = rawParams.bookingId.trim();
  }
  if (typeof rawParams.query === "string" && rawParams.query.trim()) {
    clean.query = rawParams.query.trim().slice(0, 300);
  }
  if (typeof rawParams.reason === "string" && rawParams.reason.trim()) {
    clean.reason = rawParams.reason.trim().slice(0, 240);
  }

  return clean;
}

/**
 * Validates a multi-action objective plan against the allowlisted action registry
 * and verifies DAG integrity (no cycles or unknown references).
 */
function validateActionPlan(candidate, rawPrompt = "") {
  if (!candidate || typeof candidate !== "object") {
    throw new Error("Parsed objective must be a JSON object");
  }

  let rawActions = Array.isArray(candidate.actions) ? candidate.actions : null;

  if (!rawActions && candidate.intentType) {
    rawActions = [
      {
        id: "step_1",
        action: candidate.intentType,
        parameters: candidate.params || {},
        dependsOn: [],
      },
    ];
  }

  if (!rawActions || rawActions.length === 0) {
    throw new Error("Plan must contain at least one action in actions[]");
  }
  if (rawActions.length > 10) {
    rawActions = rawActions.slice(0, 10);
  }

  const normalizedActions = [];
  const seenIds = new Set();
  const actionNameToLastId = new Map();

  for (let i = 0; i < rawActions.length; i++) {
    const item = rawActions[i];
    if (!item || typeof item !== "object") {
      throw new Error(`Action at index ${i} must be an object`);
    }

    const actionName = canonicalizeActionName(item.action);
    if (!INTENT_TYPES.includes(actionName) || !ALLOWLISTED_ACTIONS[actionName]) {
      throw new Error(`Disallowed or unknown action: ${item.action}`);
    }

    let id =
      typeof item.id === "string" && item.id.trim()
        ? item.id.trim().slice(0, 40)
        : `step_${i + 1}`;
    if (seenIds.has(id)) {
      id = `${id}_${i + 1}`;
    }
    seenIds.add(id);

    const rawDeps = Array.isArray(item.dependsOn) ? item.dependsOn : [];
    const resolvedDeps = [];
    for (const dep of rawDeps) {
      const depStr = String(dep || "").trim();
      if (!depStr) continue;
      if (seenIds.has(depStr) && depStr !== id) {
        resolvedDeps.push(depStr);
      } else {
        const canonicalDep = canonicalizeActionName(depStr);
        if (actionNameToLastId.has(canonicalDep)) {
          resolvedDeps.push(actionNameToLastId.get(canonicalDep));
        }
      }
    }

    const parameters = sanitizeActionParameters(
      item.parameters || item.params || {}
    );

    normalizedActions.push({
      id,
      action: actionName,
      workflowAction: ACTION_TO_WORKFLOW_NAME[actionName] || actionName.toLowerCase(),
      parameters,
      dependsOn: [...new Set(resolvedDeps)],
    });

    actionNameToLastId.set(actionName, id);
  }

  const primaryAction = normalizedActions[0];
  const mergedParams = normalizedActions.reduce(
    (acc, a) => ({ ...acc, ...a.parameters }),
    {}
  );

  const actionNames = new Set(normalizedActions.map((a) => a.action));
  let primaryIntentType = primaryAction.action;
  if (actionNames.has("BOOK_STAY")) {
    primaryIntentType = "BOOK_STAY";
  } else if (actionNames.has("COMPARE_PROPERTIES") && normalizedActions.length <= 4) {
    primaryIntentType = "COMPARE_PROPERTIES";
  }

  const objective =
    typeof candidate.objective === "string" && candidate.objective.trim()
      ? candidate.objective.trim().slice(0, 220)
      : rawPrompt
      ? rawPrompt.slice(0, 220)
      : primaryIntentType;

  return {
    objective,
    actions: normalizedActions,
    intentType: primaryIntentType,
    params: mergedParams,
    confidence:
      typeof candidate.confidence === "number"
        ? Math.min(1, Math.max(0, candidate.confidence))
        : 0.9,
    clarificationQuestion:
      typeof candidate.clarificationQuestion === "string" &&
      candidate.clarificationQuestion.trim()
        ? candidate.clarificationQuestion.trim().slice(0, 320)
        : null,
  };
}

function selectFromWorkingSet(workingSet = [], selection = "first") {
  if (!Array.isArray(workingSet) || workingSet.length === 0) return null;
  const copy = [...workingSet];

  switch (selection) {
    case "cheapest":
      copy.sort((a, b) => Number(a.price) - Number(b.price));
      return copy[0];
    case "most_expensive":
      copy.sort((a, b) => Number(b.price) - Number(a.price));
      return copy[0];
    case "highest_rated":
      copy.sort((a, b) => (Number(b.rating) || 0) - (Number(a.rating) || 0));
      return copy[0];
    case "most_amenities":
      copy.sort(
        (a, b) => (b.amenities?.length || 0) - (a.amenities?.length || 0)
      );
      return copy[0];
    case "last":
      return copy[copy.length - 1];
    case "first":
    default:
      return copy[0];
  }
}

function rankWorkingSet(workingSet = [], sortMode = "price_asc", limit = null) {
  const ranked = [...workingSet];
  switch (sortMode) {
    case "price_asc":
      ranked.sort(
        (a, b) =>
          Number(a.price) - Number(b.price) ||
          (Number(b.rating) || 0) - (Number(a.rating) || 0)
      );
      break;
    case "price_desc":
      ranked.sort((a, b) => Number(b.price) - Number(a.price));
      break;
    case "rating_desc":
      ranked.sort(
        (a, b) =>
          (Number(b.rating) || 0) - (Number(a.rating) || 0) ||
          Number(a.price) - Number(b.price)
      );
      break;
    case "amenities_desc":
      ranked.sort(
        (a, b) =>
          (b.amenities?.length || 0) - (a.amenities?.length || 0) ||
          Number(a.price) - Number(b.price)
      );
      break;
    case "newest":
      ranked.sort(
        (a, b) =>
          new Date(b.createdAt || 0).getTime() -
          new Date(a.createdAt || 0).getTime()
      );
      break;
    default:
      break;
  }

  if (limit && Number.isInteger(limit) && limit > 0) {
    return ranked.slice(0, limit);
  }
  return ranked;
}

module.exports = {
  ALLOWLISTED_ACTIONS,
  ACTION_ALIASES,
  ACTION_TO_WORKFLOW_NAME,
  SELECTION_MODES,
  SORT_MODES,
  canonicalizeActionName,
  sanitizeActionParameters,
  validateActionPlan,
  selectFromWorkingSet,
  rankWorkingSet,
};
