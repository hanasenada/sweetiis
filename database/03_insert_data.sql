
-- =====================================================
-- SWEETIIS DATABASE
-- FILE: 03_insert_data.sql
-- DATA AWAL KATEGORI, PRODUK, DAN STOK
-- =====================================================

BEGIN;


-- 1. INSERT DATA KATEGORI

INSERT INTO kategori (nama_kategori, deskripsi)
VALUES
    ('Makanan', 'Berbagai pilihan makanan dan dessert Sweetiis'),
    ('Minuman', 'Berbagai pilihan minuman Sweetiis')
ON CONFLICT (nama_kategori) DO NOTHING;


-- 2. INSERT PRODUK MAKANAN DAN MUTASI STOK AWAL

WITH inserted_products AS (
    INSERT INTO produk
        (kategori_id, nama_produk, slug, harga, stok, status_produk)
    SELECT
        k.kategori_id,
        p.nama_produk,
        LOWER(REGEXP_REPLACE(BTRIM(p.nama_produk), '[^a-zA-Z0-9]+', '-', 'g')),
        p.harga,
        20,
        'Active'
    FROM (
        VALUES
            ('Brownie Box', 30000.00::NUMERIC),
            ('Beef Mentai Rice', 45000.00::NUMERIC),
            ('Cookies Classic', 10000.00::NUMERIC),
            ('Sate Taichan', 35000.00::NUMERIC),
            ('Klapetart Oval', 20000.00::NUMERIC),
            ('Dimsum Mentai', 60000.00::NUMERIC),
            ('Mango Sticky Rice', 30000.00::NUMERIC),
            ('Klapetart Large', 115000.00::NUMERIC),
            ('Mentai Chicken Rice', 130000.00::NUMERIC),
            ('Mochi Mix Isi 16', 210000.00::NUMERIC),
            ('Mochi Mangga', 130000.00::NUMERIC),
            ('Mochi Chocolate', 110000.00::NUMERIC)
    ) AS p(nama_produk, harga)
    JOIN kategori k
        ON k.nama_kategori = 'Makanan'
    WHERE NOT EXISTS (
        SELECT 1
        FROM produk existing
        WHERE existing.nama_produk = p.nama_produk
    )
    RETURNING produk_id, stok
)
INSERT INTO mutasi_stok (
    produk_id,
    jenis_mutasi,
    jumlah,
    stok_sebelum,
    stok_sesudah,
    keterangan
)
SELECT
    produk_id,
    'Masuk',
    stok,
    0,
    stok,
    'Stok awal produk Sweetiis'
FROM inserted_products
WHERE stok > 0;


-- 3. INSERT PRODUK MINUMAN DAN MUTASI STOK AWAL

WITH inserted_products AS (
    INSERT INTO produk
        (kategori_id, nama_produk, slug, harga, stok, status_produk)
    SELECT
        k.kategori_id,
        p.nama_produk,
        LOWER(REGEXP_REPLACE(BTRIM(p.nama_produk), '[^a-zA-Z0-9]+', '-', 'g')),
        p.harga,
        20,
        'Active'
    FROM (
        VALUES
            ('Cappucino Cincau', 15000.00::NUMERIC),
            ('Sweet Choco', 25000.00::NUMERIC),
            ('Mango Smoothies', 30000.00::NUMERIC)
    ) AS p(nama_produk, harga)
    JOIN kategori k
        ON k.nama_kategori = 'Minuman'
    WHERE NOT EXISTS (
        SELECT 1
        FROM produk existing
        WHERE existing.nama_produk = p.nama_produk
    )
    RETURNING produk_id, stok
)
INSERT INTO mutasi_stok (
    produk_id,
    jenis_mutasi,
    jumlah,
    stok_sebelum,
    stok_sesudah,
    keterangan
)
SELECT
    produk_id,
    'Masuk',
    stok,
    0,
    stok,
    'Stok awal produk Sweetiis'
FROM inserted_products
WHERE stok > 0;


COMMIT;


-- =====================================================
-- END OF INITIAL DATA
-- =====================================================