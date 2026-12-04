const mongoose = require("mongoose");
const Schema = mongoose.Schema;

const enquirySchema = new Schema(
  {
    listing: {
      type: Schema.Types.ObjectId,
      ref: "Listing",
      required: true,
    },
    user: {
      type: Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
    guestName: {
      type: String,
      required: true,
      trim: true,
    },
    guestEmail: {
      type: String,
      required: true,
      trim: true,
      lowercase: true,
    },
    guests: {
      type: Number,
      required: true,
      min: 1,
    },
    checkIn: {
      type: String,
      default: "",
    },
    checkOut: {
      type: String,
      default: "",
    },
    referenceCode: {
      type: String,
      required: true,
    },
    status: {
      type: String,
      enum: ["pending", "acknowledged"],
      default: "pending",
    },
  },
  {
    timestamps: true,
  }
);

enquirySchema.index({ listing: 1, createdAt: -1 });
enquirySchema.index({ user: 1, createdAt: -1 });

const Enquiry = mongoose.model("Enquiry", enquirySchema);
module.exports = Enquiry;
