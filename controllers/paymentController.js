const mongoose = require("mongoose");
const Booking = require("../models/booking");
const Listing = require("../models/listing");
const PaymentTransaction = require("../models/payment");
const ExpressError = require("../utils/ExpressError");
const {
  validateCheckInOut,
  getTodayInTimezone,
  addDaysISO,
} = require("../utils/dateUtils");
const { checkListingAvailability } = require("../services/availabilityService");
const {
  getRazorpayConfig,
  assertNoSensitiveCardFields,
  calculateBookingCharges,
  signLocalSandboxTestPayment,
  createRazorpayOrder,
  verifyRazorpayPayment,
  recordPaymentOutcome,
} = require("../services/paymentService");

// ---------- SSR Pages ----------

exports.renderBookingsPage = async (req, res) => {
  const bookings = await Booking.find({ user: req.user._id })
    .populate("listing", "title location state price image propertyType")
    .populate("latestPaymentId")
    .sort({ createdAt: -1 })
    .lean();

  res.render("bookings/index.ejs", {
    bookings,
    paymentMode: getRazorpayConfig().mode,
  });
};

exports.renderCheckoutPage = async (req, res) => {
  const { bookingId, listingId, checkIn, checkOut, guests } = req.query;
  const rzpCfg = getRazorpayConfig();

  let booking = null;
  let listing = null;
  let selectionRequired = false;
  let checkoutError = null;

  if (bookingId) {
    if (!mongoose.Types.ObjectId.isValid(bookingId)) {
      throw new ExpressError(400, "Invalid booking ID.");
    }
    booking = await Booking.findById(bookingId).lean();
    if (!booking) {
      throw new ExpressError(404, "Booking not found.");
    }
    if (String(booking.user) !== String(req.user._id)) {
      throw new ExpressError(403, "You can only access checkout for your own bookings.");
    }
    listing = await Listing.findById(booking.listing).lean();
  } else if (listingId) {
    if (!mongoose.Types.ObjectId.isValid(listingId)) {
      throw new ExpressError(400, "Invalid property listing ID.");
    }
    listing = await Listing.findById(listingId).lean();
    if (!listing) {
      throw new ExpressError(404, "Selected listing not found.");
    }

    const today = getTodayInTimezone(new Date(), "Asia/Kolkata");
    const targetCheckIn = checkIn && String(checkIn).trim() ? String(checkIn).trim() : today;
    const targetCheckOut =
      checkOut && String(checkOut).trim()
        ? String(checkOut).trim()
        : addDaysISO(targetCheckIn, 1);
    const guestCount = Math.max(1, Number(guests) || 1);

    const dateCheck = validateCheckInOut(targetCheckIn, targetCheckOut, today);
    if (!dateCheck.valid) {
      checkoutError = dateCheck.errorMessage;
    } else {
      const avail = await checkListingAvailability(listing, {
        checkIn: targetCheckIn,
        checkOut: targetCheckOut,
        guests: guestCount,
      });

      if (!avail.available) {
        checkoutError = avail.reason;
      } else {
        // Reuse an existing unpaid pending booking by same user/listing/dates instead of duplicating
        const existingPending = await Booking.findOne({
          user: req.user._id,
          listing: listing._id,
          checkIn: targetCheckIn,
          checkOut: targetCheckOut,
          status: { $in: ["pending_payment", "payment_failed"] },
        }).lean();

        const charges = calculateBookingCharges(listing.price, avail.nights);
        if (existingPending) {
          booking = existingPending;
        } else {
          const refCode = `GSB-${Date.now().toString(36).toUpperCase().slice(-6)}-${Math.random()
            .toString(36)
            .slice(2, 5)
            .toUpperCase()}`;
          const created = await Booking.create({
            listing: listing._id,
            user: req.user._id,
            guestName: req.user.name,
            guestEmail: req.user.email,
            guests: guestCount,
            checkIn: targetCheckIn,
            checkOut: targetCheckOut,
            nights: avail.nights,
            pricePerNight: Number(listing.price),
            subtotal: charges.subtotal,
            taxesAndFees: charges.taxesAndFees,
            totalPrice: charges.totalPayable,
            referenceCode: refCode,
            status: "pending_payment",
            paymentStatus: "unpaid",
          });
          booking = created.toObject();
        }
      }
    }
  } else {
    // Load the user's most recent unpaid/pending booking if one exists
    booking = await Booking.findOne({
      user: req.user._id,
      status: { $in: ["pending_payment", "payment_failed"] },
    })
      .sort({ updatedAt: -1 })
      .lean();

    if (booking) {
      listing = await Listing.findById(booking.listing).lean();
    } else {
      selectionRequired = true;
    }
  }

  let charges = null;
  let transactions = [];
  if (booking) {
    charges = calculateBookingCharges(booking.pricePerNight, booking.nights);
    transactions = await PaymentTransaction.find({
      booking: booking._id,
      user: req.user._id,
    })
      .sort({ createdAt: -1 })
      .lean();
  }

  const rawNext = req.query.next ? String(req.query.next).trim() : "";
  const nextUrl = /^\/[a-z0-9\-_/?=&%]*$/i.test(rawNext) ? rawNext : "";

  let paymentUiState = "pending";
  if (booking) {
    if (booking.status === "confirmed" && booking.paymentStatus === "paid") {
      paymentUiState = "successful";
    } else if (booking.paymentStatus === "failed" || booking.status === "payment_failed") {
      paymentUiState = "failed";
    } else if (booking.paymentStatus === "cancelled" || booking.status === "cancelled") {
      paymentUiState = "cancelled";
    } else {
      paymentUiState = "pending";
    }
  }

  res.render("payments/checkout.ejs", {
    booking,
    listing,
    charges,
    transactions,
    selectionRequired,
    checkoutError,
    nextUrl,
    paymentUiState,
    razorpayPublicConfig: {
      provider: rzpCfg.provider,
      mode: rzpCfg.mode,
      hasMerchantKeys: rzpCfg.hasMerchantKeys,
      keyId: rzpCfg.keyId,
      currency: rzpCfg.currency,
      nextUrl,
    },
  });
};

