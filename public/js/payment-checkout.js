(() => {
  "use strict";

  const root = document.getElementById("paymentCheckoutRoot");
  const payBtn = document.getElementById("initiateRazorpayBtn");
  const resultPanel = document.getElementById("paymentResultPanel");
  const configEl = document.getElementById("razorpayCheckoutConfig");
  if (!root || !payBtn || !configEl) return;

  const bookingId = root.getAttribute("data-booking-id");
  const cfg = JSON.parse(configEl.textContent || "{}");

  let selectedMethod = "upi";
  let selectedLabel = "UPI · Google Pay";
  let currentOrder = null;

  // Payment method tab switching
  document.querySelectorAll(".js-pay-method-tab").forEach((tab) => {
    tab.addEventListener("click", () => {
      document.querySelectorAll(".js-pay-method-tab").forEach((t) => t.classList.remove("is-active"));
      tab.classList.add("is-active");
      selectedMethod = tab.getAttribute("data-method") || "upi";

      document.querySelectorAll(".js-pay-pane").forEach((pane) => {
        pane.classList.toggle("d-none", pane.getAttribute("data-pane") !== selectedMethod);
      });

      if (selectedMethod === "upi") {
        const activeSub = document.querySelector('[data-pane="upi"] .js-sub-option.is-selected');
        selectedLabel = activeSub ? activeSub.getAttribute("data-label") : "UPI";
      } else if (selectedMethod === "credit_card") {
        selectedLabel = "Credit Card (Razorpay Hosted)";
      } else if (selectedMethod === "debit_card") {
        selectedLabel = "Debit Card (Razorpay Hosted)";
      } else if (selectedMethod === "netbanking") {
        const sel = document.getElementById("netbankingBankSelect");
        selectedLabel = sel ? sel.value : "Net Banking";
      } else if (selectedMethod === "wallet") {
        const activeSub = document.querySelector('[data-pane="wallet"] .js-sub-option.is-selected');
        selectedLabel = activeSub ? activeSub.getAttribute("data-label") : "Wallet";
      }
    });
  });

  document.querySelectorAll(".js-sub-option").forEach((btn) => {
    btn.addEventListener("click", () => {
      const parent = btn.closest(".js-pay-pane");
      if (parent) {
        parent.querySelectorAll(".js-sub-option").forEach((b) => b.classList.remove("is-selected"));
      }
      btn.classList.add("is-selected");
      selectedLabel = btn.getAttribute("data-label") || selectedLabel;
    });
  });

  const bankSelect = document.getElementById("netbankingBankSelect");
  if (bankSelect) {
    bankSelect.addEventListener("change", () => {
      selectedLabel = bankSelect.value;
    });
  }

  function showStatusCard(type, title, body) {
    if (!resultPanel) return;
    const isSuccess = type === "success";
    resultPanel.innerHTML = `
      <section class="gs-detail-panel ${isSuccess ? "border-success" : "border-warning-subtle"}">
        <div class="d-flex justify-content-between align-items-center gap-2 mb-2">
          <h2 class="gs-detail-heading mb-0">${title}</h2>
          <span class="gs-status-badge ${isSuccess ? "gs-status-completed" : "gs-status-action_needed"}">
            ${isSuccess ? "Confirmed" : "Payment Incomplete"}
          </span>
        </div>
        <p class="small text-muted mb-3">${body}</p>
        <div class="d-flex flex-wrap gap-2">
          ${isSuccess ? '<a href="/bookings" class="gs-btn gs-btn-primary gs-btn-sm">View My Bookings</a>' : ""}
          <a href="/listings" class="gs-btn gs-btn-outline gs-btn-sm">Explore Stays</a>
        </div>
      </section>
    `;
  }

  const sandboxModalEl = document.getElementById("razorpaySandboxModal");
  const sandboxModal =
    sandboxModalEl && window.bootstrap ? new window.bootstrap.Modal(sandboxModalEl) : null;

  async function verifyOnServer(orderId, paymentId, signature) {
    const verifyRes = await fetch("/api/payments/verify", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        bookingId,
        razorpayOrderId: orderId,
        razorpayPaymentId: paymentId,
        razorpaySignature: signature,
        paymentMethod: selectedMethod,
        methodLabel: selectedLabel,
      }),
    });
    const verifyJson = await verifyRes.json();
    if (!verifyRes.ok || !verifyJson.ok) {
      throw new Error(verifyJson.error?.message || "Payment verification failed.");
    }
    const methodSection = document.getElementById("paymentMethodSection");
    if (methodSection) methodSection.classList.add("d-none");
    showStatusCard(
      "success",
      "Booking Confirmed & Verified (Test Mode)",
      `Payment ID <code>${paymentId}</code> verified via HMAC-SHA256. Booking status is now confirmed.`
    );
  }

  async function reportOutcome(orderId, status, reason) {
    await fetch("/api/payments/fail", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        bookingId,
        razorpayOrderId: orderId,
        status,
        reason,
      }),
    });
    showStatusCard(
      "warning",
      status === "cancelled" ? "Payment Cancelled" : "Payment Failed",
      `${reason} Your booking has not been confirmed. You can choose a payment method and try again.`
    );
  }

  payBtn.addEventListener("click", async () => {
    payBtn.disabled = true;
    const prevText = payBtn.textContent;
    payBtn.textContent = "Initializing Razorpay Test Order...";

    try {
      const orderRes = await fetch("/api/payments/create-order", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          bookingId,
          paymentMethod: selectedMethod,
          methodLabel: selectedLabel,
        }),
      });
      const orderJson = await orderRes.json();
      if (!orderRes.ok || !orderJson.ok) {
        throw new Error(orderJson.error?.message || "Unable to initialize order.");
      }

      currentOrder = orderJson.order;

      if (cfg.hasMerchantKeys && typeof window.Razorpay === "function") {
        const options = {
          key: currentOrder.keyId,
          amount: currentOrder.amountPaise,
          currency: currentOrder.currency,
          name: "GramaStay IntentOS",
          description: `${currentOrder.listingTitle} (Test Mode)`,
          order_id: currentOrder.orderId,
          method: {
            upi: selectedMethod === "upi",
            card: selectedMethod === "credit_card" || selectedMethod === "debit_card",
            netbanking: selectedMethod === "netbanking",
            wallet: selectedMethod === "wallet",
          },
          handler: async (resp) => {
            try {
              await verifyOnServer(
                resp.razorpay_order_id,
                resp.razorpay_payment_id,
                resp.razorpay_signature
              );
            } catch (err) {
              showStatusCard("warning", "Verification Failed", err.message);
            }
          },
          modal: {
            ondismiss: async () => {
              await reportOutcome(
                currentOrder.orderId,
                "cancelled",
                "Checkout dismissed before payment completion."
              );
            },
          },
          theme: { color: "#244A3B" },
        };
        const rzp = new window.Razorpay(options);
        rzp.on("payment.failed", async (resp) => {
          await reportOutcome(
            currentOrder.orderId,
            "failed",
            resp?.error?.description || "Payment failed in Razorpay Test Mode."
          );
        });
        rzp.open();
      } else {
        document.getElementById("sandboxOrderId").textContent = currentOrder.orderId;
        document.getElementById("sandboxMethodLabel").textContent = selectedLabel;
        document.getElementById("sandboxAmountLabel").textContent =
          `₹${Number(currentOrder.amount).toLocaleString("en-IN")} INR`;
        if (sandboxModal) {
          sandboxModal.show();
        }
      }
    } catch (err) {
      showStatusCard("warning", "Checkout Error", err.message);
    } finally {
      payBtn.disabled = false;
      payBtn.textContent = prevText;
    }
  });

  const successBtn = document.getElementById("sandboxSuccessBtn");
  const failBtn = document.getElementById("sandboxFailBtn");
  const cancelBtn = document.getElementById("sandboxCancelBtn");
  const closeModalBtn = document.getElementById("rzpCloseModalBtn");

  if (successBtn) {
    successBtn.addEventListener("click", async () => {
      if (!currentOrder) return;
      successBtn.disabled = true;
      try {
        const fakePayId = `pay_test_${Date.now().toString(36)}`;
        const signRes = await fetch("/api/payments/test-sign", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            razorpayOrderId: currentOrder.orderId,
            razorpayPaymentId: fakePayId,
          }),
        });
        const signJson = await signRes.json();
        await verifyOnServer(currentOrder.orderId, fakePayId, signJson.razorpaySignature);
        if (sandboxModal) sandboxModal.hide();
      } catch (err) {
        if (sandboxModal) sandboxModal.hide();
        showStatusCard("warning", "Verification Failed", err.message);
      } finally {
        successBtn.disabled = false;
      }
    });
  }

  if (failBtn) {
    failBtn.addEventListener("click", async () => {
      if (!currentOrder) return;
      await reportOutcome(
        currentOrder.orderId,
        "failed",
        "Simulated bank/issuer decline in Test Mode."
      );
      if (sandboxModal) sandboxModal.hide();
    });
  }

  const handleCancel = async () => {
    if (currentOrder) {
      await reportOutcome(
        currentOrder.orderId,
        "cancelled",
        "Payment cancelled by user."
      );
    }
    if (sandboxModal) sandboxModal.hide();
  };

  if (cancelBtn) cancelBtn.addEventListener("click", handleCancel);
  if (closeModalBtn) closeModalBtn.addEventListener("click", handleCancel);
})();
