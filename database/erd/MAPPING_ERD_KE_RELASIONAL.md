# Mapping ERD ke Skema Relasional — Sweetiis

Dokumen ini memetakan Entity Relationship Diagram (ERD) Sweetiis ke skema relasional dan implementasi SQL PostgreSQL. Dokumen ini menjawab ketentuan 10–11 (lampiran Chapter 4 laporan): *mapping ER Diagram ke relational schema dan implementasi SQL dengan PK, FK, NOT NULL, UNIQUE, CHECK, dan DEFAULT*.

## 1. Sumber dan cara verifikasi

| Sumber | Peran |
|---|---|
| `database/02_create_tables.sql` | Skema kanonik: 12 tabel beserta seluruh constraint. |
| `database/07_tambah_nomor_resi.sql` | Migrasi aktif: kolom `pengiriman.nomor_resi` dan `ck_pengiriman_nomor_resi`. |
| Model SQLAlchemy di `backend/models/` | Pembanding. `flask --app app check-schema` menyatakan "OK: 12 model sesuai dengan struktur database aktual". |
| Katalog `sweetiis_dev` (PostgreSQL 18.6) | Bukti. Dibaca dengan `default_transaction_read_only=on` dari `information_schema.columns`, `pg_constraint`, dan `pg_indexes`. |

ERD dan seluruh angka di dokumen ini dihasilkan dari katalog tersebut, bukan disalin manual. Database produksi tidak diakses.

## 2. Berkas ERD

