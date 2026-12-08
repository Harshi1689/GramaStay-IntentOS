const { normalizeAndTokenize } = require("./localNlp");

const NAVIGATION_ROUTES = [
  {
    key: "SAVED",
    action: "NAVIGATE_PAGE",
    targetUrl: "/saved",
    pageTitle: "Saved Stays",
    requiresAuth: true,
    requiresOwner: false,
    patterns: [
      /\b(saved|favourites?|favorites?|shortlist(ed)?|bookmarks?|wish\s*list)\b/i,
    ],
    keywords: ["saved", "favourites", "favorites", "shortlist", "bookmark"],
  },
  {
    key: "PAYMENT",
    action: "INITIATE_PAYMENT",
    targetUrl: "/payment",
    pageTitle: "Payment & Checkout",
    requiresAuth: true,
    requiresOwner: false,
    patterns: [
      /\b(payment|checkout|pay\s+now|pay\s+for|complete\s+(?:my\s+)?payment|proceed\s+(?:to|with)\s+(?:checkout|payment|my\s+booking))\b/i,
    ],
    keywords: ["payment", "checkout", "pay", "razorpay", "billing"],
  },
  {
    key: "BOOKINGS",
    action: "VIEW_BOOKINGS",
    targetUrl: "/bookings",
    pageTitle: "My Bookings",
    requiresAuth: true,
    requiresOwner: false,
    patterns: [
      /\b(?:my|open|show|view|check)\s+(?:confirmed\s+|upcoming\s+)?bookings?\b/i,
      /\b(?:my\s+)?trips?\b/i,
    ],
    keywords: ["booking", "trips", "reservations"],
  },
  {
    key: "HISTORY",
    action: "NAVIGATE_PAGE",
    targetUrl: "/history",
    pageTitle: "Activity & Execution History",
    requiresAuth: false,
    requiresOwner: false,
    patterns: [
      /\b(booking\s+history|execution\s+history|action\s+history|history|previous\s+searches|recent\s+searches|past\s+searches|activity\s+(?:page|log))\b/i,
    ],
    keywords: ["history", "activity", "previous", "searches", "audit"],
  },
  {
    key: "PROFILE",
    action: "NAVIGATE_PAGE",
    targetUrl: "/profile",
    pageTitle: "Account Profile",
    requiresAuth: true,
    requiresOwner: false,
    patterns: [
      /\b(profile|my\s+account|account\s+page|account\s+settings)\b/i,
    ],
    keywords: ["profile", "account"],
  },
  {
    key: "COMPARE",
    action: "NAVIGATE_PAGE",
    targetUrl: "/compare",
    pageTitle: "Compare Accommodations",
    requiresAuth: false,
    requiresOwner: false,
    patterns: [
      /\bcompare\s+(?:the\s+)?(?:selected|chosen|my|these|saved)?\s*(?:properties|stays|homestays|listings)\b/i,
      /\b(?:open|go\s+to|take\s+me\s+to|show)\s+(?:the\s+)?compar(?:e|ison)\b/i,
    ],
    keywords: ["compare", "comparison"],
  },
  {
    key: "EXPLORE",
    action: "NAVIGATE_PAGE",
    targetUrl: "/listings",
    pageTitle: "Explore Stays",
    requiresAuth: false,
    requiresOwner: false,
    patterns: [
      /\b(?:explore|browse)\s+(?:all\s+|available\s+)?(?:stays|listings|properties|homestays)\b/i,
      /\b(?:go\s+to|open|take\s+me\s+to|navigate\s+to)\s+(?:the\s+)?stays\b/i,
    ],
    keywords: ["explore", "browse", "stays"],
  },
  {
    key: "MY_LISTINGS",
    action: "NAVIGATE_PAGE",
    targetUrl: "/my-listings",
    pageTitle: "My Host Listings",
    requiresAuth: true,
    requiresOwner: true,
    patterns: [
      /\b(?:my\s+listings|my\s+properties|host\s+dashboard)\b/i,
    ],
    keywords: ["mylistings", "host", "dashboard"],
  },
  {
    key: "HOME",
    action: "NAVIGATE_PAGE",
    targetUrl: "/",
    pageTitle: "Home",
    requiresAuth: false,
    requiresOwner: false,
    patterns: [
      /\b(?:go\s+to|take\s+me\s+to|open|navigate\s+to|back\s+to|show)\s+(?:the\s+)?home(?:\s*page)?\b/i,
    ],
    keywords: ["home", "homepage"],
  },
  {
    key: "LOGIN",
    action: "NAVIGATE_PAGE",
    targetUrl: "/login",
    pageTitle: "Sign In",
    requiresAuth: false,
    requiresOwner: false,
    patterns: [
      /\b(?:sign\s*(?:me\s*)?in|log\s*(?:me\s*)?in|login\s+page)\b/i,
    ],
    keywords: ["login", "signin"],
  },
  {
    key: "REGISTER",
    action: "NAVIGATE_PAGE",
    targetUrl: "/register",
    pageTitle: "Create Account",
    requiresAuth: false,
    requiresOwner: false,
    patterns: [
      /\b(?:sign\s*(?:me\s*)?up|create\s+(?:an\s+)?account|register\s+page)\b/i,
    ],
    keywords: ["register", "signup"],
  },
];