// ---------- JSON API Endpoints ----------

exports.apiCreateOrder = async (req, res) => {
  assertNoSensitiveCardFields(req.body);
  const { bookingId, paymentMethod, methodLabel } = req.body || {};
  if (!mongoose.Types.ObjectId.isValid(bookingId)) {
    throw new ExpressError(400, "Valid bookingId is required.");
  }

  const order = await createRazorpayOrder({
    userId: req.user._id,
    bookingId,
    paymentMethod: paymentMethod || "unspecified",
    methodLabel: methodLabel || "",
  });

  res.status(201).json({ ok: true, order });
};

exports.apiVerifyPayment = async (req, res) => {
  assertNoSensitiveCardFields(req.body);
  const {
    bookingId,
    razorpayOrderId,
    razorpayPaymentId,
    razorpaySignature,
    paymentMethod,
    methodLabel,
  } = req.body || {};

  if (bookingId && !mongoose.Types.ObjectId.isValid(bookingId)) {
    throw new ExpressError(400, "Invalid bookingId.");
  }

  const result = await verifyRazorpayPayment({
    userId: req.user._id,
    bookingId,
    razorpayOrderId,
    razorpayPaymentId,
    razorpaySignature,
    paymentMethod: paymentMethod || "unspecified",
    methodLabel: methodLabel || "",
  });

  res.json({ ok: true, ...result });
};

exports.apiRecordOutcome = async (req, res) => {
  assertNoSensitiveCardFields(req.body);
  const { bookingId, razorpayOrderId, status, reason } = req.body || {};
  const result = await recordPaymentOutcome({
    userId: req.user._id,
    bookingId,
    razorpayOrderId,
    status: status === "cancelled" ? "cancelled" : "failed",
    reason,
  });

  res.json({ ok: true, ...result });
};

exports.apiTestSignSandbox = async (req, res) => {
  const { razorpayOrderId, razorpayPaymentId } = req.body || {};
  if (!razorpayOrderId || !razorpayPaymentId) {
    throw new ExpressError(400, "razorpayOrderId and razorpayPaymentId are required.");
  }
  const tx = await PaymentTransaction.findOne({ razorpayOrderId }).lean();
  if (!tx) {
    throw new ExpressError(404, "Payment order not found.");
  }
  if (String(tx.user) !== String(req.user._id)) {
    throw new ExpressError(403, "Forbidden.");
  }
  const razorpaySignature = signLocalSandboxTestPayment(
    razorpayOrderId,
    razorpayPaymentId
  );
  res.json({ ok: true, razorpaySignature });
};

exports.apiGetBookingPayments = async (req, res) => {
  const { bookingId } = req.params;
  if (!mongoose.Types.ObjectId.isValid(bookingId)) {
    throw new ExpressError(400, "Invalid bookingId.");
  }
  const booking = await Booking.findById(bookingId).lean();
  if (!booking) {
    throw new ExpressError(404, "Booking not found.");
  }
  if (String(booking.user) !== String(req.user._id)) {
    throw new ExpressError(403, "You can only view transactions for your own bookings.");
  }
  const transactions = await PaymentTransaction.find({
    booking: bookingId,
    user: req.user._id,
  })
    .sort({ createdAt: -1 })
    .lean();
  res.json({ ok: true, booking, transactions });
};
