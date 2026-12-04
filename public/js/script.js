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

  document.querySelectorAll(".js-save-toggle").forEach((btn) => {
    btn.addEventListener("click", async () => {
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
          window.location.href = "/login";
          return;
        }

        const data = await res.json();
        if (data.ok) {
          const icon = btn.querySelector("i");
          if (data.saved) {
            btn.classList.add("is-saved");
            btn.setAttribute("title", "Remove from saved");
            if (icon) {
              icon.classList.remove("fa-regular");
              icon.classList.add("fa-solid");
            }
          } else {
            btn.classList.remove("is-saved");
            btn.setAttribute("title", "Save stay");
            if (icon) {
              icon.classList.remove("fa-solid");
              icon.classList.add("fa-regular");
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
  });
})();
