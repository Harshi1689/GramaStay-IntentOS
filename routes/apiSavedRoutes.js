const express = require("express");
const router = express.Router();
const wrapasync = require("../utils/wrapasync");
const savedController = require("../controllers/savedController");
const { isLoggedIn } = require("../middleware/auth");

router.get("/", isLoggedIn, wrapasync(savedController.apiGetSaved));
router.post("/", isLoggedIn, wrapasync(savedController.apiSaveListing));
router.delete("/:id", isLoggedIn, wrapasync(savedController.apiRemoveSaved));

module.exports = router;
