const express = require("express");
const router = express.Router();
const wrapasync = require("../utils/wrapasync");
const listingController = require("../controllers/listingController");

router.get("/", wrapasync(listingController.renderIndex));
router.get("/new", wrapasync(listingController.renderNewForm));
router.post("/", wrapasync(listingController.createListing));
router.get("/:id", wrapasync(listingController.renderShow));
router.post("/:id/enquire", wrapasync(listingController.submitEnquiry));
router.get("/:id/edit", wrapasync(listingController.renderEditForm));
router.put("/:id", wrapasync(listingController.updateListing));
router.delete("/:id", wrapasync(listingController.deleteListing));

module.exports = router;
