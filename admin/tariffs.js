/* =========================================================
   SWEETIIS ADMIN - TARIF PENGIRIMAN (TAHAP 6)

   Endpoint (/api/admin/tarif-pengiriman, hanya Admin):
     GET           daftar (q, sort) + jumlah pesanan yang memakai
     POST          tambah {nama_wilayah, biaya_pengiriman}
     PATCH  /<id>  ubah nama wilayah / ongkos kirim
     DELETE /<id>  hapus (hanya tarif yang belum pernah dipakai pesanan)

   Tidak ada status Aktif/Nonaktif: semua tarif yang tersimpan dapat
   dipilih Customer saat checkout.
   Seluruh validasi (nama unik, biaya rupiah bulat > 0, nama tarif
   terpakai tidak boleh diganti, FK pesanan lama) dilakukan backend.
   Catatan: tabel admin tidak memiliki kolom peran (role); setiap akun
   Admin yang login dapat mengelola tarif.
========================================================= */

(function () {
    "use strict";

    var Api = window.SweetiisApi;
    var A = window.SweetiisAdmin;
    var el = A.el;
    var $ = function (id) { return document.getElementById(id); };

    var state = { search: "", sort: "biaya" };
    var items = {};
    var listNo = 0;
    var searchTimer = null;

    function stat(label, value, hint, variant) {
        return el("article", { className: "ad-stat " + (variant || "") }, [
            el("p", { className: "ad-stat-label", text: label }),
            el("p", { className: "ad-stat-value", text: A.formatNumber(value) }),
            el("p", { className: "ad-stat-hint", text: hint })
        ]);
    }

    function row(t) {
        items[t.tarif_pengiriman_id] = t;
        return el("tr", null, [
            el("td", { className: "ad-cell-main", text: t.nama_wilayah }),
            el("td", { className: "is-num" }, [
                el("span", { className: "ad-cell-main", text: A.formatRupiah(t.biaya_pengiriman) })
            ]),
            el("td", { className: "is-num", text: A.formatNumber(t.jumlah_pesanan) + " pesanan" }),
            el("td", { className: "is-nowrap", text: A.formatDateTime(t.tanggal_diperbarui || t.tanggal_dibuat) }),
            el("td", null, el("div", { className: "ad-actions" }, [
                el("button", { type: "button", className: "pr-btn-outline ad-btn-sm", text: "Edit",
                               dataset: { edit: t.tarif_pengiriman_id } }),
                t.dapat_dihapus ? el("button", { type: "button", className: "pr-btn-outline ad-btn-sm ad-btn-danger", text: "Hapus",
                                                 dataset: { remove: t.tarif_pengiriman_id } }) : null
            ]))
        ]);
    }

    function load() {
        var no = ++listNo;
        var body = $("tariffTableBody");
        A.loadingRow(body, 5);
        Api.get("/api/admin/tarif-pengiriman" + A.query({ q: state.search, sort: state.sort }))
            .then(function (res) {
                if (no !== listNo) return;
                if (!res.ok) {
                    if (res.status !== 401) A.tableMessage(body, 5, "Tarif gagal dimuat", A.errorText(res), load);
                    return;
                }
                var list = res.data.items;
                var total = res.data.jumlah_total;
                $("noTariffNote").hidden = total > 0;
                if (!state.search) {
                    var dipakai = list.filter(function (t) { return t.jumlah_pesanan > 0; }).length;
                    var box = A.clear($("tariffStats"));
                    [
                        stat("Total Wilayah", list.length, "Semua dapat dipilih Customer", "is-ok"),
                        stat("Dipakai Pesanan", dipakai, "Tidak dapat dihapus", "is-maroon"),
                        stat("Belum Dipakai", list.length - dipakai, "Dapat diedit atau dihapus", "")
                    ].forEach(function (c) { box.appendChild(c); });
                }
                items = {};
                if (!list.length) {
                    A.tableMessage(body, 5, state.search ? "Tidak ada tarif yang cocok" : "Belum ada tarif pengiriman",
                        state.search ? "Ubah kata kunci pencarian."
                            : "Tambahkan tarif per wilayah dengan biaya asli agar Customer dapat checkout.");
                    return;
                }
                A.clear(body);
                list.forEach(function (t) { body.appendChild(row(t)); });
            });
    }

    /* ---------------- Modal tambah / edit ---------------- */

    var modal = $("tariffModal");
    var editing = null;
    var saving = false;
    A.bindModal(modal);

    function clearErrors() {
        ["tariffNameError", "tariffFeeError", "tariffError"].forEach(function (id) { $(id).textContent = ""; });
    }

    function openForm(t) {
        editing = t || null;
        clearErrors();
        $("tariffTitle").textContent = t ? "Edit Tarif" : "Tambah Tarif";
        $("tariffName").value = t ? t.nama_wilayah : "";
        $("tariffName").disabled = !!(t && !t.nama_dapat_diubah);
        $("tariffNameHelp").textContent = t && !t.nama_dapat_diubah
            ? "Nama wilayah tidak dapat diubah karena sudah dipakai " + t.jumlah_pesanan + " pesanan." : "";
        $("tariffFee").value = t ? String(t.biaya_pengiriman) : "";
        $("tariffFeeHelp").textContent = t && t.jumlah_pesanan
            ? "Biaya baru hanya berlaku untuk pesanan berikutnya. Pesanan lama tidak berubah."
            : "Isi dalam rupiah bulat, lebih dari Rp0.";
        A.openModal(modal, $("tariffName").disabled ? $("tariffFee") : $("tariffName"));
    }

    $("tariffForm").addEventListener("submit", function (e) {
        e.preventDefault();
        if (saving) return;
        clearErrors();
        var name = $("tariffName").value.trim();
        var feeRaw = $("tariffFee").value.trim();
        var fee = Number(feeRaw);
        if (!name) { $("tariffNameError").textContent = "Nama wilayah wajib diisi."; $("tariffName").focus(); return; }
        if (feeRaw === "" || !(fee > 0) || Math.floor(fee) !== fee) { $("tariffFeeError").textContent = "Ongkos kirim wajib diisi dalam rupiah bulat, lebih dari Rp0."; $("tariffFee").focus(); return; }

        var body = { biaya_pengiriman: fee };
        if (!editing || (editing.nama_dapat_diubah && name !== editing.nama_wilayah)) body.nama_wilayah = name;
        saving = true;
        modal.setAttribute("data-busy", "");
        A.busy($("tariffSubmit"), true, "Menyimpan...");
        var req = editing ? Api.patch("/api/admin/tarif-pengiriman/" + editing.tarif_pengiriman_id, body)
                          : Api.post("/api/admin/tarif-pengiriman", body);
        req.then(function (res) {
            saving = false;
            modal.removeAttribute("data-busy");
            A.busy($("tariffSubmit"), false);
            if (res.ok) {
                A.closeModal(modal);
                A.toast(editing ? "Tarif diperbarui" : "Tarif ditambahkan", res.message);
                load();
                return;
            }
            if (res.status === 401) return;
            var errs = res.errors || {};
            if (errs.nama_wilayah) $("tariffNameError").textContent = errs.nama_wilayah;
            if (errs.biaya_pengiriman) $("tariffFeeError").textContent = errs.biaya_pengiriman;
            if (!errs.nama_wilayah && !errs.biaya_pengiriman) $("tariffError").textContent = A.errorText(res);
        });
    });

    /* ---------------- Hapus ---------------- */

    function remove(t, button) {
        if (!confirm("Hapus tarif \"" + t.nama_wilayah + "\"? Tindakan ini tidak dapat dibatalkan.")) return;
        A.busy(button, true);
        Api.del("/api/admin/tarif-pengiriman/" + t.tarif_pengiriman_id).then(function (res) {
            A.busy(button, false);
            if (res.status === 401) return;
            if (!res.ok) { A.toast("Tarif tidak dihapus", A.errorText(res), "error"); load(); return; }
            A.toast("Tarif dihapus", t.nama_wilayah);
            load();
        });
    }

    /* ---------------- Event ---------------- */

    $("addTariffBtn").addEventListener("click", function () { openForm(null); });
    document.addEventListener("click", function (e) {
        var b = e.target.closest("[data-edit],[data-remove]");
        if (!b || b.disabled) return;
        if (b.dataset.edit) openForm(items[b.dataset.edit]);
        else if (b.dataset.remove) remove(items[b.dataset.remove], b);
    });
    $("tariffSearch").addEventListener("input", function () {
        var value = this.value.trim();
        clearTimeout(searchTimer);
        searchTimer = setTimeout(function () { state.search = value; load(); }, 300);
    });
    $("tariffSort").addEventListener("change", function () { state.sort = this.value; load(); });

    load();
})();
