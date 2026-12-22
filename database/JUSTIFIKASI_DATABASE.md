# Justifikasi Pemilihan Database — Sweetiis

Dokumen ini menjawab ketentuan 13 (lampiran Chapter 6 laporan): *justifikasi pemilihan jenis database dengan pembahasan consistency, scalability, CAP theorem, ACID vs. BASE, dan database-selection framework*.

> **Catatan framework:** dosen tidak menetapkan framework tertentu, dan materi kuliah yang tersedia tidak memuatnya (bagian 9). Karena itu bagian 8 memakai kriteria dari literatur yang dapat diverifikasi (Sadalage & Fowler, 2012; Kleppmann, 2017; Brewer, 2012; Abadi, 2012). Bila dosen kemudian menetapkan framework lain, bukti di bagian 1–7 dapat dipetakan ulang ke framework itu.

## 1. Konteks dan kebutuhan data Sweetiis

Sweetiis adalah website UMKM makanan dan minuman di Timika. Proses bisnis yang tercatat di database:

1. **Katalog**: Admin mengelola kategori dan produk (harga, stok, status `Active`/`Draft`).
2. **Checkout**: Customer memesan beberapa produk dan memilih wilayah pengiriman. Satu pesanan menghasilkan baris `pesanan`, beberapa `detail_pesanan`, satu `pengiriman`, dan `riwayat_status_pesanan`.
3. **Pembayaran**: Customer mengunggah bukti QRIS/transfer. Admin memverifikasi atau menolak. Saat diverifikasi, stok dikurangi dan dicatat di `mutasi_stok`.
4. **Pengiriman**: Admin mengirim barang (nomor resi), lalu Customer mengunggah bukti penerimaan yang ditinjau Admin.
5. **Inventori dan laporan**: Mutasi stok (`Masuk`/`Keluar`/`Penyesuaian`) serta laporan penjualan.

Karakteristik data yang menentukan pilihan database:

| Karakteristik | Bukti di proyek |
|---|---|
| Sangat terstruktur dan saling berelasi | 12 tabel, 16 foreign key (lihat `erd/MAPPING_ERD_KE_RELASIONAL.md`) |
| Bernilai uang | `total_harga`, `jumlah_bayar`, `biaya_pengiriman` bertipe `NUMERIC(12,2)` |
| Aturan bisnis ketat | 48 CHECK, misalnya `subtotal = harga_satuan * jumlah`, serta konsistensi stok sebelum/sesudah |
| Perubahan banyak tabel dalam satu aksi | Satu verifikasi pembayaran mengubah 5 tabel sekaligus (bagian 5) |
| Akses bersamaan | Beberapa Customer dapat checkout produk yang sama; Admin dapat memverifikasi bersamaan |
| Kebutuhan laporan | Query JOIN + agregasi + window function (`09_complex_query.sql`) |
| Volume kecil–menengah | 15 produk, satu toko, satu wilayah layanan (11 wilayah tarif di Timika) |

**Asumsi** (tidak ada data volume resmi): jumlah transaksi per hari diperkirakan puluhan sampai ratusan, bukan jutaan. Asumsi ini memengaruhi bagian 3 dan bagian 6.

## 2. Mengapa RDBMS PostgreSQL

