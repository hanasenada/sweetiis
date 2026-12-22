# Laporan Proyek Database — Sweetiis

**Sistem:** Sweetiis, website pemesanan makanan dan minuman UMKM di Timika
**Teknologi:** HTML, CSS, JavaScript (responsive web) · Python Flask · PostgreSQL 18

Semua bukti di laporan ini diambil dari repositori Sweetiis dan dari database uji `sweetiis_uji_demo`. Database uji itu dibangun dari awal dengan script resmi, dijalankan berurutan 02 → 07 → 03 → 04 → 08 → 10 → 09, pada 2026-12-22, lalu dihapus setelah pengujian selesai. Hasilnya dapat diulang dengan menjalankan urutan script yang sama pada database kosong. Lampiran berada di folder `database/`.

**Pemetaan ketentuan tugas ke isi laporan:**

| No | Ketentuan | Bagian laporan |
|---|---|---|
| 1 | Dataset yang relevan dengan aplikasi | 2.1 |
| 2 | Dataset berbentuk UNF | 2.2 |
| 3 | Pemeriksaan anomali | 2.3 |
| 4 | Identifikasi functional dependency | 2.4 |
| 5 | Normalisasi UNF → 1NF → 2NF → 3NF dan pemeriksaan BCNF | 3.1–3.4 |
| 6 | ERD dan mapping ke relational schema | 4.1–4.3 |
| 7 | DDL dan DML dengan PostgreSQL | 5.1–5.2 |
| 8 | Sample data dan complex query (JOIN, subquery/CTE, aggregate/window function) | 5.2–5.4 |
| 9 | Alasan pemilihan jenis database dan trade-off | Bab 6 |

| Lampiran | Isi |
|---|---|
| `normalisasi/unf_rekap_nota_pesanan.csv`, `normalisasi/unf_kartu_stok.csv` | Dataset UNF (Bab 2–3) |
| `erd/` | ERD Crow's Foot lengkap dan versi cetak dua bagian (`sweetiis_erd_bagian_a.png`, `sweetiis_erd_bagian_b.png`), ERD Chen, sumber `.drawio`/`.mmd`, serta `MAPPING_ERD_KE_RELASIONAL.md` (Bab 4) |
| `02`–`11_*.sql`, `SAMPLE_DATA_DAN_COMPLEX_QUERY.md` | DDL, DML, complex query, bukti eksekusi (Bab 5) |
| `JUSTIFIKASI_DATABASE.md` | Pembahasan lengkap pemilihan database (Bab 6) |
| `PRESENTASI_DAN_DEMO.md` | Alur presentasi 8–10 menit, skrip demo, dan persiapan Q&A |

---

## Chapter 1 — Description of the Case and Identified Problems

### 1.1 Deskripsi kasus

Sweetiis menjual 15 produk makanan dan minuman (misalnya Brownie Box, Klapetart, Mochi, Mango Smoothies) lewat website. Ada dua peran pengguna:
- **Customer**: mendaftar, memesan, mengunggah bukti bayar, dan mengonfirmasi penerimaan barang.
- **Admin**: mengelola katalog, stok, tarif, dan memverifikasi pembayaran serta penerimaan.

Proses bisnis yang tercatat di database:

1. **Katalog dan stok.** Admin mengelola kategori, produk (harga, stok, status `Active`/`Draft`), dan mutasi stok (`Masuk`, `Keluar`, `Penyesuaian`).
2. **Checkout.** Customer memilih produk dan wilayah pengiriman di Timika. Sistem mencatat pesanan berstatus `Waiting Payment`. Harga, nama produk, dan ongkir **disalin saat itu juga** (snapshot), sehingga perubahan harga atau tarif kemudian tidak mengubah pesanan lama.
3. **Pembayaran manual.** Customer mengunggah bukti QRIS/transfer. Admin memverifikasi atau menolak dengan alasan. Pesanan yang buktinya ditolak dan tidak diunggah ulang dalam batas waktu dibatalkan oleh sistem.
4. **Pengurangan stok saat verifikasi.** Stok fisik baru dipotong ketika pembayaran diverifikasi, dan setiap potongan dicatat sebagai mutasi `Keluar`.
5. **Pengiriman dan bukti penerimaan.** Admin mengirim barang (nomor resi opsional). Customer mengunggah foto bukti penerimaan, lalu Admin menyetujuinya sehingga pesanan menjadi `Completed`.
6. **Jejak audit.** Setiap perubahan status pesanan, pembayaran, pengiriman, dan bukti penerimaan dicatat beserta pelakunya (Customer, Admin, atau System).

### 1.2 Kekhasan kasus Sweetiis

Hal-hal berikut berasal dari implementasi Sweetiis sendiri. Laporan ini tidak membandingkan dengan proyek kelompok lain.

| Kekhasan | Bukti implementasi |
|---|---|
| Ongkir per wilayah layanan di Timika, disimpan sebagai snapshot per pesanan | Tabel `tarif_pengiriman` (11 wilayah resmi di `11_insert_tarif_pengiriman.sql`); `pengiriman.biaya_pengiriman` disalin di `backend/services/pesanan.py:393` |
| Verifikasi pembayaran manual dengan penolakan dan unggah ulang, maksimal satu pembayaran aktif per pesanan | Partial unique index `uq_pembayaran_aktif_per_pesanan`; CHECK `ck_pembayaran_verifikasi`, `ck_pembayaran_alasan_penolakan` |
| Stok baru berkurang saat pembayaran diverifikasi, dan setiap perubahan stok punya rantai sebelum/sesudah yang bisa diaudit | `mutasi_stok` dengan CHECK `ck_mutasi_stok_perhitungan`; verifikasi dalam satu transaksi (`backend/routes/admin_pembayaran.py:164`) |
| Penyelesaian pesanan berdasarkan bukti penerimaan dari Customer, bukan hanya status kirim | Tabel `bukti_penerimaan` dengan alur `Pending`/`Approved`/`Rejected` |
| Riwayat status dengan jenis aktivitas dan pelaku | `riwayat_status_pesanan` dengan 4 CHECK konsistensi |

### 1.3 Masalah yang diidentifikasi

Proses sebelum website Sweetiis ada (misalnya pencatatan di buku atau chat) **tidak terdokumentasi** di proyek. Karena itu, masalah di bawah dirumuskan dari kebutuhan data proses bisnis di 1.1, bukan dari klaim tentang kondisi lama.

1. **Redundansi dan anomali** bila pesanan dicatat sebagai satu nota datar: data Customer, produk, kategori, tarif, dan Admin berulang di setiap nota (Bab 2).
2. **Risiko penjualan melebihi stok** bila dua Customer checkout produk yang sama pada waktu bersamaan.
3. **Integritas uang**: total pesanan, jumlah bayar, dan ongkir harus konsisten dan tidak berubah setelah pesanan dibuat.
4. **Jejak verifikasi**: harus jelas siapa yang memverifikasi atau menolak pembayaran dan penerimaan, kapan, serta apa alasannya.
5. **Laporan penjualan** per produk dan kategori, hanya dari pesanan yang benar-benar selesai dan terbayar.

---

## Chapter 2 — Dataset Description and Potential Anomalies

### 2.1 Dataset yang digunakan aplikasi

| Data | Sumber di proyek | Isi |
|---|---|---|
| Katalog produk | `03_insert_data.sql` + `10_lengkapi_katalog_produk.sql`; sama dengan katalog website (halaman detail, `images/`, `price-sync.js`) | 2 kategori, 15 produk (nama, harga, stok awal, slug, gambar, deskripsi) |
| Tarif pengiriman resmi | `11_insert_tarif_pengiriman.sql` (hanya untuk `sweetiis_dev`) | 11 wilayah Timika, 3 zona tarif (Rp10.000 / Rp15.000 / Rp20.000) |
| Akun contoh | `04_insert_sample_data.sql` | 1 Admin, 2 Customer |
| Transaksi demo | `08_insert_sample_transaksi.sql` | 8 pesanan dengan semua status, 3 admin, 3 kategori, 5 customer, 4 tarif demo, pembayaran (termasuk ditolak), pengiriman, bukti penerimaan, riwayat, mutasi stok |

**Alasan pemilihan dataset:**
- Katalog produk (nama, harga, deskripsi, gambar, slug) sama dengan katalog yang ditampilkan website Sweetiis. Ini data katalog, bukan data transaksi.
- Transaksi demo dirancang untuk menutup seluruh jalur proses bisnis: setiap status pesanan, pembayaran ditolak lalu dibayar ulang, pembatalan otomatis, dan penyesuaian stok. Dengan begitu semua aturan dan query dapat didemonstrasikan.
- Data pribadi Customer sungguhan tidak dipakai. Semua akun demo memakai domain `example.com`/`sweetiis.example` dan hash password placeholder yang tidak bisa dipakai login.

### 2.2 Dataset UNF (Unnormalized Form)

> **Status dataset.** Dataset UNF Sweetiis adalah **rekonstruksi berbasis data demo**. Dataset ini bukan data mentah asli, bukan berkas lama milik Sweetiis, dan bukan transaksi nyata. Semua pesanan, Customer, dan pembayaran di dalamnya berasal dari data demo file `08_insert_sample_transaksi.sql`.

