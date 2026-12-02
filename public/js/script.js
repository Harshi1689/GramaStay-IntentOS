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
})();
