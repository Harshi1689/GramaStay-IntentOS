const assert = require("assert");
const mongoose = require("mongoose");
const app = require("../app");
const { connectDB } = require("../config/db");
const Listing = require("../models/listing");
const IntentLog = require("../models/intentLog");
const { parseIntent } = require("../services/intentParser");

function extractSessionCookie(res) {
  const raw = res.headers.get("set-cookie");
  return raw ? raw.split(";")[0] : "";
}

async function run() {
  await connectDB();
  const server = app.listen(0);
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;
  const createdLogIds = [];
  let createdListingId = null;

  try {
    const createPrompt =
      "I want to list a new stay with check-in on 2026-12-12 and check-out on 2026-12-14. The property title is Misty Valley Coffee Cottage, and for the description, write that it's a cozy cottage tucked inside a quiet coffee estate in Coorg with two warm bedrooms, morning hill views, nearby waterfall trails, and a welcoming family host who loves sharing homemade meals. Use https://images.unsplash.com/photo-1566073771259-6a8506099945 for the image URL, set the price per night to 2500, select Homestay as the property type, and set max guests to 4. The location is Coorg, Karnataka, India, and for amenities, select wifi, parking, breakfast, garden, mountain-view, and bonfire. Finally, set the host name to Karthik Gowda and the house rules to Check-in 1:00 PM, Quiet hours after 10:00 PM, No smoking indoors.";

    // 1. Deterministic extraction check
    const det = await parseIntent(createPrompt, null, { forceDeterministic: true });
    assert.strictEqual(det.intentType, "CREATE_LISTING");
    assert.strictEqual(det.params.title, "Misty Valley Coffee Cottage");
    assert(det.params.description.includes("cozy cottage tucked inside a quiet coffee estate in Coorg"));
    assert.strictEqual(
      det.params.imageUrl,
      "https://images.unsplash.com/photo-1566073771259-6a8506099945"
    );
    assert.strictEqual(det.params.price, 2500);
    assert.strictEqual(det.params.propertyType, "homestay");
    assert.strictEqual(det.params.maxGuests, 4);
    assert.strictEqual(det.params.location, "Coorg");
    assert.strictEqual(det.params.state, "Karnataka");
    assert.strictEqual(det.params.country, "India");
    assert.strictEqual(det.params.hostName, "Karthik Gowda");
    assert.strictEqual(det.params.checkIn, "2026-12-12");
    assert.strictEqual(det.params.checkOut, "2026-12-14");
    for (const am of ["wifi", "parking", "breakfast", "garden", "mountain-view", "bonfire"]) {
      assert(det.params.amenities.includes(am), `Missing extracted amenity: ${am}`);
    }
    assert.deepStrictEqual(det.params.houseRules, [
      "Check-in 1:00 PM",
      "Quiet hours after 10:00 PM",
      "No smoking indoors",
    ]);

    // 2. Authenticate as host & execute via IntentOS API
    const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "host@gramastay.in",
        password: "Host@1234",
      }),
    });
    assert.strictEqual(loginRes.status, 200);
    const hostCookie = extractSessionCookie(loginRes);

    const beforeCount = await Listing.countDocuments({
      title: "Misty Valley Coffee Cottage",
    });

    const execRes = await fetch(`${baseUrl}/api/intent/execute`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: hostCookie },
      body: JSON.stringify({ prompt: createPrompt }),
    });
    assert.strictEqual(execRes.status, 200);
    const execJson = await execRes.json();
    createdLogIds.push(execJson.logId);

    assert.strictEqual(execJson.status, "completed");
    assert.strictEqual(execJson.intentType, "CREATE_LISTING");
    const draft = execJson.executionResult?.listingDraft;
    assert(draft, "Expected listingDraft in executionResult");
    assert.strictEqual(draft.title, "Misty Valley Coffee Cottage");
    assert.strictEqual(draft.price, 2500);
    assert.strictEqual(draft.propertyType, "homestay");
    assert.strictEqual(draft.maxGuests, 4);
    assert.strictEqual(draft.location, "Coorg");
    assert.strictEqual(draft.state, "Karnataka");
    assert.strictEqual(draft.country, "India");
    assert.strictEqual(draft.hostName, "Karthik Gowda");
    assert.strictEqual(draft.checkIn, "2026-12-12");
    assert.strictEqual(draft.checkOut, "2026-12-14");

    // Must NOT auto-save to MongoDB before manual confirmation
    const afterExecCount = await Listing.countDocuments({
      title: "Misty Valley Coffee Cottage",
    });
    assert.strictEqual(
      afterExecCount,
      beforeCount,
      "AI execute must not save Listing into MongoDB before manual submit"
    );

    const formHref = execJson.executionResult?.actionLink?.href;
    assert(
      formHref && formHref.startsWith("/listings/new?fromIntent="),
      `Expected /listings/new?fromIntent=... actionLink, got ${formHref}`
    );

    // 3. Request GET /listings/new?fromIntent=... and verify ALL fields pre-populate HTML form controls
    const formPageRes = await fetch(`${baseUrl}${formHref}`, {
      headers: { Cookie: hostCookie },
    });
    assert.strictEqual(formPageRes.status, 200);
    const html = await formPageRes.text();

    assert(html.includes('value="Misty Valley Coffee Cottage"'));
    assert(html.includes("cozy cottage tucked inside a quiet coffee estate in Coorg"));
    assert(html.includes('value="https://images.unsplash.com/photo-1566073771259-6a8506099945"'));
    assert(html.includes('value="2500"'));
    assert(html.includes('<option value="homestay" selected>'));
    assert(html.includes('value="4"'));
    assert(html.includes('value="Coorg"'));
    assert(html.includes('value="Karnataka"'));
    assert(html.includes('value="India"'));
    assert(html.includes('value="2026-12-12"'));
    assert(html.includes('value="2026-12-14"'));
    assert(html.includes('value="Karthik Gowda"'));
    assert(html.includes("Check-in 1:00 PM, Quiet hours after 10:00 PM, No smoking indoors"));
    for (const am of ["wifi", "parking", "breakfast", "garden", "mountain-view", "bonfire"]) {
      const amIdx = html.indexOf(`id="amenity-${am}"`);
      assert(amIdx > 0, `Checkbox missing for ${am}`);
      const snippet = html.slice(amIdx, amIdx + 120);
      assert(snippet.includes("checked"), `Amenity checkbox ${am} must be pre-checked`);
    }

    // 4. Verify session fallback GET /listings/new without query string ALSO works
    const sessionFormRes = await fetch(`${baseUrl}/listings/new`, {
      headers: { Cookie: hostCookie },
    });
    assert.strictEqual(sessionFormRes.status, 200);
    const sessionHtml = await sessionFormRes.text();
    assert(sessionHtml.includes('value="Misty Valley Coffee Cottage"'));

    // 5. Submit form (manual user confirmation) & verify real MongoDB persistence
    const formBody = new URLSearchParams();
    formBody.set("listing[title]", draft.title);
    formBody.set("listing[description]", draft.description);
    formBody.set("listing[image][url]", draft.imageUrl);
    formBody.set("listing[price]", String(draft.price));
    formBody.set("listing[propertyType]", draft.propertyType);
    formBody.set("listing[maxGuests]", String(draft.maxGuests));
    formBody.set("listing[location]", draft.location);
    formBody.set("listing[state]", draft.state);
    formBody.set("listing[country]", draft.country);
    formBody.set("listing[availableFrom]", draft.checkIn);
    formBody.set("listing[availableTo]", draft.checkOut);
    formBody.set("listing[hostName]", draft.hostName);
    formBody.set("listing[houseRules]", draft.houseRules.join(", "));
    draft.amenities.forEach((am) => formBody.append("listing[amenities]", am));

    const submitRes = await fetch(`${baseUrl}/listings`, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Cookie: hostCookie,
      },
      body: formBody.toString(),
      redirect: "manual",
    });
    assert.strictEqual(submitRes.status, 302);

    const savedDoc = await Listing.findOne({
      title: "Misty Valley Coffee Cottage",
    }).lean();
    assert(savedDoc, "Listing must be saved in MongoDB after manual confirmation");
    createdListingId = savedDoc._id;
    assert.strictEqual(savedDoc.price, 2500);
    assert.strictEqual(savedDoc.propertyType, "homestay");
    assert.strictEqual(savedDoc.maxGuests, 4);
    assert.strictEqual(savedDoc.location, "Coorg");
    assert.strictEqual(savedDoc.state, "Karnataka");
    assert.strictEqual(savedDoc.country, "India");
    assert.strictEqual(savedDoc.hostName, "Karthik Gowda");
    assert.strictEqual(savedDoc.availableFrom, "2026-12-12");
    assert.strictEqual(savedDoc.availableTo, "2026-12-14");
    assert.deepStrictEqual(savedDoc.houseRules, [
      "Check-in 1:00 PM",
      "Quiet hours after 10:00 PM",
      "No smoking indoors",
    ]);

    console.log("ALL CREATE LISTING DRAFT & AUTO-POPULATE VERIFICATIONS PASSED", {
      parserSource: execJson.parserSource,
      draftTitle: draft.title,
      savedId: String(savedDoc._id),
      checkIn: savedDoc.availableFrom,
      checkOut: savedDoc.availableTo,
    });
  } finally {
    if (createdListingId) {
      await Listing.findByIdAndDelete(createdListingId);
    }
    if (createdLogIds.length) {
      await IntentLog.deleteMany({ _id: { $in: createdLogIds } });
    }
    await new Promise((resolve) => server.close(resolve));
    await new Promise((resolve) => setTimeout(resolve, 150));
    if (app.sessionStore) await app.sessionStore.close().catch(() => {});
    await mongoose.connection.close().catch(() => {});
  }
}

run().catch((err) => {
  console.error("CREATE LISTING DRAFT VERIFICATION FAILED:", err);
  process.exit(1);
});
