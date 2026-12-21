/* =========================================================
   SWEETIIS - FOTO BUKTI PEMBAYARAN (MODE DEMO, TANPA BACKEND)

   Terpisah dari bukti penerimaan barang: foto disimpan di database
   IndexedDB "sweetiisPaymentProofs" (bukti penerimaan memakai
   "sweetiisReceipts"). Datanya (status, metode, waktu, alasan
   penolakan) ada di order.payments pada sweetiis-store.js dan
   menunjuk ke foto lewat "imageKey".

   Pemeriksaan file sama dengan bukti penerimaan (receipt-store.js):
   JPG, JPEG, PNG, atau WebP, maks. 5 MB, dan harus gambar yang valid.

   Foto hanya ada di browser ini dan TIDAK dikirim ke server. Saat
   backend tersedia, ganti dengan unggahan ke server lalu isi
   pembayaran.bukti_pembayaran dengan path dari server.

   API sama dengan SweetiisReceipts: read(file), save(photo) -> key,
   load(key) -> Blob/null, remove(key).

   Wajib dimuat SETELAH receipt-store.js.
========================================================= */

(function (global) {
    "use strict";
    if (!global.SweetiisPhotoStore) return;
    global.SweetiisPaymentProofs = global.SweetiisPhotoStore.create("sweetiisPaymentProofs", "payment-");
})(window);
