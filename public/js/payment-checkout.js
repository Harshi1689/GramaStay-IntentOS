(() => {
  "use strict";

  const root = document.getElementById("paymentCheckoutRoot");
  const payBtn = document.getElementById("initiateRazorpayBtn");
  const mobilePayBtns = document.querySelectorAll(".js-pay-trigger-btn");
  const resultPanel = document.getElementById("paymentResultPanel");
  const globalBadge = document.getElementById("payGlobalStatusBadge");
  const crumbConfirmed = document.getElementById("payCrumbConfirmed");
  const configEl = document.getElementById("razorpayCheckoutConfig");
  if (!root || !payBtn || !configEl) return;

  const bookingId = root.getAttribute("data-booking-id");
  const nextUrl = root.getAttribute("data-next-url") || "";
  const cfg = JSON.parse(configEl.textContent || "{}");

  let selectedMethod = "upi";
  let selectedLabel = "UPI · Google Pay";
  let currentOrder = null;
  const originalCtaHtml = payBtn.innerHTML;

  function setUiPaymentState(stateKey) {
    if (!globalBadge) return;
    const states = {
      pending: { label: "Payment Pending", cls: "gs-pay-pill-pending", icon: "fa-clock" },
      processing: { label: "Payment Processing", cls: "gs-pay-pill-processing", icon: "fa-spinner fa-spin" },
      successful: { label: "Payment Successful", cls: "gs-pay-pill-success", icon: "fa-circle-check" },
      failed: { label: "Payment Failed", cls: "gs-pay-pill-failed", icon: "fa-circle-exclamation" },
      cancelled: { label: "Payment Cancelled", cls: "gs-pay-pill-cancelled", icon: "fa-ban" },
    };
    const meta = states[stateKey] || states.pending;
    globalBadge.className = `gs-pay-state-pill ${meta.cls}`;
    globalBadge.innerHTML = `<i class="fa-solid ${meta.icon}"></i><span>${meta.label}</span>`;
    if (crumbConfirmed) {
      crumbConfirmed.classList.toggle("is-current", stateKey === "successful");
    }
  }

  function escapeHtml(val) {
    return String(val ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function refreshLabelFromMethod() {
    if (selectedMethod === "upi") {
      const vpa = document.getElementById("upiVpaInput")?.value?.trim();
      const activeSub = document.querySelector('[data-pane="upi"] .js-sub-option.is-selected');
      const base = activeSub ? activeSub.getAttribute("data-label") : "UPI";
      selectedLabel = vpa ? `${base} (${vpa})` : base;
    } else if (selectedMethod === "credit_card" || selectedMethod === "debit_card") {
      const activeSub = document.querySelector(`[data-pane="${selectedMethod}"] .js-sub-option.is-selected`);
      selectedLabel = activeSub ? activeSub.getAttribute("data-label") : selectedMethod.replace("_", " ");
    } else if (selectedMethod === "netbanking") {
      const sel = document.getElementById("netbankingBankSelect");
      selectedLabel = sel ? sel.value : "Net Banking";
    } else if (selectedMethod === "wallet") {
      const activeSub = document.querySelector('[data-pane="wallet"] .js-sub-option.is-selected');
      selectedLabel = activeSub ? activeSub.getAttribute("data-label") : "Wallet";
    }
  }

  document.querySelectorAll(".js-pay-method-tab").forEach((tab) => {
    tab.addEventListener("click", () => {
      document.querySelectorAll(".js-pay-method-tab").forEach((t) => t.classList.remove("is-active"));
      tab.classList.add("is-active");
      selectedMethod = tab.getAttribute("data-method") || "upi";
      document.querySelectorAll(".js-pay-pane").forEach((pane) => {
        pane.classList.toggle("d-none", pane.getAttribute("data-pane") !== selectedMethod);
      });
      refreshLabelFromMethod();
    });
  });

  document.querySelectorAll(".js-sub-option").forEach((btn) => {
    btn.addEventListener("click", () => {
      const parent = btn.closest(".js-pay-pane");
      if (parent) {
        parent.querySelectorAll(".js-sub-option").forEach((b) => b.classList.remove("is-selected"));
      }
      btn.classList.add("is-selected");
      refreshLabelFromMethod();
    });
  });

  const upiInput = document.getElementById("upiVpaInput");
  if (upiInput) {
    upiInput.addEventListener("input", refreshLabelFromMethod);
  }

  const bankSelect = document.getElementById("netbankingBankSelect");
  document.querySelectorAll(".js-bank-quick").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".js-bank-quick").forEach((b) => b.classList.remove("is-selected"));
      btn.classList.add("is-selected");
      const val = btn.getAttribute("data-bank");
      if (bankSelect && val) bankSelect.value = val;
      refreshLabelFromMethod();
    });
  });
  if (bankSelect) {
    bankSelect.addEventListener("change", refreshLabelFromMethod);
  }

  function showStatusCard(type, title, body, details = null) {
    if (!resultPanel) return;
    const isSuccess = type === "success";
    const nextCta =
      isSuccess && nextUrl
        ? `<a href="${escapeHtml(nextUrl)}" class="gs-btn gs-btn-primary gs-btn-sm">Continue to ${
            nextUrl === "/saved" ? "Saved Stays" : "Requested Page"
          }</a>`
        : "";
    const bookingsCls = isSuccess && nextUrl ? "gs-btn-outline" : "gs-btn-primary";

    resultPanel.innerHTML = `
      <section class="gs-pay-card ${isSuccess ? "gs-pay-success-card" : "border-danger-subtle"} mb-4">
        <div class="d-flex flex-wrap justify-content-between align-items-start gap-2 mb-2">
          <div>
            <div class="gs-eyebrow mb-1">${isSuccess ? "Payment Verified" : "Action Needed"}</div>
            <h2 class="gs-detail-heading mb-0">${escapeHtml(title)}</h2>
          </div>
          <span class="gs-pay-state-pill ${
            isSuccess ? "gs-pay-pill-success" : type === "cancelled" ? "gs-pay-pill-cancelled" : "gs-pay-pill-failed"
          }">
            ${isSuccess ? "Confirmed" : type === "cancelled" ? "Cancelled" : "Failed"}
          </span>
        </div>
        <p class="small text-muted mb-3">${body}</p>
        ${
          details
            ? `<div class="gs-pay-receipt-grid small mb-3">
                <div><span class="text-muted d-block">Transaction ID</span><code>${escapeHtml(details.paymentId)}</code></div>
                <div><span class="text-muted d-block">Order ID</span><code>${escapeHtml(details.orderId)}</code></div>
                <div><span class="text-muted d-block">Method</span><span>${escapeHtml(details.methodLabel)}</span></div>
              </div>`
            : ""
        }
        <div class="d-flex flex-wrap gap-2">
          ${nextCta}
          ${isSuccess ? `<a href="/bookings" class="gs-btn ${bookingsCls} gs-btn-sm">View My Bookings</a>` : ""}
          <a href="/listings" class="gs-btn gs-btn-outline gs-btn-sm">Explore Stays</a>
        </div>
      </section>
    `;
  }

  const sandboxModalEl = document.getElementById("razorpaySandboxModal");
  const sandboxModal =
    sandboxModalEl && window.bootstrap ? new window.bootstrap.Modal(sandboxModalEl) : null;

  async function verifyOnServer(orderId, paymentId, signature) {
    setUiPaymentState("processing");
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
      setUiPaymentState("failed");
      throw new Error(verifyJson.error?.message || "Payment verification failed.");
    }
    setUiPaymentState("successful");
    const methodSection = document.getElementById("paymentMethodSection");
    if (methodSection) methodSection.classList.add("d-none");
    payBtn.innerHTML = '<i class="fa-solid fa-circle-check me-2"></i>Paid &amp; Confirmed';
    payBtn.disabled = true;
    showStatusCard(
      "success",
      "Payment Successful & Booking Confirmed (Test Mode)",
      "Your payment signature passed HMAC-SHA256 backend verification and your booking is now confirmed in MongoDB.",
      { paymentId, orderId, methodLabel: selectedLabel }
    );
  }

  async function reportOutcome(orderId, status, reason) {
    const normalized = status === "cancelled" ? "cancelled" : "failed";
    setUiPaymentState(normalized);
    await fetch("/api/payments/fail", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        bookingId,
        razorpayOrderId: orderId,
        status: normalized,
        reason,
      }),
    });
    payBtn.disabled = false;
    payBtn.innerHTML = `<i class="fa-solid fa-rotate-right me-2"></i>Retry Payment`;
    showStatusCard(
      normalized,
      normalized === "cancelled" ? "Payment Cancelled" : "Payment Failed",
      `${escapeHtml(reason)} Your pending booking has been preserved so you can choose a payment method and try again.`
    );
  }

  async function startCheckoutFlow() {
    refreshLabelFromMethod();
    payBtn.disabled = true;
    payBtn.innerHTML = '<i class="fa-solid fa-spinner fa-spin me-2"></i>Processing Payment...';
    setUiPaymentState("processing");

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
        setUiPaymentState("failed");
        throw new Error(orderJson.error?.message || "Unable to initialize payment order.");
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
              showStatusCard("failed", "Verification Failed", escapeHtml(err.message));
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
      setUiPaymentState("failed");
      showStatusCard("failed", "Checkout Error", escapeHtml(err.message));
      payBtn.disabled = false;
      payBtn.innerHTML = originalCtaHtml;
    }
  }

  payBtn.addEventListener("click", startCheckoutFlow);
  mobilePayBtns.forEach((b) => b.addEventListener("click", startCheckoutFlow));

  const successBtn = document.getElementById("sandboxSuccessBtn");
  const failBtn = document.getElementById("sandboxFailBtn");
  const cancelBtn = document.getElementById("sandboxCancelBtn");
  const closeModalBtn = document.getElementById("rzpCloseModalBtn");

  if (successBtn) {
    successBtn.addEventListener("click", async () => {
      if (!currentOrder) return;
      successBtn.disabled = true;
      setUiPaymentState("processing");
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
        setUiPaymentState("failed");
        showStatusCard("failed", "Verification Failed", escapeHtml(err.message));
        payBtn.disabled = false;
        payBtn.innerHTML = `<i class="fa-solid fa-rotate-right me-2"></i>Retry Payment`;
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
    } else {
      payBtn.disabled = false;
      payBtn.innerHTML = originalCtaHtml;
    }
    if (sandboxModal) sandboxModal.hide();
  };

  if (cancelBtn) cancelBtn.addEventListener("click", handleCancel);
  if (closeModalBtn) closeModalBtn.addEventListener("click", handleCancel);
})();
