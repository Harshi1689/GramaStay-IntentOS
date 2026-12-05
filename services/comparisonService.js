/**
 * Generates an accurate, non-fabricated comparison summary across 2+ listings.
 */
function buildComparisonData(listings = []) {
  if (!Array.isArray(listings) || listings.length === 0) {
    return {
      listings: [],
      allAmenities: [],
      highlights: {},
      differences: [],
    };
  }

  const allAmenitiesSet = new Set();
  for (const item of listings) {
    if (Array.isArray(item.amenities)) {
      item.amenities.forEach((am) => allAmenitiesSet.add(am));
    }
  }
  const allAmenities = [...allAmenitiesSet].sort();

  const sortedByPrice = [...listings].sort((a, b) => a.price - b.price);
  const lowest = sortedByPrice[0];
  const highest = sortedByPrice[sortedByPrice.length - 1];

  const sortedByGuests = [...listings].sort(
    (a, b) => (b.maxGuests || 2) - (a.maxGuests || 2)
  );
  const largest = sortedByGuests[0];

  const sortedByAmenities = [...listings].sort(
    (a, b) => (b.amenities?.length || 0) - (a.amenities?.length || 0)
  );
  const richest = sortedByAmenities[0];

  const rated = listings.filter(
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
  if (listings.length >= 2) {
    if (lowest.price === highest.price) {
      differences.push(
        `All compared stays are priced identically at ₹${lowest.price.toLocaleString("en-IN")} per night.`
      );
    } else {
      differences.push(
        `Nightly rates span ₹${lowest.price.toLocaleString("en-IN")} (${lowest.title}) to ₹${highest.price.toLocaleString("en-IN")} (${highest.title}), a ₹${(highest.price - lowest.price).toLocaleString("en-IN")} difference.`
      );
    }

    const differingAmenities = allAmenities.filter((am) => {
      const countWith = listings.filter((l) =>
        (l.amenities || []).includes(am)
      ).length;
      return countWith > 0 && countWith < listings.length;
    });
    if (differingAmenities.length > 0) {
      differences.push(
        `Differentiating amenities across these stays: ${differingAmenities.join(", ")}.`
      );
    } else if (allAmenities.length > 0) {
      differences.push(
        `All compared stays share the exact same listed amenities (${allAmenities.join(", ")}).`
      );
    }

    const capacities = new Set(listings.map((l) => l.maxGuests || 2));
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
    listings,
    allAmenities,
    highlights,
    differences,
  };
}

module.exports = { buildComparisonData };
