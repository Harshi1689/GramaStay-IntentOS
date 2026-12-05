const { PROPERTY_TYPES, KNOWN_AMENITIES } = require("../models/listing");
const { INTENT_TYPES } = require("../models/intentLog");
const { GEMINI_API_KEY, OPENAI_API_KEY, LLM_MODEL } = require("../config/env");
const { normalizeAmenitiesInput } = require("../utils/listingValidator");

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
  { key: "mountain-view", regex: /\b(mountain|hill|valley)\s*view\b/i },
  { key: "pet-friendly", regex: /\b(pet[\s-]?friendly|pets?\s+allowed|dog)\b/i },
  { key: "workspace", regex: /\b(workspace|work\s*desk|remote\s*work)\b/i },
  { key: "bonfire", regex: /\b(bonfire|campfire|fireplace)\b/i },
  { key: "lake-view", regex: /\b(lake|backwater|river)\s*view\b/i },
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

  // Match phrases like "in Goa", "near Pondicherry", "at Shimla"
  const inMatch = text.match(
    /\b(?:in|at|near|around)\s+([A-Z][a-zA-Z]+(?:\s+[A-Z][a-zA-Z]+)?)/
  );
  if (inMatch) {
    const candidate = inMatch[1].trim();
    if (!NON_DESTINATION_STOPWORDS.has(candidate.toLowerCase())) {
      return candidate;
    }
  }

  // Fallback lowercase "in <word>" before preposition/digits
  const lowerInMatch = text.match(
    /\b(?:in|at|near|around)\s+([a-z]{3,20})\b(?=\s+(?:for|under|below|with|within|above|over|less|max|on|and|$))/i
  );
  if (lowerInMatch) {
    const cand = lowerInMatch[1].trim();
    if (!NON_DESTINATION_STOPWORDS.has(cand.toLowerCase())) {
      return cand.charAt(0).toUpperCase() + cand.slice(1).toLowerCase();
    }
  }

  return null;
}

function extractListingId(text) {
  const match = text.match(/\b([a-f0-9]{24})\b/i);
  return match ? match[1] : null;
}

function extractQuotedOrTargetTitle(text) {
  const quoted = text.match(/["'“”]([^"'“”]{3,80})["'“”]/);
  if (quoted) return quoted[1].trim();
  return null;
}

