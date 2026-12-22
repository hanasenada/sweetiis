# Sample Data dan Complex Query — Sweetiis

Dokumen ini menjawab ketentuan 12 (lampiran Chapter 5 laporan): *sample data untuk seluruh tabel dan minimal satu complex query yang menggabungkan JOIN, subquery/CTE, serta aggregate/window function*.

## 1. Urutan menjalankan dataset demo

Gunakan **database baru yang kosong**, jangan database produksi.

```
02_create_tables.sql
 -> 07_tambah_nomor_resi.sql
 -> 03_insert_data.sql
 -> 04_insert_sample_data.sql
 -> 08_insert_sample_transaksi.sql
 -> 10_lengkapi_katalog_produk.sql
 -> 09_complex_query.sql        (hanya SELECT)
```

**File 08 harus dijalankan sebelum file 10.** Alasannya sebagai berikut:
- File 03 membuat slug produk otomatis dari nama, sehingga "Klapetart Large" menjadi `klapetart-large`.
- File 08 mencari produk berdasarkan slug tersebut (baris 197: `(4, 'klapetart-large', 1)`).
- File 10 mengganti slug itu menjadi `klapatart-large`. Jika 10 dijalankan lebih dulu, detail pesanan #4 tidak ditemukan, pemeriksaan akhir file 08 gagal, dan **seluruh** file 08 di-rollback.
- Hanya slug ini yang berbeda; 13 slug lainnya sama.

Urutan yang benar sudah diuji dari database kosong dan berhasil (bagian 4). Dampak urutan terbalik disimpulkan dari pembacaan kode dan tidak dieksekusi.

## 2. Isi dataset demo per tabel

Jumlah baris di bawah berasal dari isi skrip: komentar ringkasan file 08 baris 567–569, ditambah INSERT di file 03 dan 04.

