const mongoose = require("mongoose");
const Schema = mongoose.Schema;

const PAYMENT_METHODS = [
  "upi",
  "credit_card",
  "debit_card",
  "netbanking",
  "wallet",
  "unspecified",
];

const PAYMENT_STATUSES = [
  "created",
  "pending",
  "paid",
  "failed",
  "cancelled",
];

const paymentTransactionSchema = new Schema(
  {
    booking: {
      type: Schema.Types.ObjectId,
      ref: "Booking",
      required: true,
    },
    user: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    listing: {
      type: Schema.Types.ObjectId,
      ref: "Listing",
      required: true,
    },
    provider: {
      type: String,
      enum: ["razorpay"],
      default: "razorpay",
    },
    mode: {
      type: String,
      enum: ["test"],
      default: "test",
    },
    razorpayOrderId: {
      type: String,
      required: true,
      unique: true,
      trim: true,
    },
    razorpayPaymentId: {
      type: String,
      default: null,
      trim: true,
    },
    razorpaySignature: {
      type: String,
      default: null,
      trim: true,
    },
    paymentMethod: {
      type: String,
      enum: PAYMENT_METHODS,
      default: "unspecified",
    },
    methodLabel: {
      type: String,
      default: "",
      trim: true,
      maxlength: 80,
    },
    subtotal: {
      type: Number,
      required: true,
      min: 0,
    },
    taxesAndFees: {
      type: Number,
      required: true,
      min: 0,
    },
    amount: {
      type: Number,
      required: true,
      min: 1,
    },
    currency: {
      type: String,
      default: "INR",
    },
    receipt: {
      type: String,
      required: true,
      unique: true,
      trim: true,
    },
    status: {
      type: String,
      enum: PAYMENT_STATUSES,
      default: "created",
    },
    failureReason: {
      type: String,
      default: "",
      trim: true,
    },
    paidAt: {
      type: Date,
      default: null,
    },
  },
  {
    timestamps: true,
  }
);

paymentTransactionSchema.index({ booking: 1, createdAt: -1 });
paymentTransactionSchema.index({ user: 1, createdAt: -1 });
// Enforce at most one verified 'paid' transaction per booking at database level
paymentTransactionSchema.index(
  { booking: 1 },
  {
    unique: true,
    partialFilterExpression: { status: "paid" },
  }
);

const PaymentTransaction = mongoose.model(
  "PaymentTransaction",
  paymentTransactionSchema
);

module.exports = PaymentTransaction;
module.exports.PAYMENT_METHODS = PAYMENT_METHODS;
module.exports.PAYMENT_STATUSES = PAYMENT_STATUSES;
