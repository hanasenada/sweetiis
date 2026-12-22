/* =========================================================
   SWEETIIS - PROFIL PELANGGAN (pelanggan-profile.html)

   Menampilkan data Customer yang sedang login dari database dan
   menyimpan perubahan alamat dan foto (customer-account.js). Pengunjung yang
   belum login diarahkan ke signin.html.
========================================================= */

(function (global) {
    "use strict";

    var Customer = global.SweetiisCustomer;
    var Account = global.SweetiisAccount;
    var Toast = global.SweetiisToast;

    function byId(id) { return document.getElementById(id); }

    // Maksimal dua huruf: kata pertama dan terakhir
    function initials(name) {
        var words = name.split(/\s+/).filter(Boolean);
        if (words.length > 2) words = [words[0], words[words.length - 1]];
        return words.map(function (word) { return Array.from(word)[0].toUpperCase(); }).join("");
    }

    function setEditing(editing) {
        byId("addressForm").hidden = !editing;
        byId("customerAddress").hidden = editing;
        byId("addressEdit").hidden = editing;
        byId("addressError").textContent = "";
    }

    function render() {
        var profile = Account.current();
        if (!profile) {
            // Server mati: tetap di sini, pemberitahuannya tampil di atas halaman
            if (!global.SweetiisApi.cached("/customer/me").ok) return;
            if (Toast) Toast.queue("Login diperlukan", "Silakan login untuk melihat profil Anda.", "error");
            location.replace("signin.html");
            return;
        }
        byId("customerInitials").textContent = initials(profile.nama);
        byId("customerPhoto").hidden = byId("photoRemove").hidden = !profile.foto;
        byId("customerInitials").hidden = !!profile.foto;
        if (profile.foto) byId("customerPhoto").src = profile.foto;
        byId("customerName").textContent = profile.nama;
        byId("customerEmail").textContent = profile.email;
        byId("customerPhone").textContent = profile.no_telepon || "Belum tersedia";
        byId("customerGender").textContent = profile.jenis_kelamin || "Belum tersedia";
        byId("customerAddress").textContent = profile.alamat || "Belum ada alamat tersimpan.";
        byId("addressEdit").lastChild.textContent = profile.alamat ? " Ubah" : " Tambah";
        setEditing(false);
    }

    byId("addressEdit").addEventListener("click", function (e) {
        e.preventDefault();
        var profile = Account.current();
        if (!profile) { render(); return; }
        setEditing(true);
        byId("addressInput").value = profile.alamat;
        byId("addressInput").focus();
    });

    byId("addressCancel").addEventListener("click", function () { setEditing(false); });

    byId("addressForm").addEventListener("submit", function (e) {
        e.preventDefault();
        var result = Account.updateAddress(byId("addressInput").value);
        if (!result.ok) {
            byId("addressError").textContent = result.error;
            return;
        }
        render();
        if (Toast) Toast.show("Alamat tersimpan", "Alamat dipakai untuk checkout berikutnya.");
    });

    /* ---------------- Foto profil ---------------- */

    var PHOTO_SIDE = 400; // px

    // Potong persegi di tengah dan perkecil sebelum dikirim
    function square(photo) {
        return new Promise(function (resolve, reject) {
            var url = URL.createObjectURL(photo.blob);
            var img = new Image();
            img.onload = function () {
                URL.revokeObjectURL(url);
                var side = Math.min(img.naturalWidth, img.naturalHeight);
                var canvas = document.createElement("canvas");
                canvas.width = canvas.height = PHOTO_SIDE;
                var ctx = canvas.getContext("2d");
                ctx.fillStyle = "#ffffff";
                ctx.fillRect(0, 0, PHOTO_SIDE, PHOTO_SIDE);
                ctx.drawImage(img, (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side,
                              0, 0, PHOTO_SIDE, PHOTO_SIDE);
                canvas.toBlob(function (blob) { resolve({ blob: blob }); }, "image/jpeg", 0.88);
            };
            img.onerror = function () { URL.revokeObjectURL(url); reject(new Error("Foto tidak dapat dibaca.")); };
            img.src = url;
        });
    }

    function photoDone(result, message) {
        if (!result.ok) { Toast.show("Foto gagal disimpan", result.error, "error"); return; }
        render();
        Toast.show(message);
    }

    byId("photoEdit").addEventListener("click", function () { byId("photoFile").click(); });

    byId("photoFile").addEventListener("change", function () {
        var file = this.files[0];
        this.value = ""; // foto yang sama dapat dipilih lagi
        if (!file) return;
        byId("photoEdit").disabled = true;
        global.SweetiisReceipts.read(file).then(square).then(Account.updatePhoto).catch(function (error) {
            return { ok: false, error: error.message };
        }).then(function (result) {
            byId("photoEdit").disabled = false;
            photoDone(result, "Foto profil diperbarui");
        });
    });

    byId("photoRemove").addEventListener("click", function () {
        photoDone(Account.removePhoto(), "Foto profil dihapus");
    });

    // "Keluar" di daftar menu; tautannya lalu membuka signin.html
    byId("customerLogout").addEventListener("click", function () { Customer.logout(); });

    // Login atau logout di tab lain, atau dibuka lagi lewat tombol Back
    global.addEventListener("storage", function () { if (byId("addressForm").hidden) render(); });
    global.addEventListener("pageshow", function (e) { if (e.persisted) render(); });

    render();
})(window);
