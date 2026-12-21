/* =========================================================
   SWEETIIS - PROFIL PELANGGAN (profile.html)

   Sesi Customer (customer-session.js) hanya menyimpan email yang
   diketik saat login. Nama, telepon, dan alamat tampil sebagai
   "belum tersedia" sampai backend memberikan data Customer.

   Titik integrasi (dipanggil setelah data diterima dari backend):

     SweetiisProfile.setCustomer(customer)

   Nama field mengikuti tabel customer di
   database/02_create_tables.sql: nama, email, no_telepon, alamat.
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
        byId("profileAddress").textContent = address || "Alamat belum tersedia";
        byId("profileAddressTag").hidden = !address;
    }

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

    function showSession() {
        setCustomer({ email: global.SweetiisCustomer.currentEmail() });
    }

    showSession();

    // Dibuka lagi lewat tombol Back: sesuaikan dengan sesi terbaru
    global.addEventListener("pageshow", function (event) {
        if (event.persisted) showSession();
    });
})(window);
