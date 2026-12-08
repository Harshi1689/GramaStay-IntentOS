const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const mongoose = require("mongoose");
const app = require("../app");
const { connectDB } = require("../config/db");
const Listing = require("../models/listing");
const User = require("../models/user");
const Booking = require("../models/booking");
const PaymentTransaction = require("../models/payment");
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
  const createdBookingIds = [];
  const createdTxIds = [];
  let originalSavedListings = null;
  let travelerDoc = null;

  try {
    travelerDoc = await User.findOne({ email: "traveler@gramastay.in" });
    assert(travelerDoc, "Demo traveler user must exist in seed DB");
    originalSavedListings = [...(travelerDoc.savedListings || [])];

    // ------------------------------------------------------------------
    // 1. SSR /intent Simplified Claude UI Verification (Clean Text Composer)
    // ------------------------------------------------------------------
    const ssrRes = await fetch(`${baseUrl}/intent`);
    assert.strictEqual(ssrRes.status, 200, "GET /intent must succeed");
    const ssrHtml = await ssrRes.text();
    assert(ssrHtml.includes('id="intentClaudeApp"'), "/intent must render Claude workspace root");
    assert(ssrHtml.includes('id="intentWorkspaceForm"'), "/intent must render composer form");
    assert(ssrHtml.includes('id="intentPromptInput"'), "/intent must render text prompt textarea");
    assert(ssrHtml.includes('id="executeIntentBtn"'), "/intent must render send button");
    assert(!ssrHtml.includes('id="voiceMicBtn"'), "/intent must NOT render removed microphone button");
    assert(!ssrHtml.includes('id="voiceLiveIndicator"'), "/intent must NOT render voice listening indicator");
    assert(!ssrHtml.includes('id="voiceCancelBtn"'), "/intent must NOT render voice cancel control");
    assert(!ssrHtml.includes('id="voiceFeedbackBanner"'), "/intent must NOT render voice error banner");
    assert(!ssrHtml.includes("Context active"), "/intent must NOT display Context active badge");
    assert(!ssrHtml.includes("Verified against MongoDB"), "/intent must NOT display technical footer clutter");
    assert(!ssrHtml.includes('id="previewPlanBtn"'), "/intent must NOT clutter composer with Preview Plan button");

    const clientJsRes = await fetch(`${baseUrl}/js/intent-workspace.js`);
    assert.strictEqual(clientJsRes.status, 200);
    const clientJs = await clientJsRes.text();
    assert(clientJs.includes("I couldn't understand that request. Could you rephrase it?"));
    assert(!clientJs.includes("SpeechRecognition"), "Unreliable Web Speech logic must be completely removed");
    assert(!clientJs.includes("webkitSpeechRecognition"), "WebKit SpeechRecognition references must be removed");
    assert(!clientJs.includes("Could not reach the browser's speech recognition service"), "Speech network error copy must be removed");
    assert(!clientJs.includes("Parsed Objective &amp; Action Pipeline"), "Normal UI must not expose technical pipeline header");
    assert(!clientJs.includes("Dependency-Ordered Execution Trace"), "Normal UI must not expose internal DAG trace");
    assert(!clientJs.includes("Verification &amp; Outcome"), "Normal UI must not expose internal verification panel");

    // Sign in as traveler
    const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "traveler@gramastay.in",
        password: "Traveler@1234",
      }),
    });
    const loginJson = await loginRes.json();
    assert(loginJson.ok, "Traveler login must succeed");
    const cookie = extractSessionCookie(loginRes);
    assert(cookie, "Authenticated session cookie must be returned");

    const globalCheapest = await Listing.find({ isAvailable: true })
      .sort({ price: 1, rating: -1 })
      .limit(1)
      .lean();
    assert(globalCheapest.length === 1, "Must have at least one active listing");
    const cheapestId = String(globalCheapest[0]._id);

    // ------------------------------------------------------------------
    // 2. Part 8 #1: "Find a homestay for the lowest price and save it."
    // ------------------------------------------------------------------
    await User.findByIdAndUpdate(travelerDoc._id, { $set: { savedListings: [] } });
    const p1Res = await fetch(`${baseUrl}/api/intent/execute`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        prompt: "Find a homestay for the lowest price and save it.",
        resetContext: true,
      }),
    });
    const p1Exec = await p1Res.json();
    assert(p1Exec.ok);
    if (p1Exec.logId) createdLogIds.push(p1Exec.logId);
    assert.strictEqual(p1Exec.status, "completed", "Lowest price save must complete automatically");
    assert.strictEqual(
      String(p1Exec.executionResult.savedListing?._id),
      cheapestId,
      "Must pick and save the true lowest-priced stay in MongoDB"
    );
    const savedExistsP1 = await User.exists({ _id: travelerDoc._id, savedListings: cheapestId });
    assert(savedExistsP1, "Saved stay must persist in MongoDB User.savedListings");

    // ------------------------------------------------------------------
    // 3. Part 8 #2: "Find a homestay for the lowest price, save it and navigate to Saved."
    // ------------------------------------------------------------------
    await User.findByIdAndUpdate(travelerDoc._id, { $set: { savedListings: [] } });
    const p2Res = await fetch(`${baseUrl}/api/intent/execute`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        prompt: "Find a homestay for the lowest price, save it and navigate to Saved.",
        resetContext: true,
      }),
    });
    const p2Exec = await p2Res.json();
    assert(p2Exec.ok);
    if (p2Exec.logId) createdLogIds.push(p2Exec.logId);
    assert.strictEqual(p2Exec.status, "completed");
    assert.strictEqual(String(p2Exec.executionResult.savedListing?._id), cheapestId);
    assert.strictEqual(p2Exec.executionResult.redirectTo, "/saved", "Must auto-redirect to /saved after save verification");
    const savedPageRes = await fetch(`${baseUrl}/saved`, { headers: { Cookie: cookie } });
    assert.strictEqual(savedPageRes.status, 200);
    const savedPageHtml = await savedPageRes.text();
    assert(savedPageHtml.includes(globalCheapest[0].title), "/saved page must render the newly saved cheapest stay");

    // ------------------------------------------------------------------
    // 4. Part 8 #3: "Find the cheapest homestay and book it."
    //    Must create booking automatically without stopping at confirmation!
    // ------------------------------------------------------------------
    const p3Res = await fetch(`${baseUrl}/api/intent/execute`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        prompt: "Find the cheapest homestay and book it.",
        resetContext: true,
      }),
    });
    const p3Exec = await p3Res.json();
    assert(p3Exec.ok);
    if (p3Exec.logId) createdLogIds.push(p3Exec.logId);
    assert.strictEqual(p3Exec.status, "completed", "Explicit cheapest booking must execute without stopping at confirmation");
    assert(p3Exec.executionResult.bookingRecord?.bookingId, "Booking record must be created in MongoDB");
    createdBookingIds.push(p3Exec.executionResult.bookingRecord.bookingId);
    assert.strictEqual(p3Exec.executionResult.bookingRecord.status, "confirmed");

    // Cancel that booking so same cheapest stay stays available for next test
    await Booking.findByIdAndUpdate(p3Exec.executionResult.bookingRecord.bookingId, {
      status: "cancelled",
      paymentStatus: "cancelled",
    });

    // ------------------------------------------------------------------
    // 5. Part 1 exact prompt: "Find a homestay for the lowest price, book it and navigate to my saved page."
    // ------------------------------------------------------------------
    const p1bRes = await fetch(`${baseUrl}/api/intent/execute`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        prompt: "Find the cheapest homestay, book it and navigate to my Saved page.",
        resetContext: true,
      }),
    });
    const p1bExec = await p1bRes.json();
    assert(p1bExec.ok);
    if (p1bExec.logId) createdLogIds.push(p1bExec.logId);
    assert.strictEqual(p1bExec.status, "completed", "Must complete booking and Saved navigation without pausing");
    assert(p1bExec.executionResult.bookingRecord?.bookingId, "Must create booking before navigating to /saved");
    createdBookingIds.push(p1bExec.executionResult.bookingRecord.bookingId);
    assert.strictEqual(p1bExec.executionResult.redirectTo, "/saved");

    // Verify unsupported intent preserves backend audit data while mapping cleanly
    const unsupRes = await fetch(`${baseUrl}/api/intent/execute`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        prompt: "Order pizza and book a flight ticket",
        resetContext: true,
      }),
    });
    const unsupExec = await unsupRes.json();
    assert(unsupExec.ok);
    if (unsupExec.logId) createdLogIds.push(unsupExec.logId);
    assert.strictEqual(unsupExec.intentType, "UNKNOWN_INTENT");

    await Booking.findByIdAndUpdate(p1bExec.executionResult.bookingRecord.bookingId, {
      status: "cancelled",
      paymentStatus: "cancelled",
    });

    // ------------------------------------------------------------------
    // 6. Part 8 #4: "Find the cheapest homestay, book it and go to payment."
    // ------------------------------------------------------------------
    const p4Res = await fetch(`${baseUrl}/api/intent/execute`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        prompt: "Find the cheapest homestay, book it and go to payment.",
        resetContext: true,
      }),
    });
    const p4Exec = await p4Res.json();
    assert(p4Exec.ok);
    if (p4Exec.logId) createdLogIds.push(p4Exec.logId);
    assert.strictEqual(p4Exec.status, "completed");
    const pendingBookingId = p4Exec.executionResult.bookingRecord?.bookingId;
    assert(pendingBookingId, "Must create pending_payment booking");
    createdBookingIds.push(pendingBookingId);
    assert.strictEqual(p4Exec.executionResult.bookingRecord.status, "pending_payment");
    assert.strictEqual(
      p4Exec.executionResult.redirectTo,
      `/payment?bookingId=${pendingBookingId}`,
      "Must auto-redirect to /payment?bookingId=..."
    );

    // ------------------------------------------------------------------
    // 7. Redesigned Payment Page & Full Status Lifecycle (Pending -> Failed -> Cancelled -> Verified Success)
    // ------------------------------------------------------------------
    const payHtmlRes = await fetch(`${baseUrl}/payment?bookingId=${pendingBookingId}`, {
      headers: { Cookie: cookie },
    });
    assert.strictEqual(payHtmlRes.status, 200);
    const payHtml = await payHtmlRes.text();
    assert(payHtml.includes("Payment Pending"), "Redesigned payment page must render Payment Pending state");
    assert(payHtml.includes("Select Payment Method"), "Must render organised payment methods");
    assert(payHtml.includes("Price Breakdown"), "Must render booking summary & price breakdown");
    assert(payHtml.includes("Taxes &amp; GST hospitality fee"), "Must display GST fee line");
    assert(payHtml.includes("Razorpay Test Mode"), "Must transparently identify Test Mode");

    // Create backend payment order
    const orderRes = await fetch(`${baseUrl}/api/payments/create-order`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        bookingId: pendingBookingId,
        paymentMethod: "upi",
        methodLabel: "UPI · Google Pay",
      }),
    });
    assert.strictEqual(orderRes.status, 201);
    const orderJson = await orderRes.json();
    assert(orderJson.ok && orderJson.order?.orderId);
    createdTxIds.push(orderJson.order.transactionId);

    // Simulate failed payment -> booking remains unconfirmed (payment_failed)
    const failRes = await fetch(`${baseUrl}/api/payments/fail`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        bookingId: pendingBookingId,
        razorpayOrderId: orderJson.order.orderId,
        status: "failed",
        reason: "Simulated decline",
      }),
    });
    assert.strictEqual(failRes.status, 200);
    const afterFail = await Booking.findById(pendingBookingId).lean();
    assert.strictEqual(afterFail.status, "payment_failed");
    assert.notStrictEqual(afterFail.status, "confirmed", "Failed payment must never confirm booking");

    // Retry with new order & complete verified HMAC-SHA256 payment
    const retryOrderRes = await fetch(`${baseUrl}/api/payments/create-order`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        bookingId: pendingBookingId,
        paymentMethod: "netbanking",
        methodLabel: "Net Banking · HDFC Bank",
      }),
    });
    const retryOrderJson = await retryOrderRes.json();
    assert.strictEqual(retryOrderRes.status, 201);
    createdTxIds.push(retryOrderJson.order.transactionId);

    const fakePayId = `pay_test_${Date.now().toString(36)}`;
    const signRes = await fetch(`${baseUrl}/api/payments/test-sign`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        razorpayOrderId: retryOrderJson.order.orderId,
        razorpayPaymentId: fakePayId,
      }),
    });
    const signJson = await signRes.json();
    assert(signJson.ok && signJson.razorpaySignature);

    const verifyRes = await fetch(`${baseUrl}/api/payments/verify`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        bookingId: pendingBookingId,
        razorpayOrderId: retryOrderJson.order.orderId,
        razorpayPaymentId: fakePayId,
        razorpaySignature: signJson.razorpaySignature,
        paymentMethod: "netbanking",
        methodLabel: "Net Banking · HDFC Bank",
      }),
    });
    assert.strictEqual(verifyRes.status, 200);
    const verifyJson = await verifyRes.json();
    assert.strictEqual(verifyJson.verified, true);
    assert.strictEqual(verifyJson.booking.status, "confirmed");
    assert.strictEqual(verifyJson.booking.paymentStatus, "paid");

    // ------------------------------------------------------------------
    // 8. Part 8 #5: "Find three homestays, compare them, save the cheapest and open Saved."
    // ------------------------------------------------------------------
    const p5Res = await fetch(`${baseUrl}/api/intent/execute`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        prompt: "Find three homestays, compare them, save the cheapest and open Saved.",
        resetContext: true,
      }),
    });
    const p5Exec = await p5Res.json();
    assert(p5Exec.ok);
    if (p5Exec.logId) createdLogIds.push(p5Exec.logId);
    assert.strictEqual(p5Exec.status, "completed");
    assert(p5Exec.executionResult.comparison?.listings?.length === 3, "Must compare 3 homestays");
    assert(p5Exec.executionResult.savedListing, "Must auto-save the cheapest among the 3");
    assert.strictEqual(p5Exec.executionResult.redirectTo, "/saved", "Must auto-navigate to /saved");

    // ------------------------------------------------------------------
    // 9. Part 8 #6 & #7: "Show my saved stays." & "Open my payment page."
    // ------------------------------------------------------------------
    const p6Res = await fetch(`${baseUrl}/api/intent/execute`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ prompt: "Show my saved stays.", resetContext: true }),
    });
    const p6Exec = await p6Res.json();
    if (p6Exec.logId) createdLogIds.push(p6Exec.logId);
    assert.strictEqual(p6Exec.executionResult.redirectTo, "/saved");

    const p7Res = await fetch(`${baseUrl}/api/intent/execute`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ prompt: "Open my payment page.", resetContext: true }),
    });
    const p7Exec = await p7Res.json();
    if (p7Exec.logId) createdLogIds.push(p7Exec.logId);
    assert(p7Exec.ok);

    // ------------------------------------------------------------------
    // 10. Example 5: Save + Book + Payment + Next Saved
    // ------------------------------------------------------------------
    const ex5Res = await fetch(`${baseUrl}/api/intent/execute`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        prompt: "Find the cheapest homestay, save it, book it, proceed to payment and then show my saved stays.",
        resetContext: true,
      }),
    });
    const ex5Exec = await ex5Res.json();
    assert(ex5Exec.ok);
    if (ex5Exec.logId) createdLogIds.push(ex5Exec.logId);
    assert.strictEqual(
      ex5Exec.status,
      "completed",
      `Expected completed, got ${ex5Exec.status}; checks=${JSON.stringify(ex5Exec.verification?.checks)} steps=${JSON.stringify(ex5Exec.workflowSteps?.map(s => ({ act: s.action, st: s.status, det: s.detail })))}`
    );
    assert(ex5Exec.executionResult.savedListing, "Example 5 must save stay");
    assert(ex5Exec.executionResult.bookingRecord?.bookingId, "Example 5 must create pending booking");
    createdBookingIds.push(ex5Exec.executionResult.bookingRecord.bookingId);
    assert(
      ex5Exec.executionResult.redirectTo ===
        `/payment?bookingId=${ex5Exec.executionResult.bookingRecord.bookingId}&next=%2Fsaved`,
      "Example 5 must preserve saved + pending booking and route to payment with next=/saved"
    );

    // ------------------------------------------------------------------
    // 11. Client IntentOS Composer & Keyboard Verification (Real intent-workspace.js)
    // ------------------------------------------------------------------
    {
      const vm = require("vm");
      const clientJs = fs.readFileSync(
        path.join(__dirname, "../public/js/intent-workspace.js"),
        "utf8"
      );
      const workspaceEjs = fs.readFileSync(
        path.join(__dirname, "../views/intent/workspace.ejs"),
        "utf8"
      );
      assert(
        !workspaceEjs.includes("voiceMicBtn") && !clientJs.includes("SpeechRecognition"),
        "Unreliable voice input markup and Web Speech logic must be completely removed"
      );

      const createdNodes = [];
      function makeMockEl(id = "") {
        const listeners = {};
        const classes = new Set(["d-none"]);
        const attrs = {};
        const children = [];
        const turnContentNode = id === "dyn" ? { innerHTML: "" } : null;
        return {
          id,
          value: "",
          textContent: "",
          innerHTML: "",
          disabled: false,
          dataset: {},
          style: {},
          scrollHeight: 60,
          className: "",
          classList: {
            add: (...c) => c.forEach((x) => classes.add(x)),
            remove: (...c) => c.forEach((x) => classes.delete(x)),
            toggle: (x, force) => (force === true ? classes.add(x) : force === false ? classes.delete(x) : classes.has(x) ? classes.delete(x) : classes.add(x)),
            contains: (x) => classes.has(x),
          },
          setAttribute: (k, v) => { attrs[k] = String(v); },
          getAttribute: (k) => attrs[k] ?? null,
          addEventListener: (ev, fn) => { (listeners[ev] = listeners[ev] || []).push(fn); },
          dispatchEvent: (evObj) => { (listeners[evObj.type] || []).forEach((fn) => fn(evObj)); },
          click: () => { (listeners.click || []).forEach((fn) => fn({ type: "click", preventDefault() {} })); },
          focus: () => {},
          appendChild: (c) => { children.push(c); return c; },
          contains: () => true,
          querySelector: (sel) => (sel === ".js-turn-content" && turnContentNode ? turnContentNode : makeMockEl()),
          querySelectorAll: () => [],
          scrollIntoView: () => {},
          _turnContentNode: turnContentNode,
        };
      }

      const els = {
        intentClaudeApp: makeMockEl("intentClaudeApp"),
        composerInitialSlot: makeMockEl("composerInitialSlot"),
        intentComposerDock: makeMockEl("intentComposerDock"),
        toggleRecentDrawerBtn: makeMockEl("toggleRecentDrawerBtn"),
        recentSessionsDrawer: makeMockEl("recentSessionsDrawer"),
        intentWorkspaceForm: makeMockEl("intentWorkspaceForm"),
        intentPromptInput: makeMockEl("intentPromptInput"),
        executeIntentBtn: makeMockEl("executeIntentBtn"),
        clearContextBtn: makeMockEl("clearContextBtn"),
        workspaceStatusText: makeMockEl("workspaceStatusText"),
        intentOutputRoot: makeMockEl("intentOutputRoot"),
        recentExecutionsList: makeMockEl("recentExecutionsList"),
      };

      const fetchedCalls = [];
      const sandbox = {
        window: {},
        document: {
          getElementById: (id) => els[id] || null,
          querySelectorAll: () => [],
          createElement: () => {
            const node = makeMockEl("dyn");
            createdNodes.push(node);
            return node;
          },
        },
        fetch: async (url, init) => {
          fetchedCalls.push({ url, body: init?.body ? JSON.parse(init.body) : null });
          if (url === "/api/intent/parse") {
            return { ok: true, json: async () => ({ ok: true, workflowPlan: [{ action: "COMPARE_PROPERTIES" }] }) };
          }
          if (url === "/api/intent/execute") {
            return {
              ok: true,
              json: async () => ({
                ok: true,
                status: "completed",
                rawPrompt: JSON.parse(init.body).prompt,
                extractedParams: { location: "Coorg", maxPricePerNight: 2500, propertyType: "homestay" },
                executionResult: {
                  summary: "Compared 3 stays",
                  comparison: {
                    listings: [
                      { _id: "65f000000000000000000001", title: "Misty Valley", location: "Coorg", price: 1800, rating: 4.8, amenities: ["wifi", "parking"] },
                      { _id: "65f000000000000000000002", title: "Coffee Creek", location: "Coorg", price: 2100, rating: 4.6, amenities: ["wifi"] },
                      { _id: "65f000000000000000000003", title: "Veranda Stay", location: "Coorg", price: 2400, rating: 4.7, amenities: ["parking"] },
                    ],
                  },
                },
                workflowSteps: [],
                errors: [],
              }),
            };
          }
          return { ok: true, json: async () => ({ ok: false }) };
        },
        console,
        setTimeout,
        clearTimeout,
        Date,
      };
      sandbox.window.window = sandbox.window;
      vm.runInNewContext(clientJs, sandbox);

      // Shift+Enter keeps newline and must NOT submit
      els.intentPromptInput.value = "Find three homestays in Coorg under ₹2,500, compare them based on price and facilities.";
      els.intentPromptInput.dispatchEvent({ type: "keydown", key: "Enter", shiftKey: true, preventDefault() {} });
      assert.strictEqual(fetchedCalls.length, 0, "Shift+Enter must not submit prematurely");

      // Enter submits typed natural-language prompt through IntentOS pipeline
      els.intentPromptInput.dispatchEvent({ type: "keydown", key: "Enter", shiftKey: false, preventDefault() {} });
      await new Promise((r) => setTimeout(r, 30));
      assert(
        fetchedCalls.some((c) => c.url === "/api/intent/execute" && c.body?.prompt.includes("Coorg")),
        "Enter key must execute typed prompt through IntentOS pipeline"
      );
      const renderedHtml = createdNodes.map((n) => n._turnContentNode?.innerHTML || "").join("\n");
      assert(
        renderedHtml.includes("Here are 3 homestays in Coorg under ₹2,500 per night. I&#39;ve compared them based on price and facilities.") ||
          renderedHtml.includes("Here are 3 homestays in Coorg under ₹2,500 per night."),
        `Expected friendly natural-English comparison summary, got: ${renderedHtml.slice(0, 250)}`
      );
      assert(renderedHtml.includes("View Details"), "Comparison cards/table must include View Details");
      assert(renderedHtml.includes("Save Stay"), "Comparison cards/table must include Save Stay");
      assert(renderedHtml.includes("Book Now"), "Comparison cards/table must include Book Now");
      assert(!renderedHtml.includes("Engine: deterministic") && !renderedHtml.includes("COMPARE_PROPERTIES"), "UI output must never leak technical labels");

      // Also verify /history hides all internal developer debug sections & removed footer tagline
      const historySsrRes = await fetch(`${baseUrl}/history`, { headers: { Cookie: cookie } });
      assert.strictEqual(historySsrRes.status, 200);
      const historyHtml = await historySsrRes.text();
      assert(historyHtml.includes("Your Recent Requests"), "/history must render user-friendly title");
      assert(!historyHtml.includes("Planned Action Graph"), "/history must hide Planned Action Graph");
      assert(!historyHtml.includes("Engine:"), "/history must hide Engine source");
      assert(!historyHtml.includes("API Result Count"), "/history must hide API Result Count");
      assert(!historyHtml.includes("Audit Log"), "/history must hide Audit Log header");
      assert(!historyHtml.includes("Verified rural hospitality"), "Removed footer tagline must not render");
      assert(!historyHtml.includes("WebIntentOS"), "Removed footer WebIntentOS text must not render");
    }

    console.log("SUCCESS: All Part 1-8 IntentOS Automatic Execution & Payment Checkout & Clean Text Composer checks passed.");
  } finally {
    if (travelerDoc && originalSavedListings !== null) {
      await User.findByIdAndUpdate(travelerDoc._id, {
        $set: { savedListings: originalSavedListings },
      });
    }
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
  console.error("VERIFICATION FAILED:", err);
  process.exit(1);
});
