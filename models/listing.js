const mongoose = require("mongoose");
const Schema = mongoose.Schema;

const DEFAULT_IMAGE_URL =
  "https://images.unsplash.com/photo-1566073771259-6a8506099945?w=800";

const PROPERTY_TYPES = [
  "homestay",
  "cottage",
  "villa",
  "farmstay",
  "treehouse",
  "cabin",
  "heritage",
  "eco-lodge",
];

const KNOWN_AMENITIES = [
  "wifi",
  "parking",
  "breakfast",
  "kitchen",
  "ac",
  "garden",
  "mountain-view",
  "pet-friendly",
  "workspace",
  "bonfire",
  "lake-view",
  "pool",
];

const listingSchema = new Schema(
  {
    title: {
      type: String,
      required: [true, "Title is required"],
      trim: true,
      maxlength: [140, "Title cannot exceed 140 characters"],
    },
    description: {
      type: String,
      required: [true, "Description is required"],
      trim: true,
      maxlength: [2000, "Description cannot exceed 2000 characters"],
    },
    image: {
      filename: {
        type: String,
        default: "listingimage",
      },
      url: {
        type: String,
        default: DEFAULT_IMAGE_URL,
        set: (v) => (v && v.trim() !== "" ? v.trim() : DEFAULT_IMAGE_URL),
      },
    },
    price: {
      type: Number,
      required: [true, "Price per night is required"],
      min: [0, "Price must be a non-negative number"],
    },
    location: {
      type: String,
      required: [true, "Location is required"],
      trim: true,
    },
    state: {
      type: String,
      trim: true,
      default: "",
    },
    country: {
      type: String,
      required: [true, "Country is required"],
      trim: true,
      default: "India",
    },
    propertyType: {
      type: String,
      enum: PROPERTY_TYPES,
      default: "homestay",
      lowercase: true,
    },
    maxGuests: {
      type: Number,
      min: [1, "Must accommodate at least 1 guest"],
      max: [30, "Max guests cannot exceed 30"],
      default: 2,
    },
    bedrooms: {
      type: Number,
      min: 1,
      max: 20,
      default: 1,
    },
    amenities: {
      type: [String],
      default: [],
    },
    houseRules: {
      type: [String],
      default: ["Check-in after 1:00 PM", "Check-out before 11:00 AM"],
    },
    hostName: {
      type: String,
      trim: true,
      default: "Local GramaStay Host",
    },
    availableFrom: {
      type: String,
      trim: true,
      default: "",
    },
    availableTo: {
      type: String,
      trim: true,
      default: "",
    },
    rating: {
      type: Number,
      min: 0,
      max: 5,
      default: null,
    },
    reviewCount: {
      type: Number,
      min: 0,
      default: 0,
    },
    isAvailable: {
      type: Boolean,
      default: true,
    },
    featured: {
      type: Boolean,
      default: false,
    },
    owner: {
      type: Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
  },
  {
    timestamps: true,
  }
);

listingSchema.index({ location: 1, price: 1 });
listingSchema.index({ propertyType: 1, isAvailable: 1 });
listingSchema.index({ amenities: 1 });

const Listing = mongoose.model("Listing", listingSchema);

module.exports = Listing;
module.exports.PROPERTY_TYPES = PROPERTY_TYPES;
module.exports.KNOWN_AMENITIES = KNOWN_AMENITIES;
module.exports.DEFAULT_IMAGE_URL = DEFAULT_IMAGE_URL;
