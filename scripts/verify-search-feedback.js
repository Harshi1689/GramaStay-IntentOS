const assert = require("assert");
const mongoose = require("mongoose");
const app = require("../app");
const { connectDB } = require("../config/db");
const Listing = require("../models/listing");
const User = require("../models/user");
const Booking = require("../models/booking");
const IntentLog = require("../models/intentLog");
const { getTodayInTimezone, addDaysISO } = require("../utils/dateUtils");

async function run() {
  await connectDB();
  const server = app.listen(0);
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;
  const createdLogIds = [];
  let tempUnavailableListingId = null;

  try {
    // 1. Search for Atlantis (unsupported destination) with preserved criteria
    const atlantisRes = await fetch(`${baseUrl}/api/intent/execute`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        prompt: "Find homestays in Atlantis for 2 people under ₹2000",
        resetContext: true,
        forceDeterministic: true,
      }),
    });
    assert.strictEqual(atlantisRes.status, 200);
    const atlantisJson = await atlantisRes.json();
    createdLogIds.push(atlantisJson.logId);

    // Developer/logging compatibility preserved
    assert.strictEqual(atlantisJson.status, "failed");
    assert.strictEqual(atlantisJson.errors[0].code, "UNKNOWN_DESTINATION");

    // Customer-facing searchFeedback structured state
    const sfA = atlantisJson.executionResult.searchFeedback;
    assert(sfA, "Expected searchFeedback for unsupported destination");
    assert.strictEqual(sfA.type, "unsupported_destination");
    assert.strictEqual(sfA.statusLabel, "No matches");
    assert.strictEqual(sfA.heading, "We couldn't find that destination");
    assert(sfA.description.includes("Atlantis"));
    assert.strictEqual(sfA.preservedParams.guests, 2);
    assert.strictEqual(sfA.preservedParams.maxPricePerNight, 2000);
    assert(
      Array.isArray(sfA.suggestedDestinations) &&
        sfA.suggestedDestinations.length >= 5,
      "Expected real destinations from DB"
    );
    assert(
      sfA.suggestedDestinations.some((d) => d.location === "Coorg"),
      "Expected Coorg in real DB suggestions"
    );

    // Check SSR Explore Stays page for Atlantis (no internal codes, shows friendly heading)
    const exploreAtlantis = await fetch(
      `${baseUrl}/listings?location=Atlantis&guests=2&maxPrice=2000`
    );
    assert.strictEqual(exploreAtlantis.status, 200);
    const exploreHtml = await exploreAtlantis.text();
    assert(exploreHtml.includes("We couldn&#39;t find that destination") || exploreHtml.includes("We couldn't find that destination"));
    assert(exploreHtml.includes("Explore available destinations"));
    assert(!exploreHtml.includes("UNKNOWN_DESTINATION"));
    assert(exploreHtml.includes("View all destinations"));

    // 2. Click / run a suggested destination (preserving guests & budget -> Coorg)
    const suggestedCoorgPrompt = "Find stays in Coorg, for 2 guests, under ₹2000";
    const coorgRes = await fetch(`${baseUrl}/api/intent/execute`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        prompt: suggestedCoorgPrompt,
        forceDeterministic: true,
      }),
    });
    assert.strictEqual(coorgRes.status, 200);
    const coorgJson = await coorgRes.json();
    createdLogIds.push(coorgJson.logId);
    assert.strictEqual(coorgJson.status, "completed");
    assert.strictEqual(coorgJson.executionResult.searchFeedback, null);
    assert(coorgJson.executionResult.listings.length >= 3);

    // 3. Valid destination, zero available stays (un-filtered / availability empty state)
    const today = getTodayInTimezone(new Date(), "Asia/Kolkata");
    const tomorrow = addDaysISO(today, 1);
    const hostDoc = await User.findOne({ email: "host@gramastay.in" }).lean();
    assert(hostDoc, "Seeded host must exist");
    const tempListing = await Listing.create({
      title: "Ziro Valley Mist Cabin",
      description: "Temporary inactive stay used to test empty valid destination feedback.",
      price: 1700,
      location: "Ziro Valley",
      state: "Arunachal Pradesh",
      country: "India",
      propertyType: "cabin",
      maxGuests: 2,
      amenities: ["wifi"],
      isAvailable: false,
      owner: hostDoc._id,
    });
    tempUnavailableListingId = tempListing._id;

    const validEmptyRes = await fetch(`${baseUrl}/api/intent/execute`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        prompt: `Find stays in Ziro Valley check in ${today} check out ${tomorrow}`,
        forceDeterministic: true,
        resetContext: true,
      }),
    });
    assert.strictEqual(validEmptyRes.status, 200);
    const validEmptyJson = await validEmptyRes.json();
    createdLogIds.push(validEmptyJson.logId);
    const sfB = validEmptyJson.executionResult.searchFeedback;
    assert(sfB, "Expected searchFeedback for valid destination with no stays");
    // Ziro Valley isn't active (`isAvailable: false`), or check Coorg date conflict below
    assert(
      ["no_stays_available", "unsupported_destination"].includes(sfB.type)
    );

    // Explicitly create overlapping confirmed bookings on a unique price or test active valid destination with 0 matches:
    // Use existing active destination "Udaipur" under date unavailability via Listing update? Better: flip tempListing isAvailable=true & create Booking for today..tomorrow!
    await Listing.findByIdAndUpdate(tempUnavailableListingId, { isAvailable: true });
    const travellerDoc = await User.findOne({ role: "traveler" }).lean();
    const bookedDoc = await Booking.create({
      listing: tempUnavailableListingId,
      user: travellerDoc._id,
      guestName: travellerDoc.name,
      guestEmail: travellerDoc.email,
      guests: 2,
      checkIn: today,
      checkOut: tomorrow,
      nights: 1,
      pricePerNight: 1700,
      totalPrice: 1700,
      referenceCode: `TST-${Date.now()}`,
      status: "confirmed",
    });

    const dateBlockedRes = await fetch(`${baseUrl}/api/intent/execute`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        prompt: `Find stays in Ziro Valley check in ${today} check out ${tomorrow}`,
        forceDeterministic: true,
        resetContext: true,
      }),
    });
    const dateBlockedJson = await dateBlockedRes.json();
    createdLogIds.push(dateBlockedJson.logId);
    assert.strictEqual(
      dateBlockedJson.executionResult.searchFeedback?.type,
      "no_stays_available"
    );
    assert.strictEqual(
      dateBlockedJson.executionResult.searchFeedback?.heading,
      "No stays available in Ziro Valley"
    );

    await Booking.findByIdAndDelete(bookedDoc._id);

    // 4. Restrictive filters returning 0 results in Coorg
    const filterEmptyRes = await fetch(`${baseUrl}/api/intent/execute`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        prompt: "Find homestays in Coorg under ₹200 with pool and bonfire",
        forceDeterministic: true,
        resetContext: true,
      }),
    });
    assert.strictEqual(filterEmptyRes.status, 200);
    const filterEmptyJson = await filterEmptyRes.json();
    createdLogIds.push(filterEmptyJson.logId);

    const sfC = filterEmptyJson.executionResult.searchFeedback;
    assert(sfC, "Expected searchFeedback for restrictive filters");
    assert.strictEqual(sfC.type, "restrictive_filters");
    assert.strictEqual(sfC.heading, "No stays match your preferences");
    assert.strictEqual(sfC.requestedLocation, "Coorg");

    // 5. Explore stays filter empty state SSR
    const exploreFilterRes = await fetch(
      `${baseUrl}/listings?location=Coorg&maxPrice=200`
    );
    assert.strictEqual(exploreFilterRes.status, 200);
    const exploreFilterHtml = await exploreFilterRes.text();
    assert(exploreFilterHtml.includes("No stays match your preferences"));
    assert(exploreFilterHtml.includes("Show all stays in Coorg"));

    console.log("ALL SEARCH FEEDBACK & EMPTY-STATE VERIFICATIONS PASSED", {
      atlantisHeading: sfA.heading,
      dbSuggestionsCount: sfA.suggestedDestinations.length,
      dateEmptyHeading: dateBlockedJson.executionResult.searchFeedback.heading,
      filterEmptyHeading: sfC.heading,
    });
  } finally {
    if (tempUnavailableListingId) {
      await Booking.deleteMany({ listing: tempUnavailableListingId });
      await Listing.findByIdAndDelete(tempUnavailableListingId);
    }
    if (createdLogIds.length) {
      await IntentLog.deleteMany({ _id: { $in: createdLogIds } });
    }
    await new Promise((resolve) => server.close(resolve));
    if (app.sessionStore) await app.sessionStore.close();
    await mongoose.connection.close();
  }
}

run().catch((err) => {
  console.error("SEARCH FEEDBACK VERIFICATION FAILED:", err);
  process.exit(1);
});
