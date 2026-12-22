-- =====================================================
-- SWEETIIS DATABASE
-- FILE: 10_lengkapi_katalog_produk.sql
-- MELENGKAPI DATA KATALOG 15 PRODUK SWEETIIS
-- =====================================================
--
-- Tujuan
--   03_insert_data.sql hanya mengisi kategori, nama, harga, dan stok awal.
--   File ini melengkapi deskripsi, gambar_produk, dan slug ke-15 produk
--   Sweetiis agar katalog website menampilkan foto dan teks yang benar.
--   Nilai diambil dari katalog yang sudah dipakai website (halaman detail,
--   folder images/, dan price-sync.js).
--
-- Urutan menyiapkan database baru (pengembangan):
--   02_create_tables.sql -> 07_tambah_nomor_resi.sql -> 03_insert_data.sql
--   -> 04_insert_sample_data.sql -> 10_lengkapi_katalog_produk.sql
--   -> 11_insert_tarif_pengiriman.sql
--
-- Urutan dataset demo (dengan data contoh transaksi):
--   02 -> 07 -> 03 -> 04 -> 08_insert_sample_transaksi.sql
--   -> 10_lengkapi_katalog_produk.sql -> 09_complex_query.sql
--   File 08 WAJIB dijalankan SEBELUM file ini: file 08 mencari produk
--   berdasarkan slug otomatis dari 03 ('klapetart-large'), sedangkan file
--   ini mengubahnya menjadi 'klapatart-large'. Jika urutannya terbalik,
--   pemeriksaan akhir file 08 gagal dan seluruh data 08 dibatalkan.
--
-- Yang diubah
--   HANYA kolom deskripsi, gambar_produk, dan slug pada 15 produk di bawah,
--   dicocokkan berdasarkan nama_produk DAN kategori. Harga, stok, status,
--   dan produk lain TIDAK diubah. Tidak ada DELETE.
--
-- Slug
--   Klapetart Oval/Large memakai slug "klapatart-oval"/"klapatart-large",
--   sama dengan nama halaman detail (klapatart-*-detail.html) dan pemetaan
--   di price-sync.js. Slug otomatis dari 03 ("klapetart-...") tidak cocok
--   dengan halaman tersebut.
--
-- Gambar Beef Mentai Rice / Mentai Chicken Rice
--   Pemetaan dipertahankan seperti katalog saat ini (Beef Mentai Rice ->
--   "mentai chicken rice.jpeg", Mentai Chicken Rice -> "Beef mentai rice
--   regular.jpeg"), sesuai halaman detail masing-masing. Ditinjau ulang
--   jika foto produk diperbarui.
--
-- Aman dijalankan berulang
--   Baris yang nilainya sudah sama tidak disentuh (IS DISTINCT FROM).
--   Jika salah satu produk tidak ditemukan, ada nama ganda, atau slug
--   tujuan sudah dipakai produk lain, SELURUH file dibatalkan (ROLLBACK)
--   tanpa perubahan apa pun.
-- =====================================================

BEGIN;

CREATE TEMP TABLE katalog_sweetiis (
    nama_kategori  VARCHAR(100) NOT NULL,
    nama_produk    VARCHAR(150) NOT NULL PRIMARY KEY,
    slug           VARCHAR(100) NOT NULL UNIQUE,
    gambar_produk  TEXT         NOT NULL,
    deskripsi      TEXT         NOT NULL
) ON COMMIT DROP;

INSERT INTO katalog_sweetiis
    (nama_kategori, nama_produk, slug, gambar_produk, deskripsi)
VALUES
    ('Makanan', 'Brownie Box', 'brownie-box', 'images/brownie.jpeg',
     'Brownie cokelat premium dengan tekstur fudgy, lembut di dalam, dan kaya rasa cokelat di setiap gigitan.'),
    ('Makanan', 'Beef Mentai Rice', 'beef-mentai-rice', 'images/mentai chicken rice.jpeg',
     'Perpaduan nasi hangat, potongan daging sapi gurih, dan saus mentai creamy melimpah yang dibakar hingga harum, dalam porsi lebih besar yang bikin makan lebih puas, cocok dinikmati sendiri maupun sharing bersama orang tersayang.'),
    ('Makanan', 'Cookies Classic', 'cookies-classic', 'images/cookies.jpg',
     'Dengan tekstur renyah di luar dan lembut di dalam, dipadukan dengan chocolate chips premium yang manis dan lezat di setiap gigitan.'),
    ('Makanan', 'Sate Taichan', 'sate-taichan', 'images/sate taichan.jpeg',
     'Sate Taichan dengan daging ayam lembut yang dibakar sempurna, disajikan dengan nasi hangat dan sambal khas yang gurih pedas menggugah selera.'),
    ('Makanan', 'Klapetart Oval', 'klapatart-oval', 'images/klapatart oval.jpeg',
     'Perpaduan tekstur lembut, topping melimpah, dan rasa manis creamy yang lezat di setiap suapan, menghadirkan dessert premium yang cocok dinikmati kapan saja.'),
    ('Makanan', 'Dimsum Mentai', 'dimsum-mentai', 'images/dimsum mentai.jpeg',
     'Dimsum lembut dan saus mentai creamy melimpah yang dibakar hingga harum dan gurih, menghadirkan rasa savory dan lumer di setiap gigitan bikin menu satu ini jadi comfort food favorit yang nagih banget.'),
    ('Makanan', 'Mango Sticky Rice', 'mango-sticky-rice', 'images/mango sticky rice.jpeg',
     'Perpaduan mangga manis segar, sticky rice lembut, dan saus creamy melimpah yang lumer di setiap suapan, bikin dessert ini jadi favorit untuk dinikmati kapan saja.'),
    ('Makanan', 'Klapetart Large', 'klapatart-large', 'images/Klapatart Large.jpeg',
     'Hadir dalam porsi lebih besar dengan topping premium yang lebih melimpah, cocok untuk sharing bersama keluarga atau menemani momen spesial agar terasa lebih puas dan berkesan.'),
    ('Makanan', 'Mentai Chicken Rice', 'mentai-chicken-rice', 'images/Beef mentai rice regular.jpeg',
     'Dengan perpaduan nasi hangat, daging ayam lembut, dan saus mentai creamy yang gurih serta lumer di setiap gigitan.'),
    ('Makanan', 'Mochi Mix Isi 16', 'mochi-mix-isi-16', 'images/mochi mix isi 16.jpg',
     'Dengan pilihan rasa strawberry, cookies n cream, chocolate, dan strawberry chocolate dalam satu box, setiap mochi menghadirkan perpaduan rasa manis yang pas dengan isian melimpah yang bikin setiap gigitan terasa spesial.'),
    ('Makanan', 'Mochi Mangga', 'mochi-mangga', 'images/mochi mangga.jpg',
     'Dengan tekstur lembut dan kenyal, mochi ini dipadukan isian whipped cream creamy serta potongan buah mangga segar yang lumer manis di setiap gigitan.'),
    ('Makanan', 'Mochi Chocolate', 'mochi-chocolate', 'images/mochi chocolate.jpg',
     'Dengan tekstur lembut dan kenyal serta isian cokelat creamy yang lumer di setiap gigitan. Rasa cokelatnya yang manis dan pas bikin dessert ini jadi favorit para pecinta chocolate.'),
    ('Minuman', 'Cappucino Cincau', 'cappucino-cincau', 'images/cappucino cincau.jpeg',
     'Perpaduan kopi cappuccino creamy dan cincau lembut yang menyegarkan di setiap tegukan. Disajikan dingin dengan rasa manis yang pas.'),
    ('Minuman', 'Sweet Choco', 'sweet-choco', 'images/sweet choco.jpg',
     'Perpaduan rasa cokelat yang creamy dan manis yang pas, disajikan dingin untuk memberikan sensasi segar di setiap tegukan.'),
    ('Minuman', 'Mango Smoothies', 'mango-smoothies', 'images/mango smoothies.jpg',
     'Dengan mangga segar, tekstur creamy lembut, dan topping melimpah yang menyegarkan di setiap tegukan. Manisnya yang pas bikin sekali coba langsung jatuh hati.');


-- 1. PEMERIKSAAN (gagal -> seluruh file dibatalkan)
DO $$
DECLARE
    v_daftar TEXT;
BEGIN
    -- Setiap produk harus ada TEPAT SATU kali dengan nama dan kategori yang sama
    SELECT string_agg(d.nama_produk || ' (' || d.nama_kategori || '): ' || x.jumlah || ' baris', ', ')
    INTO v_daftar
    FROM katalog_sweetiis d
    CROSS JOIN LATERAL (
        SELECT COUNT(*) AS jumlah
        FROM produk p
        JOIN kategori k ON k.kategori_id = p.kategori_id
        WHERE p.nama_produk = d.nama_produk
          AND k.nama_kategori = d.nama_kategori
    ) x
    WHERE x.jumlah <> 1;

    IF v_daftar IS NOT NULL THEN
        RAISE EXCEPTION 'Produk katalog tidak ditemukan tepat satu kali: %. Tidak ada yang diubah.', v_daftar;
    END IF;

    -- Slug tujuan tidak boleh sudah dipakai produk LAIN
    SELECT string_agg(d.slug || ' dipakai oleh "' || p.nama_produk || '" (produk_id ' || p.produk_id || ')', ', ')
    INTO v_daftar
    FROM katalog_sweetiis d
    JOIN produk p ON p.slug = d.slug
    WHERE p.nama_produk <> d.nama_produk;

    IF v_daftar IS NOT NULL THEN
        RAISE EXCEPTION 'Slug sudah dipakai produk lain: %. Tidak ada yang diubah.', v_daftar;
    END IF;
END $$;


-- 2. MELENGKAPI DESKRIPSI, GAMBAR, DAN SLUG
WITH diperbarui AS (
    UPDATE produk p
    SET deskripsi     = d.deskripsi,
        gambar_produk = d.gambar_produk,
        slug          = d.slug
    FROM katalog_sweetiis d
    JOIN kategori k ON k.nama_kategori = d.nama_kategori
    WHERE p.nama_produk = d.nama_produk
      AND p.kategori_id = k.kategori_id
      AND (p.deskripsi, p.gambar_produk, p.slug)
          IS DISTINCT FROM (d.deskripsi, d.gambar_produk, d.slug)
    RETURNING p.produk_id
)
SELECT COUNT(*) AS produk_diperbarui FROM diperbarui;


-- 3. HASIL
SELECT
    p.produk_id,
    k.nama_kategori,
    p.nama_produk,
    p.slug,
    p.harga,
    p.stok,
    p.status_produk,
    p.gambar_produk
FROM produk p
JOIN kategori k ON k.kategori_id = p.kategori_id
JOIN katalog_sweetiis d ON d.nama_produk = p.nama_produk
ORDER BY k.nama_kategori, p.nama_produk;

COMMIT;


-- =====================================================
-- END OF FILE
-- =====================================================
