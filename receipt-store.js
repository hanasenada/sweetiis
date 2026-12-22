/* =========================================================
   SWEETIIS - FOTO BUKTI (PEMBAYARAN & PENERIMAAN)

   Memeriksa foto sebelum dikirim dan mengambil foto dari server.
   Pengirimannya ada di sweetiis-store.js dan checkout-order.js.
   Foto hanya dapat dibuka oleh pemilik pesanan dan Admin; server
   memeriksa ulang tipe dan ukuran file.

   API (semuanya Promise):
     SweetiisReceipts.read(file) -> { blob, name, type, size }
                                    ditolak dengan pesan untuk Customer
     SweetiisReceipts.load(key)  -> Blob, atau null jika tidak ada
                                    (key = "imageKey" dari server)

   SweetiisPaymentProofs (payment-proof-store.js) memakai fungsi yang sama.

   Dipakai oleh: customer-orders.js, admin/order-detail.js.
========================================================= */

(function (global) {
    "use strict";

    var MAX_BYTES = 5 * 1024 * 1024;

    var FORMAT_ERROR = "Format file tidak didukung. Gunakan foto JPG, JPEG, PNG, atau WebP.";
    var SIZE_ERROR = "Ukuran foto lebih dari 5 MB. Pilih foto yang lebih kecil.";
    var BROKEN_ERROR = "File ini bukan foto yang valid atau rusak. Pilih foto lain.";

    /* ---------------- Pemeriksaan file ---------------- */

    // Jenis gambar dari isi file; nama dan tipe dari browser bisa dipalsukan
    function detectType(bytes) {
        function text(from, to) { return String.fromCharCode.apply(null, bytes.subarray(from, to)); }
        if (bytes[0] === 0xFF && bytes[1] === 0xD8 && bytes[2] === 0xFF) return "image/jpeg";
        if (bytes[0] === 0x89 && text(1, 4) === "PNG") return "image/png";
        if (text(0, 4) === "RIFF" && text(8, 12) === "WEBP") return "image/webp";
        return "";
    }

    function canDecode(blob) {
        return new Promise(function (resolve) {
            var url = URL.createObjectURL(blob);
            var img = new Image();
            function done(result) { URL.revokeObjectURL(url); resolve(result); }
            img.onload = function () { done(img.naturalWidth > 0); };
            img.onerror = function () { done(false); };
            img.src = url;
        });
    }

    function readBuffer(blob) {
        return new Promise(function (resolve, reject) {
            var reader = new FileReader();
            reader.onload = function () { resolve(reader.result); };
            reader.onerror = function () { reject(new Error("File tidak dapat dibaca. Pilih foto lain.")); };
            reader.readAsArrayBuffer(blob);
        });
    }

    function read(file) {
        var extension = (/\.([^.]+)$/.exec(file.name) || ["", ""])[1].toLowerCase();
        if (extension && ["jpg", "jpeg", "png", "webp"].indexOf(extension) === -1) return Promise.reject(new Error(FORMAT_ERROR));
        if (file.type && !/^image\/(jpe?g|pjpeg|png|webp)$/.test(file.type)) return Promise.reject(new Error(FORMAT_ERROR));
        if (file.size > MAX_BYTES) return Promise.reject(new Error(SIZE_ERROR));

        return readBuffer(file).then(function (buffer) {
            var type = detectType(new Uint8Array(buffer));
            if (!type) throw new Error(BROKEN_ERROR);
            var blob = new Blob([buffer], { type: type });
            return canDecode(blob).then(function (valid) {
                if (!valid) throw new Error(BROKEN_ERROR);
                return { blob: blob, name: file.name, type: type, size: blob.size };
            });
        });
    }

    /* ---------------- Foto dari server ---------------- */

    function load(key) {
        return fetch(key).then(function (response) {
            if (response.status === 404) return null;
            if (!response.ok) throw new Error("Foto gagal dimuat.");
            return response.blob();
        });
    }

    global.SweetiisReceipts = { read: read, load: load };
})(window);
