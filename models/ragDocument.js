const mongoose = require("mongoose");
const Schema = mongoose.Schema;

const ragDocumentSchema = new Schema(
  {
    docId: {
      type: String,
      required: true,
      unique: true,
      trim: true,
    },
    sourceType: {
      type: String,
      enum: ["listing", "policy", "faq", "booking_guide"],
      required: true,
    },
    refId: {
      type: Schema.Types.ObjectId,
      ref: "Listing",
      default: null,
    },
    title: {
      type: String,
      required: true,
      trim: true,
    },
    location: {
      type: String,
      default: "",
      trim: true,
    },
    url: {
      type: String,
      default: "",
      trim: true,
    },
    content: {
      type: String,
      required: true,
    },
    metadata: {
      type: Schema.Types.Mixed,
      default: {},
    },
    tokens: {
      type: [String],
      default: [],
    },
    embedding: {
      type: [Number],
      default: [],
    },
    sourceUpdatedAt: {
      type: Date,
      default: Date.now,
    },
  },
  {
    timestamps: true,
  }
);

ragDocumentSchema.index({ sourceType: 1, location: 1 });
ragDocumentSchema.index({ tokens: 1 });

const RagDocument = mongoose.model("RagDocument", ragDocumentSchema);
module.exports = RagDocument;
