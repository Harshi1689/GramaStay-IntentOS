const mongoose = require("mongoose");
const bcrypt = require("bcryptjs");
const Schema = mongoose.Schema;

const USER_ROLES = ["traveler", "owner", "admin"];

const recentSearchSchema = new Schema(
  {
    query: { type: String, required: true, trim: true },
    intentType: { type: String, default: "SEARCH_LISTINGS" },
    resultCount: { type: Number, default: 0 },
    createdAt: { type: Date, default: Date.now },
  },
  { _id: false }
);

const userSchema = new Schema(
  {
    name: {
      type: String,
      required: [true, "Full name is required"],
      trim: true,
      maxlength: [80, "Name cannot exceed 80 characters"],
    },
    email: {
      type: String,
      required: [true, "Email address is required"],
      unique: true,
      lowercase: true,
      trim: true,
      match: [/^[^\s@]+@[^\s@]+\.[^\s@]+$/, "Please enter a valid email address"],
    },
    passwordHash: {
      type: String,
      required: true,
      select: false,
    },
    role: {
      type: String,
      enum: USER_ROLES,
      default: "traveler",
    },
    phone: {
      type: String,
      trim: true,
      default: "",
    },
    bio: {
      type: String,
      trim: true,
      maxlength: 300,
      default: "",
    },
    savedListings: [
      {
        type: Schema.Types.ObjectId,
        ref: "Listing",
      },
    ],
    recentSearches: {
      type: [recentSearchSchema],
      default: [],
    },
  },
  {
    timestamps: true,
  }
);

userSchema.methods.verifyPassword = function (plainPassword) {
  if (!plainPassword || !this.passwordHash) return Promise.resolve(false);
  return bcrypt.compare(String(plainPassword), this.passwordHash);
};

userSchema.statics.hashPassword = function (plainPassword) {
  return bcrypt.hash(String(plainPassword), 10);
};

const User = mongoose.model("User", userSchema);

module.exports = User;
module.exports.USER_ROLES = USER_ROLES;
