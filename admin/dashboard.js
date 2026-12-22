/* =========================================================
   SWEETIIS ADMIN - DASHBOARD (TAHAP 6: DATA BACKEND)

   Sumber data: GET /api/admin/dashboard?periode=7|30|12m
   (backend/routes/admin_laporan.py). Tidak ada angka contoh dan
   tidak ada data localStorage.

   Pendapatan = total pesanan berstatus Selesai (Completed), yaitu
   setelah Admin menyetujui bukti penerimaan. Pesanan Menunggu
   Pembayaran / bukti Pending / Dibatalkan tidak dihitung; pesanan
   Diproses & Dikirim ditampilkan terpisah sebagai "dalam proses".
========================================================= */

(function () {
    "use strict";

    var Api = window.SweetiisApi;
    var A = window.SweetiisAdmin;
    var el = A.el;
    var $ = function (id) { return document.getElementById(id); };
    var requestNo = 0;

    function stat(label, value, hint, variant, link) {
        return el("article", { className: "ad-stat " + (variant || "") }, [
            el("p", { className: "ad-stat-label", text: label }),
            el("p", { className: "ad-stat-value", text: value }),
            el("p", { className: "ad-stat-hint" }, [
                hint,
                link ? " · " : null,
                link ? el("a", { className: "ad-link", href: link.href, text: link.text }) : null
            ])
        ]);
    }

    function renderStats(d) {
        var s = d.pesanan.per_status;
        var p = d.pendapatan;
        var box = A.clear($("dashStats"));
        [
            stat("Total Pendapatan", A.formatRupiah(p.total),
                 A.formatNumber(p.jumlah_pesanan) + " pesanan selesai · bulan ini " + A.formatRupiah(p.bulan_ini.total), "is-maroon"),
            stat("Total Pesanan", A.formatNumber(d.pesanan.total), "Semua status", ""),
            stat("Menunggu Pembayaran", A.formatNumber(s["Waiting Payment"]), "Belum dibayar atau bukti sedang dicek", "is-danger"),
            stat("Menunggu Verifikasi", A.formatNumber(d.pembayaran_menunggu_verifikasi), "Bukti pembayaran perlu dicek", "is-warn",
                 d.pembayaran_menunggu_verifikasi ? { href: "orders.html?payment=Pending", text: "Periksa" } : null),
            stat("Sedang Diproses", A.formatNumber(s.Processing), A.formatNumber(d.siap_dikirim) + " siap dikirim", "",
                 d.siap_dikirim ? { href: "shipping.html?siap=1", text: "Kirim" } : null),
            stat("Sedang Dikirim", A.formatNumber(s.Shipped),
                 A.formatNumber(d.bukti_penerimaan_menunggu) + " bukti penerimaan perlu dicek", "",
                 d.bukti_penerimaan_menunggu ? { href: "orders.html?receipt=Pending", text: "Periksa" } : null),
            stat("Selesai", A.formatNumber(s.Completed), "Bukti penerimaan disetujui", "is-ok"),
            stat("Dibatalkan", A.formatNumber(s.Cancelled), "Tidak dihitung pendapatan", ""),
            stat("Customer", A.formatNumber(d.customer.total), "Akun Customer terdaftar", ""),
            stat("Produk", A.formatNumber(d.produk.total),
                 A.formatNumber(d.produk.aktif) + " aktif · " + A.formatNumber(d.produk.draft) + " draft", "")
        ].forEach(function (card) { box.appendChild(card); });

        $("revenueNote").textContent = d.dalam_proses.jumlah_pesanan
            ? "Belum termasuk " + A.formatRupiah(d.dalam_proses.total) + " dari " + A.formatNumber(d.dalam_proses.jumlah_pesanan) +
              " pesanan yang sudah dibayar tetapi masih Diproses/Dikirim."
            : "";
    }

    function renderChart(g) {
        var points = g.items.map(function (i) { return { label: i.label, value: i.pendapatan, orders: i.pesanan }; });
        var total = points.reduce(function (s, p) { return s + p.value; }, 0);
        var count = points.reduce(function (s, p) { return s + p.orders; }, 0);
        $("salesSummary").textContent = count
            ? "Pendapatan periode ini: " + A.formatRupiah(total) + " dari " + A.formatNumber(count) + " pesanan selesai."
            : "Belum ada pesanan selesai pada periode ini.";
        A.renderBarChart($("salesChart"), points);
    }

    function renderRecent(list) {
        var body = $("recentOrders");
        if (!list.length) {
            A.tableMessage(body, 5, "Belum ada pesanan", "Pesanan muncul setelah Customer menyelesaikan checkout.");
            return;
        }
        A.clear(body);
        list.forEach(function (o) {
            body.appendChild(el("tr", null, [
                el("td", { className: "is-nowrap" }, [
                    el("a", { className: "ad-link", href: "order-detail.html?id=" + encodeURIComponent(o.pesanan_id),
                              text: A.orderNo(o.pesanan_id) }),
                    el("span", { className: "ad-cell-sub", text: A.formatDateTime(o.tanggal_pesanan) })
                ]),
                el("td", { text: (o.customer && o.customer.nama) || "-" }),
                el("td", { className: "is-num", text: A.formatRupiah(o.total_harga) }),
                el("td", null, A.paymentBadge(o.status_pembayaran, o.status_pesanan)),
                el("td", null, A.orderBadge(o.status_pesanan))
            ]));
        });
    }

    function renderStockAlerts(produk) {
        var box = A.clear($("stockAlerts"));
        box.appendChild(el("p", { className: "ad-help", style: "margin-bottom:10px",
            text: A.formatNumber(produk.stok_menipis) + " stok menipis (≤ " + produk.batas_menipis + " unit) · " +
                  A.formatNumber(produk.habis) + " habis" }));
        if (!produk.perlu_restock.length) {
            box.appendChild(el("p", { className: "ad-help",
                text: "Semua produk memiliki stok di atas " + produk.batas_menipis + " unit." }));
            return;
        }
        var list = el("ul", { className: "ad-list" });
        produk.perlu_restock.forEach(function (p) {
            list.appendChild(el("li", null, [
                el("span", null, [
                    p.nama_produk,
                    el("span", { className: "ad-cell-sub",
                        text: "Stok " + A.formatNumber(p.stok) + " unit" +
                              (p.stok_direservasi ? " · " + A.formatNumber(p.stok_direservasi) + " direservasi" : "") +
                              (p.status_produk === "Draft" ? " · Draft" : "") })
                ]),
                A.stockBadge(p.stok)
            ]));
        });
        box.appendChild(list);
    }

    function showError(res) {
        var msg = A.errorText(res);
        A.clear($("dashStats"));
        $("revenueNote").textContent = "";
        A.blockMessage($("salesChart"), "Data dashboard gagal dimuat", msg, load);
        $("salesSummary").textContent = "";
        A.tableMessage($("recentOrders"), 5, "Data gagal dimuat", msg, load);
        A.blockMessage($("stockAlerts"), "", msg);
    }

    function load() {
        var no = ++requestNo;
        $("salesSummary").textContent = "Memuat data...";
        A.loadingRow($("recentOrders"), 5);
        Api.get("/api/admin/dashboard?periode=" + encodeURIComponent($("salesPeriod").value)).then(function (res) {
            if (no !== requestNo) return; // hasil permintaan lama
            if (!res.ok) { if (res.status !== 401) showError(res); return; }
            renderStats(res.data);
            renderChart(res.data.grafik);
            renderRecent(res.data.pesanan_terbaru);
            renderStockAlerts(res.data.produk);
        });
    }

    $("salesPeriod").addEventListener("change", load);
    load();
})();