1. **Model data cocok dengan model relasional.** Data Sweetiis berupa entitas dengan relasi 1:N, 1:1, dan M:N (yang dipecah oleh `detail_pesanan`). Model relasional menyimpan data sekali dan menghubungkannya lewat FK. Dengan begitu tidak ada redundansi dan inkonsistensi seperti pada sistem berbasis file (materi Sesi 01, slide 9 dan 12).
2. **Integritas ditegakkan oleh DBMS, bukan hanya aplikasi.** PK, FK, NOT NULL, UNIQUE, CHECK, DEFAULT, dan partial unique index menolak data yang salah, walaupun ada bug di backend atau data dimasukkan lewat `psql`.
3. **Transaksi ACID** (materi Sesi 01, slide 13: *Transaction Manager — ensures ACID properties*). Dibahas di bagian 5.
4. **Concurrency control dengan MVCC dan row-level lock** (slide 13: *Concurrency Control — locks, MVCC*). Backend memakai `SELECT … FOR UPDATE` pada baris produk saat checkout dan saat mutasi stok.
5. **SQL yang kaya untuk laporan**: CTE, window function, dan `FILTER` tersedia tanpa perlu sistem analitik terpisah.
6. **Tipe data yang tepat**: `NUMERIC` untuk uang (tanpa galat pembulatan floating point) dan `TIMESTAMPTZ` untuk waktu berzona (WIB/WIT).
7. **Praktis untuk UMKM**: open source tanpa biaya lisensi, berjalan di Windows, punya `pg_dump`/`pg_restore` untuk backup (lihat `BACKUP_RESTORE.md`), dan didukung SQLAlchemy/psycopg yang dipakai backend.

## 3. Perbandingan dengan alternatif

| Kriteria | RDBMS (PostgreSQL) | Document (mis. MongoDB) | Key-value (mis. Redis) | Wide-column (mis. Cassandra) | Graph (mis. Neo4j) | Vector database | Polyglot (beberapa DB) |
|---|---|---|---|---|---|---|---|
| Kecocokan dengan data Sweetiis (relasional, terstruktur) | Sangat cocok | Bisa, tetapi relasi harus di-embed atau di-reference manual | Rendah: tanpa query relasi | Rendah: model dirancang per pola query | Relasi kuat, tetapi kebutuhannya bukan penelusuran graf | Tidak relevan: tidak ada data embedding | Bergantung komponen |
| Integritas referensial (FK) | Ya, bawaan | Tidak ada FK bawaan | Tidak | Tidak | Sebagian (relasi antar-node) | Tidak | Terpecah antar sistem |
| Transaksi multi-tabel ACID | Ya | Ada (multi-document transaction), bukan pola utama | Terbatas | Terbatas (lightweight transaction per partisi) | Ya (Neo4j) | Umumnya tidak menjadi fokus | Sulit lintas sistem |
| Laporan JOIN + agregasi | SQL lengkap | Aggregation pipeline | Tidak | Terbatas | Cypher, bukan untuk laporan tabular | Tidak | Perlu integrasi |
| Skala horizontal bawaan | Terbatas (replika baca; sharding lewat ekstensi) | Ya (sharding) | Ya | Sangat baik | Terbatas | Ya | Ya |
| Beban operasional untuk UMKM | Rendah: satu server | Sedang | Rendah | Tinggi: cluster | Sedang | Sedang | Tinggi: banyak sistem |

Kesimpulan perbandingan:
- **NoSQL** unggul pada skema yang berubah-ubah dan skala horizontal sangat besar. Keduanya bukan kebutuhan Sweetiis. Memakai NoSQL berarti memindahkan integritas (FK, CHECK, transaksi) ke kode aplikasi, padahal data Sweetiis menyangkut uang dan stok.
- **Vector database** dipakai untuk pencarian kemiripan (embedding, misalnya rekomendasi atau pencarian semantik). Sweetiis tidak menyimpan embedding dan tidak punya fitur semacam itu. Bila kelak dibutuhkan, ekstensi `pgvector` di PostgreSQL bisa menjadi langkah awal tanpa database baru.
- **Polyglot persistence** (misalnya PostgreSQL + Redis cache + search engine) baru sepadan bila ada kebutuhan yang tidak bisa dipenuhi satu DBMS. Untuk skala Sweetiis saat ini, polyglot menambah titik kegagalan, beban sinkronisasi, dan biaya operasional tanpa manfaat yang jelas.

## 4. Consistency dan scalability

### Consistency

Ada dua makna "konsistensi" yang perlu dibedakan:

