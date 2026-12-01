const mongoose = require("mongoose");
const { connectDB } = require("../config/db");
const initdata = require("./data.js");
const Listing = require("../models/listing.js");

async function initDB() {
  try {
    await connectDB();
    console.log("Connected to MongoDB for seeding...");
    await Listing.deleteMany({});
    const inserted = await Listing.insertMany(initdata.data);
    console.log(`Seeded ${inserted.length} listings into GramaStays.`);
  } catch (err) {
    console.error("Seeding failed:", err);
    process.exitCode = 1;
  } finally {
    await mongoose.connection.close();
  }
}

initDB();
