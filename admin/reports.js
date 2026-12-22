/* =========================================================
   SWEETIIS ADMIN - REPORTS (TAHAP 6: DATA BACKEND)

   Endpoint:
     GET /api/admin/laporan?dari&sampai     ringkasan, penjualan, terlaris,
                                            status pesanan, arus stok
     GET /api/admin/pesanan?dari&sampai     daftar pesanan pada periode
     GET /api/admin/produk                  stok saat ini (SEMUA halaman, maks. 5.000 produk)
     GET /api/admin/mutasi-stok?dari&sampai mutasi pada periode
   Tanggal dibaca server dalam WIT. "Semua data" = tanpa dari/sampai.

   Pendapatan = pesanan Selesai (Completed) menurut tanggal selesai;
   lihat definisi di backend/routes/admin_laporan.py.

   Kelengkapan data
   - Tabel Pesanan & Mutasi di layar: 500 baris terbaru (ada keterangan).
   - Tabel & CSV Stok: semua produk (batas pengaman 50 halaman = 5.000).
   - CSV Pesanan & Mutasi: diambil ulang LENGKAP sesuai periode saat tombol
     ekspor diklik (bukan hanya 500 baris di layar).
   - Data yang tidak lengkap selalu ditandai (peringatan di layar, nama file
     CSV berakhiran "_TIDAK-LENGKAP", dan notifikasi). Tidak ada data parsial
     yang disajikan seolah-olah lengkap.
========================================================= */

