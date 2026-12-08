const mongoose = require("mongoose");
const Listing = require("../models/listing");
const User = require("../models/user");
const Enquiry = require("../models/enquiry");
const IntentLog = require("../models/intentLog");
const { getTodayInTimezone, validateCheckInOut } = require("../utils/dateUtils");
const { annotateAndFilterAvailability } = require("../services/availabilityService");
const { PROPERTY_TYPES, KNOWN_AMENITIES } = require("../models/listing");
const ExpressError = require("../utils/ExpressError");
const {
  sanitizeListingPayload,
  buildListingQuery,
} = require("../utils/listingValidator");
const { parseQuickSearchIntent } = require("../utils/quickSearchParser");
const { setFlash } = require("../middleware/auth");

function assertValidObjectId(id) {
  if (!mongoose.Types.ObjectId.isValid(id)) {
    throw new ExpressError(400, "Invalid listing ID");
  }
}

async function queryListings(rawQuery) {
  const { filter, sortOption, limit, normalizedAmenities } =
    buildListingQuery(rawQuery);

  let dbQuery = Listing.find(filter).sort(sortOption);
  if (limit) {
    dbQuery = dbQuery.limit(limit);
  }

  const results = await dbQuery.exec();
  return { results, filter, sortOption, limit, normalizedAmenities };
}

const ALLOWED_ACCOMMODATION_CATEGORIES = [
  { key: "homestay", label: "Homestays", icon: "fa-house-chimney" },
  { key: "villa", label: "Villas", icon: "fa-building" },
  { key: "resort", label: "Resorts", icon: "fa-hotel" },
  { key: "apartment", label: "Apartments", icon: "fa-city" },
  { key: "guest-house", label: "Guest Houses", icon: "fa-house-user" },
  { key: "heritage", label: "Heritage", icon: "fa-landmark" },
  { key: "eco-lodge", label: "Eco-Lodges", icon: "fa-leaf" },
];

async function getSupportedCategoryTabs() {
  const countsAgg = await Listing.aggregate([
    { $match: { isAvailable: true } },
    { $group: { _id: "$propertyType", count: { $sum: 1 } } },
  ]);
  const countMap = new Map(countsAgg.map((row) => [row._id, row.count]));
  const totalCount = countsAgg.reduce((sum, r) => sum + r.count, 0);

  const tabs = [{ key: "", label: "All Stays", icon: "fa-border-all", count: totalCount }];
  for (const cat of ALLOWED_ACCOMMODATION_CATEGORIES) {
    const count = countMap.get(cat.key) || 0;
    if (count > 0) {
      tabs.push({ ...cat, count });
    }
  }
  return tabs;
}

async function getDestinationSummaries(limit = 8) {
  const destinations = await Listing.aggregate([
    { $match: { isAvailable: true } },
    {
      $group: {
        _id: "$location",
        state: { $first: "$state" },
        country: { $first: "$country" },
        count: { $sum: 1 },
        minPrice: { $min: "$price" },
        maxPrice: { $max: "$price" },
        sampleImage: { $first: "$image.url" },
      },
    },
    { $sort: { count: -1, minPrice: 1, _id: 1 } },
    { $limit: limit },
  ]);

  return destinations.map((d) => ({
    location: d._id,
    state: d.state,
    country: d.country,
    count: d.count,
    minPrice: d.minPrice,
    maxPrice: d.maxPrice,
    sampleImage: d.sampleImage,
  }));
}

// ---------- SSR Controllers ----------

exports.renderHome = async (req, res) => {
  const [featuredListings, allDestinations, categoryTabs, statsAgg] = await Promise.all([
    Listing.find({ isAvailable: true })
      .sort({ featured: -1, rating: -1, price: 1 })
      .limit(8)
      .exec(),
    getDestinationSummaries(15),
    getSupportedCategoryTabs(),
    Listing.aggregate([
      { $match: { isAvailable: true } },
      {
        $group: {
          _id: null,
          totalListings: { $sum: 1 },
          minPrice: { $min: "$price" },
          locations: { $addToSet: "$location" },
        },
      },
    ]),
  ]);

  const rawStats = statsAgg[0] || {
    totalListings: 0,
    minPrice: 0,
    locations: [],
  };

  res.render("listings/home.ejs", {
    featuredListings,
    destinations: allDestinations.slice(0, 6),
    allDestinations,
    categoryTabs,
    todayISO: getTodayInTimezone(new Date(), "Asia/Kolkata"),
    stats: {
      totalListings: rawStats.totalListings,
      totalDestinations: rawStats.locations.length,
      minPrice: rawStats.minPrice,
    },
  });
};

