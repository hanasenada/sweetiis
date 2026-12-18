
-- =====================================================
-- SWEETIIS DATABASE
-- FILE: 06_migration_v2.sql
-- MIGRATION: 10 TABLES -> 12 TABLES
-- DBMS: PostgreSQL 18
--
-- PENTING:
-- Untuk database lama sweetiis_db.
-- Jangan jalankan pada database yang masih digunakan
-- untuk transaksi tanpa membuat backup terlebih dahulu.
-- =====================================================

BEGIN;


-- =====================================================
-- 1. ADMIN
-- Menghapus role karena hanya ada Admin dan Customer.
-- =====================================================

ALTER TABLE public.admin
DROP COLUMN IF EXISTS role;


-- =====================================================
-- 2. PENGIRIMAN
-- Menambahkan data penerima dan alamat terstruktur.
-- =====================================================

ALTER TABLE public.pengiriman
    ADD COLUMN IF NOT EXISTS nama_penerima VARCHAR(100),
    ADD COLUMN IF NOT EXISTS no_telepon VARCHAR(30),
    ADD COLUMN IF NOT EXISTS distrik VARCHAR(100),
    ADD COLUMN IF NOT EXISTS kelurahan VARCHAR(100),
    ADD COLUMN IF NOT EXISTS biaya_pengiriman NUMERIC(12,2);

-- Mengambil nama dan nomor telepon dari Customer.
UPDATE public.pengiriman p
SET
    nama_penerima = COALESCE(p.nama_penerima, c.nama),
    no_telepon = COALESCE(p.no_telepon, c.no_telepon)
FROM public.pesanan o
JOIN public.customer c
    ON c.customer_id = o.customer_id
WHERE p.pesanan_id = o.pesanan_id;

-- Pastikan data penerima berhasil dilengkapi.
DO $$
BEGIN
    IF EXISTS (
        SELECT 1
        FROM public.pengiriman
        WHERE nama_penerima IS NULL
           OR no_telepon IS NULL
    ) THEN
        RAISE EXCEPTION
            'Migration dibatalkan: data penerima atau telepon masih kosong.';
    END IF;
END $$;

ALTER TABLE public.pengiriman
    ALTER COLUMN nama_penerima SET NOT NULL,
    ALTER COLUMN no_telepon SET NOT NULL;

-- Data distrik, kelurahan, dan ongkir lama tetap NULL.
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conname = 'ck_pengiriman_biaya_nonnegatif'
          AND conrelid = 'public.pengiriman'::regclass
    ) THEN
        ALTER TABLE public.pengiriman
        ADD CONSTRAINT ck_pengiriman_biaya_nonnegatif
        CHECK (
            biaya_pengiriman IS NULL
            OR biaya_pengiriman >= 0
        );
    END IF;
END $$;

ALTER TABLE public.pengiriman
ADD CONSTRAINT ck_pengiriman_distrik
CHECK (
    distrik IS NULL OR BTRIM(distrik) <> ''
);

ALTER TABLE public.pengiriman
ADD CONSTRAINT ck_pengiriman_kelurahan
CHECK (
    kelurahan IS NULL OR BTRIM(kelurahan) <> ''
);

-- =====================================================
-- 3. PEMBAYARAN
-- Waktu upload lama tidak direkonstruksi.
-- =====================================================

ALTER TABLE public.pembayaran
ADD COLUMN IF NOT EXISTS waktu_upload TIMESTAMPTZ;

ALTER TABLE public.pembayaran
ALTER COLUMN waktu_upload SET DEFAULT CURRENT_TIMESTAMP;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conname = 'ck_pembayaran_alasan_penolakan'
          AND conrelid = 'public.pembayaran'::regclass
    ) THEN
        ALTER TABLE public.pembayaran
        ADD CONSTRAINT ck_pembayaran_alasan_penolakan
        CHECK (
            status_pembayaran <> 'Rejected'
            OR NULLIF(BTRIM(alasan_penolakan), '') IS NOT NULL
        );
    END IF;
END $$;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conname = 'ck_pembayaran_verifikasi'
          AND conrelid = 'public.pembayaran'::regclass
    ) THEN
        ALTER TABLE public.pembayaran
        ADD CONSTRAINT ck_pembayaran_verifikasi
        CHECK (
            (
                status_pembayaran = 'Pending'
                AND admin_id IS NULL
                AND waktu_verifikasi IS NULL
            )
            OR
            (
                status_pembayaran IN ('Verified', 'Rejected')
                AND admin_id IS NOT NULL
                AND waktu_verifikasi IS NOT NULL
            )
        );
    END IF;