function deterministicParseIntent(rawPrompt) {
  const text = rawPrompt ? String(rawPrompt).trim() : "";
  if (!text) {
    return {
      intentType: "CLARIFY_REQUEST",
      confidence: 0.9,
      params: {},
      clarificationQuestion:
        "Please describe what you would like to do, such as searching for stays by destination and budget, comparing properties, or viewing saved stays.",
      parserSource: "deterministic",
    };
  }

  const lower = text.toLowerCase();
  const params = {};

  const listingId = extractListingId(text);
  if (listingId) params.listingId = listingId;

  const quotedTitle = extractQuotedOrTargetTitle(text);
  if (quotedTitle) params.listingTitle = quotedTitle;

  const location = extractLocation(text);
  if (location) params.location = location;

  // Budget extraction
  const underMatch = text.match(
    /(?:under|below|less\s+than|max(?:imum)?|within|up\s+to|budget(?:\s+of)?)\s*(?:₹|rs\.?|inr)?\s*([\d,]+)/i
  );
  if (underMatch) {
    const val = Number(underMatch[1].replace(/,/g, ""));
    if (Number.isFinite(val) && val > 0) params.maxPrice = val;
  } else {
    const currencyMatch = text.match(/(?:₹|rs\.?|inr)\s*([\d,]+)/i);
    if (currencyMatch) {
      const val = Number(currencyMatch[1].replace(/,/g, ""));
      if (Number.isFinite(val) && val > 0) params.maxPrice = val;
    } else if (/\b(affordable|budget|cheap|inexpensive|low\s*cost)\b/i.test(text)) {
      params.maxPrice = 2000;
      params.sort = "price_asc";
    }
  }

  const aboveMatch = text.match(
    /(?:above|over|more\s+than|min(?:imum)?|at\s+least)\s*(?:₹|rs\.?|inr)?\s*([\d,]+)/i
  );
  if (aboveMatch) {
    const minVal = Number(aboveMatch[1].replace(/,/g, ""));
    if (Number.isFinite(minVal) && minVal >= 0) params.minPrice = minVal;
  }

  // Guests
  const guestMatch = text.match(
    /(?:for|guests?|people|persons?|travelers?)\s*(?:of\s*)?(\d+|one|two|three|four|five|six|seven|eight)\b|\b(\d+|one|two|three|four|five|six|seven|eight)\s+(?:people|persons?|guests?|travelers?)\b/i
  );
  if (guestMatch) {
    const g = extractWordOrDigitNumber(guestMatch[1] || guestMatch[2]);
    if (g && g >= 1) params.guests = g;
  }

  // Requested result limit ("three homestays", "best three", "top 2")
  const limitMatch = text.match(
    /\b(?:find|show|compare|top|best|pick|select)\s+(?:the\s+)?(?:best\s+)?(\d+|one|two|three|four|five|six)\b|\b(\d+|one|two|three|four|five|six)\s+(?:homestays?|stays?|properties|listings?|cottages?|villas?)\b/i
  );
  if (limitMatch) {
    const lim = extractWordOrDigitNumber(limitMatch[1] || limitMatch[2]);
    if (lim && lim >= 1 && lim <= 10) params.limit = lim;
  }

  // Property type
  for (const pt of PROPERTY_TYPES) {
    const rx = new RegExp(`\\b${pt}s?\\b`, "i");
    if (rx.test(text)) {
      params.propertyType = pt;
      break;
    }
  }

  // Amenities
  const amenities = AMENITY_PATTERNS.filter((p) => p.regex.test(text)).map(
    (p) => p.key
  );
  if (amenities.length > 0) params.amenities = amenities;

  // Sort hints
  if (!params.sort) {
    if (/\b(cheapest|lowest\s+price|most\s+affordable)\b/i.test(text)) {
      params.sort = "price_asc";
    } else if (/\b(expensive|luxury|highest\s+price)\b/i.test(text)) {
      params.sort = "price_desc";
    } else if (/\b(best\s+rated|top\s+rated|highest\s+rated|best)\b/i.test(text)) {
      params.sort = "rating_desc";
    }
  }

  // Compare criteria
  if (/\bcompare\b/i.test(text)) {
    const compareBy = [];
    if (/\bprice|cost|budget|rate\b/i.test(text)) compareBy.push("price");
    if (/\bfacilit|amenit|feature\b/i.test(text)) compareBy.push("amenities");
    if (/\brating|review\b/i.test(text)) compareBy.push("rating");
    if (/\blocation|place|area\b/i.test(text)) compareBy.push("location");
    params.compareBy = compareBy.length ? compareBy : ["price", "amenities", "rating"];
  }

  // Classify intent in priority order
  let intentType = "UNKNOWN_INTENT";
  let confidence = 0.88;
  let clarificationQuestion = null;

  if (
    /\b(why|not\s+appearing|not\s+showing|missing|hidden|invisible|diagnos)/i.test(lower) &&
    /\b(listing|property|homestay|stay)\b/i.test(lower)
  ) {
    intentType = "DIAGNOSE_LISTING";
    confidence = 0.92;
  } else if (
    /\b(history|recent\s+(?:accommodation\s+)?searches|past\s+intents?|action\s+log|audit)\b/i.test(
      lower
    )
  ) {
    intentType = "VIEW_HISTORY";
    confidence = 0.94;
  } else if (
    /\b(my\s+saved|saved\s+(?:properties|stays|listings|homestays)|shortlist|bookmarks?)\b/i.test(
      lower
    )
  ) {
    intentType = "VIEW_SAVED_PROPERTIES";
    confidence = 0.95;
  } else if (
    /\b(save|bookmark)\b/i.test(lower) &&
    (params.listingId || params.listingTitle || /\b(stay|listing|property|homestay)\b/i.test(lower))
  ) {
    intentType = "SAVE_PROPERTY";
    confidence = 0.9;
  } else if (
    /\b(create|add|publish|list\s+(?:a|my)?\s*new)\b/i.test(lower) &&
    /\b(listing|property|homestay|stay|accommodation)\b/i.test(lower)
  ) {
    intentType = "CREATE_LISTING";
    confidence = 0.92;
  } else if (
    /\b(update|edit|modify|change)\b/i.test(lower) &&
    /\b(listing|property|price|title|stay)\b/i.test(lower)
  ) {
    intentType = "UPDATE_LISTING";
    confidence = 0.87;
  } else if (
    /\b(delete|remove)\b/i.test(lower) &&
    /\b(listing|property|stay|homestay)\b/i.test(lower) &&
    !/\bsaved\b/i.test(lower)
  ) {
    intentType = "DELETE_LISTING";
    confidence = 0.9;
  } else if (/\bcompare\b/i.test(lower)) {
    intentType = "COMPARE_PROPERTIES";
    if (!params.limit) params.limit = 3;
    confidence = 0.95;
  } else if (
    (/\b(view|open|inspect|details?\s+(?:of|for)|show\s+details)\b/i.test(lower) &&
      (params.listingId || params.listingTitle))
  ) {
    intentType = "VIEW_PROPERTY";
    confidence = 0.91;
  } else if (
    params.location ||
    params.maxPrice !== undefined ||
    params.minPrice !== undefined ||
    params.amenities ||
    params.guests ||
    params.propertyType ||
    /\b(find|search|show|discover|stays?|homestays?|cottages?|villas?|properties|listings?|accommodations?)\b/i.test(
      lower
    )
  ) {
    const hasSpecificFilters = Boolean(
      params.maxPrice !== undefined ||
        params.minPrice !== undefined ||
        (params.amenities && params.amenities.length > 0) ||
        params.guests
    );

    if (
      !params.location &&
      !hasSpecificFilters &&
      !params.propertyType &&
      text.split(/\s+/).length <= 3
    ) {
      intentType = "CLARIFY_REQUEST";
      confidence = 0.72;
      clarificationQuestion =
        "Which destination, nightly budget, or amenities would you like? For example: \"Find homestays in Coorg under ₹2,000 with Wi-Fi and parking.\"";
    } else if (hasSpecificFilters && !params.location) {
      intentType = "FILTER_LISTINGS";
      confidence = 0.9;
    } else {
      intentType = "SEARCH_LISTINGS";
      confidence = 0.92;
    }
  } else {
    intentType = "UNKNOWN_INTENT";
    confidence = 0.4;
    clarificationQuestion =
      "I couldn't map that request to an accommodation action. Try asking to search, filter, compare homestays, view saved stays, or check your action history.";
  }

  return {
    intentType,
    confidence,
    params,
    clarificationQuestion,
    parserSource: "deterministic",
  };
}