(function () {
    "use strict";

    var Api = window.SweetiisApi;
    var A = window.SweetiisAdmin;
    var el = A.el;
    var $ = function (id) { return document.getElementById(id); };

    var MAX_ROWS_PAGES = 5;     // maks. 500 baris pesanan/mutasi per laporan di layar
    var STOCK_MAX_PAGES = 50;   // batas pengaman stok: 50 x 100 = 5.000 produk
    var EXPORT_MAX_PAGES = 200; // batas pengaman CSV pesanan/mutasi: 20.000 baris
    var current = null;     // data laporan terakhir (untuk ekspor CSV)
    var loadNo = 0;
    var me = null;

    /* ---------------- Periode ---------------- */

    function addDays(d, n) { return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n); }

    function getRange() {
        var period = $("reportPeriod").value;
        var today = new Date();
        if (period === "all") return { dari: "", sampai: "" };
        if (period === "custom") {
            var f = $("reportFrom").value, t = $("reportTo").value;
            if (f && t && f > t) { var x = f; f = t; t = x; }
            return { dari: f || A.dateKey(today), sampai: t || A.dateKey(today) };
        }
        var from = today;
        if (period === "7") from = addDays(today, -6);
        if (period === "30") from = addDays(today, -29);
        if (period === "month") from = new Date(today.getFullYear(), today.getMonth(), 1);
        return { dari: A.dateKey(from), sampai: A.dateKey(today) };
    }

    /* ---------------- Render ---------------- */

    function cells(tr, list) { list.forEach(function (c) { tr.appendChild(c); }); return tr; }

    function stat(label, value, hint, variant) {
        return el("article", { className: "ad-stat " + (variant || "") }, [
            el("p", { className: "ad-stat-label", text: label }),
            el("p", { className: "ad-stat-value", text: value }),
            el("p", { className: "ad-stat-hint", text: hint })
        ]);
    }

    function renderSummary(lap) {
        var p = lap.pendapatan, d = lap.pesanan_dibuat;
        var box = A.clear($("reportStats"));
        [
            stat("Pendapatan", A.formatRupiah(p.total), "Pesanan selesai · ongkir " + A.formatRupiah(p.ongkos_kirim), "is-maroon"),
            stat("Pesanan Dibuat", A.formatNumber(d.total), "Semua status pada periode", ""),
            stat("Pesanan Selesai", A.formatNumber(p.jumlah_pesanan), "Dihitung sebagai penjualan", "is-ok"),
            stat("Rata-rata Pesanan", A.formatRupiah(Math.round(p.rata_rata)), "Per pesanan selesai", ""),
            stat("Item Terjual", A.formatNumber(p.item_terjual), "Dari pesanan selesai", ""),
            stat("Dibatalkan", A.formatNumber(d.per_status.Cancelled), "Tidak dihitung pendapatan", "is-danger")
        ].forEach(function (c) { box.appendChild(c); });
    }

    function renderSales(lap) {
        var points = lap.penjualan.map(function (i) { return { label: i.label, value: i.pendapatan, orders: i.pesanan }; });
        A.renderBarChart($("salesChart"), points);
        var body = A.clear($("salesTable"));
        var rows = points.filter(function (pt) { return pt.orders > 0; });
        if (!rows.length) { A.tableMessage(body, 3, "Belum ada pesanan selesai", "pada periode ini."); return rows; }
        rows.forEach(function (pt) {
            body.appendChild(el("tr", null, [el("td", { text: pt.label }), el("td", { className: "is-num", text: pt.orders }),
                                             el("td", { className: "is-num ad-cell-main", text: A.formatRupiah(pt.value) })]));
        });
        body.appendChild(el("tr", null, [el("td", { className: "ad-cell-main", text: "Total" }),
            el("td", { className: "is-num ad-cell-main", text: lap.pendapatan.jumlah_pesanan }),
            el("td", { className: "is-num ad-cell-main", text: A.formatRupiah(lap.pendapatan.total) })]));
        return rows;
    }

    function renderBest(list) {
        var body = A.clear($("bestTable"));
        if (!list.length) { A.tableMessage(body, 4, "Belum ada produk terjual", "pada periode ini."); return; }
        list.forEach(function (b, i) {
            body.appendChild(el("tr", null, [el("td", { text: i + 1 }), el("td", { className: "ad-cell-main", text: b.nama_produk }),
                el("td", { className: "is-num", text: A.formatNumber(b.terjual) }),
                el("td", { className: "is-num", text: A.formatRupiah(b.pendapatan) })]));
        });
    }

    function renderStatus(d) {
        var s = d.per_status;
        var ul = el("ul", { className: "ad-list" });
        [
            ["Bukti Menunggu Verifikasi", d.pembayaran_menunggu_verifikasi, "warn"],
            ["Menunggu Pembayaran", s["Waiting Payment"], "danger"],
            ["Diproses", s.Processing, "info"],
            ["Dikirim", s.Shipped, "maroon"],
            ["Selesai", s.Completed, "ok"],
            ["Dibatalkan", s.Cancelled, "muted"]
        ].forEach(function (st) { ul.appendChild(el("li", null, [A.badge(st[0], st[2]), el("strong", { text: A.formatNumber(st[1]) })])); });
        var box = A.clear($("statusSummary"));
        box.appendChild(help("Pesanan yang dibuat pada periode ini, menurut status saat ini."));
        box.appendChild(ul);
    }

    function help(text) { return el("p", { className: "ad-help", style: "margin-bottom:10px", text: text }); }

    function renderOrders(res) {
        var body = $("ordersTable");
        if (!res.ok) { A.tableMessage(body, 7, "Daftar pesanan gagal dimuat", A.errorText(res)); return []; }
        var list = res.data.items;
        $("ordersCount").textContent = "(" + A.formatNumber(res.data.pagination.total || 0) + ")" +
                                       (res.data.truncated ? " · menampilkan " + list.length + " terbaru" : "");
        if (!list.length) { A.tableMessage(body, 7, "Belum ada pesanan", "pada periode ini."); return list; }
        A.clear(body);
        list.forEach(function (o) {
            body.appendChild(el("tr", null, [
                el("td", { className: "is-nowrap" }, el("a", { className: "ad-link", href: "order-detail.html?id=" + encodeURIComponent(o.pesanan_id),
                                                             text: A.orderNo(o.pesanan_id) })),
                el("td", { className: "is-nowrap", text: A.formatDateTime(o.tanggal_pesanan) }),
                el("td", { text: (o.customer && o.customer.nama) || "-" }),
                el("td", { className: "is-num", text: A.formatNumber(o.jumlah_item) }),
                el("td", { className: "is-num", text: A.formatRupiah(o.total_harga) }),
                el("td", null, A.paymentBadge(o.status_pembayaran, o.status_pesanan)),
                el("td", null, A.orderBadge(o.status_pesanan))
            ]));
        });
        return list;
    }

    // Hasil: null jika gagal dimuat; selain itu { items, total, lengkap }
    function renderStock(res, flow) {
        var body = $("stockTable");
        if (!res.ok) { A.tableMessage(body, 7, "Data stok gagal dimuat", A.errorText(res)); return null; }
        var products = res.data.items;
        var total = Number((res.data.pagination || {}).total) || 0;
        var lengkap = !res.data.truncated && products.length >= total;
        $("stockCount").textContent = "(" + A.formatNumber(products.length) +
                                      (lengkap ? "" : " dari " + A.formatNumber(total)) + " produk)";
        if (!lengkap) {
            var warn = $("stockWarning");
            A.clear(warn).appendChild(el("span", null, [
                el("strong", { text: "Data stok tidak lengkap. " }),
                "Hanya " + A.formatNumber(products.length) + " dari " + A.formatNumber(total) +
                " produk yang dimuat (batas pengaman " + A.formatNumber(STOCK_MAX_PAGES * 100) + " produk). " +
                "Tabel dan ekspor CSV stok tidak memuat seluruh produk."
            ]));
            warn.hidden = false;
        }
        var info = { items: products, total: total, lengkap: lengkap };
        if (!products.length) { A.tableMessage(body, 7, "", "Belum ada produk."); return info; }
        A.clear(body);
        products.forEach(function (p) {
            var f = flow[p.produk_id] || { masuk: 0, keluar: 0, penyesuaian: 0 };
            body.appendChild(el("tr", null, [
                el("td", { className: "ad-cell-main", text: p.nama_produk }),
                el("td", { text: p.nama_kategori || "-" }),
                el("td", { className: "is-num ad-qty-in", text: f.masuk ? "+" + f.masuk : "0" }),
                el("td", { className: "is-num ad-qty-out", text: f.keluar ? "\u2212" + f.keluar : "0" }),
                el("td", { className: "is-num", text: f.penyesuaian > 0 ? "+" + f.penyesuaian : f.penyesuaian < 0 ? "\u2212" + (-f.penyesuaian) : "0" }),
                el("td", { className: "is-num ad-cell-main", text: A.formatNumber(p.stok) }),
                el("td", null, A.stockBadge(p.stok))
            ]));
        });
        return info;
    }

    function adminLabel(m) {
        if (!m.admin_id) return "Sistem";
        return me && me.admin_id === m.admin_id && me.nama ? me.nama : "Admin #" + m.admin_id;
    }

    function renderMutations(res) {
        var body = $("mutationsTable");
        if (!res.ok) { A.tableMessage(body, 7, "Mutasi gagal dimuat", A.errorText(res)); return []; }
        var list = res.data.items;
        $("mutationsCount").textContent = "(" + A.formatNumber(res.data.pagination.total || 0) + ")" +
                                          (res.data.truncated ? " · menampilkan " + list.length + " terbaru" : "");
        if (!list.length) { A.tableMessage(body, 7, "Belum ada mutasi stok", "pada periode ini."); return list; }
        A.clear(body);
        list.forEach(function (m) {
            var naik = m.stok_sesudah >= m.stok_sebelum;
            body.appendChild(el("tr", null, [
                el("td", { className: "is-nowrap", text: A.formatDateTime(m.tanggal_mutasi) }),
                el("td", { className: "ad-cell-main", text: m.nama_produk || "-" }),
                el("td", null, A.mutationBadge(m.jenis_mutasi)),
                el("td", { className: "is-num " + (naik ? "ad-qty-in" : "ad-qty-out"), text: (naik ? "+" : "\u2212") + m.jumlah }),
                el("td", { className: "is-num is-nowrap", text: m.stok_sebelum + " \u2192 " + m.stok_sesudah }),
                el("td", { text: m.keterangan || "-" }),
                el("td", { text: adminLabel(m) })
            ]));
        });
        return list;
    }

    function setLoading() {
        $("reportStats").textContent = "";
        A.loadingRow($("salesTable"), 3);
        A.loadingRow($("bestTable"), 4);
        A.loadingRow($("ordersTable"), 7);
        A.loadingRow($("stockTable"), 7);
        A.loadingRow($("mutationsTable"), 7);
        $("ordersCount").textContent = "";
        $("mutationsCount").textContent = "";
        $("stockCount").textContent = "";
        $("stockWarning").hidden = true;
    }

    function render() {
        var no = ++loadNo;
        var range = getRange();
        var q = A.query({ dari: range.dari, sampai: range.sampai });
        setLoading();
        Promise.all([
            Api.get("/api/admin/laporan" + q),
            A.fetchAll("/api/admin/pesanan" + q, MAX_ROWS_PAGES),
            A.fetchAll("/api/admin/produk", STOCK_MAX_PAGES),
            A.fetchAll("/api/admin/mutasi-stok" + q, MAX_ROWS_PAGES)
        ]).then(function (r) {
            if (no !== loadNo) return;
            var lap = r[0];
            if (!lap.ok) {
                if (lap.status === 401) return;
                A.blockMessage($("salesChart"), "Laporan gagal dimuat", A.errorText(lap), render);
                [["salesTable", 3], ["bestTable", 4], ["ordersTable", 7], ["stockTable", 7], ["mutationsTable", 7]]
                    .forEach(function (t) { A.tableMessage($(t[0]), t[1], "", A.errorText(lap)); });
                current = null;
                return;
            }
            var data = lap.data;
            $("periodLabel").textContent = A.formatDate(data.dari + "T00:00:00") + " \u2013 " + A.formatDate(data.sampai + "T00:00:00");
            var note = $("noDataNote");
            note.hidden = data.pesanan_dibuat.total > 0 || data.pendapatan.jumlah_pesanan > 0;
            A.clear(note).appendChild(el("span", null, [el("strong", { text: "Belum ada transaksi pada periode ini." }),
                " Laporan penjualan terisi setelah pesanan selesai (bukti penerimaan disetujui Admin). Laporan stok tetap dapat digunakan."]));

            var flow = {};
            data.arus_stok.forEach(function (f) { flow[f.produk_id] = f; });
            renderSummary(data);
            var salesRows = renderSales(data);
            renderBest(data.produk_terlaris);
            renderStatus(data.pesanan_dibuat);
            current = {
                range: { dari: data.dari, sampai: data.sampai }, q: q, data: data, salesRows: salesRows, flow: flow,
                orders: renderOrders(r[1]), stock: renderStock(r[2], flow), mutations: renderMutations(r[3])
            };
        });
    }

    /* ---------------- Ekspor CSV ---------------- */

    function orderRow(o) {
        return [A.orderNo(o.pesanan_id), A.formatDateTime(o.tanggal_pesanan), o.customer && o.customer.nama,
                o.customer && o.customer.email, (o.produk || []).join("; "), o.jumlah_item, o.total_harga,
                A.PAYMENT_STATUS[o.status_pembayaran] || o.status_pembayaran || "-", A.ORDER_STATUS[o.status_pesanan] || o.status_pesanan];
    }

    function mutationRow(m) {
        return [A.formatDateTime(m.tanggal_mutasi), m.nama_produk, m.jenis_mutasi, m.jumlah, m.stok_sebelum, m.stok_sesudah,
                m.keterangan, adminLabel(m), m.pesanan_id ? A.orderNo(m.pesanan_id) : ""];
    }

    var ORDER_HEAD = ["No. Pesanan", "Tanggal", "Customer", "Email", "Produk", "Item", "Total (Rp)", "Status Pembayaran", "Status Pesanan"];
    var MUTATION_HEAD = ["Tanggal", "Produk", "Jenis", "Jumlah", "Stok Sebelum", "Stok Sesudah", "Keterangan", "Admin", "No. Pesanan"];

    // Unduh CSV. lengkap=false -> nama file & notifikasi menandai data tidak lengkap.
    function saveCsv(c, name, rows, lengkap, total) {
        var suffix = c.range.dari + "_" + c.range.sampai + (lengkap ? "" : "_TIDAK-LENGKAP");
        A.downloadCsv("sweetiis-" + name + "_" + suffix + ".csv", rows);
        var n = rows.length - 1;
        if (lengkap) {
            A.toast("CSV diunduh", A.formatNumber(n) + " baris data.");
        } else {
            A.toast("CSV TIDAK LENGKAP", "Hanya " + A.formatNumber(n) + " dari " + A.formatNumber(total) +
                    " baris yang berhasil diambil (batas pengaman). File diberi akhiran _TIDAK-LENGKAP.", "error");
        }
    }

    // Pesanan / mutasi: ambil ulang SEMUA halaman sesuai periode laporan yang tampil
    function exportFull(c, type, button) {
        var path = type === "orders" ? "/api/admin/pesanan" : "/api/admin/mutasi-stok";
        A.busy(button, true, "Menyiapkan...");
        return A.fetchAll(path + c.q, EXPORT_MAX_PAGES).then(function (res) {
            A.busy(button, false);
            if (!res.ok) {
                if (res.status !== 401) A.toast("CSV gagal dibuat", A.errorText(res), "error");
                return;
            }
            var items = res.data.items;
            var total = Number((res.data.pagination || {}).total) || 0;
            var lengkap = !res.data.truncated && items.length >= total;
            var rows = type === "orders"
                ? [ORDER_HEAD].concat(items.map(orderRow))
                : [MUTATION_HEAD].concat(items.map(mutationRow));
            saveCsv(c, type === "orders" ? "laporan-pesanan" : "laporan-mutasi-stok", rows, lengkap, total);
        });
    }

    function exportCsv(type, button) {
        if (!current) { A.toast("Laporan belum dimuat", "Tunggu data selesai dimuat.", "error"); return; }
        var c = current, rows;
        if (type === "orders" || type === "mutations") { exportFull(c, type, button); return; }
        if (type === "sales") {
            rows = [["Periode", "Pesanan Selesai", "Pendapatan (Rp)"]].concat(c.salesRows.map(function (p) { return [p.label, p.orders, p.value]; }));
            rows.push(["Total", c.data.pendapatan.jumlah_pesanan, c.data.pendapatan.total]);
            saveCsv(c, "laporan-penjualan", rows, true);
        } else if (type === "best") {
            rows = [["Peringkat", "Produk", "Terjual", "Pendapatan (Rp)"]].concat(c.data.produk_terlaris.map(function (b, i) {
                return [i + 1, b.nama_produk, b.terjual, b.pendapatan];
            }));
            saveCsv(c, "produk-terlaris", rows, true);
        } else if (type === "stock") {
            if (!c.stock) { A.toast("CSV stok tidak dibuat", "Data stok gagal dimuat. Muat ulang halaman lalu coba lagi.", "error"); return; }
            rows = [["ID Produk", "Produk", "Kategori", "Masuk", "Keluar", "Penyesuaian", "Stok Saat Ini", "Status"]].concat(c.stock.items.map(function (p) {
                var f = c.flow[p.produk_id] || { masuk: 0, keluar: 0, penyesuaian: 0 };
                return [p.produk_id, p.nama_produk, p.nama_kategori, f.masuk, f.keluar, f.penyesuaian, p.stok, A.stockStatus(p.stok).label];
            }));
            saveCsv(c, "laporan-stok", rows, c.stock.lengkap, c.stock.total);
        }
    }

    /* ---------------- Event ---------------- */

    $("reportPeriod").addEventListener("change", function () {
        var custom = this.value === "custom";
        $("customRange").hidden = !custom;
        if (custom && !$("reportFrom").value) {
            var t = A.dateKey(new Date());
            $("reportFrom").value = t;
            $("reportTo").value = t;
        }
        render();
    });
    ["reportFrom", "reportTo"].forEach(function (id) { $(id).addEventListener("change", render); });
    document.addEventListener("click", function (e) {
        var btn = e.target.closest("[data-export]");
        if (btn && !btn.disabled) exportCsv(btn.getAttribute("data-export"), btn);
    });

    if (window.SweetiisAdminAuth) window.SweetiisAdminAuth.ready().then(function (s) { me = s && s.admin ? s.admin : null; });
    render();
})();
