(() => {
  "use strict";

  const forms = document.querySelectorAll(".needs-validation");
  Array.from(forms).forEach((form) => {
    form.addEventListener(
      "submit",
      (event) => {
        if (!form.checkValidity()) {
          event.preventDefault();
          event.stopPropagation();
        }
        form.classList.add("was-validated");
      },
      false
    );
  });

  const heroForm = document.getElementById("heroIntentForm");
  const heroInput = document.getElementById("heroIntentInput");
  if (heroForm && heroInput) {
    document.querySelectorAll(".js-intent-chip").forEach((chip) => {
      chip.addEventListener("click", () => {
        const prompt = chip.getAttribute("data-prompt");
        if (!prompt) return;
        heroInput.value = prompt;
        heroForm.submit();
      });
    });
  }

  // Event-delegated Save / Favourite toggle supporting both initial and inline-filtered cards
  document.addEventListener("click", async (e) => {
    const btn = e.target.closest(".js-save-toggle");
    if (!btn) return;

    // Logged-out click is handled cleanly by GramaStayAuthModal in modals.js
    if (!window.GRAMASTAY_USER) {
      return;
    }

    const listingId = btn.getAttribute("data-listing-id");
    if (!listingId) return;

    const isSaved = btn.classList.contains("is-saved");
    btn.disabled = true;

    try {
      const res = await fetch(
        isSaved ? `/api/saved/${listingId}` : "/api/saved",
        {
          method: isSaved ? "DELETE" : "POST",
          headers: { "Content-Type": "application/json" },
          body: isSaved ? undefined : JSON.stringify({ listingId }),
        }
      );

      if (res.status === 401) {
        if (window.GramaStayAuthModal) {
          window.GramaStayAuthModal.openLogin({ type: "save", listingId });
        } else {
          window.location.href = "/login";
        }
        return;
      }

      const data = await res.json();
      if (data.ok) {
        const icon = btn.querySelector("i");
        const labelEl = btn.querySelector(".js-save-label");
        if (data.saved) {
          btn.classList.add("is-saved");
          btn.setAttribute("title", "Remove from saved");
          if (icon) {
            icon.classList.remove("fa-regular");
            icon.classList.add("fa-solid");
          }
          if (labelEl) labelEl.textContent = "Saved";
          if (window.GRAMASTAY_USER) {
            const set = new Set(window.GRAMASTAY_USER.savedIds || []);
            set.add(String(listingId));
            window.GRAMASTAY_USER.savedIds = [...set];
          }
        } else {
          btn.classList.remove("is-saved");
          btn.setAttribute("title", "Save stay");
          if (icon) {
            icon.classList.remove("fa-solid");
            icon.classList.add("fa-regular");
          }
          if (labelEl) labelEl.textContent = "Save Stay";
          if (window.GRAMASTAY_USER && Array.isArray(window.GRAMASTAY_USER.savedIds)) {
            window.GRAMASTAY_USER.savedIds = window.GRAMASTAY_USER.savedIds.filter(
              (id) => id !== String(listingId)
            );
          }
        }
        const navCount = document.getElementById("navSavedCount");
        if (navCount && typeof data.count === "number") {
          navCount.textContent = String(data.count);
        }
      }
    } catch (err) {
      console.error("Save toggle failed:", err);
    } finally {
      btn.disabled = false;
    }
  });

  // Home Search Bar check-in -> check-out auto minimum sync
  const homeCheckIn = document.getElementById("homeCheckIn");
  const homeCheckOut = document.getElementById("homeCheckOut");
  if (homeCheckIn && homeCheckOut) {
    homeCheckIn.addEventListener("change", () => {
      if (!homeCheckIn.value) return;
      const dt = new Date(`${homeCheckIn.value}T00:00:00Z`);
      dt.setUTCDate(dt.getUTCDate() + 1);
      const nextDay = dt.toISOString().slice(0, 10);
      homeCheckOut.min = nextDay;
      if (!homeCheckOut.value || homeCheckOut.value <= homeCheckIn.value) {
        homeCheckOut.value = nextDay;
      }
    });
  }

  // Book Now CTA on Property Details (preserves property, dates & guests across Login Modal)
  document.addEventListener("click", (e) => {
    const bookBtn = e.target.closest(".js-book-now-btn");
    if (!bookBtn) return;

    const listingId = bookBtn.getAttribute("data-listing-id");
    if (!listingId) return;

    const checkInEl = document.getElementById("checkIn");
    const checkOutEl = document.getElementById("checkOut");
    const guestsEl = document.getElementById("guests");

    const checkIn = checkInEl?.value?.trim() || "";
    const checkOut = checkOutEl?.value?.trim() || "";
    const guests = guestsEl?.value || "2";

    if (!window.GRAMASTAY_USER && window.GramaStayAuthModal) {
      e.preventDefault();
      window.GramaStayAuthModal.openLogin({
        type: "book",
        listingId,
        checkIn,
        checkOut,
        guests,
      });
      return;
    }

    const qs = new URLSearchParams();
    qs.set("listingId", listingId);
    if (checkIn) qs.set("checkIn", checkIn);
    if (checkOut) qs.set("checkOut", checkOut);
    if (guests) qs.set("guests", String(guests));
    window.location.assign(`/payment?${qs.toString()}`);
  });

  // Event-delegated multi-property compare selector on Explore Stays
  const syncCompareBar = () => {
    const compareCheckboxes = document.querySelectorAll(".js-compare-select");
    const compareBar = document.getElementById("compareSelectionBar");
    const compareCount = document.getElementById("compareSelectedCount");
    const compareLink = document.getElementById("compareLaunchLink");
    if (!compareBar || !compareCount || !compareLink) return;

    const selected = Array.from(compareCheckboxes)
      .filter((cb) => cb.checked)
      .map((cb) => cb.value)
      .slice(0, 4);

    compareCount.textContent = String(selected.length);
    if (selected.length > 0) {
      compareBar.classList.remove("d-none");
      compareLink.href = `/compare?ids=${encodeURIComponent(selected.join(","))}`;
    } else {
      compareBar.classList.add("d-none");
    }
  };

  document.addEventListener("change", (e) => {
    const cb = e.target.closest(".js-compare-select");
    if (!cb) return;
    const checked = Array.from(document.querySelectorAll(".js-compare-select")).filter(
      (x) => x.checked
    );
    if (checked.length > 4) {
      cb.checked = false;
    }
    syncCompareBar();
  });

  document.addEventListener("click", (e) => {
    const clearBtn = e.target.closest("#compareClearBtn");
    if (!clearBtn) return;
    document.querySelectorAll(".js-compare-select").forEach((cb) => {
      cb.checked = false;
    });
    syncCompareBar();
  });
})();
