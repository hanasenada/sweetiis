/* =========================================================
   SWEETIIS - PROFIL PELANGGAN (profile.html)

   Data diambil dari akun Customer yang sedang login menurut SERVER
   (GET /api/auth/me lewat customer-session.js). Nama, No. HP, dan jenis
   kelamin disimpan lewat PATCH /api/customer/profil (customer-account.js);
   pemiliknya ditentukan session di server. Data yang memang belum ada
   tampil sebagai "Not available".

   Bahasa: seluruh teks halaman Profile berbahasa Inggris. Pesan dari
   customer-account.js, api-client.js, dan server (dipakai bersama halaman
   lain, berbahasa Indonesia) diterjemahkan di sini lewat toEnglish();
   pesan yang tidak dikenal diganti pesan umum berbahasa Inggris.
   Nilai jenis_kelamin tetap disimpan apa adanya (Laki-laki/Perempuan);
   hanya teks tampilannya yang menjadi Male/Female.

   Halaman ini tidak lagi menampilkan/mengelola alamat. Kolom alamat di
   database, alamat checkout, dan snapshot alamat pesanan tidak berubah.

   Titik integrasi (dipanggil setelah data diterima dari backend):

     SweetiisProfile.setCustomer(customer)

   Nama field mengikuti tabel customer: nama, email, no_telepon,
   jenis_kelamin.
   Data dianggap valid jika nama atau email terisi; selain itu
   (mis. null atau {}) halaman kembali ke tampilan tanpa data.
   Jika response backend memakai nama field lain, sesuaikan di
   pemanggilnya. Jangan kirim password_hash ke browser.

   Badge "Loyal Customer" hanya tampil jika pelanggan_setia bernilai
   true. Tabel customer belum memiliki data loyalitas, jadi badge
   belum tampil untuk siapa pun; nama field disepakati dengan backend.
========================================================= */

