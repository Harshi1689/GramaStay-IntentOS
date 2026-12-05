const mongoose = require("mongoose");
const Listing = require("../models/listing");
const User = require("../models/user");
const IntentLog = require("../models/intentLog");
const { buildListingQuery } = require("../utils/listingValidator");
const { buildWorkflowPlan } = require("./workflowPlanner");
const { buildComparisonData } = require("./comparisonService");
const { canManageListing } = require("../middleware/auth");

function markStep(step, status, detail, startTime) {
  step.status = status;
  step.detail = detail;
  step.durationMs = Math.max(1, Date.now() - startTime);
}

function verifyListingsAgainstParams(listings, params) {
  const checks = [];
  const requestedCount = params.limit ? Number(params.limit) : null;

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
          ? "0 listings returned to verify location."
          : allLocMatch
          ? `All ${listings.length} stays match ${params.location}.`
          : "Some stays did not match requested location.",
    });
  }

  if (params.maxPrice !== undefined) {
    const budget = Number(params.maxPrice);
    const allUnderBudget = listings.every((l) => Number(l.price) <= budget);
    checks.push({
      name: `Price <= ₹${budget.toLocaleString("en-IN")}/night`,
      passed: listings.length > 0 && allUnderBudget,
      detail:
        listings.length === 0
          ? "0 listings returned to verify budget."
          : allUnderBudget
          ? `All ${listings.length} stays are at or below ₹${budget.toLocaleString("en-IN")}.`
          : "One or more stays exceeded budget.",
    });
  }

  if (params.guests !== undefined) {
    const g = Number(params.guests);
    const allFit = listings.every((l) => (l.maxGuests || 2) >= g);
    checks.push({
      name: `Accommodates ${g}+ guests`,
      passed: listings.length > 0 && allFit,
      detail:
        listings.length === 0
          ? "0 listings returned to verify guest capacity."
          : allFit
          ? `All ${listings.length} stays accommodate ${g}+ guests.`
          : "Guest capacity mismatch detected.",
    });
  }

  if (Array.isArray(params.amenities) && params.amenities.length > 0) {
    const allHaveAmenities = listings.every((l) =>
      params.amenities.every((am) => (l.amenities || []).includes(am))
    );
    checks.push({
      name: `Includes amenities (${params.amenities.join(", ")})`,
      passed: listings.length > 0 && allHaveAmenities,
      detail:
        listings.length === 0
          ? "0 listings returned to verify amenities."
          : allHaveAmenities
          ? "All required amenities verified on every stay."
          : "Missing requested amenities on one or more stays.",
    });
  }

  let status = "verified";
  if (listings.length === 0) {
    status = "empty";
  } else if (requestedCount && listings.length < requestedCount) {
    status = "partial_match";
    checks.push({
      name: `Requested count (${requestedCount})`,
      passed: false,
      detail: `Requested ${requestedCount} stays, but only ${listings.length} matched all constraints.`,
    });
  } else if (requestedCount) {
    checks.push({
      name: `Requested count (${requestedCount})`,
      passed: true,
      detail: `Returned all ${listings.length} requested stays.`,
    });
  }

  const allChecksPassed =
    listings.length > 0 && checks.every((c) => c.passed);

  return {
    verified: allChecksPassed,
    status,
    checks,
  };
}

async function resolveListingTarget(params) {
  if (params.listingId && mongoose.Types.ObjectId.isValid(params.listingId)) {
    return Listing.findById(params.listingId).lean();
  }
  if (params.listingTitle) {
    const rx = new RegExp(
      params.listingTitle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"),
      "i"
    );
    return Listing.findOne({ title: rx }).lean();
  }
  return null;
}