1. **Konsistensi dalam ACID**: setiap transaksi memindahkan database dari satu keadaan valid ke keadaan valid lain sesuai constraint. Di Sweetiis ini dijaga oleh 48 CHECK, 16 FK, UNIQUE, dan partial unique index. Contohnya:
   - `ck_mutasi_stok_perhitungan` menjamin `stok_sesudah = stok_sebelum - jumlah` untuk mutasi `Keluar`, dan stok tidak boleh minus;
   - `uq_pembayaran_aktif_per_pesanan` menjamin satu pesanan tidak punya dua pembayaran aktif.
2. **Konsistensi dalam CAP** (linearizability): semua klien membaca nilai terbaru yang sama. Karena Sweetiis memakai **satu node** PostgreSQL, semua pembacaan dan penulisan terjadi di satu tempat, sehingga tidak ada replika yang tertinggal.

Isolasi yang dipakai adalah default PostgreSQL, **Read Committed**, ditambah penguncian baris eksplisit (`FOR UPDATE`) pada proses yang rawan *race condition*:
- checkout mengunci baris produk menurut urutan `produk_id` untuk menghindari deadlock (`backend/services/pesanan.py`);
- mutasi stok mengunci produk sebelum membaca stok (`backend/services/stok.py`);
- verifikasi pembayaran, pengiriman, dan bukti penerimaan mengunci baris yang diproses.

### Scalability

| Aspek | Kondisi Sweetiis | Pilihan bila beban naik |
|---|---|---|
| Skala vertikal | Satu server sudah cukup untuk volume UMKM (asumsi bagian 1) | Tambah CPU/RAM/SSD |
| Beban baca (katalog, laporan) | 14 dari 16 kolom FK terindeks penuh (`idx_*`, UNIQUE, atau indeks komposit). `detail_pesanan.produk_id` belum terindeks; `pembayaran.pesanan_id` hanya tercakup partial index status aktif. | Tambah dua indeks tersebut; read replica (streaming replication); cache halaman katalog |
| Koneksi | SQLAlchemy connection pool dengan `pool_pre_ping` | Pooler eksternal (mis. PgBouncer) |
| Data historis membesar | `riwayat_status_pesanan` dan `mutasi_stok` paling cepat tumbuh | Partisi tabel berdasarkan waktu |
| Skala tulis sangat besar | Tidak dibutuhkan | Sharding (mis. ekstensi Citus) atau evaluasi ulang ke NoSQL |

Skala horizontal penulisan memang kelemahan RDBMS satu node. Namun kelemahan ini tidak relevan pada volume Sweetiis. Mengorbankan integritas transaksi demi skala yang belum dibutuhkan adalah pertukaran yang buruk.

## 5. ACID vs. BASE dengan contoh Sweetiis

| Sifat | ACID (dipakai Sweetiis) | BASE |
|---|---|---|
| Prinsip | Atomicity, Consistency, Isolation, Durability | **B**asically **A**vailable, **S**oft state, **E**ventual consistency |
| Prioritas | Kebenaran data setiap saat | Ketersediaan dan skala; data boleh sementara berbeda antar-node |
| Cocok untuk | Uang, stok, pesanan | Feed sosial, counter "like", log analitik, cache |

### Contoh 1 — Checkout

`backend/routes/pesanan.py` baris 85: `db.session.commit()  # pesanan + detail + pengiriman + riwayat sekaligus`.

- **Atomicity**: baris `pesanan`, semua `detail_pesanan`, `pengiriman`, dan `riwayat_status_pesanan` tersimpan bersama atau tidak sama sekali. Tidak mungkin ada pesanan tanpa alamat kirim.
- **Isolation**: baris produk dikunci `FOR UPDATE`. Dua Customer yang membeli sisa stok terakhir tidak bisa sama-sama lolos validasi stok.
- **Consistency**: `ck_detail_pesanan_subtotal` dan `pesanan_total_harga_check` menolak angka yang tidak konsisten.

