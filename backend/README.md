# Backend Sweetiis

Node.js + Express + PostgreSQL. Server ini sekaligus menampilkan website, jadi cukup menjalankan satu program.

## Menjalankan pertama kali

Yang dibutuhkan: [Node.js](https://nodejs.org) versi 22 atau lebih baru, dan PostgreSQL yang sudah berjalan.

1. Buka terminal di folder `backend`.
2. Salin `.env.example` menjadi `.env`, lalu isi `DB_PASSWORD` dengan password PostgreSQL (yang dipakai di pgAdmin).
3. Jalankan:

```
npm install
npm run setup
npm start
```

4. Buka http://localhost:3000. Login Admin ada di http://localhost:3000/signin.html?admin=1

`npm run setup` membuat database `sweetiis_db` jika belum ada, menambah kolom yang dibutuhkan backend (`database/07_backend.sql` dan `08_foto_profil.sql`), dan menampilkan password Admin. Data yang sudah ada tidak dihapus. Jika database sudah berisi data penting, backup dulu lewat pgAdmin.

Database lama yang masih 10 tabel: backup, jalankan `database/06_migration_v2.sql`, baru `npm run setup`.

Website harus dibuka lewat http://localhost:3000. Membuka file HTML langsung atau lewat Live Server tidak akan terhubung ke backend.

## Perintah lain

| Perintah | Kegunaan |
| --- | --- |
| `npm run dev` | Server dimulai ulang otomatis saat kode backend berubah |
| `npm run admin-password` | Membuat password Admin baru jika lupa |
| `npm test` | Menguji API di database terpisah `sweetiis_test` |

## Isi folder

| File | Isi |
| --- | --- |
| `server.js` | Menyalakan server |
| `src/app.js` | Daftar alamat API dan penyajian halaman website |
| `src/session.js` | Hash password dan sesi login |
| `src/accounts.js` | Pendaftaran, login, alamat, ganti password |
| `src/catalog.js` | Produk dan mutasi stok |
| `src/orders.js` | Pesanan, bukti pembayaran, pengiriman, bukti penerimaan |
| `src/shipping.js` | Tarif ongkir per distrik dan kelurahan |
| `src/uploads.js` | Penyimpanan foto di `backend/uploads` |
| `src/validate.js` | Validasi isian |

## API

| Alamat | Kegunaan |
| --- | --- |
| `GET /api/products` | Daftar produk |
| `POST /api/customer/register`, `/login`, `/logout` | Akun Customer |
| `GET`, `PATCH /api/customer/me` | Profil dan alamat |
| `GET`, `POST /api/orders` | Pesanan milik Customer, checkout |
| `POST /api/orders/:kode/payments` | Kirim ulang bukti pembayaran |
| `POST /api/orders/:kode/receipts` | Kirim bukti penerimaan |
| `GET /api/files/payments/:id`, `/receipts/:id` | Foto bukti (pemilik pesanan dan Admin) |
| `POST /api/admin/login`, `/logout`, `/password` | Akun Admin |
| `GET`, `POST /api/admin/products`; `PATCH`, `DELETE /api/admin/products/:id` | Kelola produk |
| `GET`, `POST /api/admin/stock-mutations` | Riwayat dan perubahan stok |
| `POST`, `DELETE /api/customer/photo` | Foto profil |
| `GET /api/shipping-rates` | Tarif ongkir aktif |
| `GET`, `POST /api/admin/shipping-rates`; `PATCH /api/admin/shipping-rates/:id` | Kelola tarif ongkir |
| `GET /api/admin/orders` | Semua pesanan |
| `POST /api/admin/orders/:kode/payment/verify`, `/payment/reject` | Periksa pembayaran |
| `POST /api/admin/orders/:kode/status` | Kirim atau batalkan pesanan |
| `POST /api/admin/orders/:kode/receipts/:id/approve`, `/reject` | Periksa bukti penerimaan |

## Jika website dipasang online

Pakai HTTPS, isi `COOKIE_SECURE=true`, dan sesuaikan `TRUST_PROXY`. Backup database dan folder `backend/uploads` secara berkala. QRIS dan nomor Virtual Account di `cart.html` dan `payment-proof.html` masih contoh dan harus diganti dengan yang resmi.
