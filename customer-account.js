/* =========================================================
   SWEETIIS - AKUN CUSTOMER (MODE DEMO, TANPA BACKEND)

   Data akun disimpan di localStorage "sweetiisCustomers" browser
   ini, BUKAN di PostgreSQL. Nama field mengikuti tabel customer
   (database/02_create_tables.sql): nama, email, no_telepon, alamat.
   jenis_kelamin belum ada di tabel tersebut; backend perlu menambah
   kolomnya sebelum data ini dapat dipindahkan.

   - Password tidak disimpan sebagai teks: yang disimpan hanya hash
     SHA-256 dengan salt acak (fungsi sha256 dari admin-auth.js).
     Untuk produksi, hash dan pemeriksaan password wajib di server
     (mis. bcrypt pada kolom password_hash).
   - Email unik (tanpa membedakan huruf besar/kecil).
   - Sesi login tetap di customer-session.js; file ini hanya data akun.

   API:
     SweetiisAccount.validateName(nama)      -> "" atau pesan error
     SweetiisAccount.validatePhone(nomor)    -> "" atau pesan error
     SweetiisAccount.validateAddress(alamat) -> "" atau pesan error
     SweetiisAccount.register(data)          -> { ok, error, field }
     SweetiisAccount.verify(email, password) -> profil, atau null
     SweetiisAccount.current()               -> profil Customer yang login, atau null
     SweetiisAccount.updateAddress(alamat)   -> { ok, error, profile }
   Profil tidak pernah memuat hash password.

   register() dan verify() memerlukan admin-auth.js (sha256).
   Wajib dimuat SETELAH customer-session.js.
========================================================= */

