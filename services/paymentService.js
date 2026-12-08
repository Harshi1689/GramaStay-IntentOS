const crypto = require("crypto");
const Booking = require("../models/booking");
const Listing = require("../models/listing");
const PaymentTransaction = require("../models/payment");
const ExpressError = require("../utils/ExpressError");
const { checkListingAvailability } = require("./availabilityService");
const {
  RAZORPAY_KEY_ID,
  RAZORPAY_KEY_SECRET,
  PAYMENT_CURRENCY,
} = require("../config/env");

const LOCAL_SANDBOX_KEY_ID = "rzp_test_gramastay_sandbox";
const LOCAL_SANDBOX_SECRET = "gramastay_rzp_test_sandbox_secret_2026";

const FORBIDDEN_CREDENTIAL_FIELDS = [
  "cardnumber",
  "card_number",
  "cvv",
  "cvc",
  "upipin",
  "upi_pin",
  "pin",
  "cardexpiry",
  "expiry",
];

function getRazorpayConfig() {
  const hasMerchantKeys = Boolean(
    RAZORPAY_KEY_ID &&
      RAZORPAY_KEY_SECRET &&
      RAZORPAY_KEY_ID.startsWith("rzp_test_")
  );
  return {
    provider: "razorpay",
    mode: "test",
    hasMerchantKeys,
    keyId: hasMerchantKeys ? RAZORPAY_KEY_ID : LOCAL_SANDBOX_KEY_ID,
    keySecret: hasMerchantKeys ? RAZORPAY_KEY_SECRET : LOCAL_SANDBOX_SECRET,
    currency: PAYMENT_CURRENCY || "INR",
  };
}

function assertNoSensitiveCardFields(payload = {}) {
  if (!payload || typeof payload !== "object") return;
  for (const key of Object.keys(payload)) {
    if (FORBIDDEN_CREDENTIAL_FIELDS.includes(key.toLowerCase())) {
      throw new ExpressError(
        400,
        "Sensitive card numbers, CVV, expiry, or UPI PINs must never be sent to GramaStay servers. Use the Razorpay checkout dialog."
      );
    }
  }
}

function calculateBookingCharges(pricePerNight, nights) {
  const safePrice = Math.max(0, Number(pricePerNight) || 0);
  const safeNights = Math.max(1, Number(nights) || 1);
  const subtotal = Math.round(safePrice * safeNights);
  const taxesAndFees = Math.round(subtotal * 0.12);
  const totalPayable = subtotal + taxesAndFees;
  return {
    pricePerNight: safePrice,
    nights: safeNights,
    subtotal,
    taxesAndFees,
    totalPayable,
    currency: PAYMENT_CURRENCY || "INR",
  };
}

function computeRazorpaySignature(orderId, paymentId, secret) {
  return crypto
    .createHmac("sha256", secret)
    .update(`${orderId}|${paymentId}`)
    .digest("hex");
}

function verifySignatureConstantTime(orderId, paymentId, signature, secret) {
  if (!orderId || !paymentId || !signature || !secret) return false;
  const expected = computeRazorpaySignature(orderId, paymentId, secret);
  const sigBuf = Buffer.from(String(signature).trim(), "utf8");
  const expBuf = Buffer.from(expected, "utf8");
  if (sigBuf.length !== expBuf.length) return false;
  return crypto.timingSafeEqual(sigBuf, expBuf);
}

/**
 * Generates an authentic Razorpay Test Mode HMAC signature for local sandbox testing
 * (only exposed when running without live merchant keys so test UI/suites can sign test orders).
 */
function signLocalSandboxTestPayment(orderId, paymentId) {
  const cfg = getRazorpayConfig();
  if (cfg.hasMerchantKeys) {
    throw new ExpressError(
      403,
      "Test signature helper is disabled when merchant Razorpay keys are active."
    );
  }
  return computeRazorpaySignature(orderId, paymentId, cfg.keySecret);
}

