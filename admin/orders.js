/* =========================================================
   SWEETIIS ADMIN - ORDERS & PAYMENTS
   Menampilkan pesanan yang benar-benar dibuat lewat checkout
   Customer (sweetiis-store.js). Tidak ada data contoh.
========================================================= */

(function () {
    "use strict";

    var Store = window.SweetiisStore;
    var A = window.SweetiisAdmin;
    var $ = function (id) { return document.getElementById(id); };

    var PAGE_STEP = 15;
    var state = { search: "", status: "all", payment: "all", receipt: "all", from: "", to: "", limit: PAGE_STEP };

    function renderStats(orders) {
        var s = Store.summarize(orders);
        var cards = [
            ["Total Pesanan", s.totalOrders, "Semua pesanan tersimpan", ""],
            ["Menunggu Verifikasi", s.pendingVerification, "Pembayaran belum terverifikasi", "is-warn"],
            ["Menunggu Pembayaran", s.waitingPayment, "Pembayaran ditolak / belum ada", "is-danger"],
            ["Diproses", s.processing, "Pembayaran terverifikasi", "is-maroon"],
            ["Dikirim", s.shipped, s.pendingReceipts ? s.pendingReceipts + " bukti penerimaan perlu dicek" : "Dalam pengiriman", ""],
            ["Selesai", s.completed, "Pesanan diterima", "is-ok"]
        ];
        $("orderStats").innerHTML = cards.map(function (c) {
            return '<article class="ad-stat ' + c[3] + '"><p class="ad-stat-label">' + c[0] + '</p>' +
                   '<p class="ad-stat-value">' + A.formatNumber(c[1]) + '</p><p class="ad-stat-hint">' + c[2] + "</p></article>";
        }).join("");
    }

    function filtered(orders) {
        var q = state.search.toLowerCase();
        return orders.filter(function (o) {
            if (q) {
                var hay = [o.id, o.customer.name, o.customer.phone].join(" ").toLowerCase();
                if (hay.indexOf(q) === -1) return false;
            }
            if (state.status !== "all" && o.status !== state.status) return false;
            if (state.payment !== "all" && o.payment.status !== state.payment) return false;
            var receipt = Store.latestReceipt(o);
            if (state.receipt !== "all" && (!receipt || receipt.status !== state.receipt)) return false;
            var day = A.dateKey(o.createdAt);
            if (state.from && day < state.from) return false;
            if (state.to && day > state.to) return false;
            return true;
        });
    }

    function render() {
        var orders = Store.listOrders();
        renderStats(orders);
        var list = filtered(orders);

        if (!list.length) {
            $("orderTableBody").innerHTML = '<tr><td colspan="7" class="ad-empty"><strong>' +
                (orders.length ? "Tidak ada pesanan yang cocok dengan filter" : "Belum ada pesanan") + "</strong>" +
                (orders.length ? "Ubah kata kunci atau filter." :
                    "Pesanan akan muncul setelah Customer menyelesaikan checkout dan mengirim bukti pembayaran.") +
                "</td></tr>";
            $("orderShowing").textContent = "";
            $("orderMore").hidden = true;
            return;
        }

        var shown = list.slice(0, state.limit);
        $("orderTableBody").innerHTML = shown.map(function (o) {
            var items = o.items.reduce(function (n, i) { return n + i.qty; }, 0);
            var receipt = Store.latestReceipt(o);
            var url = "order-detail.html?id=" + encodeURIComponent(o.id);
            return "<tr>" +
                '<td class="is-nowrap"><a class="ad-link" href="' + url + '">' + A.escapeHtml(o.id) + "</a>" +
                    '<span class="ad-cell-sub">' + items + " item</span></td>" +
                '<td><span class="ad-cell-main">' + A.escapeHtml(o.customer.name || "-") + "</span>" +
                    '<span class="ad-cell-sub">' + A.escapeHtml(o.customer.phone || "-") + "</span></td>" +
                '<td class="is-nowrap">' + A.escapeHtml(A.formatDateTime(o.createdAt)) + "</td>" +
                '<td class="is-num ad-cell-main">' + A.formatRupiah(o.total) + "</td>" +
                '<td class="is-nowrap">' + A.paymentBadge(o.payment.status, o.status) +
                    '<span class="ad-cell-sub">' + A.escapeHtml(o.payment.method || "-") +
                    (Store.paymentsOf(o).length ? " · " + Store.paymentsOf(o).length + " bukti" : o.payment.proof ? " · ada bukti" : "") +
                    "</span></td>" +
                "<td>" + A.orderBadge(o.status) +
                    (receipt ? '<span class="ad-cell-sub">Bukti: ' + A.escapeHtml(Store.RECEIPT_STATUS[receipt.status]) + "</span>" : "") + "</td>" +
                '<td><a class="pr-btn-primary ad-btn-sm" href="' + url + '">Detail</a></td>' +
            "</tr>";
        }).join("");
        $("orderShowing").textContent = "Menampilkan " + shown.length + " dari " + list.length + " pesanan";
        $("orderMore").hidden = shown.length >= list.length;
    }

    $("orderSearch").addEventListener("input", function () { state.search = this.value.trim(); state.limit = PAGE_STEP; render(); });
    [["orderStatus", "status"], ["paymentStatus", "payment"], ["receiptStatus", "receipt"], ["orderFrom", "from"], ["orderTo", "to"]].forEach(function (pair) {
        $(pair[0]).addEventListener("change", function () { state[pair[1]] = this.value; state.limit = PAGE_STEP; render(); });
    });
    $("orderMore").addEventListener("click", function () { state.limit += PAGE_STEP; render(); });

    // orders.html?payment=Pending: langsung tampilkan pembayaran yang menunggu verifikasi
    var presetPayment = new URLSearchParams(location.search).get("payment");
    if (presetPayment && $("paymentStatus").querySelector('option[value="' + presetPayment + '"]')) {
        $("paymentStatus").value = state.payment = presetPayment;
    }

    // Pesanan baru dari tab Customer langsung terlihat
    window.addEventListener("storage", function (e) {
        if (e.key === Store.ORDERS_KEY) { render(); A.refreshSidebar(); }
    });

    render();
})();
