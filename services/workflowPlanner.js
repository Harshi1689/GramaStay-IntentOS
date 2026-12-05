/**
 * Converts a validated parsed intent into a predefined, ordered list of
 * safe workflow steps. Never generates arbitrary code or dynamic queries.
 */
function buildWorkflowPlan(parsedIntent) {
  const { intentType, params = {} } = parsedIntent;

  switch (intentType) {
    case "COMPARE_PROPERTIES":
      return [
        {
          stepId: "step_validate_constraints",
          title: "Validate destination, budget, and guest constraints",
          operation: "VALIDATE_CONSTRAINTS",
          status: "pending",
        },
        {
          stepId: "step_query_listings",
          title: "Query MongoDB for matching available stays",
          operation: "QUERY_LISTINGS_DB",
          status: "pending",
        },
        {
          stepId: "step_rank_select",
          title: `Rank eligible stays & select top ${params.limit || 3}`,
          operation: "RANK_AND_SELECT",
          status: "pending",
        },
        {
          stepId: "step_build_comparison",
          title: "Generate price, rating, and facility comparison matrix",
          operation: "BUILD_COMPARISON_MATRIX",
          status: "pending",
        },
        {
          stepId: "step_verify_results",
          title: "Verify all returned stays satisfy requested constraints",
          operation: "VERIFY_EXECUTION",
          status: "pending",
        },
      ];

    case "SEARCH_LISTINGS":
    case "FILTER_LISTINGS":
      return [
        {
          stepId: "step_validate_constraints",
          title: "Validate destination and filter parameters",
          operation: "VALIDATE_CONSTRAINTS",
          status: "pending",
        },
        {
          stepId: "step_query_listings",
          title: "Query MongoDB listings collection",
          operation: "QUERY_LISTINGS_DB",
          status: "pending",
        },
        {
          stepId: "step_rank_select",
          title: "Sort and prepare matching accommodations",
          operation: "RANK_AND_SELECT",
          status: "pending",
        },
        {
          stepId: "step_verify_results",
          title: "Verify returned records against constraints",
          operation: "VERIFY_EXECUTION",
          status: "pending",
        },
      ];

    case "VIEW_PROPERTY":
      return [
        {
          stepId: "step_resolve_property",
          title: "Resolve target property identifier",
          operation: "RESOLVE_LISTING",
          status: "pending",
        },
        {
          stepId: "step_verify_results",
          title: "Verify property details and availability",
          operation: "VERIFY_EXECUTION",
          status: "pending",
        },
      ];

    case "SAVE_PROPERTY":
      return [
        {
          stepId: "step_check_auth",
          title: "Verify user authentication session",
          operation: "CHECK_AUTH",
          status: "pending",
        },
        {
          stepId: "step_resolve_property",
          title: "Locate target accommodation in MongoDB",
          operation: "RESOLVE_LISTING",
          status: "pending",
        },
        {
          stepId: "step_save_property",
          title: "Save property to user's shortlist",
          operation: "SAVE_LISTING_DB",
          status: "pending",
        },
        {
          stepId: "step_verify_results",
          title: "Verify saved state in user record",
          operation: "VERIFY_EXECUTION",
          status: "pending",
        },
      ];

    case "VIEW_SAVED_PROPERTIES":
      return [
        {
          stepId: "step_check_auth",
          title: "Verify user authentication session",
          operation: "CHECK_AUTH",
          status: "pending",
        },
        {
          stepId: "step_fetch_saved",
          title: "Retrieve user's saved accommodations from MongoDB",
          operation: "FETCH_SAVED_DB",
          status: "pending",
        },
        {
          stepId: "step_verify_results",
          title: "Verify saved listings list",
          operation: "VERIFY_EXECUTION",
          status: "pending",
        },
      ];

    case "CREATE_LISTING":
      return [
        {
          stepId: "step_check_auth",
          title: "Verify authenticated user and host owner role",
          operation: "CHECK_OWNER_ROLE",
          status: "pending",
        },
        {
          stepId: "step_prepare_form",
          title: "Prepare validated host listing creation workflow",
          operation: "PREPARE_CREATE_WORKFLOW",
          status: "pending",
        },
      ];

    case "UPDATE_LISTING":
      return [
        {
          stepId: "step_check_auth",
          title: "Verify user authentication and listing ownership",
          operation: "CHECK_LISTING_OWNERSHIP",
          status: "pending",
        },
        {
          stepId: "step_prepare_update",
          title: "Validate ownership and prepare listing editor",
          operation: "PREPARE_UPDATE_WORKFLOW",
          status: "pending",
        },
      ];

    case "DELETE_LISTING":
      return [
        {
          stepId: "step_check_auth",
          title: "Verify user authentication and listing ownership",
          operation: "CHECK_LISTING_OWNERSHIP",
          status: "pending",
        },
        {
          stepId: "step_confirm_destructive",
          title: "Require explicit confirmation before permanent deletion",
          operation: "CONFIRM_DESTRUCTIVE_ACTION",
          status: "pending",
        },
        {
          stepId: "step_delete_listing",
          title: "Delete verified owner listing from MongoDB",
          operation: "DELETE_LISTING_DB",
          status: "pending",
        },
        {
          stepId: "step_verify_results",
          title: "Confirm record removal",
          operation: "VERIFY_EXECUTION",
          status: "pending",
        },
      ];

    case "DIAGNOSE_LISTING":
      return [
        {
          stepId: "step_check_auth",
          title: "Verify authenticated host account",
          operation: "CHECK_AUTH",
          status: "pending",
        },
        {
          stepId: "step_audit_owner_listings",
          title: "Inspect owner's listings for visibility & filter blockers",
          operation: "DIAGNOSE_OWNER_LISTINGS",
          status: "pending",
        },
        {
          stepId: "step_verify_results",
          title: "Generate actionable diagnostic report",
          operation: "VERIFY_EXECUTION",
          status: "pending",
        },
      ];

    case "VIEW_HISTORY":
      return [
        {
          stepId: "step_fetch_history",
          title: "Retrieve auditable execution logs from MongoDB",
          operation: "FETCH_HISTORY_DB",
          status: "pending",
        },
        {
          stepId: "step_verify_results",
          title: "Verify execution history records",
          operation: "VERIFY_EXECUTION",
          status: "pending",
        },
      ];

    case "CLARIFY_REQUEST":
    case "UNKNOWN_INTENT":
    default:
      return [
        {
          stepId: "step_clarify",
          title: "Request clarification for missing or unrecognized intent",
          operation: "REQUEST_CLARIFICATION",
          status: "pending",
        },
      ];
  }
}

module.exports = { buildWorkflowPlan };
