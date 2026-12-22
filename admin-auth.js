/* =========================================================
   SWEETIIS - LOGIN ADMIN (TERHUBUNG KE BACKEND)

   - Login, logout, dan ganti password diperiksa di server
     (POST /api/auth/admin/login, /api/auth/logout, /api/admin/password)
     lewat api-client.js. Tidak ada password, hash, maupun email Admin
     di file ini.
   - Session Admin = cookie HttpOnly dari server (berlaku 8 jam).
     Data demo lama ("sweetiisAdminSession", "sweetiisAdminCredential"
     di localStorage) tidak dibaca dan tidak dihapus.
   - Halaman admin/*.html sudah dijaga SERVER (backend/routes/frontend.py):
     tanpa session Admin, halaman tidak dikirim sama sekali. Penjaga di
     file ini hanya menangani session yang berakhir SELAMA halaman
     terbuka (401), login peran lain di tab lain, dan tombol Back.
   - Setiap endpoint /api/admin/* tetap diperiksa sendiri oleh server.

   Dipakai oleh:
   - signin.html          : <script src="api-client.js"> lalu admin-auth.js
   - admin/*.html (head)  : <script src="../api-client.js"></script>
                            <script src="../admin-auth.js" data-admin-guard>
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
    var MIN_PASSWORD_LENGTH = 12; // sama dengan backend (validate_admin_password)
    var script = document.currentScript;
    var guarded = !!(script && script.hasAttribute("data-admin-guard"));

    // Pintu masuk / login Admin (backend/routes/frontend.py). Alamat lama
    // signin.html?admin=1 tetap berfungsi.
    var LOGIN_URL = "/admin";

    var state = { known: false, loggedIn: false, admin: null };

    function apply(session) {
        var admin = !!(session && session.authenticated && session.role === "admin" && session.user);
        state = { known: true, loggedIn: admin, admin: admin ? session.user : null,
                  role: session && session.authenticated ? session.role : null };
        return state;
    }

    function ready(refresh) {
        return Api.session(!!refresh).then(function (s) {
            return s.ok ? apply(s) : state;
        });
    }

    function isLoggedIn() { return state.loggedIn; }

    // Nama & email Admin yang login (dari server) untuk tampilan, atau null
    function current() {
        return state.admin ? { nama: state.admin.nama, email: state.admin.email } : null;
    }

    function login(email, password) {
        return Api.login("admin", email, password).then(function (res) {
            if (res.ok && res.data) apply({ authenticated: true, role: res.data.role, user: res.data.user });
            return res;
        });
    }

    function logout() {
        return Api.logout().then(function (res) {
            apply(null);
            return res;
        });
    }

    // Hasil: Promise { ok, error, field }
    function changePassword(oldPassword, newPassword, confirmPassword) {
        oldPassword = String(oldPassword || "");
        newPassword = String(newPassword || "");
        confirmPassword = String(confirmPassword || "");
        function fail(error, field) { return Promise.resolve({ ok: false, error: error, field: field }); }
        if (!oldPassword) return fail("Password saat ini wajib diisi.", "password_lama");
        if (newPassword.length < MIN_PASSWORD_LENGTH) {
            return fail("Password Admin minimal " + MIN_PASSWORD_LENGTH + " karakter.", "password_baru");
        }
        if (newPassword !== confirmPassword) return fail("Konfirmasi password tidak sama.", "konfirmasi");
        if (newPassword === oldPassword) return fail("Password baru harus berbeda dari password saat ini.", "password_baru");

        return Api.post("/api/admin/password", {
            password_lama: oldPassword, password_baru: newPassword, konfirmasi: confirmPassword
        }).then(function (res) {
            if (res.ok) {
                Api.sessionChanged("password");
                return { ok: true, message: res.message };
            }
            var errors = res.errors || {};
            var field = ["password_lama", "password_baru", "konfirmasi"].filter(function (k) { return errors[k]; })[0] || null;
            return { ok: false, error: field ? errors[field] : res.message, field: field, status: res.status };
        });
    }

    /* ---------------- Penjaga halaman Admin ---------------- */

    var leaving = false;

    function toLogin(reason) {
        if (leaving) return;
        leaving = true;
        location.replace(LOGIN_URL + "?alasan=" + encodeURIComponent(reason));
    }

    function check() {
        return ready(true).then(function (s) {
            if (!s.known) return; // server tidak terjangkau: jangan dialihkan
            if (!s.loggedIn) toLogin(s.role === "customer" ? "customer" : "sesi");
        });
    }

    // Toast untuk halaman berikutnya (format sama dengan toast.js)
    function queueToast(title, message, type) {
        try {
            sessionStorage.setItem("sweetiisToast", JSON.stringify({
                title: title, message: message || "", type: type || "success", at: Date.now()
            }));
        } catch (e) { /* abaikan */ }
    }

    // Tautan Logout (href /admin/logout; href lama signin.html tetap dikenali)
    // di halaman Admin. Delegasi di document: tetap berfungsi walau sidebar
    // dibuat ulang oleh admin-shell.js. Jika file ini gagal dimuat, tautan
    // membuka halaman konfirmasi server /admin/logout (form POST + CSRF).
    var LOGOUT_LINKS = 'a[href="/admin/logout"], a[href$="signin.html"]';

    function bindLogoutLinks() {
        document.addEventListener("click", function (e) {
            var link = e.target.closest && e.target.closest(LOGOUT_LINKS);
            if (!link) return;
            e.preventDefault();
            logout().then(function (res) {
                if (!res.ok) {
                    // Session di server belum berakhir: tetap di halaman ini
                    if (global.SweetiisToast) global.SweetiisToast.show("Logout gagal", res.message || "Coba lagi.", "error");
                    else alert("Logout gagal\n" + (res.message || "Coba lagi."));
                    return;
                }
                queueToast("Logout berhasil", "Sesi Admin telah diakhiri.");
                leaving = true;
                location.href = LOGIN_URL;
            });
        });
    }

    if (guarded) {
        global.addEventListener("sweetiis:unauthorized", function () { toLogin("sesi"); });
        // 403 dari endpoint Admin: browser ini sekarang login sebagai peran lain
        global.addEventListener("sweetiis:forbidden", check);
        global.addEventListener("sweetiis:session-changed", check);
        global.addEventListener("pageshow", function (event) { if (event.persisted) check(); });
        if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", bindLogoutLinks);
        else bindLogoutLinks();
        check();
    }

    global.SweetiisAdminAuth = {
        MIN_PASSWORD_LENGTH: MIN_PASSWORD_LENGTH,
        DASHBOARD_URL: "admin/index.html", // dari root situs
        ready: ready,
        isLoggedIn: isLoggedIn,
        current: current,
        login: login,
        logout: logout,
        changePassword: changePassword
    };
})(window);