Seandainya memakai pendekatan BASE, dua checkout bisa sama-sama melihat stok tersedia di replika berbeda. Penjualan berlebih (*overselling*) baru ketahuan setelah data menyatu.

### Contoh 2 — Verifikasi pembayaran

`backend/routes/admin_pembayaran.py` baris 164: `db.session.commit()  # pembayaran + stok + mutasi + status pesanan + riwayat sekaligus`.

Dalam satu transaksi:
- `pembayaran` menjadi `Verified`;
- `produk.stok` dikurangi;
- `mutasi_stok` `Keluar` dicatat per item;
- `pesanan` menjadi `Processing`;
- `riwayat_status_pesanan` mencatat perubahannya.

Jika stok ternyata tidak cukup, seluruh transaksi dibatalkan. Tidak ada keadaan "sudah Verified tetapi stok belum terpotong". **Durability**: setelah commit, data tersimpan di WAL PostgreSQL dan tetap ada walaupun server mati sesaat kemudian.

### Contoh 3 — Mutasi stok oleh Admin

`backend/routes/admin_stok.py` baris 98: `db.session.commit()  # stok produk + mutasi tersimpan bersama`.

Baris produk dikunci dulu, lalu stok sebelum/sesudah dihitung dan divalidasi oleh `ck_mutasi_stok_perhitungan`. Dengan cara ini rantai mutasi selalu dapat direkonsiliasi dengan `produk.stok`. File `08_insert_sample_transaksi.sql` memeriksa rantai tersebut dengan `LAG() OVER`.

### Di mana BASE masih masuk akal

Bagian yang tidak menyangkut uang atau stok boleh *eventually consistent* bila kelak dibutuhkan, misalnya cache tampilan katalog atau statistik kunjungan. Bagian itu dapat ditambahkan di samping PostgreSQL tanpa mengubah inti transaksi.

## 6. CAP theorem dalam arsitektur Sweetiis

CAP theorem (Brewer, 2000; dibuktikan Gilbert & Lynch, 2002) menyatakan bahwa ketika terjadi **network partition** pada sistem terdistribusi yang menyimpan salinan data di beberapa node, sistem harus memilih antara **Consistency** dan **Availability**.

Definisi formal (Gilbert & Lynch, 2002):
- **Consistency**: setiap pembacaan melihat hasil penulisan terbaru yang sudah selesai, seolah-olah data hanya punya satu salinan (*linearizability*);
- **Availability**: setiap permintaan yang diterima node yang tidak gagal tetap mendapat respons;
- **Partition tolerance**: sistem tetap berjalan walaupun pesan antar-node hilang atau tertunda.

Label CP/AP sering menyesatkan karena tidak menjelaskan perilaku sistem secara lengkap (Kleppmann, 2015). Karena itu tabel di bawah menjelaskan perilaku, bukan sekadar label.

| Arsitektur | Posisi CAP |
|---|---|
| **Sweetiis saat ini**: satu instance PostgreSQL 18.6, satu backend Flask, backup `pg_dump`, tanpa replika (diperiksa read-only 2026-12-22: `pg_stat_replication` 0 baris, `pg_is_in_recovery()` = false, `synchronous_standby_names` kosong) | Hanya ada satu salinan data, sehingga tidak ada partisi antar-replika dan pilihan C atau A pada CAP **tidak muncul** di lapisan database. Sweetiis **tidak** digolongkan CP maupun AP. Jika server database tidak terjangkau, backend gagal (health check gagal). Itu titik kegagalan tunggal arsitektur satu node, bukan hasil memilih consistency. Arsitektur server produksi belum dapat diverifikasi dari repositori. |
| Jika ditambah replika **sinkron** (`synchronous_standby_names` diisi) | Commit menunggu konfirmasi replika. Bila replika tidak terjangkau, commit tertahan: ketersediaan tulis dikorbankan demi data tidak hilang. Pembacaan di replika baru dijamin terbaru bila `synchronous_commit = remote_apply`. |
| Jika ditambah replika **asinkron** untuk baca | Pembacaan di replika bisa tertinggal sesaat (eventual). Ini dapat diterima untuk katalog, **tidak** untuk stok saat checkout. Checkout dan verifikasi tetap harus ke node utama. |
| Alternatif NoSQL AP (mis. Cassandra, DynamoDB mode eventual) | Tetap tersedia saat partisi, tetapi dua node bisa menerima pesanan atas stok yang sama. Tidak sesuai untuk Sweetiis. |