/**
 * Validates raw JSON (e.g. from an LLM) against the strict GramaStay intent schema.
 * Rejects unknown intents, non-numeric budgets, or unapproved fields.
 */
function validateParsedIntentSchema(candidate, fallbackPrompt) {
  if (!candidate || typeof candidate !== "object") {
    throw new Error("Parsed intent must be an object");
  }

  const intentType = INTENT_TYPES.includes(candidate.intentType)
    ? candidate.intentType
    : null;
  if (!intentType) {
    throw new Error(`Invalid intentType: ${candidate.intentType}`);
  }

  const rawParams =
    candidate.params && typeof candidate.params === "object"
      ? candidate.params
      : {};
  const cleanParams = {};

  if (typeof rawParams.location === "string" && rawParams.location.trim()) {
    cleanParams.location = rawParams.location.trim().slice(0, 60);
  }
  if (rawParams.maxPrice !== undefined && rawParams.maxPrice !== null) {
    const maxP = Number(rawParams.maxPrice);
    if (Number.isFinite(maxP) && maxP > 0) cleanParams.maxPrice = maxP;
  }
  if (rawParams.minPrice !== undefined && rawParams.minPrice !== null) {
    const minP = Number(rawParams.minPrice);
    if (Number.isFinite(minP) && minP >= 0) cleanParams.minPrice = minP;
  }
  if (rawParams.guests !== undefined && rawParams.guests !== null) {
    const g = Number(rawParams.guests);
    if (Number.isInteger(g) && g >= 1 && g <= 30) cleanParams.guests = g;
  }
  if (rawParams.limit !== undefined && rawParams.limit !== null) {
    const l = Number(rawParams.limit);
    if (Number.isInteger(l) && l >= 1 && l <= 12) cleanParams.limit = l;
  }
  if (typeof rawParams.propertyType === "string") {
    const pt = rawParams.propertyType.trim().toLowerCase();
    if (PROPERTY_TYPES.includes(pt)) cleanParams.propertyType = pt;
  }
  if (Array.isArray(rawParams.amenities)) {
    const normalized = normalizeAmenitiesInput(rawParams.amenities).filter((a) =>
      KNOWN_AMENITIES.includes(a)
    );
    if (normalized.length > 0) cleanParams.amenities = normalized;
  }
  if (
    ["price_asc", "price_desc", "rating_desc", "newest"].includes(rawParams.sort)
  ) {
    cleanParams.sort = rawParams.sort;
  }
  if (typeof rawParams.listingId === "string" && /^[a-f0-9]{24}$/i.test(rawParams.listingId)) {
    cleanParams.listingId = rawParams.listingId;
  }
  if (typeof rawParams.listingTitle === "string" && rawParams.listingTitle.trim()) {
    cleanParams.listingTitle = rawParams.listingTitle.trim().slice(0, 100);
  }
  if (Array.isArray(rawParams.compareBy)) {
    cleanParams.compareBy = rawParams.compareBy
      .map((x) => String(x).trim().toLowerCase())
      .filter((x) => ["price", "amenities", "rating", "location"].includes(x));
  }

  return {
    intentType,
    confidence:
      typeof candidate.confidence === "number"
        ? Math.min(1, Math.max(0, candidate.confidence))
        : 0.85,
    params: cleanParams,
    clarificationQuestion:
      typeof candidate.clarificationQuestion === "string"
        ? candidate.clarificationQuestion.slice(0, 280)
        : null,
    rawPrompt: fallbackPrompt,
  };
}

