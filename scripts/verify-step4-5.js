const assert = require("assert");
const mongoose = require("mongoose");
const app = require("../app");
const { connectDB } = require("../config/db");
const Listing = require("../models/listing");
const User = require("../models/user");
const IntentLog = require("../models/intentLog");
const { validateActionPlan } = require("../services/actionRegistry");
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
  let tempListingId = null;

  try {
    // 0. Schema & allowlist security tests
    assert.throws(
      () =>
        validateActionPlan({
          objective: "Evil",
          actions: [{ id: "1", action: "DROP_DATABASE", parameters: {} }],
        }),
      /Disallowed/
    );

    const detCheck = await parseIntent(
      "Find five homestays in Coorg under ₹3,000, compare the three cheapest based on price and ratings, save the cheapest one and show its details.",
      null,
      { forceDeterministic: true }
    );
    assert.strictEqual(detCheck.parserSource, "deterministic");
    assert(detCheck.actions.length >= 4, "Deterministic parser should compose multi-action DAG");

    // 1. Local NLP + Multi-action compound objective (authenticated traveler)
    const travLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "traveler@gramastay.in",
        password: "Traveler@1234",
      }),
    });
    assert.strictEqual(travLogin.status, 200);
    const travelerCookie = extractSessionCookie(travLogin);

    const compoundPrompt =
      "Find five homestays in Coorg under ₹3,000, compare the three cheapest based on price and ratings, save the cheapest one and show its details.";

    const compoundRes = await fetch(`${baseUrl}/api/intent/execute`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: travelerCookie },
      body: JSON.stringify({ prompt: compoundPrompt }),
    });
    assert.strictEqual(compoundRes.status, 200);
    const compoundJson = await compoundRes.json();
    createdLogIds.push(compoundJson.logId);

    assert(
      ["local_nlp", "local_rag", "deterministic", "deterministic_fallback"].includes(
        compoundJson.parserSource
      ),
      `Unexpected parserSource: ${compoundJson.parserSource}`
    );
    assert(compoundJson.actions.length >= 3, "Expected multi-action workflow");
    assert(
      compoundJson.workflowSteps.every((s) => s.status === "completed"),
      `Expected all workflow steps completed, got: ${JSON.stringify(compoundJson.workflowSteps)}`
    );
    // Only 3 Coorg homestays under 3000 exist in seed data while user asked for 5, so honest partial verification is expected
    assert(
      ["completed", "partial"].includes(compoundJson.status),
      `Unexpected status: ${compoundJson.status}`
    );
    assert(compoundJson.executionResult.comparison, "Expected comparison matrix");
    assert(compoundJson.executionResult.savedListing, "Expected savedListing");
    assert(compoundJson.executionResult.focusedListing, "Expected focusedListing");
    assert.strictEqual(
      compoundJson.executionResult.savedListing.title,
      "Madikeri Heritage Veranda"
    );

    // Verify savedListing actually exists in MongoDB for traveler@gramastay.in
    const travDoc = await User.findOne({ email: "traveler@gramastay.in" }).lean();
    assert(
      travDoc.savedListings.some(
        (id) => String(id) === String(compoundJson.executionResult.savedListing._id)
      ),
      "Saved listing not persisted in MongoDB"
    );

    // Clean up saved test entry on traveler
    await User.findByIdAndUpdate(travDoc._id, {
      $pull: { savedListings: compoundJson.executionResult.savedListing._id },
    });

    // 2. Partial execution when guest runs multi-action workflow requiring auth on SAVE_PROPERTY
    const guestCompoundRes = await fetch(`${baseUrl}/api/intent/execute`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ prompt: compoundPrompt }),
    });
    const guestCompoundJson = await guestCompoundRes.json();
    createdLogIds.push(guestCompoundJson.logId);
    assert.strictEqual(guestCompoundJson.status, "partial");
    assert(
      guestCompoundJson.executionResult.comparison,
      "Comparison from earlier steps should still be preserved when SAVE_PROPERTY is blocked"
    );
    assert(
      guestCompoundJson.errors.some((e) => e.code === "UNAUTHENTICATED"),
      "Expected UNAUTHENTICATED error on guest SAVE_PROPERTY"
    );

    // 3. Conversational multi-turn context across session
    const turn1 = await fetch(`${baseUrl}/api/intent/execute`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: travelerCookie },
      body: JSON.stringify({
        prompt: "Find stays in Chikmagalur under ₹3000",
        resetContext: true,
      }),
    });
    const turn1Json = await turn1.json();
    createdLogIds.push(turn1Json.logId);
    const turn1Cookie = extractSessionCookie(turn1) || travelerCookie;
    assert.strictEqual(turn1Json.status, "completed");

    const turn2 = await fetch(`${baseUrl}/api/intent/execute`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: turn1Cookie },
      body: JSON.stringify({
        prompt: "Compare the two cheapest ones from that list",
      }),
    });
    const turn2Json = await turn2.json();
    createdLogIds.push(turn2Json.logId);
    assert.strictEqual(turn2Json.status, "completed");
    assert(turn2Json.executionResult.comparison);
    assert.strictEqual(turn2Json.executionResult.comparison.listings.length, 2);
    assert.strictEqual(
      turn2Json.executionResult.comparison.listings[0].location,
      "Chikmagalur"
    );

    // 4. Existing Step 4-5 tests: partial match honesty
    const partialRes = await fetch(`${baseUrl}/api/intent/execute`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        prompt: "Compare three homestays in Coorg under ₹1,500.",
        resetContext: true,
      }),
    });
    const partialJson = await partialRes.json();
    createdLogIds.push(partialJson.logId);
    assert.strictEqual(partialJson.status, "partial");
    assert.strictEqual(partialJson.verification.status, "partial_match");

    // 5. Unknown destination recovery
    const unknownDestRes = await fetch(`${baseUrl}/api/intent/execute`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        prompt: "Find homestays in Atlantis under ₹2000",
      }),
    });
    const unknownDestJson = await unknownDestRes.json();
    createdLogIds.push(unknownDestJson.logId);
    assert.strictEqual(unknownDestJson.status, "failed");
    assert.strictEqual(unknownDestJson.errors[0].code, "UNKNOWN_DESTINATION");
    assert(unknownDestJson.executionResult.recoveryActions.length > 0);

    // 6. Clarification request
    const clarifyRes = await fetch(`${baseUrl}/api/intent/execute`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ prompt: "Find stays", resetContext: true }),
    });
    const clarifyJson = await clarifyRes.json();
    createdLogIds.push(clarifyJson.logId);
    assert.strictEqual(clarifyJson.status, "requires_clarification");

    // 7. Owner diagnostic + destructive delete confirmation flow
    const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "host@gramastay.in",
        password: "Host@1234",
      }),
    });
    const hostCookie = extractSessionCookie(loginRes);

    const diagRes = await fetch(`${baseUrl}/api/intent/execute`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: hostCookie },
      body: JSON.stringify({ prompt: "Find why my listing is not appearing." }),
    });
    const diagJson = await diagRes.json();
    createdLogIds.push(diagJson.logId);
    assert.strictEqual(diagJson.intentType, "DIAGNOSE_LISTING");
    assert.strictEqual(diagJson.status, "completed");

    const createRes = await fetch(`${baseUrl}/api/listings`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: hostCookie },
      body: JSON.stringify({
        title: "Temp Intent Delete Stay",
        description: "Temporary listing for delete confirmation test",
        price: 1500,
        location: "Coorg",
        country: "India",
      }),
    });
    tempListingId = (await createRes.json()).listing._id;

    const delNoConfirm = await fetch(`${baseUrl}/api/intent/execute`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: hostCookie },
      body: JSON.stringify({
        prompt: `Delete listing "Temp Intent Delete Stay"`,
      }),
    });
    const delNoConfirmJson = await delNoConfirm.json();
    createdLogIds.push(delNoConfirmJson.logId);
    assert.strictEqual(delNoConfirmJson.status, "requires_clarification");
    assert.strictEqual(
      delNoConfirmJson.executionResult.layoutMode,
      "confirmation_required"
    );

    const delConfirmed = await fetch(`${baseUrl}/api/intent/execute`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: hostCookie },
      body: JSON.stringify({
        prompt: `Delete listing "Temp Intent Delete Stay"`,
        confirmed: true,
        listingId: tempListingId,
      }),
    });
    const delConfirmedJson = await delConfirmed.json();
    createdLogIds.push(delConfirmedJson.logId);
    assert.strictEqual(delConfirmedJson.status, "completed");
    assert.strictEqual(await Listing.findById(tempListingId), null);
    tempListingId = null;

    // 8. History & SSR pages
    const histApiRes = await fetch(`${baseUrl}/api/intent/history`, {
      headers: { Cookie: hostCookie },
    });
    assert.strictEqual(histApiRes.status, 200);
    const histApiJson = await histApiRes.json();
    assert(histApiJson.count >= 2);

    const coorgListings = await Listing.find({ location: "Coorg", price: { $lte: 2000 } })
      .limit(3)
      .lean();
    const compareIds = coorgListings.map((l) => l._id).join(",");

    const intentPage = await fetch(
      `${baseUrl}/intent?q=${encodeURIComponent("Compare three properties in Chikmagalur.")}`
    );
    assert.strictEqual(intentPage.status, 200);
    assert((await intentPage.text()).includes("initialExecutionData"));

    const comparePage = await fetch(`${baseUrl}/compare?ids=${encodeURIComponent(compareIds)}`);
    assert.strictEqual(comparePage.status, 200);
    assert((await comparePage.text()).includes("Key Observed Differences"));

    const historyPage = await fetch(`${baseUrl}/history`, {
      headers: { Cookie: hostCookie },
    });
    assert.strictEqual(historyPage.status, 200);

    console.log("ALL STEP 4 & STEP 5 VERIFICATIONS PASSED", {
      compoundParserSource: compoundJson.parserSource,
      compoundActions: compoundJson.actions.map((a) => a.action),
      llmModel: compoundJson.llmInfo?.model || null,
    });
  } finally {
    if (tempListingId) {
      await Listing.findByIdAndDelete(tempListingId);
    }
    if (createdLogIds.length) {
      await IntentLog.deleteMany({ _id: { $in: createdLogIds } });
    }
    await IntentLog.deleteMany({
      rawPrompt: "Compare three properties in Chikmagalur.",
    });
    await new Promise((resolve) => server.close(resolve));
    if (app.sessionStore) await app.sessionStore.close();
    await mongoose.connection.close();
  }
}

run().catch((err) => {
  console.error("STEP 4 & 5 VERIFICATION FAILED:", err);
  process.exit(1);
});
