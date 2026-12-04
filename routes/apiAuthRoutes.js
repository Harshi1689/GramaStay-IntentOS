const express = require("express");
const router = express.Router();
const wrapasync = require("../utils/wrapasync");
const authController = require("../controllers/authController");

router.post("/register", wrapasync(authController.apiRegister));
router.post("/login", wrapasync(authController.apiLogin));
router.post("/logout", authController.apiLogout);
router.get("/me", authController.apiMe);

module.exports = router;