async function createRazorpayOrder({
  userId,
  bookingId,
  paymentMethod = "unspecified",
  methodLabel = "",
}) {
  const cfg = getRazorpayConfig();
  const booking = await Booking.findById(bookingId);
  if (!booking) {
    throw new ExpressError(404, "Booking not found.");
  }
  if (String(booking.user) !== String(userId)) {
    throw new ExpressError(403, "You are not authorized to pay for this booking.");
  }
  if (booking.paymentStatus === "paid" || booking.status === "confirmed") {
    throw new ExpressError(
      409,
      "This booking has already been paid and confirmed. Duplicate payment is prevented."
    );
  }

  const existingPaid = await PaymentTransaction.findOne({
    booking: booking._id,
    status: "paid",
  }).lean();
  if (existingPaid) {
    throw new ExpressError(409, "A verified payment already exists for this booking.");
  }

  const listing = await Listing.findById(booking.listing).lean();
  if (!listing) {
    throw new ExpressError(404, "Property listing no longer exists.");
  }

  const avail = await checkListingAvailability(listing, {
    checkIn: booking.checkIn,
    checkOut: booking.checkOut,
    guests: booking.guests,
  });
  if (!avail.available) {
    throw new ExpressError(409, avail.reason);
  }

  const charges = calculateBookingCharges(booking.pricePerNight, booking.nights);
  const amountPaise = Math.round(charges.totalPayable * 100);
  const receipt = `GSR-${Date.now().toString(36).toUpperCase()}-${Math.random()
    .toString(36)
    .slice(2, 6)
    .toUpperCase()}`;

  let razorpayOrderId = `order_test_${Date.now().toString(36)}_${crypto
    .randomBytes(4)
    .toString("hex")}`;

  if (cfg.hasMerchantKeys) {
    const authToken = Buffer.from(`${cfg.keyId}:${cfg.keySecret}`).toString("base64");
    const rzpRes = await fetch("https://api.razorpay.com/v1/orders", {
      method: "POST",
      headers: {
        Authorization: `Basic ${authToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        amount: amountPaise,
        currency: cfg.currency,
        receipt,
        notes: {
          bookingId: String(booking._id),
          listingTitle: listing.title,
          mode: "test",
        },
      }),
    });
    const rzpData = await rzpRes.json().catch(() => ({}));
    if (!rzpRes.ok || !rzpData.id) {
      throw new ExpressError(
        502,
        rzpData?.error?.description || "Unable to initialize Razorpay Test order."
      );
    }
    razorpayOrderId = rzpData.id;
  }

  const tx = await PaymentTransaction.create({
    booking: booking._id,
    user: userId,
    listing: listing._id,
    provider: "razorpay",
    mode: "test",
    razorpayOrderId,
    paymentMethod,
    methodLabel: methodLabel ? String(methodLabel).slice(0, 80) : "",
    subtotal: charges.subtotal,
    taxesAndFees: charges.taxesAndFees,
    amount: charges.totalPayable,
    currency: cfg.currency,
    receipt,
    status: "created",
  });

  booking.subtotal = charges.subtotal;
  booking.taxesAndFees = charges.taxesAndFees;
  booking.totalPrice = charges.totalPayable;
  booking.paymentStatus = "pending";
  booking.latestPaymentId = tx._id;
  await booking.save();

  return {
    transactionId: String(tx._id),
    bookingId: String(booking._id),
    keyId: cfg.keyId,
    hasMerchantKeys: cfg.hasMerchantKeys,
    mode: "test",
    orderId: razorpayOrderId,
    receipt,
    subtotal: charges.subtotal,
    taxesAndFees: charges.taxesAndFees,
    amount: charges.totalPayable,
    amountPaise,
    currency: cfg.currency,
    listingTitle: listing.title,
  };
}

async function verifyRazorpayPayment({
  userId,
  bookingId,
  razorpayOrderId,
  razorpayPaymentId,
  razorpaySignature,
  paymentMethod = "unspecified",
  methodLabel = "",
}) {
  const cfg = getRazorpayConfig();
  if (!razorpayOrderId || !razorpayPaymentId || !razorpaySignature) {
    throw new ExpressError(
      400,
      "Missing razorpayOrderId, razorpayPaymentId, or razorpaySignature."
    );
  }

  const tx = await PaymentTransaction.findOne({ razorpayOrderId });
  if (!tx) {
    throw new ExpressError(404, "Payment order not found.");
  }
  if (String(tx.user) !== String(userId)) {
    throw new ExpressError(403, "You are not authorized to verify this payment.");
  }
  if (bookingId && String(tx.booking) !== String(bookingId)) {
    throw new ExpressError(400, "Order does not match the specified booking.");
  }
  if (tx.status === "paid") {
    throw new ExpressError(
      409,
      "This payment order has already been verified and settled."
    );
  }

  const booking = await Booking.findById(tx.booking);
  if (!booking) {
    throw new ExpressError(404, "Associated booking not found.");
  }
  if (booking.paymentStatus === "paid" || booking.status === "confirmed") {
    throw new ExpressError(
      409,
      "Booking is already confirmed and paid. Duplicate payment blocked."
    );
  }

  const sigValid = verifySignatureConstantTime(
    razorpayOrderId,
    razorpayPaymentId,
    razorpaySignature,
    cfg.keySecret
  );

  if (!sigValid) {
    tx.status = "failed";
    tx.razorpayPaymentId = String(razorpayPaymentId);
    tx.failureReason = "Invalid Razorpay HMAC-SHA256 signature.";
    await tx.save();

    booking.status = "payment_failed";
    booking.paymentStatus = "failed";
    booking.latestPaymentId = tx._id;
    await booking.save();

    throw new ExpressError(
      400,
      "Payment signature verification failed. Booking remains unconfirmed."
    );
  }

  const listing = await Listing.findById(booking.listing).lean();
  const avail = await checkListingAvailability(listing, {
    checkIn: booking.checkIn,
    checkOut: booking.checkOut,
    guests: booking.guests,
  });
  if (!avail.available) {
    tx.status = "failed";
    tx.failureReason = avail.reason;
    await tx.save();
    throw new ExpressError(409, avail.reason);
  }

  tx.razorpayPaymentId = String(razorpayPaymentId);
  tx.razorpaySignature = String(razorpaySignature);
  if (paymentMethod) tx.paymentMethod = paymentMethod;
  if (methodLabel) tx.methodLabel = String(methodLabel).slice(0, 80);
  tx.status = "paid";
  tx.paidAt = new Date();
  await tx.save();

  booking.status = "confirmed";
  booking.paymentStatus = "paid";
  booking.latestPaymentId = tx._id;
  await booking.save();

  return {
    verified: true,
    mode: "test",
    transaction: tx.toObject(),
    booking: booking.toObject(),
  };
}

async function recordPaymentOutcome({
  userId,
  bookingId,
  razorpayOrderId,
  status = "failed",
  reason = "Payment did not complete.",
}) {
  const normalizedStatus = status === "cancelled" ? "cancelled" : "failed";
  const tx = razorpayOrderId
    ? await PaymentTransaction.findOne({ razorpayOrderId })
    : null;

  if (tx) {
    if (String(tx.user) !== String(userId)) {
      throw new ExpressError(403, "Unauthorized access to transaction.");
    }
    if (tx.status === "paid") {
      throw new ExpressError(409, "Cannot fail or cancel an already-paid transaction.");
    }
    tx.status = normalizedStatus;
    tx.failureReason = String(reason || "Payment interrupted").slice(0, 240);
    await tx.save();
  }

  const booking = await Booking.findById(bookingId || tx?.booking);
  if (booking && String(booking.user) === String(userId) && booking.status !== "confirmed") {
    booking.status = normalizedStatus === "cancelled" ? "pending_payment" : "payment_failed";
    booking.paymentStatus = normalizedStatus;
    if (tx) booking.latestPaymentId = tx._id;
    await booking.save();
  }

  return {
    recorded: true,
    status: normalizedStatus,
    bookingStatus: booking?.status || null,
    paymentStatus: booking?.paymentStatus || normalizedStatus,
  };
}

module.exports = {
  getRazorpayConfig,
  assertNoSensitiveCardFields,
  calculateBookingCharges,
  computeRazorpaySignature,
  verifySignatureConstantTime,
  signLocalSandboxTestPayment,
  createRazorpayOrder,
  verifyRazorpayPayment,
  recordPaymentOutcome,
};
