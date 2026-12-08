const assert = require("assert");
const fs = require("fs");
const path = require("path");
const mongoose = require("mongoose");
const app = require("../app");
const { connectDB } = require("../config/db");
const envCfg = require("../config/env");
const Listing = require("../models/listing");
const User = require("../models/user");
const Booking = require("../models/booking");
const PaymentTransaction = require("../models/payment");
const IntentLog = require("../models/intentLog");
const { parseIntent } = require("../services/intentParser");
const { getTodayInTimezone, addDaysISO } = require("../utils/dateUtils");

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
  const createdTxIds = [];

  try {
    // ------------------------------------------------------------------
    // 1. Verify complete removal of Gemini & OpenAI API key config
    // ------------------------------------------------------------------
    assert.strictEqual(envCfg.GEMINI_API_KEY, undefined);
    assert.strictEqual(envCfg.OPENAI_API_KEY, undefined);
    assert.strictEqual(envCfg.LLM_MODEL, undefined);
    const parserSrc = fs.readFileSync(
      path.join(__dirname, "..", "services", "intentParser.js"),
      "utf8"
    );
    assert(!/GEMINI|OPENAI|generativelanguage\.googleapis\.com/i.test(parserSrc),
      "External AI API references must be completely removed from intentParser.js"
    );

    // ------------------------------------------------------------------
    // 2. Local Vector RAG tests (policies, FAQs, property details)
    // ------------------------------------------------------------------
    const policyRes = await fetch(`${baseUrl}/api/intent/execute`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        prompt: "What is your cancellation and refund policy?",
        resetContext: true,
      }),
    });
    assert.strictEqual(policyRes.status, 200);
    const policyJson = await policyRes.json();
    createdLogIds.push(policyJson.logId);
    assert.strictEqual(policyJson.parserSource, "local_rag");
    assert.strictEqual(policyJson.intentType, "RETRIEVE_KNOWLEDGE");
    assert(policyJson.executionResult.ragAnswer?.answer.includes("48 hours"));

    const ragStayRes = await fetch(`${baseUrl}/api/intent/execute`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        prompt: "Which Coorg stay talks about coffee estate and homemade breakfast?",
        resetContext: true,
      }),
    });
    const ragStayJson = await ragStayRes.json();
    createdLogIds.push(ragStayJson.logId);
    assert.strictEqual(ragStayJson.parserSource, "local_rag");
    assert(ragStayJson.executionResult.ragAnswer?.sources.length >= 1);

    // ------------------------------------------------------------------
    // 3. Unauthenticated navigation redirect + destination preservation
    // ------------------------------------------------------------------
    const guestSavedNav = await fetch(`${baseUrl}/api/intent/execute`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ prompt: "Open saved details", resetContext: true }),
    });
    const guestSavedJson = await guestSavedNav.json();
    createdLogIds.push(guestSavedJson.logId);
    assert.strictEqual(guestSavedJson.parserSource, "local_nlp");
    assert.strictEqual(guestSavedJson.executionResult.redirectTo, "/login?next=%2Fsaved");
    assert.strictEqual(guestSavedJson.executionResult.intendedDestination, "/saved");

    const unauthPayPage = await fetch(`${baseUrl}/payment`, { redirect: "manual" });
    assert.strictEqual(unauthPayPage.status, 302);
    assert(unauthPayPage.headers.get("location").includes("/login"));

    const unauthOrderRes = await fetch(`${baseUrl}/api/payments/create-order`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ bookingId: new mongoose.Types.ObjectId() }),
    });
    assert.strictEqual(unauthOrderRes.status, 401);

    // Sign in as traveler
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

    // Sign in as host (for isolation checks)
    const hostLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "host@gramastay.in",
        password: "Host@1234",
      }),
    });
    const hostCookie = extractSessionCookie(hostLogin);

    // ------------------------------------------------------------------
    // 4. Natural-language navigation commands & variations
    // ------------------------------------------------------------------
    const navAssertions = [
      ["Open saved details.", "/saved"],
      ["Show my favourites.", "/saved"],
      ["Take me to saved.", "/saved"],
      ["I want to see my saved properties.", "/saved"],
      ["Can you open my favourites?", "/saved"],
      ["Navigate to the saved page.", "/saved"],
      ["Open booking history.", "/history"],
      ["Show my previous searches.", "/history"],
      ["Open my bookings.", "/bookings"],
      ["Show my profile.", "/profile"],
      ["Open my account.", "/profile"],
      ["Take me to home.", "/"],
      ["Explore available stays.", "/listings"],
    ];

    for (const [cmd, expectedUrl] of navAssertions) {
      const r = await fetch(`${baseUrl}/api/intent/execute`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: travelerCookie },
        body: JSON.stringify({ prompt: cmd, resetContext: true }),
      });
      const j = await r.json();
      createdLogIds.push(j.logId);
      assert.strictEqual(
        j.executionResult.redirectTo,
        expectedUrl,
        `Navigation failed for "${cmd}": got ${j.executionResult.redirectTo}`
      );
    }

    // Search command in Intent Workspace
    const searchRes = await fetch(`${baseUrl}/api/intent/execute`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: travelerCookie },
      body: JSON.stringify({
        prompt: "Find stays in Coorg under 2000.",
        resetContext: true,
      }),
    });
    const searchJson = await searchRes.json();
    createdLogIds.push(searchJson.logId);
    assert.strictEqual(searchJson.status, "completed");
    assert(!searchJson.executionResult.redirectTo);
    assert(searchJson.executionResult.listings.length >= 3);

    // Compare selected stays after search context
    const compareCmdRes = await fetch(`${baseUrl}/api/intent/execute`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: travelerCookie },
      body: JSON.stringify({ prompt: "Compare selected stays." }),
    });
    const compareCmdJson = await compareCmdRes.json();
    createdLogIds.push(compareCmdJson.logId);
    assert(
      compareCmdJson.executionResult.redirectTo?.startsWith("/compare"),
      "Compare command should redirect to /compare"
    );

    // Verify redesigned Home page, cleaned categories, Activity removal, Promo & Auth modals
    const homePageRes = await fetch(`${baseUrl}/`);
    assert.strictEqual(homePageRes.status, 200);
    const homeHtml = await homePageRes.text();
    assert(homeHtml.includes('id="homeWhereInput"'));
    assert(homeHtml.includes('id="homeCheckIn"'));
    assert(homeHtml.includes('id="homeCheckOut"'));
    assert(homeHtml.includes('id="homeGuestsInput"'));
    assert(homeHtml.includes("Become a Host"));
    assert(!/>Activity</i.test(homeHtml), "Activity link must be removed from navbar");
    assert(!/>Experiences</i.test(homeHtml), "Experiences link must be absent from navbar");

    // Category strip must contain ONLY supported accommodation categories
    const catStripStart = homeHtml.indexOf('id="homeCategoryStrip"');
    const catStripEnd = homeHtml.indexOf("</nav>", catStripStart);
    const catStripHtml = homeHtml.slice(catStripStart, catStripEnd);
    for (const expectedCat of ["All Stays", "Homestays", "Villas", "Heritage", "Eco-Lodges"]) {
      assert(catStripHtml.includes(expectedCat), `Expected category missing: ${expectedCat}`);
    }
    for (const removedCat of ["Mountains", "Countryside", "Farms", "Cabins", "Cottages", "Nature stays", "Treehouses", "Pet-friendly"]) {
      assert(!catStripHtml.includes(removedCat), `Unsupported category must be removed: ${removedCat}`);
    }

    // Reusable Promotional, Login & Register modals rendered
    assert(homeHtml.includes('id="gsPromoModal"'));
    assert(homeHtml.includes("Discover Your Next Getaway"));
    assert(homeHtml.includes('id="gsLoginModal"'));
    assert(homeHtml.includes("Welcome to GramaStay"));
    assert(homeHtml.includes('id="gsRegisterModal"'));
    assert(!homeHtml.includes("Forgot Password"), "Non-functional Forgot Password link must not be shown");

    // Inline category filtering API checks (Villas, Homestays, combined location + dates)
    const villaApi = await (await fetch(`${baseUrl}/api/listings?propertyType=villa`)).json();
    assert(villaApi.ok && villaApi.listings.length === 1);
    assert(villaApi.listings.every((l) => l.propertyType === "villa"));

    const homestayApi = await (await fetch(`${baseUrl}/api/listings?propertyType=homestay&location=Coorg`)).json();
    assert(homestayApi.ok && homestayApi.listings.length >= 3);
    assert(homestayApi.listings.every((l) => l.propertyType === "homestay" && l.location === "Coorg"));

    const homeToday = getTodayInTimezone(new Date(), "Asia/Kolkata");
    const homeTomorrow = addDaysISO(homeToday, 1);
    const homeSearchRes = await fetch(
      `${baseUrl}/listings?location=Coorg&checkIn=${homeToday}&checkOut=${homeTomorrow}&guests=2`
    );
    assert.strictEqual(homeSearchRes.status, 200);
    const exploreCoorgHtml = await homeSearchRes.text();
    assert(exploreCoorgHtml.includes("Kodagu Coffee Estate Homestay"));
    assert(exploreCoorgHtml.includes('id="exploreCategoryStrip"'));

    // Property details Book Now & logged-out Save trigger
    const sampleStay = homestayApi.listings[0];
    const showStayRes = await fetch(`${baseUrl}/listings/${sampleStay._id}`);
    assert.strictEqual(showStayRes.status, 200);
    const showStayHtml = await showStayRes.text();
    assert(showStayHtml.includes('id="showBookNowBtn"'));
    assert(showStayHtml.includes(`data-auth-save="${sampleStay._id}"`));

    // Auth modal backend login error & savedIds response check
    const badLoginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "traveler@gramastay.in", password: "WrongPassword" }),
    });
    assert.strictEqual(badLoginRes.status, 401);
    const badLoginJson = await badLoginRes.json();
    assert.strictEqual(badLoginJson.error.message, "Invalid email or password.");

    const okLoginCheck = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "traveler@gramastay.in", password: "Traveler@1234" }),
    });
    const okLoginJson = await okLoginCheck.json();
    assert(Array.isArray(okLoginJson.user.savedIds), "Login API must return savedIds array");

    // Ensure SSR pages return 200 for traveler
    for (const pagePath of ["/saved", "/bookings", "/profile", "/history", "/compare", "/listings"]) {
      const pRes = await fetch(`${baseUrl}${pagePath}`, {
        headers: { Cookie: travelerCookie },
      });
      assert.strictEqual(pRes.status, 200, `Expected 200 for ${pagePath}`);
    }

    // ------------------------------------------------------------------
    // 5. Checkout without pending booking + NL payment routing
    // ------------------------------------------------------------------
    const travelerUser = await User.findOne({ email: "traveler@gramastay.in" }).lean();
    // Temporarily clear any old pending_payment bookings for clean empty-checkout check
    await Booking.deleteMany({
      user: travelerUser._id,
      status: { $in: ["pending_payment", "payment_failed"] },
    });

    const emptyCheckoutRes = await fetch(`${baseUrl}/payment`, {
      headers: { Cookie: travelerCookie },
    });
    assert.strictEqual(emptyCheckoutRes.status, 200);
    const emptyCheckoutHtml = await emptyCheckoutRes.text();
    assert(emptyCheckoutHtml.includes("Select a stay before checkout"));

    const goPayNoStay = await fetch(`${baseUrl}/api/intent/execute`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: travelerCookie },
      body: JSON.stringify({ prompt: "Go to payment.", resetContext: true }),
    });
    const goPayNoStayJson = await goPayNoStay.json();
    createdLogIds.push(goPayNoStayJson.logId);
    assert.strictEqual(goPayNoStayJson.status, "requires_clarification");

    // Pick a target listing & future unique dates
    const targetStay = await Listing.findOne({ location: "Coorg", price: { $lte: 2000 } }).lean();
    assert(targetStay);
    const checkIn = addDaysISO(getTodayInTimezone(new Date(), "Asia/Kolkata"), 15);
    const checkOut = addDaysISO(checkIn, 2);

    // Natural-language payment with selected listing & dates -> navigates to /payment
    const proceedCheckout = await fetch(`${baseUrl}/api/intent/execute`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: travelerCookie },
      body: JSON.stringify({
        prompt: `Proceed to checkout check in ${checkIn} check out ${checkOut}`,
        selectedListingId: String(targetStay._id),
      }),
    });
    const proceedJson = await proceedCheckout.json();
    createdLogIds.push(proceedJson.logId);
    assert(
      proceedJson.executionResult.redirectTo?.startsWith(
        `/payment?listingId=${targetStay._id}`
      ),
      `Expected /payment checkout redirect, got ${proceedJson.executionResult.redirectTo}; full=${JSON.stringify(
        { parserSource: proceedJson.parserSource, intentType: proceedJson.intentType, steps: proceedJson.workflowSteps, errors: proceedJson.errors }
      )}`
    );

    // Opening that checkout URL renders booking summary & creates pending_payment booking
    const checkoutPageRes = await fetch(
      `${baseUrl}${proceedJson.executionResult.redirectTo}`,
      { headers: { Cookie: travelerCookie } }
    );
    assert.strictEqual(checkoutPageRes.status, 200);
    const checkoutHtml = await checkoutPageRes.text();
    assert(checkoutHtml.includes(targetStay.title));
    assert(checkoutHtml.includes("Taxes &amp; GST hospitality fee"));
    assert(checkoutHtml.includes("Razorpay Test Mode"));

    const pendingBooking = await Booking.findOne({
      user: travelerUser._id,
      listing: targetStay._id,
      checkIn,
      checkOut,
    }).lean();
    assert(pendingBooking, "Checkout should create pending_payment booking");
    createdBookingIds.push(pendingBooking._id);
    assert.strictEqual(pendingBooking.status, "pending_payment");

    // ------------------------------------------------------------------
    // 6. Payment security & outcome suite
    // ------------------------------------------------------------------
    // A. Reject sensitive card fields
    const sensRes = await fetch(`${baseUrl}/api/payments/create-order`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: travelerCookie },
      body: JSON.stringify({
        bookingId: pendingBooking._id,
        cardNumber: "4111111111111111",
        cvv: "999",
      }),
    });
    assert.strictEqual(sensRes.status, 400);

    // B. Cross-user isolation: host cannot access traveler checkout or transactions
    const hostPayForbidden = await fetch(
      `${baseUrl}/api/payments/booking/${pendingBooking._id}`,
      { headers: { Cookie: hostCookie } }
    );
    assert.strictEqual(hostPayForbidden.status, 403);

    // C. Cancelled payment does NOT confirm booking
    const order1Res = await fetch(`${baseUrl}/api/payments/create-order`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: travelerCookie },
      body: JSON.stringify({
        bookingId: pendingBooking._id,
        paymentMethod: "upi",
        methodLabel: "UPI · PhonePe",
      }),
    });
    assert.strictEqual(order1Res.status, 201);
    const order1Json = await order1Res.json();
    createdTxIds.push(order1Json.order.transactionId);

    const cancelRes = await fetch(`${baseUrl}/api/payments/fail`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: travelerCookie },
      body: JSON.stringify({
        bookingId: pendingBooking._id,
        razorpayOrderId: order1Json.order.orderId,
        status: "cancelled",
        reason: "User closed checkout modal",
      }),
    });
    assert.strictEqual(cancelRes.status, 200);
    const bookingAfterCancel = await Booking.findById(pendingBooking._id).lean();
    assert.notStrictEqual(bookingAfterCancel.status, "confirmed");

    // D. Failed payment & invalid signature do NOT confirm booking
    const order2Res = await fetch(`${baseUrl}/api/payments/create-order`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: travelerCookie },
      body: JSON.stringify({
        bookingId: pendingBooking._id,
        paymentMethod: "credit_card",
        methodLabel: "Credit Card",
      }),
    });
    const order2Json = await order2Res.json();
    createdTxIds.push(order2Json.order.transactionId);

    const badSigRes = await fetch(`${baseUrl}/api/payments/verify`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: travelerCookie },
      body: JSON.stringify({
        bookingId: pendingBooking._id,
        razorpayOrderId: order2Json.order.orderId,
        razorpayPaymentId: "pay_test_tampered",
        razorpaySignature: "invalid_hex_signature_0000",
        paymentMethod: "credit_card",
      }),
    });
    assert.strictEqual(badSigRes.status, 400);
    const bookingAfterBadSig = await Booking.findById(pendingBooking._id).lean();
    assert.strictEqual(bookingAfterBadSig.status, "payment_failed");
    assert.strictEqual(bookingAfterBadSig.paymentStatus, "failed");

    // E. Successful Razorpay Test Mode verification updates Booking to confirmed
    const order3Res = await fetch(`${baseUrl}/api/payments/create-order`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: travelerCookie },
      body: JSON.stringify({
        bookingId: pendingBooking._id,
        paymentMethod: "upi",
        methodLabel: "UPI · Google Pay",
      }),
    });
    assert.strictEqual(order3Res.status, 201);
    const order3Json = await order3Res.json();
    createdTxIds.push(order3Json.order.transactionId);

    const testPayId = `pay_test_ok_${Date.now()}`;
    const signRes = await fetch(`${baseUrl}/api/payments/test-sign`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: travelerCookie },
      body: JSON.stringify({
        razorpayOrderId: order3Json.order.orderId,
        razorpayPaymentId: testPayId,
      }),
    });
    assert.strictEqual(signRes.status, 200);
    const { razorpaySignature } = await signRes.json();

    const verifyOkRes = await fetch(`${baseUrl}/api/payments/verify`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: travelerCookie },
      body: JSON.stringify({
        bookingId: pendingBooking._id,
        razorpayOrderId: order3Json.order.orderId,
        razorpayPaymentId: testPayId,
        razorpaySignature,
        paymentMethod: "upi",
        methodLabel: "UPI · Google Pay",
      }),
    });
    assert.strictEqual(verifyOkRes.status, 200);
    const verifyOkJson = await verifyOkRes.json();
    assert.strictEqual(verifyOkJson.verified, true);
    assert.strictEqual(verifyOkJson.booking.status, "confirmed");
    assert.strictEqual(verifyOkJson.booking.paymentStatus, "paid");

    // F. Duplicate payment prevention
    const dupOrderRes = await fetch(`${baseUrl}/api/payments/create-order`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: travelerCookie },
      body: JSON.stringify({ bookingId: pendingBooking._id }),
    });
    assert.strictEqual(dupOrderRes.status, 409);

    const dupVerifyRes = await fetch(`${baseUrl}/api/payments/verify`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: travelerCookie },
      body: JSON.stringify({
        bookingId: pendingBooking._id,
        razorpayOrderId: order3Json.order.orderId,
        razorpayPaymentId: testPayId,
        razorpaySignature,
      }),
    });
    assert.strictEqual(dupVerifyRes.status, 409);

    console.log("ALL COMPLETE PLATFORM (LOCAL NLP + RAG + NAVIGATION + RAZORPAY TEST MODE) VERIFICATIONS PASSED", {
      verifiedNavigationCount: navAssertions.length,
      ragSourcesTop: ragStayJson.executionResult.ragAnswer.sources[0]?.title,
      confirmedBookingTotal: verifyOkJson.booking.totalPrice,
      confirmedTxId: verifyOkJson.transaction.razorpayPaymentId,
    });
  } finally {
    if (createdTxIds.length) {
      await PaymentTransaction.deleteMany({ _id: { $in: createdTxIds } });
    }
    if (createdBookingIds.length) {
      await Booking.deleteMany({ _id: { $in: createdBookingIds } });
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
  console.error("COMPLETE PLATFORM VERIFICATION FAILED:", err);
  process.exit(1);
});
