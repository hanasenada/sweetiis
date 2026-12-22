-- =====================================================
-- SWEETIIS DATABASE
-- FILE: 08_insert_sample_transaksi.sql
-- DBMS: PostgreSQL 18
-- DATA CONTOH (SAMPLE/DEMO) TRANSAKSI UNTUK DEMONSTRASI
--
-- SEMUA DATA DI FILE INI FIKTIF (SAMPLE/DEMO):
--   - Customer, alamat, dan nomor telepon adalah contoh (@example.com).
--   - Tarif "Wilayah Demo" BUKAN tarif resmi Sweetiis.
--   - Path bukti pembayaran/penerimaan diawali "sample-demo/tanpa-file/":
--     file gambarnya memang TIDAK ADA (bukan bukti nyata).
--
-- Urutan untuk database BARU (dataset demo):
--   02_create_tables.sql -> 07_tambah_nomor_resi.sql -> 03_insert_data.sql
--   -> 04_insert_sample_data.sql -> 08_insert_sample_transaksi.sql
--   -> 10_lengkapi_katalog_produk.sql -> 09_complex_query.sql
-- File 08 WAJIB sebelum file 10: file 08 mencari produk berdasarkan slug
-- otomatis dari file 03 ('klapetart-large'), sedangkan file 10 mengubahnya
-- menjadi 'klapatart-large'.
--
-- Setiap tabel berisi minimal 3 baris setelah file ini selesai (ketentuan
-- tugas: minimal 3 record per tabel); diperiksa otomatis di langkah 12.
--
-- Alur data mengikuti aturan aplikasi Sweetiis:
--   1. Checkout  : pesanan 'Waiting Payment' + pengiriman 'Preparing';
--                  total_harga = jumlah subtotal + ongkir (snapshot tarif).
--   2. Customer mengunggah bukti bayar        -> pembayaran 'Pending'.
--   3. Admin memverifikasi                    -> 'Verified', pesanan
--      'Processing', stok dipotong (mutasi 'Keluar' per item).
--      Ditolak -> 'Rejected' (Customer boleh unggah ulang); jika tidak
--      diunggah ulang dalam batas waktu, System membatalkan pesanan.
--   4. Admin mengirim                         -> pengiriman & pesanan 'Shipped'.
--   5. Customer mengunggah bukti penerimaan   -> bukti 'Pending'.
--   6. Admin menyetujui                       -> bukti 'Approved', pengiriman
--      'Delivered', pesanan 'Completed'.
--   Setiap langkah dicatat di riwayat_status_pesanan.
--
-- Pengaman: file ini menolak berjalan di sweetiis_db dan di database yang
-- sudah berisi transaksi. Seluruh file satu transaksi: jika satu langkah
-- atau pemeriksaan akhir gagal, TIDAK ADA data yang tersimpan.
-- =====================================================

BEGIN;

-- 0. PENGAMAN: hanya untuk database baru hasil 02 + 03 + 04
DO $$
BEGIN
    IF current_database() = 'sweetiis_db' THEN
        RAISE EXCEPTION 'File 08 berisi DATA CONTOH dan tidak boleh dijalankan di sweetiis_db.';
    END IF;
    IF EXISTS (SELECT 1 FROM pesanan) OR EXISTS (SELECT 1 FROM tarif_pengiriman) THEN
        RAISE EXCEPTION 'File 08 hanya untuk database baru: tabel pesanan dan tarif_pengiriman harus kosong.';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM admin WHERE email = 'admin@sweetiis.example')
       OR (SELECT COUNT(*) FROM produk) <> 15 THEN
        RAISE EXCEPTION 'Jalankan 03_insert_data.sql dan 04_insert_sample_data.sql terlebih dahulu.';
    END IF;
    IF EXISTS (SELECT 1 FROM mutasi_stok
               WHERE keterangan IS DISTINCT FROM 'Stok awal produk Sweetiis') THEN
        RAISE EXCEPTION 'mutasi_stok sudah berisi mutasi selain stok awal; file 08 tidak dijalankan.';
    END IF;
END
$$;


-- 1. CUSTOMER TAMBAHAN (demo); Customer 1 dan 2 dari file 04 tidak diubah
INSERT INTO customer
    (nama, email, password_hash, no_telepon, alamat, jenis_kelamin)
VALUES
    ('Demo Customer Tiga',  'customer3@example.com', 'TEMPORARY_HASH_NOT_FOR_LOGIN',
     '081234567803', 'Jl. Contoh No. 3, Timika (alamat demo)', 'Perempuan'),
    ('Demo Customer Empat', 'customer4@example.com', 'TEMPORARY_HASH_NOT_FOR_LOGIN',
     '081234567804', 'Jl. Contoh No. 4, Timika (alamat demo)', 'Laki-laki'),
    ('Demo Customer Lima',  'customer5@example.com', 'TEMPORARY_HASH_NOT_FOR_LOGIN',
     '081234567805', 'Jl. Contoh No. 5, Timika (alamat demo)', 'Perempuan');

-- 1b. ADMIN DAN KATEGORI TAMBAHAN (demo) agar setiap tabel minimal 3 baris.
--     Admin demo memakai hash placeholder, jadi TIDAK bisa dipakai login.
--     Kategori demo belum memiliki produk (relasi kategori 1 : 0..N produk).
INSERT INTO admin
    (nama, email, password_hash)
VALUES
    ('Demo Admin Dua',  'admin2@sweetiis.example', 'TEMPORARY_HASH_NOT_FOR_LOGIN'),
    ('Demo Admin Tiga', 'admin3@sweetiis.example', 'TEMPORARY_HASH_NOT_FOR_LOGIN');

INSERT INTO kategori
    (nama_kategori, deskripsi)
VALUES
    ('Paket Hampers', 'Kategori contoh untuk data demo; belum memiliki produk.');


-- 2. TARIF PENGIRIMAN (demo, BUKAN tarif resmi), dibuat oleh Admin dari file 04
INSERT INTO tarif_pengiriman
    (nama_wilayah, biaya_pengiriman, status_tarif, dibuat_oleh_admin_id, tanggal_dibuat)