END $$;

-- Satu pembayaran aktif (Pending/Verified) per pesanan.
ALTER TABLE public.pembayaran
ADD CONSTRAINT ck_pembayaran_bukti_tidak_kosong
CHECK (BTRIM(bukti_pembayaran) <> '');

CREATE UNIQUE INDEX IF NOT EXISTS
    uq_pembayaran_aktif_per_pesanan
ON public.pembayaran (pesanan_id)
WHERE status_pembayaran IN ('Pending', 'Verified');

-- Indeks ini redundant karena sudah tercakup oleh
-- indeks pembayaran aktif.
DROP INDEX IF EXISTS public.uq_pembayaran_verified_per_pesanan;


-- =====================================================
-- 4. MUTASI STOK
-- Menambahkan stok sebelum, sesudah, dan selisih.
-- =====================================================

ALTER TABLE public.mutasi_stok
    ADD COLUMN IF NOT EXISTS stok_sebelum INTEGER,
    ADD COLUMN IF NOT EXISTS stok_sesudah INTEGER,
    ADD COLUMN IF NOT EXISTS selisih INTEGER;

-- Berdasarkan audit, seluruh 15 data lama merupakan
-- stok awal sebanyak 20 unit untuk setiap produk.
UPDATE public.mutasi_stok
SET
    stok_sebelum = 0,
    stok_sesudah = jumlah,
    selisih = jumlah
WHERE jenis_mutasi = 'Masuk'
  AND keterangan = 'Stok awal produk Sweetiis'
  AND jumlah = 20
  AND stok_sebelum IS NULL
  AND stok_sesudah IS NULL
  AND selisih IS NULL;

-- Jangan mengarang riwayat jika ada transaksi lain.
DO $$
BEGIN
    IF EXISTS (
        SELECT 1
        FROM public.mutasi_stok
        WHERE stok_sebelum IS NULL
           OR stok_sesudah IS NULL
           OR selisih IS NULL
    ) THEN
        RAISE EXCEPTION
            'Migration dibatalkan: ada riwayat stok yang belum dapat direkonstruksi.';
    END IF;
END $$;

ALTER TABLE public.mutasi_stok
    ALTER COLUMN stok_sebelum SET NOT NULL,
    ALTER COLUMN stok_sesudah SET NOT NULL,
    ALTER COLUMN selisih SET NOT NULL;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conname = 'ck_mutasi_stok_konsisten'
          AND conrelid = 'public.mutasi_stok'::regclass
    ) THEN
        ALTER TABLE public.mutasi_stok
        ADD CONSTRAINT ck_mutasi_stok_konsisten
        CHECK (
            stok_sebelum >= 0
            AND stok_sesudah >= 0
            AND stok_sesudah - stok_sebelum = selisih
            AND jumlah = ABS(selisih)
            AND (
                (jenis_mutasi = 'Masuk' AND selisih > 0)
                OR
                (jenis_mutasi = 'Keluar' AND selisih < 0)
                OR
                (jenis_mutasi = 'Penyesuaian' AND selisih <> 0)
            )
        );
    END IF;
END $$;


-- =====================================================
-- 5. RIWAYAT STATUS PESANAN
-- Riwayat lama tidak diberi pelaku atau aktivitas palsu.
-- =====================================================

ALTER TABLE public.riwayat_status_pesanan
    ADD COLUMN IF NOT EXISTS jenis_aktivitas VARCHAR(50),
    ADD COLUMN IF NOT EXISTS pelaku VARCHAR(20);

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conname = 'ck_riwayat_pelaku'
          AND conrelid = 'public.riwayat_status_pesanan'::regclass
    ) THEN
        ALTER TABLE public.riwayat_status_pesanan
        ADD CONSTRAINT ck_riwayat_pelaku
        CHECK (
            pelaku IS NULL
            OR pelaku IN ('Customer', 'Admin', 'System')
        );
    END IF;
END $$;

ALTER TABLE public.riwayat_status_pesanan
ADD CONSTRAINT ck_riwayat_admin_pelaku
CHECK (
    pelaku <> 'Admin'
    OR admin_id IS NOT NULL
);

