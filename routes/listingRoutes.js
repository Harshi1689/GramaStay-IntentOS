const express = require("express");
const router = express.Router();
const wrapasync = require("../utils/wrapasync");
const listingController = require("../controllers/listingController");
const {
  isLoggedIn,
  requireOwnerRole,
  isListingOwner,
} = require("../middleware/auth");

router.get("/", wrapasync(listingController.renderIndex));
router.get(
  "/new",
  isLoggedIn,
  requireOwnerRole,
  wrapasync(listingController.renderNewForm)
);
router.post(
  "/",
  isLoggedIn,
  requireOwnerRole,
  wrapasync(listingController.createListing)
);
router.get("/:id", wrapasync(listingController.renderShow));
router.post("/:id/enquire", wrapasync(listingController.submitEnquiry));
router.get(
  "/:id/edit",
  isLoggedIn,
  wrapasync(isListingOwner),
  wrapasync(listingController.renderEditForm)
);
router.put(
  "/:id",
  isLoggedIn,
  wrapasync(isListingOwner),
  wrapasync(listingController.updateListing)
);
router.delete(
  "/:id",
  isLoggedIn,
  wrapasync(isListingOwner),
  wrapasync(listingController.deleteListing)
);

module.exports = router;
