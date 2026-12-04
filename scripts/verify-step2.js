const assert = require("assert");
const mongoose = require("mongoose");
const app = require("../app");
const { connectDB } = require("../config/db");
const Listing = require("../models/listing");

async function run() {
  await connectDB();
  const server = app.listen(0);
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // 1. Landing page renders featured stays, destinations, and intent form
    const homeRes = await fetch(`${baseUrl}/`);
    assert.strictEqual(homeRes.status, 200);
    const homeHtml = await homeRes.text();
    assert(homeHtml.includes("heroIntentForm"), "Landing hero intent form missing");
    assert(homeHtml.includes("Featured Homestays"), "Featured stays section missing");
    assert(homeHtml.includes("Popular Rural"), "Destinations section missing");
    assert(homeHtml.includes("How GramaStay IntentOS Works"), "How IntentOS Works missing");

    // 2. Natural-language quick search on /listings?intent=...
    const intentUrl = `${baseUrl}/listings?intent=${encodeURIComponent(
      "Find three homestays in Coorg for two people under ₹2000 with Wi-Fi and parking"
    )}`;
    const intentRes = await fetch(intentUrl);
    assert.strictEqual(intentRes.status, 200);
    const intentHtml = await intentRes.text();
    assert(intentHtml.includes("Extracted Constraints"), "Constraints banner missing");
    assert(intentHtml.includes("Kodagu Coffee Estate Homestay"), "Expected Coorg match missing");
    assert(!intentHtml.includes("Kaveri Mist Plantation Villa"), "Villa over 2000 should be filtered out");

    // 3. Property details & enquiry flow
    const coorgStay = await Listing.findOne({ location: "Coorg", price: { $lte: 2000 } });
    assert(coorgStay, "Seeded Coorg stay not found");

    const showRes = await fetch(`${baseUrl}/listings/${coorgStay._id}`);
    assert.strictEqual(showRes.status, 200);
    const showHtml = await showRes.text();
    assert(showHtml.includes("House Rules"), "House Rules section missing");
    assert(showHtml.includes("Facilities &amp; Amenities"), "Facilities section missing");
    assert(showHtml.includes("Send Stay Enquiry"), "Enquiry form missing");

    const enquiryRes = await fetch(`${baseUrl}/listings/${coorgStay._id}/enquire`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        guestName: "Asha Rao",
        guestEmail: "asha@example.com",
        guests: "2",
        checkIn: "2026-12-10",
        checkOut: "2026-12-12",
      }),
    });
    assert.strictEqual(enquiryRes.status, 200);
    const enquiryHtml = await enquiryRes.text();
    assert(enquiryHtml.includes("Enquiry recorded"), "Enquiry confirmation missing");

    // 4. Privacy & Terms pages
    const privacyRes = await fetch(`${baseUrl}/privacy`);
    assert.strictEqual(privacyRes.status, 200);
    const termsRes = await fetch(`${baseUrl}/terms`);
    assert.strictEqual(termsRes.status, 200);

    console.log("ALL STEP 2 VERIFICATIONS PASSED");
  } finally {
    await new Promise((resolve) => server.close(resolve));
    if (app.sessionStore) await app.sessionStore.close();
    await mongoose.connection.close();
  }
}

run().catch((err) => {
  console.error("STEP 2 VERIFICATION FAILED:", err);
  process.exit(1);
});
