/* =========================================================
   SWEETIIS - STATUS PESANAN & BUKTI PENERIMAAN (CUSTOMER)

   Satu script untuk empat halaman (lihat data-orders-page):
     order-status.html          daftar pesanan Customer
     order-status.html?id=...   satu pesanan: status, ringkasan, bukti
     payment-proof.html?id=     kirim ulang bukti pembayaran (setelah ditolak)
     confirm-receipt.html?id=   kirim foto bukti penerimaan
     receipt-sent.html?id=      hasil pengiriman, mengikuti status bukti

   Customer wajib login dan hanya melihat pesanan dengan email yang
   sama dengan sesinya. Aturan pengiriman bukti ada di
   sweetiis-store.js. Foto bukti pembayaran disimpan lewat
   payment-proof-store.js, foto bukti penerimaan lewat receipt-store.js
   (dua penyimpanan terpisah); pilih foto + pratinjau di photo-picker.js.

   PENTING: pemeriksaan ini berjalan di browser (demo). Di produksi,
   server wajib memeriksa pemilik pesanan dan status pesanan.
========================================================= */

(function (global) {
    "use strict";

    var Store = global.SweetiisStore;
    var Customer = global.SweetiisCustomer;

    var page = document.body.getAttribute("data-orders-page");
    var main = document.getElementById("ordersMain");
    var orderId = new URLSearchParams(location.search).get("id") || "";

    var ORDER_VARIANT = { "Waiting Payment": "warn", "Processing": "info", "Shipped": "maroon", "Completed": "ok", "Cancelled": "muted" };
    var RECEIPT_VARIANT = { "Pending": "warn", "Approved": "ok", "Rejected": "danger" };
    var PAYMENT_VARIANT = { "Pending": "warn", "Verified": "ok", "Rejected": "danger" };

    function byId(id) { return document.getElementById(id); }

    function esc(text) {
        return String(text == null ? "" : text)
            .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
            .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
    }

    function rupiah(value) {
        return "Rp" + Number(value || 0).toLocaleString("id-ID");
    }

    function dateTime(iso) {
        var d = new Date(iso);
        if (isNaN(d)) return "-";
        return d.toLocaleDateString("id-ID", { day: "numeric", month: "long", year: "numeric" }) +
               ", " + d.toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" });
    }

    function url(file, id) {
        return file + "?id=" + encodeURIComponent(id);
    }

    function badge(label, variant) {
        return '<span class="co-badge is-' + (variant || "muted") + '">' + esc(label) + "</span>";
    }

    function orderBadge(order) {
        return badge(Store.ORDER_STATUS[order.status] || order.status, ORDER_VARIANT[order.status]);
    }

    function receiptBadge(receipt, prefix) {
        return badge((prefix || "") + (Store.RECEIPT_STATUS[receipt.status] || receipt.status), RECEIPT_VARIANT[receipt.status]);
    }

    function paymentBadge(status, prefix) {
        return badge((prefix || "") + (Store.PAYMENT_STATUS[status] || status), PAYMENT_VARIANT[status]);
    }

    // Pembayaran belum selesai: tampilkan status bukti pembayaran di samping status pesanan
    function waitingPaymentBadge(order) {
        return order.status === "Waiting Payment" && (Store.latestPayment(order) || order.payment.proof)
            ? " " + paymentBadge(order.payment.status, "Pembayaran: ") : "";
    }

    // Tombol hanya ada jika bukti pembayaran baru boleh dikirim (bukti terakhir ditolak)
    function payAgainButton(order, extraClass) {
        if (!Store.checkPayment(order, Customer.currentEmail()).ok) return "";
        return '<a class="co-btn' + (extraClass || "") + '" href="' + url("payment-proof.html", order.id) + '">' +
               "Kirim Ulang Bukti Pembayaran</a>";
    }

    function row(label, value, className) {
        return "<div" + (className ? ' class="' + className + '"' : "") + "><dt>" + label + "</dt><dd>" + value + "</dd></div>";
    }

    var ALL_ORDERS_LINK =
        '<a class="co-back" href="order-status.html">' +
        '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 18l-6-6 6-6"/></svg>Semua Pesanan</a>';

    function myOrder() {
        return orderId ? Store.getOrderOf(orderId, Customer.currentEmail()) : null;
    }

    // Tombol hanya ada jika bukti benar-benar boleh dikirim
    function confirmButton(order, extraClass) {
        if (!Store.checkReceipt(order, Customer.currentEmail()).ok) return "";
        return '<a class="co-btn' + (extraClass || "") + '" href="' + url("confirm-receipt.html", order.id) + '">' +
               "Konfirmasi Pesanan Tiba</a>";
    }

    function requireLogin() {
        if (Customer.isLoggedIn()) return true;
        if (global.SweetiisToast) {
            global.SweetiisToast.queue("Login diperlukan", "Silakan login sebagai Customer untuk melihat pesanan Anda.", "error");
        }
        location.replace(Customer.ORDERS_LOGIN_URL);
        return false;
    }

    /* ---------------- Status pesanan ---------------- */

    function listHtml() {
        var orders = Store.listOrdersOf(Customer.currentEmail());
        var head = '<header class="co-head is-center"><h1>Status Pesanan</h1></header>';
        if (!orders.length) {
            return head + '<section class="co-card co-message"><h2>Belum ada pesanan</h2>' +
                "<p>Pesanan yang Anda buat dengan akun ini akan tampil di sini.</p>" +
                '<a class="co-btn" href="products.html">Lihat Produk</a></section>';
        }
        return head + '<ul class="co-list">' + orders.map(function (o) {
            var count = o.items.reduce(function (n, i) { return n + i.qty; }, 0);
            var receipt = Store.latestReceipt(o);
            return '<li class="co-card co-order"><div><h2>' + esc(o.id) + "</h2>" +
                "<p>" + esc(dateTime(o.createdAt)) + " · " + count + " item · " + rupiah(o.total) + "</p>" +
                orderBadge(o) + waitingPaymentBadge(o) +
                (receipt && o.status === "Shipped" ? " " + receiptBadge(receipt, "Bukti: ") : "") +
                '</div><div class="co-actions">' + payAgainButton(o, " is-fit") + confirmButton(o, " is-fit") +
                '<a class="co-btn is-outline is-fit" href="' + url("order-status.html", o.id) + '">Lihat Pesanan</a></div></li>';
        }).join("") + "</ul>";
    }

    function stepsHtml(order) {
        if (order.status === "Cancelled") return '<p class="co-note">Pesanan ini dibatalkan.</p>';
        var reached = ["Waiting Payment", "Processing", "Shipped", "Completed"].indexOf(order.status);
        var steps = [
            ["Pesanan Dibuat", order.createdAt],
            ["Diproses", order.payment.verifiedAt],
            ["Dikirim", order.shipping.shippedAt],
            ["Selesai", order.shipping.deliveredAt]
        ];
        return '<ol class="co-steps">' + steps.map(function (s, i) {
            var done = i <= reached;
            return "<li" + (done ? ' class="is-done"' : "") + (i === reached ? ' aria-current="step"' : "") + "><span>" +
                   (done ? "✓" : i + 1) + "</span>" + s[0] +
                   (done && s[1] ? "<small>" + esc(dateTime(s[1])) + "</small>" : "") + "</li>";
        }).join("") + "</ol>";
    }

    // Keterangan jika bukti belum / tidak dapat dikirim. Aturannya tetap
    // dari Store.checkReceipt(); teks ini hanya penjelasan untuk Customer.
    function confirmNote(order) {
        if (order.status === "Waiting Payment" || order.status === "Processing") {
            return "Konfirmasi pesanan tersedia setelah pesanan dikirim.";
        }
        if (order.status === "Completed") return "Pesanan ini sudah selesai.";
        if (order.status === "Cancelled") return "Pesanan ini dibatalkan, sehingga tidak perlu dikonfirmasi.";
        return Store.checkReceipt(order, Customer.currentEmail()).error || "";
    }

    function receiptHtml(order) {
        var receipts = Store.receiptsOf(order).slice().reverse();
        var button = confirmButton(order, " is-block");
        var body = receipts.length
            ? '<ul class="co-receipts">' + receipts.map(function (r) {
                return "<li>" + receiptBadge(r) + "<p>Dikirim " + esc(dateTime(r.uploadedAt)) + "</p>" +
                       (r.status === "Rejected" && r.rejectReason ? "<p>Alasan: " + esc(r.rejectReason) + "</p>" : "") + "</li>";
            }).join("") + "</ul>"
            : "<p>Setelah pesanan sampai, kirim foto barang yang Anda terima.</p>";

        if (!button) {
            var waiting = order.status === "Waiting Payment" || order.status === "Processing";
            // Belum dikirim: tombol terlihat tetapi tidak dapat dipakai
            button = (waiting
                ? '<button type="button" class="co-btn is-block" id="confirmArrivalBtn" disabled aria-describedby="confirmNote">' +
                  "Konfirmasi Pesanan Tiba</button>"
                : "") +
                '<p class="co-hint" id="confirmNote">' + esc(confirmNote(order)) + "</p>";
        }
        return '<section class="co-card" id="bukti"><h2>Bukti Penerimaan</h2>' + body + button + "</section>";
    }

    // Riwayat bukti pembayaran (terpisah dari bukti penerimaan)
    function paymentHtml(order) {
        var payments = Store.paymentsOf(order).slice().reverse();
        if (!payments.length) return "";
        var button = payAgainButton(order, " is-block");
        var note = "";
        if (order.status === "Waiting Payment" && order.payment.status === "Pending") {
            note = "Bukti pembayaran sedang menunggu verifikasi Admin. Pesanan diproses setelah pembayaran terverifikasi.";
        } else if (button) {
            note = "Bukti pembayaran terakhir ditolak. Silakan kirim bukti pembayaran yang baru.";
        }
        return '<section class="co-card" id="pembayaran"><h2>Bukti Pembayaran</h2>' +
            '<ul class="co-receipts">' + payments.map(function (p) {
                return "<li>" + paymentBadge(p.status) + "<p>" + esc(p.method) + " · dikirim " + esc(dateTime(p.submittedAt)) + "</p>" +
                       (p.status === "Rejected" && p.rejectReason ? "<p>Alasan: " + esc(p.rejectReason) + "</p>" : "") + "</li>";
            }).join("") + "</ul>" +
            (note ? '<p class="co-hint">' + esc(note) + "</p>" : "") + button + "</section>";
    }

    function detailHtml(order) {
        var items = order.items.map(function (i) {
            return "<li><span><strong>" + esc(i.name) + "</strong><small>" + i.qty + " × " + rupiah(i.price) + "</small></span>" +
                   "<span>" + rupiah(i.subtotal) + "</span></li>";
        }).join("");
        return ALL_ORDERS_LINK +
            '<header class="co-head is-center"><h1>Status Pesanan</h1><p class="co-order-id">' +
                "<span>" + esc(order.id) + "</span> " + orderBadge(order) + waitingPaymentBadge(order) + "</p></header>" +
            '<section class="co-card co-progress" aria-label="Perkembangan pesanan">' + stepsHtml(order) + "</section>" +
            '<section class="co-card" id="ringkasan"><h2>Ringkasan Pesanan</h2>' +
                '<ul class="co-items">' + items + "</ul>" +
                '<div class="co-info-grid">' +
                    '<div class="co-info"><h3>Informasi Pembayaran</h3><dl class="co-rows">' +
                        row("Metode", esc(order.payment.method || "-")) +
                        row("Status", esc(Store.PAYMENT_STATUS[order.payment.status] || order.payment.status || "-")) +
                    "</dl></div>" +
                    '<div class="co-info"><h3>Informasi Penerima</h3><dl class="co-rows">' +
                        row("Nama", esc(order.customer.name || "-")) +
                        row("No. HP", esc(order.customer.phone || "-")) +
                    "</dl></div>" +
                    '<div class="co-info is-wide"><h3>Alamat Pengiriman</h3><p>' + esc(order.shipping.address || "-") + "</p></div>" +
                "</div>" +
                '<dl class="co-rows">' + row("Total", rupiah(order.total), "is-total") + "</dl>" +
            "</section>" + paymentHtml(order) + receiptHtml(order);
    }

    function notFoundHtml() {
        return ALL_ORDERS_LINK +
            '<section class="co-card co-message"><h2>Pesanan tidak ditemukan</h2>' +
            "<p>Pesanan ini tidak ada di akun Anda.</p></section>";
    }

    function renderStatus() {
        var order = myOrder();
        main.innerHTML = !orderId ? listHtml() : order ? detailHtml(order) : notFoundHtml();
    }

    /* ---------------- Hasil pengiriman bukti ---------------- */

    var CHECK_ICON = '<div class="co-check"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12.5l5 5L20 6.5"/></svg></div>';
    var CROSS_ICON = '<div class="co-check is-rejected"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></div>';

    // Isi halaman mengikuti status bukti terbaru
    var SENT_VIEW = {
        "Pending": {
            icon: CHECK_ICON,
            title: "Bukti Berhasil Dikirim!",
            text: "Terima kasih sudah mengonfirmasi pesanan Anda. Pesanan dinyatakan selesai setelah Admin menyetujui bukti ini."
        },
        "Approved": {
            icon: CHECK_ICON,
            title: "Bukti Penerimaan Disetujui",
            text: "Admin sudah menyetujui bukti penerimaan Anda dan pesanan ini telah selesai. Terima kasih."
        },
        "Rejected": {
            icon: CROSS_ICON,
            title: "Bukti Penerimaan Ditolak",
            text: "Admin menolak foto yang Anda kirim. Pesanan belum selesai; silakan kirim foto baru."
        }
    };

    function renderSent() {
        var order = myOrder();
        var receipt = order && Store.latestReceipt(order);
        var view = receipt && SENT_VIEW[receipt.status];
        if (!view) {
            // Tidak ada bukti yang pernah dikirim: jangan tampilkan "berhasil"
            location.replace(orderId ? url("order-status.html", orderId) : "order-status.html");
            return;
        }
        var resend = confirmButton(order, " is-block"); // hanya ada jika bukti ditolak
        document.title = view.title.replace("!", "") + " - Sweetiis";
        main.innerHTML =
            '<section class="co-card co-sent">' + view.icon +
                "<h1>" + view.title + "</h1>" +
                "<p>" + view.text + "</p>" +
                '<dl class="co-rows">' +
                    row("Nomor Pesanan", esc(order.id)) +
                    row("Waktu Upload", esc(dateTime(receipt.uploadedAt))) +
                    row("Status Bukti", receiptBadge(receipt)) +
                    (receipt.status === "Rejected" && receipt.rejectReason ? row("Alasan", esc(receipt.rejectReason)) : "") +
                "</dl>" + resend +
                '<a class="co-btn is-block' + (resend ? " is-outline" : "") + '" href="order-status.html">Kembali ke Status Pesanan</a>' +
                '<a class="co-link" href="' + url("order-status.html", order.id) + '#ringkasan">Lihat Ringkasan Pesanan</a>' +
            "</section>";
    }

    /* ---------------- Kirim foto bukti ----------------
       Satu alur kirim untuk dua jenis bukti. Aturan (Store), tempat
       foto (IndexedDB), dan halaman tujuannya tetap terpisah. */

    var UPLOAD = {
        confirm: {
            photos: function () { return global.SweetiisReceipts; },
            label: "Kirim Bukti",
            missing: "Pilih foto bukti penerimaan terlebih dahulu.",
            check: function (order) { return Store.checkReceipt(order, Customer.currentEmail()); },
            add: function (photo) { return Store.addReceipt(orderId, Customer.currentEmail(), photo); },
            done: function () { location.replace(url("receipt-sent.html", orderId)); }
        },
        payment: {
            photos: function () { return global.SweetiisPaymentProofs; },
            label: "Kirim Bukti Pembayaran",
            missing: "Unggah foto bukti pembayaran terlebih dahulu.",
            check: function (order) { return Store.checkPayment(order, Customer.currentEmail()); },
            add: function (photo) { return Store.submitPayment(orderId, Customer.currentEmail(), selectedMethod(), photo); },
            done: function () {
                if (global.SweetiisToast) {
                    global.SweetiisToast.queue("Bukti pembayaran terkirim", "Bukti pembayaran sedang menunggu verifikasi Admin.");
                }
                location.replace(url("order-status.html", orderId) + "#pembayaran");
            }
        }
    };

    var picker = null;      // photo-picker.js
    var sending = false;

    function setSending(state) {
        sending = state;
        picker.setBusy(state);
        byId("sendButton").disabled = state || (page === "payment" && !picker.photo());
        byId("sendButton").textContent = state ? "Mengirim..." : UPLOAD[page].label;
    }

    function sendPhoto() {
        var upload = UPLOAD[page];
        if (sending || !requireLogin()) return;
        if (page === "payment" && !selectedMethod()) {
            picker.showError("Pilih metode pembayaran terlebih dahulu.");
            return;
        }
        var photo = picker.photo();
        if (!photo) {
            picker.showError(upload.missing);
            byId("photoButton").focus();
            return;
        }
        if (!upload.check(myOrder()).ok) { render(); return; }

        setSending(true);
        picker.showError("");

        var photos = upload.photos();
        photos.save(photo).then(function (key) {
            var result = upload.add({ key: key, name: photo.name, type: photo.type, size: photo.size });
            if (result.ok) return result;
            // Data bukti gagal dicatat: jangan tinggalkan foto tanpa pesanan
            return photos.remove(key).then(null, function () { /* abaikan */ })
                .then(function () { return result; });
        }, function () {
            return { ok: false, error: "Foto gagal disimpan di browser ini. Periksa ruang penyimpanan, lalu coba lagi." };
        }).then(function (result) {
            if (result.ok) {
                upload.done();
                return;
            }
            setSending(false);
            picker.showError(result.error);
        });
    }

    /* ---------------- Konfirmasi pesanan tiba ---------------- */

    function renderConfirm() {
        if (sending) return;
        var order = myOrder();
        var allowed = Store.checkReceipt(order, Customer.currentEmail());

        byId("confirmOrderId").textContent = order ? order.id : "";
        byId("backLink").href = order ? url("order-status.html", order.id) : "order-status.html";
        byId("confirmForm").hidden = !allowed.ok;
        byId("confirmBlocked").hidden = allowed.ok;
        byId("confirmBlockedText").textContent = allowed.ok ? "" : allowed.error;

        // Boleh kirim tetapi sudah ada bukti = bukti terakhir ditolak
        var last = allowed.ok ? Store.latestReceipt(order) : null;
        byId("confirmRejected").hidden = !last;
        byId("confirmRejected").textContent = last
            ? "Bukti sebelumnya ditolak Admin." + (last.rejectReason ? " Alasan: " + last.rejectReason : "")
            : "";
    }

    /* ---------------- Kirim ulang bukti pembayaran ---------------- */

    function selectedMethod() {
        var checked = document.querySelector('input[name="payMethod"]:checked');
        return checked ? checked.value : "";
    }

    // Info QRIS / rekening mengikuti metode yang dipilih
    function showMethodInfo() {
        var method = selectedMethod();
        byId("payQrisInfo").hidden = method !== "QRIS";
        byId("payBankInfo").hidden = method !== "Transfer Bank";
    }

    function renderPayment() {
        if (sending) return;
        var order = myOrder();
        var allowed = Store.checkPayment(order, Customer.currentEmail());

        byId("payOrderId").textContent = order ? order.id : "";
        byId("backLink").href = order ? url("order-status.html", order.id) : "order-status.html";
        byId("payForm").hidden = !allowed.ok;
        byId("payBlocked").hidden = allowed.ok;
        byId("payBlockedText").textContent = allowed.ok ? "" : allowed.error;
        if (!allowed.ok) return;

        byId("payTotal").textContent = rupiah(order.total);
        var last = Store.latestPayment(order) || order.payment;
        var rejected = last && last.status === "Rejected";
        byId("payRejected").hidden = !rejected;
        byId("payRejected").textContent = rejected
            ? "Bukti pembayaran sebelumnya ditolak Admin." + (last.rejectReason ? " Alasan: " + last.rejectReason : "")
            : "";

        // Metode terakhir terpilih lebih dulu; pilihan Customer tidak ditimpa
        if (!selectedMethod() && last) {
            var radio = document.querySelector('input[name="payMethod"][value="' + last.method + '"]');
            if (radio) radio.checked = true;
        }
        showMethodInfo();
    }

    function bindUpload() {
        picker = global.SweetiisPhotoPicker.create(UPLOAD[page].photos(), function () {
            if (!sending) setSending(false);
        });
        byId(page === "payment" ? "payForm" : "confirmForm").addEventListener("submit", function (e) {
            e.preventDefault();
            sendPhoto();
        });
        if (page === "payment") {
            document.querySelectorAll('input[name="payMethod"]').forEach(function (radio) {
                radio.addEventListener("change", function () {
                    picker.showError("");
                    showMethodInfo();
                });
            });
            setSending(false); // tombol kirim aktif setelah foto dipilih
        }
    }

    /* ---------------- Mulai ---------------- */

    var render = { status: renderStatus, confirm: renderConfirm, payment: renderPayment, sent: renderSent }[page];

    function refresh() {
        if (requireLogin()) render();
    }

    if (UPLOAD[page]) bindUpload();
    refresh();

    // Tautan #ringkasan / #pembayaran: isinya baru ada setelah dirender
    var target = location.hash && byId(location.hash.slice(1));
    if (target) target.scrollIntoView();

    // Perubahan dari tab lain (verifikasi Admin, logout) langsung terlihat
    global.addEventListener("storage", refresh);

    // Dibuka lagi lewat tombol Back: sesuaikan dengan data terbaru
    global.addEventListener("pageshow", function (event) {
        if (event.persisted) refresh();
    });
})(window);
