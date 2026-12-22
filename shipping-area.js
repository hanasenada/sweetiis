/* =========================================================
   SWEETIIS - DISTRIK, KELURAHAN & ONGKIR (cart.html)

   Pilihan dan biaya berasal dari tarif aktif yang diisi Admin di
   admin/shipping.html. Selama belum ada tarif, kolom ini tidak tampil
   dan checkout berjalan tanpa ongkir. Server menghitung ulang ongkir
   saat pesanan dibuat.

   API:
     SweetiisShipping.rate()  -> tarif terpilih, atau null
     SweetiisShipping.fee()   -> ongkir terpilih (0 jika belum ada)
     SweetiisShipping.error() -> "" atau pesan jika belum dipilih
     SweetiisShipping.render()   sesuaikan tampilan dengan data terbaru

   Wajib dimuat SETELAH customer-session.js, sebelum script cart.html.
========================================================= */

(function (global) {
    "use strict";

    // Dihapus bersama isian pengiriman lain oleh customer-session.js
    var KEY = global.SweetiisCustomer.AREA_KEY;
    var rates = global.SweetiisApi.cached("/shipping-rates").rates || [];

    function byId(id) { return document.getElementById(id); }

    function saved() {
        try { return JSON.parse(sessionStorage.getItem(KEY)) || {}; } catch (e) { return {}; }
    }

    function save(area) {
        try { sessionStorage.setItem(KEY, JSON.stringify(area)); } catch (e) { /* abaikan */ }
    }

    function fill(select, placeholder, options, value) {
        select.innerHTML = "";
        [{ value: "", label: placeholder }].concat(options).forEach(function (o) {
            var option = document.createElement("option");
            option.value = o.value;
            option.textContent = o.label;
            select.appendChild(option);
        });
        select.value = value || "";
        if (select.selectedIndex < 0) select.value = "";
        select.disabled = !options.length;
    }

    function sameText(a, b) { return a.toLowerCase() === b.toLowerCase(); }

    function rate() {
        var id = byId("village").value;
        return rates.filter(function (r) { return r.id === id; })[0] || null;
    }

    function fee() {
        var selected = rate();
        return selected ? selected.fee : 0;
    }

    function error() {
        return !rates.length || rate() ? "" : "Pilih distrik dan kelurahan pengiriman.";
    }

    function rupiah(value) { return "Rp " + value.toLocaleString("id-ID"); }

    function renderTotal() {
        var subtotal = Number(byId("subtotalPrice").getAttribute("data-value")) || 0;
        byId("shippingFee").textContent = rate() ? rupiah(fee()) : "Pilih kelurahan";
        byId("totalPrice").textContent = rupiah(subtotal + fee());
    }

    function render() {
        byId("shippingArea").hidden = byId("shippingFeeRow").hidden = !rates.length;
        if (!rates.length) return;

        var area = saved();
        var districts = [];
        rates.forEach(function (r) {
            if (!districts.some(function (d) { return sameText(d, r.district); })) districts.push(r.district);
        });
        fill(byId("district"), "Pilih distrik", districts.map(function (d) { return { value: d, label: d }; }), area.district);
        var district = byId("district").value;
        fill(byId("village"), "Pilih kelurahan", rates.filter(function (r) {
            return district && sameText(r.district, district);
        }).map(function (r) { return { value: r.id, label: r.village }; }), area.rateId);
        renderTotal();
    }

    byId("district").addEventListener("change", function () {
        global.SweetiisCustomer.claimCheckout();
        save({ district: this.value });
        render();
    });

    byId("village").addEventListener("change", function () {
        global.SweetiisCustomer.claimCheckout();
        save({ district: byId("district").value, rateId: this.value });
        byId("shippingAreaError").textContent = "";
        renderTotal();
    });

    global.SweetiisShipping = { rate: rate, fee: fee, error: error, render: render };
})(window);
