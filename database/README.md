# Folder `database` Sweetiis

Skrip SQL untuk database PostgreSQL 18 Sweetiis (12 tabel). Nomor di depan
nama file adalah nomor urut pembuatan file, **bukan** urutan menjalankan.
Urutan menjalankan ada di bagian [Urutan eksekusi](#urutan-eksekusi).
Nomor 01 memang tidak ada.

## Daftar file

### Skema

| File | Fungsi |
|---|---|
| `02_create_tables.sql` | Membuat 12 tabel beserta constraint dan index. **Acuan struktur database saat ini**, sesuai model SQLAlchemy di `backend/models`. |
| `07_tambah_nomor_resi.sql` | Migration: menambah kolom `pengiriman.nomor_resi`. Wajib dijalankan setelah 02, karena 02 belum memuat kolom ini dan backend membacanya. |
| `07_tambah_nomor_resi_rollback.sql` | Membatalkan migration 07 (menghapus kolom `nomor_resi` beserta isinya). Hanya untuk pemulihan; tidak termasuk urutan normal. |

### Data

| File | Fungsi |
|---|---|
| `03_insert_data.sql` | Data awal: kategori Makanan dan Minuman, 15 produk Sweetiis, dan mutasi stok awal. |
| `04_insert_sample_data.sql` | Akun contoh: 1 Admin dan 2 Customer. Password berupa placeholder (`TEMPORARY_HASH_NOT_FOR_LOGIN`), jadi akun ini **tidak dapat dipakai login**. |
| `10_lengkapi_katalog_produk.sql` | Melengkapi deskripsi, gambar, dan slug 15 produk agar katalog website tampil lengkap. Aman dijalankan ulang. |
| `11_insert_tarif_pengiriman.sql` | Tarif pengiriman resmi wilayah Timika (11 wilayah, 3 zona: Rp10.000, Rp15.000, Rp20.000). Aman dijalankan ulang. Lihat [Catatan file 11](#catatan-file-11). |

### Demo

| File | Fungsi |
|---|---|
| `08_insert_sample_transaksi.sql` | Data transaksi **fiktif** untuk demonstrasi alur pesanan (checkout, pembayaran, pengiriman, bukti penerimaan, riwayat status). Memakai tarif "Wilayah Demo", bukan tarif resmi. |
| `09_complex_query.sql` | Contoh query kompleks (JOIN, CTE, subquery, fungsi agregat, dan window function). Hanya `SELECT`, tidak mengubah data. |

### Dokumentasi

| File | Fungsi |
|---|---|
| `BACKUP_RESTORE.md` | Panduan backup dan restore database. |
| `PERSIAPAN_PRODUKSI.md` | Panduan menyiapkan database produksi. |

### Arsip (`arsip/`)

| File | Isi |
|---|---|
| `arsip/02_create_tables_old_backup.sql` | Desain tabel versi lama (sebelum skema saat ini), dengan kolom yang sudah tidak dipakai seperti `distrik`, `kelurahan`, dan `selisih`. |
| `arsip/05_update_nama_produk.sql` | Perbaikan ejaan nama produk untuk database versi lama. `03_insert_data.sql` sudah memakai nama yang benar. |
| `arsip/06_migration_v2.sql` | Migration database versi lama (10 tabel) menuju desain lama di atas, bukan menuju skema saat ini. |

> **Jangan menjalankan file di `arsip/` pada database dengan skema saat ini.**
> File-file ini hanya disimpan sebagai riwayat. Menjalankannya dapat
> menambah kolom yang tidak dikenal aplikasi atau mengubah data produk.

## Urutan eksekusi

### Database baru (pengembangan / pemakaian)

```
02 → 07 → 03 → 04 → 10 → 11
```

1. `02_create_tables.sql`
2. `07_tambah_nomor_resi.sql`
3. `03_insert_data.sql`
4. `04_insert_sample_data.sql`
5. `10_lengkapi_katalog_produk.sql`
6. `11_insert_tarif_pengiriman.sql`

### Database demo (data transaksi contoh + query kompleks)

```
02 → 07 → 03 → 04 → 08 → 10 → 09
```

1. `02_create_tables.sql`
2. `07_tambah_nomor_resi.sql`
3. `03_insert_data.sql`
4. `04_insert_sample_data.sql`
5. `08_insert_sample_transaksi.sql`
6. `10_lengkapi_katalog_produk.sql`
7. `09_complex_query.sql`

> **File 08 wajib dijalankan sebelum file 10.** File 08 mencari produk
> berdasarkan slug buatan file 03 (`klapetart-large`), sedangkan file 10
> mengganti slug itu menjadi `klapatart-large`. Jika 10 dijalankan lebih
> dulu, pemeriksaan akhir file 08 gagal dan seluruh data 08 dibatalkan.
> Urutan ini juga tertulis di kepala file 08, 09, dan 10.

Setelah file 08, setiap tabel berisi minimal 3 baris: 3 admin, 3 kategori,
5 customer, dan seterusnya. File 08 memeriksanya otomatis di langkah 12.

File 08 hanya berjalan pada database yang tabel `pesanan` dan
`tarif_pengiriman`-nya masih kosong, jadi **file 08 dan file 11 tidak
dipakai pada database yang sama**. File 08 juga menolak berjalan di
`sweetiis_db`.

Contoh menjalankan satu file dengan `psql` (dari folder utama proyek):

```powershell
psql -d sweetiis_dev -v ON_ERROR_STOP=1 -f database/02_create_tables.sql
```

## Dokumentasi akademik

| Dokumen | Isi |
|---|---|
| [`LAPORAN_DATABASE_SWEETIIS.md`](LAPORAN_DATABASE_SWEETIIS.md) | **Laporan utama, 7 bab**: kasus, dataset dan anomali, normalisasi UNF–BCNF, ERD, SQL, justifikasi, kesimpulan. |
| [`normalisasi/`](normalisasi/) | Dataset UNF (`unf_rekap_nota_pesanan.csv`, `unf_kartu_stok.csv`), diekspor dari data demo. |
| [`PRESENTASI_DAN_DEMO.md`](PRESENTASI_DAN_DEMO.md) | Alur presentasi 8–10 menit, skrip demo, persiapan Q&A. |
| [`erd/`](erd/) | ERD Crow's Foot dan Chen (`sweetiis_erd.drawio`, `.mmd`, dan gambar PNG). |
| [`erd/MAPPING_ERD_KE_RELASIONAL.md`](erd/MAPPING_ERD_KE_RELASIONAL.md) | Mapping ERD ke skema relasional serta rekap PK, FK, NOT NULL, UNIQUE, CHECK, dan DEFAULT. |
| [`SAMPLE_DATA_DAN_COMPLEX_QUERY.md`](SAMPLE_DATA_DAN_COMPLEX_QUERY.md) | Isi dataset demo per tabel, serta bukti complex query Q1. |
| [`JUSTIFIKASI_DATABASE.md`](JUSTIFIKASI_DATABASE.md) | Alasan memilih PostgreSQL: konsistensi, skalabilitas, CAP, ACID vs BASE, dan kerangka pemilihan database. |

## Peringatan

> **`02_create_tables.sql` hanya untuk database BARU yang masih kosong.**
> Jangan menjalankannya pada database yang sudah berisi data (termasuk
> `sweetiis_db`, `sweetiis_dev`, dan `sweetiis_test`). Perubahan struktur
> pada database yang sudah berjalan dilakukan lewat file migration
> (seperti `07_tambah_nomor_resi.sql`) setelah backup, lihat
> `BACKUP_RESTORE.md`.

## Catatan file 11

`11_insert_tarif_pengiriman.sql` saat ini **hanya untuk `sweetiis_dev`**
(database pengembangan lokal). Di awal skrip ada pengaman yang menghentikan
proses tanpa perubahan apa pun jika dijalankan pada database lain, termasuk
`sweetiis_test` dan `sweetiis_db`.

- Wilayah yang sudah ada (nama sama, tanpa membedakan huruf besar kecil)
  dilewati, jadi skrip aman dijalankan ulang dan tidak membuat data ganda.
- Tarif dicatat atas nama Admin dengan `admin_id` terkecil; skrip berhenti
  jika belum ada Admin (jalankan 04 terlebih dahulu).
- Untuk menerapkan tarif yang sama di database lain (misalnya produksi),
  diperlukan persetujuan dan penyesuaian pengaman terlebih dahulu.

## Database yang dipakai

| Database | Kegunaan |
|---|---|
| `sweetiis_dev` | Pengembangan lokal (default backend lokal). Dibuat dengan urutan database baru di atas. |
| `sweetiis_test` | Pengujian otomatis. |
| `sweetiis_db` | Produksi. Backend lokal selalu menolak database ini. |
