-- =====================================================
-- SWEETIIS DATABASE
-- FILE: 02_create_tables.sql
-- DBMS: PostgreSQL 18
-- TOTAL: 12 TABLES
-- Sumber: struktur database sweetiis_db yang aktif
-- Catatan: Jalankan hanya pada database BARU/kosong.
--          Jangan jalankan ulang pada database yang sudah berisi data.
-- =====================================================

BEGIN;

-- 1. ADMIN
CREATE TABLE admin (
    admin_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    nama VARCHAR(100) NOT NULL,
    email VARCHAR(150) NOT NULL UNIQUE,
    password_hash TEXT NOT NULL
);

-- 2. CUSTOMER
CREATE TABLE customer (
    customer_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    nama VARCHAR(100) NOT NULL,
    email VARCHAR(150) NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    no_telepon VARCHAR(20) NOT NULL,
    alamat TEXT,
    jenis_kelamin VARCHAR(20),
    CONSTRAINT ck_customer_jenis_kelamin
        CHECK (
            jenis_kelamin IS NULL
            OR jenis_kelamin IN ('Laki-laki', 'Perempuan')
        )
);

-- 3. KATEGORI
CREATE TABLE kategori (
    kategori_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    nama_kategori VARCHAR(100) NOT NULL UNIQUE,
    deskripsi TEXT,
    CONSTRAINT ck_kategori_nama_tidak_kosong
        CHECK (BTRIM(nama_kategori) <> '')
);

-- 4. TARIF PENGIRIMAN
CREATE TABLE tarif_pengiriman (
    tarif_pengiriman_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    nama_wilayah VARCHAR(150) NOT NULL,
    biaya_pengiriman NUMERIC(12,2) NOT NULL,
    status_tarif VARCHAR(20) NOT NULL DEFAULT 'Active',
    dibuat_oleh_admin_id BIGINT NOT NULL,
    tanggal_dibuat TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    tanggal_diperbarui TIMESTAMPTZ,
    CONSTRAINT chk_nama_wilayah
        CHECK (BTRIM(nama_wilayah) <> ''),
    CONSTRAINT tarif_pengiriman_biaya_pengiriman_check
        CHECK (biaya_pengiriman >= 0),
    CONSTRAINT tarif_pengiriman_status_tarif_check
        CHECK (status_tarif IN ('Active', 'Inactive')),
    CONSTRAINT uq_tarif_pengiriman_wilayah
        UNIQUE (nama_wilayah),
    CONSTRAINT fk_tarif_pengiriman_admin
        FOREIGN KEY (dibuat_oleh_admin_id)
        REFERENCES admin(admin_id)
        ON DELETE RESTRICT
);

-- 5. PRODUK
CREATE TABLE produk (
    produk_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    kategori_id BIGINT NOT NULL,
    nama_produk VARCHAR(150) NOT NULL,
    deskripsi TEXT,
    harga NUMERIC(12,2) NOT NULL,
    stok INTEGER NOT NULL DEFAULT 0,
    status_produk VARCHAR(20) NOT NULL DEFAULT 'Active',
    slug VARCHAR(100) NOT NULL,
    gambar_produk TEXT,
    CONSTRAINT ck_produk_nama_tidak_kosong
        CHECK (BTRIM(nama_produk) <> ''),
    CONSTRAINT ck_produk_slug_tidak_kosong
        CHECK (BTRIM(slug) <> ''),
    CONSTRAINT produk_harga_check
        CHECK (harga >= 0),
    CONSTRAINT produk_stok_check
        CHECK (stok >= 0),
    CONSTRAINT produk_status_produk_check
        CHECK (status_produk IN ('Active', 'Draft')),
    CONSTRAINT produk_slug_unique
        UNIQUE (slug),
    CONSTRAINT produk_kategori_id_fkey
        FOREIGN KEY (kategori_id)
        REFERENCES kategori(kategori_id)
        ON DELETE RESTRICT
);

