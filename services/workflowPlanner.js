const {
  ALLOWLISTED_ACTIONS,
  ACTION_TO_WORKFLOW_NAME,
} = require("./actionRegistry");

/**
 * Topologically orders validated actions according to dependsOn[]
 * and builds the initial pending workflow step list.
 */
function topologicalSortActions(actions = []) {
  const byId = new Map(actions.map((a) => [a.id, a]));
  const visited = new Set();
  const visiting = new Set();
  const ordered = [];

  function visit(id) {
    if (visited.has(id)) return;
    if (visiting.has(id)) {
      throw new Error(`Circular dependency detected at action ${id}`);
    }
    const node = byId.get(id);
    if (!node) return;
    visiting.add(id);
    for (const depId of node.dependsOn || []) {
      if (byId.has(depId)) visit(depId);
    }
    visiting.delete(id);
    visited.add(id);
    ordered.push(node);
  }

  for (const act of actions) {
    visit(act.id);
  }

  return ordered;
}

function formatActionStepTitle(act) {
  const p = act.parameters || {};
  switch (act.action) {
    case "SEARCH_LISTINGS": {
      const budgetVal = p.maxPricePerNight ?? p.maxPrice;
      const bits = [
        p.limit ? `top ${p.limit}` : null,
        p.propertyType ? `${p.propertyType}s` : "stays",
        p.location ? `in ${p.location}` : null,
        p.guests ? `for ${p.guests}+ guests` : null,
        budgetVal ? `under ₹${Number(budgetVal).toLocaleString("en-IN")}/night` : null,
      ].filter(Boolean);
      return `Search ${bits.join(" ")}`;
    }
    case "FILTER_LISTINGS": {
      const budgetVal = p.maxPricePerNight ?? p.maxPrice;
      return `Filter stays by ${
        [
          budgetVal ? `budget ≤ ₹${budgetVal}/night` : null,
          p.guests ? `${p.guests}+ guests` : null,
          p.amenities?.length ? p.amenities.join(", ") : null,
        ]
          .filter(Boolean)
          .join(" & ") || "constraints"
      }`;
    }
    case "RANK_LISTINGS":
      return `Rank ${p.limit ? `top ${p.limit}` : "listings"} (${
        p.sort || "price_asc"
      })`;
    case "CHECK_AVAILABILITY":
      return p.checkIn && p.checkOut
        ? `Check date availability (${p.checkIn} to ${p.checkOut})`
        : "Check stay availability";
    case "COMPARE_PROPERTIES":
      return `Compare properties${
        p.compareBy?.length ? ` on ${p.compareBy.join(" & ")}` : ""
      }`;
    case "SAVE_PROPERTY":
      return `Save ${
        p.listingTitle
          ? `"${p.listingTitle}"`
          : p.listingId
          ? "selected stay"
          : p.selection
          ? `${p.selection} stay`
          : "selected homestay"
      } to shortlist`;
    case "UNSAVE_PROPERTY":
      return `Remove ${
        p.listingTitle ? `"${p.listingTitle}"` : p.selection || "stay"
      } from shortlist`;
    case "SHOW_BOOKING_SUMMARY":
      return p.checkIn && p.checkOut
        ? `Prepare booking summary (${p.checkIn} to ${p.checkOut})`
        : "Prepare booking summary";
    case "BOOK_STAY":
      return p.checkIn && p.checkOut
        ? `Book stay (${p.checkIn} to ${p.checkOut})`
        : "Book selected stay";
    case "CANCEL_BOOKING":
      return "Cancel pending booking";
    case "VIEW_BOOKINGS":
      return "Open your bookings page";
    case "NAVIGATE_PAGE":
      return p.pageTitle ? `Navigate to ${p.pageTitle}` : "Navigate to requested page";
    case "INITIATE_PAYMENT":
      return "Prepare booking checkout & navigate to Payment";
    case "RETRIEVE_KNOWLEDGE":
      return p.location
        ? `Search knowledge base (${p.location})`
        : "Retrieve grounded accommodation & policy knowledge";
    case "VIEW_PROPERTY":
      return `Load details for ${
        p.listingTitle
          ? `"${p.listingTitle}"`
          : p.selection
          ? `${p.selection} property`
          : "selected property"
      }`;
    default:
      return ALLOWLISTED_ACTIONS[act.action]?.title || act.action;
  }
}

function buildWorkflowPlan(parsedPlan) {
  const actions = Array.isArray(parsedPlan?.actions)
    ? parsedPlan.actions
    : [];
  const ordered = topologicalSortActions(actions);

  return ordered.map((act) => {
    const meta = ALLOWLISTED_ACTIONS[act.action] || {};
    return {
      stepId: act.id,
      action: act.action,
      workflowAction:
        act.workflowAction ||
        ACTION_TO_WORKFLOW_NAME[act.action] ||
        act.action.toLowerCase(),
      operation: act.action,
      title: formatActionStepTitle(act),
      parameters: act.parameters || {},
      dependsOn: act.dependsOn || [],
      requiresAuth: Boolean(meta.requiresAuth),
      requiresOwner: Boolean(meta.requiresOwner),
      destructive: Boolean(meta.destructive),
      status: "pending",
      detail: "",
      durationMs: 0,
    };
  });
}

module.exports = { buildWorkflowPlan, topologicalSortActions };
