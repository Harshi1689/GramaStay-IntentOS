(() => {
  "use strict";

  function escapeHtml(val) {
    return String(val ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function isSavedId(id) {
    const saved = window.GRAMASTAY_USER?.savedIds;
    return Array.isArray(saved) && saved.includes(String(id));
  }

  function renderHomeStayCard(listing) {
    const saved = isSavedId(listing._id);
    const imgUrl =
      listing.image?.url ||
      "https://images.unsplash.com/photo-1566073771259-6a8506099945?w=800";
    const loc = `${listing.location || ""}${listing.state ? `, ${listing.state}` : ""}`;
    const ratingHtml =
      listing.rating !== null && listing.rating !== undefined
        ? `<span class="gs-ab-card-rating"><i class="fa-solid fa-star me-1"></i>${Number(
            listing.rating
          ).toFixed(1)}</span>`
        : "";

    const saveBtnHtml = window.GRAMASTAY_USER
      ? `<button type="button" class="gs-ab-save-btn js-save-toggle ${saved ? "is-saved" : ""}" data-listing-id="${escapeHtml(
          listing._id
        )}" aria-label="Save property" title="${saved ? "Remove from saved" : "Save stay"}">
           <i class="${saved ? "fa-solid" : "fa-regular"} fa-bookmark"></i>
         </button>`
      : `<button type="button" class="gs-ab-save-btn js-save-toggle" data-listing-id="${escapeHtml(
          listing._id
        )}" data-auth-save="${escapeHtml(
          listing._id
        )}" aria-label="Sign in to save property" title="Sign in to save stay">
           <i class="fa-regular fa-bookmark"></i>
         </button>`;

    return `
      <div class="col">
        <article class="gs-ab-card">
          <div class="gs-ab-card-media">
            <a href="/listings/${escapeHtml(listing._id)}" class="d-block h-100">
              <img
                src="${escapeHtml(imgUrl)}"
                alt="${escapeHtml(listing.title)}"
                class="gs-ab-card-img"
                loading="lazy"
                onerror="this.onerror=null; this.src='https://images.unsplash.com/photo-1566073771259-6a8506099945?w=800';"
              >
            </a>
            ${saveBtnHtml}
          </div>
          <div class="gs-ab-card-body">
            <div class="gs-ab-card-top">
              <span class="gs-ab-card-loc">${escapeHtml(loc)}</span>
              ${ratingHtml}
            </div>
            <h3 class="gs-ab-card-title">
              <a href="/listings/${escapeHtml(listing._id)}">${escapeHtml(listing.title)}</a>
            </h3>
            <div class="gs-ab-card-meta text-capitalize">
              ${escapeHtml(listing.propertyType || "homestay")} &middot; Up to ${escapeHtml(
      listing.maxGuests || 2
    )} guests
            </div>
            <div class="gs-ab-card-price">
              <strong>&#8377;${Number(listing.price || 0).toLocaleString("en-IN")}</strong>
              <span>night</span>
            </div>
          </div>
        </article>
      </div>
    `;
  }

  function renderExploreStayCard(listing) {
    const saved = isSavedId(listing._id);
    const imgUrl =
      listing.image?.url ||
      "https://images.unsplash.com/photo-1566073771259-6a8506099945?w=800";
    const saveBtnHtml = window.GRAMASTAY_USER
      ? `<button type="button" class="gs-save-pill js-save-toggle ${saved ? "is-saved" : ""}" data-listing-id="${escapeHtml(
          listing._id
        )}" aria-label="Save property" title="${saved ? "Remove from saved" : "Save stay"}">
           <i class="${saved ? "fa-solid" : "fa-regular"} fa-bookmark"></i>
         </button>`
      : `<button type="button" class="gs-save-pill js-save-toggle" data-listing-id="${escapeHtml(
          listing._id
        )}" data-auth-save="${escapeHtml(
          listing._id
        )}" aria-label="Sign in to save property" title="Sign in to save stay">
           <i class="fa-regular fa-bookmark"></i>
         </button>`;

    const amenitiesHtml = (listing.amenities || [])
      .slice(0, 3)
      .map((am) => `<span class="gs-tag">${escapeHtml(am)}</span>`)
      .join("");

    const ratingHtml =
      listing.rating !== null && listing.rating !== undefined
        ? `<div class="gs-rating"><i class="fa-solid fa-star text-success me-1"></i>${Number(
            listing.rating
          ).toFixed(1)}</div>`
        : "";

    return `
      <div class="col">
        <article class="gs-stay-card">
          <div class="gs-stay-media">
            <a href="/listings/${escapeHtml(listing._id)}" class="d-block">
              <img
                src="${escapeHtml(imgUrl)}"
                class="gs-stay-img"
                alt="${escapeHtml(listing.title)}"
                onerror="this.onerror=null; this.src='https://images.unsplash.com/photo-1566073771259-6a8506099945?w=800';"
              >
            </a>
            <span class="gs-stay-type-pill">${escapeHtml(listing.propertyType || "homestay")}</span>
            ${saveBtnHtml}
          </div>
          <div class="gs-stay-body">
            <div class="gs-stay-loc">
              ${escapeHtml(listing.location)}${listing.state ? `, ${escapeHtml(listing.state)}` : ""} &middot; ${escapeHtml(
      listing.country || "India"
    )}
            </div>
            <h2 class="gs-stay-title">
              <a href="/listings/${escapeHtml(listing._id)}">${escapeHtml(listing.title)}</a>
            </h2>
            <p class="gs-stay-desc">${escapeHtml(listing.description || "")}</p>
            <div class="gs-amenity-row">
              <span class="gs-tag">Up to ${escapeHtml(listing.maxGuests || 2)} guests</span>
              ${amenitiesHtml}
            </div>
            <div class="gs-stay-footer">
              <div class="gs-price">
                &#8377;${Number(listing.price || 0).toLocaleString("en-IN")}
                <span>/ night</span>
              </div>
              <div class="d-flex align-items-center gap-3">
                ${ratingHtml}
                <label class="gs-compare-check-pill">
                  <input type="checkbox" class="form-check-input mt-0 js-compare-select" value="${escapeHtml(
                    listing._id
                  )}">
                  <span>Compare</span>
                </label>
              </div>
            </div>
          </div>
        </article>
      </div>
    `;
  }

  // Inline category filtering on Home page
  const homeCatStrip = document.getElementById("homeCategoryStrip");
  const homeGrid = document.getElementById("homeFeaturedGrid");
  const homeHeading = document.getElementById("homeStaysHeading");

  if (homeCatStrip && homeGrid) {
    const setHomeCategoryActive = (catKey) => {
      homeCatStrip.querySelectorAll(".js-home-cat-btn").forEach((btn) => {
        btn.classList.toggle("is-active", (btn.getAttribute("data-category") || "") === catKey);
      });
    };

    const runHomeCategoryFilter = async (catKey, label) => {
      setHomeCategoryActive(catKey);
      const qs = new URLSearchParams();
      if (catKey) qs.set("propertyType", catKey);
      else qs.set("limit", "8");

      const loc = document.getElementById("homeWhereInput")?.value?.trim();
      const checkIn = document.getElementById("homeCheckIn")?.value?.trim();
      const checkOut = document.getElementById("homeCheckOut")?.value?.trim();
      const guests = document.getElementById("homeGuestsInput")?.value?.trim();
      if (loc) qs.set("location", loc);
      if (guests) qs.set("guests", guests);
      if (checkIn && checkOut) {
        qs.set("checkIn", checkIn);
        qs.set("checkOut", checkOut);
      }

      homeGrid.classList.add("is-loading");
      try {
        const res = await fetch(`/api/listings?${qs.toString()}`);
        const data = await res.json();
        if (!res.ok || !data.ok) throw new Error("Failed to load stays");

        if (homeHeading) {
          homeHeading.textContent = catKey
            ? `${label} (${data.listings.length})`
            : "Featured stays";
        }

        if (data.listings.length === 0) {
          homeGrid.innerHTML = `
            <div class="col-12">
              <div class="gs-empty-feedback text-center">
                <h3 class="gs-empty-title">No ${escapeHtml(label.toLowerCase())} match right now</h3>
                <p class="gs-empty-desc mx-auto mb-3">Try clearing your search inputs or switching back to All Stays.</p>
                <button type="button" class="gs-btn gs-btn-primary gs-btn-sm js-home-reset-cat">Show All Stays</button>
              </div>
            </div>
          `;
          homeGrid.querySelector(".js-home-reset-cat")?.addEventListener("click", () => {
            runHomeCategoryFilter("", "All Stays");
          });
        } else {
          homeGrid.innerHTML = data.listings.map(renderHomeStayCard).join("");
        }
      } catch (err) {
        console.error("Inline home category filter error:", err);
      } finally {
        homeGrid.classList.remove("is-loading");
      }
    };

    homeCatStrip.querySelectorAll(".js-home-cat-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const cat = btn.getAttribute("data-category") || "";
        const label = btn.getAttribute("data-label") || "Stays";
        runHomeCategoryFilter(cat, label);
      });
    });
  }

  // Inline category filtering on Explore Stays page (/listings)
  const exploreCatStrip = document.getElementById("exploreCategoryStrip");
  const exploreGridContainer = document.getElementById("exploreListingsContainer");
  const exploreCountEl = document.getElementById("exploreMatchCount");
  const typeSelectEl = document.getElementById("typeFilter");

  if (exploreCatStrip && exploreGridContainer) {
    const runExploreCategoryFilter = async (catKey, label) => {
      exploreCatStrip.querySelectorAll(".js-explore-cat-btn").forEach((b) => {
        b.classList.toggle("is-active", (b.getAttribute("data-category") || "") === catKey);
      });
      if (typeSelectEl) {
        typeSelectEl.value = catKey;
      }

      const urlQs = new URLSearchParams(window.location.search);
      if (catKey) urlQs.set("propertyType", catKey);
      else urlQs.delete("propertyType");

      const nextUrl = urlQs.toString() ? `/listings?${urlQs.toString()}` : "/listings";
      window.history.replaceState({}, "", nextUrl);

      const apiQs = new URLSearchParams(urlQs);
      const locVal = document.getElementById("locationFilter")?.value?.trim();
      const maxPriceVal = document.getElementById("maxPriceFilter")?.value?.trim();
      const guestsVal = document.getElementById("guestsFilter")?.value?.trim();
      const sortVal = document.getElementById("sortFilter")?.value?.trim();
      if (locVal) apiQs.set("location", locVal);
      if (maxPriceVal) apiQs.set("maxPrice", maxPriceVal);
      if (guestsVal) apiQs.set("guests", guestsVal);
      if (sortVal) apiQs.set("sort", sortVal);

      exploreGridContainer.classList.add("is-loading");
      try {
        const res = await fetch(`/api/listings?${apiQs.toString()}`);
        const data = await res.json();
        if (!res.ok || !data.ok) throw new Error("Failed to load stays");

        if (exploreCountEl) {
          exploreCountEl.textContent = String(data.listings.length);
        }

        if (data.listings.length === 0) {
          exploreGridContainer.innerHTML = `
            <section class="gs-empty-feedback">
              <div class="gs-empty-feedback-top">
                <div class="d-flex align-items-start gap-3">
                  <span class="gs-empty-icon-wrap" aria-hidden="true">
                    <i class="fa-solid fa-sliders"></i>
                  </span>
                  <div>
                    <h2 class="gs-empty-title">No ${escapeHtml(label.toLowerCase())} match your preferences</h2>
                    <p class="gs-empty-desc">Try resetting the category or widening your filters.</p>
                  </div>
                </div>
                <span class="gs-status-badge gs-status-no_matches">No matches</span>
              </div>
              <div class="d-flex flex-wrap gap-2 mt-3">
                <button type="button" class="gs-btn gs-btn-primary gs-btn-sm js-explore-reset-cat">Show All Stays</button>
                <a href="/listings" class="gs-btn gs-btn-outline gs-btn-sm">Reset All Filters</a>
              </div>
            </section>
          `;
          exploreGridContainer
            .querySelector(".js-explore-reset-cat")
            ?.addEventListener("click", () => runExploreCategoryFilter("", "All Stays"));
        } else {
          exploreGridContainer.innerHTML = `
            <div class="row row-cols-1 row-cols-md-2 row-cols-lg-3 g-4">
              ${data.listings.map(renderExploreStayCard).join("")}
            </div>
          `;
        }
      } catch (err) {
        console.error("Inline explore category filter error:", err);
      } finally {
        exploreGridContainer.classList.remove("is-loading");
      }
    };

    exploreCatStrip.querySelectorAll(".js-explore-cat-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const cat = btn.getAttribute("data-category") || "";
        const label = btn.getAttribute("data-label") || "Stays";
        runExploreCategoryFilter(cat, label);
      });
    });
  }
})();
