const mongoose = require("mongoose");
const Schema = mongoose.Schema;

const INTENT_TYPES = [
  "SEARCH_LISTINGS",
  "FILTER_LISTINGS",
  "RANK_LISTINGS",
  "CHECK_AVAILABILITY",
  "COMPARE_PROPERTIES",
  "VIEW_PROPERTY",
  "SAVE_PROPERTY",
  "UNSAVE_PROPERTY",
  "VIEW_SAVED_PROPERTIES",
  "SHOW_BOOKING_SUMMARY",
  "BOOK_STAY",
  "CANCEL_BOOKING",
  "VIEW_BOOKINGS",
  "NAVIGATE_PAGE",
  "INITIATE_PAYMENT",
  "RETRIEVE_KNOWLEDGE",
  "CREATE_LISTING",
  "UPDATE_LISTING",
  "DELETE_LISTING",
  "VIEW_HISTORY",
  "DIAGNOSE_LISTING",
  "CLARIFY_REQUEST",
  "UNKNOWN_INTENT",
];

const plannedActionSchema = new Schema(
  {
    id: { type: String, required: true },
    action: { type: String, enum: INTENT_TYPES, required: true },
    parameters: { type: Schema.Types.Mixed, default: {} },
    dependsOn: { type: [String], default: [] },
  },
  { _id: false }
);

const workflowStepSchema = new Schema(
  {
    stepId: { type: String, required: true },
    title: { type: String, required: true },
    operation: { type: String, required: true },
    dependsOn: { type: [String], default: [] },
    parameters: { type: Schema.Types.Mixed, default: {} },
    status: {
      type: String,
      enum: [
        "pending",
        "running",
        "completed",
        "failed",
        "requires_clarification",
        "unavailable",
      ],
      default: "pending",
    },
    detail: { type: String, default: "" },
    durationMs: { type: Number, default: 0 },
  },
  { _id: false }
);

const verificationCheckSchema = new Schema(
  {
    name: { type: String, required: true },
    passed: { type: Boolean, required: true },
    detail: { type: String, default: "" },
  },
  { _id: false }
);

const intentErrorSchema = new Schema(
  {
    code: { type: String, required: true },
    message: { type: String, required: true },
    recoveryHint: { type: String, default: "" },
  },
  { _id: false }
);

const intentLogSchema = new Schema(
  {
    user: {
      type: Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
    sessionId: {
      type: String,
      default: "",
    },
    rawPrompt: {
      type: String,
      required: true,
      trim: true,
    },
    objective: {
      type: String,
      default: "",
      trim: true,
    },
    parserSource: {
      type: String,
      enum: ["local_nlp", "local_rag", "deterministic", "deterministic_fallback"],
      default: "local_nlp",
    },
    llmInfo: {
      type: Schema.Types.Mixed,
      default: null,
    },
    intentType: {
      type: String,
      enum: INTENT_TYPES,
      required: true,
    },
    confidence: {
      type: Number,
      min: 0,
      max: 1,
      default: 0.85,
    },
    extractedParams: {
      type: Schema.Types.Mixed,
      default: {},
    },
    actions: {
      type: [plannedActionSchema],
      default: [],
    },
    workflowSteps: {
      type: [workflowStepSchema],
      default: [],
    },
    executionResult: {
      type: Schema.Types.Mixed,
      default: {},
    },
    verification: {
      verified: { type: Boolean, default: false },
      status: {
        type: String,
        enum: [
          "verified",
          "partial_match",
          "empty",
          "failed",
          "requires_clarification",
        ],
        default: "verified",
      },
      checks: {
        type: [verificationCheckSchema],
        default: [],
      },
    },
    errors: {
      type: [intentErrorSchema],
      default: [],
    },
    status: {
      type: String,
      enum: ["completed", "partial", "failed", "requires_clarification"],
      default: "completed",
    },
  },
  {
    timestamps: true,
    suppressReservedKeysWarning: true,
  }
);

intentLogSchema.index({ user: 1, createdAt: -1 });
intentLogSchema.index({ sessionId: 1, createdAt: -1 });
intentLogSchema.index({ createdAt: -1 });

const IntentLog = mongoose.model("IntentLog", intentLogSchema);

module.exports = IntentLog;
module.exports.INTENT_TYPES = INTENT_TYPES;
