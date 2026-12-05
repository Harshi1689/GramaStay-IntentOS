const Booking = require("../models/booking");
const { diffNightsISO, isValidISODate } = require("../utils/dateUtils");

/**
 * Checks whether a single listing is available for the requested dates and guest count,
 * inspecting both Listing flags/capacity and overlapping confirmed Bookings in MongoDB.
 */
async function checkListingAvailability(
  listing,
  { checkIn = null, checkOut = null, guests = 1 } = {}
) {
  if (!listing) {
    return {
      available: false,
      reason: "Listing does not exist.",
      conflictingBookingCount: 0,
      nights: null,
      totalPrice: null,
    };
  }

  if (listing.isAvailable === false) {
    return {
      available: false,
      reason: "Listing is currently marked unavailable by the host.",
      conflictingBookingCount: 0,
      nights: null,
      totalPrice: null,
    };
  }

  const requestedGuests = Number(guests) || 1;
  if ((listing.maxGuests || 2) < requestedGuests) {
    return {
      available: false,
      reason: `Listing accommodates at most ${listing.maxGuests || 2} guests (${requestedGuests} requested).`,
      conflictingBookingCount: 0,
      nights: null,
      totalPrice: null,
    };
  }

  if (checkIn && checkOut) {
    if (!isValidISODate(checkIn) || !isValidISODate(checkOut)) {
      return {
        available: false,
        reason: "Invalid check-in or check-out date format.",
        conflictingBookingCount: 0,
        nights: null,
        totalPrice: null,
      };
    }

    const nights = diffNightsISO(checkIn, checkOut);
    if (!nights || nights <= 0) {
      return {
        available: false,
        reason: "Check-out date must be after check-in date.",
        conflictingBookingCount: 0,
        nights: null,
        totalPrice: null,
      };
    }

    if (
      listing.availableFrom &&
      isValidISODate(listing.availableFrom) &&
      checkIn < listing.availableFrom
    ) {
      return {
        available: false,
        reason: `Stay is available starting ${listing.availableFrom}.`,
        conflictingBookingCount: 0,
        nights,
        totalPrice: null,
      };
    }
    if (
      listing.availableTo &&
      isValidISODate(listing.availableTo) &&
      checkOut > listing.availableTo
    ) {
      return {
        available: false,
        reason: `Stay availability ends on ${listing.availableTo}.`,
        conflictingBookingCount: 0,
        nights,
        totalPrice: null,
      };
    }

    const overlappingCount = await Booking.countDocuments({
      listing: listing._id,
      status: "confirmed",
      checkIn: { $lt: checkOut },
      checkOut: { $gt: checkIn },
    });

    if (overlappingCount > 0) {
      return {
        available: false,
        reason: `Already booked for ${checkIn} to ${checkOut}.`,
        conflictingBookingCount: overlappingCount,
        nights,
        totalPrice: Number(listing.price) * nights,
      };
    }

    return {
      available: true,
      reason: `Available from ${checkIn} to ${checkOut} (${nights} ${nights === 1 ? "night" : "nights"}).`,
      conflictingBookingCount: 0,
      nights,
      totalPrice: Number(listing.price) * nights,
    };
  }

  return {
    available: true,
    reason: "Listing is active and meets guest capacity.",
    conflictingBookingCount: 0,
    nights: null,
    totalPrice: null,
  };
}

/**
 * Batch-checks date-specific availability across an array of listings in one MongoDB query.
 */
async function annotateAndFilterAvailability(
  listings = [],
  { checkIn = null, checkOut = null, guests = 1 } = {}
) {
  if (!Array.isArray(listings) || listings.length === 0) {
    return { availableListings: [], unavailableListings: [], nights: null };
  }

  const nights =
    checkIn && checkOut ? diffNightsISO(checkIn, checkOut) : null;

  let bookedListingIds = new Set();
  if (checkIn && checkOut && nights && nights > 0) {
    const listingIds = listings.map((l) => l._id);
    const conflicts = await Booking.find({
      listing: { $in: listingIds },
      status: "confirmed",
      checkIn: { $lt: checkOut },
      checkOut: { $gt: checkIn },
    })
      .select("listing")
      .lean();

    bookedListingIds = new Set(conflicts.map((c) => String(c.listing)));
  }

  const availableListings = [];
  const unavailableListings = [];
  const reqGuests = Number(guests) || 1;

  for (const l of listings) {
    const isBooked = bookedListingIds.has(String(l._id));
    const capacityOk = (l.maxGuests || 2) >= reqGuests;
    const hostActive = l.isAvailable !== false;
    const isAvailableForDates = hostActive && capacityOk && !isBooked;

    let availabilityReason = "Available";
    if (!hostActive) {
      availabilityReason = "Marked unavailable by host";
    } else if (!capacityOk) {
      availabilityReason = `Max ${l.maxGuests || 2} guests`;
    } else if (isBooked) {
      availabilityReason = `Booked for ${checkIn} to ${checkOut}`;
    } else if (nights) {
      availabilityReason = `Available (${checkIn} to ${checkOut})`;
    }

    const annotated = {
      ...l,
      availableForDates: isAvailableForDates,
      availabilityReason,
      nights,
      totalPrice: nights ? Number(l.price) * nights : null,
    };

    if (isAvailableForDates) {
      availableListings.push(annotated);
    } else {
      unavailableListings.push(annotated);
    }
  }

  return { availableListings, unavailableListings, nights };
}

module.exports = {
  checkListingAvailability,
  annotateAndFilterAvailability,
};
