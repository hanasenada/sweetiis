-- =====================================================
-- SWEETIIS DATABASE
-- FILE: 09_complex_query.sql
-- DBMS: PostgreSQL 18
-- COMPLEX QUERY UNTUK DEMONSTRASI (HANYA SELECT, TIDAK MENGUBAH DATA)
--
-- Jalankan setelah 02 -> 07 -> 03 -> 04 -> 08 -> 10 pada database baru
-- (08 harus sebelum 10; lihat database/README.md).
--
-- Instruksi: "demonstrate at least one complex query combining a JOIN,
-- a subquery or CTE, and an aggregate or window function."
--
--                     JOIN   CTE   Subquery   Aggregate   Window
--   Q1 (utama)         v      v       v           v          v
--   Q2 (tambahan)      v      v       v           v          v
-- =====================================================


-- =====================================================
-- Q1. PERINGKAT PRODUK TERLARIS PER KATEGORI
--
-- Pertanyaan bisnis: produk apa yang paling banyak menghasilkan
-- pendapatan di setiap kategori, dan berapa persen kontribusinya?
--
-- Cara kerja:
-- 1. CTE "penjualan" menggabungkan 4 tabel dengan JOIN:
--    pesanan -> detail_pesanan -> produk -> kategori.
-- 2. Hanya pesanan 'Completed' yang dihitung, DAN (subquery EXISTS)
--    pesanan itu harus punya pembayaran 'Verified'.
-- 3. Aggregate per produk: SUM(jumlah) = unit terjual,
--    COUNT(DISTINCT pesanan_id) = jumlah pesanan,
--    SUM(subtotal) = pendapatan produk (tanpa ongkir).
-- 4. Window function pada hasil CTE:
--    - RANK() OVER (PARTITION BY kategori ...) = peringkat dalam kategori.
--    - SUM(...) OVER (PARTITION BY kategori) = total pendapatan kategori,
--      untuk menghitung persentase kontribusi produk terhadap kategorinya.
--    - SUM(...) OVER () = total semua kategori (persentase keseluruhan).
--    Window function TIDAK mengelompokkan baris, sehingga detail per
--    produk tetap tampil berdampingan dengan total kategorinya.
-- =====================================================
WITH penjualan AS (
    SELECT
        k.nama_kategori,
        p.produk_id,
        p.nama_produk,
        SUM(dp.jumlah)                AS total_terjual,
        COUNT(DISTINCT ps.pesanan_id) AS jumlah_pesanan,
        SUM(dp.subtotal)              AS pendapatan
    FROM pesanan ps
    JOIN detail_pesanan dp ON dp.pesanan_id = ps.pesanan_id
    JOIN produk p          ON p.produk_id   = dp.produk_id
    JOIN kategori k        ON k.kategori_id = p.kategori_id
    WHERE ps.status_pesanan = 'Completed'
      AND EXISTS (
          SELECT 1
          FROM pembayaran b
          WHERE b.pesanan_id = ps.pesanan_id
            AND b.status_pembayaran = 'Verified'
      )
    GROUP BY k.nama_kategori, p.produk_id, p.nama_produk
)
SELECT
    nama_kategori,
    nama_produk,
    total_terjual,
    jumlah_pesanan,
    pendapatan,
    RANK() OVER (PARTITION BY nama_kategori ORDER BY pendapatan DESC) AS peringkat_kategori,
    ROUND(100.0 * pendapatan / SUM(pendapatan) OVER (PARTITION BY nama_kategori), 1) AS persen_kategori,
    ROUND(100.0 * pendapatan / SUM(pendapatan) OVER (), 1) AS persen_total
FROM penjualan
ORDER BY nama_kategori, peringkat_kategori, nama_produk;


-- =====================================================
-- Q2. PERINGKAT CUSTOMER BERDASARKAN TOTAL BELANJA
--
-- Pertanyaan bisnis: siapa Customer dengan belanja terbesar dari pesanan
-- yang sudah selesai, dan apakah belanjanya di atas rata-rata?
--
-- Cara kerja:
-- 1. CTE "belanja" menggabungkan customer -> pesanan -> pengiriman (JOIN)
--    untuk pesanan 'Completed', lalu aggregate per Customer:
--    COUNT(*) pesanan, SUM(total_harga) belanja, SUM(biaya_pengiriman)
--    ongkir, dan MAX(tanggal_pesanan) pesanan terakhir (ditampilkan dalam
--    waktu WIT dengan AT TIME ZONE, tidak bergantung zona waktu sesi).
-- 2. Window function DENSE_RANK() memberi peringkat berdasarkan total
--    belanja (nilai sama -> peringkat sama, tanpa lompatan nomor).
-- 3. Subquery skalar (SELECT AVG(...) FROM belanja) menghitung rata-rata
--    belanja semua Customer, untuk menandai Customer di atas rata-rata.
-- =====================================================
WITH belanja AS (
    SELECT
        c.customer_id,
        c.nama,
        COUNT(*)                 AS jumlah_pesanan,
        SUM(ps.total_harga)      AS total_belanja,
        SUM(kr.biaya_pengiriman) AS total_ongkir,
        MAX(ps.tanggal_pesanan)  AS pesanan_terakhir      -- TIMESTAMPTZ
    FROM customer c
    JOIN pesanan ps    ON ps.customer_id = c.customer_id
    JOIN pengiriman kr ON kr.pesanan_id  = ps.pesanan_id
    WHERE ps.status_pesanan = 'Completed'
    GROUP BY c.customer_id, c.nama
)
SELECT
    nama,
    jumlah_pesanan,
    total_belanja,
    total_ongkir,
    pesanan_terakhir AT TIME ZONE 'Asia/Jayapura' AS pesanan_terakhir_wit,
    DENSE_RANK() OVER (ORDER BY total_belanja DESC) AS peringkat,
    total_belanja > (SELECT AVG(total_belanja) FROM belanja) AS di_atas_rata_rata
FROM belanja
ORDER BY peringkat, nama;


-- =====================================================
-- END OF COMPLEX QUERY
-- =====================================================
