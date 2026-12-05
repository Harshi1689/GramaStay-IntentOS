const mongoose = require("mongoose");
const Listing = require("../models/listing");
const { buildComparisonData } = require("../services/comparisonService");

exports.renderCompare = async (req, res) => {
  const rawIds = req.query.ids
    ? Array.isArray(req.query.ids)
      ? req.query.ids.join(",")
      : String(req.query.ids)
    : "";

  const validIds = rawIds
    .split(",")
    .map((id) => id.trim())
    .filter((id) => mongoose.Types.ObjectId.isValid(id))
    .slice(0, 4);

  const [selectedListings, availableListings] = await Promise.all([
    validIds.length > 0
      ? Listing.find({ _id: { $in: validIds } }).lean()
      : Promise.resolve([]),
    Listing.find({ isAvailable: true })
      .select("title location price propertyType maxGuests")
      .sort({ location: 1, price: 1 })
      .lean(),
  ]);

  // Preserve requested order
  const orderMap = new Map(validIds.map((id, idx) => [id, idx]));
  selectedListings.sort(
    (a, b) => (orderMap.get(String(a._id)) ?? 99) - (orderMap.get(String(b._id)) ?? 99)
  );

  const comparison = buildComparisonData(selectedListings);

  res.render("listings/compare.ejs", {
    comparison,
    selectedIds: validIds,
    availableListings,
  });
};