-- =====================================================
-- 6. TARIF PENGIRIMAN
-- Satu tarif aktif per distrik dan kelurahan.
-- =====================================================

CREATE TABLE IF NOT EXISTS public.tarif_pengiriman (
    tarif_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    distrik VARCHAR(100) NOT NULL,
    kelurahan VARCHAR(100) NOT NULL,
    biaya_pengiriman NUMERIC(12,2) NOT NULL
        CHECK (biaya_pengiriman >= 0),
    status_tarif VARCHAR(20) NOT NULL DEFAULT 'Active'
        CHECK (status_tarif IN ('Active', 'Inactive')),
    tanggal_dibuat TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    tanggal_diubah TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT ck_tarif_distrik
        CHECK (BTRIM(distrik) <> ''),

    CONSTRAINT ck_tarif_kelurahan
        CHECK (BTRIM(kelurahan) <> '')
);

CREATE UNIQUE INDEX IF NOT EXISTS
    uq_tarif_pengiriman_aktif_lokasi
ON public.tarif_pengiriman (
    LOWER(BTRIM(distrik)),
    LOWER(BTRIM(kelurahan))
)
WHERE status_tarif = 'Active';


-- =====================================================
-- 7. BUKTI PENERIMAAN
-- Riwayat upload tetap tersimpan.
-- =====================================================

CREATE TABLE IF NOT EXISTS public.bukti_penerimaan (
    bukti_penerimaan_id BIGINT
        GENERATED ALWAYS AS IDENTITY PRIMARY KEY,

    pengiriman_id BIGINT NOT NULL,
    path_bukti TEXT NOT NULL,
    waktu_upload TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    status_verifikasi VARCHAR(20) NOT NULL DEFAULT 'Pending',
    admin_id BIGINT,
    waktu_verifikasi TIMESTAMPTZ,
    alasan_penolakan TEXT,

    CONSTRAINT fk_bukti_penerimaan_pengiriman
        FOREIGN KEY (pengiriman_id)
        REFERENCES public.pengiriman (pengiriman_id)
        ON DELETE RESTRICT,

    CONSTRAINT fk_bukti_penerimaan_admin
        FOREIGN KEY (admin_id)
        REFERENCES public.admin (admin_id)
        ON DELETE RESTRICT,

    CONSTRAINT ck_bukti_penerimaan_status
        CHECK (
            status_verifikasi IN ('Pending', 'Approved', 'Rejected')
        ),

    CONSTRAINT ck_bukti_penerimaan_path
        CHECK (BTRIM(path_bukti) <> ''),

    CONSTRAINT ck_bukti_penerimaan_verifikasi
        CHECK (
            (
                status_verifikasi = 'Pending'
                AND admin_id IS NULL
                AND waktu_verifikasi IS NULL
            )
            OR
            (
                status_verifikasi IN ('Approved', 'Rejected')
                AND admin_id IS NOT NULL
                AND waktu_verifikasi IS NOT NULL
            )
        )
);

-- Satu bukti Pending atau Approved per pengiriman.
-- Bukti Rejected tetap disimpan sebagai riwayat.
CREATE UNIQUE INDEX IF NOT EXISTS
    uq_bukti_penerimaan_aktif_per_pengiriman
ON public.bukti_penerimaan (pengiriman_id)
WHERE status_verifikasi IN ('Pending', 'Approved');


-- =====================================================
-- 8. PEMERIKSAAN AKHIR
-- =====================================================

DO $$
BEGIN
    IF (
        SELECT COUNT(*)
        FROM information_schema.tables
        WHERE table_schema = 'public'
          AND table_type = 'BASE TABLE'
          AND table_name IN (
              'admin',
              'customer',
              'kategori',
              'produk',
              'pesanan',
              'detail_pesanan',
              'pembayaran',
              'pengiriman',
              'mutasi_stok',
              'riwayat_status_pesanan',
              'tarif_pengiriman',
              'bukti_penerimaan'
          )
    ) <> 12 THEN
        RAISE EXCEPTION
            'Migration dibatalkan: jumlah tabel target tidak sesuai.';
    END IF;
END $$;


-- =====================================================
-- MIGRATION SELESAI
-- =====================================================

COMMIT;