SELECT v.nama_wilayah, v.biaya, v.status, a.admin_id, TIMESTAMPTZ '2026-12-01 09:00:00+09'
FROM (
    VALUES
        ('Wilayah Demo A (bukan tarif resmi)', 10000.00::NUMERIC, 'Active'),
        ('Wilayah Demo B (bukan tarif resmi)', 15000.00::NUMERIC, 'Active'),
        ('Wilayah Demo C (bukan tarif resmi)', 20000.00::NUMERIC, 'Active'),
        ('Wilayah Demo D (bukan tarif resmi)', 25000.00::NUMERIC, 'Inactive')
) AS v(nama_wilayah, biaya, status)
CROSS JOIN (SELECT admin_id FROM admin WHERE email = 'admin@sweetiis.example') AS a
ORDER BY v.nama_wilayah;


-- 3. STOK SEBELUM TRANSAKSI
-- 3a. Tanggal stok awal dari file 03 (default = waktu file 03 dijalankan)
--     diletakkan sebelum seluruh transaksi contoh (1 Des 2026) agar urutan
--     waktu mutasi konsisten. Jumlah dan stok tidak diubah.
UPDATE mutasi_stok
SET tanggal_mutasi = TIMESTAMPTZ '2026-12-01 08:00:00+09'
WHERE keterangan = 'Stok awal produk Sweetiis'
  AND jenis_mutasi = 'Masuk'
  AND admin_id IS NULL
  AND pesanan_id IS NULL;

-- 3b. Restok Brownie Box +10 oleh Admin (mutasi Masuk)
WITH ubah AS (
    UPDATE produk p
    SET stok = p.stok + 10
    WHERE p.slug = 'brownie-box'
    RETURNING p.produk_id, p.stok - 10 AS stok_sebelum, p.stok AS stok_sesudah
)
INSERT INTO mutasi_stok
    (produk_id, admin_id, jenis_mutasi, jumlah, tanggal_mutasi, keterangan, stok_sebelum, stok_sesudah)
SELECT u.produk_id, a.admin_id, 'Masuk', 10, TIMESTAMPTZ '2026-12-03 09:00:00+09',
       'Restok produksi (data demo)', u.stok_sebelum, u.stok_sesudah
FROM ubah u
CROSS JOIN (SELECT admin_id FROM admin WHERE email = 'admin@sweetiis.example') AS a;

-- 3c. Penyesuaian stok Cookies Classic menjadi 18 (2 kemasan rusak)
WITH lama AS (
    SELECT produk_id, stok FROM produk WHERE slug = 'cookies-classic'
), ubah AS (
    UPDATE produk p
    SET stok = 18
    FROM lama
    WHERE p.produk_id = lama.produk_id
    RETURNING p.produk_id, lama.stok AS stok_sebelum, p.stok AS stok_sesudah
)
INSERT INTO mutasi_stok
    (produk_id, admin_id, jenis_mutasi, jumlah, tanggal_mutasi, keterangan, stok_sebelum, stok_sesudah)
SELECT u.produk_id, a.admin_id, 'Penyesuaian', ABS(u.stok_sesudah - u.stok_sebelum),
       TIMESTAMPTZ '2026-12-04 09:00:00+09',
       'Penyesuaian: 2 kemasan rusak (data demo)', u.stok_sebelum, u.stok_sesudah
FROM ubah u
CROSS JOIN (SELECT admin_id FROM admin WHERE email = 'admin@sweetiis.example') AS a;


-- 4. PESANAN (8 pesanan demo, semua status)
-- ID ditulis eksplisit agar relasi mudah dibaca; sequence disetel di langkah 11.
-- Tabel lain memakai ID otomatis; ORDER BY pada setiap INSERT ... SELECT
-- membuat ID mengikuti urutan waktu kejadian.
-- total_harga = jumlah subtotal + ongkir (diperiksa ulang di langkah 12).
--   #1 Completed  Customer 1  Rp100.000 = 60.000 + 30.000 + ongkir 10.000
--   #2 Completed  Customer 2  Rp225.000 = 210.000 + ongkir 15.000
--   #3 Completed  Customer 3  Rp220.000 = 135.000 + 75.000 + ongkir 10.000
--                 (bukti bayar pertama ditolak, diunggah ulang, lalu diverifikasi)
--   #4 Completed  Customer 1  Rp195.000 = 115.000 + 60.000 + ongkir 20.000
--   #5 Shipped    Customer 4  Rp130.000 = 120.000 + ongkir 10.000
--                 (bukti penerimaan menunggu pemeriksaan Admin)
--   #6 Processing Customer 5  Rp115.000 = 60.000 + 40.000 + ongkir 15.000
--   #7 Waiting Payment Customer 2 Rp140.000 = 130.000 + ongkir 10.000
--                 (bukti bayar Pending; stok direservasi, belum dipotong)
--   #8 Cancelled  Customer 3  Rp90.000 = 70.000 + ongkir 20.000
--                 (bukti bayar ditolak, tidak diunggah ulang -> dibatalkan System)
INSERT INTO pesanan
    (pesanan_id, customer_id, tanggal_pesanan, total_harga, status_pesanan)
OVERRIDING SYSTEM VALUE
SELECT v.pesanan_id, c.customer_id, v.tanggal, v.total, v.status
FROM (
    VALUES
        (1, 'customer1@example.com', TIMESTAMPTZ '2026-12-05 10:00:00+09', 100000.00::NUMERIC, 'Completed'),
        (2, 'customer2@example.com', TIMESTAMPTZ '2026-12-07 09:30:00+09', 225000.00::NUMERIC, 'Completed'),
        (3, 'customer3@example.com', TIMESTAMPTZ '2026-12-09 11:00:00+09', 220000.00::NUMERIC, 'Completed'),
        (4, 'customer1@example.com', TIMESTAMPTZ '2026-12-12 15:00:00+09', 195000.00::NUMERIC, 'Completed'),
        (5, 'customer4@example.com', TIMESTAMPTZ '2026-12-16 10:00:00+09', 130000.00::NUMERIC, 'Shipped'),
        (6, 'customer5@example.com', TIMESTAMPTZ '2026-12-18 13:00:00+09', 115000.00::NUMERIC, 'Processing'),
        (7, 'customer2@example.com', TIMESTAMPTZ '2026-12-20 19:00:00+09', 140000.00::NUMERIC, 'Waiting Payment'),
        (8, 'customer3@example.com', TIMESTAMPTZ '2026-12-11 08:00:00+09',  90000.00::NUMERIC, 'Cancelled')
) AS v(pesanan_id, email, tanggal, total, status)
JOIN customer c ON c.email = v.email;