PACELC (Abadi, 2012) menambahkan bahwa tanpa partisi pun sistem memilih antara latensi dan konsistensi. Sweetiis memilih konsistensi: semua baca/tulis stok dan pembayaran ke satu node utama, dengan row lock.

Kesimpulannya, bila Sweetiis kelak memakai replika, **konsistensi stok dan pembayaran lebih penting daripada ketersediaan saat gangguan**. Lebih baik checkout gagal sementara dan Customer mencoba lagi, daripada stok minus atau pembayaran tercatat ganda.

## 7. Kesimpulan dan kondisi yang dapat mengubahnya

Kriteria yang dipakai:
1. kecocokan model data;
2. integritas dan transaksi untuk uang dan stok;
3. kebutuhan laporan;
4. skala yang realistis;
5. beban operasional untuk UMKM.

Dengan kriteria ini, **PostgreSQL (RDBMS) adalah pilihan yang tepat** untuk Sweetiis.

Kondisi yang secara wajar dapat mengubah kesimpulan:
- Volume transaksi tumbuh jauh melampaui kapasitas satu server dan harus tersebar di banyak wilayah. Pertimbangkan sharding atau database terdistribusi (NewSQL), dengan konsistensi tetap dijaga.
- Muncul fitur rekomendasi atau pencarian semantik. Pertimbangkan `pgvector`, atau vector database terpisah (polyglot).
- Katalog berubah menjadi produk dengan atribut sangat beragam per kategori. Pertimbangkan kolom `JSONB` di PostgreSQL sebelum berpindah ke document database.

## 8. Evaluasi dengan database-selection framework

### 8.1 Framework yang dipakai dan sumbernya

Tidak ada framework yang ditetapkan dosen. Karena itu evaluasi memakai kriteria dari sumber yang dapat diperiksa:

| Kode | Kriteria | Sumber | Pertanyaan yang diuji pada Sweetiis |
|---|---|---|---|
| K1 | *Programmer productivity*: kecocokan model data dengan aplikasi | Sadalage & Fowler (2012), bab 15 *Choosing Your Database*, subbab 15.1 | Apakah bentuk data aplikasi cocok dengan model database, sehingga kode lebih sederhana? |
| K2 | *Data-access performance* untuk pola akses aplikasi | Sadalage & Fowler (2012), subbab 15.2 | Apakah pola baca/tulis Sweetiis dilayani efisien? |
| K3 | Dukungan relasi many-to-one/many-to-many dan join | Kleppmann (2017), bab 2 *Data Models and Query Languages* | Seberapa banyak relasi antar-entitas yang harus di-join? |
| K4 | Jaminan transaksi | Kleppmann (2017), bab 7 *Transactions* | Apakah ada operasi multi-tabel yang harus atomik dan terisolasi? |
| K5 | Trade-off sistem terdistribusi: konsistensi vs ketersediaan saat partisi (CAP), dan konsistensi vs latensi tanpa partisi (PACELC) | Brewer (2012); Abadi (2012) | Apakah Sweetiis membutuhkan distribusi multi-node, dan pilihan mana yang dapat diterima bisnis? |
| K6 | Biaya operasional penggunaan banyak database | Sadalage & Fowler (2012), bab 13 *Polyglot Persistence* | Apakah kebutuhan Sweetiis membenarkan lebih dari satu jenis database? |

