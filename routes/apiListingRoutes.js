const express = require("express");
const router = express.Router();
const wrapasync = require("../utils/wrapasync");
const listingController = require("../controllers/listingController");

router.get("/health", wrapasync(listingController.apiHealth));
router.get("/destinations", wrapasync(listingController.apiListDestinations));
router.get("/listings", wrapasync(listingController.apiListListings));
router.get("/listings/:id", wrapasync(listingController.apiShowListing));
router.post("/listings", wrapasync(listingController.apiCreateListing));
router.put("/listings/:id", wrapasync(listingController.apiUpdateListing));
router.delete("/listings/:id", wrapasync(listingController.apiDeleteListing));

module.exports = router;
