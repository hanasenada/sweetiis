/* =========================================================
   SWEETIIS - CHECKOUT DENGAN BUKTI PEMBAYARAN (cart.html)

   Customer memilih QRIS / Transfer Bank, membayar di luar website,
   lalu mengunggah foto bukti pembayaran. Saat "Kirim Bukti
   Pembayaran" ditekan, cart.html memanggil
   SweetiisCheckout.submitOrder(method, photo):
     1. validasi nama & No. HP (customer-account.js)
     2. checkOrderStock() - stok cukup? (stok TIDAK dikurangi)
     3. simpan foto ke IndexedDB (payment-proof-store.js)
     4. createOrder()     - pesanan Waiting Payment, pembayaran Pending
   Stok baru berkurang saat Admin menyetujui pembayaran
   (verifyPayment di sweetiis-store.js, sekali saja).

   Mode demo: QRIS dan nomor rekening di cart.html hanya contoh,
   tidak ada transaksi uang sungguhan dan tidak ada layanan
   pembayaran eksternal.

   Hanya untuk Customer yang sudah login (customer-session.js).

   Wajib dimuat SETELAH products-data.js, sweetiis-store.js,
   customer-session.js, customer-account.js, receipt-store.js,
   dan payment-proof-store.js.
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

    // Pemeriksaan sebelum foto disimpan. Hasil: { ok, items } / { ok: false, error }
    function check(method, photo) {
        var Store = global.SweetiisStore;
        if (!Store || !global.SweetiisPaymentProofs) return fail("Sistem pesanan gagal dimuat. Muat ulang halaman.");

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

        var Store = global.SweetiisStore;
        var Proofs = global.SweetiisPaymentProofs;

        return Proofs.save(photo).then(function (key) {
            var created = Store.createOrder({
                customer: {
                    name: value("fullName"),
                    email: global.SweetiisCustomer.currentEmail(), // pemilik pesanan
                    phone: value("phoneNumber"),
                    address: value("address")
                },
                items: checked.items,
                method: method,
                paymentProof: { key: key, name: photo.name, type: photo.type, size: photo.size }
            });
            if (created.ok) return created;
            // Pesanan gagal dibuat: jangan tinggalkan foto tanpa pesanan
            return Proofs.remove(key).then(null, function () { /* abaikan */ })
                .then(function () { return created; });
        }, function () {
            return fail("Foto gagal disimpan di browser ini. Periksa ruang penyimpanan, lalu coba lagi.");
        });
    }

    global.SweetiisCheckout = { submitOrder: submitOrder };
})(window);
