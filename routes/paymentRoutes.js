const express = require("express");
const router = express.Router();
const wrapasync = require("../utils/wrapasync");
const { isLoggedIn } = require("../middleware/auth");
const paymentController = require("../controllers/paymentController");

router.get("/bookings", isLoggedIn, wrapasync(paymentController.renderBookingsPage));
router.get("/payment", isLoggedIn, wrapasync(paymentController.renderCheckoutPage));
router.get("/checkout", isLoggedIn, wrapasync(paymentController.renderCheckoutPage));

module.exports = router;
