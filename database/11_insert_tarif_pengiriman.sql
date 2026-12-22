-- =====================================================================
-- 11_insert_tarif_pengiriman.sql
-- Tarif pengiriman resmi Sweetiis - wilayah Timika (11 wilayah, 3 zona).
--
--   Zona 1 - Dekat       : Koperapoka, Timika Indah, Pasar Sentral, Sempan  Rp10.000
--   Zona 2 - Menengah    : Timika Jaya, Wanagon, Kebun Sirih, Perintis,
--                          Otomona                                         Rp15.000
--   Zona 3 - Lebih Jauh  : Kwamki, Dingo Narama                            Rp20.000
--
-- Sifat skrip:
-- - Aman dijalankan ulang: wilayah yang sudah ada (nama sama, tanpa membedakan
--   huruf besar kecil) dilewati, tidak dibuat ganda, dan biayanya tidak ditimpa.
-- - Tidak mengubah struktur tabel. Kolom status_tarif memakai nilai bawaan
--   'Active'; aplikasi tidak lagi memakai status Active/Inactive.
-- - Tabel tidak punya kolom zona; zona hanya tercatat di komentar ini.
-- - Biaya disimpan sebagai rupiah bulat (NUMERIC(12,2) -> 10000.00).
-- - dibuat_oleh_admin_id = Admin dengan admin_id terkecil; skrip berhenti
--   jika belum ada Admin.
-- - Hanya untuk database pengembangan sweetiis_dev. Database lain ditolak
--   sebelum ada perubahan.
--
-- Cara menjalankan:
--   psql -d sweetiis_dev -v ON_ERROR_STOP=1 -f database/11_insert_tarif_pengiriman.sql
-- =====================================================================

BEGIN;

DO $$
BEGIN
    IF current_database() <> 'sweetiis_dev' THEN
        RAISE EXCEPTION 'Skrip 11 hanya untuk sweetiis_dev (sekarang: %). Tidak ada perubahan.',
            current_database();
    END IF;
    IF NOT EXISTS (SELECT 1 FROM admin) THEN
        RAISE EXCEPTION 'Belum ada Admin. Tidak ada perubahan.';
    END IF;
END $$;

INSERT INTO tarif_pengiriman (nama_wilayah, biaya_pengiriman, dibuat_oleh_admin_id)
SELECT b.nama_wilayah, b.biaya_pengiriman, (SELECT MIN(admin_id) FROM admin)
FROM (VALUES
    -- Zona 1 - Dekat
    (1,  'Koperapoka',    10000),
    (2,  'Timika Indah',  10000),
    (3,  'Pasar Sentral', 10000),
    (4,  'Sempan',        10000),
    -- Zona 2 - Menengah
    (5,  'Timika Jaya',   15000),
    (6,  'Wanagon',       15000),
    (7,  'Kebun Sirih',   15000),
    (8,  'Perintis',      15000),
    (9,  'Otomona',       15000),
    -- Zona 3 - Lebih Jauh
    (10, 'Kwamki',        20000),
    (11, 'Dingo Narama',  20000)
) AS b(urutan, nama_wilayah, biaya_pengiriman)
WHERE NOT EXISTS (
    SELECT 1 FROM tarif_pengiriman t
    WHERE lower(btrim(t.nama_wilayah)) = lower(btrim(b.nama_wilayah))
)
ORDER BY b.urutan;

COMMIT;

-- Verifikasi
SELECT tarif_pengiriman_id, nama_wilayah, biaya_pengiriman
FROM tarif_pengiriman
ORDER BY biaya_pengiriman, tarif_pengiriman_id;
