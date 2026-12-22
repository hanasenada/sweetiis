# Materi Presentasi dan Demo — Sweetiis (8–10 menit)

Panduan ini disusun per slide, lengkap dengan waktu, poin bicara, dan bukti yang ditunjukkan. Semua angka berasal dari `LAPORAN_DATABASE_SWEETIIS.md` dan hasil uji `sweetiis_uji_demo`.

## 1. Alur slide dan waktu

| No | Slide | Waktu | Poin utama | Bukti yang ditampilkan |
|---|---|---|---|---|
| 1 | Judul dan tim | 0:20 | Sweetiis: website pemesanan UMKM makanan dan minuman di Timika; HTML/CSS/JS + Flask + PostgreSQL | Tangkapan layar beranda |
| 2 | Kasus dan masalah | 1:00 | Dua peran (Customer, Admin). Alur: checkout → bukti bayar → verifikasi → kirim → bukti terima. Masalah: redundansi, stok terjual ganda, integritas uang, jejak verifikasi | Laporan Bab 1.1–1.3 |
| 3 | Dataset dan UNF | 1:00 | Katalog 15 produk nyata dan transaksi demo 8 pesanan. UNF direkonstruksi dari Rekap Nota Pesanan dan Kartu Stok | `normalisasi/unf_rekap_nota_pesanan.csv` (satu baris dengan `\|\|`) |
| 4 | Anomali dan FD | 1:00 | Insertion (wilayah Demo D, kategori Paket Hampers), update (customer1 di nota #1 dan #4), deletion (customer4 hanya di nota #5). FD utama: email → Customer, slug → produk, `{pesanan, produk}` → jumlah/harga. **Bukan FD:** produk → harga_satuan (snapshot) | Laporan 2.3–2.4 |
| 5 | Normalisasi UNF → 1NF → 2NF | 1:00 | 1NF: 5 kelompok berulang dipisah. 2NF: partial dependency `slug → atribut produk` di ITEM dipecah menjadi PRODUK + DETAIL | Laporan 3.1–3.2 |
| 6 | 3NF dan BCNF | 1:00 | Transitif: pesanan → email → Customer; wilayah → tarif; produk → kategori; id → Admin. Hasil 12 tabel. BCNF: 8 tabel memenuhi, 2 tabel bersyarat asumsi path berkas unik (A4, tidak dijamin database), 2 tabel melanggar formal karena atribut turunan `subtotal` dan `mutasi_stok.jumlah`; dipertahankan sebagai redundansi terkendali | Laporan 3.3–3.4 |
| 7 | ERD dan schema | 1:00 | 12 tabel, 16 FK, 1:0..1 pesanan–pengiriman, M:N lewat `detail_pesanan`, partial unique untuk pembayaran aktif | `erd/sweetiis_erd_crowsfoot.png` (ikhtisar), `erd/sweetiis_erd_bagian_a.png`, `erd/sweetiis_erd_bagian_b.png` |
| 8 | SQL dan complex query | 1:00 | Urutan 02 → 07 → 03 → 04 → 08 → 10 → 09 berhasil dari database kosong; setiap tabel ≥ 3 baris. Q1: JOIN 4 tabel + CTE + EXISTS + SUM/COUNT + RANK/SUM OVER | Hasil Q1 (7 baris) |
| 9 | Justifikasi database | 1:00 | Framework K1–K6 (Sadalage & Fowler; Kleppmann; Brewer; Abadi). ACID: verifikasi = 5 tabel dalam 1 commit. CAP: satu node tanpa replika, sehingga pilihan C/A tidak muncul (bukan CP/AP); risikonya titik kegagalan tunggal | `JUSTIFIKASI_DATABASE.md` bagian 5, 6, 8 |
| 10 | Demo aplikasi | 2:00 | Lihat bagian 2 | Aplikasi berjalan |
| 11 | Kesimpulan | 0:20 | Rancangan logis 3NF/BCNF; implementasi menyimpan 2 atribut turunan secara sengaja (tidak BCNF formal); PostgreSQL tepat | Laporan Bab 7 |

Total sekitar 9 menit 40 detik. Jika waktu sempit, ringkas slide 5 dan 6 menjadi satu menit.

## 2. Skrip demo (live, sekitar 2 menit)

**Persiapan sebelum presentasi:**
1. Jalankan backend lokal dengan `powershell -ExecutionPolicy Bypass -File .\backend\jalankan-lokal.ps1`. Backend memakai `sweetiis_dev`.
2. Pastikan `http://127.0.0.1:5000/api/health/db` menampilkan `{"status": "ok"}` (HTTP 200; `{"status": "error"}` dengan HTTP 503 berarti database tidak terjangkau, detailnya ada di log terminal backend). Hasil pemeriksaan 2026-12-22: database terhubung, `/api/produk` mengembalikan 15 produk.
3. Siapkan akun Customer dan Admin lokal yang sudah ada di `sweetiis_dev`. Kata sandi tidak ditulis di dokumen ini.
4. Siapkan satu gambar contoh untuk bukti bayar dan satu untuk bukti terima.

**Urutan demo:**

| Langkah | Tindakan | Yang ditunjukkan ke dosen |
|---|---|---|
| 1 | Buka katalog `products.html`, pilih produk, masukkan keranjang | Data katalog dari tabel `produk` dan `kategori` |
| 2 | Checkout dan pilih wilayah Timika | Ongkir dari `tarif_pengiriman`; pesanan `Waiting Payment` |
| 3 | Unggah bukti bayar | `pembayaran` berstatus `Pending` |
| 4 | Masuk sebagai Admin, buka pesanan, klik verifikasi | Satu transaksi: pembayaran Verified, stok berkurang, mutasi `Keluar`, pesanan `Processing`, riwayat bertambah |
| 5 | Buka Inventory atau Reports | Stok dan mutasi berubah |
| 6 | (Bila waktu cukup) Kirim pesanan, unggah bukti terima, lalu setujui | Pesanan `Completed` |

**Catatan keamanan data:**
- Demo membuat pesanan baru di `sweetiis_dev`.
- Jangan mengubah pesanan #1–#5 yang sudah ada.
- Jangan pernah menjalankan demo pada `sweetiis_db` (produksi).

**Rencana cadangan:** rekam demo di atas sebelum hari presentasi (rekaman layar 2 menit). Bila aplikasi gagal saat live, putar rekaman. Ketentuan membolehkan demo live atau rekaman.

## 3. Persiapan Q&A

| Pertanyaan yang mungkin | Jawaban singkat dan bukti |
|---|---|
| Dari mana dataset UNF? | Rekonstruksi berbasis data demo, disusun mengikuti dua dokumen proses bisnis (nota pesanan dan kartu stok), lalu diekspor dari database uji agar konsisten. Bukan data mentah asli dan bukan transaksi nyata (Laporan 2.2). |
| Mengapa `harga_satuan` disimpan lagi padahal ada `produk.harga`? | Snapshot: harga katalog bisa berubah, sedangkan pesanan lama harus tetap. Jadi `produk_id → harga_satuan` bukan FD (`backend/services/pesanan.py:385`). |
| Apakah semua tabel BCNF? | Tidak. 8 tabel memenuhi; `pembayaran` dan `bukti_penerimaan` hanya memenuhi bila satu path berkas = satu baris (A4); database tidak menjaminnya karena kolom path tidak `UNIQUE`, jadi statusnya bersyarat. `detail_pesanan` (`{harga_satuan, jumlah} → subtotal`) dan `mutasi_stok` (`{stok_sebelum, stok_sesudah} → jumlah`) melanggar secara formal karena determinannya bukan superkey. CHECK tidak menghapus pelanggaran itu, hanya mencegah nilai yang tidak konsisten. BCNF penuh dicapai dengan menghapus kolom turunan dan menghitungnya lewat view (Laporan 3.4). |
| Mengapa pengiriman dipisah dari pesanan kalau 1:1? | Bukan karena normalisasi, tetapi keputusan desain: siklus status, tanggal, dan resi pengiriman terpisah (Laporan 3.3). |
| Bagaimana mencegah stok terjual ganda? | `SELECT … FOR UPDATE` pada baris produk saat checkout dan verifikasi, ditambah CHECK `stok >= 0` (JUSTIFIKASI bagian 5). |
| Mengapa tidak MongoDB? | Relasi many-to-many dan transaksi multi-tabel dominan; document model kurang cocok (Kleppmann, 2017, bab 2; JUSTIFIKASI bagian 8). |
| Posisi Sweetiis di CAP? | CAP membahas sistem dengan salinan data di beberapa node saat partisi jaringan. Sweetiis memakai satu node tanpa replika (`pg_stat_replication` kosong), jadi pilihan C/A tidak muncul dan Sweetiis tidak kami labeli CP atau AP. Jika database mati, layanan berhenti: itu titik kegagalan tunggal. Bila kelak memakai replika, checkout dan verifikasi tetap ke primary (Laporan 6.3). |
| Apa beda ACID dan BASE di Sweetiis? | Verifikasi pembayaran mengubah 5 tabel dalam satu commit; BASE berisiko stok tidak konsisten sementara. |
| Apa fungsi partial unique index? | Satu pesanan hanya boleh punya satu pembayaran aktif (Pending/Verified), tetapi boleh punya beberapa yang Rejected. |
| Mengapa file 08 harus sebelum 10? | File 08 mencari produk lewat slug dari file 03, lalu file 10 mengubah slug Klapetart. |
| Kenapa ada kategori tanpa produk? | Data demo untuk menunjukkan opsionalitas kategori 1 : 0..N produk, sekaligus memenuhi minimal 3 baris. |
| Bagaimana kalau Sweetiis tumbuh besar? | Skala vertikal, read replica untuk katalog, partisi tabel riwayat; evaluasi ulang K2/K5/K6 bila perlu multi-region. |
