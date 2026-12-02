const { PROPERTY_TYPES } = require("../models/listing");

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
];

const WORD_NUMBERS = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
};

/**
 * Lightweight natural-language constraint extractor used by the homepage
 * and explore search bar. Full workflow planning is built in Step 4.
 */
function parseQuickSearchIntent(rawIntent) {
  if (!rawIntent || !String(rawIntent).trim()) {
    return {};
  }

  const text = String(rawIntent).trim();
  const params = {};

  for (const dest of KNOWN_DESTINATIONS) {
    const rx = new RegExp(`\\b${dest.replace(/\s+/g, "\\s+")}\\b`, "i");
    if (rx.test(text)) {
      params.location = dest === "Spiti" ? "Spiti Valley" : dest;
      break;
    }
  }

  const budgetMatch = text.match(
    /(?:under|below|less\s+than|max(?:imum)?|within|up\s+to|budget(?:\s+of)?)\s*(?:₹|rs\.?|inr)?\s*([\d,]+)/i
  );
  if (budgetMatch) {
    const val = Number(budgetMatch[1].replace(/,/g, ""));
    if (Number.isFinite(val) && val > 0) {
      params.maxPrice = String(val);
    }
  } else if (/\b(affordable|budget|cheap|low\s*cost)\b/i.test(text)) {
    params.maxPrice = "2000";
    params.sort = "price_asc";
  }

  const guestMatch = text.match(
    /(?:for|guests?|people|persons?|travelers?)\s*(?:of\s*)?(\d+|one|two|three|four|five|six)\b|\b(\d+|one|two|three|four|five|six)\s+(?:people|persons?|guests?|travelers?)\b/i
  );
  if (guestMatch) {
    const rawNum = (guestMatch[1] || guestMatch[2] || "").toLowerCase();
    const g = WORD_NUMBERS[rawNum] || Number(rawNum);
    if (Number.isFinite(g) && g >= 1) {
      params.guests = String(g);
    }
  }

  const limitMatch = text.match(
    /\b(?:find|show|compare|top|best)\s+(\d+|one|two|three|four|five)\b/i
  );
  if (limitMatch) {
    const rawLim = limitMatch[1].toLowerCase();
    const l = WORD_NUMBERS[rawLim] || Number(rawLim);
    if (Number.isFinite(l) && l >= 1 && l <= 12) {
      params.limit = String(l);
    }
  }

  for (const pt of PROPERTY_TYPES) {
    const rx = new RegExp(`\\b${pt}s?\\b`, "i");
    if (rx.test(text)) {
      params.propertyType = pt;
      break;
    }
  }

  const matchedAmenities = AMENITY_PATTERNS.filter((p) => p.regex.test(text)).map(
    (p) => p.key
  );
  if (matchedAmenities.length > 0) {
    params.amenities = matchedAmenities;
  }

  // Fallback to keyword search if no structured fields matched
  if (Object.keys(params).length === 0) {
    params.q = text;
  }

  return params;
}

module.exports = { parseQuickSearchIntent };
