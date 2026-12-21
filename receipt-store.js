/* =========================================================
   SWEETIIS - FOTO BUKTI PENERIMAAN (MODE DEMO, TANPA BACKEND)

   Foto disimpan di IndexedDB browser ini, bukan di localStorage,
   karena satu foto (maks. 5 MB) saja dapat memenuhi localStorage.
   Foto TIDAK dikirim ke server dan hanya terlihat di browser yang
   sama. Datanya (status, waktu, dsb.) ada di order.receipts pada
   sweetiis-store.js dan menunjuk ke foto lewat "imageKey".

   Saat backend tersedia: ganti isi save/load/remove dengan unggahan
   ke server, lalu isi bukti_penerimaan.path_bukti dengan path dari
   server. Server wajib memeriksa ulang tipe dan ukuran file.

   API (semuanya Promise):
     SweetiisReceipts.read(file)  -> { blob, name, type, size }
                                     ditolak dengan pesan untuk Customer
     SweetiisReceipts.save(photo) -> key
     SweetiisReceipts.load(key)   -> Blob, atau null jika tidak ada
     SweetiisReceipts.remove(key)

   Pemeriksaan foto dan cara penyimpanan ini juga dipakai bukti
   pembayaran lewat SweetiisPhotoStore.create() (payment-proof-store.js),
   tetapi dengan database IndexedDB sendiri, jadi kedua jenis bukti
   tidak pernah bercampur.

   Dipakai oleh: customer-orders.js, admin/order-detail.js.
========================================================= */

(function (global) {
    "use strict";

    var STORE = "photos";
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

    /* ---------------- IndexedDB ---------------- */

    // Satu penyimpanan foto per jenis bukti (nama database berbeda)
    function create(dbName, keyPrefix) {

        // Tanpa version: buka versi yang ada (versi baru dibuat bila belum ada)
        function open(version) {
            return new Promise(function (resolve, reject) {
                var request = version ? indexedDB.open(dbName, version) : indexedDB.open(dbName);
                request.onupgradeneeded = function () {
                    if (!request.result.objectStoreNames.contains(STORE)) request.result.createObjectStore(STORE);
                };
                request.onsuccess = function () {
                    var db = request.result;
                    if (db.objectStoreNames.contains(STORE)) { resolve(db); return; }
                    // Database ada tetapi tanpa tempat foto (mis. dibuat alat lain): tambahkan
                    var next = db.version + 1;
                    db.close();
                    open(next).then(resolve, reject);
                };
                request.onerror = function () { reject(request.error); };
            });
        }

        // work(store) mengembalikan IDBRequest; hasilnya diberikan setelah
        // transaksi benar-benar selesai
        function run(mode, work) {
            return open().then(function (db) {
                return new Promise(function (resolve, reject) {
                    var tx = db.transaction(STORE, mode);
                    var request = work(tx.objectStore(STORE));
                    tx.oncomplete = function () { db.close(); resolve(request.result); };
                    tx.onabort = tx.onerror = function () { db.close(); reject(tx.error || request.error); };
                });
            });
        }

        // Kunci selalu baru dan memakai add(), jadi foto lama tidak tertimpa
        function save(photo) {
            var key = keyPrefix + Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
            return readBuffer(photo.blob).then(function (buffer) {
                return run("readwrite", function (store) {
                    return store.add({ type: photo.type, data: buffer }, key);
                });
            }).then(function () { return key; });
        }

        function load(key) {
            return run("readonly", function (store) { return store.get(key); }).then(function (row) {
                return row ? new Blob([row.data], { type: row.type }) : null;
            });
        }

        function remove(key) {
            return run("readwrite", function (store) { return store.delete(key); });
        }

        return { read: read, save: save, load: load, remove: remove };
    }

    global.SweetiisPhotoStore = { read: read, create: create };
    global.SweetiisReceipts = create("sweetiisReceipts", "receipt-");
})(window);
