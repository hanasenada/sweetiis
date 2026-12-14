/* =========================================================
   SWEETIIS ADMIN - REPORTS
   Laporan dari data yang tersimpan (sweetiisOrders,
   sweetiisStockMutations, katalog produk). Tanpa data contoh.
========================================================= */

(function () {
    "use strict";

    var Catalog = window.SweetiisCatalog;
    var Store = window.SweetiisStore;
    var A = window.SweetiisAdmin;
    var $ = function (id) { return document.getElementById(id); };
    var esc = A.escapeHtml;

    var current = null; // data laporan terakhir (untuk ekspor CSV)

    /* ---------------- Periode ---------------- */

    function startOfDay(d) { return new Date(d.getFullYear(), d.getMonth(), d.getDate()); }

    function parseDate(value) {
        var p = String(value || "").split("-");
        return p.length === 3 ? new Date(Number(p[0]), Number(p[1]) - 1, Number(p[2])) : null;
    }

    function getRange(orders, mutations) {
        var period = $("reportPeriod").value;
        var today = startOfDay(new Date());
        var from = today, to = today;
        if (period === "7") from = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 6);
        if (period === "30") from = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 29);
        if (period === "month") from = new Date(today.getFullYear(), today.getMonth(), 1);
        if (period === "all") {
            var dates = orders.map(function (o) { return new Date(o.createdAt); })
                .concat(mutations.map(function (m) { return new Date(m.createdAt); }))
                .filter(function (d) { return !isNaN(d); });
            from = dates.length ? startOfDay(new Date(Math.min.apply(null, dates))) : today;
        }
        if (period === "custom") {
            from = parseDate($("reportFrom").value) || today;
            to = parseDate($("reportTo").value) || today;
            if (from > to) { var t = from; from = to; to = t; }
        }
        return { from: from, to: to, fromKey: A.dateKey(from.toISOString()), toKey: A.dateKey(to.toISOString()) };
    }

    function inRange(iso, range) {
        var key = A.dateKey(iso);
        return key >= range.fromKey && key <= range.toKey;
    }

    /* ---------------- Render ---------------- */

    function emptyRow(cols, text) {
        return '<tr><td colspan="' + cols + '" class="ad-empty">' + text + "</td></tr>";
    }

    function render() {
        var allOrders = Store.listOrders();
        var allMutations = Store.listMutations();
        var range = getRange(allOrders, allMutations);
        var orders = allOrders.filter(function (o) { return inRange(o.createdAt, range); });
        var mutations = allMutations.filter(function (m) { return inRange(m.createdAt, range); }).reverse();
        var revenueOrders = orders.filter(Store.isRevenue);
        var s = Store.summarize(orders);

        $("periodLabel").textContent = A.formatDate(range.from.toISOString()) + " – " + A.formatDate(range.to.toISOString());

        var note = $("noDataNote");
        note.hidden = allOrders.length > 0;
        note.innerHTML = "<span><strong>Belum tersedia transaksi.</strong> Laporan penjualan dan pesanan akan terisi setelah " +
                         "Customer menyelesaikan checkout dan Admin memverifikasi pembayaran. Laporan stok sudah dapat digunakan.</span>";

        // 1. Ringkasan pendapatan
        var avg = s.verifiedOrders ? Math.round(s.revenue / s.verifiedOrders) : 0;
        var cards = [
            ["Pendapatan", A.formatRupiah(s.revenue), "Pembayaran terverifikasi", "is-maroon"],
            ["Jumlah Pesanan", A.formatNumber(s.totalOrders), "Semua status", ""],
            ["Pesanan Terverifikasi", A.formatNumber(s.verifiedOrders), "Dihitung sebagai penjualan", "is-ok"],
            ["Rata-rata Pesanan", A.formatRupiah(avg), "Per pesanan terverifikasi", ""],
            ["Item Terjual", A.formatNumber(s.itemsSold), "Dari pesanan terverifikasi", ""],
            ["Dibatalkan", A.formatNumber(s.cancelled), "Tidak dihitung pendapatan", "is-danger"]
        ];
        $("reportStats").innerHTML = cards.map(function (c) {
            return '<article class="ad-stat ' + c[3] + '"><p class="ad-stat-label">' + c[0] + '</p>' +
                   '<p class="ad-stat-value">' + c[1] + '</p><p class="ad-stat-hint">' + c[2] + "</p></article>";
        }).join("");

        // 2. Penjualan (per hari; per bulan jika rentang > 62 hari)
        var days = Math.round((range.to - range.from) / 86400000) + 1;
        var mode = days > 62 ? "month" : "day";
        var points = A.salesSeries(orders, mode, range.from, range.to);
        A.renderBarChart($("salesChart"), points);
        var salesRows = points.filter(function (p) { return p.orders > 0; });
        $("salesTable").innerHTML = salesRows.length ? salesRows.map(function (p) {
            return "<tr><td>" + esc(p.label) + '</td><td class="is-num">' + p.orders + '</td><td class="is-num ad-cell-main">' +
                   A.formatRupiah(p.value) + "</td></tr>";
        }).join("") + '<tr><td class="ad-cell-main">Total</td><td class="is-num ad-cell-main">' + s.verifiedOrders +
            '</td><td class="is-num ad-cell-main">' + A.formatRupiah(s.revenue) + "</td></tr>"
            : emptyRow(3, "<strong>Belum ada penjualan terverifikasi</strong>pada periode ini.");

        // 3. Pesanan
        $("ordersTable").innerHTML = orders.length ? orders.map(function (o) {
            return '<tr><td class="is-nowrap"><a class="ad-link" href="order-detail.html?id=' + encodeURIComponent(o.id) + '">' + esc(o.id) + "</a></td>" +
                   '<td class="is-nowrap">' + esc(A.formatDateTime(o.createdAt)) + "</td>" +
                   "<td>" + esc(o.customer.name || "-") + "</td>" +
                   '<td class="is-num">' + o.items.reduce(function (n, i) { return n + i.qty; }, 0) + "</td>" +
                   '<td class="is-num">' + A.formatRupiah(o.total) + "</td>" +
                   "<td>" + A.paymentBadge(o.payment.status, o.status) + "</td><td>" + A.orderBadge(o.status) + "</td></tr>";
        }).join("") : emptyRow(7, "<strong>Belum ada pesanan</strong>pada periode ini.");

        // 4. Produk terlaris
        var best = {};
        revenueOrders.forEach(function (o) {
            o.items.forEach(function (i) {
                var key = i.productId || i.name;
                if (!best[key]) best[key] = { name: i.name, qty: 0, revenue: 0 };
                best[key].qty += i.qty;
                best[key].revenue += i.subtotal;
            });
        });
        var bestList = Object.keys(best).map(function (k) { return best[k]; })
            .sort(function (a, b) { return b.qty - a.qty || b.revenue - a.revenue; });
        $("bestTable").innerHTML = bestList.length ? bestList.slice(0, 10).map(function (b, i) {
            return "<tr><td>" + (i + 1) + '</td><td class="ad-cell-main">' + esc(b.name) + '</td><td class="is-num">' + b.qty +
                   '</td><td class="is-num">' + A.formatRupiah(b.revenue) + "</td></tr>";
        }).join("") : emptyRow(4, "<strong>Belum ada produk terjual</strong>pada periode ini.");

        // Status pesanan
        var statuses = [
            ["Menunggu Verifikasi", s.pendingVerification, "warn"],
            ["Menunggu Pembayaran", s.waitingPayment, "danger"],
            ["Diproses", s.processing, "info"],
            ["Dikirim", s.shipped, "maroon"],
            ["Selesai", s.completed, "ok"],
            ["Dibatalkan", s.cancelled, "muted"]
        ];
        $("statusSummary").innerHTML = '<ul class="ad-list">' + statuses.map(function (st) {
            return "<li>" + A.badge(st[0], st[2]) + '<strong>' + st[1] + "</strong></li>";
        }).join("") + "</ul>";

        // 5. Stok
        var products = Catalog.load();
        var flow = {};
        mutations.forEach(function (m) {
            var f = flow[m.productId] || (flow[m.productId] = { in: 0, out: 0 });
            if (m.type === "Masuk") f.in += m.qty; else f.out += m.qty;
        });
        $("stockTable").innerHTML = products.length ? products.map(function (p) {
            var f = flow[p.id] || { in: 0, out: 0 };
            return '<tr><td class="ad-cell-main">' + esc(p.name) + "</td><td>" + esc(p.category) + "</td>" +
                   '<td class="is-num ad-qty-in">' + (f.in ? "+" + f.in : "0") + '</td><td class="is-num ad-qty-out">' +
                   (f.out ? "&minus;" + f.out : "0") + '</td><td class="is-num ad-cell-main">' + Store.stockOf(p) + "</td><td>" +
                   A.stockBadge(Store.stockOf(p)) + "</td></tr>";
        }).join("") : emptyRow(6, "Belum ada produk.");

        // 6. Mutasi
        $("mutationsTable").innerHTML = mutations.length ? mutations.map(function (m) {
            var isIn = m.type === "Masuk";
            return '<tr><td class="is-nowrap">' + esc(A.formatDateTime(m.createdAt)) + '</td><td class="ad-cell-main">' + esc(m.productName) +
                   "</td><td>" + A.badge(m.type, isIn ? "ok" : "danger") + '</td><td class="is-num ' + (isIn ? "ad-qty-in" : "ad-qty-out") + '">' +
                   (isIn ? "+" : "&minus;") + m.qty + '</td><td class="is-num is-nowrap">' + m.stockBefore + " &rarr; " + m.stockAfter +
                   "</td><td>" + esc(m.note || "-") + "</td><td>" + esc(m.admin || "-") + "</td></tr>";
        }).join("") : emptyRow(7, "<strong>Belum ada mutasi stok</strong>pada periode ini.");

        current = { range: range, orders: orders, salesRows: salesRows, bestList: bestList, products: products, flow: flow, mutations: mutations, s: s };
    }

    /* ---------------- Ekspor CSV ---------------- */

    function exportCsv(type) {
        if (!current) return;
        var c = current, rows, name;
        var suffix = c.range.fromKey + "_" + c.range.toKey;
        if (type === "sales") {
            rows = [["Periode", "Pesanan Terverifikasi", "Pendapatan (Rp)"]].concat(c.salesRows.map(function (p) {
                return [p.label, p.orders, p.value];
            }));
            rows.push(["Total", c.s.verifiedOrders, c.s.revenue]);
            name = "laporan-penjualan";
        } else if (type === "orders") {
            rows = [["ID Pesanan", "Tanggal", "Customer", "Telepon", "Alamat", "Produk", "Total (Rp)", "Metode", "Status Pembayaran", "Status Pesanan"]]
                .concat(c.orders.map(function (o) {
                    return [o.id, A.formatDateTime(o.createdAt), o.customer.name, o.customer.phone, o.customer.address,
                            o.items.map(function (i) { return i.name + " x" + i.qty; }).join("; "), o.total, o.payment.method,
                            Store.PAYMENT_STATUS[o.payment.status], Store.ORDER_STATUS[o.status]];
                }));
            name = "laporan-pesanan";
        } else if (type === "best") {
            rows = [["Peringkat", "Produk", "Terjual", "Pendapatan (Rp)"]].concat(c.bestList.map(function (b, i) {
                return [i + 1, b.name, b.qty, b.revenue];
            }));
            name = "produk-terlaris";
        } else if (type === "stock") {
            rows = [["ID Produk", "Produk", "Kategori", "Masuk", "Keluar", "Stok Saat Ini", "Status"]].concat(c.products.map(function (p) {
                var f = c.flow[p.id] || { in: 0, out: 0 };
                return [p.id, p.name, p.category, f.in, f.out, Store.stockOf(p), Store.stockStatus(Store.stockOf(p)).label];
            }));
            name = "laporan-stok";
        } else {
            rows = [["Tanggal", "Produk", "Jenis", "Jumlah", "Stok Sebelum", "Stok Sesudah", "Keterangan", "Admin", "ID Pesanan"]]
                .concat(c.mutations.map(function (m) {
                    return [A.formatDateTime(m.createdAt), m.productName, m.type, m.qty, m.stockBefore, m.stockAfter, m.note, m.admin, m.orderId || ""];
                }));
            name = "laporan-mutasi-stok";
        }
        A.downloadCsv("sweetiis-" + name + "_" + suffix + ".csv", rows);
        A.toast("CSV diunduh", (rows.length - 1) + " baris data.");
    }

    /* ---------------- Event ---------------- */

    $("reportPeriod").addEventListener("change", function () {
        var custom = this.value === "custom";
        $("customRange").hidden = !custom;
        if (custom && !$("reportFrom").value) {
            var t = A.dateKey(new Date().toISOString());
            $("reportFrom").value = t;
            $("reportTo").value = t;
        }
        render();
    });
    ["reportFrom", "reportTo"].forEach(function (id) { $(id).addEventListener("change", render); });
    document.addEventListener("click", function (e) {
        var btn = e.target.closest("[data-export]");
        if (btn) exportCsv(btn.getAttribute("data-export"));
    });
    window.addEventListener("storage", function (e) {
        if (e.key === Store.ORDERS_KEY || e.key === Store.MUTATIONS_KEY || e.key === Catalog.STORAGE_KEY) render();
    });

    render();
})();
