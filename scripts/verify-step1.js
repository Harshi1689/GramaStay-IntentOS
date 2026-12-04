const assert = require("assert");
const mongoose = require("mongoose");
const app = require("../app");
const { connectDB } = require("../config/db");
const Listing = require("../models/listing");

function extractSessionCookie(res) {
  const raw = res.headers.get("set-cookie");
  return raw ? raw.split(";")[0] : "";
}

async function run() {
  await connectDB();
  const server = app.listen(0);
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // 1. Health check
    const healthRes = await fetch(`${baseUrl}/api/health`);
    assert.strictEqual(healthRes.status, 200);
    const health = await healthRes.json();
    assert.strictEqual(health.ok, true);
    assert.strictEqual(health.database, "connected");
    assert(health.listingsCount > 0, "Expected seeded listings in DB");

    // 2. Destinations aggregation
    const destRes = await fetch(`${baseUrl}/api/destinations`);
    assert.strictEqual(destRes.status, 200);
    const dest = await destRes.json();
    assert.strictEqual(dest.ok, true);
    assert(dest.destinations.some((d) => d.location === "Coorg"), "Coorg destination missing");

    // 3. Intent-style filtered query: 3 Coorg homestays, 2 guests, <= 2000, wifi + parking
    const queryRes = await fetch(
      `${baseUrl}/api/listings?location=Coorg&propertyType=homestay&guests=2&maxPrice=2000&amenities=wifi,parking&limit=3`
    );
    assert.strictEqual(queryRes.status, 200);
    const queryJson = await queryRes.json();
    assert.strictEqual(queryJson.ok, true);
    assert.strictEqual(queryJson.count, 3, `Expected 3 Coorg homestays, got ${queryJson.count}`);
    for (const item of queryJson.listings) {
      assert.strictEqual(item.location, "Coorg");
      assert.strictEqual(item.propertyType, "homestay");
      assert(item.price <= 2000, `Price ${item.price} exceeded 2000`);
      assert(item.maxGuests >= 2, `maxGuests ${item.maxGuests} < 2`);
      assert(item.amenities.includes("wifi") && item.amenities.includes("parking"));
    }

    // 4. Error handling: invalid ID -> 400 JSON, non-existent ID -> 404 JSON
    const badIdRes = await fetch(`${baseUrl}/api/listings/not-an-id`);
    assert.strictEqual(badIdRes.status, 400);
    const badIdJson = await badIdRes.json();
    assert.strictEqual(badIdJson.ok, false);

    const missingId = new mongoose.Types.ObjectId().toString();
    const notFoundRes = await fetch(`${baseUrl}/api/listings/${missingId}`);
    assert.strictEqual(notFoundRes.status, 404);

    // 5. Authenticate as seeded host owner for CRUD API roundtrip
    const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "host@gramastay.in",
        password: "Host@1234",
      }),
    });
    assert.strictEqual(loginRes.status, 200);
    const cookie = extractSessionCookie(loginRes);
    assert(cookie, "Expected session cookie on login");

    const createRes = await fetch(`${baseUrl}/api/listings`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        title: "Verify Step 1 Test Homestay",
        description: "Temporary verification stay",
        price: 1550,
        location: "Coorg",
        state: "Karnataka",
        country: "India",
        propertyType: "homestay",
        maxGuests: 2,
        amenities: ["wifi", "parking"],
      }),
    });
    assert.strictEqual(createRes.status, 201);
    const created = (await createRes.json()).listing;

    const updateRes = await fetch(`${baseUrl}/api/listings/${created._id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        title: "Verify Step 1 Test Homestay Updated",
        description: "Updated description",
        price: 1600,
        location: "Coorg",
        country: "India",
      }),
    });
    assert.strictEqual(updateRes.status, 200);
    const updated = (await updateRes.json()).listing;
    assert.strictEqual(updated.price, 1600);

    const deleteRes = await fetch(`${baseUrl}/api/listings/${created._id}`, {
      method: "DELETE",
      headers: { Cookie: cookie },
    });
    assert.strictEqual(deleteRes.status, 200);

    // 6. SSR routes check
    const firstListing = await Listing.findOne({ owner: { $ne: null } });
    const ssrIndex = await fetch(`${baseUrl}/listings`);
    assert.strictEqual(ssrIndex.status, 200);
    const ssrShow = await fetch(`${baseUrl}/listings/${firstListing._id}`);
    assert.strictEqual(ssrShow.status, 200);
    const ssrEdit = await fetch(`${baseUrl}/listings/${firstListing._id}/edit`, {
      headers: { Cookie: cookie },
    });
    assert.strictEqual(ssrEdit.status, 200);
    const editHtml = await ssrEdit.text();
    assert(!editHtml.includes("[object Object]"), "edit.ejs still renders [object Object]");

    console.log("ALL STEP 1 VERIFICATIONS PASSED:", {
      listingsCount: health.listingsCount,
      destinationsCount: dest.count,
      coorgMatchesUnder2000: queryJson.count,
    });
  } finally {
    await new Promise((resolve) => server.close(resolve));
    if (app.sessionStore) await app.sessionStore.close();
    await mongoose.connection.close();
  }
}

run().catch((err) => {
  console.error("VERIFICATION FAILED:", err);
  process.exit(1);
});
