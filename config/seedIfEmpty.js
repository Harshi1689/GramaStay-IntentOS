const Listing = require("../models/listing");
const User = require("../models/user");
const initdata = require("../init/data");

let seedPromise = null;

/**
 * Populates demo listings and sample accounts only when both collections are empty
 * (for example, a freshly provisioned MongoDB Atlas cluster on Vercel).
 */
async function ensureInitialCatalogSeeded() {
  if (globalThis.__gramaStaySeedDone) {
    return;
  }

  if (!seedPromise) {
    seedPromise = (async () => {
      const [listingCount, userCount] = await Promise.all([
        Listing.estimatedDocumentCount(),
        User.estimatedDocumentCount(),
      ]);

      if (listingCount > 0 || userCount > 0) {
        globalThis.__gramaStaySeedDone = true;
        return;
      }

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

      await Listing.insertMany(listingsWithOwner);
      globalThis.__gramaStaySeedDone = true;
    })().catch((err) => {
      seedPromise = null;
      throw err;
    });
  }

  return seedPromise;
}

module.exports = { ensureInitialCatalogSeeded };