Sweetiis tidak memiliki berkas data mentah lama, karena aplikasi langsung menyimpan data ke tabel yang sudah dinormalisasi. Ciri data demo terlihat langsung di dataset: akun memakai domain `example.com`/`sweetiis.example`, hash password berisi placeholder `TEMPORARY_HASH_NOT_FOR_LOGIN`, dan path berkas diawali `sample-demo/tanpa-file/`.

**Metodologi penyusunan dataset UNF:**
1. **Dasar proses bisnis.** Dua dokumen dipilih karena masing-masing mewakili satu alur di Sweetiis. *Rekap Nota Pesanan* mewakili alur checkout → pembayaran → pengiriman → bukti penerimaan, yang di aplikasi tampil pada halaman detail pesanan. *Kartu Stok* mewakili alur mutasi stok pada halaman inventory Admin.
2. **Sumber nilai.** Nilai diekspor dari database uji `sweetiis_uji_demo` (dibangun dengan urutan script di Bab 5). Tabel-tabelnya digabung kembali (denormalisasi) dengan JOIN, sehingga setiap nilai konsisten dengan data aplikasi.
3. **Bentuk UNF disengaja.** Setiap dokumen ditulis satu baris per nota atau per produk. Kelompok atribut berulang (ITEM, PEMBAYARAN, BUKTI_TERIMA, RIWAYAT, MUTASI) **tidak dipecah**, tetapi ditulis dalam satu sel: antar-anggota dipisah `||`, dan setiap atribut ditulis `atribut=nilai; …`. Dengan begitu kelompok berulang tetap terlihat.
4. **Kegunaan.** Dataset ini dipakai untuk menunjukkan anomali (2.3) dan mengidentifikasi FD (2.4) **sebelum** normalisasi (Bab 3).
5. **Reproduksi.** Database `sweetiis_uji_demo` sudah dihapus setelah pengujian. Dataset dapat dibangun ulang dengan menjalankan urutan script yang sama pada database kosong.

**Pemeriksaan kesesuaian CSV dengan laporan.** Kedua berkas CSV dibaca ulang dan dicocokkan dengan uraian di bab ini:

