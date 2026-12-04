const mongoose = require("mongoose");
const Listing = require("../models/listing");
const User = require("../models/user");
const Enquiry = require("../models/enquiry");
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
  const [featuredListings, destinations, statsAgg] = await Promise.all([
    Listing.find({ isAvailable: true, featured: true })
      .sort({ rating: -1, price: 1 })
      .limit(6)
      .exec(),
    getDestinationSummaries(6),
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
    destinations,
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

  const [{ results, normalizedAmenities }, destinations] = await Promise.all([
    queryListings(mergedQuery),
    getDestinationSummaries(15),
  ]);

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
    activeQuery: {
      ...mergedQuery,
      intent: intentText,
      amenities: normalizedAmenities,
    },
    parsedFromIntent: intentText ? intentParams : null,
    propertyTypes: PROPERTY_TYPES,
    knownAmenities: KNOWN_AMENITIES,
    destinations,
  });
};

exports.renderNewForm = async (req, res) => {
  res.render("listings/new.ejs", {
    propertyTypes: PROPERTY_TYPES,
    knownAmenities: KNOWN_AMENITIES,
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
  const { results, limit, normalizedAmenities } = await queryListings(req.query);

  res.json({
    ok: true,
    count: results.length,
    appliedFilters: {
      location: req.query.location || null,
      q: req.query.q || null,
      minPrice: req.query.minPrice ? Number(req.query.minPrice) : null,
      maxPrice: req.query.maxPrice ? Number(req.query.maxPrice) : null,
      guests: req.query.guests ? Number(req.query.guests) : null,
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
