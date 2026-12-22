/* =========================================================
   SWEETIIS - CHECKOUT DENGAN BUKTI PEMBAYARAN (cart.html)

   Customer memilih QRIS / Transfer Bank, membayar di luar website,
   lalu mengunggah foto bukti pembayaran. Saat "Kirim Bukti
   Pembayaran" ditekan, cart.html memanggil
   SweetiisCheckout.submitOrder(method, photo): isian dan stok
   diperiksa, lalu pesanan dan foto dikirim bersama ke server
   (POST /api/orders). Server memeriksa ulang semuanya, memakai harga
   dari database, dan membuat pesanan Waiting Payment + pembayaran
   Pending. Stok baru berkurang saat Admin menyetujui pembayaran.

   QRIS dan nomor rekening di cart.html hanya contoh, tidak ada
   transaksi uang sungguhan dan tidak ada layanan pembayaran eksternal.

   Hanya untuk Customer yang sudah login (customer-session.js).

   Wajib dimuat SETELAH products-data.js, sweetiis-store.js,
   customer-session.js, customer-account.js, dan shipping-area.js.
========================================================= */

(function (global) {
    "use strict";

    function value(id) {
        var el = document.getElementById(id);
        return el ? String(el.value || "").trim() : "";
    }

    function readCart() {
        try {
            var list = JSON.parse(localStorage.getItem("cart"));
            return Array.isArray(list) ? list : [];
        } catch (e) {
            return [];
        }
    }

    function fail(error) { return { ok: false, error: error }; }

    // Pemeriksaan sebelum pesanan dikirim. Hasil: { ok, items } / { ok: false, error }
    function check(method, photo) {
        var Store = global.SweetiisStore;
        if (!Store) return fail("Sistem pesanan gagal dimuat. Muat ulang halaman.");

        var Customer = global.SweetiisCustomer;
        if (!Customer || !Customer.isLoggedIn()) return fail("Silakan login sebagai Customer terlebih dahulu.");

        // Validasi yang sama dengan formulir (customer-account.js): nama, No. HP, alamat
        var Account = global.SweetiisAccount;
        var invalid = Account
            ? Account.validateName(value("fullName")) || Account.validatePhone(value("phoneNumber")) ||
              Account.validateAddress(value("address"))
            : "Sistem validasi gagal dimuat. Muat ulang halaman.";
        if (invalid) return fail(invalid);

        if (Store.PAYMENT_METHODS.indexOf(method) === -1) return fail("Pilih metode pembayaran QRIS atau Transfer Bank.");
        if (!photo) return fail("Unggah foto bukti pembayaran terlebih dahulu.");

        var items = readCart().map(function (item) {
            return {
                productId: item.productId || null,
                name: item.name,
                price: item.price,
                qty: item.qty,
                image: item.image
            };
        });
        if (!items.length) return fail("Keranjang kosong.");

        var problems = Store.checkOrderStock({ items: items });
        if (problems.length) return fail("Stok tidak mencukupi: " + problems.join("; ") + ".");

        return { ok: true, items: items };
    }

    // Promise -> { ok: true, order } atau { ok: false, error }.
    // Keranjang tidak diubah di sini; cart.html mengosongkannya hanya jika berhasil.
    function submitOrder(method, photo) {
        var checked = check(method, photo);
        if (!checked.ok) return Promise.resolve(checked);

        var rate = global.SweetiisShipping.rate();
        return global.SweetiisStore.createOrder({
            name: value("fullName"),
            phone: value("phoneNumber"),
            address: value("address"),
            method: method,
            items: checked.items.map(function (i) { return { productId: i.productId, qty: Number(i.qty) }; }),
            rateId: rate ? rate.id : null,
            // Total yang dilihat Customer; ditolak server jika harga atau ongkir berubah
            total: checked.items.reduce(function (sum, i) { return sum + i.price * i.qty; }, global.SweetiisShipping.fee())
        }, photo);
    }

    global.SweetiisCheckout = { submitOrder: submitOrder };
})(window);