async function tryLLMParse(rawPrompt) {
  const systemInstruction = `You are a strict intent-extraction parser for GramaStay IntentOS.
Return ONLY valid JSON matching this schema:
{
  "intentType": one of ${JSON.stringify(INTENT_TYPES)},
  "confidence": number between 0 and 1,
  "params": {
    "location"?: string,
    "maxPrice"?: number,
    "minPrice"?: number,
    "guests"?: integer,
    "limit"?: integer,
    "propertyType"?: one of ${JSON.stringify(PROPERTY_TYPES)},
    "amenities"?: subset of ${JSON.stringify(KNOWN_AMENITIES)},
    "sort"?: "price_asc" | "price_desc" | "rating_desc" | "newest",
    "listingId"?: string,
    "listingTitle"?: string,
    "compareBy"?: array of "price" | "amenities" | "rating" | "location"
  },
  "clarificationQuestion"?: string | null
}`;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5000);

  try {
    if (GEMINI_API_KEY) {
      const model = LLM_MODEL || "gemini-2.0-flash";
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(GEMINI_API_KEY)}`;
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({
          contents: [
            {
              role: "user",
              parts: [{ text: `${systemInstruction}\n\nUser request: ${rawPrompt}` }],
            },
          ],
          generationConfig: {
            responseMimeType: "application/json",
            temperature: 0.1,
          },
        }),
      });
      if (!res.ok) throw new Error(`Gemini HTTP ${res.status}`);
      const json = await res.json();
      const text = json?.candidates?.[0]?.content?.parts?.[0]?.text;
      if (!text) throw new Error("Empty Gemini response");
      return { ...validateParsedIntentSchema(JSON.parse(text), rawPrompt), parserSource: "llm" };
    }

    if (OPENAI_API_KEY) {
      const model = LLM_MODEL || "gpt-4o-mini";
      const res = await fetch("https://api.openai.com/v1/chat/completions", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${OPENAI_API_KEY}`,
        },
        signal: controller.signal,
        body: JSON.stringify({
          model,
          temperature: 0.1,
          response_format: { type: "json_object" },
          messages: [
            { role: "system", content: systemInstruction },
            { role: "user", content: rawPrompt },
          ],
        }),
      });
      if (!res.ok) throw new Error(`OpenAI HTTP ${res.status}`);
      const json = await res.json();
      const text = json?.choices?.[0]?.message?.content;
      if (!text) throw new Error("Empty OpenAI response");
      return { ...validateParsedIntentSchema(JSON.parse(text), rawPrompt), parserSource: "llm" };
    }
  } finally {
    clearTimeout(timeout);
  }

  return null;
}

async function parseIntent(rawPrompt) {
  const hasLLMKey = Boolean(GEMINI_API_KEY || OPENAI_API_KEY);
  if (hasLLMKey && rawPrompt && String(rawPrompt).trim()) {
    try {
      const llmResult = await tryLLMParse(String(rawPrompt).trim());
      if (llmResult) return llmResult;
    } catch (err) {
      const fallback = deterministicParseIntent(rawPrompt);
      return {
        ...fallback,
        parserSource: "deterministic_fallback",
        llmFallbackReason: err.message,
      };
    }
  }

  return deterministicParseIntent(rawPrompt);
}

module.exports = {
  parseIntent,
  deterministicParseIntent,
  validateParsedIntentSchema,
  KNOWN_DESTINATIONS,
};