-- 5. DETAIL PESANAN: nama dan harga produk disalin (snapshot) dari tabel produk
INSERT INTO detail_pesanan
    (pesanan_id, produk_id, jumlah, harga_satuan, subtotal, nama_produk)
SELECT v.pesanan_id, p.produk_id, v.jumlah, p.harga, p.harga * v.jumlah, p.nama_produk
FROM (
    VALUES
        (1, 'brownie-box', 2),
        (1, 'cappucino-cincau', 2),
        (2, 'mochi-mix-isi-16', 1),
        (3, 'beef-mentai-rice', 3),
        (3, 'sweet-choco', 3),
        (4, 'klapetart-large', 1),
        (4, 'mango-smoothies', 2),
        (5, 'dimsum-mentai', 2),
        (6, 'mango-sticky-rice', 2),
        (6, 'cookies-classic', 4),
        (7, 'mochi-mangga', 1),
        (8, 'sate-taichan', 2)
) AS v(pesanan_id, slug, jumlah)
JOIN produk p ON p.slug = v.slug
ORDER BY v.pesanan_id, p.produk_id;


-- 6. PENGIRIMAN: satu per pesanan; penerima & alamat = data Customer (snapshot),
--    ongkir = snapshot biaya tarif saat checkout
INSERT INTO pengiriman
    (pesanan_id, alamat_pengiriman, tanggal_pengiriman, tanggal_diterima, status_pengiriman,
     nama_penerima, no_telepon_penerima, tarif_pengiriman_id, biaya_pengiriman)
SELECT v.pesanan_id, c.alamat, v.dikirim, v.diterima, v.status,
       c.nama, c.no_telepon, t.tarif_pengiriman_id, t.biaya_pengiriman
FROM (
    VALUES
        (1, 'Wilayah Demo A (bukan tarif resmi)', TIMESTAMPTZ '2026-12-05 14:00:00+09', TIMESTAMPTZ '2026-12-05 17:00:00+09', 'Delivered'),
        (2, 'Wilayah Demo B (bukan tarif resmi)', TIMESTAMPTZ '2026-12-07 13:00:00+09', TIMESTAMPTZ '2026-12-08 10:00:00+09', 'Delivered'),
        (3, 'Wilayah Demo A (bukan tarif resmi)', TIMESTAMPTZ '2026-12-09 15:00:00+09', TIMESTAMPTZ '2026-12-10 09:00:00+09', 'Delivered'),
        (4, 'Wilayah Demo C (bukan tarif resmi)', TIMESTAMPTZ '2026-12-13 09:00:00+09', TIMESTAMPTZ '2026-12-13 16:00:00+09', 'Delivered'),
        (5, 'Wilayah Demo A (bukan tarif resmi)', TIMESTAMPTZ '2026-12-16 14:00:00+09', NULL::TIMESTAMPTZ, 'Shipped'),
        (6, 'Wilayah Demo B (bukan tarif resmi)', NULL::TIMESTAMPTZ, NULL::TIMESTAMPTZ, 'Preparing'),
        (7, 'Wilayah Demo A (bukan tarif resmi)', NULL::TIMESTAMPTZ, NULL::TIMESTAMPTZ, 'Preparing'),
        (8, 'Wilayah Demo C (bukan tarif resmi)', NULL::TIMESTAMPTZ, NULL::TIMESTAMPTZ, 'Preparing')
) AS v(pesanan_id, wilayah, dikirim, diterima, status)
JOIN pesanan ps ON ps.pesanan_id = v.pesanan_id
JOIN customer c ON c.customer_id = ps.customer_id
JOIN tarif_pengiriman t ON t.nama_wilayah = v.wilayah
ORDER BY v.pesanan_id;


