const mongoose = require("mongoose");
const { MONGO_URL, HAS_CONFIGURED_MONGO_URL, IS_VERCEL } = require("./env");

let cached = globalThis.__gramaStayMongoose;
if (!cached) {
  cached = globalThis.__gramaStayMongoose = { conn: null, promise: null };
}

/**
 * Establishes and caches a MongoDB connection across serverless invocations.
 */
async function connectDB() {
  if (IS_VERCEL && !HAS_CONFIGURED_MONGO_URL) {
    throw new Error(
      "Missing MONGO_URL (or MONGODB_URI) environment variable in Vercel Project Settings."
    );
  }

  if (mongoose.connection.readyState === 0) {
    cached.conn = null;
    cached.promise = null;
  }

  if (cached.conn && mongoose.connection.readyState === 1) {
    return cached.conn;
  }

  if (!cached.promise) {
    cached.promise = mongoose
      .connect(MONGO_URL, {
        serverSelectionTimeoutMS: 8000,
        maxPoolSize: 10,
      })
      .then((m) => {
        cached.conn = m.connection;
        return cached.conn;
      })
      .catch((err) => {
        cached.promise = null;
        throw err;
      });
  }

  return cached.promise;
}

module.exports = { connectDB };