(function (global) {
    "use strict";

    function byId(id) {
        return document.getElementById(id);
    }

    function clean(value) {
        return value === null || value === undefined ? "" : String(value).trim();
    }

    // Maksimal dua huruf: kata pertama dan terakhir
    function initials(name) {
        var words = name.split(/\s+/).filter(Boolean);
        if (words.length > 2) words = [words[0], words[words.length - 1]];
        return words.map(function (word) {
            return Array.from(word)[0].toUpperCase();
        }).join("");
    }

    var NOT_AVAILABLE = "Not available";
    var GENDER_LABEL = { "Laki-laki": "Male", "Perempuan": "Female" };

    // Pesan berbahasa Indonesia dari modul bersama / server -> English
    var MESSAGES = {
        "Nama lengkap wajib diisi.": "Full name is required.",
        "Nama tidak boleh mengandung angka.": "Name cannot contain numbers.",
        "Nama hanya boleh berisi huruf, spasi, titik, tanda hubung (-), atau apostrof (').":
            "Name may only contain letters, spaces, periods, hyphens (-), or apostrophes (').",
        "Nama maksimal 100 karakter.": "Name must be 100 characters or fewer.",
        "Nomor HP wajib diisi.": "Phone number is required.",
        "Nomor HP hanya boleh berisi angka.": "Phone number may only contain digits.",
        "Nomor HP harus terdiri dari 8\u201315 angka.": "Phone number must be 8\u201315 digits.",
        "Pilih jenis kelamin.": "Please select a gender.",
        "Jenis kelamin harus Laki-laki atau Perempuan.": "Gender must be Male or Female.",
        "Nilai harus berupa teks.": "Value must be text.",
        "Tidak dapat terhubung ke server. Periksa koneksi Anda, lalu coba lagi.":
            "Cannot connect to the server. Check your connection and try again.",
        "Server terlalu lama merespons. Coba lagi sebentar lagi.":
            "The server took too long to respond. Please try again shortly.",
        "Terjadi kesalahan. Silakan coba lagi.": "Something went wrong. Please try again."
    };
    var GENERIC = "Something went wrong. Please try again.";

    function toEnglish(message) {
        var text = clean(message);
        if (!text) return "";
        if (MESSAGES[text]) return MESSAGES[text];
        // Sudah berbahasa Inggris (pesan halaman ini sendiri)
        for (var key in MESSAGES) { if (MESSAGES[key] === text) return text; }
        return GENERIC;
    }

    // Valid hanya jika nama atau email terisi
    function isValid(customer) {
        return !!customer && !!(clean(customer.nama) || clean(customer.email));
    }

    function setCustomer(customer) {
        var valid = isValid(customer);
        var data = valid ? customer : {};
        var name = clean(data.nama);
        var gender = clean(data.jenis_kelamin);

        byId("profileNotice").hidden = valid;
        byId("profileBadge").hidden = data.pelanggan_setia !== true;
        byId("profileInitials").textContent = initials(name);
        byId("profileName").textContent = name || "Sweetiis Customer";
        byId("profileEmail").textContent = clean(data.email) || NOT_AVAILABLE;
        byId("profilePhone").textContent = clean(data.no_telepon) || NOT_AVAILABLE;
        byId("profileGender").textContent = GENDER_LABEL[gender] || gender || NOT_AVAILABLE;
        showInfoControls();
    }

    /* ---------------- Ubah nama, No. HP, jenis kelamin ---------------- */

    var infoForm = byId("infoForm");
    var INFO_FIELDS = { nama: "infoName", no_telepon: "infoPhone", jenis_kelamin: "infoGender" };

    function showInfoControls() {
        var canEdit = !!(global.SweetiisCustomer && global.SweetiisCustomer.isLoggedIn());
        if (!canEdit) infoForm.hidden = true;
        byId("infoEditBtn").hidden = !canEdit || !infoForm.hidden;
    }

    function showInfoError(field, message) {
        Object.keys(INFO_FIELDS).forEach(function (key) {
            var bad = key === field && !!message;
            byId(INFO_FIELDS[key]).setAttribute("aria-invalid", bad ? "true" : "false");
            byId(INFO_FIELDS[key] + "Error").textContent = bad ? toEnglish(message) : "";
        });
        if (field && message) byId(INFO_FIELDS[field]).focus();
    }

    function openInfoForm() {
        var profile = global.SweetiisCustomer.profile();
        if (!profile) { showSession(); return; }
        byId("infoName").value = profile.nama || "";
        byId("infoPhone").value = profile.no_telepon || "";
        byId("infoGender").value = profile.jenis_kelamin || "";
        byId("infoEmail").value = profile.email || "";
        showInfoError(null, "");
        infoForm.hidden = false;
        showInfoControls();
        byId("infoName").focus();
    }

    function closeInfoForm() {
        infoForm.hidden = true;
        showInfoControls();
    }

    byId("infoEditBtn").addEventListener("click", openInfoForm);
    byId("infoCancelBtn").addEventListener("click", closeInfoForm);

    // Nomor HP: selain angka ditolak saat diketik / ditempel (sama dengan register.html)
    byId("infoPhone").addEventListener("input", function () {
        var digits = this.value.replace(/\D/g, "");
        if (digits !== this.value) {
            this.value = digits;
            showInfoError("no_telepon", "Phone number may only contain digits.");
        }
    });

    // Nama: peringatan langsung jika ada angka
    byId("infoName").addEventListener("input", function () {
        showInfoError("nama", /\d/.test(this.value) ? global.SweetiisAccount.validateName(this.value) : "");
    });

    var infoSaving = false;

    infoForm.addEventListener("submit", function (e) {
        e.preventDefault();
        if (infoSaving) return;
        var Account = global.SweetiisAccount;
        var data = {
            nama: byId("infoName").value.trim(),
            no_telepon: byId("infoPhone").value.trim(),
            jenis_kelamin: byId("infoGender").value
        };
        // Pemeriksaan awal; validasi utama tetap di server
        var checks = [["nama", Account.validateName(data.nama)],
                      ["no_telepon", Account.validatePhone(data.no_telepon)],
                      ["jenis_kelamin", Account.GENDERS.indexOf(data.jenis_kelamin) === -1 ? "Please select a gender." : ""]];
        for (var i = 0; i < checks.length; i++) {
            if (checks[i][1]) { showInfoError(checks[i][0], checks[i][1]); return; }
        }
        infoSaving = true;
        byId("infoSaveBtn").disabled = true;
        Account.updateProfile(data).then(function (result) {
            infoSaving = false;
            byId("infoSaveBtn").disabled = false;
            if (!result.ok) {
                if (result.field && INFO_FIELDS[result.field]) showInfoError(result.field, result.error);
                else notify("Profile not saved", toEnglish(result.error) || GENERIC);
                return;
            }
            closeInfoForm();
            setCustomer(result.profile);
            if (global.SweetiisToast) global.SweetiisToast.show("Profile saved", "Your personal information has been updated.");
        });
    });

    // Toast (toast.js); alert hanya cadangan jika script tidak termuat
    function notify(title, message) {
        if (global.SweetiisToast) {
            global.SweetiisToast.show(title, message, "error");
        } else {
            alert(title + "\n" + message);
        }
    }

    global.SweetiisProfile = { setCustomer: setCustomer };

    // "Log Out": akhiri session di server, lalu ke signin.html (href tautan)
    var logoutLink = document.querySelector(".profile-logout");
    logoutLink.addEventListener("click", function (e) {
        e.preventDefault();
        global.SweetiisCustomer.logout().then(function (res) {
            if (!res.ok) {
                notify("Log out failed", toEnglish(res.message) || "Please try again.");
                return;
            }
            if (global.SweetiisToast) {
                global.SweetiisToast.queue("Logged out", "You have signed out of your customer account.");
            }
            location.href = logoutLink.getAttribute("href");
        });
    });

    // Akun yang sedang login menurut server
    var shownEmail = null;

    function render() {
        var email = global.SweetiisCustomer.currentEmail();
        // Akun berganti: tutup formulir agar isian akun lain tidak terbawa
        if (email !== shownEmail) { infoForm.hidden = true; }
        shownEmail = email;
        setCustomer(global.SweetiisCustomer.profile());
    }

    function showSession() {
        return global.SweetiisCustomer.ready().then(render);
    }

    showSession();

    // Dibuka lagi lewat tombol Back: baca ulang status dari server
    global.addEventListener("pageshow", function (event) {
        if (event.persisted) global.SweetiisCustomer.ready(true).then(render);
    });

    // Login, logout, session berakhir, atau perubahan profil (juga dari tab lain)
    global.addEventListener(global.SweetiisCustomer.EVENT, render);
})(window);
