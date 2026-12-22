/* =========================================================
   SWEETIIS - AKUN CUSTOMER (TERHUBUNG KE BACKEND)

   Akun disimpan di PostgreSQL (tabel customer) lewat API backend:
     POST  /api/auth/customer/register   daftar akun
     GET   /api/customer/profil          profil yang sedang login
     PATCH /api/customer/profil          ubah profil yang sedang login

   Validasi di sini hanya pemeriksaan awal (pesan cepat di browser);
   validasi utama tetap di backend (backend/utils/validators.py, aturan
   dan pesan yang sama). Data demo lama "sweetiisCustomers" di
   localStorage tidak dibaca dan tidak dihapus.

   API:
     SweetiisAccount.validateName(nama)      -> "" atau pesan error
     SweetiisAccount.validatePhone(nomor)    -> "" atau pesan error
     SweetiisAccount.validateAddress(alamat) -> "" atau pesan error
     SweetiisAccount.register(data)          -> Promise { ok, error, field, errors }
     SweetiisAccount.current()               -> profil Customer yang login (dari server), atau null
     SweetiisAccount.updateAddress(alamat)   -> Promise { ok, error, profile }
     SweetiisAccount.updateProfile(data)     -> Promise { ok, error, field, errors, profile }
   Profil tidak pernah memuat password atau hash password.

   Wajib dimuat SETELAH api-client.js dan customer-session.js.
========================================================= */

(function (global) {
    "use strict";

    var GENDERS = ["Laki-laki", "Perempuan"];
    var MIN_PASSWORD_LENGTH = 8;
    var MAX_PASSWORD_LENGTH = 128;

    /* ---------------- Validasi awal (sama dengan backend) ---------------- */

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

    /* ---------------- Hasil dari server ---------------- */

    function fail(error, field, errors) { return { ok: false, error: error, field: field || null, errors: errors || {} }; }

    // Kolom pertama yang ditolak server (urutan formulir), untuk fokus
    function firstField(errors, order) {
        for (var i = 0; i < order.length; i++) if (errors && errors[order[i]]) return order[i];
        return null;
    }

    function serverFail(res, order) {
        var field = firstField(res.errors, order);
        return fail(field ? res.errors[field] : res.message, field, res.errors);
    }

    /* ---------------- Registrasi ---------------- */

    var REGISTER_ORDER = ["nama", "email", "no_telepon", "jenis_kelamin", "password", "confirm"];

    function register(data) {
        var error;
        if ((error = validateName(data.nama))) return Promise.resolve(fail(error, "nama"));

        var email = normalizeEmail(data.email);
        if (!email) return Promise.resolve(fail("Email wajib diisi.", "email"));
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 150) {
            return Promise.resolve(fail("Format email tidak valid.", "email"));
        }
        if ((error = validatePhone(data.no_telepon))) return Promise.resolve(fail(error, "no_telepon"));
        if (GENDERS.indexOf(data.jenis_kelamin) === -1) return Promise.resolve(fail("Pilih jenis kelamin.", "jenis_kelamin"));

        var password = String(data.password || "");
        if (!password) return Promise.resolve(fail("Password wajib diisi.", "password"));
        if (password.length < MIN_PASSWORD_LENGTH) {
            return Promise.resolve(fail("Password minimal " + MIN_PASSWORD_LENGTH + " karakter.", "password"));
        }
        if (password.length > MAX_PASSWORD_LENGTH) {
            return Promise.resolve(fail("Password maksimal " + MAX_PASSWORD_LENGTH + " karakter.", "password"));
        }
        if (password !== String(data.confirm || "")) return Promise.resolve(fail("Konfirmasi password tidak sama.", "confirm"));

        return global.SweetiisApi.post("/api/auth/customer/register", {
            nama: clean(data.nama),
            email: email,
            no_telepon: clean(data.no_telepon),
            jenis_kelamin: data.jenis_kelamin,
            password: password,
            confirm: String(data.confirm || "")
        }).then(function (res) {
            if (!res.ok) return serverFail(res, REGISTER_ORDER);
            return { ok: true, profile: res.data, message: res.message };
        });
    }

    /* ---------------- Profil Customer yang login ---------------- */

    function current() {
        var Customer = global.SweetiisCustomer;
        return Customer ? Customer.profile() : null;
    }

    var PROFILE_ORDER = ["nama", "no_telepon", "jenis_kelamin", "alamat"];

    // Hanya profil akun yang sedang login (pemilik ditentukan session di
    // server). Pesanan lama tidak berubah karena datanya disalin ke pesanan.
    function updateProfile(data) {
        return global.SweetiisApi.patch("/api/customer/profil", data).then(function (res) {
            if (res.status === 401) return fail("Sesi login berakhir. Silakan login kembali sebagai Customer.");
            if (res.status === 403 && !res.errors.csrf) return fail("Silakan login dengan akun Customer terlebih dahulu.");
            if (!res.ok) return serverFail(res, PROFILE_ORDER);
            if (global.SweetiisCustomer) global.SweetiisCustomer.setProfile(res.data);
            return { ok: true, profile: res.data, message: res.message };
        });
    }

    function updateAddress(address) {
        var error = validateAddress(address);
        if (error) return Promise.resolve(fail(error, "alamat"));
        return updateProfile({ alamat: clean(address) });
    }

    global.SweetiisAccount = {
        GENDERS: GENDERS,
        MIN_PASSWORD_LENGTH: MIN_PASSWORD_LENGTH,
        validateName: validateName,
        validatePhone: validatePhone,
        validateAddress: validateAddress,
        register: register,
        current: current,
        updateAddress: updateAddress,
        updateProfile: updateProfile
    };
})(window);
