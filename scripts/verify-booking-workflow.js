const assert = require("assert");
const mongoose = require("mongoose");
const app = require("../app");
const { connectDB } = require("../config/db");
const Listing = require("../models/listing");
const User = require("../models/user");
const Booking = require("../models/booking");
const IntentLog = require("../models/intentLog");
const {
  getTodayInTimezone,
  addDaysISO,
  resolveNaturalDates,
} = require("../utils/dateUtils");
const { parseIntent } = require("../services/intentParser");
const { executeWorkflow } = require("../services/workflowExecutor");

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
  const createdBookingIds = [];
  let originalSavedListings = null;
  let travelerDoc = null;

  try {
    // ------------------------------------------------------------------
    // 1. Date extraction & validation unit tests (Asia/Kolkata)
    // ------------------------------------------------------------------
    const fixedNow = new Date("2026-12-05T04:30:00.000Z"); // 10:00 AM IST on 2026-12-05
    const fixedDates = resolveNaturalDates(
      "Save the selected homestay, check in today, check out tomorrow, and book it.",
      fixedNow
    );
    assert.strictEqual(fixedDates.todayISO, "2026-12-05");
    assert.strictEqual(fixedDates.valid, true);
    assert.strictEqual(fixedDates.checkIn, "2026-12-05");
    assert.strictEqual(fixedDates.checkOut, "2026-12-06");
    assert.strictEqual(fixedDates.nights, 1);

    const missingOut = resolveNaturalDates("Book a stay in Coorg, check in today", fixedNow);
    assert.strictEqual(missingOut.valid, false);
    assert.strictEqual(missingOut.errorCode, "MISSING_CHECK_OUT_DATE");

    const invalidCal = resolveNaturalDates(
      "Book a stay, check in 2026-02-30, check out 2026-03-02",
      fixedNow
    );
    assert.strictEqual(invalidCal.valid, false);
    assert.strictEqual(invalidCal.errorCode, "INVALID_CHECK_IN_DATE");

    const reversedOrder = resolveNaturalDates(
      "Book a stay, check in 2026-12-08, check out 2026-12-06",
      fixedNow
    );
    assert.strictEqual(reversedOrder.valid, false);
    assert.strictEqual(reversedOrder.errorCode, "INVALID_DATE_ORDER");

    const pastDate = resolveNaturalDates(
      "Book a stay, check in 2026-12-04, check out 2026-12-05",
      fixedNow
    );
    assert.strictEqual(pastDate.valid, false);
    assert.strictEqual(pastDate.errorCode, "PAST_CHECK_IN_DATE");

    // ------------------------------------------------------------------
    // 2. Authenticate traveler & snapshot savedListings for cleanup
    // ------------------------------------------------------------------
    travelerDoc = await User.findOne({ email: "traveler@gramastay.in" });
    assert(travelerDoc, "Seeded traveler user must exist");
    originalSavedListings = [...(travelerDoc.savedListings || [])];

    // Ensure clean baseline if any previous interrupted run left behind bookings for today/tomorrow
    const cleanupToday = getTodayInTimezone(new Date(), "Asia/Kolkata");
    const cleanupTomorrow = addDaysISO(cleanupToday, 1);
    await Booking.deleteMany({
      user: travelerDoc._id,
      checkIn: cleanupToday,
      checkOut: cleanupTomorrow,
    });

    const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "traveler@gramastay.in",
        password: "Traveler@1234",
      }),
    });
    assert.strictEqual(loginRes.status, 200);
    const travelerCookie = extractSessionCookie(loginRes);

    // ------------------------------------------------------------------
    // 3. Parse exact prompt & verify parameters + multi-step plan
    // ------------------------------------------------------------------
    const exactPrompt =
      "Find three homestays in Coorg for two people, under ₹2,000 per night, with Wi-Fi and parking. Compare them based on price and facilities. Save the selected homestay, check in today, check out tomorrow, and book it.";

    const expectedToday = getTodayInTimezone(new Date(), "Asia/Kolkata");
    const expectedTomorrow = addDaysISO(expectedToday, 1);

    const parsedPlan = await parseIntent(exactPrompt, null, {
      forceDeterministic: true,
    });
    assert.strictEqual(parsedPlan.params.location, "Coorg");
    assert.strictEqual(parsedPlan.params.guests, 2);
    assert.strictEqual(parsedPlan.params.maxPricePerNight, 2000);
    assert.strictEqual(parsedPlan.params.checkIn, expectedToday);
    assert.strictEqual(parsedPlan.params.checkOut, expectedTomorrow);
    assert(
      Array.isArray(parsedPlan.params.amenities) &&
        parsedPlan.params.amenities.includes("wifi") &&
        parsedPlan.params.amenities.includes("parking"),
      `Expected wifi & parking amenities, got ${JSON.stringify(parsedPlan.params.amenities)}`
    );

    const plannedActions = parsedPlan.actions.map((a) => a.action);
    for (const requiredAction of [
      "SEARCH_LISTINGS",
      "CHECK_AVAILABILITY",
      "COMPARE_PROPERTIES",
      "SAVE_PROPERTY",
      "SHOW_BOOKING_SUMMARY",
      "BOOK_STAY",
    ]) {
      assert(
        plannedActions.includes(requiredAction),
        `Planned actions missing ${requiredAction}: ${JSON.stringify(plannedActions)}`
      );
    }

    const availStepPlan = parsedPlan.actions.find((a) => a.action === "CHECK_AVAILABILITY");
    const bookStepPlan = parsedPlan.actions.find((a) => a.action === "BOOK_STAY");
    assert.strictEqual(availStepPlan.parameters.checkIn, expectedToday);
    assert.strictEqual(availStepPlan.parameters.checkOut, expectedTomorrow);
    assert.strictEqual(bookStepPlan.parameters.checkIn, expectedToday);
    assert.strictEqual(bookStepPlan.parameters.checkOut, expectedTomorrow);
    assert.strictEqual(bookStepPlan.parameters.guests, 2);

    // ------------------------------------------------------------------
    // 4. Execute exact prompt WITHOUT explicit listing selection
    // ------------------------------------------------------------------
    const initialExecRes = await fetch(`${baseUrl}/api/intent/execute`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: travelerCookie },
      body: JSON.stringify({ prompt: exactPrompt, resetContext: true }),
    });
    assert.strictEqual(initialExecRes.status, 200);
    const initialExec = await initialExecRes.json();
    createdLogIds.push(initialExec.logId);

    assert.strictEqual(initialExec.extractedParams.location, "Coorg");
    assert.strictEqual(initialExec.extractedParams.guests, 2);
    assert.strictEqual(initialExec.extractedParams.maxPricePerNight, 2000);
    assert.strictEqual(initialExec.extractedParams.checkIn, expectedToday);
    assert.strictEqual(initialExec.extractedParams.checkOut, expectedTomorrow);

    assert(
      initialExec.executionResult.listings.length === 3,
      `Expected 3 matching stays, got ${initialExec.executionResult.listings.length}`
    );
    for (const stay of initialExec.executionResult.listings) {
      assert(stay.price <= 2000, `Stay ${stay.title} exceeds ₹2,000`);
      assert(stay.maxGuests >= 2, `Stay ${stay.title} cannot host 2 guests`);
      assert(stay.amenities.includes("wifi"), `Stay ${stay.title} missing wifi`);
      assert(stay.amenities.includes("parking"), `Stay ${stay.title} missing parking`);
    }

    assert(initialExec.executionResult.comparison, "Comparison matrix expected");
    assert.strictEqual(initialExec.executionResult.comparison.nights, 1);
    for (const col of initialExec.executionResult.comparison.listings) {
      assert.strictEqual(col.nights, 1);
      assert.strictEqual(col.totalPrice, col.price);
    }

    // Must NOT auto-save or auto-book an unselected listing
    assert(
      !initialExec.executionResult.savedListing,
      "Should not blindly save a listing when user has not selected one"
    );
    assert(
      initialExec.executionResult.selectionPrompt?.recommendedId,
      "Expected recommendation asking user which homestay to select"
    );
    assert.strictEqual(
      initialExec.executionResult.layoutMode,
      "selection_required"
    );
    assert(
      !initialExec.executionResult.bookingRecord,
      "Must not create a booking without selection & confirmation"
    );

    // Choose the recommended stay from returned matches
    const recommendedId = String(
      initialExec.executionResult.selectionPrompt.recommendedId
    );
    const targetStay =
      initialExec.executionResult.listings.find(
        (l) => String(l._id) === recommendedId
      ) || initialExec.executionResult.listings[0];
    const selectedListingId = String(targetStay._id);

    // ------------------------------------------------------------------
    // 5. Execute WITH selectedListingId (NO confirmation yet)
    // ------------------------------------------------------------------
    const summaryExecRes = await fetch(`${baseUrl}/api/intent/execute`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: travelerCookie },
      body: JSON.stringify({
        prompt: exactPrompt,
        selectedListingId,
        confirmed: false,
      }),
    });
    assert.strictEqual(summaryExecRes.status, 200);
    const summaryExec = await summaryExecRes.json();
    createdLogIds.push(summaryExec.logId);

    assert(summaryExec.executionResult.savedListing, "Selected stay must be saved");
    assert.strictEqual(
      String(summaryExec.executionResult.savedListing._id),
      selectedListingId
    );
    const userAfterSave = await User.findById(travelerDoc._id).lean();
    assert(
      userAfterSave.savedListings.some((id) => String(id) === selectedListingId),
      "Selected listing must persist in User.savedListings"
    );

    const summary = summaryExec.executionResult.bookingSummary;
    assert(
      summary,
      `SHOW_BOOKING_SUMMARY must return bookingSummary; steps=${JSON.stringify(
        summaryExec.workflowSteps
      )}`
    );
    assert.strictEqual(String(summary.listingId), selectedListingId);
    assert.strictEqual(summary.checkIn, expectedToday);
    assert.strictEqual(summary.checkOut, expectedTomorrow);
    assert.strictEqual(summary.nights, 1);
    assert.strictEqual(summary.guests, 2);
    assert.strictEqual(summary.totalPrice, targetStay.price * 1);

    assert.strictEqual(
      summaryExec.executionResult.confirmationRequired,
      true
    );
    assert.strictEqual(
      summaryExec.executionResult.layoutMode,
      "booking_confirmation_required"
    );

    const unconfirmedBookings = await Booking.countDocuments({
      listing: selectedListingId,
      checkIn: expectedToday,
      checkOut: expectedTomorrow,
      status: "confirmed",
    });
    assert.strictEqual(
      unconfirmedBookings,
      0,
      "Booking must NOT exist in DB prior to confirmation"
    );

    // ------------------------------------------------------------------
    // 6. Execute WITH selectedListingId AND confirmed: true
    // ------------------------------------------------------------------
    const confirmedExecRes = await fetch(`${baseUrl}/api/intent/execute`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: travelerCookie },
      body: JSON.stringify({
        prompt: exactPrompt,
        selectedListingId,
        confirmed: true,
      }),
    });
    assert.strictEqual(confirmedExecRes.status, 200);
    const confirmedExec = await confirmedExecRes.json();
    createdLogIds.push(confirmedExec.logId);
    const bookingRec = confirmedExec.executionResult?.bookingRecord;
    if (bookingRec?.bookingId) {
      createdBookingIds.push(bookingRec.bookingId);
    }

    assert.strictEqual(confirmedExec.status, "completed");
    assert.strictEqual(confirmedExec.verification.verified, true);
    assert(bookingRec && bookingRec.bookingId, "Confirmed bookingRecord must exist");

    const dbBooking = await Booking.findById(bookingRec.bookingId).lean();
    assert(dbBooking, "Confirmed Booking document must exist in MongoDB");
    assert.strictEqual(dbBooking.status, "confirmed");
    assert.strictEqual(String(dbBooking.listing), selectedListingId);
    assert.strictEqual(dbBooking.checkIn, expectedToday);
    assert.strictEqual(dbBooking.checkOut, expectedTomorrow);
    assert.strictEqual(dbBooking.guests, 2);
    assert.strictEqual(dbBooking.totalPrice, targetStay.price);

    // ------------------------------------------------------------------
    // 7. Overlapping date / unavailable stay verification
    // ------------------------------------------------------------------
    const overlapCheckPlan = await parseIntent(
      `Check availability and book ${targetStay.title} for 2 guests, check in today, check out tomorrow`,
      null,
      { forceDeterministic: true, selectedListingId }
    );
    const overlapExec = await executeWorkflow({
      parsedIntent: overlapCheckPlan,
      rawPrompt: `Book ${targetStay.title} for today to tomorrow`,
      user: travelerDoc,
      sessionId: "verify-overlap",
      confirmed: true,
    });
    createdLogIds.push(overlapExec.logId);

    assert(
      ["failed", "partial"].includes(overlapExec.status),
      `Expected failed or partial status on overlap, got ${overlapExec.status}`
    );
    assert(
      overlapExec.errors.some(
        (e) =>
          e.code === "STAY_UNAVAILABLE" ||
          e.code === "NO_STAYS_AVAILABLE_FOR_DATES"
      ),
      `Unavailable stay attempt must report availability error, got: ${JSON.stringify(
        overlapExec.errors
      )}`
    );
    assert(
      !overlapExec.executionResult.bookingRecord,
      "Unavailable stay must NOT create a duplicate booking"
    );
    const totalSameRangeBookings = await Booking.countDocuments({
      listing: selectedListingId,
      checkIn: expectedToday,
      checkOut: expectedTomorrow,
      status: "confirmed",
    });
    assert.strictEqual(totalSameRangeBookings, 1);

    // ------------------------------------------------------------------
    // 8. Execution-level missing & invalid dates + unsupported action
    // ------------------------------------------------------------------
    const missingDateExecRes = await fetch(`${baseUrl}/api/intent/execute`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: travelerCookie },
      body: JSON.stringify({
        prompt: "Find homestays in Coorg, check in today and book it",
        selectedListingId,
        confirmed: true,
        forceDeterministic: true,
      }),
    });
    assert.strictEqual(missingDateExecRes.status, 200);
    const missingDateExec = await missingDateExecRes.json();
    createdLogIds.push(missingDateExec.logId);
    assert.strictEqual(missingDateExec.status, "requires_clarification");
    assert(
      missingDateExec.errors.some(
        (e) =>
          e.code === "MISSING_CHECK_OUT_DATE" &&
          /check-out/i.test(e.message || "")
      )
    );

    const invalidDateExecRes = await fetch(`${baseUrl}/api/intent/execute`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: travelerCookie },
      body: JSON.stringify({
        prompt: `Book ${targetStay.title}, check in 2026-12-10, check out 2026-12-08`,
        selectedListingId,
        confirmed: true,
        forceDeterministic: true,
      }),
    });
    assert.strictEqual(invalidDateExecRes.status, 200);
    const invalidDateExec = await invalidDateExecRes.json();
    createdLogIds.push(invalidDateExec.logId);
    assert.strictEqual(invalidDateExec.status, "requires_clarification");
    assert(
      invalidDateExec.errors.some(
        (e) =>
          e.code === "INVALID_DATE_ORDER" &&
          /strictly after/i.test(e.message || "")
      )
    );

    const unsupportedRes = await fetch(`${baseUrl}/api/intent/execute`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: travelerCookie },
      body: JSON.stringify({
        prompt: "Book a flight ticket to Bangalore and order pizza",
        forceDeterministic: true,
      }),
    });
    assert.strictEqual(unsupportedRes.status, 200);
    const unsupportedExec = await unsupportedRes.json();
    createdLogIds.push(unsupportedExec.logId);
    assert(
      unsupportedExec.workflowSteps.some((s) => s.status === "unavailable"),
      `Unsupported prompt should mark workflow step as 'unavailable', got: ${JSON.stringify(
        unsupportedExec.workflowSteps
      )}`
    );

    console.log("ALL BOOKING WORKFLOW VERIFICATIONS PASSED", {
      extractedToday: expectedToday,
      extractedTomorrow: expectedTomorrow,
      matchedCount: initialExec.executionResult.listings.length,
      selectedStay: targetStay.title,
      confirmedReference: dbBooking.referenceCode,
      unsupportedStatus: unsupportedExec.workflowSteps.map((s) => s.status),
    });
  } finally {
    if (createdBookingIds.length) {
      await Booking.deleteMany({ _id: { $in: createdBookingIds } });
    }
    if (travelerDoc && originalSavedListings) {
      await User.findByIdAndUpdate(travelerDoc._id, {
        $set: { savedListings: originalSavedListings },
      });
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
  console.error("BOOKING WORKFLOW VERIFICATION FAILED:", err);
  process.exit(1);
});
