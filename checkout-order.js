/* =========================================================
   SWEETIIS - PEMBAYARAN SIMULASI SAAT CHECKOUT (cart.html)

   Hanya untuk demonstrasi: tidak ada transaksi uang sungguhan
   dan tidak ada layanan pembayaran eksternal.

   Saat Customer menekan "Simulasikan Pembayaran Berhasil",
   completePayment() di cart.html memanggil
   SweetiisCheckout.simulatePayment(), yang memakai fungsi
   sweetiis-store.js yang sama dengan halaman Admin:
     1. checkOrderStock() - stok cukup?
     2. createOrder()     - simpan pesanan
     3. verifyPayment()   - pembayaran Verified, stok berkurang
                            (sekali), pesanan Processing

   Hanya untuk Customer yang sudah login (customer-session.js).

   Wajib dimuat SETELAH products-data.js, sweetiis-store.js,
   dan customer-session.js.
========================================================= */

(function (global) {
    "use strict";

    var VERIFIED_BY = "Simulasi Pembayaran";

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

    // Hasil: { ok: true, order } atau { ok: false, error }
    function simulatePayment(method) {
        var Store = global.SweetiisStore;
        if (!Store) return { ok: false, error: "Sistem pesanan gagal dimuat. Muat ulang halaman." };

        var Customer = global.SweetiisCustomer;
        if (!Customer || !Customer.isLoggedIn()) {
            return { ok: false, error: "Silakan login sebagai Customer terlebih dahulu." };
        }

        var items = readCart().map(function (item) {
            return {
                productId: item.productId || null,
                name: item.name,
                price: item.price,
                qty: item.qty,
                image: item.image
            };
        });

        var problems = Store.checkOrderStock({ items: items });
        if (problems.length) return { ok: false, error: "Stok tidak mencukupi: " + problems.join("; ") + "." };

        var before = localStorage.getItem(Store.ORDERS_KEY);
        var created = Store.createOrder({
            customer: {
                name: value("fullName"),
                email: Customer.currentEmail(), // pemilik pesanan
                phone: value("phoneNumber"),
                address: value("address")
            },
            items: items,
            method: method
        });
        if (!created.ok) return created;

        var verified = Store.verifyPayment(created.order.id, VERIFIED_BY);
        if (!verified.ok) {
            // Jangan tinggalkan pesanan yang pembayarannya gagal diproses
            if (before === null) localStorage.removeItem(Store.ORDERS_KEY);
            else localStorage.setItem(Store.ORDERS_KEY, before);
        }
        return verified;
    }

    global.SweetiisCheckout = { simulatePayment: simulatePayment };
})(window);
