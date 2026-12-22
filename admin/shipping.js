/* =========================================================
   SWEETIIS ADMIN - ONGKIR
   Tarif pengiriman per distrik dan kelurahan (tabel
   tarif_pengiriman). Tarif aktif menjadi pilihan di cart.html.
   Pesanan lama menyimpan ongkirnya sendiri, jadi tidak berubah.
========================================================= */

(function () {
    "use strict";

    var Api = window.SweetiisApi;
    var A = window.SweetiisAdmin;
    var $ = function (id) { return document.getElementById(id); };

    var rates = [];
    var editing = null; // tarif yang sedang diubah, null = tambah
    var modal = $("rateModal");

    function render() {
        rates = Api.cached("/admin/shipping-rates").rates || [];
        var active = rates.filter(function (r) { return r.status === "Active"; }).length;
        $("rateNote").textContent = active
            ? active + " tarif aktif. Customer wajib memilih distrik dan kelurahan saat checkout."
            : "Belum ada tarif aktif, jadi checkout berjalan tanpa ongkir. Setelah tarif pertama aktif, " +
              "Customer hanya bisa memilih lokasi yang ada di daftar ini.";

        var q = $("rateSearch").value.trim().toLowerCase();
        var list = rates.filter(function (r) { return (r.district + " " + r.village).toLowerCase().indexOf(q) !== -1; });
        $("rateTableBody").innerHTML = list.length ? list.map(function (r) {
            var on = r.status === "Active";
            return '<tr><td class="ad-cell-main">' + A.escapeHtml(r.district) + "</td><td>" + A.escapeHtml(r.village) + "</td>" +
                '<td class="is-num">' + (r.fee ? A.formatRupiah(r.fee) : "Gratis") + "</td>" +
                "<td>" + A.badge(on ? "Aktif" : "Nonaktif", on ? "ok" : "muted") + "</td>" +
                '<td><div class="ad-actions">' +
                    '<button type="button" class="pr-btn-outline ad-btn-sm" data-edit="' + r.id + '">Ubah</button>' +
                    '<button type="button" class="pr-btn-outline ad-btn-sm" data-toggle="' + r.id + '">' +
                        (on ? "Nonaktifkan" : "Aktifkan") + "</button>" +
                "</div></td></tr>";
        }).join("") : '<tr><td colspan="5" class="ad-empty"><strong>' +
            (rates.length ? "Tarif tidak ditemukan" : "Belum ada tarif") + "</strong>" +
            (rates.length ? "Ubah kata kunci pencarian." : "Klik “+ Tambah Tarif” untuk mengisi.") + "</td></tr>";
    }

    // rate = null untuk tarif baru
    function save(rate, data) {
        var result = rate
            ? Api.request("PATCH", "/admin/shipping-rates/" + rate.id, data)
            : Api.request("POST", "/admin/shipping-rates", data);
        Api.clear();
        if (result.ok) render();
        return result;
    }

    function open(rate) {
        editing = rate;
        $("rateTitle").textContent = rate ? "Ubah Tarif" : "Tambah Tarif";
        $("rateDistrict").value = rate ? rate.district : "";
        $("rateVillage").value = rate ? rate.village : "";
        $("rateFee").value = rate ? rate.fee : "";
        $("rateError").textContent = "";
        var names = {};
        rates.forEach(function (r) { names[r.district] = true; });
        $("districtList").innerHTML = Object.keys(names).map(function (n) {
            return '<option value="' + A.escapeHtml(n) + '">';
        }).join("");
        A.openModal(modal, $("rateDistrict"));
    }

    function find(id) { return rates.filter(function (r) { return r.id === id; })[0]; }

    A.bindModal(modal);
    $("addRateBtn").addEventListener("click", function () { open(null); });
    $("rateSearch").addEventListener("input", render);

    $("rateTableBody").addEventListener("click", function (e) {
        var button = e.target.closest("button");
        if (!button) return;
        if (button.hasAttribute("data-edit")) { open(find(button.getAttribute("data-edit"))); return; }
        var rate = find(button.getAttribute("data-toggle"));
        var status = rate.status === "Active" ? "Inactive" : "Active";
        var result = save(rate, { district: rate.district, village: rate.village, fee: rate.fee, status: status });
        if (result.ok) A.toast(status === "Active" ? "Tarif diaktifkan" : "Tarif dinonaktifkan", rate.village + ", " + rate.district);
        else A.toast("Gagal", result.error, "error");
    });

    $("rateForm").addEventListener("submit", function (e) {
        e.preventDefault();
        var result = save(editing, {
            district: $("rateDistrict").value,
            village: $("rateVillage").value,
            fee: $("rateFee").value,
            status: editing ? editing.status : "Active"
        });
        if (!result.ok) { $("rateError").textContent = result.error; return; }
        A.closeModal(modal);
        A.toast("Tarif tersimpan", result.rate.village + ": " + A.formatRupiah(result.rate.fee));
    });

    render();
})();
