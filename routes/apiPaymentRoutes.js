const express = require("express");
const router = express.Router();
const wrapasync = require("../utils/wrapasync");
const { isLoggedIn } = require("../middleware/auth");
const paymentController = require("../controllers/paymentController");

router.post("/create-order", isLoggedIn, wrapasync(paymentController.apiCreateOrder));
router.post("/verify", isLoggedIn, wrapasync(paymentController.apiVerifyPayment));
router.post("/fail", isLoggedIn, wrapasync(paymentController.apiRecordOutcome));
router.post("/test-sign", isLoggedIn, wrapasync(paymentController.apiTestSignSandbox));
router.get(
  "/booking/:bookingId",
  isLoggedIn,
  wrapasync(paymentController.apiGetBookingPayments)
);

module.exports = router;
