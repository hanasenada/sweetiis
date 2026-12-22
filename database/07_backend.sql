-- =====================================================
-- SWEETIIS DATABASE
-- FILE: 07_backend.sql
-- KOLOM TAMBAHAN UNTUK BACKEND (folder backend/)
--
-- - Tetap 12 tabel; file ini hanya menambah kolom.
-- - Tidak menghapus data dan tidak mengubah harga atau stok.
-- - Aman dijalankan lebih dari sekali.
-- - Dijalankan otomatis oleh "npm run setup". Untuk database
--   lama (10 tabel), jalankan 06_migration_v2.sql lebih dulu.
-- =====================================================

BEGIN;


-- 1. CUSTOMER: jenis kelamin dari formulir pendaftaran
ALTER TABLE customer
    ADD COLUMN IF NOT EXISTS jenis_kelamin VARCHAR(20)
        CHECK (jenis_kelamin IN ('Laki-laki', 'Perempuan'));


-- 2. PRODUK
-- slug            : ID produk di website (mis. brownie-box)
-- gambar          : path foto (images/... atau uploads/products/...)
-- halaman_detail  : halaman detail khusus; NULL = detail.html?id=slug
-- urutan          : urutan tampil, kecil lebih dulu
-- tanggal_dihapus : terisi jika dihapus Admin. Baris tetap disimpan
--                   karena dipakai detail_pesanan dan mutasi_stok.
ALTER TABLE produk
    ADD COLUMN IF NOT EXISTS slug VARCHAR(80),
    ADD COLUMN IF NOT EXISTS gambar TEXT,
    ADD COLUMN IF NOT EXISTS halaman_detail VARCHAR(100),
    ADD COLUMN IF NOT EXISTS urutan INTEGER,
    ADD COLUMN IF NOT EXISTS tanggal_dihapus TIMESTAMPTZ;

WITH bawaan (urutan, slug, nama, nama_lama, gambar, halaman, deskripsi) AS (
    VALUES
        (1, 'brownie-box', 'Brownie Box', NULL, 'images/brownie.jpeg', 'product-detail.html',
         'Brownie cokelat premium dengan tekstur fudgy, lembut di dalam, dan kaya rasa cokelat di setiap gigitan.'),
        (2, 'beef-mentai-rice', 'Beef Mentai Rice', NULL, 'images/mentai chicken rice.jpeg', 'beef-mentai-detail.html',
         'Perpaduan nasi hangat, potongan daging sapi gurih, dan saus mentai creamy melimpah yang dibakar hingga harum, dalam porsi lebih besar yang bikin makan lebih puas, cocok dinikmati sendiri maupun sharing bersama orang tersayang.'),
        (3, 'cookies-classic', 'Cookies Classic', NULL, 'images/cookies.jpg', 'cookies-classic-detail.html',
         'Dengan tekstur renyah di luar dan lembut di dalam, dipadukan dengan chocolate chips premium yang manis dan lezat di setiap gigitan.'),
        (4, 'sate-taichan', 'Sate Taichan', NULL, 'images/sate taichan.jpeg', 'sate-taichan-detail.html',
         'Sate Taichan dengan daging ayam lembut yang dibakar sempurna, disajikan dengan nasi hangat dan sambal khas yang gurih pedas menggugah selera.'),
        (5, 'cappucino-cincau', 'Cappucino Cincau', NULL, 'images/cappucino cincau.jpeg', 'cappucino-cincau-detail.html',
         'Perpaduan kopi cappuccino creamy dan cincau lembut yang menyegarkan di setiap tegukan. Disajikan dingin dengan rasa manis yang pas.'),
        (6, 'klapatart-large', 'Klapetart Large', 'Klapatart Large', 'images/Klapatart Large.jpeg', 'klapatart-large-detail.html',
         'Hadir dalam porsi lebih besar dengan topping premium yang lebih melimpah, cocok untuk sharing bersama keluarga atau menemani momen spesial agar terasa lebih puas dan berkesan.'),
        (7, 'dimsum-mentai', 'Dimsum Mentai', NULL, 'images/dimsum mentai.jpeg', 'dimsum-mentai-detail.html',
         'Dimsum lembut dan saus mentai creamy melimpah yang dibakar hingga harum dan gurih, menghadirkan rasa savory dan lumer di setiap gigitan bikin menu satu ini jadi comfort food favorit yang nagih banget.'),
        (8, 'mango-sticky-rice', 'Mango Sticky Rice', NULL, 'images/mango sticky rice.jpeg', 'mango-sticky-rice-detail.html',
         'Perpaduan mangga manis segar, sticky rice lembut, dan saus creamy melimpah yang lumer di setiap suapan, bikin dessert ini jadi favorit untuk dinikmati kapan saja.'),
        (9, 'mentai-chicken-rice', 'Mentai Chicken Rice', NULL, 'images/Beef mentai rice regular.jpeg', 'mentai-chicken-rice-detail.html',
         'Dengan perpaduan nasi hangat, daging ayam lembut, dan saus mentai creamy yang gurih serta lumer di setiap gigitan.'),
        (10, 'mochi-mangga', 'Mochi Mangga', 'Mochimangga', 'images/mochi mangga.jpg', 'mochi-mangga-detail.html',
         'Dengan tekstur lembut dan kenyal, mochi ini dipadukan isian whipped cream creamy serta potongan buah mangga segar yang lumer manis di setiap gigitan.'),
        (11, 'mango-smoothies', 'Mango Smoothies', NULL, 'images/mango smoothies.jpg', 'mango-smoothies-detail.html',
         'Dengan mangga segar, tekstur creamy lembut, dan topping melimpah yang menyegarkan di setiap tegukan. Manisnya yang pas bikin sekali coba langsung jatuh hati.'),
        (12, 'mochi-chocolate', 'Mochi Chocolate', NULL, 'images/mochi chocolate.jpg', 'mochi-chocolate-detail.html',
         'Dengan tekstur lembut dan kenyal serta isian cokelat creamy yang lumer di setiap gigitan. Rasa cokelatnya yang manis dan pas bikin dessert ini jadi favorit para pecinta chocolate.'),
        (13, 'sweet-choco', 'Sweet Choco', NULL, 'images/sweet choco.jpg', 'sweet-choco-detail.html',
         'Perpaduan rasa cokelat yang creamy dan manis yang pas, disajikan dingin untuk memberikan sensasi segar di setiap tegukan.'),
        (14, 'mochi-mix-isi-16', 'Mochi Mix Isi 16', NULL, 'images/mochi mix isi 16.jpg', 'mochi-mix-isi-16-detail.html',
         'Dengan pilihan rasa strawberry, cookies n cream, chocolate, dan strawberry chocolate dalam satu box, setiap mochi menghadirkan perpaduan rasa manis yang pas dengan isian melimpah yang bikin setiap gigitan terasa spesial.'),
        (15, 'klapatart-oval', 'Klapetart Oval', 'Klapatart Oval', 'images/klapatart oval.jpeg', 'klapatart-oval-detail.html',
         'Perpaduan tekstur lembut, topping melimpah, dan rasa manis creamy yang lezat di setiap suapan, menghadirkan dessert premium yang cocok dinikmati kapan saja.')
),
cocok AS (
    -- Satu produk per slug, jika ada nama ganda dipakai ID terkecil
    SELECT DISTINCT ON (b.slug) p.produk_id, b.*
    FROM bawaan b
    JOIN produk p ON p.nama_produk IN (b.nama, b.nama_lama)
    WHERE p.slug IS NULL
      AND NOT EXISTS (SELECT 1 FROM produk x WHERE x.slug = b.slug)
    ORDER BY b.slug, p.produk_id
)
UPDATE produk p
SET slug = c.slug,
    urutan = c.urutan,
    gambar = COALESCE(p.gambar, c.gambar),
    halaman_detail = COALESCE(p.halaman_detail, c.halaman),
    deskripsi = COALESCE(p.deskripsi, c.deskripsi)
