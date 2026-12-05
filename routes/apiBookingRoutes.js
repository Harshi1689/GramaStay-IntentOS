const express = require("express");
const mongoose = require("mongoose");
const router = express.Router();
const wrapasync = require("../utils/wrapasync");
const { isLoggedIn } = require("../middleware/auth");
const Booking = require("../models/booking");
const Listing = require("../models/listing");
const ExpressError = require("../utils/ExpressError");
const { validateCheckInOut, getTodayInTimezone } = require("../utils/dateUtils");
const { checkListingAvailability } = require("../services/availabilityService");

router.get(
  "/",
  isLoggedIn,
  wrapasync(async (req, res) => {
    const bookings = await Booking.find({ user: req.user._id })
      .populate("listing", "title location price image")
      .sort({ createdAt: -1 })
      .lean();
    res.json({ ok: true, count: bookings.length, bookings });
  })
);

router.post(
  "/",
  isLoggedIn,
  wrapasync(async (req, res) => {
    const { listingId, checkIn, checkOut, guests, confirmed } = req.body || {};
    if (!mongoose.Types.ObjectId.isValid(listingId)) {
      throw new ExpressError(400, "Valid listingId is required.");
    }
    if (!confirmed) {
      throw new ExpressError(400, "Explicit confirmation is required to create a booking.");
    }

    const listing = await Listing.findById(listingId).lean();
    if (!listing) {
      throw new ExpressError(404, "Listing not found.");
    }

    const dateCheck = validateCheckInOut(checkIn, checkOut, getTodayInTimezone());
    if (!dateCheck.valid) {
      throw new ExpressError(400, dateCheck.errorMessage);
    }

    const guestCount = Number(guests) || 1;
    const avail = await checkListingAvailability(listing, {
      checkIn,
      checkOut,
      guests: guestCount,
    });
    if (!avail.available) {
      throw new ExpressError(409, avail.reason);
    }

    const refCode = `GSB-${Date.now().toString(36).toUpperCase().slice(-6)}-${Math.random()
      .toString(36)
      .slice(2, 5)
      .toUpperCase()}`;

    const booking = await Booking.create({
      listing: listing._id,
      user: req.user._id,
      guestName: req.user.name,
      guestEmail: req.user.email,
      guests: guestCount,
      checkIn,
      checkOut,
      nights: avail.nights,
      pricePerNight: Number(listing.price),
      totalPrice: avail.totalPrice,
      referenceCode: refCode,
      status: "confirmed",
    });

    res.status(201).json({ ok: true, booking });
  })
);

module.exports = router;
