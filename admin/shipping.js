/* =========================================================
   SWEETIIS ADMIN - PENGIRIMAN (TAHAP 6)

   Endpoint:
     GET   /api/admin/pengiriman/ringkasan     kartu ringkasan
     GET   /api/admin/pengiriman               daftar (q, status, siap_kirim, sort,
                                               dari, sampai, page, per_page)
     POST  /api/admin/pengiriman/<id>/kirim    Preparing -> Shipped (+ kurir, nomor_resi)
     PATCH /api/admin/pengiriman/<id>          isi/koreksi resi atau kurir (Shipped)

   Delivered hanya lewat persetujuan bukti penerimaan (order-detail.html).
   Data penerima adalah snapshot saat checkout dan tidak dapat diubah.
========================================================= */

(function () {
    "use strict";

    var Api = window.SweetiisApi;
    var A = window.SweetiisAdmin;
    var el = A.el;
    var $ = function (id) { return document.getElementById(id); };

    var PAGE_SIZE = 20;
    var state = { search: "", status: "all", sort: "terbaru", from: "", to: "", page: 1 };
    var rows = {};   // pengiriman_id -> data baris terakhir
    var shown = 0;
    var listNo = 0;
    var searchTimer = null;

    function stat(label, value, hint, variant) {
        return el("article", { className: "ad-stat " + (variant || "") }, [
            el("p", { className: "ad-stat-label", text: label }),
            el("p", { className: "ad-stat-value", text: A.formatNumber(value) }),
            el("p", { className: "ad-stat-hint", text: hint })
        ]);
    }

    function loadStats() {
        Api.get("/api/admin/pengiriman/ringkasan").then(function (res) {
            var box = A.clear($("shipStats"));
            if (!res.ok) return;
            var d = res.data, s = d.per_status;
            [
                stat("Siap Dikirim", d.siap_dikirim, "Sudah dibayar, belum dikirim", "is-maroon"),
                stat("Disiapkan", s.Preparing, "Termasuk yang belum dibayar", ""),
                stat("Dikirim", s.Shipped, "Dalam perjalanan", "is-warn"),
                stat("Menunggu Bukti Customer", d.dikirim_menunggu_bukti_customer, "Dikirim, belum ada bukti Pending", ""),
                stat("Bukti Perlu Dicek", d.bukti_penerimaan_menunggu, "Periksa di detail pesanan", "is-danger"),
                stat("Diterima", s.Delivered, "Bukti penerimaan disetujui", "is-ok")
            ].forEach(function (c) { box.appendChild(c); });
        });
    }

    function courierInfo(k) {
        var parts = [];
        if (k.nomor_resi) parts.push(el("code", { text: k.nomor_resi }));
        else parts.push(el("span", { className: "ad-cell-sub", text: k.status_pengiriman === "Preparing" ? "-" : "Tanpa resi" }));
        if (k.tanggal_pengiriman) parts.push(el("span", { className: "ad-cell-sub", text: "Dikirim " + A.formatDateTime(k.tanggal_pengiriman) }));
        if (k.tanggal_diterima) parts.push(el("span", { className: "ad-cell-sub", text: "Diterima " + A.formatDateTime(k.tanggal_diterima) }));
        return parts;
    }

    function row(k) {
        rows[k.pengiriman_id] = k;
        var url = "order-detail.html?id=" + encodeURIComponent(k.pesanan_id);
        var actions = [];
        if (k.dapat_dikirim) {
            actions.push(el("button", { type: "button", className: "pr-btn-primary ad-btn-sm", text: "Kirim",
                                        dataset: { ship: k.pengiriman_id, mode: "kirim" } }));
        } else if (k.status_pengiriman === "Shipped" && k.status_pesanan === "Shipped") {
            actions.push(el("button", { type: "button", className: "pr-btn-outline ad-btn-sm", text: "Ubah Resi",
                                        dataset: { ship: k.pengiriman_id, mode: "ubah" } }));
        }
        actions.push(el("a", { className: "pr-btn-outline ad-btn-sm", href: url, text: "Detail" }));
        var sub = k.status_pesanan === "Waiting Payment" ? "Menunggu pembayaran"
                : k.status_bukti_penerimaan ? "Bukti: " + (A.RECEIPT_STATUS[k.status_bukti_penerimaan] || k.status_bukti_penerimaan)
                : "Pesanan: " + (A.ORDER_STATUS[k.status_pesanan] || k.status_pesanan);
        return el("tr", null, [
            el("td", { className: "is-nowrap" }, [
                el("a", { className: "ad-link", href: url, text: A.orderNo(k.pesanan_id) }),
                el("span", { className: "ad-cell-sub", text: A.formatDateTime(k.tanggal_pesanan) })
            ]),
            el("td", null, [
                el("span", { className: "ad-cell-main", text: k.nama_penerima }),
                el("span", { className: "ad-cell-sub", text: k.no_telepon_penerima }),
                el("span", { className: "ad-cell-sub ad-clamp", text: k.alamat_pengiriman, title: k.alamat_pengiriman })
            ]),
            el("td", null, [
                el("span", { text: k.nama_wilayah || "-" }),
                el("span", { className: "ad-cell-sub", text: A.formatRupiah(k.biaya_pengiriman) })
            ]),
            el("td", null, [A.shippingBadge(k.status_pengiriman), el("span", { className: "ad-cell-sub", text: sub })]),
            el("td", null, courierInfo(k)),
            el("td", null, el("div", { className: "ad-actions" }, actions))
        ]);
    }

    function filtered() { return state.search || state.status !== "all" || state.from || state.to; }

    function load(append) {
        var no = ++listNo;
        var body = $("shipTableBody");
        var more = $("shipMore");
        if (!append) { state.page = 1; shown = 0; A.loadingRow(body, 6); more.hidden = true; $("shipShowing").textContent = ""; }
        else A.busy(more, true, "Memuat...");
        if (state.from && state.to && state.from > state.to) {
            A.tableMessage(body, 6, "Rentang tanggal tidak valid", "Tanggal awal tidak boleh setelah tanggal akhir.");
            return;
        }
        var params = { q: A.searchTerm(state.search), sort: state.sort, dari: state.from, sampai: state.to, page: state.page, per_page: PAGE_SIZE };
        if (state.status === "siap") params.siap_kirim = "true";
        else params.status = state.status;
        Api.get("/api/admin/pengiriman" + A.query(params)).then(function (res) {
            if (no !== listNo) return;
            A.busy(more, false);
            if (!res.ok) {
                if (res.status === 401) return;
                if (append) { state.page -= 1; A.toast("Gagal memuat pengiriman", A.errorText(res), "error"); }
                else A.tableMessage(body, 6, "Daftar pengiriman gagal dimuat", A.errorText(res), function () { load(false); });
                return;
            }
            var items = res.data.items, pg = res.data.pagination;
            if (!append && !items.length) {
                A.tableMessage(body, 6, filtered() ? "Tidak ada pengiriman yang cocok dengan filter" : "Belum ada pengiriman",
                    filtered() ? "Ubah kata kunci atau filter." : "Data pengiriman dibuat saat Customer checkout.");
                return;
            }
            if (!append) A.clear(body);
            items.forEach(function (k) { body.appendChild(row(k)); });
            shown += items.length;
            $("shipShowing").textContent = "Menampilkan " + A.formatNumber(shown) + " dari " + A.formatNumber(pg.total) + " pengiriman";
            more.hidden = shown >= pg.total;
        });
    }

    /* ---------------- Modal kirim / ubah resi ---------------- */

    var modal = $("shipModal");
    var current = null, mode = "kirim", saving = false;
    A.bindModal(modal);

    function openShip(k, m) {
        current = k; mode = m;
        var kirim = m === "kirim";
        $("shipTitle").textContent = (kirim ? "Kirim " : "Perbarui Resi ") + A.orderNo(k.pesanan_id);
        $("shipIntro").textContent = kirim
            ? "Kirim ke " + k.nama_penerima + " (" + (k.nama_wilayah || "-") + "). Status pesanan menjadi Dikirim."
            : "Status tidak berubah. Perubahan tercatat di riwayat pesanan dan terlihat oleh Customer.";
        $("shipDateField").hidden = !kirim;
        $("shipSubmit").textContent = kirim ? "Tandai Dikirim" : "Simpan Perubahan";
        $("shipCourier").value = "";
        $("shipResi").value = kirim ? "" : (k.nomor_resi || "");
        $("shipDate").value = "";
        $("shipDate").max = A.dateKey(new Date()) + "T23:59";
        $("shipNote").value = "";
        $("shipError").textContent = "";
        A.openModal(modal, $("shipCourier"));
    }

    $("shipForm").addEventListener("submit", function (e) {
        e.preventDefault();
        if (saving || !current) return;
        var kirim = mode === "kirim";
        var resi = $("shipResi").value.trim(), kurir = $("shipCourier").value.trim(), catatan = $("shipNote").value.trim();
        var err = $("shipError");
        err.textContent = "";
        if (resi && !/^[A-Za-z0-9](?:[A-Za-z0-9./-]{0,48}[A-Za-z0-9])?$/.test(resi)) {
            err.textContent = "Nomor resi hanya boleh berisi huruf, angka, '-', '/', atau '.', tanpa spasi.";
            return;
        }
        var body = {};
        if (kirim) {
            if (resi) body.nomor_resi = resi;
            if ($("shipDate").value) body.tanggal_pengiriman = $("shipDate").value;
        } else {
            if (!kurir && resi === (current.nomor_resi || "")) { err.textContent = "Isi kurir atau ubah nomor resi."; return; }
            body.nomor_resi = resi || null;
        }
        if (kurir) body.kurir = kurir;
        if (catatan) body.catatan = catatan;

        saving = true;
        modal.setAttribute("data-busy", "");
        A.busy($("shipSubmit"), true);
        var id = current.pengiriman_id;
        var req = kirim ? Api.post("/api/admin/pengiriman/" + id + "/kirim", body) : Api.patch("/api/admin/pengiriman/" + id, body);
        req.then(function (res) {
            saving = false;
            modal.removeAttribute("data-busy");
            A.busy($("shipSubmit"), false);
            if (res.status === 401) return;
            if (res.ok || res.status === 409 || res.status === 404) {
                A.closeModal(modal);
                if (res.ok) A.toast(kirim ? "Pesanan dikirim" : "Informasi pengiriman diperbarui",
                                    kirim ? A.orderNo(current.pesanan_id) + " ditandai Dikirim." : res.message);
                else A.toast("Tidak dapat diproses", A.errorText(res), "error");
                loadStats();
                A.refreshSidebar();
                load(false);
                return;
            }
            var errs = res.errors || {};
            err.textContent = errs.nomor_resi || errs.kurir || errs.tanggal_pengiriman || errs.catatan || A.errorText(res);
        });
    });

    /* ---------------- Event ---------------- */

    document.addEventListener("click", function (e) {
        var btn = e.target.closest("[data-ship]");
        if (btn && rows[btn.dataset.ship]) openShip(rows[btn.dataset.ship], btn.dataset.mode);
    });
    $("shipSearch").addEventListener("input", function () {
        var value = this.value.trim();
        clearTimeout(searchTimer);
        searchTimer = setTimeout(function () { state.search = value; load(false); }, 300);
    });
    [["shipStatus", "status"], ["shipSort", "sort"], ["shipFrom", "from"], ["shipTo", "to"]].forEach(function (pair) {
        $(pair[0]).addEventListener("change", function () { state[pair[1]] = this.value; load(false); });
    });
    $("shipMore").addEventListener("click", function () { state.page += 1; load(true); });
    $("shipReset").addEventListener("click", function () {
        $("shipSearch").value = ""; $("shipStatus").value = "all"; $("shipSort").value = "terbaru";
        $("shipFrom").value = ""; $("shipTo").value = "";
        state = { search: "", status: "all", sort: "terbaru", from: "", to: "", page: 1 };
        history.replaceState(null, "", "shipping.html");
        load(false);
    });

    // shipping.html?siap=1 dari Dashboard
    if (new URLSearchParams(location.search).get("siap") === "1") $("shipStatus").value = state.status = "siap";

    loadStats();
    load(false);
})();
