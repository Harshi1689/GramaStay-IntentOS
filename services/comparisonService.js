const { diffNightsISO } = require("../utils/dateUtils");

/**
 * Generates an accurate, non-fabricated comparison summary across 1+ listings,
 * including total stay cost when checkIn/checkOut dates are provided.
 */
function buildComparisonData(listings = [], options = {}) {
  const { checkIn = null, checkOut = null } = options;
  const nights =
    checkIn && checkOut ? diffNightsISO(checkIn, checkOut) : null;

  if (!Array.isArray(listings) || listings.length === 0) {
    return {
      listings: [],
      allAmenities: [],
      highlights: {},
      differences: [],
      nights: nights && nights > 0 ? nights : null,
      checkIn: checkIn || null,
      checkOut: checkOut || null,
    };
  }

  const enriched = listings.map((item) => ({
    ...item,
    nights: nights && nights > 0 ? nights : item.nights || null,
    totalPrice:
      nights && nights > 0
        ? Number(item.price) * nights
        : item.totalPrice ?? null,
  }));

  const allAmenitiesSet = new Set();
  for (const item of enriched) {
    if (Array.isArray(item.amenities)) {
      item.amenities.forEach((am) => allAmenitiesSet.add(am));
    }
  }
  const allAmenities = [...allAmenitiesSet].sort();

  const sortedByPrice = [...enriched].sort((a, b) => a.price - b.price);
  const lowest = sortedByPrice[0];
  const highest = sortedByPrice[sortedByPrice.length - 1];

  const sortedByGuests = [...enriched].sort(
    (a, b) => (b.maxGuests || 2) - (a.maxGuests || 2)
  );
  const largest = sortedByGuests[0];

  const sortedByAmenities = [...enriched].sort(
    (a, b) => (b.amenities?.length || 0) - (a.amenities?.length || 0)
  );
  const richest = sortedByAmenities[0];

  const rated = enriched.filter(
    (l) => l.rating !== null && l.rating !== undefined
  );
  const topRated = rated.length
    ? [...rated].sort((a, b) => b.rating - a.rating)[0]
    : null;

  const highlights = {
    lowestPriceId: String(lowest._id),
    lowestPrice: lowest.price,
    highestCapacityId: String(largest._id),
    highestCapacity: largest.maxGuests || 2,
    mostAmenitiesId: String(richest._id),
    mostAmenitiesCount: richest.amenities?.length || 0,
    highestRatedId: topRated ? String(topRated._id) : null,
    highestRating: topRated ? topRated.rating : null,
  };

  const differences = [];
  if (enriched.length >= 2) {
    if (lowest.price === highest.price) {
      differences.push(
        `All compared stays are priced identically at ₹${lowest.price.toLocaleString("en-IN")} per night${
          nights ? ` (₹${(lowest.price * nights).toLocaleString("en-IN")} total for ${nights} ${nights === 1 ? "night" : "nights"})` : ""
        }.`
      );
    } else {
      differences.push(
        `Nightly rates span ₹${lowest.price.toLocaleString("en-IN")} (${lowest.title}) to ₹${highest.price.toLocaleString("en-IN")} (${highest.title}), a ₹${(highest.price - lowest.price).toLocaleString("en-IN")} difference per night${
          nights ? ` (total ${nights}-night stay: ₹${(lowest.price * nights).toLocaleString("en-IN")} to ₹${(highest.price * nights).toLocaleString("en-IN")})` : ""
        }.`
      );
    }

    const differingAmenities = allAmenities.filter((am) => {
      const countWith = enriched.filter((l) =>
        (l.amenities || []).includes(am)
      ).length;
      return countWith > 0 && countWith < enriched.length;
    });
    if (differingAmenities.length > 0) {
      differences.push(
        `Differentiating amenities across these stays: ${differingAmenities.join(", ")}.`
      );
    } else if (allAmenities.length > 0) {
      differences.push(
        `All compared stays include: ${allAmenities.join(", ")}.`
      );
    }

    const capacities = new Set(enriched.map((l) => l.maxGuests || 2));
    if (capacities.size > 1) {
      differences.push(
        `Guest capacity varies up to ${largest.maxGuests || 2} guests at ${largest.title}.`
      );
    }

    if (topRated) {
      differences.push(
        `Highest verified rating among rated stays: ${topRated.title} (${topRated.rating.toFixed(1)} / 5).`
      );
    }
  }

  return {
    listings: enriched,
    allAmenities,
    highlights,
    differences,
    nights: nights && nights > 0 ? nights : null,
    checkIn: checkIn || null,
    checkOut: checkOut || null,
  };
}

module.exports = { buildComparisonData };
