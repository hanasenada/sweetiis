/* =========================================================
   SWEETIIS - KIRIM BUKTI PEMBAYARAN (payment-proof.html, Tahap 4)

   payment-proof.html?id=<pesanan_id>
   - Data pesanan & status pembayaran dari server (GET /api/pesanan/<id>);
     server hanya mengembalikan pesanan milik Customer yang login (404
     untuk pesanan Customer lain).
   - Form hanya tampil jika server mengizinkan (dapat_unggah_pembayaran):
     belum ada bukti Pending/Verified, pesanan Waiting Payment, dan belum
     melewati batas pembayaran. Bukti lama tidak dihapus.
   - Upload: FormData lewat SweetiisCheckout.uploadProof (Idempotency-Key;
     setelah timeout/putus, status di server diperiksa sebelum dianggap gagal).
   - Dipakai juga saat pesanan berhasil dibuat di cart.html tetapi
     uploadnya gagal: pesanan TIDAK dibuat ulang.
   Semua data dinamis dipasang lewat textContent.
========================================================= */

(function () {
    "use strict";

    var Checkout = window.SweetiisCheckout;
    var NOTICE_KEY = "sweetiisUploadNotice"; // sessionStorage, dari cart.html

    var PAYMENT_LABEL = {
        Pending: "menunggu verifikasi Admin",
        Verified: "sudah terverifikasi",
        Rejected: "ditolak"
    };

    function byId(id) { return document.getElementById(id); }

    function text(id, value) { byId(id).textContent = value || ""; }

    function orderIdFromUrl() {
        var raw = new URLSearchParams(location.search).get("id") || "";
        if (/^\d+$/.test(raw)) return raw;
        var parsed = window.SweetiisApi && window.SweetiisApi.parseOrderNumber
            ? window.SweetiisApi.parseOrderNumber(raw) : null;
        return parsed ? String(parsed) : "";
    }

    var orderId = orderIdFromUrl();
    var current = null;     // detail pesanan terakhir dari server
    var busy = false;

    var picker = window.SweetiisPhotoPicker.create(window.SweetiisPaymentProofs, function () { setBusy(false); });

    function setBusy(state) {
        busy = state;
        picker.setBusy(state);
        byId("sendButton").disabled = state || !picker.photo();
        byId("sendButton").textContent = state ? "Mengirim..." : "Kirim Bukti Pembayaran";
    }

    function block(title, message, link) {
        byId("payForm").hidden = true;
        byId("payBlocked").hidden = false;
        text("payBlockedTitle", title);
        var p = byId("payBlockedText");
        p.textContent = message;
        if (link) {
            p.append(" ");
            var a = document.createElement("a");
            a.href = link.href;
            a.textContent = link.label;
            p.appendChild(a);
        }
    }

    function formatDate(iso) {
        var d = new Date(iso);
        if (isNaN(d.getTime())) return "";
        return d.toLocaleString("id-ID", { dateStyle: "long", timeStyle: "short" });
    }

    function selectedMethod() {
        var checked = document.querySelector('input[name="payMethod"]:checked');
        return checked ? checked.value : "";
    }

    function showMethodInfo() {
        var method = selectedMethod();
        byId("payQrisInfo").hidden = method !== "QRIS";
        byId("payBankInfo").hidden = method !== "Transfer Bank";
    }

    // Pesan dari cart.html: pesanan dibuat tetapi upload belum berhasil
    function takeNotice() {
        var notice = null;
        try {
            notice = JSON.parse(sessionStorage.getItem(NOTICE_KEY));
            sessionStorage.removeItem(NOTICE_KEY);
        } catch (e) { notice = null; }
        if (!notice || String(notice.id) !== orderId || !(Date.now() - Number(notice.at) < 30 * 60 * 1000)) return "";
        return String(notice.message || "");
    }

    var notice = takeNotice();

    function render(order) {
        current = order;
        var number = Checkout.orderNumber(order.pesanan_id);
        var last = Checkout.lastPayment(order);

        text("payOrderId", "Pesanan " + number);
        text("payTotal", Checkout.rupiah(order.total_harga));
        // Nominal QRIS/VA = total pesanan dari server
        if (window.SweetiisPaymentInfo) window.SweetiisPaymentInfo.setTotal(order.total_harga);
        byId("backLink").href = "order-status.html?id=" + encodeURIComponent(order.pesanan_id);

        // Status pembayaran dari server
        text("payStatus", last
            ? "Status pembayaran: " + last.metode_pembayaran + ", " +
              (PAYMENT_LABEL[last.status_pembayaran] || last.status_pembayaran) + "."
            : "Status pembayaran: belum ada bukti pembayaran.");
        byId("payStatus").hidden = false;

        if (!order.dapat_unggah_pembayaran) {
            if (last && last.status_pembayaran === "Pending") {
                block("Bukti pembayaran sudah diterima",
                      "Bukti pembayaran pesanan " + number + " sedang menunggu verifikasi Admin. " +
                      "Anda tidak perlu mengirim ulang.");
            } else if (last && last.status_pembayaran === "Verified") {
                block("Pembayaran sudah terverifikasi",
                      "Pembayaran pesanan " + number + " sudah diverifikasi Admin.");
            } else if (order.kedaluwarsa) {
                block("Batas pembayaran sudah berakhir",
                      "Batas waktu pembayaran pesanan " + number + " sudah lewat, sehingga bukti " +
                      "pembayaran tidak dapat dikirim. Hubungi Sweetiis jika Anda sudah membayar.");
            } else {
                block("Bukti pembayaran tidak dapat dikirim",
                      "Pesanan " + number + " berstatus " + order.status_pesanan +
                      ", sehingga bukti pembayaran tidak dapat dikirim.");
            }
            return;
        }

        byId("payBlocked").hidden = true;
        byId("payForm").hidden = false;

        var rejected = last && last.status_pembayaran === "Rejected";
        text("payHeading", rejected ? "Kirim Ulang Bukti Pembayaran" : "Kirim Bukti Pembayaran");
        document.title = (rejected ? "Kirim Ulang Bukti Pembayaran" : "Kirim Bukti Pembayaran") + " - Sweetiis";

        byId("payRejected").hidden = !rejected;
        text("payRejected", rejected
            ? "Bukti sebelumnya ditolak Admin" + (last.alasan_penolakan ? ": " + last.alasan_penolakan : ".") +
              " Silakan kirim bukti yang baru."
            : "");

        byId("payNotice").hidden = !notice;
        text("payNotice", notice
            ? "Pesanan " + number + " sudah dibuat, tetapi bukti pembayaran belum terkirim: " + notice +
              " Silakan unggah lagi di bawah; pesanan tidak perlu dibuat ulang."
            : "");

        var deadline = order.batas_pembayaran ? formatDate(order.batas_pembayaran) : "";
        byId("payDeadline").hidden = !deadline;
        text("payDeadline", deadline ? "Batas pembayaran: " + deadline + "." : "");

        if (last && !selectedMethod()) {
            var radio = document.querySelector('input[name="payMethod"][value="' +
                (last.metode_pembayaran === "QRIS" ? "QRIS" : "Transfer Bank") + '"]');
            if (radio) radio.checked = true;
        }
        showMethodInfo();
        setBusy(false);
    }

    function load() {
        text("payOrderId", "Memuat pesanan...");
        return Checkout.order(orderId).then(function (res) {
            if (res.ok) { render(res.data); return; }
            text("payOrderId", "");
            if (res.status === 401) {
                block("Login diperlukan", "Sesi login Anda berakhir.", { href: "signin.html", label: "Login sebagai Customer" });
            } else if (res.status === 404) {
                block("Pesanan tidak ditemukan", "Pesanan ini tidak ditemukan pada akun Anda.");
            } else {
                block("Pesanan gagal dimuat", Checkout.message(res, "Data pesanan gagal dimuat.") +
                      " Muat ulang halaman untuk mencoba lagi.");
            }
        });
    }

    function submit() {
        if (busy || !current) return;
        var method = selectedMethod();
        if (!method) { picker.showError("Pilih metode pembayaran terlebih dahulu."); return; }
        if (!picker.photo()) {
            picker.showError("Unggah foto bukti pembayaran terlebih dahulu.");
            byId("photoButton").focus();
            return;
        }
        picker.showError("");
        setBusy(true);

        Checkout.uploadProof(current.pesanan_id, method, picker.photo()).then(function (res) {
            if (res.ok) {
                window.location.href = "success.html?id=" + encodeURIComponent(current.pesanan_id);
                return;
            }
            setBusy(false);
            if (res.status === 401) {
                picker.showError("Sesi login Anda berakhir. Login kembali, lalu buka halaman ini lagi.");
                return;
            }
            var detail = res.errors && (res.errors.bukti || res.errors.metode_pembayaran);
            picker.showError(typeof detail === "string" ? detail : res.message);
            // Status pesanan mungkin berubah (kedaluwarsa, bukti lain diterima): muat ulang
            if (res.status === 409) load();
        });
    }

    document.querySelectorAll('input[name="payMethod"]').forEach(function (radio) {
        radio.addEventListener("change", showMethodInfo);
    });

    byId("payForm").addEventListener("submit", function (e) {
        e.preventDefault();
        submit();
    });

    if (!orderId) {
        block("Pesanan tidak ditemukan", "Nomor pesanan tidak ada pada alamat halaman ini.");
        return;
    }

    window.SweetiisCustomer.ready().then(function () {
        if (!window.SweetiisCustomer.isLoggedIn()) {
            block("Login diperlukan", "Login sebagai Customer untuk mengirim bukti pembayaran.",
                  { href: "signin.html", label: "Login" });
            return;
        }
        load();
    });
})();
