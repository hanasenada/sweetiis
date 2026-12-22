-- =====================================================================
-- SWEETIIS - MIGRATION 07: kolom nomor_resi pada tabel pengiriman
-- =====================================================================
-- Tujuan : menyimpan nomor resi kurir agar dapat dilihat Admin dan
--          Customer (halaman Order Status).
-- Disetujui: Tahap 6 (opsi A). Rollback: 07_tambah_nomor_resi_rollback.sql
--
-- Dampak:
--   - Hanya MENAMBAH satu kolom NULLABLE tanpa DEFAULT. Di PostgreSQL ini
--     hanya perubahan katalog (tabel tidak ditulis ulang), cepat, dan tidak
--     mengubah data pengiriman yang sudah ada (nilainya NULL = belum ada resi).
--   - Tidak ada kolom/constraint lain yang diubah atau dihapus.
--   - CHECK: resi kosong/spasi tidak boleh disimpan (gunakan NULL).
--
-- Urutan penerapan: jalankan migration ini SEBELUM backend versi Tahap 6
-- dijalankan pada database tersebut (model Pengiriman membaca kolom ini).
-- Periksa hasilnya dengan: flask --app backend/app check-schema
--
-- JANGAN dijalankan pada sweetiis_db tanpa persetujuan terpisah.
-- Script ini aman dijalankan ulang (IF NOT EXISTS / pemeriksaan constraint).
-- =====================================================================

BEGIN;

-- Gagal cepat jika tabel sedang dikunci lama oleh transaksi lain
SET LOCAL lock_timeout = '5s';

ALTER TABLE pengiriman
    ADD COLUMN IF NOT EXISTS nomor_resi VARCHAR(50);

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'ck_pengiriman_nomor_resi'
          AND conrelid = 'pengiriman'::regclass
    ) THEN
        ALTER TABLE pengiriman
            ADD CONSTRAINT ck_pengiriman_nomor_resi
            CHECK (nomor_resi IS NULL OR BTRIM(nomor_resi) <> '');
    END IF;
END
$$;

COMMENT ON COLUMN pengiriman.nomor_resi IS
    'Nomor resi kurir (opsional). NULL = belum ada/tidak memakai kurir ber-resi.';

COMMIT;
