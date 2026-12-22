/* =========================================================
   SWEETIIS - CHECKOUT & PEMBAYARAN LEWAT BACKEND (TAHAP 4)

   Dipakai cart.html dan payment-proof.html. Satu-satunya jalur ke
   server adalah api-client.js (window.SweetiisApi).

   Keranjang tetap di localStorage "cart" (tidak ada tabel keranjang),
   tetapi HANYA identitas produk (produk_id) dan jumlah yang dikirim.
   Harga, stok tersedia, subtotal, ongkir, dan total selalu dihitung
   server:
     GET  /api/tarif-pengiriman            tarif aktif (pilihan wilayah)
     POST /api/pesanan/pratinjau           hitung ulang tanpa menyimpan
     POST /api/pesanan                     buat pesanan (Idempotency-Key)
     POST /api/pembayaran/upload/<id>      bukti bayar (FormData, Idempotency-Key)
     GET  /api/pesanan/<id>                status pesanan & pembayaran

   Idempotency-Key (SweetiisApi.idempotency):
   - checkout: UUID yang sama selama isi pesanan sama, juga setelah
     halaman dimuat ulang (sessionStorage). Klik ganda / retry jaringan
     tidak membuat pesanan kedua. Dihapus setelah pesanan berhasil.
   - upload bukti: UUID per pesanan + file + metode. Retry setelah
     koneksi putus mengembalikan pembayaran yang sama (200).
   - Jika respons upload tidak diterima (timeout/jaringan), status
     pembayaran di server diperiksa dulu sebelum menganggap gagal.

   Semua fungsi mengembalikan Promise yang tidak pernah reject.
========================================================= */

