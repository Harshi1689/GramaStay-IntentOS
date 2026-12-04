const express = require("express");
const router = express.Router();
const wrapasync = require("../utils/wrapasync");
const authController = require("../controllers/authController");
const savedController = require("../controllers/savedController");
const { isLoggedIn, requireOwnerRole } = require("../middleware/auth");

router.get("/register", authController.renderRegister);
router.post("/register", wrapasync(authController.register));
router.get("/login", authController.renderLogin);
router.post("/login", wrapasync(authController.login));
router.post("/logout", authController.logout);
router.get("/logout", authController.logout);

router.get("/profile", isLoggedIn, wrapasync(authController.renderProfile));
router.post("/profile/role", isLoggedIn, wrapasync(authController.updateRole));
router.get("/my-listings", isLoggedIn, requireOwnerRole, wrapasync(authController.renderMyListings));

router.get("/saved", isLoggedIn, wrapasync(savedController.renderSavedPage));
router.post("/saved/:id/toggle", isLoggedIn, wrapasync(savedController.toggleSavedSSR));

module.exports = router;