-- 6. PESANAN
CREATE TABLE pesanan (
    pesanan_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    customer_id BIGINT NOT NULL,
    tanggal_pesanan TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    total_harga NUMERIC(12,2) NOT NULL DEFAULT 0,
    status_pesanan VARCHAR(30) NOT NULL DEFAULT 'Waiting Payment',
    CONSTRAINT pesanan_status_pesanan_check
        CHECK (status_pesanan IN (
            'Waiting Payment', 'Processing', 'Shipped',
            'Completed', 'Cancelled'
        )),
    CONSTRAINT pesanan_total_harga_check
        CHECK (total_harga >= 0),
    CONSTRAINT pesanan_customer_id_fkey
        FOREIGN KEY (customer_id)
        REFERENCES customer(customer_id)
        ON DELETE RESTRICT
);

-- 7. DETAIL PESANAN
CREATE TABLE detail_pesanan (
    detail_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    pesanan_id BIGINT NOT NULL,
    produk_id BIGINT NOT NULL,
    jumlah INTEGER NOT NULL,
    harga_satuan NUMERIC(12,2) NOT NULL,
    subtotal NUMERIC(12,2) NOT NULL,
    nama_produk VARCHAR(150) NOT NULL,
    CONSTRAINT ck_detail_pesanan_nama_produk
        CHECK (BTRIM(nama_produk) <> ''),
    CONSTRAINT ck_detail_pesanan_subtotal
        CHECK (subtotal = harga_satuan * jumlah),
    CONSTRAINT detail_pesanan_harga_satuan_check
        CHECK (harga_satuan >= 0),
    CONSTRAINT detail_pesanan_jumlah_check
        CHECK (jumlah > 0),
    CONSTRAINT detail_pesanan_subtotal_check
        CHECK (subtotal >= 0),
    CONSTRAINT detail_pesanan_pesanan_id_produk_id_key
        UNIQUE (pesanan_id, produk_id),
    CONSTRAINT detail_pesanan_pesanan_id_fkey
        FOREIGN KEY (pesanan_id)
        REFERENCES pesanan(pesanan_id)
        ON DELETE RESTRICT,
    CONSTRAINT detail_pesanan_produk_id_fkey
        FOREIGN KEY (produk_id)
        REFERENCES produk(produk_id)
        ON DELETE RESTRICT
);

-- 8. PEMBAYARAN
CREATE TABLE pembayaran (
    pembayaran_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    pesanan_id BIGINT NOT NULL,
    admin_id BIGINT,
    tanggal_pembayaran TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    metode_pembayaran VARCHAR(30) NOT NULL,
    jumlah_bayar NUMERIC(12,2) NOT NULL,
    bukti_pembayaran TEXT NOT NULL,
    status_pembayaran VARCHAR(20) NOT NULL DEFAULT 'Pending',
    alasan_penolakan TEXT,
    waktu_verifikasi TIMESTAMPTZ,
    nama_file VARCHAR(255) NOT NULL,
    mime_type VARCHAR(100),
    ukuran_file BIGINT,
    CONSTRAINT chk_pembayaran_mime_type
        CHECK (
            mime_type IS NULL
            OR mime_type IN ('image/jpeg', 'image/png', 'image/webp')
        ),
    CONSTRAINT chk_pembayaran_ukuran_file
        CHECK (
            ukuran_file IS NULL
            OR ukuran_file BETWEEN 1 AND 5242880
        ),
    CONSTRAINT ck_pembayaran_alasan_penolakan
        CHECK (
            status_pembayaran <> 'Rejected'
            OR NULLIF(BTRIM(alasan_penolakan), '') IS NOT NULL
        ),
    CONSTRAINT ck_pembayaran_bukti_tidak_kosong
        CHECK (BTRIM(bukti_pembayaran) <> ''),
    CONSTRAINT ck_pembayaran_verifikasi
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
        ),
    CONSTRAINT pembayaran_jumlah_bayar_check
        CHECK (jumlah_bayar > 0),
    CONSTRAINT pembayaran_metode_pembayaran_check
        CHECK (metode_pembayaran IN ('QRIS', 'Transfer Bank')),
    CONSTRAINT pembayaran_status_pembayaran_check
        CHECK (status_pembayaran IN ('Pending', 'Verified', 'Rejected')),
    CONSTRAINT pembayaran_admin_id_fkey
        FOREIGN KEY (admin_id)
        REFERENCES admin(admin_id)
        ON DELETE RESTRICT,
    CONSTRAINT pembayaran_pesanan_id_fkey
        FOREIGN KEY (pesanan_id)
        REFERENCES pesanan(pesanan_id)
        ON DELETE RESTRICT
);

