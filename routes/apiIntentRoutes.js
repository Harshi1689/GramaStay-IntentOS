const express = require("express");
const router = express.Router();
const wrapasync = require("../utils/wrapasync");
const intentController = require("../controllers/intentController");

router.post("/parse", wrapasync(intentController.apiParseIntent));
router.post("/execute", wrapasync(intentController.apiExecuteIntent));
router.post("/context/clear", intentController.apiClearContext);
router.get("/history", wrapasync(intentController.apiGetHistory));

module.exports = router;
