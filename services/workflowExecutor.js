const mongoose = require("mongoose");
const Listing = require("../models/listing");
const User = require("../models/user");
const Booking = require("../models/booking");
const IntentLog = require("../models/intentLog");
const { buildListingQuery } = require("../utils/listingValidator");
const {
  validateCheckInOut,
  getTodayInTimezone,
  addDaysISO,
} = require("../utils/dateUtils");
const {
  checkListingAvailability,
  annotateAndFilterAvailability,
} = require("./availabilityService");
const {
  selectFromWorkingSet,
  rankWorkingSet,
} = require("./actionRegistry");
const { buildWorkflowPlan } = require("./workflowPlanner");
const { buildComparisonData } = require("./comparisonService");
const { retrieveKnowledge } = require("./ragService");
const { calculateBookingCharges } = require("./paymentService");
const { canManageListing } = require("../middleware/auth");

function recommendBestStay(listings = []) {
  if (!Array.isArray(listings) || listings.length === 0) return null;
  const sorted = [...listings].sort((a, b) => {
    const rDiff = (Number(b.rating) || 0) - (Number(a.rating) || 0);
    if (Math.abs(rDiff) > 0.01) return rDiff;
    const aDiff = (b.amenities?.length || 0) - (a.amenities?.length || 0);
    if (aDiff !== 0) return aDiff;
    return Number(a.price) - Number(b.price);
  });
  return sorted[0];
}

function verifySearchConstraints(listings, params) {
  const checks = [];
  const requestedCount = params.limit ? Number(params.limit) : null;
  const budgetValue = params.maxPricePerNight ?? params.maxPrice;

  if (params.location) {
    const locLower = params.location.toLowerCase();
    const allLocMatch = listings.every(
      (l) =>
        (l.location || "").toLowerCase().includes(locLower) ||
        (l.state || "").toLowerCase().includes(locLower) ||
        (l.country || "").toLowerCase().includes(locLower)
    );
    checks.push({
      name: `Location matches "${params.location}"`,
      passed: listings.length > 0 && allLocMatch,
      detail:
        listings.length === 0
          ? "0 listings returned."
          : allLocMatch
          ? `All ${listings.length} stays match ${params.location}.`
          : "Location mismatch detected.",
    });
  }

  if (budgetValue !== undefined) {
    const budget = Number(budgetValue);
    const allUnderBudget = listings.every((l) => Number(l.price) <= budget);
    checks.push({
      name: `Price <= ₹${budget.toLocaleString("en-IN")}/night`,
      passed: listings.length > 0 && allUnderBudget,
      detail:
        listings.length === 0
          ? "0 listings returned."
          : allUnderBudget
          ? `All ${listings.length} stays are ≤ ₹${budget.toLocaleString("en-IN")}/night.`
          : "One or more stays exceeded budget.",
    });
  }

  if (params.guests !== undefined) {
    const g = Number(params.guests);
    const allFit = listings.every((l) => (l.maxGuests || 2) >= g);
    checks.push({
      name: `Capacity >= ${g} guests`,
      passed: listings.length > 0 && allFit,
      detail:
        listings.length === 0
          ? "0 listings returned."
          : allFit
          ? `All ${listings.length} stays accommodate ${g}+ guests.`
          : "Capacity mismatch detected.",
    });
  }

  if (Array.isArray(params.amenities) && params.amenities.length > 0) {
    const allHaveAmenities = listings.every((l) =>
      params.amenities.every((am) => (l.amenities || []).includes(am))
    );
    checks.push({
      name: `Amenities (${params.amenities.join(", ")})`,
      passed: listings.length > 0 && allHaveAmenities,
      detail:
        listings.length === 0
          ? "0 listings returned."
          : allHaveAmenities
          ? "All required amenities verified."
          : "Missing requested amenities.",
    });
  }

  let partial = false;
  if (requestedCount && listings.length > 0 && listings.length < requestedCount) {
    partial = true;
    checks.push({
      name: `Requested count (${requestedCount})`,
      passed: false,
      detail: `Requested ${requestedCount} stays, but only ${listings.length} matched all constraints.`,
    });
  } else if (requestedCount && listings.length > 0) {
    checks.push({
      name: `Requested count (${requestedCount})`,
      passed: true,
      detail: `Returned ${listings.length} matching stays.`,
    });
  }

  return { checks, partial };
}

function applyInMemoryFilters(items, params) {
  const maxBudget = params.maxPricePerNight ?? params.maxPrice;
  return items.filter((item) => {
    if (params.location) {
      const loc = params.location.toLowerCase();
      const hit =
        (item.location || "").toLowerCase().includes(loc) ||
        (item.state || "").toLowerCase().includes(loc) ||
        (item.country || "").toLowerCase().includes(loc);
      if (!hit) return false;
    }
    if (maxBudget !== undefined && Number(item.price) > Number(maxBudget)) {
      return false;
    }
    if (params.minPrice !== undefined && Number(item.price) < Number(params.minPrice)) {
      return false;
    }
    if (params.guests !== undefined && (item.maxGuests || 2) < Number(params.guests)) {
      return false;
    }
    if (params.propertyType && item.propertyType !== params.propertyType) {
      return false;
    }
    if (Array.isArray(params.amenities) && params.amenities.length > 0) {
      const itemAm = item.amenities || [];
      if (!params.amenities.every((a) => itemAm.includes(a))) return false;
    }
    return true;
  });
}

