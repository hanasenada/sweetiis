/* =========================================================
   SWEETIIS - LOGIN ADMIN (MODE DEMO, TANPA BACKEND)

   Website belum terhubung ke backend/PostgreSQL, sehingga login
   Admin diperiksa di browser:
   - Password TIDAK disimpan sebagai teks biasa; yang disimpan hanya
     hash SHA-256 dengan salt.
   - Password default demo hanya tercatat di dokumentasi proyek,
     bukan di kode ini.
   - Jika password diganti (admin/password.html), hash baru dengan
     salt acak disimpan di localStorage "sweetiisAdminCredential".
   - Reset ke password default: hapus key "sweetiisAdminCredential"
     (DevTools > Application > Local Storage). Data lain tidak
     terpengaruh.
   - Sesi Admin disimpan di "sweetiisAdminSession" dan berakhir
     otomatis setelah 8 jam atau saat Logout.

   Catatan: autentikasi di sisi browser hanya untuk demo. Untuk
   produksi, verifikasi password wajib dilakukan di server (mis.
   bcrypt terhadap kolom admin.password_hash di PostgreSQL).

   Dipakai oleh:
   - signin.html          : <script src="admin-auth.js">
   - admin/*.html (head)  : <script src="../admin-auth.js" data-admin-guard>
     -> halaman Admin hanya bisa dibuka setelah login Admin.
========================================================= */