(function (global) {
    "use strict";

    var STORAGE_KEY = "sweetiisCustomers";
    var GENDERS = ["Laki-laki", "Perempuan"];
    var MIN_PASSWORD_LENGTH = 8;

    /* ---------------- Validasi ---------------- */

    function clean(value) {
        return String(value == null ? "" : value).trim();
    }

    // Huruf (termasuk huruf beraksen), spasi, titik, tanda hubung, apostrof
    function validateName(value) {
        var name = clean(value);
        if (!name) return "Nama lengkap wajib diisi.";
        if (/\d/.test(name)) return "Nama tidak boleh mengandung angka.";
        if (!/^\p{L}[\p{L}\p{M} .'’-]*$/u.test(name)) {
            return "Nama hanya boleh berisi huruf, spasi, titik, tanda hubung (-), atau apostrof (').";
        }
        if (name.length > 100) return "Nama maksimal 100 karakter.";
        return "";
    }

    // Disimpan sebagai teks agar angka 0 di depan tidak hilang
    function validatePhone(value) {
        var phone = clean(value);
        if (!phone) return "Nomor HP wajib diisi.";
        if (/\D/.test(phone)) return "Nomor HP hanya boleh berisi angka.";
        if (phone.length < 8 || phone.length > 15) return "Nomor HP harus terdiri dari 8–15 angka.";
        return "";
    }

    function validateAddress(value) {
        var address = clean(value);
        if (!address) return "Alamat tidak boleh kosong.";
        if (address.length > 300) return "Alamat maksimal 300 karakter.";
        return "";
    }

    function normalizeEmail(email) {
        return clean(email).toLowerCase();
    }

    /* ---------------- Penyimpanan ---------------- */

    function readAll() {
        try {
            var list = JSON.parse(localStorage.getItem(STORAGE_KEY));
            return Array.isArray(list) ? list : [];
        } catch (e) { return []; }
    }

    function writeAll(list) {
        try {
            localStorage.setItem(STORAGE_KEY, JSON.stringify(list));
            return true;
        } catch (e) { return false; }
    }

    function find(list, email) {
        email = normalizeEmail(email);
        for (var i = 0; i < list.length; i++) {
            if (list[i] && list[i].email === email) return list[i];
        }
        return null;
    }

    // Data yang boleh dipakai halaman (tanpa hash password)
    function profileOf(account) {
        return account ? {
            nama: account.nama,
            email: account.email,
            no_telepon: account.no_telepon,
            jenis_kelamin: account.jenis_kelamin,
            alamat: account.alamat || ""
        } : null;
    }

    function hashPassword(salt, password) {
        return global.SweetiisAdminAuth.sha256(salt + ":" + password);
    }

    function randomSalt() {
        var bytes = new Uint8Array(16);
        global.crypto.getRandomValues(bytes);
        return Array.prototype.map.call(bytes, function (b) { return (b < 16 ? "0" : "") + b.toString(16); }).join("");
    }

    /* ---------------- Registrasi & login ---------------- */

    function fail(error, field) { return { ok: false, error: error, field: field }; }

    function register(data) {
        var error;
        if ((error = validateName(data.nama))) return fail(error, "nama");

        var email = normalizeEmail(data.email);
        if (!email) return fail("Email wajib diisi.", "email");
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 150) return fail("Format email tidak valid.", "email");
        if (global.SweetiisAdminAuth && global.SweetiisAdminAuth.isAdminEmail(email)) {
            return fail("Email ini tidak dapat dipakai untuk akun Customer.", "email");
        }

        if ((error = validatePhone(data.no_telepon))) return fail(error, "no_telepon");
        if (GENDERS.indexOf(data.jenis_kelamin) === -1) return fail("Pilih jenis kelamin.", "jenis_kelamin");

        var password = String(data.password || "");
        if (!password) return fail("Password wajib diisi.", "password");
        if (password.length < MIN_PASSWORD_LENGTH) return fail("Password minimal " + MIN_PASSWORD_LENGTH + " karakter.", "password");
        if (password !== String(data.confirm || "")) return fail("Konfirmasi password tidak sama.", "confirm");

        if (!global.SweetiisAdminAuth || !global.crypto || !global.crypto.getRandomValues) {
            return fail("Pendaftaran tidak dapat diproses di browser ini. Muat ulang halaman.");
        }

        var list = readAll();
        if (find(list, email)) return fail("Email sudah terdaftar. Silakan login.", "email");

        var salt = randomSalt();
        var now = new Date().toISOString();
        list.push({
            email: email,
            nama: clean(data.nama),
            no_telepon: clean(data.no_telepon),
            jenis_kelamin: data.jenis_kelamin,
            alamat: "",
            password: { salt: salt, hash: hashPassword(salt, password) },
            createdAt: now,
            updatedAt: now
        });
        if (!writeAll(list)) return fail("Akun gagal disimpan. Pastikan penyimpanan browser aktif.");
        return { ok: true, profile: profileOf(find(list, email)) };
    }

    // Profil jika email dan password cocok, selain itu null
    function verify(email, password) {
        var account = find(readAll(), email);
        if (!account || !account.password || !global.SweetiisAdminAuth) return null;
        return hashPassword(account.password.salt, String(password || "")) === account.password.hash
            ? profileOf(account) : null;
    }

    /* ---------------- Profil Customer yang login ---------------- */

    function current() {
        var Customer = global.SweetiisCustomer;
        var email = Customer ? Customer.currentEmail() : "";
        return email ? profileOf(find(readAll(), email)) : null;
    }

    // Hanya alamat akun yang sedang login. Pesanan lama tidak berubah
    // karena alamatnya disalin ke pesanan saat checkout.
    function updateAddress(address) {
        var error = validateAddress(address);
        if (error) return { ok: false, error: error };
        var Customer = global.SweetiisCustomer;
        var email = Customer ? Customer.currentEmail() : "";
        var list = readAll();
        var account = email ? find(list, email) : null;
        if (!account) return { ok: false, error: "Silakan login dengan akun Customer terlebih dahulu." };
        account.alamat = clean(address);
        account.updatedAt = new Date().toISOString();
        if (!writeAll(list)) return { ok: false, error: "Alamat gagal disimpan. Pastikan penyimpanan browser aktif." };
        return { ok: true, profile: profileOf(account) };
    }

    global.SweetiisAccount = {
        STORAGE_KEY: STORAGE_KEY,
        GENDERS: GENDERS,
        MIN_PASSWORD_LENGTH: MIN_PASSWORD_LENGTH,
        validateName: validateName,
        validatePhone: validatePhone,
        validateAddress: validateAddress,
        register: register,
        verify: verify,
        current: current,
        updateAddress: updateAddress
    };
})(window);