**Cara penerapan:**
1. Setiap kriteria dijawab dengan bukti dari proyek, bukan opini.
2. Setiap alternatif dinilai **Sesuai / Sebagian / Tidak sesuai** per kriteria.
3. Keputusan diambil dari kriteria yang berdampak langsung pada integritas uang dan stok (K3, K4, K5), lalu dicek dengan kriteria lainnya.

Penilaian kualitatif dipakai, bukan bobot angka, karena sumber di atas tidak menetapkan bobot. Bobot angka yang dibuat-buat justru tidak dapat dipertanggungjawabkan.

### 8.2 Bukti kebutuhan Sweetiis per kriteria

| Kriteria | Bukti dari implementasi |
|---|---|
| K1 | Data berbentuk entitas yang saling merujuk (12 tabel, 16 FK). Backend memakai SQLAlchemy ORM dengan model per tabel (`backend/models/`). |
| K2 | Pola akses: baca katalog, tulis pesanan kecil-kecil, dan laporan agregat per produk/kategori (`09_complex_query.sql`). Volume UMKM (bagian 1). |
| K3 | Relasi many-to-many pesanan–produk (`detail_pesanan`). Customer, produk, tarif, dan Admin dirujuk dari banyak tabel transaksi. Q1 menggabungkan 4 tabel. |
| K4 | Checkout menulis 4 tabel; verifikasi pembayaran menulis 5 tabel dalam satu commit (bagian 5); `FOR UPDATE` dipakai untuk mencegah penjualan melebihi stok. |
| K5 | Satu toko di satu kota, tidak membutuhkan multi-region. Bisnis lebih memilih checkout gagal sementara daripada stok minus (bagian 6). |
| K6 | Tidak ada kebutuhan pencarian teks penuh, embedding, cache terdistribusi, atau graf yang tidak bisa dipenuhi PostgreSQL. |

### 8.3 Penilaian alternatif

| Kriteria | PostgreSQL (RDBMS) | Document DB | Key-value | Wide-column | Graph DB | Vector DB | Polyglot |
|---|---|---|---|---|---|---|---|
| K1 Kecocokan model | Sesuai | Sebagian | Tidak sesuai | Tidak sesuai | Sebagian | Tidak sesuai | Sebagian |
| K2 Pola akses | Sesuai | Sesuai | Sebagian | Sebagian | Sebagian | Tidak sesuai | Sesuai |
| K3 Relasi dan join | Sesuai | Sebagian | Tidak sesuai | Tidak sesuai | Sesuai | Tidak sesuai | Sebagian |
| K4 Transaksi multi-entitas | Sesuai | Sebagian | Tidak sesuai | Sebagian | Sesuai | Tidak sesuai | Sebagian (lintas sistem sulit) |
| K5 Pilihan konsistensi | Sesuai (satu node: pembacaan konsisten tanpa koordinasi replika; bila direplikasi, replika sinkron tersedia) | Sebagian (dapat dikonfigurasi) | Sebagian | Tidak sesuai bila mode eventual | Sesuai | Sebagian | Sebagian |
| K6 Beban operasional | Sesuai (satu sistem) | Sesuai | Sesuai | Tidak sesuai (cluster) | Sesuai | Sesuai | Tidak sesuai |

Penjelasan singkat:
- **Document DB** cocok bila data berbentuk pohon one-to-many, tetapi kurang cocok untuk relasi many-to-many dan join (Kleppmann, 2017, bab 2). Relasi semacam itu dominan di Sweetiis.
- **Graph DB** kuat untuk relasi, tetapi kebutuhan Sweetiis adalah laporan tabular dan agregasi, bukan penelusuran graf.
- **Vector DB** melayani pencarian kemiripan embedding. Data seperti itu tidak ada di Sweetiis.
- **Polyglot** membawa biaya sinkronisasi dan operasional (Sadalage & Fowler, 2012, bab 13) tanpa kebutuhan yang membenarkannya.

