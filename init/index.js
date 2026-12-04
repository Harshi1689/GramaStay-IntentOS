const mongoose = require("mongoose");
const { connectDB } = require("../config/db");
const initdata = require("./data.js");
const Listing = require("../models/listing.js");
const User = require("../models/user.js");

async function initDB() {
  try {
    await connectDB();
    console.log("Connected to MongoDB for seeding...");

    await Listing.deleteMany({});
    await User.deleteMany({
      email: { $in: ["host@gramastay.in", "traveler@gramastay.in"] },
    });

    const [hostPasswordHash, travelerPasswordHash] = await Promise.all([
      User.hashPassword("Host@1234"),
      User.hashPassword("Traveler@1234"),
    ]);

    const demoHost = await User.create({
      name: "Kaveri Bopanna",
      email: "host@gramastay.in",
      passwordHash: hostPasswordHash,
      role: "owner",
      bio: "Verified GramaStay community host managing heritage homestays across Coorg and Chikmagalur.",
    });

    await User.create({
      name: "Aarav Sharma",
      email: "traveler@gramastay.in",
      passwordHash: travelerPasswordHash,
      role: "traveler",
      bio: "Slow-travel explorer discovering quiet rural homestays.",
    });

    const listingsWithOwner = initdata.data.map((item) => ({
      ...item,
      owner: demoHost._id,
    }));

    const inserted = await Listing.insertMany(listingsWithOwner);
    console.log(
      `Seeded ${inserted.length} listings (owned by ${demoHost.email}) and 2 demo users.`
    );
  } catch (err) {
    console.error("Seeding failed:", err);
    process.exitCode = 1;
  } finally {
    await mongoose.connection.close();
  }
}

initDB();
