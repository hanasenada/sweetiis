/* =========================================================
   SWEETIIS - STATUS PESANAN & BUKTI PENERIMAAN (CUSTOMER)

   Satu script untuk tiga halaman (lihat data-orders-page):
     order-status.html          daftar pesanan Customer
     order-status.html?id=...   satu pesanan: status, ringkasan, bukti
     confirm-receipt.html?id=   kirim foto bukti penerimaan
     receipt-sent.html?id=      hasil pengiriman, mengikuti status bukti

   Customer wajib login dan hanya melihat pesanan dengan email yang
   sama dengan sesinya. Aturan pengiriman bukti ada di
   sweetiis-store.js, fotonya di receipt-store.js.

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

    function fileSize(bytes) {
        return bytes < 1048576
            ? Math.max(1, Math.round(bytes / 1024)) + " KB"
            : (bytes / 1048576).toFixed(1).replace(".", ",") + " MB";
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
        var head = '<header class="co-head"><h1>Status Pesanan</h1></header>';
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
                orderBadge(o) +
                (receipt && o.status === "Shipped" ? " " + receiptBadge(receipt, "Bukti: ") : "") +
                '</div><div class="co-actions">' + confirmButton(o) +
                '<a class="co-btn is-outline" href="' + url("order-status.html", o.id) + '">Lihat Pesanan</a></div></li>';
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

    function receiptHtml(order) {
        var receipts = Store.receiptsOf(order).slice().reverse();
        var button = confirmButton(order, " is-block");
        if (!receipts.length && !button) return "";
        var body = receipts.length
            ? '<ul class="co-receipts">' + receipts.map(function (r) {
                return "<li>" + receiptBadge(r) + "<p>Dikirim " + esc(dateTime(r.uploadedAt)) + "</p>" +
                       (r.status === "Rejected" && r.rejectReason ? "<p>Alasan: " + esc(r.rejectReason) + "</p>" : "") + "</li>";
            }).join("") + "</ul>"
            : "<p>Setelah pesanan sampai, kirim foto barang yang Anda terima.</p>";
        return '<section class="co-card"><h2>Bukti Penerimaan</h2>' + body + button + "</section>";
    }

    function detailHtml(order) {
        var items = order.items.map(function (i) {
            return "<li><span><strong>" + esc(i.name) + "</strong><small>" + i.qty + " × " + rupiah(i.price) + "</small></span>" +
                   "<span>" + rupiah(i.subtotal) + "</span></li>";
        }).join("");
        return ALL_ORDERS_LINK +
            '<header class="co-head"><h1>Status Pesanan</h1><p class="co-order-id">' + esc(order.id) + " " + orderBadge(order) + "</p></header>" +
            stepsHtml(order) +
            '<div class="co-columns"><section class="co-card" id="ringkasan"><h2>Ringkasan Pesanan</h2>' +
                '<ul class="co-items">' + items + '</ul><dl class="co-rows">' +
                    row("Pembayaran", esc(order.payment.method || "-")) +
                    row("Penerima", esc(order.customer.name || "-")) +
                    row("Alamat", esc(order.shipping.address || "-")) +
                    row("Total", rupiah(order.total), "is-total") +
                "</dl></section>" + receiptHtml(order) + "</div>";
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

    /* ---------------- Kirim bukti penerimaan ---------------- */

    var photo = null;       // foto terpilih yang sudah lolos pemeriksaan
    var previewUrl = "";
    var reading = 0;        // hanya hasil pilihan terakhir yang dipakai
    var sending = false;

    function showError(message) {
        byId("photoError").textContent = message;
    }

    function choosePhoto(file) {
        if (!file || sending) return;
        var turn = ++reading;
        showError("");
        global.SweetiisReceipts.read(file).then(function (result) {
            if (turn !== reading || sending) return;
            photo = result;
            if (previewUrl) URL.revokeObjectURL(previewUrl);
            previewUrl = URL.createObjectURL(photo.blob);
            byId("photoImage").src = previewUrl;
            byId("photoInfo").textContent = photo.name + " (" + fileSize(photo.size) + ")";
            byId("photoEmpty").hidden = true;
            byId("photoPreview").hidden = false;
            byId("photoButton").textContent = "Ganti Foto";
        }, function (error) {
            if (turn !== reading || sending) return;
            showError(error.message + (photo ? " Foto sebelumnya tetap dipakai." : ""));
        });
    }

    function setSending(state) {
        sending = state;
        byId("sendButton").disabled = byId("photoButton").disabled = state;
        byId("sendButton").textContent = state ? "Mengirim..." : "Kirim Bukti";
    }

    function sendPhoto() {
        if (sending || !requireLogin()) return;
        if (!photo) {
            showError("Pilih foto bukti penerimaan terlebih dahulu.");
            byId("photoButton").focus();
            return;
        }
        if (!Store.checkReceipt(myOrder(), Customer.currentEmail()).ok) { renderConfirm(); return; }

        setSending(true);
        showError("");

        global.SweetiisReceipts.save(photo).then(function (key) {
            var result = Store.addReceipt(orderId, Customer.currentEmail(), {
                key: key, name: photo.name, type: photo.type, size: photo.size
            });
            if (result.ok) return result;
            // Data bukti gagal dicatat: jangan tinggalkan foto tanpa pesanan
            return global.SweetiisReceipts.remove(key).then(null, function () { /* abaikan */ })
                .then(function () { return result; });
        }, function () {
            return { ok: false, error: "Foto gagal disimpan di browser ini. Periksa ruang penyimpanan, lalu coba lagi." };
        }).then(function (result) {
            if (result.ok) {
                location.replace(url("receipt-sent.html", orderId));
                return;
            }
            setSending(false);
            showError(result.error);
        });
    }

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

    function bindConfirm() {
        var input = byId("photoInput"), drop = byId("photoDrop");

        byId("photoButton").addEventListener("click", function () { input.click(); });
        input.addEventListener("change", function () {
            choosePhoto(input.files[0]);
            input.value = ""; // foto yang sama dapat dipilih lagi
        });

        ["dragenter", "dragover"].forEach(function (type) {
            drop.addEventListener(type, function (e) { e.preventDefault(); drop.classList.add("is-over"); });
        });
        drop.addEventListener("dragleave", function (e) {
            if (!drop.contains(e.relatedTarget)) drop.classList.remove("is-over");
        });
        drop.addEventListener("drop", function (e) {
            e.preventDefault();
            drop.classList.remove("is-over");
            choosePhoto(e.dataTransfer.files[0]);
        });

        byId("confirmForm").addEventListener("submit", function (e) {
            e.preventDefault();
            sendPhoto();
        });
    }

    /* ---------------- Mulai ---------------- */

    var render = { status: renderStatus, confirm: renderConfirm, sent: renderSent }[page];

    function refresh() {
        if (requireLogin()) render();
    }

    if (page === "confirm") bindConfirm();
    refresh();

    // Tautan #ringkasan: isinya baru ada setelah dirender
    if (location.hash === "#ringkasan" && byId("ringkasan")) byId("ringkasan").scrollIntoView();

    // Perubahan dari tab lain (verifikasi Admin, logout) langsung terlihat
    global.addEventListener("storage", refresh);

    // Dibuka lagi lewat tombol Back: sesuaikan dengan data terbaru
    global.addEventListener("pageshow", function (event) {
        if (event.persisted) refresh();
    });
})(window);
