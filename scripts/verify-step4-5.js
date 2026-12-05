const assert = require("assert");
const mongoose = require("mongoose");
const app = require("../app");
const { connectDB } = require("../config/db");
const Listing = require("../models/listing");
const User = require("../models/user");
const IntentLog = require("../models/intentLog");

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
    // 1. Parse + Execute full comparison workflow (Coorg, 3 homestays, 2 people, <= 2000, wifi + parking)
    const complexPrompt =
      "Find three homestays in Coorg for two people, under ₹2,000 per night, with Wi-Fi and parking. Compare them based on price and facilities.";

    const parseRes = await fetch(`${baseUrl}/api/intent/parse`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ prompt: complexPrompt }),
    });
    assert.strictEqual(parseRes.status, 200);
    const parseJson = await parseRes.json();
    assert.strictEqual(parseJson.ok, true);
    assert.strictEqual(parseJson.parsed.intentType, "COMPARE_PROPERTIES");
    assert.strictEqual(parseJson.parsed.params.location, "Coorg");
    assert.strictEqual(parseJson.parsed.params.maxPrice, 2000);
    assert.strictEqual(parseJson.parsed.params.guests, 2);
    assert.strictEqual(parseJson.parsed.params.limit, 3);
    assert(parseJson.workflowPlan.length >= 4);

    const execRes = await fetch(`${baseUrl}/api/intent/execute`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ prompt: complexPrompt }),
    });
    assert.strictEqual(execRes.status, 200);
    const execJson = await execRes.json();
    createdLogIds.push(execJson.logId);
    assert.strictEqual(execJson.status, "completed");
    assert.strictEqual(execJson.verification.verified, true);
    assert.strictEqual(execJson.executionResult.layoutMode, "comparison");
    assert.strictEqual(execJson.executionResult.matchedCount, 3);
    assert(execJson.executionResult.comparison.differences.length > 0);

    // 2. Partial match honesty check (request 3 in Coorg under 1500 -> only 1 matches)
    const partialRes = await fetch(`${baseUrl}/api/intent/execute`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        prompt: "Compare three homestays in Coorg under ₹1,500.",
      }),
    });
    const partialJson = await partialRes.json();
    createdLogIds.push(partialJson.logId);
    assert.strictEqual(partialJson.status, "partial");
    assert.strictEqual(partialJson.verification.status, "partial_match");
    assert(partialJson.executionResult.summary.includes("only"));

    // 3. Unknown destination failure + recovery suggestions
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

    // 4. Clarification request on underspecified prompt
    const clarifyRes = await fetch(`${baseUrl}/api/intent/execute`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ prompt: "Find stays" }),
    });
    const clarifyJson = await clarifyRes.json();
    createdLogIds.push(clarifyJson.logId);
    assert.strictEqual(clarifyJson.status, "requires_clarification");

    // 5. Unauthenticated saved request blocked cleanly
    const unauthSavedRes = await fetch(`${baseUrl}/api/intent/execute`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ prompt: "Show my saved properties." }),
    });
    const unauthSavedJson = await unauthSavedRes.json();
    createdLogIds.push(unauthSavedJson.logId);
    assert.strictEqual(unauthSavedJson.status, "failed");
    assert.strictEqual(unauthSavedJson.errors[0].code, "UNAUTHENTICATED");

    // 6. Owner diagnostic + destructive confirmation safety flow
    const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "host@gramastay.in",
        password: "Host@1234",
      }),
    });
    const hostCookie = extractSessionCookie(loginRes);

    // Diagnose owner listings
    const diagRes = await fetch(`${baseUrl}/api/intent/execute`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: hostCookie },
      body: JSON.stringify({ prompt: "Find why my listing is not appearing." }),
    });
    const diagJson = await diagRes.json();
    createdLogIds.push(diagJson.logId);
    assert.strictEqual(diagJson.intentType, "DIAGNOSE_LISTING");
    assert.strictEqual(diagJson.status, "completed");
    assert(diagJson.executionResult.diagnostics.length > 0);

    // Create temp listing to test explicit confirmation on DELETE_LISTING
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

    // Delete without confirmation -> requires_clarification / confirmation_required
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
    assert(await Listing.findById(tempListingId), "Listing must NOT be deleted before confirmation");

    // Delete WITH confirmation -> succeeds & removes record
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

    // 7. History API
    const histApiRes = await fetch(`${baseUrl}/api/intent/history`, {
      headers: { Cookie: hostCookie },
    });
    assert.strictEqual(histApiRes.status, 200);
    const histApiJson = await histApiRes.json();
    assert.strictEqual(histApiJson.ok, true);
    assert(histApiJson.count >= 2);

    // 8. Step 5 SSR pages: /intent, /compare, /history
    const coorgListings = await Listing.find({ location: "Coorg", price: { $lte: 2000 } })
      .limit(3)
      .lean();
    const compareIds = coorgListings.map((l) => l._id).join(",");

    const intentPage = await fetch(
      `${baseUrl}/intent?q=${encodeURIComponent("Compare three properties in Chikmagalur.")}`
    );
    assert.strictEqual(intentPage.status, 200);
    const intentHtml = await intentPage.text();
    assert(intentHtml.includes("Intent Workspace"));
    assert(intentHtml.includes("initialExecutionData"));

    const comparePage = await fetch(`${baseUrl}/compare?ids=${encodeURIComponent(compareIds)}`);
    assert.strictEqual(comparePage.status, 200);
    const compareHtml = await comparePage.text();
    assert(compareHtml.includes("Key Observed Differences"));
    assert(compareHtml.includes(coorgListings[0].title));

    const historyPage = await fetch(`${baseUrl}/history`, {
      headers: { Cookie: hostCookie },
    });
    assert.strictEqual(historyPage.status, 200);
    const historyHtml = await historyPage.text();
    assert(historyHtml.includes("Execution &amp; Action History"));

    console.log("ALL STEP 4 & STEP 5 VERIFICATIONS PASSED");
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
