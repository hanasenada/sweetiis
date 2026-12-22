/* =========================================================
   SWEETIIS - AKUN CUSTOMER

   Data akun disimpan di PostgreSQL (tabel customer) lewat backend.
   Password di-hash di server dengan bcrypt dan tidak pernah dikirim
   kembali ke browser. Sesi login ada di customer-session.js.

   API:
     SweetiisAccount.validateName(nama)      -> "" atau pesan error
     SweetiisAccount.validatePhone(nomor)    -> "" atau pesan error
     SweetiisAccount.validateAddress(alamat) -> "" atau pesan error
     SweetiisAccount.register(data)          -> { ok, error, field }
     SweetiisAccount.verify(email, password) -> profil, atau null
                                                (pesan di lastError)
     SweetiisAccount.current()               -> profil Customer yang login, atau null
     SweetiisAccount.updateAddress(alamat)   -> { ok, error, profile }

   Validasi di sini agar pesan langsung tampil saat mengetik; server
   memeriksa ulang dengan aturan yang sama (backend/src/validate.js).

   Wajib dimuat SETELAH customer-session.js.
========================================================= */

(function (global) {
    "use strict";

    var Api = global.SweetiisApi;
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

    /* ---------------- Akun ---------------- */

    function register(data) {
        return Api.request("POST", "/customer/register", data);
    }

    // Memeriksa email dan password sekaligus membuat sesi di server
    function verify(email, password) {
        var result = Api.request("POST", "/customer/login", { email: email, password: password });
        Api.clear();
        global.SweetiisAccount.lastError = result.ok ? "" : result.error;
        return result.ok ? result.profile : null;
    }

    function current() {
        return Api.cached("/customer/me").profile || null;
    }

    // Pesanan lama tidak berubah karena alamatnya disalin ke pesanan
    // saat checkout.
    function updateAddress(address) {
        var error = validateAddress(address);
        if (error) return { ok: false, error: error };
        var result = Api.request("PATCH", "/customer/me", { alamat: address });
        if (result.ok) Api.changed(["sweetiisSync:profile"]);
        return result;
    }

    // photo: hasil SweetiisReceipts.read(). Promise -> { ok, error, profile }
    function updatePhoto(photo) {
        return Api.upload("/customer/photo", {}, photo).then(photoSaved);
    }

    function removePhoto() {
        return photoSaved(Api.request("DELETE", "/customer/photo"));
    }

    function photoSaved(result) {
        if (result.ok) Api.changed(["sweetiisSync:profile"]);
        return result;
    }

    global.SweetiisAccount = {
        lastError: "",
        GENDERS: GENDERS,
        MIN_PASSWORD_LENGTH: MIN_PASSWORD_LENGTH,
        validateName: validateName,
        validatePhone: validatePhone,
        validateAddress: validateAddress,
        register: register,
        verify: verify,
        current: current,
        updateAddress: updateAddress,
        updatePhoto: updatePhoto,
        removePhoto: removePhoto
    };
})(window);