### 8.4 Keputusan

**PostgreSQL dipilih**, karena satu-satunya alternatif yang *Sesuai* pada semua kriteria K1–K6. Alternatif yang mendekati (Graph DB) tidak cocok untuk pola laporan K2 dan K3.

Kondisi yang dapat mengubah keputusan tercantum di bagian 7, yaitu skala multi-region, fitur pencarian semantik, atau katalog berskema sangat beragam. Bila salah satunya muncul, evaluasi K2, K5, dan K6 perlu diulang.

## 9. Materi kuliah yang sudah diperiksa

| Materi | Isi yang relevan |
|---|---|
| Slide *Introduction to Database Systems* (COMP6799001 Database Technology, Sesi 01) | Masalah sistem berbasis file (redundansi, inkonsistensi, atomicity failure); keunggulan DBMS; Transaction Manager menjamin ACID; Concurrency Control (lock, MVCC); daftar model data relational, document, key-value, graph, column-family. **Tidak** membahas CAP, BASE, vector database, polyglot, atau framework pemilihan. |
| Formulir GSLC Sesi 4 (COMP6852004 Database Technology) | Topik S1–S4 (constraint dan SQL, ER model, relational algebra). Formulir ini milik proyek kelompok lain dan **tidak dipakai** sebagai dasar persyaratan Sweetiis. Tidak membahas framework pemilihan. |
| Berkas latihan dan tugas lain di folder Downloads (exercise, praktikum, kunci jawaban quiz) | Tidak memuat CAP, BASE, NoSQL, vector, polyglot, atau framework pemilihan. |
| 39 dokumen terkait database/GSLC/modul di OneDrive (laporan GSLC kelompok 6, assignment, modul lab, ERD, quiz) | Tidak memuat CAP, BASE, NoSQL, vector, polyglot, atau framework pemilihan. Laporan GSLC kelompok 6 menunjukkan bahwa formulir GSLC Sesi 4 dikerjakan untuk proyek *Digital Library Management System*, bukan Sweetiis. |

Konsep CAP, PACELC, BASE, dan framework pemilihan di dokumen ini merujuk pada literatur yang tercantum di bagian Referensi, bukan materi kuliah. Sesuaikan istilahnya bila materi dosen memakai definisi lain.

## Referensi

- Abadi, D. J. (2012). Consistency Tradeoffs in Modern Distributed Database System Design. *Computer*, 45(2), 37–42.
- Brewer, E. (2012). CAP Twelve Years Later: How the "Rules" Have Changed. *Computer*, 45(2), 23–29. https://doi.org/10.1109/MC.2012.37
- Brewer, E. (2000). *Towards Robust Distributed Systems*. Keynote, ACM PODC.
- Gilbert, S., & Lynch, N. (2002). Brewer's conjecture and the feasibility of consistent, available, partition-tolerant web services. *ACM SIGACT News*, 33(2), 51–59.
- Kleppmann, M. (2015). *A Critique of the CAP Theorem*. arXiv:1509.05393.
- Kleppmann, M. (2017). *Designing Data-Intensive Applications*. O'Reilly Media. Bab 2 dan bab 7.
- Pritchett, D. (2008). BASE: An ACID Alternative. *ACM Queue*, 6(3).
- Sadalage, P. J., & Fowler, M. (2012). *NoSQL Distilled: A Brief Guide to the Emerging World of Polyglot Persistence*. Addison-Wesley. Bab 13 dan bab 15.
- PostgreSQL Global Development Group. *PostgreSQL 18 Documentation*: Concurrency Control (MVCC, Transaction Isolation, Explicit Locking); High Availability, Load Balancing, and Replication; Server Configuration — Replication.
- Materi Sesi 01 *Introduction to Database Systems*, COMP6799001 Database Technology.