-- Satu pesanan hanya boleh memiliki satu pembayaran aktif
-- (Pending atau Verified). Riwayat Rejected tetap disimpan.
CREATE UNIQUE INDEX uq_pembayaran_aktif_per_pesanan
    ON pembayaran (pesanan_id)
    WHERE status_pembayaran IN ('Pending', 'Verified');

-- 9. PENGIRIMAN
CREATE TABLE pengiriman (
    pengiriman_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    pesanan_id BIGINT NOT NULL,
    alamat_pengiriman TEXT NOT NULL,
    tanggal_pengiriman TIMESTAMPTZ,
    tanggal_diterima TIMESTAMPTZ,
    status_pengiriman VARCHAR(20) NOT NULL DEFAULT 'Preparing',
    nama_penerima VARCHAR(100) NOT NULL,
    no_telepon_penerima VARCHAR(20) NOT NULL,
    tarif_pengiriman_id BIGINT,
    biaya_pengiriman NUMERIC(12,2) NOT NULL DEFAULT 0,
    CONSTRAINT chk_biaya_pengiriman
        CHECK (biaya_pengiriman >= 0),
    CONSTRAINT ck_pengiriman_alamat
        CHECK (BTRIM(alamat_pengiriman) <> ''),
    CONSTRAINT ck_pengiriman_nama_penerima
        CHECK (BTRIM(nama_penerima) <> ''),
    CONSTRAINT ck_pengiriman_no_telepon
        CHECK (BTRIM(no_telepon_penerima) <> ''),
    CONSTRAINT pengiriman_status_pengiriman_check
        CHECK (status_pengiriman IN ('Preparing', 'Shipped', 'Delivered')),
    CONSTRAINT pengiriman_pesanan_id_key
        UNIQUE (pesanan_id),
    CONSTRAINT pengiriman_pesanan_id_fkey
        FOREIGN KEY (pesanan_id)
        REFERENCES pesanan(pesanan_id)
        ON DELETE RESTRICT,
    CONSTRAINT fk_pengiriman_tarif
        FOREIGN KEY (tarif_pengiriman_id)
        REFERENCES tarif_pengiriman(tarif_pengiriman_id)
        ON DELETE RESTRICT
);

-- 10. MUTASI STOK
CREATE TABLE mutasi_stok (
    mutasi_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    produk_id BIGINT NOT NULL,
    admin_id BIGINT,
    pesanan_id BIGINT,
    jenis_mutasi VARCHAR(20) NOT NULL,
    jumlah INTEGER NOT NULL,
    tanggal_mutasi TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    keterangan TEXT,
    stok_sebelum INTEGER NOT NULL,
    stok_sesudah INTEGER NOT NULL,
    CONSTRAINT ck_mutasi_stok_alasan_penyesuaian
        CHECK (
            jenis_mutasi <> 'Penyesuaian'
            OR NULLIF(BTRIM(keterangan), '') IS NOT NULL
        ),
    CONSTRAINT ck_mutasi_stok_perhitungan
        CHECK (
            (jenis_mutasi = 'Masuk'
                AND stok_sesudah = stok_sebelum + jumlah)
            OR
            (jenis_mutasi = 'Keluar'
                AND stok_sebelum >= jumlah
                AND stok_sesudah = stok_sebelum - jumlah)
            OR
            (jenis_mutasi = 'Penyesuaian'
                AND stok_sesudah <> stok_sebelum
                AND ABS(stok_sesudah::BIGINT - stok_sebelum::BIGINT)
                    = jumlah::BIGINT)
        ),
    CONSTRAINT mutasi_stok_jenis_mutasi_check
        CHECK (jenis_mutasi IN ('Masuk', 'Keluar', 'Penyesuaian')),
    CONSTRAINT mutasi_stok_jumlah_check
        CHECK (jumlah > 0),
    CONSTRAINT mutasi_stok_stok_sebelum_check
        CHECK (stok_sebelum >= 0),
    CONSTRAINT mutasi_stok_stok_sesudah_check
        CHECK (stok_sesudah >= 0),
    CONSTRAINT mutasi_stok_admin_id_fkey
        FOREIGN KEY (admin_id)
        REFERENCES admin(admin_id)
        ON DELETE RESTRICT,
    CONSTRAINT mutasi_stok_pesanan_id_fkey
        FOREIGN KEY (pesanan_id)
        REFERENCES pesanan(pesanan_id)
        ON DELETE RESTRICT,
    CONSTRAINT mutasi_stok_produk_id_fkey
        FOREIGN KEY (produk_id)
        REFERENCES produk(produk_id)
        ON DELETE RESTRICT
);