const NAVIGATION_VERB_REGEX =
  /\b(open|show|go\s+to|take\s+me\s+to|navigate\s+to|visit|bring\s+up|view|see|proceed|complete|want\s+to\s+(?:see|view|open|pay|go)|sign\s+me|log\s+me|explore|compare\s+selected)\b/i;

/**
 * Classifies natural-language navigation or payment-initiation intents.
 * Leaves compound search queries ("Find stays in Coorg under 2000") untouched.
 */
function resolveNavigationIntent(rawPrompt) {
  const text = String(rawPrompt || "").trim();
  const lower = text.toLowerCase();

  // Compound workflow requests (search + filter + rank + compare + save + book + payment + saved,
  // ordinal follow-ups, cancel pending booking) MUST execute in workflow planner, NOT single-step navigation redirect.
  const isCompoundWorkflow =
    (/\b(book|reserve)\b/i.test(lower) &&
      /\b(pay|payment|checkout|saved|favourites|favorites|compare|find|search|under|below|wifi|wi-?fi|parking|homestay|stay|cottage|villa|check[-\s]?in|selected|cheapest|lowest)\b/i.test(
        lower
      )) ||
    (/\b(save|bookmark|shortlist|compare|rank|lowest|cheapest)\b/i.test(lower) &&
      /\b(find|search|filter|saved|payment|checkout|book|reserve|cheapest|lowest)\b/i.test(lower) &&
      !/^\s*(?:open|show|go\s+to|view)\s+(?:my\s+)?saved\b/i.test(lower)) ||
    (/\b(find|search|filter)\b/i.test(lower) &&
      /\b(homestays?|stays?|cottages?|villas?|treehouses?|cabins?|under|below|₹|\d{3,}|wifi|wi-?fi|parking|breakfast|pool|guests?|people|in\s+[a-z]+|cheapest|lowest)\b/i.test(
        lower
      )) ||
    (/\b(second|third|2nd|3rd|next)\s+(?:cheapest|lowest|best|most|property|homestay|stay)\b/i.test(lower)) ||
    (/\b(remaining\s+(?:properties|stays|homestays|options))\b/i.test(lower)) ||
    (/\bcancel\b.*\b(pending|booking|reservation)\b/i.test(lower));

  if (isCompoundWorkflow) {
    return { matched: false };
  }

  // Distinguish explicit stay search ("find homestays in Coorg") from pure navigation
  const hasExplicitSearchCriteria =
    /\b(?:under|below|less\s+than|above|over|₹|\d{3,}|wifi|wi-?fi|parking|breakfast|pool|guests?|people|check[-\s]?in)\b/i.test(
      lower
    ) && !/\b(pay|payment|checkout|saved|favourites|favorites|history|profile|account)\b/i.test(lower);

  if (hasExplicitSearchCriteria) {
    return { matched: false };
  }

  // Compound compare+save+book prompts go to workflow planner, NOT instant redirect
  if (
    /\b(save|book|rank|cheapest)\b/i.test(lower) &&
    /\bcompare\b/i.test(lower) &&
    !/\b(selected\s+(?:stays|properties|homestays)|pay|checkout)\b/i.test(lower)
  ) {
    return { matched: false };
  }

  // "Show my saved properties and compare them" stays inside workflow executor
  if (/\bcompare\b/i.test(lower) && /\bsaved\b/i.test(lower)) {
    return { matched: false };
  }

  // Priority check: Booking history vs Open bookings
  if (/\b(booking\s+history|previous\s+searches|action\s+log|history)\b/i.test(lower)) {
    const histRoute = NAVIGATION_ROUTES.find((r) => r.key === "HISTORY");
    return {
      matched: true,
      ...histRoute,
      confidence: 0.94,
    };
  }

  for (const route of NAVIGATION_ROUTES) {
    if (route.patterns.some((rx) => rx.test(lower))) {
      // Guard "Explore" so "Explore 3 homestays in Coorg" runs search instead of redirect
      if (
        route.key === "EXPLORE" &&
        /\b(coorg|chikmagalur|wayanad|gokarna|hampi|munnar|alleppey|rishikesh|udaipur|spiti)\b/i.test(
          lower
        )
      ) {
        return { matched: false };
      }

      // Guard "Compare selected properties" vs "Compare three properties in Chikmagalur"
      if (
        route.key === "COMPARE" &&
        /\b(coorg|chikmagalur|wayanad|gokarna|hampi|munnar|alleppey|under|₹|\d+)\b/i.test(
          lower
        )
      ) {
        return { matched: false };
      }

      return {
        matched: true,
        ...route,
        confidence: 0.94,
      };
    }
  }

  // Fuzzy NLP token matching if a clear navigation verb is present
  if (NAVIGATION_VERB_REGEX.test(lower)) {
    const tokens = new Set(normalizeAndTokenize(lower));
    let best = null;
    let bestHits = 0;
    for (const route of NAVIGATION_ROUTES) {
      const hits = route.keywords.filter((k) => tokens.has(k)).length;
      if (hits > bestHits) {
        bestHits = hits;
        best = route;
      }
    }
    if (best && bestHits > 0) {
      return {
        matched: true,
        ...best,
        confidence: 0.85,
      };
    }
  }

  return { matched: false };
}

module.exports = {
  NAVIGATION_ROUTES,
  resolveNavigationIntent,
};
