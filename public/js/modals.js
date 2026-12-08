(() => {
  "use strict";

  const promoEl = document.getElementById("gsPromoModal");
  const loginEl = document.getElementById("gsLoginModal");
  const regEl = document.getElementById("gsRegisterModal");

  let activeModal = null;
  let pendingAuthAction = null;
  let lastTriggerFocus = null;

  function escapeHtml(val) {
    return String(val ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function lockBodyScroll(lock) {
    document.body.classList.toggle("gs-modal-open", Boolean(lock));
  }

  function openOverlay(el) {
    if (!el) return;
    if (activeModal && activeModal !== el) {
      closeOverlay(activeModal, { restoreFocus: false });
    }
    lastTriggerFocus = document.activeElement;
    el.classList.add("is-open");
    el.setAttribute("aria-hidden", "false");
    activeModal = el;
    lockBodyScroll(true);

    const firstInput = el.querySelector("input:not([type='hidden']):not([type='radio']), a.gs-btn, button.gs-btn");
    if (firstInput) {
      setTimeout(() => firstInput.focus(), 60);
    }
  }

  function closeOverlay(el, { restoreFocus = true, clearPending = false } = {}) {
    if (!el) return;
    el.classList.remove("is-open");
    el.setAttribute("aria-hidden", "true");
    if (activeModal === el) {
      activeModal = null;
      lockBodyScroll(false);
    }
    if (clearPending) {
      pendingAuthAction = null;
    }
    if (restoreFocus && lastTriggerFocus && typeof lastTriggerFocus.focus === "function") {
      try {
        lastTriggerFocus.focus();
      } catch (_) {}
      lastTriggerFocus = null;
    }
  }

  // Show / Hide password toggles
  document.querySelectorAll(".js-pw-toggle").forEach((btn) => {
    btn.addEventListener("click", () => {
      const targetId = btn.getAttribute("data-target");
      const input = document.getElementById(targetId);
      const icon = btn.querySelector("i");
      if (!input) return;
      const isHidden = input.type === "password";
      input.type = isHidden ? "text" : "password";
      btn.setAttribute("aria-label", isHidden ? "Hide password" : "Show password");
      if (icon) {
        icon.classList.toggle("fa-eye", !isHidden);
        icon.classList.toggle("fa-eye-slash", isHidden);
      }
    });
  });

  // Update navbar & UI save state cleanly after login/registration without page reload
  function syncAuthUI(user) {
    window.GRAMASTAY_USER = user;
    const authSlot = document.getElementById("gsNavAuthSlot");
    if (authSlot && user) {
      const firstName = escapeHtml((user.name || "User").split(" ")[0]);
      const initial = escapeHtml((user.name || "U").charAt(0).toUpperCase());
      const hostHref =
        user.role === "owner" || user.role === "admin" ? "/listings/new" : "/profile";
      const myListingsItem =
        user.role === "owner" || user.role === "admin"
          ? `<li><a class="dropdown-item" href="/my-listings">My Listings</a></li>`
          : "";
      const savedCount =
        typeof user.savedCount === "number"
          ? user.savedCount
          : Array.isArray(user.savedIds)
          ? user.savedIds.length
          : 0;

      authSlot.innerHTML = `
        <li class="nav-item">
          <a class="nav-link gs-nav-link" href="${hostHref}">Become a Host</a>
        </li>
        <li class="nav-item dropdown js-nav-authed">
          <button
            class="gs-account-pill dropdown-toggle"
            type="button"
            data-bs-toggle="dropdown"
            aria-expanded="false"
          >
            <i class="fa-solid fa-bars small"></i>
            <span class="gs-account-avatar" aria-hidden="true">${initial}</span>
            <span class="small fw-semibold">${firstName}</span>
          </button>
          <ul class="dropdown-menu dropdown-menu-end gs-account-menu">
            <li><a class="dropdown-item" href="/profile">Account &amp; Profile</a></li>
            <li>
              <a class="dropdown-item d-flex justify-content-between align-items-center" href="/saved">
                <span>Saved stays</span>
                <span class="gs-tag" id="navSavedCount">${savedCount}</span>
              </a>
            </li>
            <li><a class="dropdown-item" href="/bookings">Bookings &amp; Trips</a></li>
            <li><a class="dropdown-item" href="/history">Booking History</a></li>
            ${myListingsItem}
            <li><hr class="dropdown-divider"></li>
            <li>
              <form method="POST" action="/logout" class="m-0">
                <button type="submit" class="dropdown-item text-danger">Log out</button>
              </form>
            </li>
          </ul>
        </li>
      `;
    }

    // Highlight already-saved buttons across current page
    const savedSet = new Set(Array.isArray(user?.savedIds) ? user.savedIds : []);
    document.querySelectorAll(".js-save-toggle").forEach((btn) => {
      const id = btn.getAttribute("data-listing-id") || btn.getAttribute("data-auth-save");
      if (!id) return;
      btn.setAttribute("data-listing-id", id);
      const isSaved = savedSet.has(String(id));
      btn.classList.toggle("is-saved", isSaved);
      const icon = btn.querySelector("i");
      if (icon) {
        icon.classList.toggle("fa-solid", isSaved);
        icon.classList.toggle("fa-regular", !isSaved);
      }
      const labelEl = btn.querySelector(".js-save-label");
      if (labelEl) {
        labelEl.textContent = isSaved ? "Saved" : "Save Stay";
      }
    });

    // Populate guest fields cleanly on property details page if present
    const gName = document.getElementById("guestName");
    const gEmail = document.getElementById("guestEmail");
    if (gName && !gName.value && user?.name) gName.value = user.name;
    if (gEmail && !gEmail.value && user?.email) gEmail.value = user.email;
  }

  async function executePendingAction(action) {
    if (!action) return;
    if (action.type === "save" && action.listingId) {
      try {
        const res = await fetch("/api/saved", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ listingId: action.listingId }),
        });
        const data = await res.json();
        if (data.ok) {
          const targets = document.querySelectorAll(
            `.js-save-toggle[data-listing-id="${action.listingId}"], [data-auth-save="${action.listingId}"]`
          );
          targets.forEach((btn) => {
            btn.classList.add("is-saved");
            btn.setAttribute("title", "Remove from saved");
            const icon = btn.querySelector("i");
            if (icon) {
              icon.classList.remove("fa-regular");
              icon.classList.add("fa-solid");
            }
            const labelEl = btn.querySelector(".js-save-label");
            if (labelEl) labelEl.textContent = "Saved";
          });
          const navCount = document.getElementById("navSavedCount");
          if (navCount && typeof data.count === "number") {
            navCount.textContent = String(data.count);
          }
          if (window.GRAMASTAY_USER) {
            const nextIds = new Set(window.GRAMASTAY_USER.savedIds || []);
            nextIds.add(String(action.listingId));
            window.GRAMASTAY_USER.savedIds = [...nextIds];
          }
        }
      } catch (err) {
        console.error("Deferred save failed:", err);
      }
    } else if (action.type === "book" && action.listingId) {
      const qs = new URLSearchParams();
      qs.set("listingId", action.listingId);
      if (action.checkIn) qs.set("checkIn", action.checkIn);
      if (action.checkOut) qs.set("checkOut", action.checkOut);
      if (action.guests) qs.set("guests", String(action.guests));
      window.location.assign(`/payment?${qs.toString()}`);
    } else if (action.type === "navigate" && action.href) {
      window.location.assign(action.href);
    } else if (typeof action.callback === "function") {
      action.callback();
    }
  }

  // Global API for triggering Login / Register / Promo modals cleanly from any component
  window.GramaStayAuthModal = {
    openLogin(pending = null) {
      if (promoEl && promoEl.classList.contains("is-open")) {
        try {
          sessionStorage.setItem("gs_promo_dismissed", "1");
        } catch (_) {}
        closeOverlay(promoEl, { restoreFocus: false });
      }
      pendingAuthAction = pending;
      const errBox = document.getElementById("gsLoginErrorAlert");
      if (errBox) {
        errBox.classList.add("d-none");
        errBox.textContent = "";
      }
      openOverlay(loginEl);
    },
    openRegister(pending = null) {
      if (promoEl && promoEl.classList.contains("is-open")) {
        closeOverlay(promoEl, { restoreFocus: false });
      }
      if (pending) pendingAuthAction = pending;
      const errBox = document.getElementById("gsRegisterErrorAlert");
      if (errBox) {
        errBox.classList.add("d-none");
        errBox.textContent = "";
      }
      openOverlay(regEl);
    },
    closeAll() {
      closeOverlay(promoEl, { restoreFocus: false });
      closeOverlay(loginEl, { restoreFocus: false, clearPending: true });
      closeOverlay(regEl, { restoreFocus: false, clearPending: true });
    },
  };

  // Wire global auth links / buttons anywhere via event delegation
  document.addEventListener("click", (e) => {
    const loginTrigger = e.target.closest('[data-auth-trigger="login"]');
    if (loginTrigger && !window.GRAMASTAY_USER) {
      e.preventDefault();
      const nextHref = loginTrigger.getAttribute("data-auth-next");
      window.GramaStayAuthModal.openLogin(
        nextHref ? { type: "navigate", href: nextHref } : null
      );
      return;
    }

    const regTrigger = e.target.closest('[data-auth-trigger="register"]');
    if (regTrigger && !window.GRAMASTAY_USER) {
      e.preventDefault();
      window.GramaStayAuthModal.openRegister(null);
      return;
    }

    const saveTrigger = e.target.closest("[data-auth-save], .js-save-toggle");
    if (saveTrigger && !window.GRAMASTAY_USER) {
      e.preventDefault();
      const listingId =
        saveTrigger.getAttribute("data-listing-id") ||
        saveTrigger.getAttribute("data-auth-save");
      if (!listingId) return;
      window.GramaStayAuthModal.openLogin({
        type: "save",
        listingId,
      });
    }
  });

  // Modal close buttons & backdrop click
  function bindDismiss(overlayEl, closeBtnEl, onCloseExtra = null) {
    if (!overlayEl) return;
    if (closeBtnEl) {
      closeBtnEl.addEventListener("click", () => {
        if (onCloseExtra) onCloseExtra();
        closeOverlay(overlayEl, { clearPending: overlayEl !== promoEl });
      });
    }
    overlayEl.addEventListener("click", (e) => {
      if (e.target === overlayEl) {
        if (onCloseExtra) onCloseExtra();
        closeOverlay(overlayEl, { clearPending: overlayEl !== promoEl });
      }
    });
  }

  const dismissPromoStorage = () => {
    try {
      sessionStorage.setItem("gs_promo_dismissed", "1");
    } catch (_) {}
  };

  bindDismiss(promoEl, document.getElementById("gsPromoCloseBtn"), dismissPromoStorage);
  bindDismiss(loginEl, document.getElementById("gsLoginCloseBtn"));
  bindDismiss(regEl, document.getElementById("gsRegisterCloseBtn"));

  const promoCtaBtn = document.getElementById("gsPromoCtaBtn");
  if (promoCtaBtn) {
    promoCtaBtn.addEventListener("click", () => {
      dismissPromoStorage();
      closeOverlay(promoEl, { restoreFocus: false });
    });
  }

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && activeModal) {
      if (activeModal === promoEl) dismissPromoStorage();
      closeOverlay(activeModal, { clearPending: activeModal !== promoEl });
    }
  });

  // Switch between Login <-> Register preserving pendingAuthAction
  const switchToReg = document.getElementById("switchToRegisterBtn");
  if (switchToReg) {
    switchToReg.addEventListener("click", () => {
      window.GramaStayAuthModal.openRegister(pendingAuthAction);
    });
  }
  const switchToLogin = document.getElementById("switchToLoginBtn");
  if (switchToLogin) {
    switchToLogin.addEventListener("click", () => {
      window.GramaStayAuthModal.openLogin(pendingAuthAction);
    });
  }

  // Handle Login Form submission against existing /api/auth/login
  const loginForm = document.getElementById("gsLoginModalForm");
  if (loginForm) {
    loginForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      const errBox = document.getElementById("gsLoginErrorAlert");
      const submitBtn = document.getElementById("gsLoginSubmitBtn");
      const email = document.getElementById("modalLoginEmail")?.value?.trim() || "";
      const password = document.getElementById("modalLoginPassword")?.value || "";

      if (errBox) {
        errBox.classList.add("d-none");
        errBox.textContent = "";
      }

      if (!email || !password) {
        if (errBox) {
          errBox.textContent = "Email and password are required.";
          errBox.classList.remove("d-none");
        }
        return;
      }

      if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.textContent = "Signing in...";
      }

      try {
        const res = await fetch("/api/auth/login", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email, password }),
        });
        const data = await res.json().catch(() => ({}));

        if (!res.ok || !data.ok) {
          throw new Error(data.error?.message || "Invalid email or password.");
        }

        const deferred = pendingAuthAction;
        pendingAuthAction = null;
        syncAuthUI(data.user);
        closeOverlay(loginEl, { restoreFocus: false });
        loginForm.reset();
        await executePendingAction(deferred);
      } catch (err) {
        if (errBox) {
          errBox.textContent = err.message || "Sign in failed. Please try again.";
          errBox.classList.remove("d-none");
        }
      } finally {
        if (submitBtn) {
          submitBtn.disabled = false;
          submitBtn.textContent = "Sign In";
        }
      }
    });
  }

  // Handle Registration Form submission against existing /api/auth/register
  const regForm = document.getElementById("gsRegisterModalForm");
  if (regForm) {
    regForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      const errBox = document.getElementById("gsRegisterErrorAlert");
      const submitBtn = document.getElementById("gsRegisterSubmitBtn");
      const name = document.getElementById("modalRegName")?.value?.trim() || "";
      const email = document.getElementById("modalRegEmail")?.value?.trim() || "";
      const password = document.getElementById("modalRegPassword")?.value || "";
      const roleEl = regForm.querySelector('input[name="role"]:checked');
      const role = roleEl ? roleEl.value : "traveler";

      if (errBox) {
        errBox.classList.add("d-none");
        errBox.textContent = "";
      }

      if (!name || name.length < 2 || !email || password.length < 6) {
        if (errBox) {
          errBox.textContent =
            "Please enter your full name (2+ chars), valid email, and password (6+ chars).";
          errBox.classList.remove("d-none");
        }
        return;
      }

      if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.textContent = "Creating account...";
      }

      try {
        const res = await fetch("/api/auth/register", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ name, email, password, role }),
        });
        const data = await res.json().catch(() => ({}));

        if (!res.ok || !data.ok) {
          throw new Error(data.error?.message || "Registration failed.");
        }

        const deferred = pendingAuthAction;
        pendingAuthAction = null;
        syncAuthUI(data.user);
        closeOverlay(regEl, { restoreFocus: false });
        regForm.reset();
        await executePendingAction(deferred);
      } catch (err) {
        if (errBox) {
          errBox.textContent = err.message || "Unable to create account.";
          errBox.classList.remove("d-none");
        }
      } finally {
        if (submitBtn) {
          submitBtn.disabled = false;
          submitBtn.textContent = "Create Account";
        }
      }
    });
  }

  // Configurable Home Page Promotional Popup
  const promoCfg = window.GRAMASTAY_PROMO_CONFIG;
  if (promoEl && promoCfg && promoCfg.enabled !== false) {
    let dismissed = false;
    try {
      dismissed = sessionStorage.getItem("gs_promo_dismissed") === "1";
    } catch (_) {}

    if (!dismissed) {
      const img = document.getElementById("gsPromoImage");
      const badge = document.getElementById("gsPromoBadge");
      const heading = document.getElementById("gsPromoHeading");
      const desc = document.getElementById("gsPromoDescription");
      const cta = document.getElementById("gsPromoCtaBtn");

      if (img && promoCfg.imageUrl) img.src = promoCfg.imageUrl;
      if (badge && promoCfg.badge) badge.textContent = promoCfg.badge;
      if (heading && promoCfg.heading) heading.textContent = promoCfg.heading;
      if (desc && promoCfg.description) desc.textContent = promoCfg.description;
      if (cta) {
        if (promoCfg.ctaText) cta.textContent = promoCfg.ctaText;
        if (promoCfg.ctaHref) cta.setAttribute("href", promoCfg.ctaHref);
      }

      const delayMs = Number(promoCfg.delayMs) || 650;
      setTimeout(() => {
        if (!activeModal) {
          openOverlay(promoEl);
        }
      }, delayMs);
    }
  }
})();