exports.renderIndex = async (req, res) => {
  const intentText = req.query.intent ? String(req.query.intent).trim() : "";
  const intentParams = intentText ? parseQuickSearchIntent(intentText) : {};

  const mergedQuery = {
    ...intentParams,
    ...Object.fromEntries(
      Object.entries(req.query).filter(
        ([k, v]) => k !== "intent" && v !== undefined && v !== ""
      )
    ),
  };

  const [{ results: rawResults, normalizedAmenities }, destinations, categoryTabs] = await Promise.all([
    queryListings(mergedQuery),
    getDestinationSummaries(25),
    getSupportedCategoryTabs(),
  ]);

  let results = rawResults;
  if (mergedQuery.checkIn && mergedQuery.checkOut) {
    const dc = validateCheckInOut(
      String(mergedQuery.checkIn).trim(),
      String(mergedQuery.checkOut).trim(),
      getTodayInTimezone(new Date(), "Asia/Kolkata")
    );
    if (dc.valid) {
      const avail = await annotateAndFilterAvailability(
        rawResults.map((r) => (typeof r.toObject === "function" ? r.toObject() : r)),
        {
          checkIn: dc.checkIn,
          checkOut: dc.checkOut,
          guests: Number(mergedQuery.guests) || 1,
        }
      );
      results = avail.availableListings;
    }
  }

  let emptyState = null;
  if (results.length === 0) {
    const requestedLoc = mergedQuery.location ? String(mergedQuery.location).trim() : "";
    const locLower = requestedLoc.toLowerCase();
    const matchedDest = requestedLoc
      ? destinations.find((d) => d.location.toLowerCase().includes(locLower))
      : null;

    const buildDestHref = (destName) => {
      const qs = new URLSearchParams();
      qs.set("location", destName);
      if (mergedQuery.maxPrice) qs.set("maxPrice", String(mergedQuery.maxPrice));
      if (mergedQuery.guests) qs.set("guests", String(mergedQuery.guests));
      if (mergedQuery.propertyType) qs.set("propertyType", String(mergedQuery.propertyType));
      normalizedAmenities.forEach((am) => qs.append("amenities", am));
      if (mergedQuery.sort) qs.set("sort", String(mergedQuery.sort));
      return `/listings?${qs.toString()}`;
    };

    const hasFilters = Boolean(
      mergedQuery.maxPrice ||
        mergedQuery.guests ||
        mergedQuery.propertyType ||
        normalizedAmenities.length > 0 ||
        mergedQuery.q
    );

    const destOptions = destinations
      .filter((d) => !requestedLoc || d.location.toLowerCase() !== locLower)
      .map((d) => ({ ...d, href: buildDestHref(d.location) }));

    if (requestedLoc && !matchedDest) {
      emptyState = {
        type: "unsupported_destination",
        heading: "We couldn't find that destination",
        description: `We don't currently have stays in "${requestedLoc}". But don't worry — there are other beautiful places you can explore!`,
        requestedLocation: requestedLoc,
        destinations: destOptions,
      };
    } else if (requestedLoc && matchedDest && !hasFilters) {
      emptyState = {
        type: "no_stays_available",
        heading: `No stays available in ${requestedLoc}`,
        description: "We couldn't find any stays matching your search right now.",
        requestedLocation: requestedLoc,
        destinations: destOptions,
      };
    } else {
      emptyState = {
        type: "restrictive_filters",
        heading: "No stays match your preferences",
        description: requestedLoc
          ? `We couldn't find stays in ${requestedLoc} matching all of your selected budget, guest, or amenity filters.`
          : "No stays matched all of your selected filters.",
        requestedLocation: requestedLoc || null,
        destinations: destOptions,
      };
    }
  }

  if (req.user && intentText) {
    await User.findByIdAndUpdate(req.user._id, {
      $push: {
        recentSearches: {
          $each: [
            {
              query: intentText,
              intentType: "SEARCH_LISTINGS",
              resultCount: results.length,
              createdAt: new Date(),
            },
          ],
          $position: 0,
          $slice: 15,
        },
      },
    });
  }

  res.render("listings/index.ejs", {
    alllistings: results,
    emptyState,
    activeQuery: {
      ...mergedQuery,
      intent: intentText,
      amenities: normalizedAmenities,
    },
    parsedFromIntent: intentText ? intentParams : null,
    propertyTypes: PROPERTY_TYPES,
    knownAmenities: KNOWN_AMENITIES,
    destinations,
    categoryTabs,
  });
};