(function (global) {
    "use strict";

    var ADMIN_EMAIL = "admin@sweetiis.example"; // sama dengan data admin di database
    var DEFAULT_CREDENTIAL = {
        salt: "sweetiis-admin-demo",
        hash: "e25ca5e74972b599d43a0b9f9a50104d11b4f08fd06a564829668b1ee45d2af2"
    };
    var CREDENTIAL_KEY = "sweetiisAdminCredential";
    var SESSION_KEY = "sweetiisAdminSession";
    var SESSION_HOURS = 8;
    var MIN_PASSWORD_LENGTH = 8;

    /* ---------------- SHA-256 (tanpa library) ---------------- */

    var K = [], H0 = [];
    (function initConstants() {
        var primes = [], candidate = 2;
        while (primes.length < 64) {
            var isPrime = true;
            for (var i = 0; i < primes.length && primes[i] * primes[i] <= candidate; i++) {
                if (candidate % primes[i] === 0) { isPrime = false; break; }
            }
            if (isPrime) primes.push(candidate);
            candidate++;
        }
        function frac(x) { return ((x - Math.floor(x)) * 4294967296) | 0; }
        for (var j = 0; j < 64; j++) {
            if (j < 8) H0[j] = frac(Math.pow(primes[j], 1 / 2));
            K[j] = frac(Math.pow(primes[j], 1 / 3));
        }
    })();

    function sha256(text) {
        var bytes = unescape(encodeURIComponent(String(text))); // UTF-8
        var length = bytes.length;
        var totalWords = (((length + 8) >> 6) + 1) * 16;
        var words = [];
        var i;
        for (i = 0; i < totalWords; i++) words[i] = 0;
        for (i = 0; i < length; i++) words[i >> 2] |= bytes.charCodeAt(i) << (24 - (i % 4) * 8);
        words[length >> 2] |= 0x80 << (24 - (length % 4) * 8);
        words[totalWords - 1] = length * 8;

        var h = H0.slice();
        var w = new Array(64);
        for (var block = 0; block < totalWords; block += 16) {
            var a = h[0], b = h[1], c = h[2], d = h[3], e = h[4], f = h[5], g = h[6], hh = h[7];
            for (var t = 0; t < 64; t++) {
                if (t < 16) {
                    w[t] = words[block + t] | 0;
                } else {
                    var x = w[t - 15], y = w[t - 2];
                    var s0 = ((x >>> 7) | (x << 25)) ^ ((x >>> 18) | (x << 14)) ^ (x >>> 3);
                    var s1 = ((y >>> 17) | (y << 15)) ^ ((y >>> 19) | (y << 13)) ^ (y >>> 10);
                    w[t] = (w[t - 16] + s0 + w[t - 7] + s1) | 0;
                }
                var S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
                var ch = (e & f) ^ (~e & g);
                var t1 = (hh + S1 + ch + K[t] + w[t]) | 0;
                var S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
                var maj = (a & b) ^ (a & c) ^ (b & c);
                var t2 = (S0 + maj) | 0;
                hh = g; g = f; f = e; e = (d + t1) | 0;
                d = c; c = b; b = a; a = (t1 + t2) | 0;
            }
            h[0] = (h[0] + a) | 0; h[1] = (h[1] + b) | 0; h[2] = (h[2] + c) | 0; h[3] = (h[3] + d) | 0;
            h[4] = (h[4] + e) | 0; h[5] = (h[5] + f) | 0; h[6] = (h[6] + g) | 0; h[7] = (h[7] + hh) | 0;
        }

        var hex = "";
        for (i = 0; i < 8; i++) hex += ("00000000" + (h[i] >>> 0).toString(16)).slice(-8);
        return hex;
    }

    /* ---------------- Kredensial & sesi ---------------- */

    function hashPassword(salt, password) {
        return sha256(salt + ":" + password);
    }

    function randomSalt() {
        var bytes = new Uint8Array(16);
        if (global.crypto && global.crypto.getRandomValues) global.crypto.getRandomValues(bytes);
        else for (var i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
        var out = "";
        for (var j = 0; j < bytes.length; j++) out += ("0" + bytes[j].toString(16)).slice(-2);
        return out;
    }

    function readJSON(key) {
        try { return JSON.parse(localStorage.getItem(key)); } catch (e) { return null; }
    }

    function currentCredential() {
        var stored = readJSON(CREDENTIAL_KEY);
        if (stored && typeof stored.salt === "string" && /^[0-9a-f]{64}$/.test(stored.hash || "")) return stored;
        return DEFAULT_CREDENTIAL;
    }

    function normalizeEmail(email) {
        return String(email || "").trim().toLowerCase();
    }

    function isAdminEmail(email) {
        return normalizeEmail(email) === ADMIN_EMAIL;
    }

    function checkPassword(password) {
        var cred = currentCredential();
        return hashPassword(cred.salt, String(password || "")) === cred.hash;
    }

    function login(email, password) {
        if (!isAdminEmail(email) || !checkPassword(password)) return false;
        try {
            localStorage.setItem(SESSION_KEY, JSON.stringify({
                email: ADMIN_EMAIL,
                expires: Date.now() + SESSION_HOURS * 3600 * 1000
            }));
        } catch (e) { return false; }
        return true;
    }

    function isLoggedIn() {
        var session = readJSON(SESSION_KEY);
        return !!session && session.email === ADMIN_EMAIL && Number(session.expires) > Date.now();
    }

    function logout() {
        try { localStorage.removeItem(SESSION_KEY); } catch (e) { /* abaikan */ }
    }

    // Hasil: "" jika berhasil, atau pesan kesalahan
    function changePassword(oldPassword, newPassword, confirmPassword) {
        if (!isLoggedIn()) return "Sesi Admin berakhir. Silakan login kembali.";
        if (!checkPassword(oldPassword)) return "Password saat ini salah.";
        newPassword = String(newPassword || "");
        if (newPassword.length < MIN_PASSWORD_LENGTH) return "Password baru minimal " + MIN_PASSWORD_LENGTH + " karakter.";
        if (newPassword !== String(confirmPassword || "")) return "Konfirmasi password tidak sama.";
        if (newPassword === String(oldPassword)) return "Password baru harus berbeda dari password saat ini.";
        var salt = randomSalt();
        try {
            localStorage.setItem(CREDENTIAL_KEY, JSON.stringify({
                salt: salt,
                hash: hashPassword(salt, newPassword),
                updatedAt: new Date().toISOString()
            }));
        } catch (e) { return "Password gagal disimpan."; }
        return "";
    }

    /* ---------------- Penjaga halaman Admin ---------------- */

    var ADMIN_LOGIN_URL = "../signin.html?admin=1";

    // Toast untuk halaman berikutnya (format sama dengan toast.js)
    function queueToast(title, message, type) {
        try {
            sessionStorage.setItem("sweetiisToast", JSON.stringify({
                title: title, message: message || "", type: type || "success", at: Date.now()
            }));
        } catch (e) { /* abaikan */ }
    }

    function guardAdminPage() {
        if (isLoggedIn()) return true;
        var hadSession = !!readJSON(SESSION_KEY);
        logout(); // bersihkan sesi kedaluwarsa
        if (hadSession) queueToast("Sesi Admin berakhir", "Silakan login kembali.", "error");
        else queueToast("Akses ditolak", "Silakan login sebagai Admin terlebih dahulu.", "error");
        location.replace(ADMIN_LOGIN_URL);
        return false;
    }

    // Tautan Logout (href ke signin.html) di halaman Admin:
    // hapus sesi Admin, lalu kembali ke halaman login Admin.
    // Delegasi di document: tetap berfungsi walau sidebar dibuat ulang
    // oleh admin-shell.js.
    function bindLogoutLinks() {
        document.addEventListener("click", function (e) {
            var link = e.target.closest && e.target.closest('a[href$="signin.html"]');
            if (!link) return;
            e.preventDefault();
            logout();
            queueToast("Logout berhasil", "Sesi Admin telah diakhiri.");
            location.href = ADMIN_LOGIN_URL;
        });
    }

    global.SweetiisAdminAuth = {
        ADMIN_EMAIL: ADMIN_EMAIL,
        MIN_PASSWORD_LENGTH: MIN_PASSWORD_LENGTH,
        sha256: sha256,
        isAdminEmail: isAdminEmail,
        login: login,
        logout: logout,
        isLoggedIn: isLoggedIn,
        changePassword: changePassword,
        DASHBOARD_URL: "admin/index.html", // dari root situs
        isDefaultPassword: function () { return currentCredential() === DEFAULT_CREDENTIAL; }
    };

    var script = document.currentScript;
    if (script && script.hasAttribute("data-admin-guard")) {
        if (guardAdminPage()) {
            if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", bindLogoutLinks);
            else bindLogoutLinks();
        }
    }
})(window);
