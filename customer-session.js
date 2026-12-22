/* =========================================================
   SWEETIIS - SESI CUSTOMER

   Login diperiksa di server dan sesinya disimpan di cookie HttpOnly
   (berakhir setelah 8 jam atau saat "Keluar"). File ini menanyakan ke
   server siapa yang sedang login.

   - localStorage "sweetiisCustomerSession" hanya menyimpan email
     terakhir, untuk memberi tahu tab lain dan menandai pemilik isian
     pengiriman. Isinya tidak memberi akses apa pun.
   - Terpisah dari sesi Admin (admin-auth.js): login Admin tidak
     membuat sesi Customer.
   - Isian pengiriman di cart.html (sessionStorage) ditandai dengan
     pemiliknya dan dibuang saat logout atau saat akun berganti.

   Dipakai oleh: signin.html, register.html, cart.html,
   checkout-order.js, profile.html, pelanggan-profile.html,
   customer-orders.js.
========================================================= */

/* ---------------- Penghubung ke backend ----------------
   Blok yang sama ada di products-data.js, customer-session.js, dan
   admin-auth.js, karena tidak semua halaman memuat ketiganya. Yang
   dimuat pertama dipakai bersama. Jika diubah, ubah di ketiga file. */
window.SweetiisApi = window.SweetiisApi || (function () {
    "use strict";

    var OFFLINE = "Server Sweetiis tidak dapat dihubungi. Jalankan backend (npm start), " +
                  "lalu buka website lewat http://localhost:3000.";
    var cache = {};

    // Pemberitahuan tetap di atas halaman jika backend tidak berjalan
    function showOffline() {
        if (!document.body) { document.addEventListener("DOMContentLoaded", showOffline); return; }
        if (document.getElementById("sw-offline")) return;
        var bar = document.createElement("div");
        bar.id = "sw-offline";
        bar.setAttribute("role", "alert");
        bar.style.cssText = "position:fixed;top:0;left:0;right:0;z-index:10000;padding:12px 16px;" +
            "background:#8C1D2D;color:#fff;text-align:center;font:500 14px Poppins,sans-serif;";
        bar.textContent = OFFLINE;
        document.body.appendChild(bar);
    }

    // Hasil: { ok: true, ...data } atau { ok: false, status, error, field }
    function read(xhr) {
        var data = null;
        try { data = JSON.parse(xhr.responseText); } catch (e) { /* bukan dari backend */ }
        if (!data || typeof data !== "object") {
            showOffline();
            return { ok: false, status: 0, error: OFFLINE };
        }
        data.ok = xhr.status >= 200 && xhr.status < 300;
        data.status = xhr.status;
        return data;
    }

    // Sinkron: halaman Sweetiis menghitung tampilannya langsung saat dimuat
    function request(method, path, body) {
        var xhr = new XMLHttpRequest();
        try {
            xhr.open(method, "/api" + path, false);
            if (body !== undefined) xhr.setRequestHeader("Content-Type", "application/json");
            xhr.send(body === undefined ? null : JSON.stringify(body));
        } catch (e) { /* tidak terhubung: responseText kosong */ }
        return read(xhr);
    }

    // Unggah foto + data (tidak memblokir halaman). Promise -> hasil seperti request()
    function upload(path, fields, photo) {
        return new Promise(function (resolve) {
            var form = new FormData();
            Object.keys(fields).forEach(function (key) { form.append(key, fields[key]); });
            form.append("photo", photo.blob, "foto");
            var xhr = new XMLHttpRequest();
            xhr.open("POST", "/api" + path);
            xhr.onloadend = function () { resolve(read(xhr)); };
            xhr.send(form);
        });
    }

    // Data yang sama cukup diminta sekali sampai ada perubahan
    function cached(path) {
        if (!cache[path]) {
            var result = request("GET", path);
            if (!result.ok) return result;
            cache[path] = result;
        }
        return cache[path];
    }

    function clear() { cache = {}; }

    // Setelah data berubah: buang salinan lama dan beri tahu tab lain
    function changed(keys) {
        clear();
        keys.forEach(function (key) {
            try { localStorage.setItem(key, String(Date.now())); } catch (e) { /* abaikan */ }
        });
    }

    window.addEventListener("storage", clear);
    window.addEventListener("pageshow", function (e) { if (e.persisted) clear(); });

    return { request: request, upload: upload, cached: cached, clear: clear, changed: changed };
})();

(function (global) {
    "use strict";

    var Api = global.SweetiisApi;
    var SESSION_KEY = "sweetiisCustomerSession";
    var DRAFT_KEY = "sweetiisCheckoutDraft"; // isian cart.html selama login
    var OWNER_KEY = "sweetiisCheckoutOwner"; // pemilik isian: email, "" = belum login
    var AREA_KEY = "sweetiisCheckoutArea"; // distrik & kelurahan (shipping-area.js)
    var CHECKOUT_LOGIN_URL = "signin.html?next=cart";
    var ORDERS_LOGIN_URL = "signin.html?next=orders";

    // Tujuan setelah login (?next=). Hanya nilai di sini yang dikenali,
    // bukan alamat bebas.
    var NEXT_PAGES = { cart: "cart.html", orders: "order-status.html" };

    // Email yang sedang login, atau "" jika belum login / sesi berakhir
    function currentEmail() {
        var profile = Api.cached("/customer/me").profile;
        return profile ? profile.email : "";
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
            sessionStorage.removeItem(AREA_KEY);
            sessionStorage.removeItem(OWNER_KEY);
        } catch (e) { /* abaikan */ }
    }

    /* ---------------- Login & logout ---------------- */

    // Dipanggil setelah SweetiisAccount.verify() berhasil (server sudah
    // membuat sesinya). false jika sesi tidak terbentuk, mis. cookie diblokir.
    function login(email) {
        Api.clear();
        if (!email || currentEmail() !== String(email).trim().toLowerCase()) return false;
        try {
            localStorage.setItem(SESSION_KEY, JSON.stringify({ email: currentEmail() }));
        } catch (e) { return false; }

        // Isian tetap dipakai hanya oleh pemiliknya, atau oleh pengunjung
        // yang baru saja diminta login dari checkout
        var owner = checkoutOwner();
        if (owner === identity() || (owner === "" && nextKey() === "cart")) claimCheckout();
        else clearCheckout();
        return true;
    }

    function logout() {
        Api.request("POST", "/customer/logout");
        Api.clear();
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
        AREA_KEY: AREA_KEY,
        claimCheckout: claimCheckout,
        ownsCheckout: ownsCheckout,
        clearCheckout: clearCheckout,
        afterLoginUrl: afterLoginUrl,
        withNext: withNext
    };
})(window);
