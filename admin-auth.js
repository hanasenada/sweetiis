/* =========================================================
   SWEETIIS - LOGIN ADMIN

   Password diperiksa di server (bcrypt, kolom admin.password_hash).
   Sesi disimpan di cookie HttpOnly dari server dan berakhir setelah
   8 jam, saat Logout, atau saat password diganti.

   Penjaga halaman di bawah hanya mengarahkan pengunjung ke halaman
   login. Data Admin sendiri dilindungi oleh server.

   Dipakai oleh:
   - signin.html          : <script src="admin-auth.js">
   - admin/*.html (head)  : <script src="../admin-auth.js" data-admin-guard>
     -> halaman Admin hanya bisa dibuka setelah login Admin.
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
    var ADMIN_EMAIL = "admin@sweetiis.example"; // sama dengan ADMIN_EMAIL di backend/.env
    var MIN_PASSWORD_LENGTH = 8;
    var ADMIN_LOGIN_URL = "../signin.html?admin=1";

    var Auth = {
        ADMIN_EMAIL: ADMIN_EMAIL,
        MIN_PASSWORD_LENGTH: MIN_PASSWORD_LENGTH,
        DASHBOARD_URL: "admin/index.html", // dari root situs
        lastError: "" // pesan dari percobaan login terakhir
    };

    Auth.isAdminEmail = function (email) {
        return String(email || "").trim().toLowerCase() === ADMIN_EMAIL;
    };

    Auth.login = function (email, password) {
        var result = Api.request("POST", "/admin/login", { email: email, password: password });
        Api.clear();
        Auth.lastError = result.ok ? "" : result.error;
        return result.ok;
    };

    Auth.logout = function () {
        Api.request("POST", "/admin/logout");
        Api.clear();
    };

    Auth.isLoggedIn = function () {
        return !!Api.cached("/admin/me").admin;
    };

    // Hasil: "" jika berhasil, atau pesan kesalahan
    Auth.changePassword = function (oldPassword, newPassword, confirmPassword) {
        var result = Api.request("POST", "/admin/password", {
            oldPassword: oldPassword, newPassword: newPassword, confirm: confirmPassword
        });
        return result.ok ? "" : result.error;
    };

    global.SweetiisAdminAuth = Auth;

    /* ---------------- Penjaga halaman Admin ---------------- */

    // Toast untuk halaman berikutnya (format sama dengan toast.js)
    function queueToast(title, message, type) {
        try {
            sessionStorage.setItem("sweetiisToast", JSON.stringify({
                title: title, message: message || "", type: type || "success", at: Date.now()
            }));
        } catch (e) { /* abaikan */ }
    }

    function guardAdminPage() {
        var session = Api.cached("/admin/me");
        if (session.admin) return true;
        // Server mati: pemberitahuan tampil di halaman ini, tidak dialihkan
        if (!session.ok) return false;
        queueToast("Login diperlukan", "Silakan login sebagai Admin.", "error");
        location.replace(ADMIN_LOGIN_URL);
        return false;
    }

    // Tautan Logout (href ke signin.html) di halaman Admin:
    // akhiri sesi Admin, lalu kembali ke halaman login Admin.
    // Delegasi di document: tetap berfungsi walau sidebar dibuat ulang
    // oleh admin-shell.js.
    function bindLogoutLinks() {
        document.addEventListener("click", function (e) {
            var link = e.target.closest && e.target.closest('a[href$="signin.html"]');
            if (!link) return;
            e.preventDefault();
            Auth.logout();
            queueToast("Logout berhasil", "Sesi Admin telah diakhiri.");
            location.href = ADMIN_LOGIN_URL;
        });
    }

    var script = document.currentScript;
    if (script && script.hasAttribute("data-admin-guard") && guardAdminPage()) bindLogoutLinks();
})(window);
