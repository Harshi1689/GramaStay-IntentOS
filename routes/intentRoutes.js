const express = require("express");
const router = express.Router();
const wrapasync = require("../utils/wrapasync");
const intentController = require("../controllers/intentController");

router.get("/intent", wrapasync(intentController.renderWorkspace));
router.get("/history", wrapasync(intentController.renderHistory));

module.exports = router;