function escapeRegex(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

async function getSupportedDestinations(excludeLocation = null) {
  const rows = await Listing.aggregate([
    { $match: { isAvailable: true } },
    {
      $group: {
        _id: "$location",
        state: { $first: "$state" },
        country: { $first: "$country" },
        count: { $sum: 1 },
        minPrice: { $min: "$price" },
      },
    },
    { $sort: { count: -1, minPrice: 1, _id: 1 } },
  ]);

  const mapped = rows.map((r) => ({
    location: r._id,
    state: r.state || "",
    country: r.country || "India",
    count: r.count,
    minPrice: r.minPrice,
  }));

  if (!excludeLocation) return mapped;
  const excl = String(excludeLocation).trim().toLowerCase();
  return mapped.filter((d) => d.location.toLowerCase() !== excl);
}

function extractPreservedSearchParams(params = {}, activeCheckIn = null, activeCheckOut = null, activeGuests = null) {
  const preserved = {};
  const maxBudget = params.maxPricePerNight ?? params.maxPrice;
  if (maxBudget !== undefined && maxBudget !== null) preserved.maxPricePerNight = Number(maxBudget);
  if (params.minPrice !== undefined && params.minPrice !== null) preserved.minPrice = Number(params.minPrice);
  const guests = params.guests || activeGuests;
  if (guests && Number(guests) > 1) preserved.guests = Number(guests);
  const checkIn = params.checkIn || activeCheckIn;
  const checkOut = params.checkOut || activeCheckOut;
  if (checkIn && checkOut) {
    preserved.checkIn = checkIn;
    preserved.checkOut = checkOut;
  }
  if (params.propertyType) preserved.propertyType = params.propertyType;
  if (Array.isArray(params.amenities) && params.amenities.length > 0) {
    preserved.amenities = params.amenities;
  }
  if (params.limit) preserved.limit = Number(params.limit);
  return preserved;
}

async function resolveListingTarget(params, workingSet = []) {
  if (params.listingId && mongoose.Types.ObjectId.isValid(params.listingId)) {
    const inSet = workingSet.find(
      (l) => String(l._id) === String(params.listingId)
    );
    return inSet || (await Listing.findById(params.listingId).lean());
  }

  if (params.listingTitle) {
    const lowerTitle = params.listingTitle.toLowerCase();
    const inSet = workingSet.find((l) =>
      (l.title || "").toLowerCase().includes(lowerTitle)
    );
    if (inSet) return inSet;

    const rx = new RegExp(
      params.listingTitle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"),
      "i"
    );
    return Listing.findOne({ title: rx }).lean();
  }

  if (params.requiresExplicitSelection) {
    return null;
  }

  if (workingSet.length > 0 && params.selection) {
    return selectFromWorkingSet(workingSet, params.selection);
  }

  if (workingSet.length === 1) {
    return workingSet[0];
  }

  return null;
}

async function hydrateContextWorkingSet(conversationContext) {
  if (
    !conversationContext ||
    !Array.isArray(conversationContext.lastListingIds) ||
    conversationContext.lastListingIds.length === 0
  ) {
    return [];
  }
  const validIds = conversationContext.lastListingIds.filter((id) =>
    mongoose.Types.ObjectId.isValid(id)
  );
  if (validIds.length === 0) return [];

  const docs = await Listing.find({ _id: { $in: validIds } }).lean();
  const order = new Map(validIds.map((id, i) => [String(id), i]));
  docs.sort((a, b) => (order.get(String(a._id)) ?? 99) - (order.get(String(b._id)) ?? 99));
  return docs;
}

async function executeWorkflow({
  parsedIntent,
  rawPrompt,
  user = null,
  sessionId = "",
  confirmed = false,
  explicitConfirmed = undefined,
  conversationContext = null,
  referenceDate = new Date(),
}) {
  const steps = buildWorkflowPlan(parsedIntent);
  const stepOutcomes = new Map();
  const verificationChecks = [];
  const errors = [];
  const recoveryActions = [];

  const todayISO = getTodayInTimezone(referenceDate);
  let currentWorkingSet = await hydrateContextWorkingSet(conversationContext);
  let hasFreshWorkingSet = false;
  let comparison = null;
  let focusedListing = null;
  let savedListing = null;
  let unsavedListing = null;
  let bookingSummary = null;
  let bookingConfirmationPayload = null;
  let bookingRecord = null;
  let selectionPrompt = null;
  let diagnostics = null;
  let historyItems = null;
  let actionLink = null;
  let confirmationPayload = null;
  let listingDraft = null;
  let searchFeedback = null;
  let ragAnswer = null;
  let redirectTo = null;
  let intendedDestination = null;
  let requiresAuthRedirect = false;
  let partialFlag = false;
  let clarificationCount = 0;

  const isFreshSearchPrompt = /\b(find|search|discover|browse)\b/i.test(rawPrompt || "");
  let activeCheckIn =
    parsedIntent.params?.checkIn ||
    (!isFreshSearchPrompt ? conversationContext?.lastCheckIn : null) ||
    null;
  let activeCheckOut =
    parsedIntent.params?.checkOut ||
    (!isFreshSearchPrompt ? conversationContext?.lastCheckOut : null) ||
    null;
  let activeGuests =
    parsedIntent.params?.guests ||
    (!isFreshSearchPrompt ? conversationContext?.lastGuests : null) ||
    1;

  for (const step of steps) {
    const t0 = Date.now();
    const params = step.parameters || {};
    if (params.checkIn) activeCheckIn = params.checkIn;
    if (params.checkOut) activeCheckOut = params.checkOut;
    if (params.guests) activeGuests = params.guests;

    // Check upstream dependency completion
    const failedDep = (step.dependsOn || []).find((depId) => {
      const out = stepOutcomes.get(depId);
      return (
        !out ||
        out.status === "failed" ||
        out.status === "requires_clarification" ||
        out.status === "unavailable"
      );
    });

    if (failedDep) {
      const depOut = stepOutcomes.get(failedDep);
      const nextStatus =
        depOut?.status === "requires_clarification"
          ? "requires_clarification"
          : depOut?.status === "unavailable"
          ? "unavailable"
          : "failed";
      step.status = nextStatus;
      step.detail = `Waiting on prerequisite "${failedDep}" (${depOut?.status || "failed"}).`;
      step.durationMs = Math.max(1, Date.now() - t0);
      stepOutcomes.set(step.stepId, {
        status: nextStatus,
        workingSet: depOut?.workingSet || [],
        selectedListing: depOut?.selectedListing || null,
      });
      if (nextStatus === "requires_clarification") clarificationCount++;
      continue;
    }

    let depWorkingSet = [];
    let depSelectedListing = null;
    let depBookingId = null;
    for (const depId of step.dependsOn || []) {
      const out = stepOutcomes.get(depId);
      if (out?.workingSet?.length) {
        depWorkingSet = out.workingSet;
      }
      if (out?.selectedListing) {
        depSelectedListing = out.selectedListing;
      }
      if (out?.bookingId) {
        depBookingId = out.bookingId;
      }
    }
    const activeSet = depWorkingSet.length > 0 ? depWorkingSet : currentWorkingSet;

    // ---- 1. UNSUPPORTED / CLARIFY ----
    if (step.action === "UNKNOWN_INTENT") {
      const msg =
        params.reason ||
        parsedIntent.clarificationQuestion ||
        "This action is unavailable or unsupported by GramaStay IntentOS.";
      step.status = "unavailable";
      step.detail = msg;
      step.durationMs = Math.max(1, Date.now() - t0);
      errors.push({
        code: "UNSUPPORTED_ACTION",
        message: msg,
        recoveryHint:
          "Use supported stay search, availability check, comparison, shortlist saving, or booking actions.",
      });
      verificationChecks.push({
        name: "Action support check",
        passed: false,
        detail: msg,
      });
      stepOutcomes.set(step.stepId, { status: "unavailable", workingSet: [] });
      continue;
    }

    if (step.action === "CLARIFY_REQUEST") {
      const msg =
        params.reason ||
        parsedIntent.clarificationQuestion ||
        "Please specify destination, dates, budget, or accommodation details.";
      step.status = "requires_clarification";
      step.detail = msg;
      step.durationMs = Math.max(1, Date.now() - t0);
      clarificationCount++;
      if (parsedIntent.dateResolution?.errorCode) {
        errors.push({
          code: parsedIntent.dateResolution.errorCode,
          message: msg,
          recoveryHint: `Today in Asia/Kolkata is ${todayISO}. Specify check-in and check-out with check-out after check-in.`,
        });
      }
      verificationChecks.push({
        name: "Objective clarity & date validation",
        passed: false,
        detail: msg,
      });
      recoveryActions.push(
        {
          label: "Find, compare, save & book in Coorg (today to tomorrow)",
          prompt:
            "Find three homestays in Coorg for two people, under ₹2,000 per night, with Wi-Fi and parking. Compare them based on price and facilities. Save the selected homestay, check in today, check out tomorrow, and book it.",
        },
        {
          label: "Compare 3 Coorg homestays <= ₹2,000",
          prompt:
            "Find three homestays in Coorg for two people, under ₹2,000 per night, with Wi-Fi and parking. Compare them based on price and facilities.",
        }
      );
      stepOutcomes.set(step.stepId, { status: step.status, workingSet: [] });
      continue;
    }

    // ---- 2. SEARCH_LISTINGS / FILTER_LISTINGS ----
    if (step.action === "SEARCH_LISTINGS" || step.action === "FILTER_LISTINGS") {
      const maxBudget = params.maxPricePerNight ?? params.maxPrice;
      if (
        params.minPrice !== undefined &&
        maxBudget !== undefined &&
        Number(params.minPrice) > Number(maxBudget)
      ) {
        step.status = "failed";
        step.detail = "Minimum price cannot exceed maximum nightly budget.";
        errors.push({
          code: "INVALID_BUDGET_RANGE",
          message: "Minimum price exceeds maximum budget.",
          recoveryHint: "Set minPrice <= maxPricePerNight.",
        });
        step.durationMs = Math.max(1, Date.now() - t0);
        stepOutcomes.set(step.stepId, { status: "failed", workingSet: [] });
        continue;
      }

      let matches = [];
      if (
        step.action === "FILTER_LISTINGS" &&
        step.dependsOn.length > 0 &&
        depWorkingSet.length > 0
      ) {
        matches = applyInMemoryFilters(depWorkingSet, params);
        if (params.limit) matches = matches.slice(0, params.limit);
      } else {
        const { filter, sortOption, limit } = buildListingQuery({
          ...params,
          maxPrice: maxBudget,
          amenities: params.amenities,
        });
        matches = await Listing.find(filter)
          .sort(sortOption)
          .limit(limit || 24)
          .lean();
      }

      if (matches.length === 0 && params.location) {
        const knownLocs = await Listing.distinct("location", {
          isAvailable: true,
        });
        const locLower = params.location.toLowerCase();
        const locationExists = knownLocs.some((loc) =>
          loc.toLowerCase().includes(locLower)
        );

        if (!locationExists) {
          const suggestedDestinations = await getSupportedDestinations();
          const preservedParams = extractPreservedSearchParams(
            params,
            activeCheckIn,
            activeCheckOut,
            activeGuests
          );
          searchFeedback = {
            type: "unsupported_destination",
            statusLabel: "No matches",
            heading: "We couldn't find that destination",
            description: `We don't currently have stays in "${params.location}". But don't worry — there are other beautiful places you can explore!`,
            requestedLocation: params.location,
            preservedParams,
            suggestedDestinations,
          };

          step.status = "failed";
          step.detail = `Destination "${params.location}" is not currently in our active directory.`;
          errors.push({
            code: "UNKNOWN_DESTINATION",
            message: `No stays found in "${params.location}".`,
            recoveryHint: `Available destinations: ${knownLocs.slice(0, 8).join(", ")}.`,
          });
          verificationChecks.push({
            name: `Destination lookup for "${params.location}"`,
            passed: false,
            detail: `Requested destination is not in the ${knownLocs.length} active GramaStay locations.`,
          });
          suggestedDestinations.slice(0, 5).forEach((dest) =>
            recoveryActions.push({
              label: `Search stays in ${dest.location}`,
              prompt: `Find homestays in ${dest.location}${maxBudget ? ` under ₹${maxBudget}` : ""}`,
            })
          );
          step.durationMs = Math.max(1, Date.now() - t0);
          stepOutcomes.set(step.stepId, { status: "failed", workingSet: [] });
          continue;
        }
      }

      const { checks, partial } = verifySearchConstraints(matches, params);
      verificationChecks.push(...checks);
      if (partial) partialFlag = true;

      if (matches.length === 0) {
        partialFlag = true;
        const preservedParams = extractPreservedSearchParams(
          params,
          activeCheckIn,
          activeCheckOut,
          activeGuests
        );
        const hasRestrictiveFilters = Boolean(
          maxBudget !== undefined ||
            params.minPrice !== undefined ||
            (Array.isArray(params.amenities) && params.amenities.length > 0) ||
            (params.guests && Number(params.guests) > 1) ||
            params.propertyType ||
            params.q
        );
        let activeInLocation = 0;
        if (params.location) {
          activeInLocation = await Listing.countDocuments({
            location: new RegExp(escapeRegex(params.location), "i"),
            isAvailable: true,
          });
        }
        const suggestedDestinations = await getSupportedDestinations(params.location || null);

        if (params.location && (!hasRestrictiveFilters || activeInLocation === 0)) {
          searchFeedback = {
            type: "no_stays_available",
            statusLabel: "No matches",
            heading: `No stays available in ${params.location}`,
            description: "We couldn't find any stays matching your search right now.",
            requestedLocation: params.location,
            preservedParams,
            suggestedDestinations,
            suggestions: [
              "Remove active filters or adjust dates",
              "Explore other available destinations below",
            ],
          };
        } else {
          searchFeedback = {
            type: "restrictive_filters",
            statusLabel: "No matches",
            heading: "No stays match your preferences",
            description: params.location
              ? `We couldn't find stays in ${params.location} matching all of your selected budget, guest, or amenity filters.`
              : "No available properties matched all of your selected filters.",
            requestedLocation: params.location || null,
            preservedParams,
            suggestedDestinations,
            suggestions: [
              "Increase your maximum nightly budget",
              "Remove one or more amenity preferences",
              "Edit your search parameters",
            ],
          };
        }

        errors.push({
          code: "NO_MATCHING_PROPERTIES",
          message: `No stays matched all constraints${params.location ? ` in ${params.location}` : ""}.`,
          recoveryHint: "Try increasing your nightly budget or removing an amenity filter.",
        });
        if (params.location) {
          recoveryActions.push({
            label: `Show all stays in ${params.location}`,
            prompt: `Find stays in ${params.location}`,
          });
        }
      }

      currentWorkingSet = matches;
      hasFreshWorkingSet = true;
      step.status = matches.length > 0 ? "completed" : "failed";
      step.detail = `Retrieved ${matches.length} matching ${matches.length === 1 ? "stay" : "stays"} from MongoDB.`;
      step.durationMs = Math.max(1, Date.now() - t0);
      stepOutcomes.set(step.stepId, {
        status: step.status,
        workingSet: matches,
      });
      continue;
    }

    // ---- 3. RANK_LISTINGS ----
    if (step.action === "RANK_LISTINGS") {
      let sourceSet = activeSet;
      if (sourceSet.length === 0) {
        const { filter, sortOption } = buildListingQuery({
          ...params,
          maxPrice: params.maxPricePerNight ?? params.maxPrice,
        });
        sourceSet = await Listing.find(filter).sort(sortOption).limit(24).lean();
      }

      if (sourceSet.length === 0) {
        step.status = "failed";
        step.detail = "No candidate stays available to rank.";
        step.durationMs = Math.max(1, Date.now() - t0);
        stepOutcomes.set(step.stepId, { status: "failed", workingSet: [] });
        continue;
      }

      const sortMode = params.sort || "price_asc";
      const ranked = rankWorkingSet(sourceSet, sortMode, params.limit || null);
      currentWorkingSet = ranked;
      hasFreshWorkingSet = true;

      let ordinalPicked = null;
      if (params.ordinal && Number(params.ordinal) >= 1) {
        const idx = Number(params.ordinal) - 1;
        if (idx < ranked.length) {
          ordinalPicked = ranked[idx];
          focusedListing = ordinalPicked;
          verificationChecks.push({
            name: `Ordinal selection (#${params.ordinal} ${sortMode})`,
            passed: true,
            detail: `Selected #${params.ordinal}: "${ordinalPicked.title}" (₹${Number(ordinalPicked.price).toLocaleString("en-IN")}/night).`,
          });
        } else {
          partialFlag = true;
          verificationChecks.push({
            name: `Ordinal selection (#${params.ordinal} ${sortMode})`,
            passed: false,
            detail: `Requested #${params.ordinal} stay, but only ${ranked.length} stays were available.`,
          });
        }
      }

      if (params.limit && ranked.length < params.limit) {
        partialFlag = true;
        verificationChecks.push({
          name: `Rank top ${params.limit} (${sortMode})`,
          passed: false,
          detail: `Requested top ${params.limit}, but only ${ranked.length} eligible stays were available.`,
        });
      } else if (!params.ordinal) {
        verificationChecks.push({
          name: `Rank stays (${sortMode})`,
          passed: true,
          detail: `Selected top ${ranked.length} stays ordered by ${sortMode}.`,
        });
      }

      step.status = "completed";
      step.detail = ordinalPicked
        ? `Ranked ${ranked.length} stays by ${sortMode}; selected #${params.ordinal}: ${ordinalPicked.title}.`
        : `Ranked ${ranked.length} stays by ${sortMode}.`;
      step.durationMs = Math.max(1, Date.now() - t0);
      stepOutcomes.set(step.stepId, {
        status: "completed",
        workingSet: ranked,
        ...(ordinalPicked ? { selectedListing: ordinalPicked } : {}),
      });
      continue;
    }

    // ---- 4. CHECK_AVAILABILITY ----
    if (step.action === "CHECK_AVAILABILITY") {
      const checkIn = params.checkIn || activeCheckIn;
      const checkOut = params.checkOut || activeCheckOut;
      const guests = params.guests || activeGuests || 1;

      const dateCheck = validateCheckInOut(checkIn, checkOut, todayISO);
      if (!dateCheck.valid) {
        step.status = "requires_clarification";
        step.detail = dateCheck.errorMessage;
        clarificationCount++;
        errors.push({
          code: dateCheck.errorCode,
          message: dateCheck.errorMessage,
          recoveryHint: `Provide valid YYYY-MM-DD check-in and check-out dates (today is ${todayISO}).`,
        });
        verificationChecks.push({
          name: "Check-in & check-out dates valid",
          passed: false,
          detail: dateCheck.errorMessage,
        });
        step.durationMs = Math.max(1, Date.now() - t0);
        stepOutcomes.set(step.stepId, {
          status: "requires_clarification",
          workingSet: activeSet,
        });
        continue;
      }

      if (!checkIn || !checkOut) {
        step.status = "requires_clarification";
        step.detail = "Check-in and check-out dates are required to verify date-specific availability.";
        clarificationCount++;
        verificationChecks.push({
          name: "Dates provided for availability check",
          passed: false,
          detail: "Missing checkIn / checkOut dates.",
        });
        step.durationMs = Math.max(1, Date.now() - t0);
        stepOutcomes.set(step.stepId, {
          status: "requires_clarification",
          workingSet: activeSet,
        });
        continue;
      }

      let candidateSet = activeSet;
      if (candidateSet.length === 0 && params.listingId && mongoose.Types.ObjectId.isValid(params.listingId)) {
        const one = await Listing.findById(params.listingId).lean();
        if (one) candidateSet = [one];
      } else if (candidateSet.length === 0) {
        const { filter, sortOption, limit } = buildListingQuery({
          ...params,
          maxPrice: params.maxPricePerNight ?? params.maxPrice,
        });
        candidateSet = await Listing.find(filter)
          .sort(sortOption)
          .limit(limit || 12)
          .lean();
      }

      if (candidateSet.length === 0) {
        step.status = "failed";
        step.detail = "No candidate stays found to check availability.";
        step.durationMs = Math.max(1, Date.now() - t0);
        stepOutcomes.set(step.stepId, { status: "failed", workingSet: [] });
        continue;
      }

      const { availableListings, unavailableListings, nights } =
        await annotateAndFilterAvailability(candidateSet, {
          checkIn,
          checkOut,
          guests,
        });

      verificationChecks.push({
        name: `Date availability verified (${checkIn} to ${checkOut})`,
        passed: availableListings.length > 0,
        detail:
          availableListings.length > 0
            ? `${availableListings.length} of ${candidateSet.length} stays available for ${nights} ${nights === 1 ? "night" : "nights"} (${guests} ${guests === 1 ? "guest" : "guests"}).`
            : `0 of ${candidateSet.length} stays available for ${checkIn} to ${checkOut}.`,
      });

      if (availableListings.length === 0) {
        const suggestedDestinations = await getSupportedDestinations(params.location || null);
        searchFeedback = {
          type: "no_stays_available",
          statusLabel: "No matches",
          heading: params.location
            ? `No stays available in ${params.location}`
            : "No stays available for those dates",
          description: "We couldn't find any stays matching your search right now.",
          requestedLocation: params.location || null,
          preservedParams: extractPreservedSearchParams(params, checkIn, checkOut, guests),
          suggestedDestinations,
          suggestions: [
            "Try different check-in or check-out dates",
            "Relax budget or amenity filters",
            "Explore other available destinations below",
          ],
        };
        step.status = "failed";
        step.detail = `All ${unavailableListings.length} matching stays are unavailable from ${checkIn} to ${checkOut}.`;
        errors.push({
          code: "NO_STAYS_AVAILABLE_FOR_DATES",
          message: `No matching stays are available from ${checkIn} to ${checkOut}.`,
          recoveryHint: "Try shifting your check-in/check-out dates or relaxing filters.",
        });
        currentWorkingSet = [];
        hasFreshWorkingSet = true;
        step.durationMs = Math.max(1, Date.now() - t0);
        stepOutcomes.set(step.stepId, { status: "failed", workingSet: [] });
        continue;
      }

      currentWorkingSet = availableListings;
      hasFreshWorkingSet = true;
      step.status = "completed";
      step.detail =
        unavailableListings.length > 0
          ? `${availableListings.length} stays available from ${checkIn} to ${checkOut} (${unavailableListings.length} excluded due to existing bookings or capacity).`
          : `Confirmed all ${availableListings.length} stays are available from ${checkIn} to ${checkOut} (${nights} ${nights === 1 ? "night" : "nights"}).`;
      step.durationMs = Math.max(1, Date.now() - t0);
      stepOutcomes.set(step.stepId, {
        status: "completed",
        workingSet: availableListings,
      });
      continue;
    }

    // ---- 5. COMPARE_PROPERTIES ----
    if (step.action === "COMPARE_PROPERTIES") {
      let compareSet = activeSet;
      if (compareSet.length === 0) {
        const { filter, sortOption, limit } = buildListingQuery({
          ...params,
          maxPrice: params.maxPricePerNight ?? params.maxPrice,
        });
        compareSet = await Listing.find(filter)
          .sort(sortOption)
          .limit(limit || 3)
          .lean();
      }

      if (params.excludeSelected && conversationContext?.lastSelectedId && compareSet.length > 1) {
        const remaining = compareSet.filter(
          (l) => String(l._id) !== String(conversationContext.lastSelectedId)
        );
        if (remaining.length > 0) {
          compareSet = remaining;
        }
      }

      if (params.limit && compareSet.length > params.limit) {
        compareSet = compareSet.slice(0, params.limit);
      } else if (!params.limit && compareSet.length > 4) {
        compareSet = compareSet.slice(0, 4);
      }

      if (compareSet.length === 0) {
        step.status = "failed";
        step.detail = "No matching stays found to compare.";
        verificationChecks.push({
          name: "Comparison matrix generated",
          passed: false,
          detail: "0 properties available.",
        });
        step.durationMs = Math.max(1, Date.now() - t0);
        stepOutcomes.set(step.stepId, { status: "failed", workingSet: [] });
        continue;
      }

      comparison = buildComparisonData(compareSet, {
        checkIn: params.checkIn || activeCheckIn,
        checkOut: params.checkOut || activeCheckOut,
      });
      currentWorkingSet = comparison.listings;
      hasFreshWorkingSet = true;

      if (params.limit && compareSet.length < params.limit) {
        partialFlag = true;
        verificationChecks.push({
          name: `Comparison count (${params.limit} requested)`,
          passed: false,
          detail: `Only ${compareSet.length} matching ${compareSet.length === 1 ? "stay" : "stays"} available to compare.`,
        });
      } else {
        verificationChecks.push({
          name: "Comparison matrix generated",
          passed: true,
          detail: `Compared ${compareSet.length} stays on price${comparison.nights ? ` (${comparison.nights}-night total)` : ""}, Wi-Fi, parking, and ${comparison.allAmenities.length} total amenities.`,
        });
      }

      step.status = "completed";
      step.detail = `Generated side-by-side comparison across ${compareSet.length} properties.`;
      step.durationMs = Math.max(1, Date.now() - t0);
      stepOutcomes.set(step.stepId, {
        status: "completed",
        workingSet: comparison.listings,
      });
      continue;
    }

    // ---- 6. SAVE_PROPERTY ----
    if (step.action === "SAVE_PROPERTY") {
      const target =
        depSelectedListing || (await resolveListingTarget(params, activeSet));

      if (!target) {
        const recommended = recommendBestStay(activeSet);
        step.status = "requires_clarification";
        clarificationCount++;
        if (activeSet.length > 0 && recommended) {
          const msg = `You haven't selected which homestay to save and book yet. Based on rating, facilities, and price, we recommend "${recommended.title}" (₹${Number(recommended.price).toLocaleString("en-IN")}/night). Choose one below to continue.`;
          step.detail = msg;
          selectionPrompt = {
            message: msg,
            recommendedId: String(recommended._id),
            recommendedTitle: recommended.title,
            options: activeSet,
          };
          verificationChecks.push({
            name: "Selected stay specified",
            passed: false,
            detail: `Awaiting user selection among ${activeSet.length} matching stays (recommended: ${recommended.title}).`,
          });
        } else {
          step.detail = "Please specify which stay you would like to save.";
          verificationChecks.push({
            name: "Selected stay specified",
            passed: false,
            detail: "No listing ID, title, or active search results found.",
          });
        }
        step.durationMs = Math.max(1, Date.now() - t0);
        stepOutcomes.set(step.stepId, {
          status: "requires_clarification",
          workingSet: activeSet,
        });
        continue;
      }

      if (!user) {
        step.status = "failed";
        step.detail = `Sign in required before saving "${target.title}".`;
        intendedDestination = "/intent";
        requiresAuthRedirect = true;
        errors.push({
          code: "UNAUTHENTICATED",
          message: `Please sign in to save "${target.title}" to your shortlist.`,
          recoveryHint: "Sign in at /login and re-run this action.",
        });
        verificationChecks.push({
          name: "Authenticated session for save_stay",
          passed: false,
          detail: "Guest session cannot modify saved shortlist.",
        });
        focusedListing = target;
        actionLink = actionLink || { label: "Sign In to Continue", href: "/login" };
        step.durationMs = Math.max(1, Date.now() - t0);
        stepOutcomes.set(step.stepId, {
          status: "failed",
          workingSet: activeSet,
          selectedListing: target,
        });
        continue;
      }

      const updatedUser = await User.findByIdAndUpdate(
        user._id,
        { $addToSet: { savedListings: target._id } },
        { returnDocument: "after" }
      ).lean();

      const persistedInDb = await User.exists({
        _id: user._id,
        savedListings: target._id,
      });
      const verifiedInDb = Boolean(persistedInDb);
      savedListing = target;
      focusedListing = target;

      verificationChecks.push({
        name: `Saved "${target.title}" in MongoDB`,
        passed: verifiedInDb,
        detail: verifiedInDb
          ? `Confirmed in user shortlist (${updatedUser.savedListings.length} total saved).`
          : "Failed to verify saved listing in database.",
      });

      step.status = verifiedInDb ? "completed" : "failed";
      step.detail = verifiedInDb
        ? `Saved "${target.title}" (₹${Number(target.price).toLocaleString("en-IN")}/night) to your shortlist.`
        : "Database persistence verification failed.";
      step.durationMs = Math.max(1, Date.now() - t0);
      stepOutcomes.set(step.stepId, {
        status: step.status,
        workingSet: activeSet,
        selectedListing: target,
      });
      continue;
    }

    // ---- 7. UNSAVE_PROPERTY ----
    if (step.action === "UNSAVE_PROPERTY") {
      if (!user) {
        step.status = "failed";
        step.detail = "Authentication required to update saved properties.";
        errors.push({
          code: "UNAUTHENTICATED",
          message: "Please sign in to manage your saved stays.",
          recoveryHint: "Sign in at /login.",
        });
        step.durationMs = Math.max(1, Date.now() - t0);
        stepOutcomes.set(step.stepId, { status: "failed", workingSet: activeSet });
        continue;
      }

      const target =
        depSelectedListing || (await resolveListingTarget(params, activeSet));
      if (!target) {
        step.status = "requires_clarification";
        step.detail = "Specify which saved property to remove.";
        clarificationCount++;
        step.durationMs = Math.max(1, Date.now() - t0);
        stepOutcomes.set(step.stepId, {
          status: "requires_clarification",
          workingSet: activeSet,
        });
        continue;
      }

      const updatedUser = await User.findByIdAndUpdate(
        user._id,
        { $pull: { savedListings: target._id } },
        { returnDocument: "after" }
      ).lean();
      const removedOk = !(updatedUser?.savedListings || []).some(
        (id) => String(id) === String(target._id)
      );
      unsavedListing = target;
      verificationChecks.push({
        name: `Removed "${target.title}" from shortlist`,
        passed: removedOk,
        detail: removedOk ? "Verified removal in MongoDB." : "Still present in shortlist.",
      });
      step.status = removedOk ? "completed" : "failed";
      step.detail = `Removed "${target.title}" from your saved list.`;
      step.durationMs = Math.max(1, Date.now() - t0);
      stepOutcomes.set(step.stepId, {
        status: step.status,
        workingSet: activeSet,
        selectedListing: target,
      });
      continue;
    }

    // ---- 8. SHOW_BOOKING_SUMMARY ----
    if (step.action === "SHOW_BOOKING_SUMMARY") {
      const target =
        depSelectedListing || (await resolveListingTarget(params, activeSet));

      if (!target) {
        const recommended = recommendBestStay(activeSet);
        step.status = "requires_clarification";
        clarificationCount++;
        const msg = recommended
          ? `Select a homestay before preparing the booking summary (recommended: "${recommended.title}").`
          : "Select a homestay before preparing the booking summary.";
        step.detail = msg;
        if (!selectionPrompt && activeSet.length > 0 && recommended) {
          selectionPrompt = {
            message: msg,
            recommendedId: String(recommended._id),
            recommendedTitle: recommended.title,
            options: activeSet,
          };
        }
        step.durationMs = Math.max(1, Date.now() - t0);
        stepOutcomes.set(step.stepId, {
          status: "requires_clarification",
          workingSet: activeSet,
        });
        continue;
      }

      const checkIn = params.checkIn || activeCheckIn;
      const checkOut = params.checkOut || activeCheckOut;
      const guests = params.guests || activeGuests || 1;
      const dateCheck = validateCheckInOut(checkIn, checkOut, todayISO);

      if (!checkIn || !checkOut || !dateCheck.valid) {
        step.status = "requires_clarification";
        clarificationCount++;
        const msg =
          dateCheck.errorMessage ||
          "Please specify both check-in and check-out dates to prepare the booking summary.";
        step.detail = msg;
        verificationChecks.push({
          name: "Booking dates valid",
          passed: false,
          detail: msg,
        });
        step.durationMs = Math.max(1, Date.now() - t0);
        stepOutcomes.set(step.stepId, {
          status: "requires_clarification",
          workingSet: activeSet,
          selectedListing: target,
        });
        continue;
      }

      const avail = await checkListingAvailability(target, {
        checkIn,
        checkOut,
        guests,
      });

      if (!avail.available) {
        step.status = "failed";
        step.detail = avail.reason;
        errors.push({
          code: "STAY_UNAVAILABLE",
          message: `${target.title}: ${avail.reason}`,
          recoveryHint: "Select another stay or adjust dates/guest count.",
        });
        verificationChecks.push({
          name: `Availability confirmed for "${target.title}"`,
          passed: false,
          detail: avail.reason,
        });
        step.durationMs = Math.max(1, Date.now() - t0);
        stepOutcomes.set(step.stepId, {
          status: "failed",
          workingSet: activeSet,
          selectedListing: target,
        });
        continue;
      }

      bookingSummary = {
        listingId: String(target._id),
        title: target.title,
        location: target.location,
        state: target.state || "",
        country: target.country || "India",
        imageUrl: target.image?.url || "",
        checkIn,
        checkOut,
        nights: avail.nights,
        guests,
        pricePerNight: Number(target.price),
        totalPrice: avail.totalPrice,
        available: true,
        availabilityReason: avail.reason,
      };
      focusedListing = target;

      verificationChecks.push({
        name: `Booking summary verified for "${target.title}"`,
        passed: true,
        detail: `${avail.nights} ${avail.nights === 1 ? "night" : "nights"} (${checkIn} to ${checkOut}), ${guests} guests, total ₹${avail.totalPrice.toLocaleString("en-IN")}.`,
      });

      step.status = "completed";
      step.detail = `Booking summary ready: ${target.title} (${checkIn} to ${checkOut}, ${guests} guests, ₹${avail.totalPrice.toLocaleString("en-IN")}).`;
      step.durationMs = Math.max(1, Date.now() - t0);
      stepOutcomes.set(step.stepId, {
        status: "completed",
        workingSet: activeSet,
        selectedListing: target,
      });
      continue;
    }

    // ---- 9. BOOK_STAY ----
    if (step.action === "BOOK_STAY") {
      const target =
        depSelectedListing || (await resolveListingTarget(params, activeSet));
      if (!target) {
        step.status = "requires_clarification";
        step.detail = "Please select a homestay to book.";
        clarificationCount++;
        step.durationMs = Math.max(1, Date.now() - t0);
        stepOutcomes.set(step.stepId, {
          status: "requires_clarification",
          workingSet: activeSet,
        });
        continue;
      }

      const checkIn = params.checkIn || activeCheckIn;
      const checkOut = params.checkOut || activeCheckOut;
      const guests = params.guests || activeGuests || 1;
      const dateCheck = validateCheckInOut(checkIn, checkOut, todayISO);

      if (!checkIn || !checkOut || !dateCheck.valid) {
        step.status = "requires_clarification";
        clarificationCount++;
        step.detail =
          dateCheck.errorMessage ||
          "Check-in and check-out dates are required before booking.";
        step.durationMs = Math.max(1, Date.now() - t0);
        stepOutcomes.set(step.stepId, {
          status: "requires_clarification",
          workingSet: activeSet,
          selectedListing: target,
        });
        continue;
      }

      if (!user) {
        step.status = "failed";
        step.detail = "Sign in required to create a confirmed booking.";
        intendedDestination = "/intent";
        requiresAuthRedirect = true;
        errors.push({
          code: "UNAUTHENTICATED",
          message: "Please sign in before confirming your booking.",
          recoveryHint: "Sign in at /login and confirm the booking.",
        });
        verificationChecks.push({
          name: "Authenticated user for book_stay",
          passed: false,
          detail: "Guests must sign in to book a stay.",
        });
        actionLink = actionLink || { label: "Sign In to Book", href: "/login" };
        step.durationMs = Math.max(1, Date.now() - t0);
        stepOutcomes.set(step.stepId, {
          status: "failed",
          workingSet: activeSet,
          selectedListing: target,
        });
        continue;
      }

      const avail = await checkListingAvailability(target, {
        checkIn,
        checkOut,
        guests,
      });

      if (!avail.available) {
        step.status = "failed";
        step.detail = avail.reason;
        errors.push({
          code: "STAY_UNAVAILABLE",
          message: `${target.title}: ${avail.reason}`,
          recoveryHint: "Choose different dates or another available stay.",
        });
        verificationChecks.push({
          name: `Pre-booking availability check for "${target.title}"`,
          passed: false,
          detail: avail.reason,
        });
        step.durationMs = Math.max(1, Date.now() - t0);
        stepOutcomes.set(step.stepId, {
          status: "failed",
          workingSet: activeSet,
          selectedListing: target,
        });
        continue;
      }

      const shouldCreatePendingForCheckout = Boolean(
        params.createPendingForCheckout && !confirmed
      );
      const shouldExecuteDirectBooking = Boolean(
        confirmed === true || (params.autoConfirm === true && explicitConfirmed !== false)
      );

      if (!shouldExecuteDirectBooking && !shouldCreatePendingForCheckout) {
        step.status = "requires_clarification";
        clarificationCount++;
        step.detail = `Awaiting your confirmation to book "${target.title}" from ${checkIn} to ${checkOut} (₹${avail.totalPrice.toLocaleString("en-IN")}).`;
        bookingConfirmationPayload = {
          rawPrompt,
          listingId: String(target._id),
          listingTitle: target.title,
          checkIn,
          checkOut,
          nights: avail.nights,
          guests,
          pricePerNight: Number(target.price),
          totalPrice: avail.totalPrice,
        };
        verificationChecks.push({
          name: "Explicit user confirmation before booking",
          passed: false,
          detail: `Awaiting confirmation to create booking for "${target.title}".`,
        });
        step.durationMs = Math.max(1, Date.now() - t0);
        stepOutcomes.set(step.stepId, {
          status: "requires_clarification",
          workingSet: activeSet,
          selectedListing: target,
        });
        continue;
      }

      // Create Booking record (confirmed OR pending_payment awaiting Razorpay checkout) & verify in MongoDB
      const refCode = `GSB-${Date.now().toString(36).toUpperCase().slice(-6)}-${Math.random()
        .toString(36)
        .slice(2, 5)
        .toUpperCase()}`;

      const targetBookingStatus = shouldCreatePendingForCheckout ? "pending_payment" : "confirmed";
      const charges = shouldCreatePendingForCheckout
        ? calculateBookingCharges(target.price, avail.nights)
        : {
            subtotal: avail.totalPrice,
            taxesAndFees: 0,
            totalPayable: avail.totalPrice,
          };

      const createdBooking = await Booking.create({
        listing: target._id,
        user: user._id,
        guestName: user.name,
        guestEmail: user.email,
        guests,
        checkIn,
        checkOut,
        nights: avail.nights,
        pricePerNight: Number(target.price),
        subtotal: charges.subtotal,
        taxesAndFees: charges.taxesAndFees,
        totalPrice: charges.totalPayable,
        referenceCode: refCode,
        status: targetBookingStatus,
        paymentStatus: shouldCreatePendingForCheckout ? "unpaid" : "paid",
      });

      const verifiedBooking = await Booking.findById(createdBooking._id).lean();
      const persistedOk = Boolean(
        verifiedBooking && verifiedBooking.status === targetBookingStatus
      );

      if (!persistedOk) {
        step.status = "failed";
        step.detail = "Booking database verification failed.";
        errors.push({
          code: "BOOKING_PERSISTENCE_FAILED",
          message: "Booking could not be verified in MongoDB.",
          recoveryHint: "Please retry.",
        });
        step.durationMs = Math.max(1, Date.now() - t0);
        stepOutcomes.set(step.stepId, {
          status: "failed",
          workingSet: activeSet,
          selectedListing: target,
        });
        continue;
      }

      bookingRecord = {
        bookingId: String(verifiedBooking._id),
        referenceCode: verifiedBooking.referenceCode,
        listingId: String(target._id),
        listingTitle: target.title,
        location: target.location,
        checkIn: verifiedBooking.checkIn,
        checkOut: verifiedBooking.checkOut,
        nights: verifiedBooking.nights,
        guests: verifiedBooking.guests,
        pricePerNight: verifiedBooking.pricePerNight,
        subtotal: verifiedBooking.subtotal,
        taxesAndFees: verifiedBooking.taxesAndFees,
        totalPrice: verifiedBooking.totalPrice,
        status: verifiedBooking.status,
        paymentStatus: verifiedBooking.paymentStatus,
      };
      focusedListing = target;

      verificationChecks.push({
        name: shouldCreatePendingForCheckout
          ? `Pending booking created for checkout (${verifiedBooking.referenceCode})`
          : `Booking confirmed in MongoDB (${verifiedBooking.referenceCode})`,
        passed: true,
        detail: `${shouldCreatePendingForCheckout ? "Pending-payment booking" : "Confirmed booking"} ID ${verifiedBooking._id} for "${target.title}" (${checkIn} to ${checkOut}, ₹${verifiedBooking.totalPrice.toLocaleString("en-IN")}).`,
      });

      step.status = "completed";
      step.detail = shouldCreatePendingForCheckout
        ? `Created pending booking in MongoDB (Ref: ${verifiedBooking.referenceCode}, awaiting payment verification).`
        : `Booking confirmed in MongoDB (Ref: ${verifiedBooking.referenceCode}).`;
      step.durationMs = Math.max(1, Date.now() - t0);
      stepOutcomes.set(step.stepId, {
        status: "completed",
        workingSet: activeSet,
        selectedListing: target,
        bookingId: String(verifiedBooking._id),
      });
      continue;
    }

    // ---- 10. VIEW_PROPERTY ----
    if (step.action === "VIEW_PROPERTY") {
      const target =
        depSelectedListing || (await resolveListingTarget(params, activeSet));
      if (!target) {
        step.status = "requires_clarification";
        step.detail = "Could not identify which property to inspect.";
        clarificationCount++;
        verificationChecks.push({
          name: "Target property resolved",
          passed: false,
          detail: "No property title, ID, or active selection found.",
        });
        step.durationMs = Math.max(1, Date.now() - t0);
        stepOutcomes.set(step.stepId, {
          status: "requires_clarification",
          workingSet: activeSet,
        });
        continue;
      }

      const freshDoc = await Listing.findById(target._id).lean();
      focusedListing = freshDoc || target;
      if (!hasFreshWorkingSet && currentWorkingSet.length === 0) {
        currentWorkingSet = [focusedListing];
        hasFreshWorkingSet = true;
      }
      verificationChecks.push({
        name: `Loaded details for "${focusedListing.title}"`,
        passed: Boolean(freshDoc),
        detail: `Verified property record in ${focusedListing.location} (₹${Number(focusedListing.price).toLocaleString("en-IN")}/night).`,
      });
      step.status = "completed";
      step.detail = `Loaded full property details for "${focusedListing.title}".`;
      step.durationMs = Math.max(1, Date.now() - t0);
      stepOutcomes.set(step.stepId, {
        status: "completed",
        workingSet: activeSet,
        selectedListing: focusedListing,
      });
      continue;
    }

    // ---- 11. VIEW_SAVED_PROPERTIES ----
    if (step.action === "VIEW_SAVED_PROPERTIES") {
      if (!user) {
        step.status = "failed";
        step.detail = "Authentication required to view saved properties.";
        errors.push({
          code: "UNAUTHENTICATED",
          message: "You must be signed in to view saved properties.",
          recoveryHint: "Sign in at /login.",
        });
        verificationChecks.push({
          name: "Authenticated session for VIEW_SAVED_PROPERTIES",
          passed: false,
          detail: "No active session.",
        });
        actionLink = { label: "Sign In", href: "/login" };
        step.durationMs = Math.max(1, Date.now() - t0);
        stepOutcomes.set(step.stepId, { status: "failed", workingSet: [] });
        continue;
      }

      const uDoc = await User.findById(user._id).populate("savedListings").lean();
      const savedList = (uDoc?.savedListings || []).filter(Boolean);
      currentWorkingSet = savedList;
      hasFreshWorkingSet = true;
      verificationChecks.push({
        name: "Retrieved user savedListings",
        passed: true,
        detail: `${savedList.length} saved stays retrieved.`,
      });
      actionLink = { label: "Open Saved Page", href: "/saved" };
      step.status = "completed";
      step.detail = `Loaded ${savedList.length} saved accommodations.`;
      step.durationMs = Math.max(1, Date.now() - t0);
      stepOutcomes.set(step.stepId, {
        status: "completed",
        workingSet: savedList,
      });
      continue;
    }

    // ---- 12. CREATE_LISTING / UPDATE_LISTING / DELETE_LISTING / DIAGNOSE / HISTORY ----
    if (step.action === "CREATE_LISTING") {
      const checkInVal = params.checkIn || null;
      const checkOutVal = params.checkOut || null;
      if (checkInVal || checkOutVal) {
        const dc = validateCheckInOut(checkInVal, checkOutVal, todayISO);
        if (!dc.valid) {
          step.status = "failed";
          step.detail = dc.errorMessage;
          errors.push({
            code: dc.errorCode || "INVALID_DATES",
            message: dc.errorMessage,
            recoveryHint: "Provide valid YYYY-MM-DD check-in and check-out dates with check-out after check-in.",
          });
          step.durationMs = Math.max(1, Date.now() - t0);
          stepOutcomes.set(step.stepId, { status: "failed", workingSet: [] });
          continue;
        }
      }

      listingDraft = {
        title: params.title || params.listingTitle || "",
        description: params.description || "",
        imageUrl: params.imageUrl || "",
        price:
          params.price !== undefined && params.price !== null
            ? Number(params.price)
            : params.maxPrice !== undefined
            ? Number(params.maxPrice)
            : null,
        propertyType: params.propertyType || "homestay",
        maxGuests:
          params.maxGuests !== undefined && params.maxGuests !== null
            ? Number(params.maxGuests)
            : params.guests
            ? Number(params.guests)
            : 2,
        location: params.location || "",
        state: params.state || "",
        country: params.country || "India",
        amenities: Array.isArray(params.amenities) ? params.amenities : [],
        hostName: params.hostName || "",
        houseRules: Array.isArray(params.houseRules) ? params.houseRules : [],
        checkIn: checkInVal || "",
        checkOut: checkOutVal || "",
      };

      if (!user) {
        step.status = "failed";
        step.detail = "Authentication required to create listings.";
        errors.push({
          code: "UNAUTHENTICATED",
          message: "Sign in as a Property Host to create listings.",
          recoveryHint: "Sign in at /login.",
        });
        actionLink = { label: "Sign In", href: "/login" };
        step.durationMs = Math.max(1, Date.now() - t0);
        stepOutcomes.set(step.stepId, { status: "failed", workingSet: [] });
        continue;
      }
      if (user.role !== "owner" && user.role !== "admin") {
        step.status = "failed";
        step.detail = `Account role "${user.role}" cannot publish listings.`;
        errors.push({
          code: "FORBIDDEN_ROLE",
          message: "Traveler accounts cannot publish listings directly.",
          recoveryHint: "Enable Host Mode from your profile page first.",
        });
        verificationChecks.push({
          name: "Host owner role verified",
          passed: false,
          detail: `Current role is ${user.role}.`,
        });
        actionLink = { label: "Enable Host Mode on Profile", href: "/profile" };
        step.durationMs = Math.max(1, Date.now() - t0);
        stepOutcomes.set(step.stepId, { status: "failed", workingSet: [] });
        continue;
      }

      const extractedSummary = [
        listingDraft.title || null,
        listingDraft.location || null,
        listingDraft.price !== null ? `₹${listingDraft.price}/night` : null,
      ]
        .filter(Boolean)
        .join(" · ");

      verificationChecks.push({
        name: "Host owner permission verified",
        passed: true,
        detail: `Authorized as ${user.role}.`,
      });
      verificationChecks.push({
        name: "Extracted listing draft validated",
        passed: true,
        detail: extractedSummary
          ? `Prepared pre-filled form data (${extractedSummary}) awaiting your review and submission.`
          : "Prepared Create Listing form link.",
      });
      actionLink = { label: "Create Listing", href: "/listings/new" };
      step.status = "completed";
      step.detail = extractedSummary
        ? `Extracted listing details (${extractedSummary}). Click Create Listing to review and publish.`
        : "Verified host permissions. Create Listing form is ready.";
      step.durationMs = Math.max(1, Date.now() - t0);
      stepOutcomes.set(step.stepId, { status: "completed", workingSet: [] });
      continue;
    }

    if (step.action === "UPDATE_LISTING" || step.action === "DELETE_LISTING") {
      const isDelete = step.action === "DELETE_LISTING";
      if (!user) {
        step.status = "failed";
        step.detail = "Authentication required before modifying listings.";
        errors.push({
          code: "UNAUTHENTICATED",
          message: "Sign in to manage your property listings.",
          recoveryHint: "Sign in at /login.",
        });
        actionLink = { label: "Sign In", href: "/login" };
        step.durationMs = Math.max(1, Date.now() - t0);
        stepOutcomes.set(step.stepId, { status: "failed", workingSet: [] });
        continue;
      }

      const target = await resolveListingTarget(
        { ...params, requiresExplicitSelection: false },
        activeSet
      );
      if (!target) {
        const myListings = await Listing.find({ owner: user._id }).lean();
        currentWorkingSet = myListings;
        hasFreshWorkingSet = true;
        step.status = "requires_clarification";
        step.detail = "Specify which listing ID or quoted title to manage.";
        clarificationCount++;
        actionLink = { label: "Open My Listings", href: "/my-listings" };
        step.durationMs = Math.max(1, Date.now() - t0);
        stepOutcomes.set(step.stepId, {
          status: "requires_clarification",
          workingSet: myListings,
        });
        continue;
      }

      if (!canManageListing(user, target)) {
        step.status = "failed";
        step.detail = `Permission denied: "${target.title}" belongs to another host.`;
        errors.push({
          code: "FORBIDDEN_NOT_OWNER",
          message: "You do not have permission to modify another owner's listing.",
          recoveryHint: "Only the property owner can edit or delete this stay.",
        });
        verificationChecks.push({
          name: "Listing ownership verified",
          passed: false,
          detail: "Current user is not the listing owner.",
        });
        step.durationMs = Math.max(1, Date.now() - t0);
        stepOutcomes.set(step.stepId, { status: "failed", workingSet: [] });
        continue;
      }

      if (!isDelete) {
        verificationChecks.push({
          name: "Listing ownership verified",
          passed: true,
          detail: target.title,
        });
        focusedListing = target;
        actionLink = {
          label: `Edit "${target.title}"`,
          href: `/listings/${target._id}/edit`,
        };
        step.status = "completed";
        step.detail = `Ownership verified for "${target.title}". Ready to edit.`;
        step.durationMs = Math.max(1, Date.now() - t0);
        stepOutcomes.set(step.stepId, {
          status: "completed",
          workingSet: [target],
          selectedListing: target,
        });
        continue;
      }

      if (!confirmed) {
        step.status = "requires_clarification";
        step.detail = `Explicit confirmation required before permanently deleting "${target.title}".`;
        clarificationCount++;
        verificationChecks.push({
          name: "Explicit confirmation for destructive delete",
          passed: false,
          detail: `Awaiting confirmation to delete "${target.title}".`,
        });
        confirmationPayload = {
          rawPrompt,
          listingId: String(target._id),
          listingTitle: target.title,
        };
        focusedListing = target;
        step.durationMs = Math.max(1, Date.now() - t0);
        stepOutcomes.set(step.stepId, {
          status: "requires_clarification",
          workingSet: [target],
          selectedListing: target,
        });
        continue;
      }

      await Listing.findByIdAndDelete(target._id);
      const stillExists = await Listing.findById(target._id);
      const removedOk = !stillExists;
      verificationChecks.push({
        name: `Deleted "${target.title}" from MongoDB`,
        passed: removedOk,
        detail: removedOk ? "Confirmed removal in database." : "Record still present.",
      });
      actionLink = { label: "View My Listings", href: "/my-listings" };
      step.status = removedOk ? "completed" : "failed";
      step.detail = removedOk
        ? `Permanently deleted "${target.title}".`
        : "Deletion verification failed.";
      step.durationMs = Math.max(1, Date.now() - t0);
      stepOutcomes.set(step.stepId, { status: step.status, workingSet: [] });
      continue;
    }

    if (step.action === "DIAGNOSE_LISTING") {
      if (!user) {
        step.status = "failed";
        step.detail = "Sign in to inspect your host listings.";
        errors.push({
          code: "UNAUTHENTICATED",
          message: "Sign in to diagnose your own listing visibility.",
          recoveryHint: "Sign in at /login.",
        });
        actionLink = { label: "Sign In", href: "/login" };
        step.durationMs = Math.max(1, Date.now() - t0);
        stepOutcomes.set(step.stepId, { status: "failed", workingSet: [] });
        continue;
      }

      const ownListings = await Listing.find({ owner: user._id }).lean();
      diagnostics = [];
      if (ownListings.length === 0) {
        diagnostics.push({
          title: "No listings owned by this account",
          issue: "Your account currently has 0 properties in MongoDB.",
          fix: "/listings/new",
        });
      } else {
        for (const item of ownListings) {
          const issues = [];
          if (item.isAvailable === false) {
            issues.push("Marked unavailable (isAvailable: false) so public search hides it.");
          }
          if (!item.amenities || item.amenities.length === 0) {
            issues.push("Has 0 amenities tagged; amenity filters will exclude it.");
          }
          if (item.price > 2500) {
            issues.push(`Price (₹${item.price}) exceeds common budget searches (≤ ₹2,000).`);
          }
          diagnostics.push({
            listingId: String(item._id),
            title: item.title,
            location: item.location,
            issue:
              issues.length > 0
                ? issues.join(" ")
                : "No visibility blockers found; property is active and searchable.",
            fix: issues.length > 0 ? `/listings/${item._id}/edit` : `/listings/${item._id}`,
          });
        }
      }
      currentWorkingSet = ownListings;
      hasFreshWorkingSet = true;
      verificationChecks.push({
        name: "Audited owner listings",
        passed: true,
        detail: `Inspected ${ownListings.length} properties.`,
      });
      step.status = "completed";
      step.detail = `Audited ${ownListings.length} owner listings.`;
      step.durationMs = Math.max(1, Date.now() - t0);
      stepOutcomes.set(step.stepId, {
        status: "completed",
        workingSet: ownListings,
      });
      continue;
    }

    if (step.action === "VIEW_HISTORY") {
      const historyQuery = user
        ? { user: user._id }
        : sessionId
        ? { sessionId }
        : { _id: null };

      historyItems = await IntentLog.find(historyQuery)
        .sort({ createdAt: -1 })
        .limit(10)
        .lean();
      verificationChecks.push({
        name: "Loaded auditable IntentLog entries",
        passed: true,
        detail: `${historyItems.length} recent records returned.`,
      });
      actionLink = { label: "Open Full Action History", href: "/history" };
      step.status = "completed";
      step.detail = `Retrieved ${historyItems.length} execution log entries.`;
      step.durationMs = Math.max(1, Date.now() - t0);
      stepOutcomes.set(step.stepId, { status: "completed", workingSet: [] });
      continue;
    }

    // ---- 13. NAVIGATE_PAGE ----
    if (step.action === "NAVIGATE_PAGE") {
      const routeKey = String(params.routeKey || "").toUpperCase();
      let destUrl = params.targetUrl || "/";
      const pageTitle = params.pageTitle || "Requested Page";

      if (destUrl === "/compare") {
        const ctxIds = conversationContext?.lastListingIds || [];
        let idsToCompare = ctxIds.slice(0, 4);
        if (idsToCompare.length < 2 && user) {
          const uDoc = await User.findById(user._id).lean();
          idsToCompare = (uDoc?.savedListings || []).map((id) => String(id)).slice(0, 4);
        }
        if (idsToCompare.length > 0) {
          destUrl = `/compare?ids=${encodeURIComponent(idsToCompare.join(","))}`;
        }
      }

      const authRoutes = new Set(["/saved", "/profile", "/my-listings", "/bookings"]);
      if (authRoutes.has(destUrl.split("?")[0]) && !user) {
        intendedDestination = destUrl;
        requiresAuthRedirect = true;
        redirectTo = `/login?next=${encodeURIComponent(destUrl)}`;
        actionLink = { label: `Sign In to Open ${pageTitle}`, href: redirectTo };
        step.status = "requires_clarification";
        clarificationCount++;
        step.detail = `Sign in required to access ${pageTitle}. Redirecting to Sign In and preserving your destination.`;
        verificationChecks.push({
          name: `Preserve destination (${destUrl}) through Sign In`,
          passed: true,
          detail: "Destination stored in session so login continues automatically.",
        });
        step.durationMs = Math.max(1, Date.now() - t0);
        stepOutcomes.set(step.stepId, { status: "requires_clarification", workingSet: [] });
        continue;
      }

      if (destUrl.split("?")[0] === "/my-listings" && user && user.role !== "owner" && user.role !== "admin") {
        redirectTo = "/profile";
        actionLink = { label: "Enable Host Mode on Profile", href: "/profile" };
        step.status = "requires_clarification";
        clarificationCount++;
        step.detail = "Host access required for My Listings. Opening Profile to enable Host Mode.";
        step.durationMs = Math.max(1, Date.now() - t0);
        stepOutcomes.set(step.stepId, { status: "requires_clarification", workingSet: [] });
        continue;
      }

      if (routeKey === "LOGIN" && user) {
        destUrl = "/profile";
      }

      redirectTo = destUrl;
      actionLink = { label: `Open ${pageTitle}`, href: destUrl };
      verificationChecks.push({
        name: `Resolved navigation target (${pageTitle})`,
        passed: true,
        detail: `Verified route ${destUrl} ready for immediate navigation.`,
      });
      step.status = "completed";
      step.detail = `Navigating to ${pageTitle} (${destUrl}).`;
      step.durationMs = Math.max(1, Date.now() - t0);
      stepOutcomes.set(step.stepId, { status: "completed", workingSet: [] });
      continue;
    }

    // ---- 14B. CANCEL_BOOKING ----
    if (step.action === "CANCEL_BOOKING") {
      if (!user) {
        intendedDestination = "/bookings";
        requiresAuthRedirect = true;
        step.status = "failed";
        step.detail = "Please sign in to cancel your pending booking.";
        errors.push({
          code: "UNAUTHENTICATED",
          message: "Authentication required to cancel bookings.",
          recoveryHint: "Sign in to manage your bookings.",
        });
        step.durationMs = Math.max(1, Date.now() - t0);
        stepOutcomes.set(step.stepId, { status: "failed", workingSet: [] });
        continue;
      }

      const targetBooking =
        params.bookingId && mongoose.Types.ObjectId.isValid(params.bookingId)
          ? await Booking.findOne({ _id: params.bookingId, user: user._id })
          : await Booking.findOne({
              user: user._id,
              status: { $in: ["pending_payment", "payment_failed"] },
            }).sort({ updatedAt: -1 });

      if (!targetBooking) {
        step.status = "requires_clarification";
        clarificationCount++;
        step.detail = "You do not have any pending bookings awaiting payment right now.";
        verificationChecks.push({
          name: "Pending booking found to cancel",
          passed: false,
          detail: "No pending_payment or payment_failed bookings matched your account.",
        });
        actionLink = { label: "Open My Bookings", href: "/bookings" };
        step.durationMs = Math.max(1, Date.now() - t0);
        stepOutcomes.set(step.stepId, { status: "requires_clarification", workingSet: [] });
        continue;
      }

      targetBooking.status = "cancelled";
      targetBooking.paymentStatus = "cancelled";
      await targetBooking.save();

      const listingDoc = await Listing.findById(targetBooking.listing).lean();
      bookingRecord = {
        bookingId: String(targetBooking._id),
        referenceCode: targetBooking.referenceCode,
        listingId: String(targetBooking.listing),
        listingTitle: listingDoc ? listingDoc.title : "Selected stay",
        location: listingDoc ? listingDoc.location : "",
        checkIn: targetBooking.checkIn,
        checkOut: targetBooking.checkOut,
        nights: targetBooking.nights,
        guests: targetBooking.guests,
        pricePerNight: targetBooking.pricePerNight,
        totalPrice: targetBooking.totalPrice,
        status: "cancelled",
        paymentStatus: "cancelled",
      };

      verificationChecks.push({
        name: `Booking cancelled (${targetBooking.referenceCode})`,
        passed: true,
        detail: `Marked booking ${targetBooking._id} as cancelled in MongoDB.`,
      });
      actionLink = { label: "View Bookings", href: "/bookings" };
      step.status = "completed";
      step.detail = `Cancelled pending booking (${targetBooking.referenceCode}).`;
      step.durationMs = Math.max(1, Date.now() - t0);
      stepOutcomes.set(step.stepId, { status: "completed", workingSet: [] });
      continue;
    }

    // ---- 14. VIEW_BOOKINGS ----
    if (step.action === "VIEW_BOOKINGS") {
      if (!user) {
        intendedDestination = "/bookings";
        requiresAuthRedirect = true;
        redirectTo = `/login?next=${encodeURIComponent("/bookings")}`;
        actionLink = { label: "Sign In to View Bookings", href: redirectTo };
        step.status = "requires_clarification";
        clarificationCount++;
        step.detail = "Sign in required to view your bookings. Redirecting to Sign In.";
        step.durationMs = Math.max(1, Date.now() - t0);
        stepOutcomes.set(step.stepId, { status: "requires_clarification", workingSet: [] });
        continue;
      }

      const bookingCount = await Booking.countDocuments({ user: user._id });
      redirectTo = "/bookings";
      actionLink = { label: `Open My Bookings (${bookingCount})`, href: "/bookings" };
      verificationChecks.push({
        name: "Verified user bookings scope",
        passed: true,
        detail: `Found ${bookingCount} ${bookingCount === 1 ? "booking" : "bookings"} for ${user.email}.`,
      });
      step.status = "completed";
      step.detail = `Found ${bookingCount} ${bookingCount === 1 ? "booking" : "bookings"}. Opening Bookings page.`;
      step.durationMs = Math.max(1, Date.now() - t0);
      stepOutcomes.set(step.stepId, { status: "completed", workingSet: [] });
      continue;
    }

    // ---- 15. INITIATE_PAYMENT ----
    if (step.action === "INITIATE_PAYMENT") {
      const targetListingId =
        params.listingId ||
        (depSelectedListing ? String(depSelectedListing._id) : null) ||
        (focusedListing ? String(focusedListing._id) : null) ||
        conversationContext?.lastSelectedId ||
        null;

      const desiredCheckIn = params.checkIn || activeCheckIn || todayISO;
      const desiredCheckOut = params.checkOut || activeCheckOut || addDaysISO(desiredCheckIn, 1);
      const desiredGuests = params.guests || activeGuests || 1;

      if (!user) {
        const intendedPayUrl = targetListingId
          ? `/payment?listingId=${encodeURIComponent(targetListingId)}&checkIn=${encodeURIComponent(
              desiredCheckIn
            )}&checkOut=${encodeURIComponent(desiredCheckOut)}&guests=${encodeURIComponent(
              String(desiredGuests)
            )}`
          : "/payment";
        intendedDestination = intendedPayUrl;
        requiresAuthRedirect = true;
        redirectTo = `/login?next=${encodeURIComponent(intendedPayUrl)}`;
        actionLink = { label: "Sign In to Proceed to Payment", href: redirectTo };
        step.status = "requires_clarification";
        clarificationCount++;
        step.detail = "Sign in required before checkout. Redirecting to Sign In and preserving checkout destination.";
        verificationChecks.push({
          name: "Authenticated session required for payment",
          passed: true,
          detail: "Preserved checkout destination across login.",
        });
        step.durationMs = Math.max(1, Date.now() - t0);
        stepOutcomes.set(step.stepId, { status: "requires_clarification", workingSet: [] });
        continue;
      }

      let paymentHref = null;
      const resolvedBookingId =
        params.bookingId || depBookingId || bookingRecord?.bookingId || null;

      if (resolvedBookingId && mongoose.Types.ObjectId.isValid(resolvedBookingId)) {
        const bk = await Booking.findById(resolvedBookingId).lean();
        if (!bk || String(bk.user) !== String(user._id)) {
          step.status = "failed";
          step.detail = "Booking could not be accessed for checkout.";
          errors.push({
            code: "FORBIDDEN_BOOKING",
            message: "Booking not found or belongs to another user.",
            recoveryHint: "Open /bookings to select one of your bookings.",
          });
          step.durationMs = Math.max(1, Date.now() - t0);
          stepOutcomes.set(step.stepId, { status: "failed", workingSet: [] });
          continue;
        }
        if (bk.status === "cancelled") {
          step.status = "failed";
          step.detail = "Cannot initiate payment for a cancelled booking.";
          errors.push({
            code: "INVALID_BOOKING_STATUS",
            message: "This booking has been cancelled and cannot be paid.",
            recoveryHint: "Create a new booking to proceed to checkout.",
          });
          step.durationMs = Math.max(1, Date.now() - t0);
          stepOutcomes.set(step.stepId, { status: "failed", workingSet: [] });
          continue;
        }
        paymentHref = `/payment?bookingId=${encodeURIComponent(String(bk._id))}`;
        if (params.nextAfterPayment) {
          paymentHref += `&next=${encodeURIComponent(params.nextAfterPayment)}`;
        }
      } else if (targetListingId && mongoose.Types.ObjectId.isValid(targetListingId)) {
        const listingDoc = await Listing.findById(targetListingId).lean();
        if (listingDoc) {
          const avail = await checkListingAvailability(listingDoc, {
            checkIn: desiredCheckIn,
            checkOut: desiredCheckOut,
            guests: desiredGuests,
          });
          if (!avail.available) {
            step.status = "failed";
            step.detail = avail.reason;
            errors.push({
              code: "STAY_UNAVAILABLE",
              message: `${listingDoc.title}: ${avail.reason}`,
              recoveryHint: "Select another stay or adjust your check-in/out dates.",
            });
            step.durationMs = Math.max(1, Date.now() - t0);
            stepOutcomes.set(step.stepId, { status: "failed", workingSet: [] });
            continue;
          }
          paymentHref = `/payment?listingId=${encodeURIComponent(
            String(listingDoc._id)
          )}&checkIn=${encodeURIComponent(desiredCheckIn)}&checkOut=${encodeURIComponent(
            desiredCheckOut
          )}&guests=${encodeURIComponent(String(desiredGuests))}`;
        }
      }

      if (!paymentHref) {
        const existingPendingBooking = await Booking.findOne({
          user: user._id,
          status: { $in: ["pending_payment", "payment_failed"] },
        })
          .sort({ updatedAt: -1 })
          .lean();

        if (existingPendingBooking) {
          paymentHref = `/payment?bookingId=${encodeURIComponent(
            String(existingPendingBooking._id)
          )}`;
        }
      }

      if (!paymentHref) {
        step.status = "requires_clarification";
        clarificationCount++;
        step.detail =
          "Please select a homestay or create a booking first before proceeding to checkout.";
        verificationChecks.push({
          name: "Booking or stay selected for checkout",
          passed: false,
          detail: "No pending booking or active property selection found.",
        });
        recoveryActions.push(
          { label: "Find homestays in Coorg", prompt: "Find stays in Coorg under 2000" },
          { label: "Open Saved Stays", prompt: "Open saved stays" }
        );
        step.durationMs = Math.max(1, Date.now() - t0);
        stepOutcomes.set(step.stepId, { status: "requires_clarification", workingSet: [] });
        continue;
      }

      redirectTo = paymentHref;
      actionLink = { label: "Proceed to Razorpay Checkout", href: paymentHref };
      verificationChecks.push({
        name: "Checkout booking details validated",
        passed: true,
        detail: `Prepared secure checkout route: ${paymentHref}`,
      });
      step.status = "completed";
      step.detail = `Validated stay & dates. Opening Payment Checkout (${paymentHref}).`;
      step.durationMs = Math.max(1, Date.now() - t0);
      stepOutcomes.set(step.stepId, { status: "completed", workingSet: [] });
      continue;
    }

    // ---- 16. RETRIEVE_KNOWLEDGE (Local Vector RAG) ----
    if (step.action === "RETRIEVE_KNOWLEDGE") {
      const ragQuery = params.query || rawPrompt;
      const ragResult = await retrieveKnowledge(ragQuery, {
        topK: 4,
        location: params.location || null,
      });

      ragAnswer = {
        query: ragQuery,
        answer: ragResult.answer,
        sources: ragResult.sources,
        topScore: ragResult.topScore,
      };

      const listingIds = ragResult.sources
        .filter((s) => s.sourceType === "listing" && s.refId)
        .map((s) => s.refId);
      if (listingIds.length > 0) {
        const docs = await Listing.find({ _id: { $in: listingIds } }).lean();
        if (docs.length > 0) {
          currentWorkingSet = docs;
          hasFreshWorkingSet = true;
        }
      }

      verificationChecks.push({
        name: "Local Vector RAG retrieval",
        passed: ragResult.sources.length > 0,
        detail: `Retrieved ${ragResult.sources.length} grounded knowledge passages (top cosine/lexical score ${ragResult.topScore}).`,
      });
      step.status = "completed";
      step.detail = `Answered from ${ragResult.sources.length} verified MongoDB RAG documents.`;
      step.durationMs = Math.max(1, Date.now() - t0);
      stepOutcomes.set(step.stepId, {
        status: "completed",
        workingSet: currentWorkingSet,
      });
    }
  }

  // Compute aggregate status & adaptive layout mode
  const completedSteps = steps.filter((s) => s.status === "completed").length;
  const failedSteps = steps.filter(
    (s) => s.status === "failed" || s.status === "unavailable"
  ).length;

  let overallStatus = "completed";
  if (clarificationCount > 0 && completedSteps === 0) {
    overallStatus = "requires_clarification";
  } else if (failedSteps > 0 && completedSteps > 0) {
    overallStatus = "partial";
  } else if (clarificationCount > 0 && completedSteps > 0) {
    overallStatus = "partial";
  } else if (failedSteps > 0 && completedSteps === 0) {
    overallStatus = "failed";
  } else if (partialFlag) {
    overallStatus = "partial";
  }

  let layoutMode = "results";
  if (redirectTo) {
    layoutMode = "redirect";
  } else if (ragAnswer) {
    layoutMode = "rag_answer";
  } else if (bookingRecord) {
    layoutMode = "booking_confirmed";
  } else if (bookingConfirmationPayload) {
    layoutMode = "booking_confirmation_required";
  } else if (confirmationPayload) {
    layoutMode = "confirmation_required";
  } else if (selectionPrompt) {
    layoutMode = "selection_required";
  } else if (diagnostics) {
    layoutMode = "diagnostic";
  } else if (historyItems) {
    layoutMode = "history";
  } else if (comparison) {
    layoutMode = "comparison";
  } else if (focusedListing && (!hasFreshWorkingSet || currentWorkingSet.length <= 1)) {
    layoutMode = "property_detail";
  } else if (overallStatus === "requires_clarification") {
    layoutMode = "clarification";
  } else if (errors.some((e) => e.code === "UNAUTHENTICATED") && completedSteps === 0) {
    layoutMode = "auth_required";
  } else if (errors.some((e) => e.code.startsWith("FORBIDDEN")) && completedSteps === 0) {
    layoutMode = "permission_denied";
  } else if (hasFreshWorkingSet && currentWorkingSet.length === 0) {
    layoutMode = "empty";
  } else if (actionLink && currentWorkingSet.length === 0) {
    layoutMode = "workflow_action";
  }

  let verificationStatus = "verified";
  if (overallStatus === "requires_clarification") {
    verificationStatus = "requires_clarification";
  } else if (partialFlag) {
    verificationStatus = "partial_match";
  } else if (overallStatus === "failed") {
    verificationStatus = "failed";
  } else if (
    hasFreshWorkingSet &&
    currentWorkingSet.length === 0 &&
    !actionLink &&
    !historyItems
  ) {
    verificationStatus = "empty";
  }

  const allChecksPassed =
    verificationChecks.length > 0 && verificationChecks.every((c) => c.passed);

  const summaryParts = [];
  if (completedSteps > 0) {
    summaryParts.push(
      `Executed ${completedSteps} of ${steps.length} workflow ${steps.length === 1 ? "action" : "actions"}`
    );
  }
  if (bookingRecord) {
    if (bookingRecord.status === "pending_payment") {
      summaryParts.push(
        `pending booking created (${bookingRecord.referenceCode}) for "${bookingRecord.listingTitle}" — proceeding to Payment`
      );
    } else if (bookingRecord.status === "cancelled") {
      summaryParts.push(
        `cancelled pending booking (${bookingRecord.referenceCode}) for "${bookingRecord.listingTitle}"`
      );
    } else {
      summaryParts.push(
        `booking confirmed (${bookingRecord.referenceCode}) for "${bookingRecord.listingTitle}"`
      );
    }
  } else if (bookingSummary) {
    summaryParts.push(
      `booking summary ready for "${bookingSummary.title}" (${bookingSummary.checkIn} to ${bookingSummary.checkOut}, ₹${bookingSummary.totalPrice.toLocaleString("en-IN")})`
    );
  }
  if (comparison) {
    summaryParts.push(`compared ${comparison.listings.length} stays`);
  }
  if (savedListing) {
    summaryParts.push(`saved "${savedListing.title}"`);
  }
  if (selectionPrompt) {
    summaryParts.push(selectionPrompt.message);
  }
  if (focusedListing && !bookingRecord && !bookingSummary) {
    summaryParts.push(`loaded details for "${focusedListing.title}"`);
  }
  if (errors.length > 0) {
    summaryParts.push(errors.map((e) => e.message).join(" "));
  }
  if (partialFlag && !errors.length) {
    const partialCheck = verificationChecks.find((c) => !c.passed);
    if (partialCheck) summaryParts.push(partialCheck.detail);
  }

  const summary =
    summaryParts.join(" — ") ||
    parsedIntent.clarificationQuestion ||
    parsedIntent.objective ||
    "Workflow execution finished.";

  const finalListings = hasFreshWorkingSet ? currentWorkingSet : [];

  const executionResult = {
    ok: overallStatus === "completed" || completedSteps > 0,
    layoutMode,
    summary,
    matchedCount: finalListings.length,
    requestedCount: parsedIntent.params?.limit || null,
    listings: finalListings,
    comparison,
    focusedListing,
    savedListing,
    unsavedListing,
    selectionPrompt,
    bookingSummary,
    bookingConfirmationPayload,
    bookingRecord,
    diagnostics,
    historyItems,
    actionLink,
    redirectTo,
    intendedDestination,
    requiresAuthRedirect,
    ragAnswer,
    confirmationPayload,
    confirmationRequired: Boolean(bookingConfirmationPayload),
    listingDraft,
    searchFeedback,
    recoveryActions,
  };

  const verification = {
    verified: allChecksPassed && overallStatus === "completed",
    status: verificationStatus,
    checks: verificationChecks,
  };

  const loggedDoc = await IntentLog.create({
    user: user ? user._id : null,
    sessionId: sessionId || "",
    rawPrompt,
    objective: parsedIntent.objective || rawPrompt,
    parserSource: parsedIntent.parserSource || "deterministic",
    llmInfo: parsedIntent.llmInfo || null,
    intentType: parsedIntent.intentType,
    confidence: parsedIntent.confidence,
    extractedParams: parsedIntent.params || {},
    actions: parsedIntent.actions || [],
    workflowSteps: steps,
    executionResult: {
      ok: executionResult.ok,
      layoutMode: executionResult.layoutMode,
      summary: executionResult.summary,
      matchedCount: executionResult.matchedCount,
      requestedCount: executionResult.requestedCount,
      listingIds: finalListings.map((l) => String(l._id)),
      listingTitles: finalListings.map((l) => l.title),
      focusedListingId: focusedListing ? String(focusedListing._id) : null,
      savedListingId: savedListing ? String(savedListing._id) : null,
      bookingId: bookingRecord ? bookingRecord.bookingId : null,
      bookingRef: bookingRecord ? bookingRecord.referenceCode : null,
    },
    verification,
    errors,
    status: overallStatus,
  });

  if (listingDraft && executionResult.actionLink && executionResult.actionLink.href === "/listings/new") {
    executionResult.actionLink = {
      ...executionResult.actionLink,
      href: `/listings/new?fromIntent=${encodeURIComponent(String(loggedDoc._id))}`,
    };
  }

  if (user && rawPrompt) {
    await User.findByIdAndUpdate(user._id, {
      $push: {
        recentSearches: {
          $each: [
            {
              query: rawPrompt,
              intentType: parsedIntent.intentType,
              resultCount: finalListings.length,
              createdAt: new Date(),
            },
          ],
          $position: 0,
          $slice: 15,
        },
      },
    });
  }

  const nextContext =
    finalListings.length > 0 || focusedListing
      ? {
          lastObjective: parsedIntent.objective,
          lastLocation:
            parsedIntent.params?.location ||
            focusedListing?.location ||
            finalListings[0]?.location ||
            conversationContext?.lastLocation ||
            null,
          lastCheckIn: activeCheckIn || conversationContext?.lastCheckIn || null,
          lastCheckOut: activeCheckOut || conversationContext?.lastCheckOut || null,
          lastGuests: activeGuests || conversationContext?.lastGuests || null,
          lastListingIds:
            finalListings.length > 0
              ? finalListings.slice(0, 10).map((l) => String(l._id))
              : conversationContext?.lastListingIds || [],
          lastListingsSummary: finalListings.slice(0, 5).map((l) => ({
            id: String(l._id),
            title: l.title,
            location: l.location,
            price: l.price,
            rating: l.rating,
          })),
          lastSelectedId: focusedListing
            ? String(focusedListing._id)
            : conversationContext?.lastSelectedId || null,
          lastSelectedTitle: focusedListing
            ? focusedListing.title
            : conversationContext?.lastSelectedTitle || null,
          updatedAt: new Date().toISOString(),
        }
      : conversationContext;

  return {
    logId: loggedDoc._id,
    createdAt: loggedDoc.createdAt,
    rawPrompt,
    objective: parsedIntent.objective,
    parserSource: parsedIntent.parserSource || "deterministic",
    llmInfo: parsedIntent.llmInfo || null,
    intentType: parsedIntent.intentType,
    confidence: parsedIntent.confidence,
    extractedParams: parsedIntent.params || {},
    actions: parsedIntent.actions || [],
    workflowSteps: steps,
    executionResult,
    verification,
    errors,
    status: overallStatus,
    nextContext,
  };
}

module.exports = { executeWorkflow };
