/* =========================================================
   SWEETIIS - SESI CUSTOMER (TERHUBUNG KE BACKEND)

   Status login SELALU berasal dari server (GET /api/auth/me lewat
   api-client.js), bukan dari localStorage. Data demo lama
   ("sweetiisCustomerSession" di localStorage) tidak dibaca dan tidak
   dihapus.

   Wajib dimuat SETELAH api-client.js.

   - ready(refresh)  -> Promise status { known, loggedIn, email, profile }.
                        Halaman yang bergantung pada login menunggu ini.
   - isLoggedIn(), currentEmail(), profile() -> status terakhir yang
     diterima dari server (sinkron; false/"" sebelum ready() selesai).
   - login(email, password) -> Promise hasil SweetiisApi (ok, message, ...).
   - logout() -> Promise.
   - Setiap perubahan status memancarkan event
     "sweetiis:customer-session" di window (detail = status).
   - Satu peran per browser: jika yang login Admin, Customer dianggap
     belum login.
   - Isian pengiriman di cart.html (sessionStorage) ditandai dengan
     pemiliknya dan dibuang saat logout atau saat akun berganti.

   Dipakai oleh: signin.html, register.html, cart.html,
   checkout-order.js, profile.html, customer-orders.js, success.html.
========================================================= */

(function (global) {
    "use strict";

    var Api = global.SweetiisApi;
    var DRAFT_KEY = "sweetiisCheckoutDraft"; // isian cart.html selama login
    var OWNER_KEY = "sweetiisCheckoutOwner"; // pemilik isian: email, "" = belum login
    var CHECKOUT_LOGIN_URL = "signin.html?next=cart";
    var ORDERS_LOGIN_URL = "signin.html?next=orders";
    var EVENT = "sweetiis:customer-session";

    // Tujuan setelah login (?next=). Hanya nilai di sini yang dikenali,
    // bukan alamat bebas.
    var NEXT_PAGES = { cart: "cart.html", orders: "order-status.html" };

    var state = { known: false, loggedIn: false, email: "", profile: null, role: null };
    var pending = null;

    function copy(obj) {
        var out = {};
        for (var k in obj) if (Object.prototype.hasOwnProperty.call(obj, k)) out[k] = obj[k];
        return out;
    }

    function snapshot() {
        var s = copy(state);
        s.profile = state.profile ? copy(state.profile) : null;
        return s;
    }

    function apply(session) {
        var before = state.known + "|" + state.email + "|" + JSON.stringify(state.profile);
        var customer = !!(session && session.authenticated && session.role === "customer" && session.user);
        state = {
            known: true,
            loggedIn: customer,
            email: customer ? String(session.user.email || "") : "",
            profile: customer ? copy(session.user) : null,
            role: session && session.authenticated ? session.role : null
        };
        var after = state.known + "|" + state.email + "|" + JSON.stringify(state.profile);
        if (before !== after) {
            try { global.dispatchEvent(new CustomEvent(EVENT, { detail: snapshot() })); } catch (e) { /* abaikan */ }
        }
        return snapshot();
    }

    function ready(refresh) {
        if (!Api) return Promise.resolve(apply(null));
        if (!refresh && pending) return pending;
        pending = Api.session(!!refresh).then(function (s) {
            if (!s.ok) {
                // Server tidak terjangkau: status tidak diketahui, coba lagi nanti
                pending = null;
                return snapshot();
            }
            return apply(s);
        });
        return pending;
    }

    function currentEmail() { return state.loggedIn ? state.email : ""; }
    function isLoggedIn() { return state.loggedIn; }
    function profile() { return state.profile ? copy(state.profile) : null; }

    // Profil baru dari respons server (mis. setelah alamat diubah)
    function setProfile(user) {
        if (!state.loggedIn || !user) return;
        apply({ authenticated: true, role: "customer", user: user });
        if (Api && Api.sessionChanged) Api.sessionChanged("profil");
        pending = Promise.resolve(snapshot());
    }

    /* ---------------- Privasi isian pengiriman ---------------- */

    function identity() {
        return currentEmail().trim().toLowerCase();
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

    function login(email, password) {
        var owner = checkoutOwner();
        return Api.login("customer", email, password).then(function (res) {
            if (res.ok && res.data) {
                apply({ authenticated: true, role: res.data.role, user: res.data.user });
                pending = Promise.resolve(snapshot());
                // Isian tetap dipakai hanya oleh pemiliknya, atau oleh pengunjung
                // yang baru saja diminta login dari checkout
                if (owner === identity() || (owner === "" && nextKey() === "cart")) claimCheckout();
                else clearCheckout();
            }
            return res;
        });
    }

    function logout() {
        clearCheckout();
        return Api.logout().then(function (res) {
            apply(null);
            pending = Promise.resolve(snapshot());
            return res;
        });
    }

    // Session berakhir (401) atau berubah di tab lain: baca ulang dari server
    global.addEventListener("sweetiis:unauthorized", function () {
        apply(null);
        pending = null;
    });
    global.addEventListener("sweetiis:session-changed", function () { ready(true); });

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
        EVENT: EVENT,
        ready: ready,
        currentEmail: currentEmail,
        isLoggedIn: isLoggedIn,
        profile: profile,
        setProfile: setProfile,
        login: login,
        logout: logout,
        DRAFT_KEY: DRAFT_KEY,
        claimCheckout: claimCheckout,
        ownsCheckout: ownsCheckout,
        clearCheckout: clearCheckout,
        afterLoginUrl: afterLoginUrl,
        withNext: withNext
    };

    ready();
})(window);