| Tabel | Sumber | Baris | Min. 3 baris? |
|---|---|---|---|
| admin | 04 (1) + 08 (2 admin demo) | 3 | Ya |
| customer | 04 (2) + 08 (3) | 5 | Ya |
| kategori | 03 (Makanan, Minuman) + 08 (Paket Hampers, belum ada produk) | 3 | Ya |
| tarif_pengiriman | 08 | 4 (Wilayah Demo A–D) | Ya |
| produk | 03 | 15 | Ya |
| pesanan | 08 | 8 (semua status: Completed ×4, Shipped, Processing, Waiting Payment, Cancelled) | Ya |
| detail_pesanan | 08 | 12 | Ya |
| pengiriman | 08 | 8 | Ya |
| pembayaran | 08 | 9 (termasuk 2 Rejected: pesanan #3 dibayar ulang, pesanan #8 kemudian dibatalkan) | Ya |
| mutasi_stok | 03 (stok awal 15) + 08 | 27 | Ya |
| riwayat_status_pesanan | 08 | 59 | Ya |
| bukti_penerimaan | 08 | 5 | Ya |

Seluruh 12 tabel memiliki sample data, dan setiap tabel berisi minimal 3 baris. Jumlah ini sudah diverifikasi dengan menjalankan script pada database uji (bagian 4).

Data yang ditambahkan di file 08 (khusus demo):
- 2 admin demo (`admin2@sweetiis.example`, `admin3@sweetiis.example`) dengan hash placeholder, sehingga tidak bisa dipakai login;
- 1 kategori demo `Paket Hampers` yang belum memiliki produk, sesuai kardinalitas kategori 1 : 0..N produk.

File 03 dan 04 tidak diubah, karena keduanya juga dipakai untuk menyiapkan database pengembangan.

### Kualitas data yang dijaga file 08

Di akhir transaksi, file 08 menjalankan blok `DO` yang memeriksa:
- `pesanan.total_harga = Σ subtotal + biaya_pengiriman`;
- `pembayaran.jumlah_bayar = total_harga`;
- rantai stok per produk konsisten (`LAG() OVER`);
- `produk.stok` sama dengan `stok_sesudah` mutasi terakhir;
- setiap tabel berisi minimal 3 baris.

Jika satu saja pemeriksaan gagal, seluruh data 08 dibatalkan. File 08 juga menolak berjalan pada `sweetiis_db` dan pada database yang sudah berisi pesanan.

### Data placeholder yang perlu diketahui penilai

- Password semua akun contoh (termasuk 2 admin demo) adalah `TEMPORARY_HASH_NOT_FOR_LOGIN`, sehingga akun-akun itu tidak bisa dipakai login. Ini disengaja.
- Berkas bukti di 08 memakai path `sample-demo/tanpa-file/...`. Untuk pembayaran, `mime_type`/`ukuran_file` NULL; untuk bukti penerimaan, `ukuran_file = 1`. Tidak ada berkas gambar sungguhan.
- "Wilayah Demo D" berstatus `Inactive`, padahal fitur status tarif sudah tidak dipakai UI. Data ini tetap valid menurut CHECK.

## 3. Complex query utama: Q1 di `09_complex_query.sql`

**Pertanyaan bisnis:** produk apa yang paling banyak menghasilkan pendapatan di setiap kategori, dan berapa persen kontribusinya?

```sql
WITH penjualan AS (                                   -- (2) CTE
    SELECT
        k.nama_kategori,
        p.produk_id,
        p.nama_produk,
        SUM(dp.jumlah)                AS total_terjual,      -- (3) aggregate
        COUNT(DISTINCT ps.pesanan_id) AS jumlah_pesanan,     -- (3) aggregate
        SUM(dp.subtotal)              AS pendapatan          -- (3) aggregate
    FROM pesanan ps
    JOIN detail_pesanan dp ON dp.pesanan_id = ps.pesanan_id  -- (1) JOIN
    JOIN produk p          ON p.produk_id   = dp.produk_id   -- (1) JOIN
    JOIN kategori k        ON k.kategori_id = p.kategori_id  -- (1) JOIN
    WHERE ps.status_pesanan = 'Completed'
      AND EXISTS (                                           -- (2) subquery berkorelasi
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
    RANK() OVER (PARTITION BY nama_kategori ORDER BY pendapatan DESC) AS peringkat_kategori,   -- (4) window
    ROUND(100.0 * pendapatan / SUM(pendapatan) OVER (PARTITION BY nama_kategori), 1) AS persen_kategori,  -- (4)
    ROUND(100.0 * pendapatan / SUM(pendapatan) OVER (), 1) AS persen_total                   -- (4)
FROM penjualan
ORDER BY nama_kategori, peringkat_kategori, nama_produk;
```

| Komponen yang diminta | Bukti di Q1 |
|---|---|
| JOIN | 3 JOIN, menggabungkan 4 tabel: `pesanan → detail_pesanan → produk → kategori` |
| Subquery atau CTE | Keduanya: CTE `penjualan` dan subquery berkorelasi `EXISTS (...)` ke `pembayaran` |
| Aggregate atau window function | Keduanya: `SUM`, `COUNT(DISTINCT)` dengan `GROUP BY`; lalu `RANK() OVER (PARTITION BY …)`, `SUM() OVER (PARTITION BY …)`, `SUM() OVER ()` |

Ketiga komponen berada dalam **satu** pernyataan SQL. Q2 di file yang sama adalah contoh tambahan: CTE, JOIN customer → pesanan → pengiriman, `DENSE_RANK()`, dan subquery skalar `AVG`.

## 4. Bukti eksekusi

### 4.1 Dataset demo lengkap (`sweetiis_uji_demo`, 2026-12-22)

Database uji kosong `sweetiis_uji_demo` dibuat di server lokal (port 5432), lalu urutan pada bagian 1 dijalankan dengan `psql -v ON_ERROR_STOP=1`. Ketujuh file berhasil. Pemeriksaan akhir file 08 lolos (`DO` lalu `COMMIT`).

Jumlah baris setelah eksekusi:

| Tabel | Baris | Tabel | Baris |
|---|---|---|---|
| admin | 3 | pesanan | 8 |
| customer | 5 | detail_pesanan | 12 |
| kategori | 3 | pembayaran | 9 |
| tarif_pengiriman | 4 | pengiriman | 8 |
| produk | 15 | mutasi_stok | 27 |
| riwayat_status_pesanan | 59 | bukti_penerimaan | 5 |

Hasil Q1:

```
 nama_kategori |   nama_produk    | total_terjual | jumlah_pesanan | pendapatan | peringkat_kategori | persen_kategori | persen_total
---------------+------------------+---------------+----------------+------------+--------------------+-----------------+--------------
 Makanan       | Mochi Mix Isi 16 |             1 |              1 |  210000.00 |                  1 |            40.4 |         30.7
 Makanan       | Beef Mentai Rice |             3 |              1 |  135000.00 |                  2 |            26.0 |         19.7
 Makanan       | Klapetart Large  |             1 |              1 |  115000.00 |                  3 |            22.1 |         16.8
 Makanan       | Brownie Box      |             2 |              1 |   60000.00 |                  4 |            11.5 |          8.8
 Minuman       | Sweet Choco      |             3 |              1 |   75000.00 |                  1 |            45.5 |         10.9
 Minuman       | Mango Smoothies  |             2 |              1 |   60000.00 |                  2 |            36.4 |          8.8
 Minuman       | Cappucino Cincau |             2 |              1 |   30000.00 |                  3 |            18.2 |          4.4
(7 rows)
```

Hasil Q2:

```
        nama        | jumlah_pesanan | total_belanja | total_ongkir | pesanan_terakhir_wit | peringkat | di_atas_rata_rata
--------------------+----------------+---------------+--------------+----------------------+-----------+-------------------
 Customer Pertama   |              2 |     295000.00 |     30000.00 | 2026-12-12 15:00:00  |         1 | t
 Customer Kedua     |              1 |     225000.00 |     15000.00 | 2026-12-07 09:30:00  |         2 | f
 Demo Customer Tiga |              1 |     220000.00 |     10000.00 | 2026-12-09 11:00:00  |         3 | f
(3 rows)
```

Hasil ini bermakna:
- dua kategori masing-masing punya beberapa produk berperingkat;
- persentase per kategori berjumlah 100%;
- hanya 4 pesanan Completed dengan pembayaran Verified yang dihitung, sedangkan pesanan berstatus lain tersaring.

Struktur `sweetiis_uji_demo` identik dengan `sweetiis_dev`. Perbandingan katalog kolom, constraint, dan indeks tidak menunjukkan perbedaan.

### 4.2 Database pengembangan (`sweetiis_dev`, read-only)

Q1 juga berjalan tanpa galat di `sweetiis_dev` dalam mode `transaction_read_only = on`. Hasilnya hanya 1 baris (Brownie Box), karena database itu baru berisi satu pesanan Completed.

## 5. Catatan

- Database `sweetiis_uji_demo` dihapus pada 2026-12-22 setelah pengujian selesai (dengan persetujuan). Untuk mengulang bukti, buat database kosong baru dan jalankan urutan pada bagian 1.
- Pengecekan bahwa urutan terbalik (10 sebelum 08) memang membuat file 08 gagal dilakukan dengan membaca kode, tidak dieksekusi.