exports.renderNewForm = async (req, res) => {
  let draft = null;

  if (req.query.fromIntent && mongoose.Types.ObjectId.isValid(req.query.fromIntent)) {
    const log = await IntentLog.findById(req.query.fromIntent).lean();
    if (log) {
      const sameUser = req.user && log.user && String(log.user) === String(req.user._id);
      const sameSession = req.sessionID && log.sessionId && log.sessionId === req.sessionID;
      if (sameUser || sameSession) {
        const p =
          (Array.isArray(log.actions) &&
            log.actions.find((a) => a.action === "CREATE_LISTING")?.parameters) ||
          log.extractedParams ||
          {};
        draft = {
          title: p.title || p.listingTitle || "",
          description: p.description || "",
          imageUrl: p.imageUrl || "",
          price:
            p.price !== undefined && p.price !== null
              ? Number(p.price)
              : p.maxPrice !== undefined
              ? Number(p.maxPrice)
              : null,
          propertyType: p.propertyType || "homestay",
          maxGuests:
            p.maxGuests !== undefined && p.maxGuests !== null
              ? Number(p.maxGuests)
              : p.guests
              ? Number(p.guests)
              : 2,
          location: p.location || "",
          state: p.state || "",
          country: p.country || "India",
          amenities: Array.isArray(p.amenities) ? p.amenities : [],
          hostName: p.hostName || "",
          houseRules: Array.isArray(p.houseRules) ? p.houseRules : [],
          checkIn: p.checkIn || "",
          checkOut: p.checkOut || "",
        };
      }
    }
  } else if (req.session?.listingDraft) {
    draft = req.session.listingDraft;
  }

  res.render("listings/new.ejs", {
    propertyTypes: PROPERTY_TYPES,
    knownAmenities: KNOWN_AMENITIES,
    draft,
  });
};

exports.renderShow = async (req, res) => {
  const { id } = req.params;
  assertValidObjectId(id);

  const listing = await Listing.findById(id).populate("owner", "name email role");
  if (!listing) {
    throw new ExpressError(404, "Listing not found");
  }

  const relatedListings = await Listing.find({
    _id: { $ne: listing._id },
    isAvailable: true,
    $or: [{ location: listing.location }, { propertyType: listing.propertyType }],
  })
    .sort({ featured: -1, rating: -1 })
    .limit(3)
    .exec();

  res.render("listings/show.ejs", {
    listings: listing,
    relatedListings,
    enquiryStatus: req.query.enquiry || null,
    enquiryRef: req.query.ref || null,
    enquiryError: req.query.enquiryError || null,
  });
};

exports.submitEnquiry = async (req, res) => {
  const { id } = req.params;
  assertValidObjectId(id);

  const listing = await Listing.findById(id);
  if (!listing) {
    throw new ExpressError(404, "Listing not found");
  }

  const { guestName, guestEmail, guests, checkIn, checkOut } = req.body;
  const guestCount = Number(guests) || 1;

  if (!guestName || !String(guestName).trim()) {
    return res.redirect(
      `/listings/${id}?enquiryError=${encodeURIComponent("Please enter your full name.")}`
    );
  }
  if (!guestEmail || !String(guestEmail).includes("@")) {
    return res.redirect(
      `/listings/${id}?enquiryError=${encodeURIComponent("Please enter a valid email address.")}`
    );
  }
  if (!listing.isAvailable) {
    return res.redirect(
      `/listings/${id}?enquiryError=${encodeURIComponent("This stay is currently marked unavailable.")}`
    );
  }
  if (guestCount > (listing.maxGuests || 2)) {
    return res.redirect(
      `/listings/${id}?enquiryError=${encodeURIComponent(`This property accommodates at most ${listing.maxGuests || 2} guests.`)}`
    );
  }
  if (checkIn && checkOut && new Date(checkOut) <= new Date(checkIn)) {
    return res.redirect(
      `/listings/${id}?enquiryError=${encodeURIComponent("Check-out date must be after check-in date.")}`
    );
  }

  const ref = `GS-${Date.now().toString(36).toUpperCase().slice(-6)}`;
  await Enquiry.create({
    listing: listing._id,
    user: req.user ? req.user._id : null,
    guestName: String(guestName).trim(),
    guestEmail: String(guestEmail).trim().toLowerCase(),
    guests: guestCount,
    checkIn: checkIn ? String(checkIn) : "",
    checkOut: checkOut ? String(checkOut) : "",
    referenceCode: ref,
  });

  res.redirect(`/listings/${id}?enquiry=sent&ref=${encodeURIComponent(ref)}`);
};

exports.createListing = async (req, res) => {
  const payload = sanitizeListingPayload(req.body.listing);
  payload.owner = req.user._id;
  if (!req.body.listing?.hostName && req.user?.name) {
    payload.hostName = req.user.name;
  }

  const newListing = new Listing(payload);
  await newListing.save();
  if (req.session?.listingDraft) {
    delete req.session.listingDraft;
  }
  setFlash(req, "success", `Published "${newListing.title}".`);
  res.redirect(`/listings/${newListing._id}`);
};