-- 7. PEMBAYARAN: jumlah_bayar = total_harga pesanan.
--    Maksimal satu pembayaran aktif (Pending/Verified) per pesanan;
--    riwayat Rejected tetap disimpan (pesanan #3 dan #8).
--    Tidak ada file bukti: mime_type dan ukuran_file NULL.
INSERT INTO pembayaran
    (pesanan_id, admin_id, tanggal_pembayaran, metode_pembayaran, jumlah_bayar,
     bukti_pembayaran, status_pembayaran, alasan_penolakan, waktu_verifikasi,
     nama_file, mime_type, ukuran_file)
SELECT v.pesanan_id,
       CASE WHEN v.status <> 'Pending' THEN a.admin_id END,
       v.diunggah, v.metode, ps.total_harga,
       'sample-demo/tanpa-file/' || v.nama_file,
       v.status, v.alasan, v.diverifikasi,
       v.nama_file, NULL, NULL
FROM (
    VALUES
        (1, 'QRIS',          TIMESTAMPTZ '2026-12-05 10:20:00+09', 'Verified', NULL, TIMESTAMPTZ '2026-12-05 11:00:00+09', 'DEMO-bukti-bayar-pesanan-1.jpg'),
        (2, 'Transfer Bank', TIMESTAMPTZ '2026-12-07 09:45:00+09', 'Verified', NULL, TIMESTAMPTZ '2026-12-07 10:30:00+09', 'DEMO-bukti-bayar-pesanan-2.jpg'),
        (3, 'QRIS',          TIMESTAMPTZ '2026-12-09 11:10:00+09', 'Rejected',
            'Nominal pada bukti pembayaran tidak terbaca (data demo).',
                                                                 TIMESTAMPTZ '2026-12-09 11:40:00+09', 'DEMO-bukti-bayar-pesanan-3a.jpg'),
        (3, 'QRIS',          TIMESTAMPTZ '2026-12-09 12:00:00+09', 'Verified', NULL, TIMESTAMPTZ '2026-12-09 12:30:00+09', 'DEMO-bukti-bayar-pesanan-3b.jpg'),
        (4, 'Transfer Bank', TIMESTAMPTZ '2026-12-12 15:15:00+09', 'Verified', NULL, TIMESTAMPTZ '2026-12-12 16:00:00+09', 'DEMO-bukti-bayar-pesanan-4.jpg'),
        (5, 'QRIS',          TIMESTAMPTZ '2026-12-16 10:10:00+09', 'Verified', NULL, TIMESTAMPTZ '2026-12-16 10:45:00+09', 'DEMO-bukti-bayar-pesanan-5.jpg'),
        (6, 'Transfer Bank', TIMESTAMPTZ '2026-12-18 13:20:00+09', 'Verified', NULL, TIMESTAMPTZ '2026-12-18 14:00:00+09', 'DEMO-bukti-bayar-pesanan-6.jpg'),
        (7, 'QRIS',          TIMESTAMPTZ '2026-12-20 19:15:00+09', 'Pending',  NULL, NULL::TIMESTAMPTZ,                     'DEMO-bukti-bayar-pesanan-7.jpg'),
        (8, 'QRIS',          TIMESTAMPTZ '2026-12-11 08:30:00+09', 'Rejected',
            'Bukti pembayaran bukan untuk pesanan ini (data demo).',
                                                                 TIMESTAMPTZ '2026-12-11 10:00:00+09', 'DEMO-bukti-bayar-pesanan-8.jpg')
) AS v(pesanan_id, metode, diunggah, status, alasan, diverifikasi, nama_file)
JOIN pesanan ps ON ps.pesanan_id = v.pesanan_id
CROSS JOIN (SELECT admin_id FROM admin WHERE email = 'admin@sweetiis.example') AS a
ORDER BY v.pesanan_id, v.diunggah;  -- pembayaran_id mengikuti urutan unggah (bukti ditolak lebih dulu)


-- 8. MUTASI STOK PENJUALAN: stok dipotong saat pembayaran diverifikasi
--    (sama seperti aplikasi). Pesanan #7 (Waiting Payment) dan #8 (Cancelled)
--    tidak memotong stok. UPDATE ... RETURNING menjamin stok_sebelum dan
--    stok_sesudah sama persis dengan perubahan stok produk.
WITH verifikasi AS (
    SELECT b.pesanan_id, b.waktu_verifikasi
    FROM pembayaran b
    WHERE b.status_pembayaran = 'Verified' AND b.pesanan_id = 1
), keluar AS (
    UPDATE produk p
    SET stok = p.stok - d.jumlah
    FROM detail_pesanan d
    WHERE d.pesanan_id = 1 AND d.produk_id = p.produk_id
    RETURNING p.produk_id, d.jumlah, p.stok + d.jumlah AS stok_sebelum, p.stok AS stok_sesudah
)
INSERT INTO mutasi_stok
    (produk_id, admin_id, pesanan_id, jenis_mutasi, jumlah, tanggal_mutasi, keterangan, stok_sebelum, stok_sesudah)
SELECT k.produk_id, a.admin_id, 1, 'Keluar', k.jumlah, v.waktu_verifikasi,
       'Penjualan - pesanan #1', k.stok_sebelum, k.stok_sesudah
FROM keluar k
CROSS JOIN verifikasi v
CROSS JOIN (SELECT admin_id FROM admin WHERE email = 'admin@sweetiis.example') AS a
ORDER BY k.produk_id;

WITH verifikasi AS (
    SELECT b.pesanan_id, b.waktu_verifikasi
    FROM pembayaran b
    WHERE b.status_pembayaran = 'Verified' AND b.pesanan_id = 2
), keluar AS (
    UPDATE produk p
    SET stok = p.stok - d.jumlah
    FROM detail_pesanan d
    WHERE d.pesanan_id = 2 AND d.produk_id = p.produk_id
    RETURNING p.produk_id, d.jumlah, p.stok + d.jumlah AS stok_sebelum, p.stok AS stok_sesudah
)
INSERT INTO mutasi_stok
    (produk_id, admin_id, pesanan_id, jenis_mutasi, jumlah, tanggal_mutasi, keterangan, stok_sebelum, stok_sesudah)
SELECT k.produk_id, a.admin_id, 2, 'Keluar', k.jumlah, v.waktu_verifikasi,
       'Penjualan - pesanan #2', k.stok_sebelum, k.stok_sesudah
FROM keluar k
CROSS JOIN verifikasi v
CROSS JOIN (SELECT admin_id FROM admin WHERE email = 'admin@sweetiis.example') AS a
ORDER BY k.produk_id;

WITH verifikasi AS (
    SELECT b.pesanan_id, b.waktu_verifikasi
    FROM pembayaran b
    WHERE b.status_pembayaran = 'Verified' AND b.pesanan_id = 3
), keluar AS (
    UPDATE produk p
    SET stok = p.stok - d.jumlah
    FROM detail_pesanan d
    WHERE d.pesanan_id = 3 AND d.produk_id = p.produk_id
    RETURNING p.produk_id, d.jumlah, p.stok + d.jumlah AS stok_sebelum, p.stok AS stok_sesudah
)
INSERT INTO mutasi_stok
    (produk_id, admin_id, pesanan_id, jenis_mutasi, jumlah, tanggal_mutasi, keterangan, stok_sebelum, stok_sesudah)
SELECT k.produk_id, a.admin_id, 3, 'Keluar', k.jumlah, v.waktu_verifikasi,
       'Penjualan - pesanan #3', k.stok_sebelum, k.stok_sesudah
FROM keluar k
CROSS JOIN verifikasi v
CROSS JOIN (SELECT admin_id FROM admin WHERE email = 'admin@sweetiis.example') AS a
ORDER BY k.produk_id;

WITH verifikasi AS (
    SELECT b.pesanan_id, b.waktu_verifikasi
    FROM pembayaran b
    WHERE b.status_pembayaran = 'Verified' AND b.pesanan_id = 4
), keluar AS (
    UPDATE produk p
    SET stok = p.stok - d.jumlah
    FROM detail_pesanan d
    WHERE d.pesanan_id = 4 AND d.produk_id = p.produk_id
    RETURNING p.produk_id, d.jumlah, p.stok + d.jumlah AS stok_sebelum, p.stok AS stok_sesudah
)
INSERT INTO mutasi_stok
    (produk_id, admin_id, pesanan_id, jenis_mutasi, jumlah, tanggal_mutasi, keterangan, stok_sebelum, stok_sesudah)
SELECT k.produk_id, a.admin_id, 4, 'Keluar', k.jumlah, v.waktu_verifikasi,
       'Penjualan - pesanan #4', k.stok_sebelum, k.stok_sesudah
FROM keluar k
CROSS JOIN verifikasi v
CROSS JOIN (SELECT admin_id FROM admin WHERE email = 'admin@sweetiis.example') AS a
ORDER BY k.produk_id;

WITH verifikasi AS (
    SELECT b.pesanan_id, b.waktu_verifikasi
    FROM pembayaran b
    WHERE b.status_pembayaran = 'Verified' AND b.pesanan_id = 5
), keluar AS (
    UPDATE produk p
    SET stok = p.stok - d.jumlah
    FROM detail_pesanan d
    WHERE d.pesanan_id = 5 AND d.produk_id = p.produk_id
    RETURNING p.produk_id, d.jumlah, p.stok + d.jumlah AS stok_sebelum, p.stok AS stok_sesudah
)
INSERT INTO mutasi_stok
    (produk_id, admin_id, pesanan_id, jenis_mutasi, jumlah, tanggal_mutasi, keterangan, stok_sebelum, stok_sesudah)
SELECT k.produk_id, a.admin_id, 5, 'Keluar', k.jumlah, v.waktu_verifikasi,
       'Penjualan - pesanan #5', k.stok_sebelum, k.stok_sesudah
FROM keluar k
CROSS JOIN verifikasi v
CROSS JOIN (SELECT admin_id FROM admin WHERE email = 'admin@sweetiis.example') AS a
ORDER BY k.produk_id;

WITH verifikasi AS (
    SELECT b.pesanan_id, b.waktu_verifikasi
    FROM pembayaran b
    WHERE b.status_pembayaran = 'Verified' AND b.pesanan_id = 6
), keluar AS (
    UPDATE produk p
    SET stok = p.stok - d.jumlah
    FROM detail_pesanan d
    WHERE d.pesanan_id = 6 AND d.produk_id = p.produk_id
    RETURNING p.produk_id, d.jumlah, p.stok + d.jumlah AS stok_sebelum, p.stok AS stok_sesudah
)
INSERT INTO mutasi_stok
    (produk_id, admin_id, pesanan_id, jenis_mutasi, jumlah, tanggal_mutasi, keterangan, stok_sebelum, stok_sesudah)
SELECT k.produk_id, a.admin_id, 6, 'Keluar', k.jumlah, v.waktu_verifikasi,
       'Penjualan - pesanan #6', k.stok_sebelum, k.stok_sesudah
FROM keluar k
CROSS JOIN verifikasi v
CROSS JOIN (SELECT admin_id FROM admin WHERE email = 'admin@sweetiis.example') AS a
ORDER BY k.produk_id;


-- 9. BUKTI PENERIMAAN: Approved untuk pesanan Completed (#1-#4),
--    Pending untuk pesanan Shipped (#5). Tidak ada file nyata;
--    ukuran_file wajib diisi (1..5 MB) sehingga diberi nilai placeholder 1.
INSERT INTO bukti_penerimaan
    (pesanan_id, admin_id, path_bukti, nama_file, mime_type, ukuran_file,
     status_bukti, tanggal_upload, waktu_verifikasi)
SELECT v.pesanan_id,
       CASE WHEN v.status = 'Approved' THEN a.admin_id END,
       'sample-demo/tanpa-file/' || v.nama_file, v.nama_file, 'image/jpeg', 1,
       v.status, v.diunggah, v.diverifikasi
FROM (
    VALUES
        (1, 'DEMO-bukti-terima-pesanan-1.jpg', 'Approved', TIMESTAMPTZ '2026-12-05 17:00:00+09', TIMESTAMPTZ '2026-12-05 18:00:00+09'),
        (2, 'DEMO-bukti-terima-pesanan-2.jpg', 'Approved', TIMESTAMPTZ '2026-12-08 10:00:00+09', TIMESTAMPTZ '2026-12-08 11:00:00+09'),
        (3, 'DEMO-bukti-terima-pesanan-3.jpg', 'Approved', TIMESTAMPTZ '2026-12-10 09:00:00+09', TIMESTAMPTZ '2026-12-10 10:00:00+09'),
        (4, 'DEMO-bukti-terima-pesanan-4.jpg', 'Approved', TIMESTAMPTZ '2026-12-13 16:00:00+09', TIMESTAMPTZ '2026-12-13 17:00:00+09'),
        (5, 'DEMO-bukti-terima-pesanan-5.jpg', 'Pending',  TIMESTAMPTZ '2026-12-17 09:00:00+09', NULL::TIMESTAMPTZ)
) AS v(pesanan_id, nama_file, status, diunggah, diverifikasi)
CROSS JOIN (SELECT admin_id FROM admin WHERE email = 'admin@sweetiis.example') AS a
ORDER BY v.pesanan_id, v.diunggah;


-- 10. RIWAYAT STATUS PESANAN: setiap langkah, dengan teks seperti aplikasi.
--     pelaku Admin -> admin_id diisi; Customer/System -> admin_id NULL.
--     Kolom 'urutan' menentukan urutan riwayat_id, sehingga langkah yang terjadi
--     pada waktu yang sama (mis. Verified lalu Processing) tercatat berurutan.
INSERT INTO riwayat_status_pesanan
    (pesanan_id, admin_id, jenis_aktivitas, status_sebelumnya, status_baru,
     waktu_perubahan, keterangan, pelaku)
SELECT v.pesanan_id,
       CASE WHEN v.pelaku = 'Admin' THEN a.admin_id END,
       v.jenis, v.sebelum, v.baru, v.waktu, v.keterangan, v.pelaku
FROM (
    VALUES
        -- Pesanan #1: alur lengkap sampai Completed
        ( 1, 1, 'Pesanan',          NULL,              'Waiting Payment', TIMESTAMPTZ '2026-12-05 10:00:00+09', 'Pesanan dibuat dan menunggu pembayaran.', 'Customer'),
        ( 2, 1, 'Pembayaran',       NULL,              'Pending',         TIMESTAMPTZ '2026-12-05 10:20:00+09', 'Bukti pembayaran dikirim (QRIS); menunggu verifikasi Admin.', 'Customer'),
        ( 3, 1, 'Pembayaran',       'Pending',         'Verified',        TIMESTAMPTZ '2026-12-05 11:00:00+09', 'Pembayaran QRIS Rp 100.000 diverifikasi.', 'Admin'),
        ( 4, 1, 'Pesanan',          'Waiting Payment', 'Processing',      TIMESTAMPTZ '2026-12-05 11:00:00+09', 'Pembayaran diverifikasi; stok dikurangi.', 'Admin'),
        ( 5, 1, 'Pengiriman',       'Preparing',       'Shipped',         TIMESTAMPTZ '2026-12-05 14:00:00+09', 'Pesanan dikirim ke penerima. Kurir: Kurir toko (demo).', 'Admin'),
        ( 6, 1, 'Pesanan',          'Processing',      'Shipped',         TIMESTAMPTZ '2026-12-05 14:00:00+09', 'Pesanan dalam pengiriman; menunggu bukti penerimaan Customer.', 'Admin'),
        ( 7, 1, 'Bukti Penerimaan', NULL,              'Pending',         TIMESTAMPTZ '2026-12-05 17:00:00+09', 'Bukti penerimaan dikirim; menunggu pemeriksaan Admin.', 'Customer'),
        ( 8, 1, 'Bukti Penerimaan', 'Pending',         'Approved',        TIMESTAMPTZ '2026-12-05 18:00:00+09', 'Bukti penerimaan disetujui.', 'Admin'),
        ( 9, 1, 'Pengiriman',       'Shipped',         'Delivered',       TIMESTAMPTZ '2026-12-05 18:00:00+09', 'Pesanan diterima Customer.', 'Admin'),
        (10, 1, 'Pesanan',          'Shipped',         'Completed',       TIMESTAMPTZ '2026-12-05 18:00:00+09', 'Pesanan selesai.', 'Admin'),
        -- Pesanan #2
        (11, 2, 'Pesanan',          NULL,              'Waiting Payment', TIMESTAMPTZ '2026-12-07 09:30:00+09', 'Pesanan dibuat dan menunggu pembayaran.', 'Customer'),
        (12, 2, 'Pembayaran',       NULL,              'Pending',         TIMESTAMPTZ '2026-12-07 09:45:00+09', 'Bukti pembayaran dikirim (Transfer Bank); menunggu verifikasi Admin.', 'Customer'),
        (13, 2, 'Pembayaran',       'Pending',         'Verified',        TIMESTAMPTZ '2026-12-07 10:30:00+09', 'Pembayaran Transfer Bank Rp 225.000 diverifikasi.', 'Admin'),
        (14, 2, 'Pesanan',          'Waiting Payment', 'Processing',      TIMESTAMPTZ '2026-12-07 10:30:00+09', 'Pembayaran diverifikasi; stok dikurangi.', 'Admin'),
        (15, 2, 'Pengiriman',       'Preparing',       'Shipped',         TIMESTAMPTZ '2026-12-07 13:00:00+09', 'Pesanan dikirim ke penerima. Kurir: Kurir toko (demo).', 'Admin'),
        (16, 2, 'Pesanan',          'Processing',      'Shipped',         TIMESTAMPTZ '2026-12-07 13:00:00+09', 'Pesanan dalam pengiriman; menunggu bukti penerimaan Customer.', 'Admin'),
        (17, 2, 'Bukti Penerimaan', NULL,              'Pending',         TIMESTAMPTZ '2026-12-08 10:00:00+09', 'Bukti penerimaan dikirim; menunggu pemeriksaan Admin.', 'Customer'),
        (18, 2, 'Bukti Penerimaan', 'Pending',         'Approved',        TIMESTAMPTZ '2026-12-08 11:00:00+09', 'Bukti penerimaan disetujui.', 'Admin'),
        (19, 2, 'Pengiriman',       'Shipped',         'Delivered',       TIMESTAMPTZ '2026-12-08 11:00:00+09', 'Pesanan diterima Customer.', 'Admin'),
        (20, 2, 'Pesanan',          'Shipped',         'Completed',       TIMESTAMPTZ '2026-12-08 11:00:00+09', 'Pesanan selesai.', 'Admin'),
        -- Pesanan #3: bukti bayar pertama ditolak, diunggah ulang
        (21, 3, 'Pesanan',          NULL,              'Waiting Payment', TIMESTAMPTZ '2026-12-09 11:00:00+09', 'Pesanan dibuat dan menunggu pembayaran.', 'Customer'),
        (22, 3, 'Pembayaran',       NULL,              'Pending',         TIMESTAMPTZ '2026-12-09 11:10:00+09', 'Bukti pembayaran dikirim (QRIS); menunggu verifikasi Admin.', 'Customer'),
        (23, 3, 'Pembayaran',       'Pending',         'Rejected',        TIMESTAMPTZ '2026-12-09 11:40:00+09', 'Pembayaran ditolak: Nominal pada bukti pembayaran tidak terbaca (data demo).', 'Admin'),
        (24, 3, 'Pembayaran',       'Rejected',        'Pending',         TIMESTAMPTZ '2026-12-09 12:00:00+09', 'Bukti pembayaran baru dikirim (QRIS); menunggu verifikasi Admin.', 'Customer'),
        (25, 3, 'Pembayaran',       'Pending',         'Verified',        TIMESTAMPTZ '2026-12-09 12:30:00+09', 'Pembayaran QRIS Rp 220.000 diverifikasi.', 'Admin'),
        (26, 3, 'Pesanan',          'Waiting Payment', 'Processing',      TIMESTAMPTZ '2026-12-09 12:30:00+09', 'Pembayaran diverifikasi; stok dikurangi.', 'Admin'),
        (27, 3, 'Pengiriman',       'Preparing',       'Shipped',         TIMESTAMPTZ '2026-12-09 15:00:00+09', 'Pesanan dikirim ke penerima. Kurir: Kurir toko (demo).', 'Admin'),
        (28, 3, 'Pesanan',          'Processing',      'Shipped',         TIMESTAMPTZ '2026-12-09 15:00:00+09', 'Pesanan dalam pengiriman; menunggu bukti penerimaan Customer.', 'Admin'),
        (29, 3, 'Bukti Penerimaan', NULL,              'Pending',         TIMESTAMPTZ '2026-12-10 09:00:00+09', 'Bukti penerimaan dikirim; menunggu pemeriksaan Admin.', 'Customer'),
        (30, 3, 'Bukti Penerimaan', 'Pending',         'Approved',        TIMESTAMPTZ '2026-12-10 10:00:00+09', 'Bukti penerimaan disetujui.', 'Admin'),
        (31, 3, 'Pengiriman',       'Shipped',         'Delivered',       TIMESTAMPTZ '2026-12-10 10:00:00+09', 'Pesanan diterima Customer.', 'Admin'),
        (32, 3, 'Pesanan',          'Shipped',         'Completed',       TIMESTAMPTZ '2026-12-10 10:00:00+09', 'Pesanan selesai.', 'Admin'),
        -- Pesanan #4 (Customer 1 memesan lagi)
        (33, 4, 'Pesanan',          NULL,              'Waiting Payment', TIMESTAMPTZ '2026-12-12 15:00:00+09', 'Pesanan dibuat dan menunggu pembayaran.', 'Customer'),
        (34, 4, 'Pembayaran',       NULL,              'Pending',         TIMESTAMPTZ '2026-12-12 15:15:00+09', 'Bukti pembayaran dikirim (Transfer Bank); menunggu verifikasi Admin.', 'Customer'),
        (35, 4, 'Pembayaran',       'Pending',         'Verified',        TIMESTAMPTZ '2026-12-12 16:00:00+09', 'Pembayaran Transfer Bank Rp 195.000 diverifikasi.', 'Admin'),
        (36, 4, 'Pesanan',          'Waiting Payment', 'Processing',      TIMESTAMPTZ '2026-12-12 16:00:00+09', 'Pembayaran diverifikasi; stok dikurangi.', 'Admin'),
        (37, 4, 'Pengiriman',       'Preparing',       'Shipped',         TIMESTAMPTZ '2026-12-13 09:00:00+09', 'Pesanan dikirim ke penerima. Kurir: Kurir toko (demo).', 'Admin'),
        (38, 4, 'Pesanan',          'Processing',      'Shipped',         TIMESTAMPTZ '2026-12-13 09:00:00+09', 'Pesanan dalam pengiriman; menunggu bukti penerimaan Customer.', 'Admin'),
        (39, 4, 'Bukti Penerimaan', NULL,              'Pending',         TIMESTAMPTZ '2026-12-13 16:00:00+09', 'Bukti penerimaan dikirim; menunggu pemeriksaan Admin.', 'Customer'),
        (40, 4, 'Bukti Penerimaan', 'Pending',         'Approved',        TIMESTAMPTZ '2026-12-13 17:00:00+09', 'Bukti penerimaan disetujui.', 'Admin'),
        (41, 4, 'Pengiriman',       'Shipped',         'Delivered',       TIMESTAMPTZ '2026-12-13 17:00:00+09', 'Pesanan diterima Customer.', 'Admin'),
        (42, 4, 'Pesanan',          'Shipped',         'Completed',       TIMESTAMPTZ '2026-12-13 17:00:00+09', 'Pesanan selesai.', 'Admin'),
        -- Pesanan #5: dikirim, bukti penerimaan menunggu pemeriksaan
        (43, 5, 'Pesanan',          NULL,              'Waiting Payment', TIMESTAMPTZ '2026-12-16 10:00:00+09', 'Pesanan dibuat dan menunggu pembayaran.', 'Customer'),
        (44, 5, 'Pembayaran',       NULL,              'Pending',         TIMESTAMPTZ '2026-12-16 10:10:00+09', 'Bukti pembayaran dikirim (QRIS); menunggu verifikasi Admin.', 'Customer'),
        (45, 5, 'Pembayaran',       'Pending',         'Verified',        TIMESTAMPTZ '2026-12-16 10:45:00+09', 'Pembayaran QRIS Rp 130.000 diverifikasi.', 'Admin'),
        (46, 5, 'Pesanan',          'Waiting Payment', 'Processing',      TIMESTAMPTZ '2026-12-16 10:45:00+09', 'Pembayaran diverifikasi; stok dikurangi.', 'Admin'),
        (47, 5, 'Pengiriman',       'Preparing',       'Shipped',         TIMESTAMPTZ '2026-12-16 14:00:00+09', 'Pesanan dikirim ke penerima. Kurir: Kurir toko (demo).', 'Admin'),
        (48, 5, 'Pesanan',          'Processing',      'Shipped',         TIMESTAMPTZ '2026-12-16 14:00:00+09', 'Pesanan dalam pengiriman; menunggu bukti penerimaan Customer.', 'Admin'),
        (49, 5, 'Bukti Penerimaan', NULL,              'Pending',         TIMESTAMPTZ '2026-12-17 09:00:00+09', 'Bukti penerimaan dikirim; menunggu pemeriksaan Admin.', 'Customer'),
        -- Pesanan #6: sudah dibayar, sedang disiapkan
        (50, 6, 'Pesanan',          NULL,              'Waiting Payment', TIMESTAMPTZ '2026-12-18 13:00:00+09', 'Pesanan dibuat dan menunggu pembayaran.', 'Customer'),
        (51, 6, 'Pembayaran',       NULL,              'Pending',         TIMESTAMPTZ '2026-12-18 13:20:00+09', 'Bukti pembayaran dikirim (Transfer Bank); menunggu verifikasi Admin.', 'Customer'),
        (52, 6, 'Pembayaran',       'Pending',         'Verified',        TIMESTAMPTZ '2026-12-18 14:00:00+09', 'Pembayaran Transfer Bank Rp 115.000 diverifikasi.', 'Admin'),
        (53, 6, 'Pesanan',          'Waiting Payment', 'Processing',      TIMESTAMPTZ '2026-12-18 14:00:00+09', 'Pembayaran diverifikasi; stok dikurangi.', 'Admin'),
        -- Pesanan #7: menunggu verifikasi pembayaran
        (54, 7, 'Pesanan',          NULL,              'Waiting Payment', TIMESTAMPTZ '2026-12-20 19:00:00+09', 'Pesanan dibuat dan menunggu pembayaran.', 'Customer'),
        (55, 7, 'Pembayaran',       NULL,              'Pending',         TIMESTAMPTZ '2026-12-20 19:15:00+09', 'Bukti pembayaran dikirim (QRIS); menunggu verifikasi Admin.', 'Customer'),
        -- Pesanan #8: bukti ditolak, tidak diunggah ulang -> dibatalkan System
        (56, 8, 'Pesanan',          NULL,              'Waiting Payment', TIMESTAMPTZ '2026-12-11 08:00:00+09', 'Pesanan dibuat dan menunggu pembayaran.', 'Customer'),
        (57, 8, 'Pembayaran',       NULL,              'Pending',         TIMESTAMPTZ '2026-12-11 08:30:00+09', 'Bukti pembayaran dikirim (QRIS); menunggu verifikasi Admin.', 'Customer'),
        (58, 8, 'Pembayaran',       'Pending',         'Rejected',        TIMESTAMPTZ '2026-12-11 10:00:00+09', 'Pembayaran ditolak: Bukti pembayaran bukan untuk pesanan ini (data demo).', 'Admin'),
        (59, 8, 'Pesanan',          'Waiting Payment', 'Cancelled',       TIMESTAMPTZ '2026-12-12 10:05:00+09', 'Pesanan kedaluwarsa: bukti pembayaran tidak diunggah ulang dalam batas waktu setelah ditolak.', 'System')
) AS v(urutan, pesanan_id, jenis, sebelum, baru, waktu, keterangan, pelaku)
CROSS JOIN (SELECT admin_id FROM admin WHERE email = 'admin@sweetiis.example') AS a
ORDER BY v.urutan;


-- 11. SEQUENCE pesanan dilanjutkan setelah ID eksplisit
--     (pesanan berikutnya dari aplikasi mendapat ID 9)
SELECT setval(pg_get_serial_sequence('pesanan', 'pesanan_id'),
              (SELECT MAX(pesanan_id) FROM pesanan));


-- 12. PEMERIKSAAN AKHIR: jika ada yang tidak konsisten, seluruh file dibatalkan
DO $$
DECLARE
    n BIGINT;
BEGIN
    -- total_harga = jumlah subtotal + ongkir
    SELECT COUNT(*) INTO n
    FROM pesanan ps
    JOIN pengiriman kr ON kr.pesanan_id = ps.pesanan_id
    WHERE ps.total_harga <> kr.biaya_pengiriman
        + (SELECT SUM(dp.subtotal) FROM detail_pesanan dp WHERE dp.pesanan_id = ps.pesanan_id);
    IF n > 0 THEN RAISE EXCEPTION 'Pemeriksaan gagal: % pesanan dengan total_harga tidak sesuai.', n; END IF;

    -- jumlah_bayar = total_harga
    SELECT COUNT(*) INTO n
    FROM pembayaran b JOIN pesanan ps ON ps.pesanan_id = b.pesanan_id
    WHERE b.jumlah_bayar <> ps.total_harga;
    IF n > 0 THEN RAISE EXCEPTION 'Pemeriksaan gagal: % pembayaran dengan jumlah tidak sesuai.', n; END IF;

    -- rantai mutasi: stok_sebelum = stok_sesudah mutasi sebelumnya (produk yang sama)
    SELECT COUNT(*) INTO n FROM (
        SELECT stok_sebelum,
               LAG(stok_sesudah, 1, 0) OVER (PARTITION BY produk_id
                                             ORDER BY tanggal_mutasi, mutasi_id) AS sesudah_sebelumnya
        FROM mutasi_stok
    ) r
    WHERE r.stok_sebelum <> r.sesudah_sebelumnya;
    IF n > 0 THEN RAISE EXCEPTION 'Pemeriksaan gagal: % mutasi dengan rantai stok terputus.', n; END IF;

    -- stok produk = stok_sesudah mutasi terakhir
    SELECT COUNT(*) INTO n
    FROM produk p
    WHERE p.stok <> (SELECT m.stok_sesudah FROM mutasi_stok m
                     WHERE m.produk_id = p.produk_id
                     ORDER BY m.tanggal_mutasi DESC, m.mutasi_id DESC LIMIT 1);
    IF n > 0 THEN RAISE EXCEPTION 'Pemeriksaan gagal: % produk dengan stok tidak sama dengan mutasi terakhir.', n; END IF;

    -- setiap tabel minimal 3 baris (ketentuan tugas)
    SELECT COUNT(*) INTO n FROM (
        SELECT (SELECT COUNT(*) FROM admin)                  AS c UNION ALL
        SELECT (SELECT COUNT(*) FROM customer)                    UNION ALL
        SELECT (SELECT COUNT(*) FROM kategori)                    UNION ALL
        SELECT (SELECT COUNT(*) FROM tarif_pengiriman)            UNION ALL
        SELECT (SELECT COUNT(*) FROM produk)                      UNION ALL
        SELECT (SELECT COUNT(*) FROM pesanan)                     UNION ALL
        SELECT (SELECT COUNT(*) FROM detail_pesanan)              UNION ALL
        SELECT (SELECT COUNT(*) FROM pembayaran)                  UNION ALL
        SELECT (SELECT COUNT(*) FROM pengiriman)                  UNION ALL
        SELECT (SELECT COUNT(*) FROM mutasi_stok)                 UNION ALL
        SELECT (SELECT COUNT(*) FROM riwayat_status_pesanan)      UNION ALL
        SELECT (SELECT COUNT(*) FROM bukti_penerimaan)
    ) t
    WHERE t.c < 3;
    IF n > 0 THEN RAISE EXCEPTION 'Pemeriksaan gagal: % tabel berisi kurang dari 3 baris.', n; END IF;
END
$$;

COMMIT;


-- =====================================================
-- END OF SAMPLE TRANSACTION DATA
-- Ringkasan isi database setelah 03 + 04 + 08: 3 admin, 5 customer,
-- 3 kategori, 4 tarif, 15 produk, 8 pesanan, 12 detail, 8 pengiriman,
-- 9 pembayaran, 27 mutasi stok, 59 riwayat, 5 bukti penerimaan.
-- =====================================================
