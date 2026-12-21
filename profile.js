/* =========================================================
   SWEETIIS - PROFIL PELANGGAN (profile.html)

   Data diambil dari akun Customer yang sedang login
   (customer-account.js, localStorage "sweetiisCustomers" - mode demo,
   belum dari database). Data yang memang belum ada tampil sebagai
   "Belum tersedia".

   Titik integrasi (dipanggil setelah data diterima dari backend):

     SweetiisProfile.setCustomer(customer)

   Nama field mengikuti tabel customer di
   database/02_create_tables.sql: nama, email, no_telepon, alamat,
   ditambah jenis_kelamin (kolomnya belum ada di database).
   Data dianggap valid jika nama atau email terisi; selain itu
   (mis. null atau {}) halaman kembali ke tampilan tanpa data.
   Jika response backend memakai nama field lain, sesuaikan di
   pemanggilnya. Jangan kirim password_hash ke browser.

   Badge "Pelanggan Setia" hanya tampil jika pelanggan_setia bernilai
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

    // Valid hanya jika nama atau email terisi
    function isValid(customer) {
        return !!customer && !!(clean(customer.nama) || clean(customer.email));
    }

    function setCustomer(customer) {
        var valid = isValid(customer);
        var data = valid ? customer : {};
        var name = clean(data.nama);
        var address = clean(data.alamat);

        byId("profileNotice").hidden = valid;
        byId("profileBadge").hidden = data.pelanggan_setia !== true;
        byId("profileInitials").textContent = initials(name);
        byId("profileName").textContent = name || "Pelanggan Sweetiis";
        byId("profileEmail").textContent = clean(data.email) || "Belum tersedia";
        byId("profilePhone").textContent = clean(data.no_telepon) || "Belum tersedia";
        byId("profileGender").textContent = clean(data.jenis_kelamin) || "Belum tersedia";
        byId("profileAddress").textContent = address || "Belum ada alamat tersimpan.";
        byId("profileAddressTag").hidden = !address;
        showAddressControls(address);
    }

    /* ---------------- Tambah / ubah alamat ---------------- */

    var form = byId("addressForm");

    // Tombol tampil hanya untuk akun Customer yang terdaftar dan login
    function showAddressControls(address) {
        var canEdit = !!(global.SweetiisAccount && global.SweetiisAccount.current());
        if (!canEdit) closeAddressForm();
        var editing = !form.hidden;
        byId("addressEditBtn").hidden = !canEdit || !address || editing;
        byId("addressAddBtn").hidden = !canEdit || !!address || editing;
        byId("profileAddress").hidden = editing;
    }

    function openAddressForm() {
        var profile = global.SweetiisAccount.current();
        if (!profile) { showSession(); return; }
        form.hidden = false;
        byId("addressInput").value = profile.alamat || "";
        byId("addressError").textContent = "";
        byId("addressInput").removeAttribute("aria-invalid");
        showAddressControls(profile.alamat);
        byId("addressInput").focus();
    }

    function closeAddressForm() {
        form.hidden = true;
    }

    byId("addressEditBtn").addEventListener("click", openAddressForm);
    byId("addressAddBtn").addEventListener("click", openAddressForm);

    byId("addressCancelBtn").addEventListener("click", function () {
        closeAddressForm();
        showSession();
    });

    form.addEventListener("submit", function (e) {
        e.preventDefault();
        var result = global.SweetiisAccount.updateAddress(byId("addressInput").value);
        if (!result.ok) {
            byId("addressError").textContent = result.error;
            byId("addressInput").setAttribute("aria-invalid", "true");
            byId("addressInput").focus();
            return;
        }
        closeAddressForm();
        setCustomer(result.profile);
        if (global.SweetiisToast) global.SweetiisToast.show("Alamat tersimpan", "Alamat dipakai untuk checkout berikutnya.");
    });

    // Toast (toast.js); alert hanya cadangan jika script tidak termuat
    function notify(title, message) {
        if (global.SweetiisToast) {
            global.SweetiisToast.show(title, message, "error");
        } else {
            alert(title + "\n" + message);
        }
    }

    // Menu yang halaman/fungsinya belum ada di proyek
    document.querySelectorAll("[data-unavailable]").forEach(function (button) {
        button.addEventListener("click", function () {
            notify(button.getAttribute("data-unavailable"), "Fitur ini belum tersedia.");
        });
    });

    global.SweetiisProfile = { setCustomer: setCustomer };

    // "Keluar": akhiri sesi Customer, lalu ke signin.html (href tautan)
    document.querySelector(".profile-logout").addEventListener("click", function () {
        global.SweetiisCustomer.logout();
        if (global.SweetiisToast) {
            global.SweetiisToast.queue("Logout berhasil", "Anda telah keluar dari akun Customer.");
        }
    });

    // Akun yang sedang login; tanpa akun terdaftar hanya email sesi
    var shownEmail = null;

    function showSession() {
        var email = global.SweetiisCustomer.currentEmail();
        // Akun berganti: tutup formulir agar isian akun lain tidak terbawa
        if (email !== shownEmail) closeAddressForm();
        shownEmail = email;
        var profile = global.SweetiisAccount ? global.SweetiisAccount.current() : null;
        setCustomer(profile || { email: email });
    }

    showSession();

    // Dibuka lagi lewat tombol Back: sesuaikan dengan sesi terbaru
    global.addEventListener("pageshow", function (event) {
        if (event.persisted) showSession();
    });

    // Login, logout, atau perubahan profil di tab lain
    global.addEventListener("storage", showSession);
})(window);