exports.renderEditForm = async (req, res) => {
  const listing = req.targetListing || (await Listing.findById(req.params.id));
  if (!listing) {
    throw new ExpressError(404, "Listing not found");
  }

  res.render("listings/edit.ejs", {
    listings: listing,
    propertyTypes: PROPERTY_TYPES,
    knownAmenities: KNOWN_AMENITIES,
  });
};

exports.updateListing = async (req, res) => {
  const { id } = req.params;
  const payload = sanitizeListingPayload(req.body.listing);
  await Listing.findByIdAndUpdate(id, payload, {
    runValidators: true,
    returnDocument: "after",
  });
  setFlash(req, "success", "Listing updated.");
  res.redirect(`/listings/${id}`);
};

exports.deleteListing = async (req, res) => {
  const { id } = req.params;
  const deleted = await Listing.findByIdAndDelete(id);
  if (!deleted) {
    throw new ExpressError(404, "Listing not found");
  }
  setFlash(req, "info", `Deleted "${deleted.title}".`);
  res.redirect("/my-listings");
};

// ---------- JSON API Controllers ----------

exports.apiHealth = async (req, res) => {
  const dbReadyState = mongoose.connection.readyState;
  const totalListings =
    dbReadyState === 1 ? await Listing.countDocuments({}) : null;

  res.json({
    ok: dbReadyState === 1,
    service: "GramaStay IntentOS",
    database: dbReadyState === 1 ? "connected" : "disconnected",
    listingsCount: totalListings,
    timestamp: new Date().toISOString(),
  });
};

exports.apiListListings = async (req, res) => {
  const { results: rawResults, limit, normalizedAmenities } = await queryListings(req.query);
  let results = rawResults;

  if (req.query.checkIn && req.query.checkOut) {
    const dc = validateCheckInOut(
      String(req.query.checkIn).trim(),
      String(req.query.checkOut).trim(),
      getTodayInTimezone(new Date(), "Asia/Kolkata")
    );
    if (dc.valid) {
      const avail = await annotateAndFilterAvailability(
        rawResults.map((r) => (typeof r.toObject === "function" ? r.toObject() : r)),
        {
          checkIn: dc.checkIn,
          checkOut: dc.checkOut,
          guests: Number(req.query.guests) || 1,
        }
      );
      results = avail.availableListings;
    }
  }

  res.json({
    ok: true,
    count: results.length,
    appliedFilters: {
      location: req.query.location || null,
      q: req.query.q || null,
      minPrice: req.query.minPrice ? Number(req.query.minPrice) : null,
      maxPrice: req.query.maxPrice ? Number(req.query.maxPrice) : null,
      guests: req.query.guests ? Number(req.query.guests) : null,
      checkIn: req.query.checkIn || null,
      checkOut: req.query.checkOut || null,
      propertyType: req.query.propertyType || null,
      amenities: normalizedAmenities,
      sort: req.query.sort || "default",
      limit,
    },
    listings: results,
  });
};

exports.apiShowListing = async (req, res) => {
  const { id } = req.params;
  assertValidObjectId(id);

  const listing = await Listing.findById(id).populate("owner", "name email role");
  if (!listing) {
    throw new ExpressError(404, "Listing not found");
  }

  res.json({
    ok: true,
    listing,
  });
};

exports.apiListDestinations = async (req, res) => {
  const destinations = await getDestinationSummaries(50);

  res.json({
    ok: true,
    count: destinations.length,
    destinations,
  });
};

exports.apiCreateListing = async (req, res) => {
  const raw = req.body.listing || req.body;
  const payload = sanitizeListingPayload(raw);
  payload.owner = req.user._id;
  if (!raw?.hostName && req.user?.name) {
    payload.hostName = req.user.name;
  }

  const created = await Listing.create(payload);
  res.status(201).json({
    ok: true,
    listing: created,
  });
};

exports.apiUpdateListing = async (req, res) => {
  const { id } = req.params;
  const raw = req.body.listing || req.body;
  const payload = sanitizeListingPayload(raw);
  const updated = await Listing.findByIdAndUpdate(id, payload, {
    runValidators: true,
    returnDocument: "after",
  });

  res.json({
    ok: true,
    listing: updated,
  });
};

exports.apiDeleteListing = async (req, res) => {
  const { id } = req.params;
  const deleted = await Listing.findByIdAndDelete(id);
  if (!deleted) {
    throw new ExpressError(404, "Listing not found");
  }

  res.json({
    ok: true,
    deletedId: deleted._id,
  });
};