-- 11. RIWAYAT STATUS PESANAN
CREATE TABLE riwayat_status_pesanan (
    riwayat_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    pesanan_id BIGINT NOT NULL,
    admin_id BIGINT,
    status_sebelumnya VARCHAR(30),
    status_baru VARCHAR(30) NOT NULL,
    waktu_perubahan TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    keterangan TEXT,
    jenis_aktivitas VARCHAR(30) NOT NULL DEFAULT 'Pesanan',
    pelaku VARCHAR(20),
    CONSTRAINT chk_riwayat_jenis_aktivitas
        CHECK (jenis_aktivitas IN (
            'Pesanan', 'Pembayaran', 'Pengiriman', 'Bukti Penerimaan'
        )),
    CONSTRAINT ck_riwayat_admin_pelaku
        CHECK (
            pelaku IS NULL
            OR (pelaku = 'Admin' AND admin_id IS NOT NULL)
            OR (pelaku IN ('Customer', 'System') AND admin_id IS NULL)
        ),
    CONSTRAINT ck_riwayat_pelaku
        CHECK (pelaku IS NULL OR pelaku IN ('Customer', 'Admin', 'System')),
    CONSTRAINT ck_riwayat_status_sesuai_aktivitas
        CHECK (
            (
                jenis_aktivitas = 'Pesanan'
                AND status_baru IN (
                    'Waiting Payment', 'Processing', 'Shipped',
                    'Completed', 'Cancelled'
                )
                AND (
                    status_sebelumnya IS NULL
                    OR status_sebelumnya IN (
                        'Waiting Payment', 'Processing', 'Shipped',
                        'Completed', 'Cancelled'
                    )
                )
            )
            OR
            (
                jenis_aktivitas = 'Pembayaran'
                AND status_baru IN ('Pending', 'Verified', 'Rejected')
                AND (
                    status_sebelumnya IS NULL
                    OR status_sebelumnya IN ('Pending', 'Verified', 'Rejected')
                )
            )
            OR
            (
                jenis_aktivitas = 'Pengiriman'
                AND status_baru IN ('Preparing', 'Shipped', 'Delivered')
                AND (
                    status_sebelumnya IS NULL
                    OR status_sebelumnya IN ('Preparing', 'Shipped', 'Delivered')
                )
            )
            OR
            (
                jenis_aktivitas = 'Bukti Penerimaan'
                AND status_baru IN ('Pending', 'Approved', 'Rejected')
                AND (
                    status_sebelumnya IS NULL
                    OR status_sebelumnya IN ('Pending', 'Approved', 'Rejected')
                )
            )
        ),
    CONSTRAINT riwayat_status_pesanan_admin_id_fkey
        FOREIGN KEY (admin_id)
        REFERENCES admin(admin_id)
        ON DELETE RESTRICT,
    CONSTRAINT riwayat_status_pesanan_pesanan_id_fkey
        FOREIGN KEY (pesanan_id)
        REFERENCES pesanan(pesanan_id)
        ON DELETE RESTRICT
);

