/* =========================================================
   SWEETIIS - PILIH FOTO BUKTI + PRATINJAU

   Dipakai bersama oleh:
     cart.html             bukti pembayaran (SweetiisPaymentProofs)
     payment-proof.html    kirim ulang bukti pembayaran
     confirm-receipt.html  bukti penerimaan barang (SweetiisReceipts)

   Elemen yang dipakai (id sama di setiap halaman):
     photoDrop, photoEmpty, photoPreview, photoImage, photoInfo,
     photoButton, photoInput, photoError

   SweetiisPhotoPicker.create(store, onChange) -> {
     photo()        foto terpilih yang sudah lolos pemeriksaan, atau null
     setBusy(bool)  kunci pilihan foto saat sedang mengirim
     showError(msg)
   }
   store.read(file) memeriksa format, ukuran, dan isi file
   (lihat receipt-store.js). onChange (opsional) dipanggil setiap
   kali foto baru lolos pemeriksaan.
========================================================= */

(function (global) {
    "use strict";

    function byId(id) { return document.getElementById(id); }

    function fileSize(bytes) {
        return bytes < 1048576
            ? Math.max(1, Math.round(bytes / 1024)) + " KB"
            : (bytes / 1048576).toFixed(1).replace(".", ",") + " MB";
    }

    function create(store, onChange) {
        var photo = null;       // foto terpilih yang sudah lolos pemeriksaan
        var previewUrl = "";
        var reading = 0;        // hanya hasil pilihan terakhir yang dipakai
        var busy = false;
        var input = byId("photoInput"), drop = byId("photoDrop");

        function showError(message) {
            byId("photoError").textContent = message;
        }

        function choose(file) {
            if (!file || busy) return;
            var turn = ++reading;
            showError("");
            store.read(file).then(function (result) {
                if (turn !== reading || busy) return;
                photo = result;
                if (previewUrl) URL.revokeObjectURL(previewUrl);
                previewUrl = URL.createObjectURL(photo.blob);
                byId("photoImage").src = previewUrl;
                byId("photoInfo").textContent = photo.name + " (" + fileSize(photo.size) + ")";
                byId("photoEmpty").hidden = true;
                byId("photoPreview").hidden = false;
                byId("photoButton").textContent = "Ganti Foto";
                if (onChange) onChange(photo);
            }, function (error) {
                if (turn !== reading || busy) return;
                showError(error.message + (photo ? " Foto sebelumnya tetap dipakai." : ""));
            });
        }

        byId("photoButton").addEventListener("click", function () { input.click(); });
        input.addEventListener("change", function () {
            choose(input.files[0]);
            input.value = ""; // foto yang sama dapat dipilih lagi
        });

        ["dragenter", "dragover"].forEach(function (type) {
            drop.addEventListener(type, function (e) { e.preventDefault(); drop.classList.add("is-over"); });
        });
        drop.addEventListener("dragleave", function (e) {
            if (!drop.contains(e.relatedTarget)) drop.classList.remove("is-over");
        });
        drop.addEventListener("drop", function (e) {
            e.preventDefault();
            drop.classList.remove("is-over");
            choose(e.dataTransfer.files[0]);
        });

        return {
            photo: function () { return photo; },
            setBusy: function (state) {
                busy = state;
                byId("photoButton").disabled = state;
            },
            showError: showError
        };
    }

    global.SweetiisPhotoPicker = { create: create };
})(window);