| Berkas | Isi | Cara membuka atau mengedit |
|---|---|---|
| `sweetiis_erd.drawio` | Sumber yang dapat diedit. Halaman **Crow's Foot** dan **Chen**. | draw.io / diagrams.net (desktop, web, atau ekstensi VS Code "Draw.io Integration"). Dari sana dapat diekspor ke PNG/PDF. |
| `sweetiis_erd_crowsfoot.mmd` | Sumber teks Mermaid (notasi Crow's Foot). | mermaid.live, pratinjau Markdown GitHub, atau ekstensi Mermaid di VS Code. |
| `sweetiis_erd_crowsfoot.png` | Gambar ERD Crow's Foot: semua atribut, tipe data, PK/FK, NOT NULL, UNIQUE, dan kardinalitas. | Penampil gambar. |
| `sweetiis_erd_bagian_a.png`, `sweetiis_erd_bagian_b.png` | ERD Crow's Foot versi cetak, dibagi dua: bagian A (katalog, stok, tarif, pengguna) dan bagian B (transaksi pesanan). Teks lebih besar agar terbaca di A4 landscape; tabel dari bagian lain tampil sebagai kotak putus-putus berisi PK. Isi relasi sama dengan ERD lengkap. | Penampil gambar; dipakai di laporan Bab 4. |
| `sweetiis_erd_chen.png` | Gambar ERD notasi Chen: entitas, relasi, 96 atribut, kardinalitas 1/N, dan partisipasi total (garis ganda). | Penampil gambar. |

> Catatan: ketentuan tugas meminta ERD dengan notasi Crow's Foot **atau** Chen; keduanya disediakan. Berkas `.drawio` dapat dibuka di draw.io untuk merapikan tata letak atau mengekspor gambar. Berkas `.drawio` sudah siap dibuka di draw.io. Disarankan membuka berkas itu, merapikan bila perlu, lalu mengekspor gambar final dari draw.io agar bukti penggunaan tools terpenuhi. Kedua PNG di folder ini adalah pratinjau yang dirender dari data yang sama.

## 3. Aturan mapping yang digunakan

| Konsep ERD | Hasil di skema relasional | Contoh di Sweetiis |
|---|---|---|
| Entitas kuat | Satu tabel | `customer`, `produk`, `pesanan`, … (12 tabel) |
| Identifier entitas | `PRIMARY KEY`, berupa surrogate key `BIGINT GENERATED ALWAYS AS IDENTITY` | `pesanan.pesanan_id` |
| Atribut sederhana | Kolom bertipe sesuai domain | `harga NUMERIC(12,2)`, `tanggal_pesanan TIMESTAMPTZ` |
| Atribut wajib / opsional | `NOT NULL` / kolom boleh `NULL` | `customer.no_telepon` wajib, `customer.alamat` opsional |
| Domain nilai terbatas | `CHECK (kolom IN (...))` | `status_pesanan`, `metode_pembayaran` |
| Nilai awal | `DEFAULT` | `status_pesanan DEFAULT 'Waiting Payment'` |
| Atribut kunci alternatif | `UNIQUE` | `customer.email`, `produk.slug` |
| Relasi 1:N | FK di tabel sisi N | `pesanan.customer_id → customer` |
| Relasi 1:1 | FK + `UNIQUE` pada FK | `pengiriman.pesanan_id UNIQUE` |
| Relasi M:N | Entitas asosiatif dengan dua FK + `UNIQUE` komposit | `detail_pesanan(pesanan_id, produk_id)` memecah PESANAN M:N PRODUK |
| Partisipasi total sisi N | FK `NOT NULL` | `produk.kategori_id NOT NULL` |
| Partisipasi parsial sisi N | FK boleh `NULL` | `pembayaran.admin_id` (terisi setelah verifikasi) |
| Aturan "paling banyak satu yang aktif" | Partial unique index | `uq_pembayaran_aktif_per_pesanan … WHERE status IN ('Pending','Verified')` |
| Atribut turunan yang disimpan | Kolom + `CHECK` konsistensi (redundansi terkendali; secara formal melanggar 3NF/BCNF, lihat Laporan 3.4) | `detail_pesanan.subtotal = harga_satuan * jumlah`; `mutasi_stok.jumlah = abs(stok_sesudah - stok_sebelum)` |
| Snapshot data historis | Kolom salinan | `detail_pesanan.nama_produk`, `pengiriman.biaya_pengiriman` |
| Kebijakan hapus | `ON DELETE RESTRICT` pada semua FK | Data transaksi tidak hilang karena data induk dihapus. |

## 4. Skema relasional (notasi teks)

<u>garis bawah</u> = primary key, *miring* = foreign key.

- **admin** (<u>admin_id</u>, nama, email, password_hash)
- **customer** (<u>customer_id</u>, nama, email, password_hash, no_telepon, alamat, jenis_kelamin)
- **kategori** (<u>kategori_id</u>, nama_kategori, deskripsi)
- **tarif_pengiriman** (<u>tarif_pengiriman_id</u>, nama_wilayah, biaya_pengiriman, status_tarif, *dibuat_oleh_admin_id*, tanggal_dibuat, tanggal_diperbarui)
- **produk** (<u>produk_id</u>, *kategori_id*, nama_produk, deskripsi, harga, stok, status_produk, slug, gambar_produk)
- **pesanan** (<u>pesanan_id</u>, *customer_id*, tanggal_pesanan, total_harga, status_pesanan)
- **detail_pesanan** (<u>detail_id</u>, *pesanan_id*, *produk_id*, jumlah, harga_satuan, subtotal, nama_produk)
- **pembayaran** (<u>pembayaran_id</u>, *pesanan_id*, *admin_id*, tanggal_pembayaran, metode_pembayaran, jumlah_bayar, bukti_pembayaran, status_pembayaran, alasan_penolakan, waktu_verifikasi, nama_file, mime_type, ukuran_file)
- **pengiriman** (<u>pengiriman_id</u>, *pesanan_id*, alamat_pengiriman, tanggal_pengiriman, tanggal_diterima, status_pengiriman, nama_penerima, no_telepon_penerima, *tarif_pengiriman_id*, biaya_pengiriman, nomor_resi)
- **mutasi_stok** (<u>mutasi_id</u>, *produk_id*, *admin_id*, *pesanan_id*, jenis_mutasi, jumlah, tanggal_mutasi, keterangan, stok_sebelum, stok_sesudah)
- **riwayat_status_pesanan** (<u>riwayat_id</u>, *pesanan_id*, *admin_id*, status_sebelumnya, status_baru, waktu_perubahan, keterangan, jenis_aktivitas, pelaku)
- **bukti_penerimaan** (<u>bukti_penerimaan_id</u>, *pesanan_id*, *admin_id*, path_bukti, nama_file, mime_type, ukuran_file, status_bukti, tanggal_upload, waktu_verifikasi, alasan_penolakan)

## 5. Mapping relasi ERD → foreign key

Kardinalitas ditulis *induk : anak*, menurut aturan yang ditegakkan database.

| No | Relasi | Nama relasi (ERD) | Kardinalitas | Implementasi FK | Partisipasi sisi anak |
|---|---|---|---|---|---|
| R1 | admin – tarif_pengiriman | mengelola | 1 : 0..N | `tarif_pengiriman.dibuat_oleh_admin_id` → `admin` | wajib (FK NOT NULL) |
| R2 | admin – pembayaran | memverifikasi | 0..1 : 0..N | `pembayaran.admin_id` → `admin` | opsional (FK NULL) |
| R3 | admin – mutasi_stok | mencatat | 0..1 : 0..N | `mutasi_stok.admin_id` → `admin` | opsional (FK NULL) |
| R4 | admin – riwayat_status_pesanan | mengubah | 0..1 : 0..N | `riwayat_status_pesanan.admin_id` → `admin` | opsional (FK NULL) |
| R5 | admin – bukti_penerimaan | meninjau | 0..1 : 0..N | `bukti_penerimaan.admin_id` → `admin` | opsional (FK NULL) |
| R6 | customer – pesanan | membuat | 1 : 0..N | `pesanan.customer_id` → `customer` | wajib (FK NOT NULL) |
| R7 | kategori – produk | mengelompokkan | 1 : 0..N | `produk.kategori_id` → `kategori` | wajib (FK NOT NULL) |
| R8 | tarif_pengiriman – pengiriman | menentukan ongkir | 0..1 : 0..N | `pengiriman.tarif_pengiriman_id` → `tarif_pengiriman` | opsional (FK NULL) |
| R9 | produk – detail_pesanan | dipesan dalam | 1 : 0..N | `detail_pesanan.produk_id` → `produk` | wajib (FK NOT NULL) |
| R10 | produk – mutasi_stok | mengalami | 1 : 0..N | `mutasi_stok.produk_id` → `produk` | wajib (FK NOT NULL) |
| R11 | pesanan – detail_pesanan | memuat | 1 : 0..N | `detail_pesanan.pesanan_id` → `pesanan` | wajib (FK NOT NULL) |
| R12 | pesanan – pembayaran | dibayar dengan | 1 : 0..N | `pembayaran.pesanan_id` → `pesanan` | wajib (FK NOT NULL); paling banyak 1 yang aktif (partial unique) |
| R13 | pesanan – pengiriman | dikirim lewat | 1 : 0..1 | `pengiriman.pesanan_id` → `pesanan` | wajib (FK NOT NULL); `UNIQUE(pesanan_id)` |
| R14 | pesanan – mutasi_stok | memicu | 0..1 : 0..N | `mutasi_stok.pesanan_id` → `pesanan` | opsional (FK NULL) |
| R15 | pesanan – riwayat_status_pesanan | memiliki | 1 : 0..N | `riwayat_status_pesanan.pesanan_id` → `pesanan` | wajib (FK NOT NULL) |
| R16 | pesanan – bukti_penerimaan | dikonfirmasi dengan | 1 : 0..N | `bukti_penerimaan.pesanan_id` → `pesanan` | wajib (FK NOT NULL); paling banyak 1 yang aktif (partial unique) |

Semua FK memakai `ON DELETE RESTRICT`.

Beberapa aturan bisnis berlaku pada level proses, bukan pada level constraint:
- Setiap pesanan minimal punya satu baris detail, dan sejak checkout langsung punya satu baris pengiriman. Aturan ini ditegakkan backend di dalam satu transaksi. Di tingkat database kardinalitasnya 0..N / 0..1.
- `pembayaran.admin_id` dan `bukti_penerimaan.admin_id` wajib terisi saat status bukan `Pending`. Aturan ini ditegakkan oleh CHECK `ck_pembayaran_verifikasi` dan `chk_bukti_penerimaan_verifikasi`.

## 6. Rekap constraint

| Jenis | Jumlah | Keterangan |
|---|---|---|
| PRIMARY KEY | 12 | Satu per tabel, semuanya `BIGINT GENERATED ALWAYS AS IDENTITY`. |
| FOREIGN KEY | 16 | Lihat bagian 5. Semuanya `ON DELETE RESTRICT`. |
| NOT NULL | 71 dari 96 kolom | 25 kolom opsional dirinci di bawah. |
| UNIQUE (constraint) | 7 | `admin.email`, `customer.email`, `kategori.nama_kategori`, `produk.slug`, `tarif_pengiriman.nama_wilayah`, `pengiriman.pesanan_id`, `detail_pesanan(pesanan_id, produk_id)` |
| UNIQUE parsial (index) | 2 | `uq_pembayaran_aktif_per_pesanan` (status Pending/Verified), `uq_bukti_penerimaan_aktif_per_pesanan` (status Pending/Approved) |
| CHECK | 48 | Lihat bagian 6.2. |
| DEFAULT | 16 | Lihat bagian 6.3. |

### 6.1 Kolom yang boleh NULL (25) dan alasannya

| Kolom | Alasan |
|---|---|
| `customer.alamat`, `customer.jenis_kelamin` | Data profil opsional. Alamat kirim disimpan per pesanan di `pengiriman`. |
| `kategori.deskripsi`, `produk.deskripsi`, `produk.gambar_produk` | Konten katalog opsional. |
| `tarif_pengiriman.tanggal_diperbarui` | Terisi hanya bila tarif pernah diubah. |
| `pembayaran.admin_id`, `pembayaran.waktu_verifikasi`, `bukti_penerimaan.admin_id`, `bukti_penerimaan.waktu_verifikasi` | Terisi saat diverifikasi; dijaga CHECK verifikasi. |
| `pembayaran.alasan_penolakan`, `bukti_penerimaan.alasan_penolakan` | Wajib hanya bila status `Rejected`; dijaga CHECK. |
| `pembayaran.mime_type`, `pembayaran.ukuran_file` | Metadata berkas; boleh kosong untuk data lama/demo. Lihat catatan 8. |
| `pengiriman.tanggal_pengiriman`, `pengiriman.tanggal_diterima`, `pengiriman.nomor_resi` | Terisi saat barang dikirim/diterima. |
| `pengiriman.tarif_pengiriman_id` | Lihat catatan 8. |
| `mutasi_stok.admin_id`, `mutasi_stok.pesanan_id`, `mutasi_stok.keterangan` | Mutasi berasal dari Admin atau dari pesanan. Keterangan wajib untuk `Penyesuaian` (CHECK). |
| `riwayat_status_pesanan.admin_id`, `status_sebelumnya`, `keterangan`, `pelaku` | Status awal tidak punya status sebelumnya; pelaku dapat berupa Customer/System. |

### 6.2 CHECK constraint (48) per tabel

| Tabel | Jumlah | Aturan yang dijaga |
|---|---|---|
| customer | 1 | `jenis_kelamin` NULL atau `'Laki-laki'`/`'Perempuan'` |
| kategori | 1 | `nama_kategori` tidak kosong |
| tarif_pengiriman | 3 | `nama_wilayah` tidak kosong; `biaya_pengiriman >= 0`; `status_tarif IN ('Active','Inactive')` |
| produk | 5 | nama dan slug tidak kosong; `harga >= 0`; `stok >= 0`; `status_produk IN ('Active','Draft')` |
| pesanan | 2 | `status_pesanan IN ('Waiting Payment','Processing','Shipped','Completed','Cancelled')`; `total_harga >= 0` |
| detail_pesanan | 5 | `jumlah > 0`; harga dan subtotal `>= 0`; `subtotal = harga_satuan * jumlah`; `nama_produk` tidak kosong |
| pembayaran | 8 | metode `QRIS`/`Transfer Bank`; status `Pending`/`Verified`/`Rejected`; `jumlah_bayar > 0`; bukti tidak kosong; alasan wajib bila `Rejected`; konsistensi verifikasi (admin dan waktu NULL saat Pending, terisi saat Verified/Rejected); MIME `image/jpeg`/`png`/`webp`; ukuran 1–5.242.880 byte |
| pengiriman | 6 | `biaya_pengiriman >= 0`; alamat, nama penerima, telepon tidak kosong; status `Preparing`/`Shipped`/`Delivered`; `nomor_resi` NULL atau tidak kosong (migrasi 07) |
| mutasi_stok | 6 | `jenis_mutasi IN ('Masuk','Keluar','Penyesuaian')`; `jumlah > 0`; stok sebelum/sesudah `>= 0`; perhitungan stok konsisten dengan jenis mutasi; keterangan wajib untuk `Penyesuaian` |
| riwayat_status_pesanan | 4 | `jenis_aktivitas` dari daftar; `pelaku` dari daftar; `pelaku = 'Admin'` ⇔ `admin_id` terisi; `status_baru` dan `status_sebelumnya` sesuai jenis aktivitas |
| bukti_penerimaan | 7 | MIME gambar; status `Pending`/`Approved`/`Rejected`; ukuran 1–5.242.880 byte; alasan wajib bila `Rejected`; konsistensi verifikasi; nama file dan path tidak kosong |
| **Total** | **48** | |

Definisi lengkap ada di `02_create_tables.sql` dan `07_tambah_nomor_resi.sql`.

### 6.3 DEFAULT (16)

| Kolom | Default |
|---|---|
| `tarif_pengiriman.status_tarif` | `'Active'` |
| `tarif_pengiriman.tanggal_dibuat` | `CURRENT_TIMESTAMP` |
| `produk.stok` | `0` |
| `produk.status_produk` | `'Active'` |
| `pesanan.tanggal_pesanan` | `CURRENT_TIMESTAMP` |
| `pesanan.total_harga` | `0` |
| `pesanan.status_pesanan` | `'Waiting Payment'` |
| `pembayaran.tanggal_pembayaran` | `CURRENT_TIMESTAMP` |
| `pembayaran.status_pembayaran` | `'Pending'` |
| `pengiriman.status_pengiriman` | `'Preparing'` |
| `pengiriman.biaya_pengiriman` | `0` |
| `mutasi_stok.tanggal_mutasi` | `CURRENT_TIMESTAMP` |
| `riwayat_status_pesanan.waktu_perubahan` | `CURRENT_TIMESTAMP` |
| `riwayat_status_pesanan.jenis_aktivitas` | `'Pesanan'` |
| `bukti_penerimaan.status_bukti` | `'Pending'` |
| `bukti_penerimaan.tanggal_upload` | `CURRENT_TIMESTAMP` |

Selain 16 default di atas, nilai PK diisi otomatis oleh `GENERATED ALWAYS AS IDENTITY`.

## 7. Contoh potongan SQL (bukti implementasi)

Kutipan dari `02_create_tables.sql` (tabel `pengiriman`, baris 218–249, diringkas):

```sql
CREATE TABLE pengiriman (
    pengiriman_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,   -- PK
    pesanan_id BIGINT NOT NULL,                                       -- partisipasi wajib
    status_pengiriman VARCHAR(20) NOT NULL DEFAULT 'Preparing',       -- DEFAULT
    tarif_pengiriman_id BIGINT,                                       -- partisipasi opsional
    biaya_pengiriman NUMERIC(12,2) NOT NULL DEFAULT 0,
    -- ...
    CONSTRAINT chk_biaya_pengiriman
        CHECK (biaya_pengiriman >= 0),                                -- CHECK
    CONSTRAINT pengiriman_status_pengiriman_check
        CHECK (status_pengiriman IN ('Preparing', 'Shipped', 'Delivered')),
    CONSTRAINT pengiriman_pesanan_id_key
        UNIQUE (pesanan_id),                                          -- 1:1 dengan pesanan
    CONSTRAINT pengiriman_pesanan_id_fkey
        FOREIGN KEY (pesanan_id)
        REFERENCES pesanan(pesanan_id)
        ON DELETE RESTRICT,                                           -- FK
    CONSTRAINT fk_pengiriman_tarif
        FOREIGN KEY (tarif_pengiriman_id)
        REFERENCES tarif_pengiriman(tarif_pengiriman_id)
        ON DELETE RESTRICT
);
```

Entitas asosiatif M:N dan aturan "paling banyak satu pembayaran aktif" (baris 129–138 dan 213–215):

```sql
    CONSTRAINT ck_detail_pesanan_subtotal
        CHECK (subtotal = harga_satuan * jumlah),
    -- ...
        UNIQUE (pesanan_id, produk_id),

CREATE UNIQUE INDEX uq_pembayaran_aktif_per_pesanan
    ON pembayaran (pesanan_id)
    WHERE status_pembayaran IN ('Pending', 'Verified');
```

## 8. Catatan dan keterbatasan desain (belum diubah)

Catatan berikut hasil audit. **Tidak ada yang diterapkan**; semuanya menunggu keputusan pemilik proyek.

1. `pengiriman.tarif_pengiriman_id` boleh NULL. Checkout baru selalu mengisinya, tetapi database tidak mewajibkannya.
2. `pembayaran.mime_type`/`ukuran_file` boleh NULL, sedangkan kolom sejenis di `bukti_penerimaan` NOT NULL (tidak seragam).
3. `riwayat_status_pesanan.pelaku` boleh NULL.
4. UNIQUE pada email dan `nama_wilayah` peka huruf besar-kecil. Normalisasi dilakukan oleh aplikasi.
5. Tidak ada CHECK yang mengaitkan `status_pengiriman` dengan `tanggal_pengiriman`/`tanggal_diterima`.
6. `produk.harga >= 0` masih mengizinkan harga 0.
7. `tarif_pengiriman.status_tarif` masih ada di skema, tetapi fitur aktif/nonaktif tarif sudah tidak dipakai UI.
8. Invarian lintas tabel (misalnya `pesanan.total_harga = Σ subtotal + ongkir`, dan `jumlah_bayar = total_harga`) ditegakkan backend dalam satu transaksi, tidak dengan constraint database. File `08_insert_sample_transaksi.sql` memverifikasinya di akhir skrip.
9. Dua kolom FK belum terindeks penuh. `detail_pesanan.produk_id` tidak punya indeks; indeks komposit UNIQUE diawali `pesanan_id`, sehingga tidak membantu pencarian per produk. `pembayaran.pesanan_id` hanya tercakup partial index untuk status Pending/Verified. 14 kolom FK lainnya terindeks.
10. Nama CHECK jenis kelamin berbeda: database produksi memakai `customer_jenis_kelamin_check`, sedangkan file 02 memakai `ck_customer_jenis_kelamin`. Aturannya sama; perbedaan ini sudah diputuskan untuk dibiarkan.