| Butir | Rekap Nota Pesanan | Kartu Stok |
|---|---|---|
| Jumlah baris data | 8 (pesanan #1–#8) | 15 (satu per produk) |
| Kolom | 28: 24 atribut tunggal + 4 kolom kelompok berulang | 10: 9 atribut tunggal + 1 kolom kelompok berulang |
| Anggota kelompok berulang | ITEM 12, PEMBAYARAN 9, BUKTI_TERIMA 5, RIWAYAT 59 | MUTASI 27 (16 Masuk, 10 Keluar, 1 Penyesuaian) |
| Nama atribut | sama dengan struktur NOTA_PESANAN di bawah | sama dengan struktur KARTU_STOK di bawah |
| Konsistensi angka | `subtotal = harga_satuan × jumlah` dan `total_harga = Σ subtotal + ongkir_pesanan` berlaku di 8 baris | satu Penyesuaian: stok 20 → 18, jumlah 2 |
| Contoh anomali di 2.3 | customer1 (#1, #4), customer2 (#2, #7), customer3 (#3, #8), customer4 (#5), customer5 (#6); Wilayah Demo A di 4 nota | kategori Makanan di 12 baris |

**Dokumen 1 — Rekap Nota Pesanan** (`normalisasi/unf_rekap_nota_pesanan.csv`, 8 baris, satu baris per pesanan):

```
NOTA_PESANAN (
  no_pesanan, tanggal_pesanan, status_pesanan, total_harga,
  customer_email, customer_nama, customer_password_hash, customer_telepon,
  customer_alamat, customer_jenis_kelamin,
  nama_penerima, no_telepon_penerima, alamat_pengiriman, status_pengiriman,
  tanggal_pengiriman, tanggal_diterima, nomor_resi, ongkir_pesanan,
  nama_wilayah, tarif_biaya_berlaku, status_tarif, tarif_dibuat_oleh_email,
  tarif_tanggal_dibuat, tarif_tanggal_diperbarui,
  { ITEM: slug, nama_produk, deskripsi_produk, harga_katalog, stok, status_produk,
          gambar_produk, nama_kategori, deskripsi_kategori,
          jumlah, harga_satuan, nama_produk_saat_pesan, subtotal },
  { PEMBAYARAN: tanggal_pembayaran, metode_pembayaran, jumlah_bayar, bukti_pembayaran,
          nama_file, mime_type, ukuran_file, status_pembayaran, alasan_penolakan,
          waktu_verifikasi, verifikator_email, verifikator_nama, verifikator_password_hash },
  { BUKTI_TERIMA: path_bukti, nama_file, mime_type, ukuran_file, status_bukti,
          tanggal_upload, waktu_verifikasi, alasan_penolakan, peninjau_email, peninjau_nama },
  { RIWAYAT: jenis_aktivitas, status_sebelumnya, status_baru, waktu_perubahan,
          keterangan, pelaku, admin_email, admin_nama }
)
```

**Dokumen 2 — Kartu Stok** (`normalisasi/unf_kartu_stok.csv`, 15 baris, satu baris per produk):

```
KARTU_STOK (
  slug, nama_produk, deskripsi_produk, harga, status_produk, stok_akhir, gambar_produk,
  nama_kategori, deskripsi_kategori,
  { MUTASI: tanggal_mutasi, jenis_mutasi, jumlah, stok_sebelum, stok_sesudah,
            keterangan, admin_email, admin_nama, no_pesanan }
)
```

Kartu stok diperlukan karena mutasi `Masuk` dan `Penyesuaian` terjadi tanpa pesanan, sehingga tidak muncul di nota.

Di CSV, setiap anggota kelompok berulang ditulis `atribut=nilai; …`, dan antar-anggota dipisah `||`.

Contoh satu baris nota (pesanan #1, diringkas; kolom lengkap ada di CSV):

| no_pesanan | status | total | customer_email | nama_wilayah | ongkir_pesanan | ITEM (berulang) | PEMBAYARAN (berulang) |
|---|---|---|---|---|---|---|---|
| 1 | Completed | 100000.00 | customer1@example.com | Wilayah Demo A (bukan tarif resmi) | 10000.00 | slug=brownie-box; …; jumlah=2; harga_satuan=30000.00; subtotal=60000.00 ‖ slug=cappucino-cincau; …; jumlah=2; harga_satuan=15000.00; subtotal=30000.00 | metode_pembayaran=QRIS; jumlah_bayar=100000.00; status_pembayaran=Verified; verifikator_email=admin@sweetiis.example; … |

### 2.3 Potensi anomali pada UNF (contoh dari data demo)

| Anomali | Contoh nyata pada dataset |
|---|---|
| **Insertion anomaly** | Wilayah *Demo D* belum pernah dipakai pesanan; kategori *Paket Hampers* belum punya produk; Admin `admin2`/`admin3` belum memverifikasi apa pun. Ketiganya **tidak bisa dicatat** di Rekap Nota tanpa membuat pesanan palsu. Produk baru pun tidak bisa dicatat sebelum ada yang membelinya. |
| **Update anomaly** | `customer1@example.com` muncul di nota #1 dan #4, demikian pula customer2 (#2, #7) dan customer3 (#3, #8). Mengubah alamat atau telepon harus dilakukan di setiap nota; bila satu terlewat, datanya bertentangan. Tarif *Wilayah Demo A* tercatat di 4 nota. Deskripsi kategori *Makanan* berulang di 12 baris Kartu Stok. |
| **Deletion anomaly** | `customer4` dan `customer5` masing-masing hanya punya satu pesanan (#5 dan #6). Menghapus nota itu ikut menghapus satu-satunya catatan akun mereka. Menghapus nota #1 juga menghapus jejak verifikasi Admin atas pembayarannya. |
| **Nilai tidak atomik** | Sel ITEM, PEMBAYARAN, BUKTI_TERIMA, RIWAYAT, dan MUTASI berisi banyak nilai, sehingga tidak bisa diberi constraint atau di-query per item. |

### 2.4 Functional dependency (FD)

Notasi: `X → Y` berarti nilai X menentukan tepat satu nilai Y.

**FD terbukti** (ditegakkan oleh UNIQUE/PK di database, atau oleh aturan hitung di kode aplikasi yang juga diperiksa CHECK):

| No | FD | Bukti |
|---|---|---|
| F1 | `customer_email → customer_nama, password_hash, telepon, alamat, jenis_kelamin` | `customer.email UNIQUE` |
| F2 | `admin_email → admin_nama, admin_password_hash` | `admin.email UNIQUE` |
| F3 | `nama_kategori → deskripsi_kategori` | `kategori.nama_kategori UNIQUE` |
| F4 | `slug → nama_produk, deskripsi_produk, harga_katalog, stok, status_produk, gambar_produk, nama_kategori` | `produk.slug UNIQUE`; setiap produk punya tepat satu kategori (`produk.kategori_id NOT NULL`) |
| F5 | `nama_wilayah → tarif_biaya_berlaku, status_tarif, tarif_dibuat_oleh_email, tarif_tanggal_dibuat, tarif_tanggal_diperbarui` | `tarif_pengiriman.nama_wilayah UNIQUE` |
| F6 | `no_pesanan → tanggal_pesanan, status_pesanan, total_harga, customer_email` | Satu pesanan milik satu Customer (`pesanan.customer_id NOT NULL`) |
| F7 | `no_pesanan → nama_penerima, no_telepon_penerima, alamat_pengiriman, status_pengiriman, tanggal_pengiriman, tanggal_diterima, nomor_resi, ongkir_pesanan, nama_wilayah` | Satu pesanan punya satu pengiriman (`pengiriman.pesanan_id UNIQUE`) |
| F8 | `{no_pesanan, slug} → jumlah, harga_satuan, nama_produk_saat_pesan, subtotal` | `UNIQUE(pesanan_id, produk_id)`; snapshot di `backend/services/pesanan.py:385–387` |
| F9 | `{harga_satuan, jumlah} → subtotal` | Aturan hitung `subtotal = harga_satuan × jumlah` (`backend/services/pesanan.py:386`; CHECK `ck_detail_pesanan_subtotal`) |
| F10 | `{stok_sebelum, stok_sesudah} → jumlah` | Aturan hitung `jumlah = abs(stok_sesudah − stok_sebelum)` yang berlaku untuk ketiga jenis mutasi (`backend/services/stok.py:69–85`; CHECK `ck_mutasi_stok_perhitungan`) |

CHECK pada F9 dan F10 hanya **bukti bahwa aturan hitung itu berlaku**. CHECK tidak menghapus FD-nya; justru CHECK menegaskan bahwa FD tersebut ada (pembahasan di 3.4).

**FD yang bergantung pada asumsi (tidak dijamin database):**

| No | FD | Dasar | Dijamin database? |
|---|---|---|---|
| F11 | `bukti_pembayaran → mime_type, ukuran_file` (tabel `pembayaran`) dan `path_bukti → mime_type, ukuran_file` (tabel `bukti_penerimaan`) | Makna data: satu path menunjuk satu berkas, dan satu berkas punya satu jenis MIME dan satu ukuran | **Tidak.** Tidak ada `UNIQUE` pada kolom path dan tidak ada constraint yang mengaitkan path dengan MIME/ukuran |

Keunikan path hanya dihasilkan aplikasi: nama berkas memuat token acak `secrets.token_hex(8)` (`backend/services/upload.py:219`), dan path hanya diisi dari hasil unggahan (`backend/services/pembayaran.py:156`, `backend/services/bukti_penerimaan.py:118`). Data `sweetiis_dev` (5 path berbeda untuk 5 pembayaran, 1 untuk 1 bukti) dan data demo juga tidak berisi path ganda. Semua itu hanya bukti pendukung, **bukan jaminan database**. Akibatnya pada status BCNF dibahas di 3.4.3.

**Dependensi bersyarat (bukan FD pada seluruh relasi).** Pada `mutasi_stok`, aturan `stok_sesudah = stok_sebelum ± jumlah` hanya menentukan `stok_sesudah` untuk sebagian baris:
- bila `jenis_mutasi = 'Masuk'`: `stok_sesudah = stok_sebelum + jumlah`;
- bila `jenis_mutasi = 'Keluar'`: `stok_sesudah = stok_sebelum − jumlah`;
- bila `jenis_mutasi = 'Penyesuaian'`: arah selisih boleh naik atau turun. Contoh: `stok_sebelum = 20`, `jumlah = 2` dapat menghasilkan `stok_sesudah = 18` atau `22`.

Karena itu `{jenis_mutasi, stok_sebelum, jumlah} → stok_sesudah` **tidak** berlaku sebagai FD pada seluruh relasi. Versi laporan sebelumnya menuliskannya sebagai F10; pernyataan itu sudah dikoreksi menjadi F10 di atas.

**Bukan FD.** Pernyataan berikut sering dianggap FD, tetapi tidak berlaku. Ini dibuktikan oleh kode:
- `slug ↛ harga_satuan` dan `slug ↛ nama_produk_saat_pesan`. Harga dan nama disalin saat checkout, sedangkan Admin dapat mengubah harga produk setelahnya. Akibatnya harga di pesanan lama boleh berbeda dari harga katalog.
- `nama_wilayah ↛ ongkir_pesanan`. Ongkir disalin saat checkout (`pesanan.py:393`), sedangkan Admin dapat mengubah tarif (`backend/services/pengiriman.py:168 ubah_tarif`). Kolom `tarif_biaya_berlaku` dan `ongkir_pesanan` di UNF sengaja dipisahkan.
- `customer_alamat ↛ alamat_pengiriman`. Alamat kirim diisi per pesanan dan boleh berbeda dari alamat profil. Di data demo keduanya kebetulan sama untuk 8 dari 8 pesanan, tetapi itu bukan aturan.

**Asumsi yang masih perlu dikonfirmasi pemilik bisnis:**
- A1. Satu pembayaran dapat dikenali dari `{no_pesanan, tanggal_pembayaran}`. Aplikasi tidak menjamin hal ini, sehingga implementasi memakai `pembayaran_id`. Hal yang sama berlaku untuk bukti penerimaan, riwayat, dan mutasi.
- A2. Nama produk tidak harus unik. Basis data tidak mewajibkannya; yang unik adalah `slug`.
- A3. Alamat disimpan sebagai satu teks (jalan, kelurahan, dan kota tidak dipecah), karena aplikasi memperlakukannya sebagai satu isian.
- A4. Satu berkas unggahan hanya dicatat di satu baris. Path berkas dibuat unik oleh aplikasi (token acak), tetapi kolom path **tidak** dideklarasikan `UNIQUE` di basis data. Asumsi ini perlu dikonfirmasi sebagai aturan bisnis; selama belum ditegakkan database, status BCNF yang bergantung padanya tetap bersyarat.

---

## Chapter 3 — Detailed Normalization from UNF to 3NF/BCNF

Acuan teori: Elmasri & Navathe (2016), bab 14. Garis bawah (`_x_`) menandai primary key.

### 3.1 UNF → 1NF

**Masalah:** ada lima kelompok berulang (ITEM, PEMBAYARAN, BUKTI_TERIMA, RIWAYAT, MUTASI) dan sel bernilai ganda.

**Langkah:** setiap kelompok berulang dipindahkan ke relasi sendiri, membawa kunci induknya. Setiap sel dibuat bernilai tunggal (atomik). Pembayaran, bukti, riwayat, dan mutasi tidak punya kunci alami yang dijamin unik (asumsi A1), sehingga diberi kunci pengganti.

| Relasi 1NF | Primary key | Atribut |
|---|---|---|
| R1 PESANAN_1NF | `_no_pesanan_` | semua atribut tunggal nota (F6, F7, data Customer, data tarif) |
| R2 ITEM_1NF | `_no_pesanan, slug_` | atribut produk + kategori + jumlah, harga_satuan, nama_produk_saat_pesan, subtotal |
| R3 PEMBAYARAN_1NF | `_pembayaran_id_` | no_pesanan, atribut pembayaran, verifikator_email, verifikator_nama, verifikator_password_hash |
| R4 BUKTI_1NF | `_bukti_penerimaan_id_` | no_pesanan, atribut bukti, peninjau_email, peninjau_nama |
| R5 RIWAYAT_1NF | `_riwayat_id_` | no_pesanan, atribut riwayat, admin_email, admin_nama |
| R6 MUTASI_1NF | `_mutasi_id_` | slug, atribut produk + kategori, atribut mutasi, admin_email, admin_nama, no_pesanan |

Semua relasi kini atomik, tetapi redundansi (anomali 2.3) masih ada.

### 3.2 1NF → 2NF

**Candidate key:**
- R1: `{no_pesanan}`.
- R2: `{no_pesanan, slug}` (komposit).
- R3–R6: kunci pengganti tunggal.

Partial dependency hanya mungkin muncul pada relasi berkunci komposit, yaitu **R2**.

| FD di R2 | Jenis |
|---|---|
| `{no_pesanan, slug} → jumlah, harga_satuan, nama_produk_saat_pesan, subtotal` | penuh (F8) |
| `slug → nama_produk, deskripsi_produk, harga_katalog, stok, status_produk, gambar_produk, nama_kategori, deskripsi_kategori` | **parsial**: hanya bergantung pada sebagian kunci (F4) |

**Pemecahan R2:**
- `PRODUK_2NF(_slug_, nama_produk, deskripsi_produk, harga, stok, status_produk, gambar_produk, nama_kategori, deskripsi_kategori)`
- `DETAIL_2NF(_no_pesanan, slug_, jumlah, harga_satuan, nama_produk_saat_pesan, subtotal)`

`harga_satuan` tetap di DETAIL karena merupakan snapshot, bukan bergantung pada `slug` (lihat "Bukan FD" di 2.4).

Untuk R6 MUTASI_1NF, atribut produk ikut dipindahkan ke PRODUK_2NF pada langkah 3NF (ketergantungannya transitif lewat `slug`). R1 dan R3–R5 berkunci tunggal, sehingga otomatis memenuhi 2NF.

### 3.3 2NF → 3NF

**Transitive dependency** (atribut non-kunci menentukan atribut non-kunci lain):

| Relasi | Rantai transitif | Hasil pemecahan |
|---|---|---|
| R1 PESANAN_1NF | `no_pesanan → customer_email → customer_nama, …` (F6, F1) | **CUSTOMER**(`_customer_email_`, nama, password_hash, telepon, alamat, jenis_kelamin) |
| R1 | `no_pesanan → nama_wilayah → tarif_biaya_berlaku, status_tarif, …` (F7, F5) | **TARIF_PENGIRIMAN**(`_nama_wilayah_`, biaya, status, dibuat_oleh_email, tanggal_dibuat, tanggal_diperbarui) |
| TARIF | `nama_wilayah → dibuat_oleh_email → admin_nama, …` (F5, F2) | **ADMIN**(`_admin_email_`, nama, password_hash) |
| PRODUK_2NF | `slug → nama_kategori → deskripsi_kategori` (F4, F3) | **KATEGORI**(`_nama_kategori_`, deskripsi) |
| R3, R4, R5 | `id → admin_email → admin_nama, password_hash` (F2) | atribut Admin dipindahkan ke ADMIN; tersisa FK `admin_email` |
| R6 MUTASI | `mutasi_id → slug → atribut produk` dan `mutasi_id → admin_email → atribut admin` | tersisa FK `slug`, `admin_email`, `no_pesanan` |

**Pemisahan PESANAN dan PENGIRIMAN.** Setelah langkah di atas, atribut pengiriman (F7) bergantung langsung pada `no_pesanan`, sehingga 3NF **tidak mewajibkan** pemisahan. Implementasi tetap memisahkannya menjadi tabel `pengiriman` berelasi 1:1 (`pesanan_id UNIQUE`). Ini keputusan desain, bukan tuntutan normalisasi:
- pengiriman punya siklus status sendiri (`Preparing` → `Shipped` → `Delivered`);
- tanggal kirim/terima dan nomor resi terisi belakangan;
- FK opsional ke tarif lebih jelas bila berada di tabel tersendiri.

**Hasil 3NF dan penelusuran ke 12 tabel implementasi:**

| Relasi 3NF | Tabel PostgreSQL | Kunci alami (candidate key) | Primary key implementasi |
|---|---|---|---|
| ADMIN | `admin` | `email` | `admin_id` |
| CUSTOMER | `customer` | `email` | `customer_id` |
| KATEGORI | `kategori` | `nama_kategori` | `kategori_id` |
| TARIF_PENGIRIMAN | `tarif_pengiriman` | `nama_wilayah` | `tarif_pengiriman_id` |
| PRODUK | `produk` | `slug` | `produk_id` |
| PESANAN (tanpa atribut pengiriman) | `pesanan` | `no_pesanan` | `pesanan_id` |
| PENGIRIMAN (dipisah 1:1 dari pesanan) | `pengiriman` | `pesanan_id` | `pengiriman_id` |
| DETAIL | `detail_pesanan` | `{pesanan_id, produk_id}` | `detail_id` |
| PEMBAYARAN | `pembayaran` | — (asumsi A1) | `pembayaran_id` |
| BUKTI_PENERIMAAN | `bukti_penerimaan` | — | `bukti_penerimaan_id` |
| RIWAYAT | `riwayat_status_pesanan` | — | `riwayat_id` |
| MUTASI | `mutasi_stok` | — | `mutasi_id` |

Kunci alami diganti kunci pengganti `BIGINT GENERATED ALWAYS AS IDENTITY` agar FK tetap stabil bila email, slug, atau nama wilayah berubah. Kunci alami tetap dijaga dengan `UNIQUE`, sehingga sifatnya sebagai candidate key tidak hilang.

Anomali di 2.3 hilang:
- wilayah, kategori, dan Admin dapat dicatat tanpa pesanan;
- data Customer disimpan sekali;
- menghapus pesanan tidak menghapus Customer. Selain itu `ON DELETE RESTRICT` mencegah penghapusan induk yang masih dipakai.

**Catatan 3NF untuk atribut turunan.** Hasil 3NF di atas berlaku untuk **rancangan logis tanpa atribut turunan**. Tabel implementasi `detail_pesanan` dan `mutasi_stok` masing-masing menyimpan satu atribut turunan (`subtotal` dan `jumlah`). Atribut itu ditentukan oleh himpunan atribut yang bukan superkey (F9, F10). Atribut turunan itu juga bukan atribut prima. Jadi secara formal kedua tabel implementasi **tidak memenuhi 3NF**, dan karenanya juga tidak memenuhi BCNF. Status `pembayaran` dan `bukti_penerimaan` bergantung pada asumsi A4 (F11). Rinciannya ada di 3.4.

### 3.4 Pemeriksaan BCNF

**Definisi.** Relasi R memenuhi BCNF bila untuk setiap FD non-trivial `X → Y` yang berlaku di R, X adalah superkey R (Elmasri & Navathe, 2016, bab 14). 3NF sedikit lebih longgar: FD `X → A` masih diterima bila A adalah atribut prima (bagian dari suatu candidate key). Karena itu setiap pelanggaran 3NF juga pelanggaran BCNF, tetapi tidak sebaliknya.

**Prinsip pemeriksaan:**
- Yang diperiksa adalah FD yang berlaku pada **setiap instance sah** relasi menurut aturan bisnis dan kode aplikasi, bukan hanya pada data contoh.
- CHECK constraint **tidak** dipakai sebagai alasan bahwa pelanggaran hilang. CHECK seperti `subtotal = harga_satuan * jumlah` justru menyatakan bahwa FD tersebut berlaku di setiap baris. Status BCNF ditentukan oleh determinannya, bukan oleh cara FD itu ditegakkan.
- Kunci pengganti (`*_id`) dan kunci alami yang dijaga `UNIQUE` sama-sama dihitung sebagai candidate key.

#### 3.4.1 Temuan 1 — `detail_pesanan`

Skema: `detail_pesanan(detail_id, pesanan_id, produk_id, jumlah, harga_satuan, subtotal, nama_produk)`.

| Butir | Hasil |
|---|---|
| FD | `{harga_satuan, jumlah} → subtotal` (F9) |
| Candidate key | `{detail_id}` (PK) dan `{pesanan_id, produk_id}` (`UNIQUE`) |
| Determinan | `{harga_satuan, jumlah}` |
| Determinan superkey? | **Tidak.** Dua baris berbeda boleh punya harga dan jumlah yang sama, misalnya dua pesanan yang masing-masing membeli 2 produk seharga 15.000. Pasangan itu tidak mengenali satu baris |
| Status 3NF | **Melanggar.** `subtotal` bukan atribut prima |
| Status BCNF | **Melanggar** |
| Alternatif dekomposisi | Memecah menjadi `R_a(harga_satuan, jumlah, subtotal)` dan `R_b(detail_id, pesanan_id, produk_id, jumlah, harga_satuan, nama_produk)` memang lossless (atribut bersama `{harga_satuan, jumlah}` adalah kunci `R_a`). Namun `R_a` hanyalah tabel perkalian, bukan entitas bisnis, sehingga tidak bermakna |
| Alternatif yang dianjurkan | **Hapus `subtotal` dari penyimpanan** dan hitung lewat query atau view: `harga_satuan * jumlah AS subtotal`. *Generated column* (`GENERATED ALWAYS AS (harga_satuan * jumlah) STORED`) mencegah salah isi, tetapi kolomnya tetap tersimpan, sehingga secara formal relasi tetap tidak BCNF |
| Dampak bila dihapus | Backend memetakan kolom ini di model (`backend/models/pesanan.py:78`), menulisnya saat checkout (`backend/services/pesanan.py:386`), dan laporan Admin menjumlahkannya (`backend/routes/admin_laporan.py:261`). File `08_insert_sample_transaksi.sql` mengisinya. Query 1 di `09_complex_query.sql` memakai `SUM(dp.subtotal)`. `ck_detail_pesanan_subtotal` harus dihapus. Ketiga titik ini harus diubah serentak |

Atribut lain di tabel ini tidak menimbulkan pelanggaran:
- `produk_id ↛ harga_satuan` dan `produk_id ↛ nama_produk`, karena keduanya snapshot saat checkout (`pesanan.py:211`, `:385–387`) dan harga katalog dapat diubah Admin setelahnya.
- `{harga_satuan, subtotal} → jumlah` berlaku hanya bila `harga_satuan > 0`. Basis data membolehkan `harga_satuan = 0` (CHECK `>= 0`), sehingga FD ini **tidak** berlaku pada semua instance sah dan tidak dihitung.

#### 3.4.2 Temuan 2 — `mutasi_stok`

Skema: `mutasi_stok(mutasi_id, produk_id, admin_id, pesanan_id, jenis_mutasi, jumlah, tanggal_mutasi, keterangan, stok_sebelum, stok_sesudah)`.

**Aturan tiap jenis mutasi** (`backend/services/stok.py:69–85` dan CHECK `ck_mutasi_stok_perhitungan`):

| Jenis | Aturan | Konsekuensi untuk `jumlah` |
|---|---|---|
| Masuk | `stok_sesudah = stok_sebelum + jumlah` | `jumlah = stok_sesudah − stok_sebelum` |
| Keluar | `stok_sebelum >= jumlah` dan `stok_sesudah = stok_sebelum − jumlah` | `jumlah = stok_sebelum − stok_sesudah` |
| Penyesuaian | `stok_sesudah` = hasil hitung fisik, `stok_sesudah <> stok_sebelum` | `jumlah = abs(stok_sesudah − stok_sebelum)` (`stok.py:85`) |

Pada ketiga jenis berlaku `jumlah = abs(stok_sesudah − stok_sebelum)`, karena `jumlah > 0`. Jadi FD `{stok_sebelum, stok_sesudah} → jumlah` (F10) berlaku pada **seluruh** relasi, tanpa syarat jenis mutasi.

FD lain yang juga diperiksa (tiga pertama **tidak** berlaku):
- `{jenis_mutasi, stok_sebelum, jumlah} → stok_sesudah`: gagal untuk Penyesuaian. Contoh: sebelum 20, jumlah 2 bisa menjadi 18 atau 22. Ini dependensi bersyarat (hanya untuk Masuk/Keluar), bukan FD relasi. Jadi `stok_sesudah` **bukan** atribut yang melanggar BCNF.
- `{stok_sebelum, jumlah} → stok_sesudah`: gagal karena Masuk dan Keluar memberi hasil berbeda.
- `{stok_sebelum, stok_sesudah} → jenis_mutasi`: gagal, karena kenaikan stok bisa berasal dari Masuk atau Penyesuaian, dan penurunan stok dari Keluar atau Penyesuaian.
- `{jenis_mutasi, stok_sebelum, stok_sesudah} → jumlah` memang berlaku, tetapi hanya karena memuat F10; FD tambahan dari aturan per jenis tidak memberi determinan baru yang lebih kecil.

| Butir | Hasil |
|---|---|
| FD | `{stok_sebelum, stok_sesudah} → jumlah` (F10) |
| Candidate key | Hanya `{mutasi_id}`. Tidak ada kunci alami (asumsi A1): dua mutasi boleh terjadi pada produk dan waktu yang sama |
| Determinan | `{stok_sebelum, stok_sesudah}` |
| Determinan superkey? | **Tidak.** Pasangan stok yang sama dapat muncul di banyak baris, misalnya mutasi 10 → 12 pada dua produk berbeda |
| Status 3NF | **Melanggar.** `jumlah` bukan atribut prima |
| Status BCNF | **Melanggar** |
| Atribut turunan | **`jumlah`**, bukan `stok_sesudah`. `stok_sesudah` tidak dapat diturunkan dari atribut lain dalam baris yang sama untuk mutasi Penyesuaian |
| Alternatif 1 | Hapus `jumlah`; hitung lewat view sebagai `abs(stok_sesudah − stok_sebelum)` |
| Alternatif 2 | Simpan selisih bertanda `perubahan` (positif/negatif) dan `stok_sebelum`, lalu hapus `jumlah` dan `stok_sesudah`; `stok_sesudah = stok_sebelum + perubahan` dihitung lewat view. Perlu diperiksa ulang apakah `jenis_mutasi` lalu menjadi turunan sebagian dari tanda `perubahan` |
| Dampak bila diubah | `stok.py` menulis ketiga kolom; antarmuka Admin (`admin/inventory.js`) dan laporan menampilkan `jumlah`; file 08 mengisinya; CHECK `ck_mutasi_stok_perhitungan` dan `mutasi_stok_jumlah_check` harus ditulis ulang |

**Bukan FD di dalam relasi.** `stok_sebelum` satu mutasi sama dengan `stok_sesudah` mutasi sebelumnya untuk produk yang sama. Ini ketergantungan **antar-baris** (urutan kartu stok), bukan FD, sehingga tidak dinilai oleh BCNF. Konsistensinya dijaga dengan penguncian baris produk (`FOR UPDATE`, `stok.py:61`).

#### 3.4.3 Temuan 3 — `pembayaran` dan `bukti_penerimaan` (bersyarat)

| Butir | `pembayaran` | `bukti_penerimaan` |
|---|---|---|
| FD | `bukti_pembayaran → mime_type, ukuran_file` (F11) | `path_bukti → mime_type, ukuran_file` (F11) |
| Dasar FD | Makna berkas; tidak dideklarasikan di database | sama |
| Candidate key yang dijamin database | `{pembayaran_id}` | `{bukti_penerimaan_id}` |
| Apakah determinan superkey? | Hanya bila asumsi A4 berlaku (satu unggahan = satu baris). Database tidak menjaminnya, karena `bukti_pembayaran` tidak `UNIQUE` | sama, untuk `path_bukti` |
| Kasus 1: A4 berlaku | path menjadi candidate key → F11 berdeterminan superkey → **memenuhi 3NF dan BCNF** | sama |
| Kasus 2: path boleh berulang | F11 tetap berlaku (berkas yang sama punya MIME dan ukuran yang sama), tetapi determinannya bukan superkey dan `mime_type`, `ukuran_file` bukan atribut prima → **melanggar 3NF dan BCNF** | sama |
| Kesimpulan | **Bersyarat; tidak dapat dibuktikan dari skema saja** | sama |
| Alternatif | Tegakkan A4 dengan `UNIQUE` pada kolom path, atau pindahkan metadata berkas ke tabel berkas tersendiri dengan path sebagai kunci | sama |
| Dampak | Keduanya perubahan struktur, sehingga di luar lingkup laporan ini | sama |

Laporan ini **tidak** menyimpulkan kedua tabel memenuhi BCNF hanya karena aplikasi membuat path yang unik. Token acak 64 bit membuat tabrakan nama sangat kecil kemungkinannya, tetapi database tidak memeriksanya. Selain itu, tidak ada constraint yang mencegah baris lain diisi path yang sama, misalnya lewat SQL manual. `nama_file` tidak termasuk F11 karena menyimpan nama asli berkas dari pengguna, bukan bagian dari path.

#### 3.4.4 Tabel lain

| Tabel | Candidate key | FD non-trivial yang diperiksa | Determinan superkey? | BCNF |
|---|---|---|---|---|
| admin | `{admin_id}`, `{email}` | kunci → semua atribut | Ya | Memenuhi |
| customer | `{customer_id}`, `{email}` | kunci → semua atribut; `no_telepon` tidak unik, sehingga bukan determinan | Ya | Memenuhi |
| kategori | `{kategori_id}`, `{nama_kategori}` | kunci → `nama_kategori`/`kategori_id`, `deskripsi` | Ya | Memenuhi |
| tarif_pengiriman | `{tarif_pengiriman_id}`, `{nama_wilayah}` | kunci → biaya, status, pembuat, tanggal | Ya | Memenuhi |
| produk | `{produk_id}`, `{slug}` | kunci → semua atribut; `nama_produk` tidak unik (asumsi A2) | Ya | Memenuhi |
| pesanan | `{pesanan_id}` | kunci → customer, tanggal, status, `total_harga`; `total_harga` bergantung pada baris tabel lain, bukan FD di dalam relasi | Ya | Memenuhi |
| pengiriman | `{pengiriman_id}`, `{pesanan_id}` | kunci → atribut pengiriman; `tarif_pengiriman_id ↛ biaya_pengiriman` (snapshot, `pesanan.py:393`) | Ya | Memenuhi |
| riwayat_status_pesanan | `{riwayat_id}` | kunci → semua atribut; `status_baru ↛ jenis_aktivitas` (nilai `Shipped`, `Pending`, dan `Rejected` dipakai lebih dari satu jenis aktivitas); `admin_id ↛ pelaku` (`ck_riwayat_admin_pelaku` membolehkan `pelaku` NULL) | Ya | Memenuhi |

CHECK bersyarat seperti `ck_pembayaran_verifikasi`, `chk_bukti_penerimaan_verifikasi`, dan `ck_riwayat_admin_pelaku` hanya mengatur kapan suatu kolom wajib terisi atau wajib NULL. CHECK itu tidak membuat satu atribut menentukan nilai atribut lain pada semua baris, sehingga tidak menghasilkan FD dengan determinan bukan kunci.

#### 3.4.5 Rekap status

| Tabel | 3NF | BCNF | Keterangan |
|---|---|---|---|
| admin, customer, kategori, tarif_pengiriman, produk, pesanan, pengiriman, riwayat_status_pesanan | Memenuhi | Memenuhi | 8 tabel |
| pembayaran, bukti_penerimaan | **Bersyarat A4** | **Bersyarat A4** | 2 tabel; A4 tidak dijamin database (F11) |
| detail_pesanan | **Tidak** | **Tidak** | atribut turunan `subtotal` (F9) |
| mutasi_stok | **Tidak** | **Tidak** | atribut turunan `jumlah` (F10) |

Laporan ini **tidak** mengklaim bahwa seluruh 12 tabel memenuhi BCNF. Yang terbukti: 8 tabel memenuhi BCNF. Dua tabel hanya memenuhi bila asumsi A4 berlaku, dan asumsi itu tidak dijamin database. Dua tabel lainnya melanggar secara formal.

#### 3.4.6 Rancangan relasional formal vs redundansi terkendali

**Rancangan formal (BCNF penuh).** Relasi yang memenuhi BCNF diperoleh dengan **menghapus atribut turunan**, bukan dengan memecah tabel:
- `DETAIL(detail_id, pesanan_id, produk_id, jumlah, harga_satuan, nama_produk)`, dengan `subtotal` dihitung di query/view;
- `MUTASI(mutasi_id, produk_id, admin_id, pesanan_id, jenis_mutasi, tanggal_mutasi, keterangan, stok_sebelum, stok_sesudah)`, dengan `jumlah` dihitung di query/view.

Pada rancangan formal ini, kedua relasi hanya punya FD dengan determinan kunci, sehingga memenuhi BCNF.

**Implementasi (redundansi terkendali).** Implementasi Sweetiis menyimpan `subtotal` dan `jumlah`. Ini adalah **denormalisasi yang disengaja**, bukan bukti bahwa tabel memenuhi BCNF. CHECK membuat nilai yang tidak konsisten ditolak saat INSERT/UPDATE, sehingga risiko anomali pembaruan dikendalikan. Namun redundansinya tetap ada, dan status formalnya tetap melanggar BCNF.

**Keputusan: kolom dipertahankan pada tahap ini.** Alasan teknis:
1. **Ketergantungan kode.** `subtotal` dan `jumlah` ditulis dan dibaca oleh backend, antarmuka Admin, file 08, dan Query 1 di file 09 (lihat baris "Dampak" di 3.4.1 dan 3.4.2). Menghapusnya berarti mengubah skema, backend, data contoh, dan query sekaligus.
2. **Catatan audit.** Kartu stok dan rincian nota dibaca sebagai dokumen historis. Menyimpan nilai yang tercetak di nota atau kartu stok memudahkan pemeriksaan tanpa perlu menghitung ulang.
3. **Biaya hitung kecil dan risiko terkendali.** Kedua atribut adalah aritmetika satu baris. CHECK menjamin nilainya selalu sama dengan hasil hitung, sehingga tidak ada dua versi data yang berbeda.
4. **Batas pekerjaan.** Tahap ini hanya mengoreksi dokumentasi. Struktur database, SQL, backend, dan frontend tidak diubah.

**Rekomendasi bila ingin BCNF penuh:** hapus `detail_pesanan.subtotal` dan `mutasi_stok.jumlah`, buat view (misalnya `v_detail_pesanan`, `v_mutasi_stok`) yang menghitung kedua nilai, lalu ubah backend, file 08, dan file 09 agar membaca dari view. Lakukan lewat migrasi baru, uji pada database pengembangan terlebih dulu.

**Redundansi lintas tabel.** `pesanan.total_harga` (= Σ subtotal + ongkir) dan `produk.stok` (= `stok_sesudah` mutasi terakhir) bergantung pada baris di tabel lain. Ini bukan FD di dalam satu relasi, sehingga tidak membuat `pesanan` atau `produk` melanggar BCNF. Tetap saja keduanya redundansi turunan yang disengaja. Keduanya dijaga oleh transaksi backend (satu commit per proses, penguncian `FOR UPDATE`) dan diperiksa oleh blok pemeriksaan akhir file 08.

---

## Chapter 4 — Final ER Diagram and Mapping to Relational Schema

### 4.1 ER diagram

ERD final menggambarkan 12 relasi hasil Bab 3. ERD dibuat otomatis dari katalog PostgreSQL `sweetiis_dev` (hasil file 02 + 07), sehingga tidak ada entitas, atribut, atau relasi yang tidak ada di implementasi. Relasi database tidak diubah untuk keperluan gambar.

ERD disajikan dalam tiga gambar:
- **Gambar 1** adalah ERD lengkap dalam satu halaman, sebagai ikhtisar 12 tabel dan 16 relasi. Teks atributnya kecil bila dicetak, sehingga untuk membaca atribut gunakan Gambar 2 dan 3 atau berkas PNG resolusi penuh.
- **Gambar 2** memuat tabel katalog, stok, tarif, dan pengguna (kategori, produk, mutasi_stok, admin, customer, tarif_pengiriman).
- **Gambar 3** memuat tabel transaksi pesanan (pesanan, detail_pesanan, pengiriman, pembayaran, bukti_penerimaan, riwayat_status_pesanan).

Pada Gambar 2 dan 3, tabel dari bagian lain ditampilkan sebagai kotak putus-putus yang hanya berisi primary key. Relasi `customer`–`pesanan` tampil di kedua bagian, sehingga 16 relasi muncul 17 kali.

![ERD Sweetiis lengkap, notasi Crow's Foot (ikhtisar 12 tabel dan 16 relasi)](erd/sweetiis_erd_crowsfoot.png)

![ERD Sweetiis bagian A: katalog, stok, tarif, dan pengguna](erd/sweetiis_erd_bagian_a.png)

![ERD Sweetiis bagian B: transaksi pesanan](erd/sweetiis_erd_bagian_b.png)

Berkas pendukung:
- Notasi Crow's Foot: `erd/sweetiis_erd_crowsfoot.png`, `erd/sweetiis_erd_bagian_a.png`, `erd/sweetiis_erd_bagian_b.png`. Notasi Chen: `erd/sweetiis_erd_chen.png`.
- Sumber yang dapat diedit: `erd/sweetiis_erd.drawio` (draw.io) dan `erd/sweetiis_erd_crowsfoot.mmd` (Mermaid).
- Mapping lengkap per kolom: `erd/MAPPING_ERD_KE_RELASIONAL.md`.

### 4.2 Mapping ke relational schema

Aturan mapping yang dipakai:
- Setiap entitas menjadi satu tabel dengan primary key `BIGINT GENERATED ALWAYS AS IDENTITY`. Kunci alami (email, slug, nama wilayah, nama kategori) tetap dijaga `UNIQUE`.
- Relasi 1:N menjadi foreign key di sisi N. FK `NOT NULL` berarti partisipasi wajib; FK boleh NULL berarti opsional.
- Relasi 1:1 `pesanan`–`pengiriman` menjadi FK `pengiriman.pesanan_id` dengan `UNIQUE`.
- Relasi M:N `pesanan`–`produk` menjadi tabel asosiatif `detail_pesanan` dengan `UNIQUE(pesanan_id, produk_id)`.
- Kelompok berulang dari UNF (pembayaran, bukti penerimaan, riwayat, mutasi) menjadi tabel tersendiri yang merujuk induknya.
- Aturan "paling banyak satu yang aktif" menjadi partial unique index.

Skema relasional hasil mapping (96 kolom; **tebal** = primary key, *miring* = foreign key; dihasilkan dari katalog database):

- **admin** (**admin_id**, nama, email [UNIQUE], password_hash)
- **customer** (**customer_id**, nama, email [UNIQUE], password_hash, no_telepon, alamat, jenis_kelamin)
- **kategori** (**kategori_id**, nama_kategori [UNIQUE], deskripsi)
- **tarif_pengiriman** (**tarif_pengiriman_id**, nama_wilayah [UNIQUE], biaya_pengiriman, status_tarif, *dibuat_oleh_admin_id*, tanggal_dibuat, tanggal_diperbarui)
- **produk** (**produk_id**, *kategori_id*, nama_produk, deskripsi, harga, stok, status_produk, slug [UNIQUE], gambar_produk)
- **pesanan** (**pesanan_id**, *customer_id*, tanggal_pesanan, total_harga, status_pesanan)
- **detail_pesanan** (**detail_id**, *pesanan_id* [UNIQUE komposit], *produk_id* [UNIQUE komposit], jumlah, harga_satuan, subtotal, nama_produk)
- **pembayaran** (**pembayaran_id**, *pesanan_id* [UNIQUE parsial], *admin_id*, tanggal_pembayaran, metode_pembayaran, jumlah_bayar, bukti_pembayaran, status_pembayaran, alasan_penolakan, waktu_verifikasi, nama_file, mime_type, ukuran_file)
- **pengiriman** (**pengiriman_id**, *pesanan_id* [UNIQUE], alamat_pengiriman, tanggal_pengiriman, tanggal_diterima, status_pengiriman, nama_penerima, no_telepon_penerima, *tarif_pengiriman_id*, biaya_pengiriman, nomor_resi)
- **mutasi_stok** (**mutasi_id**, *produk_id*, *admin_id*, *pesanan_id*, jenis_mutasi, jumlah, tanggal_mutasi, keterangan, stok_sebelum, stok_sesudah)
- **riwayat_status_pesanan** (**riwayat_id**, *pesanan_id*, *admin_id*, status_sebelumnya, status_baru, waktu_perubahan, keterangan, jenis_aktivitas, pelaku)
- **bukti_penerimaan** (**bukti_penerimaan_id**, *pesanan_id* [UNIQUE parsial], *admin_id*, path_bukti, nama_file, mime_type, ukuran_file, status_bukti, tanggal_upload, waktu_verifikasi, alasan_penolakan)

### 4.3 Kardinalitas, optionality, dan constraint

**Ringkasan relasi (16 FK, semuanya `ON DELETE RESTRICT`):**

| Relasi | Kardinalitas | Optionality sisi anak | Aturan bisnis |
|---|---|---|---|
| kategori – produk | 1 : 0..N | wajib | Produk harus punya kategori; kategori boleh kosong (Paket Hampers) |
| customer – pesanan | 1 : 0..N | wajib | Pesanan selalu milik satu Customer |
| pesanan – detail_pesanan / produk – detail_pesanan | 1 : 0..N | wajib | M:N pesanan–produk dipecah oleh entitas asosiatif; minimal satu item dijamin backend |
| pesanan – pengiriman | 1 : 0..1 | wajib, `UNIQUE` | Dibuat bersama saat checkout |
| tarif_pengiriman – pengiriman | 0..1 : 0..N | opsional | FK boleh NULL; checkout baru selalu mengisinya |
| pesanan – pembayaran / pesanan – bukti_penerimaan | 1 : 0..N | wajib | Maksimal satu yang aktif (partial unique index) |
| pesanan – riwayat_status_pesanan | 1 : 0..N | wajib | Setiap perubahan status dicatat |
| produk – mutasi_stok | 1 : 0..N | wajib | |
| pesanan – mutasi_stok | 0..1 : 0..N | opsional | Hanya mutasi penjualan yang terkait pesanan |
| admin – (pembayaran, bukti, riwayat, mutasi) | 0..1 : 0..N | opsional | Terisi bila pelakunya Admin; dijaga CHECK verifikasi/pelaku |
| admin – tarif_pengiriman | 1 : 0..N | wajib | Tarif selalu dicatat atas nama Admin |

**Verifikasi constraint** (katalog `sweetiis_uji_demo`, identik dengan `sweetiis_dev`):

| Constraint | Jumlah |
|---|---|
| PRIMARY KEY | 12 |
| FOREIGN KEY | 16 |
| Kolom NOT NULL | 71 dari 96 |
| UNIQUE | 7, ditambah 2 partial unique index |
| CHECK | 48 |
| DEFAULT | 16 |

Kecocokan dengan model aplikasi diperiksa dengan `flask check-schema` pada `sweetiis_dev`: "OK: 12 model sesuai dengan struktur database aktual". Perintah ini tidak dijalankan langsung pada `sweetiis_uji_demo`, karena pengaman konfigurasi backend hanya mengizinkan `sweetiis_dev`/`sweetiis_test`. Buktinya transitif: katalog kolom, constraint, dan indeks kedua database identik baris per baris.

---

## Chapter 5 — SQL Implementation: DDL, DML, and Complex Query Demonstration

### 5.1 Urutan eksekusi dan hasil uji

Database uji `sweetiis_uji_demo` dibuat kosong di server lokal (port 5432, user `postgres`), lalu setiap file dijalankan dengan `psql -v ON_ERROR_STOP=1`:

| Urutan | File | Fungsi | Hasil |
|---|---|---|---|
| 1 | `02_create_tables.sql` | DDL 12 tabel, constraint, indeks | sukses |
| 2 | `07_tambah_nomor_resi.sql` | Migrasi kolom `nomor_resi` | sukses |
| 3 | `03_insert_data.sql` | DML kategori, 15 produk, stok awal | sukses |
| 4 | `04_insert_sample_data.sql` | DML admin dan customer contoh | sukses |
| 5 | `08_insert_sample_transaksi.sql` | DML transaksi demo + pemeriksaan konsistensi | sukses (`DO` lalu `COMMIT`) |
| 6 | `10_lengkapi_katalog_produk.sql` | Deskripsi, gambar, slug katalog | sukses |
| 7 | `09_complex_query.sql` | Complex query (hanya SELECT) | sukses |

File 08 wajib dijalankan sebelum 10, karena 08 mencari produk berdasarkan slug buatan 03, yang kemudian diubah oleh 10.

### 5.2 Sample data (INSERT) dan konsistensi

| Tabel | Baris | Tabel | Baris |
|---|---|---|---|
| admin | 3 | pesanan | 8 |
| customer | 5 | detail_pesanan | 12 |
| kategori | 3 | pembayaran | 9 |
| tarif_pengiriman | 4 | pengiriman | 8 |
| produk | 15 | mutasi_stok | 27 |
| riwayat_status_pesanan | 59 | bukti_penerimaan | 5 |

Konsistensi dengan FK terjamin karena seluruh INSERT berhasil di bawah 16 FK dan 48 CHECK. Konsistensi aturan bisnis diperiksa blok `DO` di akhir file 08 (lolos):
- total pesanan = Σ subtotal + ongkir;
- jumlah bayar = total;
- rantai stok tidak terputus (`LAG() OVER`);
- stok produk = mutasi terakhir;
- setiap tabel minimal 3 baris.

### 5.3 Complex query Q1 — produk terlaris per kategori

Q1 menggabungkan **JOIN** (4 tabel), **CTE** (`penjualan`), **subquery** berkorelasi (`EXISTS` pembayaran Verified), **aggregate** (`SUM`, `COUNT DISTINCT`), dan **window function** (`RANK`, `SUM OVER`). Teks lengkap dan penjelasan per baris ada di `09_complex_query.sql` dan `SAMPLE_DATA_DAN_COMPLEX_QUERY.md`.

Hasil eksekusi pada `sweetiis_uji_demo`:

| Kategori | Produk | Terjual | Pesanan | Pendapatan | Peringkat | % kategori | % total |
|---|---|---|---|---|---|---|---|
| Makanan | Mochi Mix Isi 16 | 1 | 1 | 210.000 | 1 | 40,4 | 30,7 |
| Makanan | Beef Mentai Rice | 3 | 1 | 135.000 | 2 | 26,0 | 19,7 |
| Makanan | Klapetart Large | 1 | 1 | 115.000 | 3 | 22,1 | 16,8 |
| Makanan | Brownie Box | 2 | 1 | 60.000 | 4 | 11,5 | 8,8 |
| Minuman | Sweet Choco | 3 | 1 | 75.000 | 1 | 45,5 | 10,9 |
| Minuman | Mango Smoothies | 2 | 1 | 60.000 | 2 | 36,4 | 8,8 |
| Minuman | Cappucino Cincau | 2 | 1 | 30.000 | 3 | 18,2 | 4,4 |

Cara membaca hasilnya:
- Hanya 4 pesanan `Completed` dengan pembayaran `Verified` yang dihitung. Pesanan Shipped, Processing, Waiting Payment, dan Cancelled tersaring oleh `WHERE` dan `EXISTS`.
- Peringkat diulang dari 1 di setiap kategori (`PARTITION BY`).
- Persentase per kategori berjumlah 100% di masing-masing kategori.

### 5.4 Complex query Q2 — peringkat belanja Customer

| Customer | Pesanan | Total belanja | Ongkir | Pesanan terakhir (WIT) | Peringkat | Di atas rata-rata |
|---|---|---|---|---|---|---|
| Customer Pertama | 2 | 295.000 | 30.000 | 2026-12-12 15:00 | 1 | ya |
| Customer Kedua | 1 | 225.000 | 15.000 | 2026-12-07 09:30 | 2 | tidak |
| Demo Customer Tiga | 1 | 220.000 | 10.000 | 2026-12-09 11:00 | 3 | tidak |

---

## Chapter 6 — Database Type Justification

Bab ini merangkum pembahasan lengkap di `JUSTIFIKASI_DATABASE.md`.

### 6.1 Kebutuhan sistem dan arsitektur yang digunakan

**Kebutuhan sistem:** data terstruktur dengan 16 relasi, nilai uang, aturan bisnis ketat (48 CHECK), perubahan banyak tabel dalam satu aksi, akses bersamaan, serta laporan JOIN dan agregasi.

**Arsitektur yang benar-benar digunakan** (diperiksa read-only pada 2026-12-22):
- satu instance PostgreSQL 18.6 di server lokal (port 5432), berisi database `sweetiis_db`, `sweetiis_dev`, dan `sweetiis_test`;
- satu backend Flask yang terhubung lewat SQLAlchemy (`pool_pre_ping` aktif, `backend/config.py`);
- **tanpa replikasi**: `pg_stat_replication` berisi 0 baris, `pg_is_in_recovery()` bernilai `false`, dan `synchronous_standby_names` kosong;
- isolasi transaksi default `read committed`, `synchronous_commit = on`, dan backup memakai `pg_dump` (`BACKUP_RESTORE.md`).

Keterbatasan: arsitektur server produksi di luar komputer pengembangan **belum dapat diverifikasi** dari repositori. Bila produksi kelak memakai replika, analisis 6.3 perlu ditinjau ulang.

### 6.2 Perbandingan jenis database

- *Document store* lemah untuk relasi many-to-many dan join (Kleppmann, 2017, bab 2).
- *Key-value* dan *wide-column* tidak mendukung query relasional.
- *Vector database* ditujukan untuk pencarian kemiripan embedding, yang tidak ada di Sweetiis.
- *Polyglot persistence* menambah beban operasional (Sadalage & Fowler, 2012, bab 13).

**Framework pemilihan:** kriteria dari Sadalage & Fowler (2012, bab 15), yaitu *programmer productivity* dan *data-access performance*, dilengkapi kecocokan model data dan jaminan transaksi (Kleppmann, 2017) serta trade-off sistem terdistribusi (Brewer, 2012; Abadi, 2012). Penerapan dan penilaian per kriteria ada di `JUSTIFIKASI_DATABASE.md` bagian 8.

### 6.3 CAP theorem

**Makna istilah** (definisi formal Gilbert & Lynch, 2002):
- **Consistency**: setiap pembacaan melihat hasil penulisan terbaru yang sudah selesai, seolah-olah data hanya punya satu salinan (*linearizability*). Ini berbeda dari "C" pada ACID, yang berarti constraint tetap terpenuhi.
- **Availability**: setiap permintaan yang diterima node yang tidak gagal tetap mendapat respons.
- **Partition tolerance**: sistem tetap berjalan walaupun pesan antar-node hilang atau tertunda.

**Isi CAP.** Pada sistem terdistribusi yang menyimpan salinan data di beberapa node, ketika terjadi *network partition* sistem tidak dapat menjamin consistency dan availability sekaligus. Sistem harus memilih: menolak sebagian permintaan agar data tetap konsisten, atau tetap melayani dengan risiko data berbeda antar-node (Brewer, 2012).

**Posisi Sweetiis.** Sweetiis memakai **satu node** database tanpa replika. Karena hanya ada satu salinan data, tidak ada partisi antar-replika, sehingga pilihan C atau A pada CAP **tidak muncul** di lapisan database. Karena itu laporan ini **tidak** menggolongkan Sweetiis sebagai sistem CP maupun AP. Label CP/AP juga sering menyesatkan karena tidak menjelaskan perilaku sistem secara lengkap (Kleppmann, 2015).

Bila server database mati, atau backend tidak dapat menjangkaunya, permintaan yang membutuhkan database gagal. Ini adalah **titik kegagalan tunggal** (*single point of failure*) dari arsitektur satu node, bukan hasil memilih consistency pada CAP.

**Bila replikasi ditambahkan** (belum diterapkan di Sweetiis):

| Konfigurasi PostgreSQL | Perilaku saat replika terputus | Dampak bagi Sweetiis |
|---|---|---|
| Replika streaming **asinkron** untuk baca | Primary tetap menerima tulis; pembacaan di replika bisa tertinggal (tidak linearizable) | Dapat diterima untuk katalog dan laporan; tidak untuk cek stok saat checkout |
| Replika **sinkron** (`synchronous_standby_names` diisi) | Commit menunggu konfirmasi replika; bila replika tidak terjangkau, commit tertahan | Ketersediaan tulis dikorbankan demi data tidak hilang saat failover |
| Pembacaan dari replika sinkron dengan `synchronous_commit = remote_apply` | Commit baru selesai setelah replika menerapkannya, sehingga baca di replika melihat data terbaru | Latensi tulis bertambah |

Prinsip yang dianjurkan bila kelak memakai replika: checkout, verifikasi pembayaran, dan mutasi stok tetap ke primary. Replika hanya melayani pembacaan yang boleh tertinggal sesaat.

**PACELC.** Abadi (2012) menambahkan bahwa tanpa partisi pun sistem yang mereplikasi data memilih antara latensi dan konsistensi. Pada satu node, semua baca dan tulis menuju satu tempat, sehingga pembacaan konsisten tanpa biaya koordinasi antar-replika.

### 6.4 ACID vs BASE

| Sifat ACID | Penerapan di Sweetiis |
|---|---|
| Atomicity | Verifikasi pembayaran mengubah pembayaran, stok produk, mutasi stok, status pesanan, dan riwayat dalam satu commit (`backend/routes/admin_pembayaran.py:164`) |
| Consistency | 16 FK, 48 CHECK, 7 UNIQUE, dan 2 partial unique index menolak data yang melanggar aturan |
| Isolation | `read committed` ditambah penguncian baris `FOR UPDATE` pada checkout, mutasi stok, dan verifikasi |
| Durability | `synchronous_commit = on`: commit selesai setelah WAL tersimpan di disk server |

**BASE** (*basically available, soft state, eventually consistent*) menerima data yang sementara tidak konsisten demi ketersediaan dan skala (Pritchett, 2008). Untuk Sweetiis, risiko utamanya adalah dua checkout yang sama-sama melihat stok tersedia sehingga terjadi penjualan melebihi stok, serta pembayaran yang tercatat ganda.

**Trade-off yang diterima:** ACID pada satu node membatasi skala tulis horizontal, karena semua tulis menuju satu server. Kebutuhan skala Sweetiis (satu toko di satu kota) diperkirakan masih dapat dilayani satu server. Namun **belum ada uji beban**, sehingga perkiraan ini belum diukur.

### 6.5 Keputusan

PostgreSQL dipilih karena:
- model relasionalnya cocok dengan 12 tabel dan 16 relasi Sweetiis;
- integritas ditegakkan di level DBMS (FK, CHECK, UNIQUE, partial unique index);
- transaksi ACID dengan MVCC dan row lock;
- SQL lengkap untuk query aplikasi dan laporan (JOIN, CTE, window function);
- `NUMERIC` untuk uang dan `TIMESTAMPTZ` untuk waktu;
- open source, dengan backup `pg_dump`.

Hasil penilaian per kriteria: PostgreSQL sesuai pada semua kriteria yang relevan untuk Sweetiis (`JUSTIFIKASI_DATABASE.md` bagian 8.3).

---

## Chapter 7 — Conclusions

1. Kasus Sweetiis (pemesanan UMKM dengan pembayaran manual, ongkir per wilayah Timika, dan stok yang dipotong saat verifikasi) direpresentasikan dalam **12 tabel** yang dapat ditelusuri dari dataset UNF melalui 1NF, 2NF, dan 3NF.
2. Rancangan logis hasil normalisasi (tanpa atribut turunan) memenuhi **3NF dan BCNF**. Pada implementasi, 8 tabel memenuhi BCNF; `pembayaran` dan `bukti_penerimaan` hanya memenuhi bila asumsi A4 (satu path berkas = satu baris) berlaku, padahal asumsi itu tidak dijamin database; sedangkan `detail_pesanan` dan `mutasi_stok` **secara formal tidak memenuhi 3NF maupun BCNF**. Penyebabnya adalah atribut turunan yang disimpan, yaitu `subtotal` (`{harga_satuan, jumlah} → subtotal`) dan `jumlah` (`{stok_sebelum, stok_sesudah} → jumlah`). Keduanya dipertahankan sebagai redundansi terkendali dengan alasan teknis di 3.4.6; CHECK hanya mengendalikan risiko anomali dan tidak mengubah status formal tersebut.
3. Implementasi memakai 12 PK, 16 FK, 48 CHECK, 7 UNIQUE + 2 partial unique, dan 16 DEFAULT. Strukturnya cocok dengan model aplikasi.
4. Seluruh script berjalan dari database kosong tanpa galat. Dataset demo mengisi setiap tabel dengan minimal 3 baris, dan complex query menghasilkan peringkat yang bermakna.
5. PostgreSQL adalah pilihan tepat karena Sweetiis membutuhkan transaksi ACID, constraint di level database, dan query relasional, lebih daripada skala horizontal. Dengan satu node tanpa replika, trade-off CAP tidak muncul di lapisan database. Risiko yang perlu diperhatikan adalah titik kegagalan tunggal.

**Keterbatasan dan saran:**
- dua kolom FK belum terindeks penuh (`detail_pesanan.produk_id`, `pembayaran.pesanan_id`);
- `pengiriman.tarif_pengiriman_id` masih boleh NULL;
- untuk BCNF penuh, `detail_pesanan.subtotal` dan `mutasi_stok.jumlah` dapat dihapus dan dihitung lewat view (perlu migrasi serta penyesuaian backend, file 08, dan file 09). *Generated column* hanya mencegah salah isi, tidak menghilangkan pelanggaran formal;
- keunikan path berkas (asumsi A4) dapat ditegaskan dengan `UNIQUE` pada `pembayaran.bukti_pembayaran` dan `bukti_penerimaan.path_bukti`;
- kolom `status_tarif` sudah tidak dipakai UI;
- arsitektur server produksi dan kapasitas beban belum diverifikasi (tidak ada uji beban).

---

## Referensi

- Abadi, D. J. (2012). Consistency Tradeoffs in Modern Distributed Database System Design. *Computer*, 45(2), 37–42.
- Brewer, E. (2012). CAP Twelve Years Later: How the "Rules" Have Changed. *Computer*, 45(2), 23–29. https://doi.org/10.1109/MC.2012.37
- Elmasri, R., & Navathe, S. B. (2016). *Fundamentals of Database Systems* (7th ed.). Pearson. Bab 14: Basics of Functional Dependencies and Normalization for Relational Databases.
- Gilbert, S., & Lynch, N. (2002). Brewer's Conjecture and the Feasibility of Consistent, Available, Partition-Tolerant Web Services. *ACM SIGACT News*, 33(2), 51–59.
- Kleppmann, M. (2015). *A Critique of the CAP Theorem*. arXiv:1509.05393.
- Kleppmann, M. (2017). *Designing Data-Intensive Applications*. O'Reilly Media. Bab 2: Data Models and Query Languages; Bab 7: Transactions.
- PostgreSQL Global Development Group. *PostgreSQL 18 Documentation*: Concurrency Control; High Availability, Load Balancing, and Replication; Server Configuration — Replication.
- Pritchett, D. (2008). BASE: An ACID Alternative. *ACM Queue*, 6(3).
- Sadalage, P. J., & Fowler, M. (2012). *NoSQL Distilled: A Brief Guide to the Emerging World of Polyglot Persistence*. Addison-Wesley. Bab 13: Polyglot Persistence; Bab 15: Choosing Your Database.
