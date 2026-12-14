/* =========================================================
   SWEETIIS ADMIN - DETAIL PESANAN
   order-detail.html?id=<ID pesanan>
   Verifikasi / tolak pembayaran, ubah status, riwayat status.
   Logika stok & status ada di sweetiis-store.js.
========================================================= */

(function () {
    "use strict";

    var Catalog = window.SweetiisCatalog;
    var Store = window.SweetiisStore;
    var A = window.SweetiisAdmin;
    var $ = function (id) { return document.getElementById(id); };
    var esc = A.escapeHtml;

    var orderId = new URLSearchParams(location.search).get("id") || "";
    var order = null;

    function card(title, body, extraHead) {
        return '<section class="ad-card"><div class="ad-card-head"><h2>' + title + "</h2>" + (extraHead || "") +
               '</div><div class="ad-card-body">' + body + "</div></section>";
    }

    function customerCard() {
        return card("Informasi Customer",
            '<dl class="ad-dl">' +
                "<dt>Nama</dt><dd>" + esc(order.customer.name || "-") + "</dd>" +
                "<dt>Telepon</dt><dd>" + esc(order.customer.phone || "-") + "</dd>" +
                "<dt>Alamat</dt><dd>" + esc(order.customer.address || "-") + "</dd>" +
                "<dt>Tanggal pesan</dt><dd>" + esc(A.formatDateTime(order.createdAt)) + "</dd>" +
            "</dl>");
    }

    function itemsCard() {
        var rows = order.items.map(function (i) {
            return "<tr><td class=\"ad-cell-main\">" + esc(i.name) + "</td>" +
                   '<td class="is-num">' + A.formatRupiah(i.price) + "</td>" +
                   '<td class="is-num">' + i.qty + "</td>" +
                   '<td class="is-num">' + A.formatRupiah(i.subtotal) + "</td></tr>";
        }).join("");
        return card("Produk Dipesan",
            '<div class="ad-table-wrap"><table class="ad-table" style="min-width:480px"><thead><tr>' +
                '<th>Produk</th><th class="is-num">Harga Satuan</th><th class="is-num">Jumlah</th><th class="is-num">Subtotal</th>' +
            "</tr></thead><tbody>" + rows + "</tbody></table></div>" +
            '<div class="ad-totals">' +
                "<div><span>Subtotal</span><span>" + A.formatRupiah(order.subtotal) + "</span></div>" +
                "<div><span>Ongkir</span><span>" + A.formatRupiah(order.shippingFee) + "</span></div>" +
                '<div class="is-grand"><span>Total</span><span>' + A.formatRupiah(order.total) + "</span></div>" +
            "</div>");
    }

    function historyCard() {
        var items = order.history.slice().reverse().map(function (h) {
            var label = h.from && h.from !== h.to
                ? (Store.ORDER_STATUS[h.from] || h.from) + " → " + (Store.ORDER_STATUS[h.to] || h.to)
                : (Store.ORDER_STATUS[h.to] || h.to);
            return "<li><span class=\"ad-timeline-time\">" + esc(A.formatDateTime(h.at)) + " · " + esc(h.by || "-") + "</span>" +
                   "<strong>" + esc(label) + "</strong>" +
                   (h.note ? '<span class="ad-timeline-note">' + esc(h.note) + "</span>" : "") + "</li>";
        }).join("");
        return card("Riwayat Status", '<ul class="ad-timeline">' + items + "</ul>");
    }

    function paymentCard() {
        var p = order.payment;
        var proof = p.proof
            ? '<img src="' + esc(p.proof) + '" class="ad-proof-thumb" id="proofThumb" alt="Bukti pembayaran" title="Klik untuk memperbesar">' +
              '<button type="button" class="pr-btn-outline ad-btn-sm ad-btn-block" id="viewProofBtn" style="margin-top:10px">Lihat Bukti</button>'
            : '<p class="ad-help">' + (p.proofName ? esc(p.proofName) : "Customer tidak mengunggah bukti pembayaran.") + "</p>";

        var info = "";
        if (p.status === "Verified") {
            info = '<p class="ad-help" style="margin-top:12px">Diverifikasi oleh ' + esc(p.verifiedBy) + " · " +
                   esc(A.formatDateTime(p.verifiedAt)) + "</p>";
        } else if (p.status === "Rejected") {
            info = '<div class="ad-note is-danger" style="margin:12px 0 0"><span><strong>Ditolak:</strong> ' + esc(p.rejectReason) +
                   "<br>" + esc(p.rejectedBy) + " · " + esc(A.formatDateTime(p.rejectedAt)) + "</span></div>";
        }

        var actions = "";
        if (p.status === "Pending" && order.status === "Waiting Payment") {
            var problems = Store.checkOrderStock(order);
            actions = (problems.length
                    ? '<div class="ad-note is-warn" style="margin:14px 0 0"><span><strong>Stok tidak mencukupi:</strong> ' +
                      esc(problems.join("; ")) + ". Tambah stok di Manage Inventory sebelum verifikasi.</span></div>"
                    : "") +
                '<div class="ad-actions" style="margin-top:14px">' +
                    '<button type="button" class="pr-btn-primary ad-btn-sm" id="verifyBtn"' + (problems.length ? " disabled" : "") +
                        ">Verifikasi Pembayaran</button>" +
                    '<button type="button" class="pr-btn-outline ad-btn-sm ad-btn-danger" id="rejectBtn">Tolak</button>' +
                "</div>";
        }

        return card("Pembayaran",
            '<dl class="ad-dl">' +
                "<dt>Metode</dt><dd>" + esc(p.method || "-") + "</dd>" +
                "<dt>Jumlah</dt><dd><strong>" + A.formatRupiah(p.amount) + "</strong></dd>" +
                "<dt>Status</dt><dd>" + A.paymentBadge(p.status, order.status) + "</dd>" +
                "<dt>Dikirim</dt><dd>" + esc(A.formatDateTime(p.submittedAt)) + "</dd>" +
            "</dl>" +
            '<p class="pr-label" style="margin:16px 0 8px">Bukti Pembayaran</p>' + proof + info + actions);
    }

    function shippingCard() {
        var s = order.shipping;
        return card("Pengiriman",
            '<dl class="ad-dl">' +
                "<dt>Alamat</dt><dd>" + esc(s.address || "-") + "</dd>" +
                "<dt>Status</dt><dd>" + A.badge(Store.SHIPPING_STATUS[s.status] || s.status,
                    s.status === "Delivered" ? "ok" : s.status === "Shipped" ? "maroon" : "muted") + "</dd>" +
                (s.shippedAt ? "<dt>Dikirim</dt><dd>" + esc(A.formatDateTime(s.shippedAt)) + "</dd>" : "") +
                (s.deliveredAt ? "<dt>Diterima</dt><dd>" + esc(A.formatDateTime(s.deliveredAt)) + "</dd>" : "") +
            "</dl>");
    }

    function statusCard() {
        var next = Store.NEXT_STATUS[order.status] || [];
        var body;
        if (!next.length) {
            body = '<p class="ad-help">' + (order.status === "Completed" ? "Pesanan sudah selesai." : "Pesanan sudah dibatalkan.") +
                   " Status tidak dapat diubah lagi.</p>";
        } else {
            var hint = order.status === "Waiting Payment"
                ? "Status Diproses dicapai melalui verifikasi pembayaran."
                : (order.stock.deducted && next.indexOf("Cancelled") > -1
                    ? "Membatalkan pesanan ini akan mengembalikan stok yang sudah dikurangi." : "");
            body = '<div class="pr-field"><label class="pr-label" for="nextStatus">Status baru</label>' +
                       '<select id="nextStatus">' + next.map(function (s) {
                           return '<option value="' + s + '">' + esc(Store.ORDER_STATUS[s]) + "</option>";
                       }).join("") + "</select></div>" +
                   '<div class="pr-field"><label class="pr-label" for="statusNote">Catatan (opsional)</label>' +
                       '<textarea id="statusNote" rows="2" maxlength="160" placeholder="Contoh: Dikirim via kurir toko"></textarea></div>' +
                   (hint ? '<p class="ad-help" style="margin-bottom:12px">' + esc(hint) + "</p>" : "") +
                   '<button type="button" class="pr-btn-primary ad-btn-block" id="saveStatusBtn">Simpan Status</button>';
        }
        return card("Ubah Status Pesanan", body);
    }

    function render() {
        order = orderId ? Store.getOrder(orderId) : null;
        if (!order) {
            $("orderHeading").textContent = orderId ? "Pesanan " + orderId + " tidak ditemukan." : "Tidak ada pesanan yang dipilih.";
            $("orderDetail").innerHTML = '<section class="ad-card"><div class="ad-empty"><strong>Pesanan tidak ditemukan</strong>' +
                'Kembali ke <a class="ad-link" href="orders.html">daftar pesanan</a>.</div></section>';
            return;
        }
        document.title = "Pesanan " + order.id + " - Sweetiis Admin";
        $("orderHeading").innerHTML = "<strong>" + esc(order.id) + "</strong> &nbsp;" + A.orderBadge(order.status) + " " +
                                      A.paymentBadge(order.payment.status, order.status);
        $("orderDetail").innerHTML =
            '<div class="ad-grid">' +
                '<div class="ad-col">' + customerCard() + itemsCard() + historyCard() + "</div>" +
                '<div class="ad-col">' + paymentCard() + shippingCard() + statusCard() + "</div>" +
            "</div>";
        bindActions();
    }

    /* ---------------- Aksi ---------------- */

    var verifyModal = $("verifyModal"), rejectModal = $("rejectModal"), proofModal = $("proofModal");
    [verifyModal, rejectModal, proofModal].forEach(A.bindModal);

    function after(result, title, message) {
        if (!result.ok) { A.toast("Gagal", result.error, "error"); return false; }
        render();
        A.refreshSidebar();
        A.toast(title, message);
        return true;
    }

    function openVerify() {
        var products = Catalog.load();
        var map = {};
        order.items.forEach(function (i) {
            var key = i.productId || i.name;
            if (!map[key]) map[key] = { name: i.name, qty: 0, id: i.productId };
            map[key].qty += i.qty;
        });
        $("verifyStockBody").innerHTML = Object.keys(map).map(function (k) {
            var row = map[k];
            var p = products.filter(function (x) { return x.id === row.id; })[0];
            var stock = p ? Store.stockOf(p) : 0;
            var left = stock - row.qty;
            return "<tr><td>" + esc(row.name) + '</td><td class="is-num">' + row.qty + '</td><td class="is-num">' +
                   (p ? stock : "-") + '</td><td class="is-num ' + (left < 0 || !p ? "ad-qty-out" : "") + '">' +
                   (p ? left : "tidak ada") + "</td></tr>";
        }).join("");
        $("verifyError").textContent = "";
        A.openModal(verifyModal, $("confirmVerifyBtn"));
    }

    $("confirmVerifyBtn").addEventListener("click", function () {
        var result = Store.verifyPayment(order.id);
        if (!result.ok) { $("verifyError").textContent = result.error; return; }
        A.closeModal(verifyModal);
        after(result, "Pembayaran terverifikasi", "Stok dikurangi dan pesanan diproses.");
    });

    $("confirmRejectBtn").addEventListener("click", function () {
        var reason = $("rejectReason").value.trim();
        if (!reason) { $("rejectError").textContent = "Alasan penolakan wajib diisi."; $("rejectReason").focus(); return; }
        var result = Store.rejectPayment(order.id, reason);
        if (!result.ok) { $("rejectError").textContent = result.error; return; }
        A.closeModal(rejectModal);
        after(result, "Pembayaran ditolak", "Stok tidak berubah.");
    });

    function openProof() {
        $("proofFull").src = order.payment.proof;
        $("proofCaption").textContent = (order.payment.proofName || "") + " · " + order.payment.method + " · " +
                                        A.formatRupiah(order.payment.amount);
        A.openModal(proofModal);
    }

    function bindActions() {
        var v = $("verifyBtn"), r = $("rejectBtn"), s = $("saveStatusBtn");
        if (v) v.addEventListener("click", openVerify);
        if (r) r.addEventListener("click", function () {
            $("rejectReason").value = ""; $("rejectError").textContent = "";
            A.openModal(rejectModal, $("rejectReason"));
        });
        if ($("viewProofBtn")) $("viewProofBtn").addEventListener("click", openProof);
        if ($("proofThumb")) $("proofThumb").addEventListener("click", openProof);
        if (s) s.addEventListener("click", function () {
            var next = $("nextStatus").value;
            if (next === "Cancelled" && !confirm("Batalkan pesanan " + order.id + "?" +
                (order.stock.deducted ? " Stok akan dikembalikan." : ""))) return;
            var result = Store.updateStatus(order.id, next, null, $("statusNote").value);
            after(result, "Status diperbarui", order.id + ": " + Store.ORDER_STATUS[next]);
        });
    }

    window.addEventListener("storage", function (e) {
        if (e.key === Store.ORDERS_KEY || e.key === Catalog.STORAGE_KEY) render();
    });

    render();
})();