(function (global) {
    "use strict";

    var Api = global.SweetiisApi;
    var CHECKOUT_SCOPE = "checkout";

    function readCart() {
        try {
            var list = JSON.parse(localStorage.getItem("cart"));
            return Array.isArray(list) ? list : [];
        } catch (e) {
            return [];
        }
    }

    function missing() {
        return Promise.resolve({ ok: false, status: 0, message: "Sistem checkout gagal dimuat. Muat ulang halaman.", errors: {} });
    }

    function rupiah(value) {
        return "Rp " + Number(value || 0).toLocaleString("id-ID");
    }

    // Isi keranjang untuk server: [{produk_id, jumlah}] (produk_id dari katalog
    // backend, diisi price-sync.js). Item tanpa produk_id tidak dikirim.
    function cartItems() {
        var map = {};
        var unknown = 0;
        readCart().forEach(function (item) {
            var id = Number(item && item.produkId);
            var qty = Math.floor(Number(item && item.qty) || 0);
            if (!id || qty < 1) { unknown++; return; }
            map[id] = (map[id] || 0) + qty;
        });
        var items = Object.keys(map).map(Number).sort(function (a, b) { return a - b; })
            .map(function (id) { return { produk_id: id, jumlah: map[id] }; });
        return { items: items, unknown: unknown };
    }

    // Pesan yang jelas untuk status umum
    function message(res, fallback) {
        if (!res) return fallback || "Terjadi kesalahan.";
        if (res.status === 0) return res.message || "Tidak dapat terhubung ke server. Periksa koneksi lalu coba lagi.";
        if (res.status === 401) return "Sesi login Anda berakhir. Silakan login kembali.";
        if (res.status === 403) return res.message || "Akses ditolak. Login sebagai Customer untuk checkout.";
        if (res.status === 429) {
            return "Terlalu banyak percobaan. Coba lagi" +
                (res.retryAfter ? " dalam " + res.retryAfter + " detik." : " sebentar lagi.");
        }
        return res.message || fallback || "Terjadi kesalahan.";
    }

    function tariffs() {
        if (!Api) return missing();
        return Api.get("/api/tarif-pengiriman").then(function (res) {
            if (res.ok) res.items = Array.isArray(res.data) ? res.data : [];
            return res;
        });
    }

    function preview(items, tarifId) {
        if (!Api) return missing();
        var body = { items: items };
        if (tarifId) body.tarif_pengiriman_id = Number(tarifId);
        return Api.post("/api/pesanan/pratinjau", body);
    }

    // payload: {items, nama_penerima, no_telepon_penerima, alamat_pengiriman,
    //           tarif_pengiriman_id, total_harga_diharapkan}
    // Hasil: res + { order, duplicate, keyConflict }
    function createOrder(payload) {
        if (!Api) return missing();
        var key = Api.idempotency.key(CHECKOUT_SCOPE, payload);
        return Api.post("/api/pesanan", payload, { idempotencyKey: key }).then(function (res) {
            if (res.ok) {
                Api.idempotency.clear(CHECKOUT_SCOPE); // checkout berikutnya = UUID baru
                res.order = res.data;
                res.duplicate = !!(res.data && res.data.duplikat);
                return res;
            }
            if (res.status === 409 && res.errors && res.errors["Idempotency-Key"]) {
                // UUID lama dipakai untuk isi lain: buang, kiriman berikutnya memakai UUID baru
                Api.idempotency.clear(CHECKOUT_SCOPE);
                res.keyConflict = true;
            }
            // status 0 (jaringan/timeout): UUID DISIMPAN, kirim ulang = pesanan yang sama
            return res;
        });
    }

    function order(pesananId) {
        if (!Api) return missing();
        return Api.get("/api/pesanan/" + encodeURIComponent(pesananId));
    }

    function lastPayment(detail) {
        var list = (detail && detail.pembayaran) || [];
        return list.length ? list[list.length - 1] : null;
    }

    // Pembayaran Pending/Verified yang sudah tercatat di server (atau null)
    function serverPayment(pesananId) {
        return order(pesananId).then(function (res) {
            if (!res.ok) return { known: false, res: res };
            var last = lastPayment(res.data);
            var active = last && (last.status_pembayaran === "Pending" || last.status_pembayaran === "Verified");
            return { known: true, order: res.data, payment: active ? last : null };
        });
    }

    // photo: hasil SweetiisPaymentProofs.read(file) -> {blob, name, type, size}
    // Hasil: { ok, status, payment, message, uncertain, alreadyUploaded }
    function uploadProof(pesananId, method, photo) {
        if (!Api) return missing();
        var scope = "bukti-" + pesananId;
        var key = Api.idempotency.key(scope, {
            pesanan: pesananId, method: method, name: photo.name, size: photo.size, type: photo.type
        });
        var form = new FormData(); // Content-Type + boundary diatur browser
        form.append("metode_pembayaran", method);
        form.append("bukti", photo.blob, photo.name);

        return Api.upload("/api/pembayaran/upload/" + encodeURIComponent(pesananId), form, { idempotencyKey: key })
            .then(function (res) {
                if (res.ok) {
                    Api.idempotency.clear(scope);
                    return { ok: true, status: res.status, payment: res.data, message: res.message };
                }
                if (res.status === 409 && res.errors && res.errors["Idempotency-Key"]) {
                    Api.idempotency.clear(scope);
                    return { ok: false, status: 409, message: "Upload sebelumnya memakai data berbeda. Silakan kirim ulang." };
                }
                if (res.status === 0 || res.status === 409 || res.status >= 500) {
                    // Respons tidak diterima / bukti mungkin sudah ada: tanya server, jangan menebak
                    return serverPayment(pesananId).then(function (check) {
                        if (check.known && check.payment) {
                            Api.idempotency.clear(scope);
                            return { ok: true, status: 200, payment: check.payment, alreadyUploaded: true,
                                     message: "Bukti pembayaran sudah diterima server dan menunggu verifikasi Admin." };
                        }
                        return { ok: false, status: res.status, uncertain: !check.known,
                                 message: check.known
                                     ? message(res, "Bukti pembayaran gagal dikirim.")
                                     : "Status upload belum dapat dipastikan karena koneksi terputus. " +
                                       "Coba kirim lagi; bukti tidak akan tercatat dua kali." };
                    });
                }
                return { ok: false, status: res.status, errors: res.errors, message: message(res, "Bukti pembayaran gagal dikirim.") };
            });
    }

    global.SweetiisCheckout = {
        readCart: readCart,
        cartItems: cartItems,
        tariffs: tariffs,
        preview: preview,
        createOrder: createOrder,
        order: order,
        lastPayment: lastPayment,
        uploadProof: uploadProof,
        message: message,
        rupiah: rupiah,
        orderNumber: function (id) { return Api ? Api.orderNumber(id) : "#SWT-" + id; }
    };
})(window);
