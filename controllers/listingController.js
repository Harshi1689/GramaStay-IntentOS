const mongoose = require("mongoose");
const Listing = require("../models/listing");
const { PROPERTY_TYPES, KNOWN_AMENITIES } = require("../models/listing");
const ExpressError = require("../utils/ExpressError");
const {
  sanitizeListingPayload,
  buildListingQuery,
} = require("../utils/listingValidator");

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

// ---------- SSR Controllers ----------

exports.renderIndex = async (req, res) => {
  const { results } = await queryListings(req.query);
  res.render("listings/index.ejs", {
    alllistings: results,
    activeQuery: req.query,
    propertyTypes: PROPERTY_TYPES,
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

  const listing = await Listing.findById(id);
  if (!listing) {
    throw new ExpressError(404, "Listing not found");
  }

  res.render("listings/show.ejs", { listings: listing });
};

exports.createListing = async (req, res) => {
  const payload = sanitizeListingPayload(req.body.listing);
  const newListing = new Listing(payload);
  await newListing.save();
  res.redirect(`/listings/${newListing._id}`);
};

exports.renderEditForm = async (req, res) => {
  const { id } = req.params;
  assertValidObjectId(id);

  const listing = await Listing.findById(id);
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
  assertValidObjectId(id);

  const existing = await Listing.findById(id);
  if (!existing) {
    throw new ExpressError(404, "Listing not found");
  }

  const payload = sanitizeListingPayload(req.body.listing);
  await Listing.findByIdAndUpdate(id, payload, {
    runValidators: true,
    returnDocument: "after",
  });
  res.redirect(`/listings/${id}`);
};

exports.deleteListing = async (req, res) => {
  const { id } = req.params;
  assertValidObjectId(id);

  const deleted = await Listing.findByIdAndDelete(id);
  if (!deleted) {
    throw new ExpressError(404, "Listing not found");
  }

  res.redirect("/listings");
};

// ---------- JSON API Controllers ----------

exports.apiHealth = async (req, res) => {
  const dbReadyState = mongoose.connection.readyState; // 1 = connected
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

  const listing = await Listing.findById(id);
  if (!listing) {
    throw new ExpressError(404, "Listing not found");
  }

  res.json({
    ok: true,
    listing,
  });
};

exports.apiListDestinations = async (req, res) => {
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
    { $sort: { count: -1, _id: 1 } },
  ]);

  res.json({
    ok: true,
    count: destinations.length,
    destinations: destinations.map((d) => ({
      location: d._id,
      state: d.state,
      country: d.country,
      count: d.count,
      minPrice: d.minPrice,
      maxPrice: d.maxPrice,
      sampleImage: d.sampleImage,
    })),
  });
};

exports.apiCreateListing = async (req, res) => {
  const raw = req.body.listing || req.body;
  const payload = sanitizeListingPayload(raw);
  const created = await Listing.create(payload);
  res.status(201).json({
    ok: true,
    listing: created,
  });
};

exports.apiUpdateListing = async (req, res) => {
  const { id } = req.params;
  assertValidObjectId(id);

  const existing = await Listing.findById(id);
  if (!existing) {
    throw new ExpressError(404, "Listing not found");
  }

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
  assertValidObjectId(id);

  const deleted = await Listing.findByIdAndDelete(id);
  if (!deleted) {
    throw new ExpressError(404, "Listing not found");
  }

  res.json({
    ok: true,
    deletedId: deleted._id,
  });
};
