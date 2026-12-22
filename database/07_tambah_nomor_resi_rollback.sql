-- =====================================================================
-- SWEETIIS - ROLLBACK MIGRATION 07: hapus kolom pengiriman.nomor_resi
-- =====================================================================
-- PERINGATAN: rollback MENGHAPUS seluruh nomor resi yang sudah diisi.
-- Sebelum menjalankan pada database yang berisi data asli, simpan dulu
-- salinannya, misalnya:
--   \copy (SELECT pengiriman_id, pesanan_id, nomor_resi FROM pengiriman
--          WHERE nomor_resi IS NOT NULL) TO 'backup_nomor_resi.csv' CSV HEADER
--
-- Setelah rollback, backend versi Tahap 6 TIDAK dapat dipakai pada database
-- tersebut (model membaca kolom nomor_resi); kembalikan juga kode backend
-- ke versi sebelum Tahap 6.
-- =====================================================================

BEGIN;

SET LOCAL lock_timeout = '5s';

ALTER TABLE pengiriman DROP CONSTRAINT IF EXISTS ck_pengiriman_nomor_resi;
ALTER TABLE pengiriman DROP COLUMN IF EXISTS nomor_resi;

COMMIT;
