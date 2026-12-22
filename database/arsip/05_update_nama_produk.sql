

-- =====================================================
-- PETUNJUK PENGGUNAAN
-- =====================================================
--
-- File ini digunakan untuk database lama yang sudah
-- memiliki data produk dengan nama yang belum sesuai.
--
-- Fungsi:
-- - Memperbaiki nama produk lama.
-- - Tidak mengubah produk_id, harga, stok, dan relasi.
-- - Tidak menghapus data produk.
--
-- PENTING:
-- - File ini bukan pengganti migration database.
-- - Jangan menjalankan ulang 03_insert_data.sql versi baru
--   pada database lama sebelum migration.
-- - Database lama akan diperbarui menggunakan
--   06_migration_v2.sql.
-- - Jika nama lama dan nama baru sudah sama-sama tersedia,
--   periksa hasilnya secara manual sebelum mengambil tindakan.
--
-- Untuk database baru, gunakan urutan:
-- 02_create_tables.sql
-- 03_insert_data.sql
-- 04_insert_sample_data.sql
--
-- =====================================================

BEGIN;

UPDATE produk
SET nama_produk = 'Mochi Mangga'
WHERE nama_produk = 'Mochimangga'
  AND NOT EXISTS (
      SELECT 1 FROM produk WHERE nama_produk = 'Mochi Mangga'
  );

UPDATE produk
SET nama_produk = 'Klapetart Oval'
WHERE nama_produk = 'Klapatart Oval'
  AND NOT EXISTS (
      SELECT 1 FROM produk WHERE nama_produk = 'Klapetart Oval'
  );

UPDATE produk
SET nama_produk = 'Klapetart Large'
WHERE nama_produk = 'Klapatart Large'
  AND NOT EXISTS (
      SELECT 1 FROM produk WHERE nama_produk = 'Klapetart Large'
  );

COMMIT;


-- =====================================================
-- PEMERIKSAAN (hanya membaca data, tidak mengubah apa pun)
-- =====================================================

-- 1. Daftar 15 produk beserta harga, stok, dan status
SELECT p.produk_id, p.nama_produk, k.nama_kategori, p.harga, p.stok, p.status_produk
FROM produk p
JOIN kategori k ON k.kategori_id = p.kategori_id
ORDER BY p.produk_id;

-- 2. Nama lama yang masih tersisa (seharusnya 0 baris)
SELECT produk_id, nama_produk
FROM produk
WHERE nama_produk IN ('Mochimangga', 'Klapatart Oval', 'Klapatart Large');

-- 3. Nama produk ganda (seharusnya 0 baris).
--    Jika ada, JANGAN langsung DELETE: periksa dulu produk_id mana
--    yang dipakai di detail_pesanan / mutasi_stok.
SELECT nama_produk, COUNT(*) AS jumlah
FROM produk
GROUP BY nama_produk
HAVING COUNT(*) > 1;

-- =====================================================
-- END OF UPDATE
-- =====================================================
