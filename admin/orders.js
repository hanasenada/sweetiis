/* =========================================================
   SWEETIIS ADMIN - ORDERS & PAYMENTS (TAHAP 6: DATA BACKEND)

   Endpoint:
     GET /api/admin/pesanan/ringkasan   kartu ringkasan
     GET /api/admin/pesanan             daftar + filter di server:
         q, status, status_pembayaran, status_bukti, dari, sampai, page, per_page

   Antrean verifikasi:
     orders.html?payment=Pending   bukti pembayaran menunggu verifikasi
     orders.html?receipt=Pending   bukti penerimaan menunggu verifikasi
     orders.html?status=<status>   filter status pesanan
   Keputusan (verifikasi/tolak/kirim/setujui) dilakukan di order-detail.html.
========================================================= */

(function () {
    "use strict";

    var Api = window.SweetiisApi;
    var A = window.SweetiisAdmin;
    var el = A.el;
    var $ = function (id) { return document.getElementById(id); };

    var PAGE_SIZE = 15;
    var state = { search: "", status: "all", payment: "all", receipt: "all", from: "", to: "", page: 1 };
    var shown = 0;
    var listNo = 0;
    var searchTimer = null;

    function stat(label, value, hint, variant, preset) {
        var hintEl = el("p", { className: "ad-stat-hint" }, hint);
        if (preset) {
            hintEl.appendChild(document.createTextNode(" · "));
            hintEl.appendChild(el("a", { className: "ad-link", href: "orders.html?" + preset, text: "Tampilkan" }));
        }
        return el("article", { className: "ad-stat " + (variant || "") }, [
            el("p", { className: "ad-stat-label", text: label }),
            el("p", { className: "ad-stat-value", text: A.formatNumber(value) }),
            hintEl
        ]);
    }

    function loadStats() {
        Api.get("/api/admin/pesanan/ringkasan").then(function (res) {
            var box = A.clear($("orderStats"));
            if (!res.ok) return;
            var d = res.data, s = d.per_status;
            [
                stat("Total Pesanan", d.total, "Semua pesanan tersimpan", ""),
                stat("Menunggu Verifikasi", d.pembayaran_perlu_verifikasi, "Bukti pembayaran perlu dicek", "is-warn",
                     d.pembayaran_perlu_verifikasi ? "payment=Pending" : ""),
                stat("Menunggu Pembayaran", s["Waiting Payment"], "Belum dibayar / bukti ditolak / sedang dicek", "is-danger"),
                stat("Diproses", s.Processing, A.formatNumber(d.siap_dikirim) + " siap dikirim", "is-maroon",
                     s.Processing ? "status=Processing" : ""),
                stat("Dikirim", s.Shipped, d.bukti_penerimaan_menunggu
                     ? A.formatNumber(d.bukti_penerimaan_menunggu) + " bukti penerimaan perlu dicek" : "Dalam pengiriman", "",
                     d.bukti_penerimaan_menunggu ? "receipt=Pending" : ""),
                stat("Selesai", s.Completed, "Bukti penerimaan disetujui", "is-ok")
            ].forEach(function (c) { box.appendChild(c); });
        });
    }

    function row(o) {
        var url = "order-detail.html?id=" + encodeURIComponent(o.pesanan_id);
        var paySub = o.status_pembayaran === "Pending" && o.status_pesanan === "Waiting Payment" ? "Perlu diverifikasi"
                   : o.status_pesanan === "Waiting Payment" && o.batas_pembayaran
                       ? (o.kedaluwarsa ? "Batas bayar terlewati" : "Batas " + A.formatDateTime(o.batas_pembayaran))
                   : "";
        var statusSub = o.status_bukti_penerimaan ? "Bukti: " + (A.RECEIPT_STATUS[o.status_bukti_penerimaan] || o.status_bukti_penerimaan)
                      : o.status_pengiriman ? "Pengiriman: " + (A.SHIPPING_STATUS[o.status_pengiriman] || o.status_pengiriman) : "";
        return el("tr", null, [
            el("td", { className: "is-nowrap" }, [
                el("a", { className: "ad-link", href: url, text: A.orderNo(o.pesanan_id) }),
                el("span", { className: "ad-cell-sub", text: A.formatNumber(o.jumlah_item) + " item" })
            ]),
            el("td", null, [
                el("span", { className: "ad-cell-main", text: (o.customer && o.customer.nama) || "-" }),
                el("span", { className: "ad-cell-sub", text: (o.customer && o.customer.email) || "-" })
            ]),
            el("td", { className: "is-nowrap", text: A.formatDateTime(o.tanggal_pesanan) }),
            el("td", { className: "is-num ad-cell-main", text: A.formatRupiah(o.total_harga) }),
            el("td", { className: "is-nowrap" }, [
                A.paymentBadge(o.status_pembayaran, o.status_pesanan),
                paySub ? el("span", { className: "ad-cell-sub", text: paySub }) : null
            ]),
            el("td", null, [A.orderBadge(o.status_pesanan), statusSub ? el("span", { className: "ad-cell-sub", text: statusSub }) : null]),
            el("td", null, el("a", { className: "pr-btn-primary ad-btn-sm", href: url, text: "Detail" }))
        ]);
    }

    function filtered() {
        return state.search || state.status !== "all" || state.payment !== "all" || state.receipt !== "all" || state.from || state.to;
    }

    function load(append) {
        var no = ++listNo;
        var body = $("orderTableBody");
        var more = $("orderMore");
        if (!append) { state.page = 1; shown = 0; A.loadingRow(body, 7); more.hidden = true; $("orderShowing").textContent = ""; }
        else A.busy(more, true, "Memuat...");
        if (state.from && state.to && state.from > state.to) {
            A.tableMessage(body, 7, "Rentang tanggal tidak valid", "Tanggal awal tidak boleh setelah tanggal akhir.");
            return;
        }
        Api.get("/api/admin/pesanan" + A.query({
            q: A.searchTerm(state.search), status: state.status, status_pembayaran: state.payment, status_bukti: state.receipt,
            dari: state.from, sampai: state.to, page: state.page, per_page: PAGE_SIZE
        })).then(function (res) {
            if (no !== listNo) return; // hasil filter lama
            A.busy(more, false);
            if (!res.ok) {
                if (res.status === 401) return;
                if (append) { state.page -= 1; A.toast("Gagal memuat pesanan", A.errorText(res), "error"); }
                else A.tableMessage(body, 7, "Daftar pesanan gagal dimuat", A.errorText(res), function () { load(false); });
                return;
            }
            var items = res.data.items, pg = res.data.pagination;
            if (!append && !items.length) {
                A.tableMessage(body, 7, filtered() ? "Tidak ada pesanan yang cocok dengan filter" : "Belum ada pesanan",
                    filtered() ? "Ubah kata kunci atau filter."
                               : "Pesanan akan muncul setelah Customer menyelesaikan checkout.");
                return;
            }
            if (!append) A.clear(body);
            items.forEach(function (o) { body.appendChild(row(o)); });
            shown += items.length;
            $("orderShowing").textContent = "Menampilkan " + A.formatNumber(shown) + " dari " + A.formatNumber(pg.total) + " pesanan";
            more.hidden = shown >= pg.total;
        });
    }

    $("orderSearch").addEventListener("input", function () {
        var value = this.value.trim();
        clearTimeout(searchTimer);
        searchTimer = setTimeout(function () { state.search = value; load(false); }, 300);
    });
    [["orderStatus", "status"], ["paymentStatus", "payment"], ["receiptStatus", "receipt"], ["orderFrom", "from"], ["orderTo", "to"]]
        .forEach(function (pair) {
            $(pair[0]).addEventListener("change", function () { state[pair[1]] = this.value; load(false); });
        });
    $("orderMore").addEventListener("click", function () { state.page += 1; load(true); });
    $("orderReset").addEventListener("click", function () {
        $("orderSearch").value = ""; $("orderStatus").value = "all"; $("paymentStatus").value = "all";
        $("receiptStatus").value = "all"; $("orderFrom").value = ""; $("orderTo").value = "";
        state = { search: "", status: "all", payment: "all", receipt: "all", from: "", to: "", page: 1 };
        history.replaceState(null, "", "orders.html");
        load(false);
    });

    // orders.html?payment=Pending / ?receipt=Pending / ?status=Processing
    var params = new URLSearchParams(location.search);
    [["payment", "paymentStatus"], ["receipt", "receiptStatus"], ["status", "orderStatus"]].forEach(function (pair) {
        var value = params.get(pair[0]);
        var select = $(pair[1]);
        if (!value) return;
        for (var i = 0; i < select.options.length; i++) {
            if (select.options[i].value === value) { select.value = state[pair[0]] = value; break; }
        }
    });

    loadStats();
    load(false);
})();
