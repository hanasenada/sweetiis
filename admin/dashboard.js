/* =========================================================
   SWEETIIS ADMIN - DASHBOARD
   Semua angka dihitung dari sweetiisOrders & katalog produk.
   Belum ada transaksi -> nilai 0 (tanpa angka contoh).
   Pendapatan = pesanan dengan pembayaran Verified dan tidak
   dibatalkan.
========================================================= */

(function () {
    "use strict";

    var Catalog = window.SweetiisCatalog;
    var Store = window.SweetiisStore;
    var A = window.SweetiisAdmin;
    var $ = function (id) { return document.getElementById(id); };

    function renderStats(orders) {
        var s = Store.summarize(orders);
        var cards = [
            ["Total Pendapatan", A.formatRupiah(s.revenue), s.verifiedOrders + " pesanan terverifikasi", "is-maroon"],
            ["Total Pesanan", A.formatNumber(s.totalOrders), "Semua pesanan tersimpan", ""],
            ["Menunggu Pembayaran", A.formatNumber(s.waitingPayment), "Pembayaran ditolak / belum ada", "is-danger"],
            ["Menunggu Verifikasi", A.formatNumber(s.pendingVerification), "Bukti pembayaran perlu dicek", "is-warn",
                s.pendingVerification ? "orders.html?payment=Pending" : ""],
            ["Sedang Diproses", A.formatNumber(s.processing + s.shipped), s.shipped + " di antaranya dikirim", ""],
            ["Selesai", A.formatNumber(s.completed), "Pesanan diterima", "is-ok"]
        ];
        $("dashStats").innerHTML = cards.map(function (c) {
            return '<article class="ad-stat ' + c[3] + '"><p class="ad-stat-label">' + c[0] + '</p>' +
                   '<p class="ad-stat-value">' + c[1] + '</p><p class="ad-stat-hint">' + A.escapeHtml(c[2]) +
                   (c[4] ? ' · <a class="ad-link" href="' + c[4] + '">Periksa</a>' : "") + "</p></article>";
        }).join("");
    }

    function renderChart(orders) {
        var period = $("salesPeriod").value;
        var to = new Date(), from, mode = "day";
        if (period === "12m") { mode = "month"; from = new Date(to.getFullYear(), to.getMonth() - 11, 1); }
        else from = new Date(to.getFullYear(), to.getMonth(), to.getDate() - (Number(period) - 1));
        var points = A.salesSeries(orders, mode, from, to);
        var total = points.reduce(function (s, p) { return s + p.value; }, 0);
        var count = points.reduce(function (s, p) { return s + p.orders; }, 0);
        $("salesSummary").textContent = count
            ? "Pendapatan periode ini: " + A.formatRupiah(total) + " dari " + count + " pesanan terverifikasi."
            : "Belum ada transaksi terverifikasi pada periode ini.";
        A.renderBarChart($("salesChart"), points);
    }

    function renderRecent(orders) {
        var recent = orders.slice(0, 5);
        if (!recent.length) {
            $("recentOrders").innerHTML = '<tr><td colspan="5" class="ad-empty"><strong>Belum ada pesanan</strong>' +
                "Pesanan muncul setelah Customer menyelesaikan checkout.</td></tr>";
            return;
        }
        $("recentOrders").innerHTML = recent.map(function (o) {
            return '<tr><td class="is-nowrap"><a class="ad-link" href="order-detail.html?id=' + encodeURIComponent(o.id) + '">' +
                       A.escapeHtml(o.id) + '</a><span class="ad-cell-sub">' + A.escapeHtml(A.formatDateTime(o.createdAt)) + "</span></td>" +
                   "<td>" + A.escapeHtml(o.customer.name || "-") + "</td>" +
                   '<td class="is-num">' + A.formatRupiah(o.total) + "</td>" +
                   "<td>" + A.paymentBadge(o.payment.status, o.status) + "</td>" +
                   "<td>" + A.orderBadge(o.status) + "</td></tr>";
        }).join("");
    }

    function renderStockAlerts() {
        var list = Catalog.load().filter(function (p) {
            return Store.stockStatus(Store.stockOf(p)).key !== "ok";
        }).sort(function (a, b) { return Store.stockOf(a) - Store.stockOf(b); });
        if (!list.length) {
            $("stockAlerts").innerHTML = '<p class="ad-help">Semua produk memiliki stok di atas ' + Store.LOW_STOCK_THRESHOLD + " unit.</p>";
            return;
        }
        $("stockAlerts").innerHTML = '<ul class="ad-list">' + list.map(function (p) {
            return "<li><span>" + A.escapeHtml(p.name) + '<span class="ad-cell-sub">Stok ' + Store.stockOf(p) + " unit</span></span>" +
                   A.stockBadge(Store.stockOf(p)) + "</li>";
        }).join("") + "</ul>";
    }

    function render() {
        var orders = Store.listOrders();
        renderStats(orders);
        renderChart(orders);
        renderRecent(orders);
        renderStockAlerts();
    }

    $("salesPeriod").addEventListener("change", function () { renderChart(Store.listOrders()); });
    window.addEventListener("storage", function (e) {
        if (e.key === Store.ORDERS_KEY || e.key === Catalog.STORAGE_KEY) { render(); A.refreshSidebar(); }
    });

    render();
})();
