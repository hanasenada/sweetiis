
function verifyPayment() {
    const confirmation = confirm(
        "Are you sure you want to verify this payment?"
    );

    if (confirmation) {
        document.getElementById("paymentStatus").innerHTML =
            '<span style="background:#e2f3e5;color:#478653;padding:10px 18px;border-radius:25px;">Verified</span>';

        alert("Payment successfully verified!");
    }
}

function updateOrderStatus() {
    const status = document.getElementById("orderStatus").value;

    document.getElementById("currentStatus").textContent = status;

    alert("Order status successfully updated to " + status + "!");
}


let currentOrderStatus = "Processing";
let pendingOrderStatus = "Processing";

function openStatusModal() {
    pendingOrderStatus = currentOrderStatus;

    document.querySelectorAll('input[name="status"]').forEach(radio => {
        radio.checked = radio.value === pendingOrderStatus;
    });

    updateStatusOptionStyle();

    document.getElementById("statusModal").classList.add("show");
}

function closeStatusModal() {
    document.getElementById("statusModal").classList.remove("show");
}

function updateStatusOptionStyle() {
    document.querySelectorAll(".od-option").forEach(option => {
        const radio = option.querySelector('input[name="status"]');
        option.classList.toggle("selected", radio.checked);
    });
}

document.querySelectorAll('input[name="status"]').forEach(radio => {
    radio.addEventListener("change", function () {
        pendingOrderStatus = this.value;
        updateStatusOptionStyle();
    });
});

function confirmStatus() {
    const selected = document.querySelector(
        'input[name="status"]:checked'
    );

    if (!selected) {
        alert("Please select an order status.");
        return;
    }

    currentOrderStatus = selected.value;

    document.getElementById("selectedStatusText").textContent =
        currentOrderStatus;

    document.getElementById("headingStatus").textContent =
        currentOrderStatus;

    document.getElementById("timelineStatus").textContent =
        currentOrderStatus;

    if (currentOrderStatus === "Out for Delivery") {
        document.getElementById("shippingStatus").textContent =
            "Sedang dikirim";
    } else if (currentOrderStatus === "Finish") {
        document.getElementById("shippingStatus").textContent =
            "Terkirim";
    } else {
        document.getElementById("shippingStatus").textContent =
            "Belum dikirim";
    }

    closeStatusModal();

    alert("Order status successfully updated!");
}

function saveOrderStatus() {
    openStatusModal();
}

function viewPaymentProof() {
    alert("Payment proof is not available in this demo.");
}