async function executeWorkflow({
  parsedIntent,
  rawPrompt,
  user = null,
  sessionId = "",
  confirmed = false,
}) {
  const steps = buildWorkflowPlan(parsedIntent);
  const params = parsedIntent.params || {};
  const errors = [];
  let executionResult = {
    ok: false,
    layoutMode: "list",
    summary: "",
    matchedCount: 0,
    requestedCount: params.limit || null,
    listings: [],
    comparison: null,
    recoveryActions: [],
  };
  let verification = {
    verified: false,
    status: "failed",
    checks: [],
  };
  let overallStatus = "completed";

  // Helper to mark remaining untouched steps as failed/clarification when halting early
  const findStep = (op) => steps.find((s) => s.operation === op);

  // ---- 1. CLARIFY / UNKNOWN ----
  if (
    parsedIntent.intentType === "CLARIFY_REQUEST" ||
    parsedIntent.intentType === "UNKNOWN_INTENT"
  ) {
    const clarifyStep = findStep("REQUEST_CLARIFICATION");
    const t0 = Date.now();
    const msg =
      parsedIntent.clarificationQuestion ||
      "Please specify a destination, budget, or accommodation task.";
    if (clarifyStep) markStep(clarifyStep, "requires_clarification", msg, t0);
    overallStatus = "requires_clarification";
    verification = {
      verified: false,
      status: "requires_clarification",
      checks: [{ name: "Intent completeness", passed: false, detail: msg }],
    };
    executionResult = {
      ok: false,
      layoutMode: "clarification",
      summary: msg,
      matchedCount: 0,
      listings: [],
      recoveryActions: [
        {
          label: "Find 3 Coorg homestays under ₹2,000",
          prompt:
            "Find three homestays in Coorg for two people under ₹2000 with Wi-Fi and parking. Compare them based on price and facilities.",
        },
        {
          label: "Show stays with Wi-Fi & parking",
          prompt: "Find stays with Wi-Fi and parking",
        },
      ],
    };
  }

  // ---- 2. SEARCH / FILTER / COMPARE ----
  else if (
    ["SEARCH_LISTINGS", "FILTER_LISTINGS", "COMPARE_PROPERTIES"].includes(
      parsedIntent.intentType
    )
  ) {
    const sValidate = findStep("VALIDATE_CONSTRAINTS");
    const sQuery = findStep("QUERY_LISTINGS_DB");
    const sRank = findStep("RANK_AND_SELECT");
    const sCompare = findStep("BUILD_COMPARISON_MATRIX");
    const sVerify = findStep("VERIFY_EXECUTION");

    const tVal = Date.now();
    if (
      params.minPrice !== undefined &&
      params.maxPrice !== undefined &&
      Number(params.minPrice) > Number(params.maxPrice)
    ) {
      markStep(
        sValidate,
        "failed",
        "Minimum price exceeds maximum budget.",
        tVal
      );
      errors.push({
        code: "INVALID_BUDGET_RANGE",
        message: "Minimum price cannot be greater than maximum budget.",
        recoveryHint: "Adjust your price ceiling and re-run the workflow.",
      });
      overallStatus = "failed";
    } else {
      const constraintSummary = [
        params.location ? `location=${params.location}` : null,
        params.maxPrice ? `maxPrice=₹${params.maxPrice}` : null,
        params.guests ? `guests>=${params.guests}` : null,
        params.propertyType ? `type=${params.propertyType}` : null,
        params.amenities?.length ? `amenities=${params.amenities.join(",")}` : null,
      ]
        .filter(Boolean)
        .join("; ");
      markStep(
        sValidate,
        "completed",
        constraintSummary || "Validated open search across all available stays.",
        tVal
      );

      // Query DB
      const tQ = Date.now();
      const { filter, sortOption, limit } = buildListingQuery({
        ...params,
        amenities: params.amenities,
      });

      const effectiveSort =
        params.sort ||
        (parsedIntent.intentType === "COMPARE_PROPERTIES"
          ? { price: 1, rating: -1 }
          : sortOption);

      let matches = await Listing.find(filter)
        .sort(effectiveSort)
        .limit(limit || 24)
        .lean();

      // Check for unknown destination when 0 matches and location was requested
      if (matches.length === 0 && params.location) {
        const knownLocs = await Listing.distinct("location", {
          isAvailable: true,
        });
        const locLower = params.location.toLowerCase();
        const locationExists = knownLocs.some((loc) =>
          loc.toLowerCase().includes(locLower)
        );

        if (!locationExists) {
          markStep(
            sQuery,
            "failed",
            `Destination "${params.location}" has no active GramaStay properties.`,
            tQ
          );
          if (sRank) markStep(sRank, "failed", "Skipped due to unknown destination.", tQ);
          if (sCompare) markStep(sCompare, "failed", "Skipped due to unknown destination.", tQ);
          if (sVerify) markStep(sVerify, "failed", "0 matching stays returned.", tQ);

          errors.push({
            code: "UNKNOWN_DESTINATION",
            message: `No stays found in "${params.location}".`,
            recoveryHint: `Available destinations include: ${knownLocs.slice(0, 8).join(", ")}.`,
          });
          overallStatus = "failed";
          verification = {
            verified: false,
            status: "empty",
            checks: [
              {
                name: `Destination "${params.location}" exists`,
                passed: false,
                detail: `Available destinations: ${knownLocs.slice(0, 8).join(", ")}`,
              },
            ],
          };
          executionResult = {
            ok: false,
            layoutMode: "empty",
            summary: `No stays exist for "${params.location}". Try one of our verified destinations below.`,
            matchedCount: 0,
            requestedCount: params.limit || null,
            listings: [],
            recoveryActions: knownLocs.slice(0, 4).map((loc) => ({
              label: `Search stays in ${loc}`,
              prompt: `Find homestays in ${loc}${params.maxPrice ? ` under ₹${params.maxPrice}` : ""}`,
            })),
          };
        } else {
          // Location exists, constraints too strict
          markStep(
            sQuery,
            "completed",
            `Queried ${params.location}; 0 stays matched all combined filters.`,
            tQ
          );
          if (sRank) markStep(sRank, "completed", "0 candidates to rank.", tQ);
          if (sCompare)
            markStep(sCompare, "failed", "Need at least 1 property to build comparison.", tQ);

          verification = verifyListingsAgainstParams([], params);
          if (sVerify)
            markStep(sVerify, "completed", "Verified empty result accurately.", tQ);

          const cheapestInDest = await Listing.findOne({
            location: new RegExp(params.location, "i"),
            isAvailable: true,
          })
            .sort({ price: 1 })
            .lean();

          errors.push({
            code: "NO_MATCHING_PROPERTIES",
            message: `No stays in ${params.location} matched every constraint.`,
            recoveryHint: cheapestInDest
              ? `Lowest nightly rate in ${params.location} is ₹${cheapestInDest.price.toLocaleString("en-IN")} (${cheapestInDest.title}).`
              : "Try removing one amenity or raising your budget.",
          });
          overallStatus = "partial";
          executionResult = {
            ok: true,
            layoutMode: "empty",
            summary: `0 stays in ${params.location} satisfied all filters.`,
            matchedCount: 0,
            requestedCount: params.limit || null,
            listings: [],
            recoveryActions: [
              ...(cheapestInDest
                ? [
                    {
                      label: `Search ${params.location} under ₹${Math.max(cheapestInDest.price + 200, 2000)}`,
                      prompt: `Find stays in ${params.location} under ₹${Math.max(cheapestInDest.price + 200, 2000)}`,
                    },
                  ]
                : []),
              {
                label: `Show all stays in ${params.location}`,
                prompt: `Find stays in ${params.location}`,
              },
            ],
          };
        }
      } else {
        // Matches found (or 0 matches on non-location filter)
        markStep(
          sQuery,
          "completed",
          `Retrieved ${matches.length} matching ${matches.length === 1 ? "stay" : "stays"} from MongoDB.`,
          tQ
        );

        const tR = Date.now();
        markStep(
          sRank,
          "completed",
          `Ordered ${matches.length} ${matches.length === 1 ? "stay" : "stays"}${params.limit ? ` (requested up to ${params.limit})` : ""}.`,
          tR
        );

        let comparison = null;
        if (sCompare) {
          const tC = Date.now();
          if (matches.length >= 1) {
            comparison = buildComparisonData(matches);
            markStep(
              sCompare,
              "completed",
              `Built comparison matrix across ${matches.length} stays and ${comparison.allAmenities.length} amenities.`,
              tC
            );
          } else {
            markStep(sCompare, "failed", "No properties available to compare.", tC);
          }
        }

        const tV = Date.now();
        verification = verifyListingsAgainstParams(matches, params);
        markStep(
          sVerify,
          verification.status === "empty" ? "failed" : "completed",
          verification.status === "partial_match"
            ? `Partial match: requested ${params.limit}, found ${matches.length}.`
            : verification.status === "empty"
            ? "0 matching properties found."
            : `All ${verification.checks.length} constraint checks verified.`,
          tV
        );

        if (verification.status === "partial_match") {
          overallStatus = "partial";
        } else if (verification.status === "empty") {
          overallStatus = "partial";
          errors.push({
            code: "NO_MATCHING_PROPERTIES",
            message: "No properties matched the selected filters.",
            recoveryHint: "Try increasing your budget ceiling or removing an amenity.",
          });
        }

        const summary =
          matches.length === 0
            ? "No properties matched the specified filters."
            : verification.status === "partial_match"
            ? `Requested ${params.limit} stays, but only ${matches.length} matched all constraints.`
            : parsedIntent.intentType === "COMPARE_PROPERTIES"
            ? `Compared ${matches.length} verified stays${params.location ? ` in ${params.location}` : ""}.`
            : `Found ${matches.length} verified ${matches.length === 1 ? "stay" : "stays"}${params.location ? ` in ${params.location}` : ""}.`;

        executionResult = {
          ok: matches.length > 0,
          layoutMode:
            matches.length === 0
              ? "empty"
              : parsedIntent.intentType === "COMPARE_PROPERTIES"
              ? "comparison"
              : "results",
          summary,
          matchedCount: matches.length,
          requestedCount: params.limit || null,
          listings: matches,
          comparison,
          recoveryActions:
            verification.status === "partial_match" && params.maxPrice
              ? [
                  {
                    label: `Increase budget to ₹${Number(params.maxPrice) + 1000}`,
                    prompt: rawPrompt.replace(
                      String(params.maxPrice),
                      String(Number(params.maxPrice) + 1000)
                    ),
                  },
                ]
              : [],
        };
      }
    }
  }

  // ---- 3. VIEW_PROPERTY ----
  else if (parsedIntent.intentType === "VIEW_PROPERTY") {
    const sResolve = findStep("RESOLVE_LISTING");
    const sVerify = findStep("VERIFY_EXECUTION");
    const t0 = Date.now();
    const listing = await resolveListingTarget(params);

    if (!listing) {
      markStep(sResolve, "failed", "Could not match a property ID or title.", t0);
      markStep(sVerify, "requires_clarification", "Ask user which stay to open.", t0);
      overallStatus = "requires_clarification";
      errors.push({
        code: "PROPERTY_NOT_FOUND",
        message: "Target property was not specified or not found.",
        recoveryHint: "Provide a property title in quotes or open one from Explore Stays.",
      });
      verification = {
        verified: false,
        status: "requires_clarification",
        checks: [{ name: "Target property resolved", passed: false, detail: "No matching property found." }],
      };
      executionResult = {
        ok: false,
        layoutMode: "clarification",
        summary: "Please specify the property title (in quotes) or listing ID you want to view.",
        matchedCount: 0,
        listings: [],
      };
    } else {
      markStep(sResolve, "completed", `Resolved "${listing.title}" (${listing._id}).`, t0);
      markStep(sVerify, "completed", "Property record verified.", t0);
      verification = {
        verified: true,
        status: "verified",
        checks: [{ name: "Property record exists", passed: true, detail: listing.title }],
      };
      executionResult = {
        ok: true,
        layoutMode: "property_detail",
        summary: `Opened details for ${listing.title} in ${listing.location}.`,
        matchedCount: 1,
        listings: [listing],
        redirectTo: `/listings/${listing._id}`,
      };
    }
  }

  // ---- 4. SAVE_PROPERTY ----
  else if (parsedIntent.intentType === "SAVE_PROPERTY") {
    const sAuth = findStep("CHECK_AUTH");
    const sResolve = findStep("RESOLVE_LISTING");
    const sSave = findStep("SAVE_LISTING_DB");
    const sVerify = findStep("VERIFY_EXECUTION");
    const t0 = Date.now();

    if (!user) {
      markStep(sAuth, "failed", "Authentication required to save properties.", t0);
      if (sResolve) markStep(sResolve, "pending", "Blocked pending sign-in.", t0);
      if (sSave) markStep(sSave, "pending", "Blocked pending sign-in.", t0);
      if (sVerify) markStep(sVerify, "failed", "Unauthenticated action prevented.", t0);
      overallStatus = "failed";
      errors.push({
        code: "UNAUTHENTICATED",
        message: "Guests must sign in before saving properties.",
        recoveryHint: "Sign in at /login and retry saving.",
      });
      verification = {
        verified: false,
        status: "failed",
        checks: [{ name: "Authenticated user session", passed: false, detail: "No active user session." }],
      };
      executionResult = {
        ok: false,
        layoutMode: "auth_required",
        summary: "Sign in required to save stays to your shortlist.",
        matchedCount: 0,
        listings: [],
        actionLink: { label: "Sign In", href: "/login" },
      };
    } else {
      markStep(sAuth, "completed", `Authenticated as ${user.email}.`, t0);
      const listing = await resolveListingTarget(params);
      if (!listing) {
        markStep(sResolve, "requires_clarification", "No matching listing title or ID specified.", t0);
        markStep(sSave, "pending", "Waiting for target property.", t0);
        markStep(sVerify, "requires_clarification", "Target property missing.", t0);
        overallStatus = "requires_clarification";
        verification = {
          verified: false,
          status: "requires_clarification",
          checks: [{ name: "Target property resolved", passed: false, detail: "Specify a listing title or ID." }],
        };
        executionResult = {
          ok: false,
          layoutMode: "clarification",
          summary: "Which property would you like to save? Include its name in quotes or listing ID.",
          matchedCount: 0,
          listings: [],
        };
      } else {
        markStep(sResolve, "completed", `Found "${listing.title}".`, t0);
        const updatedUser = await User.findByIdAndUpdate(
          user._id,
          { $addToSet: { savedListings: listing._id } },
          { returnDocument: "after" }
        ).lean();
        markStep(sSave, "completed", `Added "${listing.title}" to saved shortlist.`, t0);
        const savedOk = (updatedUser.savedListings || []).some(
          (id) => String(id) === String(listing._id)
        );
        markStep(sVerify, savedOk ? "completed" : "failed", "Verified property in user's savedListings.", t0);
        verification = {
          verified: savedOk,
          status: savedOk ? "verified" : "failed",
          checks: [{ name: "Saved in MongoDB user shortlist", passed: savedOk, detail: listing.title }],
        };
        executionResult = {
          ok: savedOk,
          layoutMode: "saved",
          summary: `Saved "${listing.title}" to your shortlist.`,
          matchedCount: 1,
          listings: [listing],
          actionLink: { label: "View Saved Stays", href: "/saved" },
        };
      }
    }
  }

  // ---- 5. VIEW_SAVED_PROPERTIES ----
  else if (parsedIntent.intentType === "VIEW_SAVED_PROPERTIES") {
    const sAuth = findStep("CHECK_AUTH");
    const sFetch = findStep("FETCH_SAVED_DB");
    const sVerify = findStep("VERIFY_EXECUTION");
    const t0 = Date.now();

    if (!user) {
      markStep(sAuth, "failed", "Authentication required to view saved properties.", t0);
      if (sFetch) markStep(sFetch, "pending", "Blocked pending sign-in.", t0);
      if (sVerify) markStep(sVerify, "failed", "Unauthenticated action prevented.", t0);
      overallStatus = "failed";
      errors.push({
        code: "UNAUTHENTICATED",
        message: "You must be signed in to view saved properties.",
        recoveryHint: "Sign in at /login.",
      });
      verification = {
        verified: false,
        status: "failed",
        checks: [{ name: "Authenticated user session", passed: false, detail: "No active session." }],
      };
      executionResult = {
        ok: false,
        layoutMode: "auth_required",
        summary: "Please sign in to access your saved properties.",
        matchedCount: 0,
        listings: [],
        actionLink: { label: "Sign In", href: "/login" },
      };
    } else {
      markStep(sAuth, "completed", `Authenticated as ${user.email}.`, t0);
      const uDoc = await User.findById(user._id).populate("savedListings").lean();
      const savedList = (uDoc?.savedListings || []).filter(Boolean);
      markStep(sFetch, "completed", `Retrieved ${savedList.length} saved stays.`, t0);
      markStep(sVerify, "completed", "Verified saved list integrity.", t0);
      verification = {
        verified: true,
        status: savedList.length > 0 ? "verified" : "empty",
        checks: [
          {
            name: "Fetched user savedListings",
            passed: true,
            detail: `${savedList.length} saved accommodations found.`,
          },
        ],
      };
      executionResult = {
        ok: true,
        layoutMode: "saved",
        summary:
          savedList.length > 0
            ? `Loaded ${savedList.length} saved ${savedList.length === 1 ? "property" : "properties"}.`
            : "Your saved list is currently empty.",
        matchedCount: savedList.length,
        listings: savedList,
        actionLink: { label: "Open Saved Page", href: "/saved" },
      };
    }
  }

  // ---- 6. CREATE_LISTING ----
  else if (parsedIntent.intentType === "CREATE_LISTING") {
    const sRole = findStep("CHECK_OWNER_ROLE");
    const sPrep = findStep("PREPARE_CREATE_WORKFLOW");
    const t0 = Date.now();

    if (!user) {
      markStep(sRole, "failed", "Sign in required to create listings.", t0);
      markStep(sPrep, "pending", "Blocked pending authentication.", t0);
      overallStatus = "failed";
      errors.push({
        code: "UNAUTHENTICATED",
        message: "Sign in as a Property Host to create listings.",
        recoveryHint: "Sign in at /login.",
      });
      verification = {
        verified: false,
        status: "failed",
        checks: [{ name: "Authenticated host session", passed: false, detail: "Not signed in." }],
      };
      executionResult = {
        ok: false,
        layoutMode: "auth_required",
        summary: "Please sign in with a Property Host account to publish a listing.",
        matchedCount: 0,
        listings: [],
        actionLink: { label: "Sign In", href: "/login" },
      };
    } else if (user.role !== "owner" && user.role !== "admin") {
      markStep(sRole, "failed", `Account role "${user.role}" cannot publish listings.`, t0);
      markStep(sPrep, "pending", "Requires Property Host role.", t0);
      overallStatus = "failed";
      errors.push({
        code: "FORBIDDEN_ROLE",
        message: "Traveler accounts cannot publish listings directly.",
        recoveryHint: "Enable Host Mode from your profile page first.",
      });
      verification = {
        verified: false,
        status: "failed",
        checks: [{ name: "Host owner role verified", passed: false, detail: `Current role is ${user.role}.` }],
      };
      executionResult = {
        ok: false,
        layoutMode: "permission_denied",
        summary: "Host Mode is required to create a new listing. Enable it on your profile.",
        matchedCount: 0,
        listings: [],
        actionLink: { label: "Enable Host Mode on Profile", href: "/profile" },
      };
    } else {
      markStep(sRole, "completed", `Authorized host: ${user.name} (${user.role}).`, t0);
      markStep(sPrep, "completed", "Host listing creation workflow ready.", t0);
      verification = {
        verified: true,
        status: "verified",
        checks: [{ name: "Host permission verified", passed: true, detail: `Authorized as ${user.role}.` }],
      };
      executionResult = {
        ok: true,
        layoutMode: "workflow_action",
        summary: "Permission verified. Proceed to the property creation form to publish your stay.",
        matchedCount: 0,
        listings: [],
        actionLink: { label: "Open Create Listing Form", href: "/listings/new" },
      };
    }
  }

  // ---- 7. UPDATE_LISTING / DELETE_LISTING ----
  else if (
    parsedIntent.intentType === "UPDATE_LISTING" ||
    parsedIntent.intentType === "DELETE_LISTING"
  ) {
    const isDelete = parsedIntent.intentType === "DELETE_LISTING";
    const sOwn = findStep("CHECK_LISTING_OWNERSHIP");
    const t0 = Date.now();

    if (!user) {
      markStep(sOwn, "failed", "Authentication required before modifying listings.", t0);
      overallStatus = "failed";
      errors.push({
        code: "UNAUTHENTICATED",
        message: "Sign in to manage your property listings.",
        recoveryHint: "Sign in at /login.",
      });
      verification = {
        verified: false,
        status: "failed",
        checks: [{ name: "Authenticated owner session", passed: false, detail: "Not signed in." }],
      };
      executionResult = {
        ok: false,
        layoutMode: "auth_required",
        summary: "Please sign in to edit or delete your property listings.",
        matchedCount: 0,
        listings: [],
        actionLink: { label: "Sign In", href: "/login" },
      };
    } else {
      const target = await resolveListingTarget(params);
      if (!target) {
        const myListings = await Listing.find({ owner: user._id }).lean();
        markStep(
          sOwn,
          "requires_clarification",
          "Specify which listing ID or quoted title to manage.",
          t0
        );
        overallStatus = "requires_clarification";
        verification = {
          verified: false,
          status: "requires_clarification",
          checks: [{ name: "Target listing specified", passed: false, detail: "Listing title/ID missing." }],
        };
        executionResult = {
          ok: false,
          layoutMode: "clarification",
          summary:
            myListings.length > 0
              ? `Which of your ${myListings.length} listings would you like to ${isDelete ? "delete" : "update"}?`
              : "You have no listings owned by your account yet.",
          matchedCount: myListings.length,
          listings: myListings,
          actionLink: { label: "Open My Listings", href: "/my-listings" },
        };
      } else if (!canManageListing(user, target)) {
        markStep(
          sOwn,
          "failed",
          `Permission denied: "${target.title}" belongs to another host.`,
          t0
        );
        overallStatus = "failed";
        errors.push({
          code: "FORBIDDEN_NOT_OWNER",
          message: "You do not have permission to modify another owner's listing.",
          recoveryHint: "Only the property owner can edit or delete this stay.",
        });
        verification = {
          verified: false,
          status: "failed",
          checks: [{ name: "Ownership verified", passed: false, detail: "Current user is not the owner." }],
        };
        executionResult = {
          ok: false,
          layoutMode: "permission_denied",
          summary: `Blocked: only the owner of "${target.title}" can modify or delete it.`,
          matchedCount: 0,
          listings: [],
        };
      } else {
        markStep(sOwn, "completed", `Ownership verified for "${target.title}".`, t0);

        if (!isDelete) {
          const sPrep = findStep("PREPARE_UPDATE_WORKFLOW");
          markStep(sPrep, "completed", "Ready to edit property details.", t0);
          verification = {
            verified: true,
            status: "verified",
            checks: [{ name: "Ownership verified", passed: true, detail: target.title }],
          };
          executionResult = {
            ok: true,
            layoutMode: "workflow_action",
            summary: `Ownership confirmed for "${target.title}". Open the editor to update details.`,
            matchedCount: 1,
            listings: [target],
            actionLink: {
              label: `Edit "${target.title}"`,
              href: `/listings/${target._id}/edit`,
            },
          };
        } else {
          const sConf = findStep("CONFIRM_DESTRUCTIVE_ACTION");
          const sDel = findStep("DELETE_LISTING_DB");
          const sVerify = findStep("VERIFY_EXECUTION");

          if (!confirmed) {
            markStep(
              sConf,
              "requires_clarification",
              `Explicit confirmation required before deleting "${target.title}".`,
              t0
            );
            overallStatus = "requires_clarification";
            verification = {
              verified: false,
              status: "requires_clarification",
              checks: [
                {
                  name: "Explicit confirmation for destructive action",
                  passed: false,
                  detail: `Awaiting user confirmation to delete "${target.title}".`,
                },
              ],
            };
            executionResult = {
              ok: false,
              layoutMode: "confirmation_required",
              summary: `Confirmation required: permanently delete "${target.title}"?`,
              matchedCount: 1,
              listings: [target],
              confirmationPayload: {
                rawPrompt,
                listingId: String(target._id),
                listingTitle: target.title,
              },
            };
          } else {
            markStep(sConf, "completed", "User explicitly confirmed deletion.", t0);
            await Listing.findByIdAndDelete(target._id);
            markStep(sDel, "completed", `Deleted "${target.title}" from MongoDB.`, t0);
            const checkGone = await Listing.findById(target._id);
            markStep(sVerify, !checkGone ? "completed" : "failed", "Confirmed deletion in database.", t0);
            verification = {
              verified: !checkGone,
              status: !checkGone ? "verified" : "failed",
              checks: [{ name: "Record removed from MongoDB", passed: !checkGone, detail: target.title }],
            };
            executionResult = {
              ok: !checkGone,
              layoutMode: "workflow_action",
              summary: `Permanently deleted "${target.title}".`,
              matchedCount: 0,
              listings: [],
              actionLink: { label: "View My Listings", href: "/my-listings" },
            };
          }
        }
      }
    }
  }

  // ---- 8. DIAGNOSE_LISTING ("Find why my listing is not appearing") ----
  else if (parsedIntent.intentType === "DIAGNOSE_LISTING") {
    const sAuth = findStep("CHECK_AUTH");
    const sAudit = findStep("DIAGNOSE_OWNER_LISTINGS");
    const sVerify = findStep("VERIFY_EXECUTION");
    const t0 = Date.now();

    if (!user) {
      markStep(sAuth, "failed", "Sign in to inspect your host listings.", t0);
      markStep(sAudit, "pending", "Blocked pending authentication.", t0);
      markStep(sVerify, "failed", "Cannot inspect owner listings anonymously.", t0);
      overallStatus = "failed";
      errors.push({
        code: "UNAUTHENTICATED",
        message: "Sign in to diagnose your own listing visibility.",
        recoveryHint: "Sign in at /login.",
      });
      verification = {
        verified: false,
        status: "failed",
        checks: [{ name: "Authenticated host session", passed: false, detail: "Not signed in." }],
      };
      executionResult = {
        ok: false,
        layoutMode: "auth_required",
        summary: "Please sign in so IntentOS can inspect your listed properties.",
        matchedCount: 0,
        listings: [],
        actionLink: { label: "Sign In", href: "/login" },
      };
    } else {
      markStep(sAuth, "completed", `Authenticated as ${user.email}.`, t0);
      const ownListings = await Listing.find({ owner: user._id }).lean();
      const diagnostics = [];

      if (ownListings.length === 0) {
        diagnostics.push({
          title: "No listings owned by this account",
          issue: "Your account currently has 0 properties in MongoDB.",
          fix: "Create a listing at /listings/new or verify you signed in with the host account.",
        });
      } else {
        for (const item of ownListings) {
          const issues = [];
          if (item.isAvailable === false) {
            issues.push("Marked unavailable (isAvailable: false) so public search hides it.");
          }
          if (!item.amenities || item.amenities.length === 0) {
            issues.push("Has 0 amenities tagged; searches filtering for wifi/parking will exclude it.");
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

      markStep(sAudit, "completed", `Audited ${ownListings.length} owner listings.`, t0);
      markStep(sVerify, "completed", "Diagnostic report compiled from real records.", t0);
      verification = {
        verified: true,
        status: "verified",
        checks: [
          {
            name: "Audited owner properties",
            passed: true,
            detail: `Checked ${ownListings.length} listings for availability, amenities, and pricing.`,
          },
        ],
      };
      executionResult = {
        ok: true,
        layoutMode: "diagnostic",
        summary:
          ownListings.length === 0
            ? "No listings are associated with your current account."
            : `Audited ${ownListings.length} properties for search visibility factors.`,
        matchedCount: ownListings.length,
        listings: ownListings,
        diagnostics,
      };
    }
  }

  // ---- 9. VIEW_HISTORY ----
  else if (parsedIntent.intentType === "VIEW_HISTORY") {
    const sFetch = findStep("FETCH_HISTORY_DB");
    const sVerify = findStep("VERIFY_EXECUTION");
    const t0 = Date.now();

    const historyQuery = user
      ? { user: user._id }
      : sessionId
      ? { sessionId }
      : { _id: null };

    const logs = await IntentLog.find(historyQuery)
      .sort({ createdAt: -1 })
      .limit(10)
      .lean();

    markStep(sFetch, "completed", `Retrieved ${logs.length} execution log entries.`, t0);
    markStep(sVerify, "completed", "History records verified.", t0);

    verification = {
      verified: true,
      status: logs.length > 0 ? "verified" : "empty",
      checks: [
        {
          name: "Loaded auditable IntentLog entries",
          passed: true,
          detail: `${logs.length} recent records returned.`,
        },
      ],
    };
    executionResult = {
      ok: true,
      layoutMode: "history",
      summary: `Found ${logs.length} recent workflow executions.`,
      matchedCount: logs.length,
      listings: [],
      historyItems: logs,
      actionLink: { label: "Open Full Action History", href: "/history" },
    };
  }

  // Persist auditable IntentLog in MongoDB (store compact listing summaries to keep docs lean)
  const loggedDoc = await IntentLog.create({
    user: user ? user._id : null,
    sessionId: sessionId || "",
    rawPrompt,
    parserSource: parsedIntent.parserSource || "deterministic",
    intentType: parsedIntent.intentType,
    confidence: parsedIntent.confidence,
    extractedParams: params,
    workflowSteps: steps,
    executionResult: {
      ok: executionResult.ok,
      layoutMode: executionResult.layoutMode,
      summary: executionResult.summary,
      matchedCount: executionResult.matchedCount,
      requestedCount: executionResult.requestedCount || null,
      listingIds: (executionResult.listings || []).map((l) => String(l._id)),
      listingTitles: (executionResult.listings || []).map((l) => l.title),
    },
    verification,
    errors,
    status: overallStatus,
  });

  if (user && rawPrompt) {
    await User.findByIdAndUpdate(user._id, {
      $push: {
        recentSearches: {
          $each: [
            {
              query: rawPrompt,
              intentType: parsedIntent.intentType,
              resultCount: executionResult.matchedCount || 0,
              createdAt: new Date(),
            },
          ],
          $position: 0,
          $slice: 15,
        },
      },
    });
  }

  return {
    logId: loggedDoc._id,
    createdAt: loggedDoc.createdAt,
    rawPrompt,
    parserSource: parsedIntent.parserSource || "deterministic",
    intentType: parsedIntent.intentType,
    confidence: parsedIntent.confidence,
    extractedParams: params,
    workflowSteps: steps,
    executionResult,
    verification,
    errors,
    status: overallStatus,
  };
}

module.exports = { executeWorkflow };