FROM cocok c
WHERE p.produk_id = c.produk_id;

-- Produk lain yang sudah ada di database
UPDATE produk SET slug = 'produk-' || produk_id WHERE slug IS NULL;
UPDATE produk SET urutan = 1000 + produk_id WHERE urutan IS NULL;

ALTER TABLE produk
    ALTER COLUMN slug SET NOT NULL,
    ALTER COLUMN urutan SET NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_produk_slug ON produk (slug);


-- 3. PESANAN: nomor pesanan yang dilihat Customer (#UMKM-123456)
ALTER TABLE pesanan
    ADD COLUMN IF NOT EXISTS kode_pesanan VARCHAR(20);

UPDATE pesanan
SET kode_pesanan = '#UMKM-' || LPAD(pesanan_id::TEXT, GREATEST(6, LENGTH(pesanan_id::TEXT)), '0')
WHERE kode_pesanan IS NULL;

ALTER TABLE pesanan ALTER COLUMN kode_pesanan SET NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_pesanan_kode ON pesanan (kode_pesanan);


-- 4. PENGIRIMAN: checkout website belum menanyakan distrik dan
-- kelurahan, jadi keduanya boleh kosong (sama seperti hasil
-- 06_migration_v2.sql). Ongkir dicatat 0.
ALTER TABLE pengiriman
    ALTER COLUMN distrik DROP NOT NULL,
    ALTER COLUMN kelurahan DROP NOT NULL;


-- 5. INDEKS untuk daftar pesanan, riwayat, dan mutasi stok
CREATE INDEX IF NOT EXISTS ix_pesanan_customer ON pesanan (customer_id);
CREATE INDEX IF NOT EXISTS ix_riwayat_pesanan ON riwayat_status_pesanan (pesanan_id);
CREATE INDEX IF NOT EXISTS ix_mutasi_produk ON mutasi_stok (produk_id);
CREATE INDEX IF NOT EXISTS ix_mutasi_pesanan ON mutasi_stok (pesanan_id);


COMMIT;


-- =====================================================
-- END OF BACKEND COLUMNS
-- =====================================================
