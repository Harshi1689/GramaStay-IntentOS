const ExpressError = require("./ExpressError");
const { PROPERTY_TYPES, KNOWN_AMENITIES } = require("../models/listing");
const { isValidISODate } = require("./dateUtils");

const AMENITY_SYNONYMS = {
  "wi-fi": "wifi",
  "wifi": "wifi",
  "wireless": "wifi",
  "internet": "wifi",
  "parking": "parking",
  "free parking": "parking",
  "car parking": "parking",
  "breakfast": "breakfast",
  "home-cooked breakfast": "breakfast",
  "kitchen": "kitchen",
  "ac": "ac",
  "air conditioning": "ac",
  "garden": "garden",
  "mountain view": "mountain-view",
  "mountain-view": "mountain-view",
  "pet friendly": "pet-friendly",
  "pet-friendly": "pet-friendly",
  "pets allowed": "pet-friendly",
  "workspace": "workspace",
  "work desk": "workspace",
  "bonfire": "bonfire",
  "campfire": "bonfire",
  "lake view": "lake-view",
  "lake-view": "lake-view",
  "pool": "pool",
  "swimming pool": "pool",
};

function escapeRegex(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function normalizeAmenity(raw) {
  if (!raw) return null;
  const cleaned = String(raw).trim().toLowerCase();
  if (AMENITY_SYNONYMS[cleaned]) return AMENITY_SYNONYMS[cleaned];
  const slug = cleaned.replace(/\s+/g, "-");
  return KNOWN_AMENITIES.includes(slug) ? slug : slug;
}

function normalizeAmenitiesInput(input) {
  if (!input) return [];
  const list = Array.isArray(input)
    ? input
    : String(input)
        .split(",")
        .map((item) => item.trim())
        .filter(Boolean);

  const normalized = list
    .map(normalizeAmenity)
    .filter(Boolean);

  return [...new Set(normalized)];
}

function normalizeHouseRulesInput(input) {
  if (!input) return undefined;
  const list = Array.isArray(input)
    ? input
    : String(input)
        .split(/\r?\n|,/)
        .map((r) => r.trim())
        .filter(Boolean);
  return list.length > 0 ? list : undefined;
}

/**
 * Validates and sanitizes incoming form or API payloads for creating/updating a Listing.
 */
function sanitizeListingPayload(rawPayload) {
  if (!rawPayload || typeof rawPayload !== "object") {
    throw new ExpressError(400, "Listing data is missing");
  }

  const title = rawPayload.title ? String(rawPayload.title).trim() : "";
  const description = rawPayload.description
    ? String(rawPayload.description).trim()
    : "";
  const location = rawPayload.location
    ? String(rawPayload.location).trim()
    : "";
  const country = rawPayload.country
    ? String(rawPayload.country).trim()
    : "India";
  const price = Number(rawPayload.price);

  if (!title) throw new ExpressError(400, "Listing title is required");
  if (!description)
    throw new ExpressError(400, "Listing description is required");
  if (!location) throw new ExpressError(400, "Listing location is required");
  if (!Number.isFinite(price) || price < 0) {
    throw new ExpressError(400, "Price must be a valid non-negative number");
  }

  let imageUrl = "";
  if (typeof rawPayload.image === "string") {
    imageUrl = rawPayload.image.trim();
  } else if (rawPayload.image && typeof rawPayload.image.url === "string") {
    imageUrl = rawPayload.image.url.trim();
  }

  const rawType = rawPayload.propertyType
    ? String(rawPayload.propertyType).trim().toLowerCase()
    : "homestay";
  const propertyType = PROPERTY_TYPES.includes(rawType) ? rawType : "homestay";

  const maxGuests =
    rawPayload.maxGuests !== undefined && rawPayload.maxGuests !== ""
      ? Number(rawPayload.maxGuests)
      : 2;
  if (!Number.isFinite(maxGuests) || maxGuests < 1 || maxGuests > 30) {
    throw new ExpressError(400, "Guests capacity must be between 1 and 30");
  }

  const bedrooms =
    rawPayload.bedrooms !== undefined && rawPayload.bedrooms !== ""
      ? Number(rawPayload.bedrooms)
      : 1;

  const availableFrom = rawPayload.availableFrom
    ? String(rawPayload.availableFrom).trim()
    : rawPayload.checkIn
    ? String(rawPayload.checkIn).trim()
    : "";
  const availableTo = rawPayload.availableTo
    ? String(rawPayload.availableTo).trim()
    : rawPayload.checkOut
    ? String(rawPayload.checkOut).trim()
    : "";

  if (availableFrom && !isValidISODate(availableFrom)) {
    throw new ExpressError(400, "Check-in availability date must use YYYY-MM-DD format");
  }
  if (availableTo && !isValidISODate(availableTo)) {
    throw new ExpressError(400, "Check-out availability date must use YYYY-MM-DD format");
  }
  if (availableFrom && availableTo && availableTo <= availableFrom) {
    throw new ExpressError(400, "Check-out date must be strictly after check-in date");
  }

  const sanitized = {
    title,
    description,
    price,
    location,
    state: rawPayload.state ? String(rawPayload.state).trim() : "",
    country,
    propertyType,
    maxGuests,
    bedrooms: Number.isFinite(bedrooms) && bedrooms >= 1 ? bedrooms : 1,
    amenities: normalizeAmenitiesInput(rawPayload.amenities),
    hostName: rawPayload.hostName
      ? String(rawPayload.hostName).trim()
      : "Local GramaStay Host",
    availableFrom,
    availableTo,
    isAvailable:
      rawPayload.isAvailable === "false" || rawPayload.isAvailable === false
        ? false
        : true,
    image: {
      filename:
        rawPayload.image && rawPayload.image.filename
          ? String(rawPayload.image.filename).trim()
          : "listingimage",
      url: imageUrl,
    },
  };

  const rules = normalizeHouseRulesInput(rawPayload.houseRules);
  if (rules) {
    sanitized.houseRules = rules;
  }

  return sanitized;
}

/**
 * Converts safe query parameters into a validated Mongoose filter & sort object.
 * Never accepts arbitrary Mongo operators from client input.
 */
function buildListingQuery(query = {}) {
  const filter = {};

  if (query.onlyAvailable !== "false") {
    filter.isAvailable = true;
  }

  if (query.location && String(query.location).trim()) {
    const pattern = new RegExp(escapeRegex(String(query.location).trim()), "i");
    filter.$or = [{ location: pattern }, { state: pattern }, { country: pattern }];
  }

  if (query.q && String(query.q).trim()) {
    const qPattern = new RegExp(escapeRegex(String(query.q).trim()), "i");
    const qCond = [
      { title: qPattern },
      { description: qPattern },
      { location: qPattern },
      { state: qPattern },
      { country: qPattern },
    ];
    if (filter.$or) {
      filter.$and = [{ $or: filter.$or }, { $or: qCond }];
      delete filter.$or;
    } else {
      filter.$or = qCond;
    }
  }

  const minPrice =
    query.minPrice !== undefined && query.minPrice !== ""
      ? Number(query.minPrice)
      : null;
  const maxPrice =
    query.maxPrice !== undefined && query.maxPrice !== ""
      ? Number(query.maxPrice)
      : null;

  if (
    (minPrice !== null && Number.isFinite(minPrice) && minPrice >= 0) ||
    (maxPrice !== null && Number.isFinite(maxPrice) && maxPrice >= 0)
  ) {
    filter.price = {};
    if (minPrice !== null && Number.isFinite(minPrice) && minPrice >= 0) {
      filter.price.$gte = minPrice;
    }
    if (maxPrice !== null && Number.isFinite(maxPrice) && maxPrice >= 0) {
      filter.price.$lte = maxPrice;
    }
  }

  if (query.guests !== undefined && query.guests !== "") {
    const guests = Number(query.guests);
    if (Number.isFinite(guests) && guests >= 1) {
      filter.maxGuests = { $gte: guests };
    }
  }

  if (query.propertyType && String(query.propertyType).trim()) {
    const pt = String(query.propertyType).trim().toLowerCase();
    if (PROPERTY_TYPES.includes(pt)) {
      filter.propertyType = pt;
    }
  }

  const amenities = normalizeAmenitiesInput(query.amenities);
  if (amenities.length > 0) {
    filter.amenities = { $all: amenities };
  }

  if (query.featured === "true") {
    filter.featured = true;
  }

  let sortOption = { featured: -1, createdAt: -1 };
  switch (query.sort) {
    case "price_asc":
      sortOption = { price: 1, rating: -1 };
      break;
    case "price_desc":
      sortOption = { price: -1, rating: -1 };
      break;
    case "rating_desc":
      sortOption = { rating: -1, price: 1 };
      break;
    case "newest":
      sortOption = { createdAt: -1 };
      break;
    default:
      break;
  }

  let limit = null;
  if (query.limit !== undefined && query.limit !== "") {
    const parsedLimit = Number(query.limit);
    if (Number.isInteger(parsedLimit) && parsedLimit > 0 && parsedLimit <= 100) {
      limit = parsedLimit;
    }
  }

  return { filter, sortOption, limit, normalizedAmenities: amenities };
}

module.exports = {
  sanitizeListingPayload,
  buildListingQuery,
  normalizeAmenity,
  normalizeAmenitiesInput,
  normalizeHouseRulesInput,
};
