
-- =====================================================
-- SWEETIIS DATABASE
-- FILE: 02_create_tables.sql
-- DBMS: PostgreSQL
-- TOTAL: 12 TABLES
-- =====================================================


-- 1. TABEL CUSTOMER
CREATE TABLE customer (
    customer_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    nama VARCHAR(100) NOT NULL,
    email VARCHAR(150) NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    no_telepon VARCHAR(20) NOT NULL,
    alamat TEXT
);


-- 2. TABEL ADMIN
-- Tidak menggunakan kolom role.
CREATE TABLE admin (
    admin_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    nama VARCHAR(100) NOT NULL,
    email VARCHAR(150) NOT NULL UNIQUE,
    password_hash TEXT NOT NULL
);


-- 3. TABEL KATEGORI
CREATE TABLE kategori (
    kategori_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    nama_kategori VARCHAR(100) NOT NULL UNIQUE,
    deskripsi TEXT
);


-- 4. TABEL PRODUK
CREATE TABLE produk (
    produk_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    kategori_id BIGINT NOT NULL,
    nama_produk VARCHAR(150) NOT NULL,
    deskripsi TEXT,
    harga NUMERIC(12,2) NOT NULL CHECK (harga >= 0),
    stok INTEGER NOT NULL DEFAULT 0 CHECK (stok >= 0),
    status_produk VARCHAR(20) NOT NULL DEFAULT 'Active'
        CHECK (status_produk IN ('Active', 'Draft')),

    FOREIGN KEY (kategori_id)
        REFERENCES kategori(kategori_id)
        ON DELETE RESTRICT
);


-- 5. TABEL PESANAN
CREATE TABLE pesanan (
    pesanan_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    customer_id BIGINT NOT NULL,
    tanggal_pesanan TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    total_harga NUMERIC(12,2) NOT NULL DEFAULT 0
        CHECK (total_harga >= 0),
    status_pesanan VARCHAR(30) NOT NULL DEFAULT 'Waiting Payment'
        CHECK (status_pesanan IN (
            'Waiting Payment',
            'Processing',
            'Shipped',
            'Completed',
            'Cancelled'
        )),

    FOREIGN KEY (customer_id)
        REFERENCES customer(customer_id)
        ON DELETE RESTRICT
);


-- 6. TABEL DETAIL PESANAN
CREATE TABLE detail_pesanan (
    detail_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    pesanan_id BIGINT NOT NULL,
    produk_id BIGINT NOT NULL,
    jumlah INTEGER NOT NULL CHECK (jumlah > 0),
    harga_satuan NUMERIC(12,2) NOT NULL CHECK (harga_satuan >= 0),
    subtotal NUMERIC(12,2) NOT NULL CHECK (subtotal >= 0),

    FOREIGN KEY (pesanan_id)
        REFERENCES pesanan(pesanan_id)
        ON DELETE RESTRICT,

    FOREIGN KEY (produk_id)
        REFERENCES produk(produk_id)
        ON DELETE RESTRICT,

    UNIQUE (pesanan_id, produk_id)
);


-- 7. TABEL PEMBAYARAN
CREATE TABLE pembayaran (
    pembayaran_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    pesanan_id BIGINT NOT NULL,
    admin_id BIGINT,
    tanggal_pembayaran TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    waktu_upload TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    metode_pembayaran VARCHAR(30) NOT NULL
        CHECK (metode_pembayaran IN ('QRIS', 'Transfer Bank')),
    jumlah_bayar NUMERIC(12,2) NOT NULL CHECK (jumlah_bayar > 0),
    bukti_pembayaran TEXT NOT NULL,
    status_pembayaran VARCHAR(20) NOT NULL DEFAULT 'Pending'
        CHECK (status_pembayaran IN ('Pending', 'Verified', 'Rejected')),
    alasan_penolakan TEXT,
    waktu_verifikasi TIMESTAMPTZ,

    FOREIGN KEY (pesanan_id)
        REFERENCES pesanan(pesanan_id)
        ON DELETE RESTRICT,

    FOREIGN KEY (admin_id)
        REFERENCES admin(admin_id)
        ON DELETE RESTRICT,

    CONSTRAINT ck_pembayaran_alasan_penolakan
        CHECK (
            status_pembayaran <> 'Rejected'
            OR NULLIF(BTRIM(alasan_penolakan), '') IS NOT NULL
        ),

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

    CONSTRAINT ck_pembayaran_bukti_tidak_kosong
        CHECK (BTRIM(bukti_pembayaran) <> '')
);


-- Satu pesanan hanya boleh memiliki satu pembayaran
-- Pending atau Verified. Riwayat Rejected tetap disimpan.
CREATE UNIQUE INDEX uq_pembayaran_aktif_per_pesanan
ON pembayaran (pesanan_id)
WHERE status_pembayaran IN ('Pending', 'Verified');


