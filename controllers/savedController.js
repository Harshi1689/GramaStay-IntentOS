const mongoose = require("mongoose");
const User = require("../models/user");
const Listing = require("../models/listing");
const ExpressError = require("../utils/ExpressError");
const { setFlash } = require("../middleware/auth");

function assertValidId(id) {
  if (!mongoose.Types.ObjectId.isValid(id)) {
    throw new ExpressError(400, "Invalid listing ID");
  }
}

exports.renderSavedPage = async (req, res) => {
  const user = await User.findById(req.user._id)
    .populate({
      path: "savedListings",
      options: { sort: { price: 1 } },
    })
    .lean();

  const savedListings = (user?.savedListings || []).filter(Boolean);
  res.render("users/saved.ejs", { savedListings });
};

exports.toggleSavedSSR = async (req, res) => {
  const { id } = req.params;
  assertValidId(id);

  const listing = await Listing.findById(id);
  if (!listing) {
    throw new ExpressError(404, "Listing not found");
  }

  const user = await User.findById(req.user._id);
  const alreadySaved = user.savedListings.some((sid) => String(sid) === String(id));

  if (alreadySaved) {
    await User.findByIdAndUpdate(req.user._id, { $pull: { savedListings: id } });
    setFlash(req, "info", `Removed "${listing.title}" from saved stays.`);
  } else {
    await User.findByIdAndUpdate(req.user._id, { $addToSet: { savedListings: id } });
    setFlash(req, "success", `Saved "${listing.title}" to your list.`);
  }

  const backTo = req.get("Referrer") || `/listings/${id}`;
  res.redirect(backTo);
};

exports.apiGetSaved = async (req, res) => {
  const user = await User.findById(req.user._id)
    .populate("savedListings")
    .lean();

  const listings = (user?.savedListings || []).filter(Boolean);
  res.json({
    ok: true,
    count: listings.length,
    listings,
  });
};

exports.apiSaveListing = async (req, res) => {
  const listingId = req.body.listingId || req.body.id;
  assertValidId(listingId);

  const listing = await Listing.findById(listingId);
  if (!listing) {
    throw new ExpressError(404, "Listing not found");
  }

  const updatedUser = await User.findByIdAndUpdate(
    req.user._id,
    { $addToSet: { savedListings: listing._id } },
    { returnDocument: "after" }
  ).lean();

  res.status(201).json({
    ok: true,
    saved: true,
    listingId: String(listing._id),
    count: updatedUser.savedListings.length,
  });
};

exports.apiRemoveSaved = async (req, res) => {
  const { id } = req.params;
  assertValidId(id);

  const updatedUser = await User.findByIdAndUpdate(
    req.user._id,
    { $pull: { savedListings: id } },
    { returnDocument: "after" }
  ).lean();

  res.json({
    ok: true,
    saved: false,
    listingId: String(id),
    count: updatedUser.savedListings.length,
  });
};
