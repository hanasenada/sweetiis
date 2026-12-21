/* =========================================================
   SWEETIIS - SESI CUSTOMER (MODE DEMO, TANPA BACKEND)

   Menandai bahwa Customer sudah login di browser ini, agar
   checkout (cart.html) hanya bisa dilanjutkan setelah login.

   PENTING: ini BUKAN autentikasi yang aman. Akun Customer belum
   tersimpan di mana pun, sehingga email dan password tidak dapat
   dicocokkan, dan isi localStorage bisa diubah pengguna. Untuk
   produksi, login dan pemeriksaan sesi wajib dilakukan server.

   - Yang disimpan hanya email yang diketik saat login dan waktu
     berakhir. Password tidak pernah disimpan.
   - Terpisah dari sesi Admin ("sweetiisAdminSession" di
     admin-auth.js): login Admin tidak membuat sesi Customer.
   - Berakhir setelah 8 jam atau saat Customer menekan "Keluar".
   - Isian pengiriman di cart.html (sessionStorage) ditandai dengan
     pemiliknya dan dibuang saat logout atau saat akun berganti.

   Dipakai oleh: signin.html, register.html, cart.html,
   checkout-order.js, profile.html, customer-orders.js.
========================================================= */

(function (global) {
    "use strict";

    var SESSION_KEY = "sweetiisCustomerSession";
    var SESSION_HOURS = 8;
    var DRAFT_KEY = "sweetiisCheckoutDraft"; // isian cart.html selama login
    var OWNER_KEY = "sweetiisCheckoutOwner"; // pemilik isian: email, "" = belum login
    var CHECKOUT_LOGIN_URL = "signin.html?next=cart";
    var ORDERS_LOGIN_URL = "signin.html?next=orders";

    // Tujuan setelah login (?next=). Hanya nilai di sini yang dikenali,
    // bukan alamat bebas.
    var NEXT_PAGES = { cart: "cart.html", orders: "order-status.html" };

    // Email yang sedang login, atau "" jika belum login / sesi berakhir
    function currentEmail() {
        try {
            var session = JSON.parse(localStorage.getItem(SESSION_KEY));
            if (session && typeof session.email === "string" && Number(session.expires) > Date.now()) {
                return session.email;
            }
        } catch (e) { /* data rusak dianggap belum login */ }
        return "";
    }

    function isLoggedIn() {
        return currentEmail() !== "";
    }

    /* ---------------- Privasi isian pengiriman ---------------- */

    // Identitas terakhir di browser ini. Sesi yang berakhir karena waktu
    // masih milik orang yang sama; logout menghapusnya.
    function identity() {
        try {
            return String(JSON.parse(localStorage.getItem(SESSION_KEY)).email || "").trim().toLowerCase();
        } catch (e) { return ""; }
    }

    function checkoutOwner() {
        try { return sessionStorage.getItem(OWNER_KEY); } catch (e) { return null; }
    }

    // Tandai isian pengiriman sebagai milik identitas saat ini
    function claimCheckout() {
        try { sessionStorage.setItem(OWNER_KEY, identity()); } catch (e) { /* abaikan */ }
    }

    function ownsCheckout() {
        return checkoutOwner() === identity();
    }

    // Hanya isian pengiriman; keranjang dan pesanan tidak disentuh
    function clearCheckout() {
        try {
            sessionStorage.removeItem(DRAFT_KEY);
            sessionStorage.removeItem(OWNER_KEY);
        } catch (e) { /* abaikan */ }
    }

    /* ---------------- Login & logout ---------------- */

    function login(email) {
        email = String(email || "").trim();
        if (!email) return false;
        try {
            localStorage.setItem(SESSION_KEY, JSON.stringify({
                email: email,
                expires: Date.now() + SESSION_HOURS * 3600 * 1000
            }));
        } catch (e) { return false; }

        // Isian tetap dipakai hanya oleh pemiliknya, atau oleh pengunjung
        // yang baru saja diminta login dari checkout
        var owner = checkoutOwner();
        if (owner === identity() || (owner === "" && nextKey() === "cart")) claimCheckout();
        else clearCheckout();
        return true;
    }

    function logout() {
        try { localStorage.removeItem(SESSION_KEY); } catch (e) { /* abaikan */ }
        clearCheckout();
    }

    // Nilai ?next= yang dikenali, atau ""
    function nextKey() {
        var key = new URLSearchParams(location.search).get("next");
        return Object.prototype.hasOwnProperty.call(NEXT_PAGES, key) ? key : "";
    }

    // Halaman yang dibuka setelah login
    function afterLoginUrl() {
        return NEXT_PAGES[nextKey()] || "index.html";
    }

    // Tautan antara login dan daftar yang mempertahankan tujuan
    function withNext(page) {
        var key = nextKey();
        return key ? page + "?next=" + key : page;
    }

    global.SweetiisCustomer = {
        CHECKOUT_LOGIN_URL: CHECKOUT_LOGIN_URL,
        ORDERS_LOGIN_URL: ORDERS_LOGIN_URL,
        currentEmail: currentEmail,
        isLoggedIn: isLoggedIn,
        login: login,
        logout: logout,
        DRAFT_KEY: DRAFT_KEY,
        claimCheckout: claimCheckout,
        ownsCheckout: ownsCheckout,
        clearCheckout: clearCheckout,
        afterLoginUrl: afterLoginUrl,
        withNext: withNext
    };
})(window);