-- 12. BUKTI PENERIMAAN
CREATE TABLE bukti_penerimaan (
    bukti_penerimaan_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    pesanan_id BIGINT NOT NULL,
    admin_id BIGINT,
    path_bukti TEXT NOT NULL,
    nama_file VARCHAR(255) NOT NULL,
    mime_type VARCHAR(100) NOT NULL,
    ukuran_file BIGINT NOT NULL,
    status_bukti VARCHAR(20) NOT NULL DEFAULT 'Pending',
    tanggal_upload TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    waktu_verifikasi TIMESTAMPTZ,
    alasan_penolakan TEXT,
    CONSTRAINT bukti_penerimaan_mime_type_check
        CHECK (mime_type IN ('image/jpeg', 'image/png', 'image/webp')),
    CONSTRAINT bukti_penerimaan_status_bukti_check
        CHECK (status_bukti IN ('Pending', 'Approved', 'Rejected')),
    CONSTRAINT bukti_penerimaan_ukuran_file_check
        CHECK (ukuran_file BETWEEN 1 AND 5242880),
    CONSTRAINT chk_bukti_penerimaan_alasan
        CHECK (
            status_bukti <> 'Rejected'
            OR NULLIF(BTRIM(alasan_penolakan), '') IS NOT NULL
        ),
    CONSTRAINT chk_bukti_penerimaan_verifikasi
        CHECK (
            (
                status_bukti = 'Pending'
                AND admin_id IS NULL
                AND waktu_verifikasi IS NULL
            )
            OR
            (
                status_bukti IN ('Approved', 'Rejected')
                AND admin_id IS NOT NULL
                AND waktu_verifikasi IS NOT NULL
            )
        ),
    CONSTRAINT ck_bukti_penerimaan_nama_file_tidak_kosong
        CHECK (BTRIM(nama_file) <> ''),
    CONSTRAINT ck_bukti_penerimaan_path_tidak_kosong
        CHECK (BTRIM(path_bukti) <> ''),
    CONSTRAINT fk_bukti_penerimaan_admin
        FOREIGN KEY (admin_id)
        REFERENCES admin(admin_id)
        ON DELETE RESTRICT,
    CONSTRAINT fk_bukti_penerimaan_pesanan
        FOREIGN KEY (pesanan_id)
        REFERENCES pesanan(pesanan_id)
        ON DELETE RESTRICT
);

-- Indeks tambahan dari database aktif.
CREATE INDEX idx_bukti_penerimaan_admin
    ON bukti_penerimaan (admin_id);
CREATE INDEX idx_bukti_penerimaan_pesanan
    ON bukti_penerimaan (pesanan_id, tanggal_upload DESC);
CREATE UNIQUE INDEX uq_bukti_penerimaan_aktif_per_pesanan
    ON bukti_penerimaan (pesanan_id)
    WHERE status_bukti IN ('Pending', 'Approved');

CREATE INDEX idx_mutasi_stok_admin
    ON mutasi_stok (admin_id);
CREATE INDEX idx_mutasi_stok_pesanan
    ON mutasi_stok (pesanan_id);
CREATE INDEX idx_mutasi_stok_produk
    ON mutasi_stok (produk_id);

CREATE INDEX idx_pembayaran_admin
    ON pembayaran (admin_id);

CREATE INDEX idx_pengiriman_tarif
    ON pengiriman (tarif_pengiriman_id);

CREATE INDEX idx_pesanan_customer
    ON pesanan (customer_id);

CREATE INDEX idx_produk_kategori
    ON produk (kategori_id);

CREATE INDEX idx_riwayat_admin
    ON riwayat_status_pesanan (admin_id);
CREATE INDEX idx_riwayat_pesanan
    ON riwayat_status_pesanan (pesanan_id);

CREATE INDEX idx_tarif_pengiriman_admin
    ON tarif_pengiriman (dibuat_oleh_admin_id);

COMMIT;

-- =====================================================
-- END OF SWEETIIS TABLE CREATION
-- TOTAL: 12 TABLES
-- =====================================================
