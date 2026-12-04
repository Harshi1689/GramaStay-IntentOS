const assert = require("assert");
const mongoose = require("mongoose");
const app = require("../app");
const { connectDB } = require("../config/db");
const Listing = require("../models/listing");
const User = require("../models/user");

function extractSessionCookie(res) {
  const raw = res.headers.get("set-cookie");
  return raw ? raw.split(";")[0] : "";
}

async function run() {
  await connectDB();
  const server = app.listen(0);
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  const suffix = Date.now();
  const travelerEmail = `verify-traveler-${suffix}@example.com`;
  const ownerEmail = `verify-owner-${suffix}@example.com`;
  let createdListingId = null;

  try {
    // 1. Unauthenticated protections
    const unauthCreate = await fetch(`${baseUrl}/api/listings`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: "Blocked", description: "Test", price: 1000, location: "Coorg", country: "India" }),
    });
    assert.strictEqual(unauthCreate.status, 401);

    const unauthSaved = await fetch(`${baseUrl}/api/saved`);
    assert.strictEqual(unauthSaved.status, 401);

    const unauthProfile = await fetch(`${baseUrl}/profile`, { redirect: "manual" });
    assert.strictEqual(unauthProfile.status, 302);
    assert(unauthProfile.headers.get("location").includes("/login"));

    // 2. Register traveler & verify password hashing + duplicate rejection
    const regTraveler = await fetch(`${baseUrl}/api/auth/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "Test Traveler",
        email: travelerEmail,
        password: "Password123",
        role: "traveler",
      }),
    });
    assert.strictEqual(regTraveler.status, 201);
    const travelerCookie = extractSessionCookie(regTraveler);
    assert(travelerCookie, "Traveler session cookie missing");

    const dbTraveler = await User.findOne({ email: travelerEmail }).select("+passwordHash");
    assert(dbTraveler && dbTraveler.passwordHash !== "Password123", "Password must be hashed");

    const dupReg = await fetch(`${baseUrl}/api/auth/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "Duplicate",
        email: travelerEmail,
        password: "Password123",
      }),
    });
    assert.strictEqual(dupReg.status, 409);

    // 3. Traveler role cannot create listings (403)
    const travelerCreate = await fetch(`${baseUrl}/api/listings`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: travelerCookie },
      body: JSON.stringify({ title: "Nope", description: "Test", price: 1200, location: "Coorg", country: "India" }),
    });
    assert.strictEqual(travelerCreate.status, 403);

    // 4. Traveler saved accommodations workflow
    const sampleStay = await Listing.findOne({ location: "Coorg" });
    assert(sampleStay, "Sample Coorg listing missing");

    const saveRes = await fetch(`${baseUrl}/api/saved`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: travelerCookie },
      body: JSON.stringify({ listingId: String(sampleStay._id) }),
    });
    assert.strictEqual(saveRes.status, 201);
    assert.strictEqual((await saveRes.json()).saved, true);

    const getSavedRes = await fetch(`${baseUrl}/api/saved`, {
      headers: { Cookie: travelerCookie },
    });
    assert.strictEqual(getSavedRes.status, 200);
    const savedData = await getSavedRes.json();
    assert.strictEqual(savedData.count, 1);

    const savedPageRes = await fetch(`${baseUrl}/saved`, {
      headers: { Cookie: travelerCookie },
    });
    assert.strictEqual(savedPageRes.status, 200);
    assert((await savedPageRes.text()).includes(sampleStay.title));

    const delSavedRes = await fetch(`${baseUrl}/api/saved/${sampleStay._id}`, {
      method: "DELETE",
      headers: { Cookie: travelerCookie },
    });
    assert.strictEqual(delSavedRes.status, 200);
    assert.strictEqual((await delSavedRes.json()).count, 0);

    // 5. Register owner -> can create/edit/delete own listing, blocked from editing another owner's listing
    const regOwner = await fetch(`${baseUrl}/api/auth/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "Test Owner",
        email: ownerEmail,
        password: "OwnerPass123",
        role: "owner",
      }),
    });
    assert.strictEqual(regOwner.status, 201);
    const ownerCookie = extractSessionCookie(regOwner);

    const ownerCreate = await fetch(`${baseUrl}/api/listings`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: ownerCookie },
      body: JSON.stringify({
        title: "Owner Protected Stay",
        description: "Owned by verify-owner",
        price: 1750,
        location: "Chikmagalur",
        state: "Karnataka",
        country: "India",
        propertyType: "homestay",
        maxGuests: 2,
        amenities: ["wifi"],
      }),
    });
    assert.strictEqual(ownerCreate.status, 201);
    createdListingId = (await ownerCreate.json()).listing._id;

    // Cross-owner protection: verify-owner cannot modify seeded host's listing
    const forbiddenUpdate = await fetch(`${baseUrl}/api/listings/${sampleStay._id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Cookie: ownerCookie },
      body: JSON.stringify({
        title: "Hijack Attempt",
        description: "Should fail",
        price: 100,
        location: "Coorg",
        country: "India",
      }),
    });
    assert.strictEqual(forbiddenUpdate.status, 403);

    const forbiddenDelete = await fetch(`${baseUrl}/api/listings/${sampleStay._id}`, {
      method: "DELETE",
      headers: { Cookie: ownerCookie },
    });
    assert.strictEqual(forbiddenDelete.status, 403);

    // Owner CAN view /my-listings, /profile, and delete their own listing
    const myListingsRes = await fetch(`${baseUrl}/my-listings`, {
      headers: { Cookie: ownerCookie },
    });
    assert.strictEqual(myListingsRes.status, 200);
    assert((await myListingsRes.text()).includes("Owner Protected Stay"));

    const ownDelete = await fetch(`${baseUrl}/api/listings/${createdListingId}`, {
      method: "DELETE",
      headers: { Cookie: ownerCookie },
    });
    assert.strictEqual(ownDelete.status, 200);
    createdListingId = null;

    console.log("ALL STEP 3 VERIFICATIONS PASSED");
  } finally {
    if (createdListingId) {
      await Listing.findByIdAndDelete(createdListingId);
    }
    await User.deleteMany({ email: { $in: [travelerEmail, ownerEmail] } });
    await new Promise((resolve) => server.close(resolve));
    if (app.sessionStore) await app.sessionStore.close();
    await mongoose.connection.close();
  }
}

run().catch((err) => {
  console.error("STEP 3 VERIFICATION FAILED:", err);
  process.exit(1);
});
