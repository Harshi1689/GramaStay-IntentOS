const mongoose = require("mongoose");
const User = require("../models/user");
const Listing = require("../models/listing");
const ExpressError = require("../utils/ExpressError");

function isApiRequest(req) {
  return req.originalUrl.startsWith("/api/");
}

function setFlash(req, type, message) {
  if (req.session) {
    req.session.flash = { type, message };
  }
}

function canManageListing(user, listing) {
  if (!user || !listing) return false;
  if (user.role === "admin") return true;
  if (!listing.owner) return false;
  return String(listing.owner) === String(user._id);
}

async function attachCurrentUser(req, res, next) {
  res.locals.currentUser = null;
  res.locals.savedIds = new Set();
  res.locals.canManageListing = canManageListing;

  if (req.session && req.session.flash) {
    res.locals.flash = req.session.flash;
    delete req.session.flash;
  } else {
    res.locals.flash = null;
  }

  if (!req.session || !req.session.userId) {
    return next();
  }

  try {
    const user = await User.findById(req.session.userId).lean();
    if (!user) {
      delete req.session.userId;
      return next();
    }
    req.user = user;
    res.locals.currentUser = user;
    res.locals.savedIds = new Set(
      (user.savedListings || []).map((id) => String(id))
    );
    return next();
  } catch (err) {
    return next(err);
  }
}

function isLoggedIn(req, res, next) {
  if (req.user) {
    return next();
  }
  if (isApiRequest(req)) {
    return next(
      new ExpressError(401, "Authentication required. Please log in.")
    );
  }
  if (req.session && req.method === "GET") {
    req.session.returnTo = req.originalUrl;
  }
  setFlash(req, "warning", "Please sign in to continue.");
  return res.redirect("/login");
}

function requireOwnerRole(req, res, next) {
  if (!req.user) {
    return isLoggedIn(req, res, next);
  }
  if (req.user.role === "owner" || req.user.role === "admin") {
    return next();
  }
  if (isApiRequest(req)) {
    return next(
      new ExpressError(
        403,
        "Host owner role is required to create or manage listings."
      )
    );
  }
  setFlash(
    req,
    "warning",
    "Host access required. Enable Host Mode from your profile to publish properties."
  );
  return res.redirect("/profile");
}

async function isListingOwner(req, res, next) {
  if (!req.user) {
    return isLoggedIn(req, res, next);
  }

  const { id } = req.params;
  if (!mongoose.Types.ObjectId.isValid(id)) {
    return next(new ExpressError(400, "Invalid listing ID"));
  }

  const listing = await Listing.findById(id);
  if (!listing) {
    return next(new ExpressError(404, "Listing not found"));
  }

  if (!canManageListing(req.user, listing)) {
    if (isApiRequest(req)) {
      return next(
        new ExpressError(
          403,
          "You do not have permission to modify or delete this listing."
        )
      );
    }
    setFlash(
      req,
      "danger",
      "Permission denied: only the property owner can modify or delete this listing."
    );
    return res.redirect(`/listings/${id}`);
  }

  req.targetListing = listing;
  return next();
}

module.exports = {
  attachCurrentUser,
  isLoggedIn,
  requireOwnerRole,
  isListingOwner,
  canManageListing,
  setFlash,
};
