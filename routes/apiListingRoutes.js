const express = require("express");
const router = express.Router();
const wrapasync = require("../utils/wrapasync");
const listingController = require("../controllers/listingController");
const {
  isLoggedIn,
  requireOwnerRole,
  isListingOwner,
} = require("../middleware/auth");

router.get("/health", wrapasync(listingController.apiHealth));
router.get("/destinations", wrapasync(listingController.apiListDestinations));
router.get("/listings", wrapasync(listingController.apiListListings));
router.get("/listings/:id", wrapasync(listingController.apiShowListing));
router.post(
  "/listings",
  isLoggedIn,
  requireOwnerRole,
  wrapasync(listingController.apiCreateListing)
);
router.put(
  "/listings/:id",
  isLoggedIn,
  wrapasync(isListingOwner),
  wrapasync(listingController.apiUpdateListing)
);
router.delete(
  "/listings/:id",
  isLoggedIn,
  wrapasync(isListingOwner),
  wrapasync(listingController.apiDeleteListing)
);

module.exports = router;