-- 8. TABEL PENGIRIMAN
CREATE TABLE pengiriman (
    pengiriman_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    pesanan_id BIGINT NOT NULL UNIQUE,
    nama_penerima VARCHAR(100) NOT NULL,
    no_telepon VARCHAR(30) NOT NULL,
    alamat_pengiriman TEXT NOT NULL,
    distrik VARCHAR(100) NOT NULL,
    kelurahan VARCHAR(100) NOT NULL,
    biaya_pengiriman NUMERIC(12,2) NOT NULL
        CHECK (biaya_pengiriman >= 0),
    tanggal_pengiriman TIMESTAMPTZ,
    tanggal_diterima TIMESTAMPTZ,
    status_pengiriman VARCHAR(20) NOT NULL DEFAULT 'Preparing'
        CHECK (status_pengiriman IN (
            'Preparing',
            'Shipped',
            'Delivered'
        )),

    FOREIGN KEY (pesanan_id)
        REFERENCES pesanan(pesanan_id)
        ON DELETE RESTRICT,

    CONSTRAINT ck_pengiriman_distrik
        CHECK (BTRIM(distrik) <> ''),

    CONSTRAINT ck_pengiriman_kelurahan
        CHECK (BTRIM(kelurahan) <> '')
);


-- 9. TABEL MUTASI STOK
CREATE TABLE mutasi_stok (
    mutasi_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    produk_id BIGINT NOT NULL,
    admin_id BIGINT,
    pesanan_id BIGINT,
    jenis_mutasi VARCHAR(20) NOT NULL
        CHECK (jenis_mutasi IN ('Masuk', 'Keluar', 'Penyesuaian')),
    jumlah INTEGER NOT NULL CHECK (jumlah > 0),
    stok_sebelum INTEGER NOT NULL CHECK (stok_sebelum >= 0),
    stok_sesudah INTEGER NOT NULL CHECK (stok_sesudah >= 0),
    selisih INTEGER NOT NULL,
    tanggal_mutasi TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    keterangan TEXT,

    FOREIGN KEY (produk_id)
        REFERENCES produk(produk_id)
        ON DELETE RESTRICT,

    FOREIGN KEY (admin_id)
        REFERENCES admin(admin_id)
        ON DELETE RESTRICT,

    FOREIGN KEY (pesanan_id)
        REFERENCES pesanan(pesanan_id)
        ON DELETE RESTRICT,

    CONSTRAINT ck_mutasi_stok_konsisten
        CHECK (
            stok_sesudah - stok_sebelum = selisih
            AND jumlah = ABS(selisih)
            AND (
                (jenis_mutasi = 'Masuk' AND selisih > 0)
                OR
                (jenis_mutasi = 'Keluar' AND selisih < 0)
                OR
                (jenis_mutasi = 'Penyesuaian' AND selisih <> 0)
            )
        )
);


-- 10. TABEL RIWAYAT STATUS PESANAN
CREATE TABLE riwayat_status_pesanan (
    riwayat_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    pesanan_id BIGINT NOT NULL,
    admin_id BIGINT,
    status_sebelumnya VARCHAR(30),
    status_baru VARCHAR(30) NOT NULL,
    jenis_aktivitas VARCHAR(50) NOT NULL,
    pelaku VARCHAR(20) NOT NULL
        CHECK (pelaku IN ('Customer', 'Admin', 'System')),
    waktu_perubahan TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    keterangan TEXT,

    FOREIGN KEY (pesanan_id)
        REFERENCES pesanan(pesanan_id)
        ON DELETE RESTRICT,

    FOREIGN KEY (admin_id)
        REFERENCES admin(admin_id)
        ON DELETE RESTRICT,

    CONSTRAINT ck_riwayat_admin_pelaku
        CHECK (pelaku <> 'Admin' OR admin_id IS NOT NULL)
);


-- 11. TABEL TARIF PENGIRIMAN
CREATE TABLE tarif_pengiriman (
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


-- Satu kombinasi distrik dan kelurahan hanya boleh
-- mempunyai satu tarif aktif.
CREATE UNIQUE INDEX uq_tarif_pengiriman_aktif_lokasi
ON tarif_pengiriman (
    LOWER(BTRIM(distrik)),
    LOWER(BTRIM(kelurahan))
)
WHERE status_tarif = 'Active';


-- 12. TABEL BUKTI PENERIMAAN
CREATE TABLE bukti_penerimaan (
    bukti_penerimaan_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    pengiriman_id BIGINT NOT NULL,
    path_bukti TEXT NOT NULL,
    waktu_upload TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    status_verifikasi VARCHAR(20) NOT NULL DEFAULT 'Pending'
        CHECK (status_verifikasi IN ('Pending', 'Approved', 'Rejected')),
    admin_id BIGINT,
    waktu_verifikasi TIMESTAMPTZ,
    alasan_penolakan TEXT,

    FOREIGN KEY (pengiriman_id)
        REFERENCES pengiriman(pengiriman_id)
        ON DELETE RESTRICT,

    FOREIGN KEY (admin_id)
        REFERENCES admin(admin_id)
        ON DELETE RESTRICT,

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


-- Satu pengiriman hanya boleh memiliki satu bukti
-- Pending atau Approved. Bukti Rejected tetap tersimpan.
CREATE UNIQUE INDEX uq_bukti_penerimaan_aktif_per_pengiriman
ON bukti_penerimaan (pengiriman_id)
WHERE status_verifikasi IN ('Pending', 'Approved');


-- =====================================================
-- END OF SWEETIIS TABLE CREATION
-- TOTAL: 12 TABLES
-- =====================================================
