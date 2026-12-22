# Persiapan Produksi Sweetiis

Dokumen ini berisi prosedur yang **belum dijalankan**. Setiap langkah yang
mengubah database produksi (`sweetiis_db`) hanya boleh dijalankan setelah
persetujuan pemilik Sweetiis untuk langkah tersebut.

Urutan wajib:

1. Backup (sudah dibuat dan diverifikasi)
2. Migration 07
3. `check-schema`
4. Password Admin
5. Konfigurasi `.env`
6. Menjalankan backend baru

Backend versi terbaru membaca kolom `pengiriman.nomor_resi`. Jika backend
dijalankan ke `sweetiis_db` sebelum migration 07, halaman pengiriman dan
pesanan akan error.

**Mode lingkungan (`SWEETIIS_ENV`).** Tanpa `SWEETIIS_ENV=production`,
backend berjalan dalam mode development dan hanya menerima database
`sweetiis_dev` (pengembangan) atau `sweetiis_test` (pengujian). Karena itu semua perintah ke `sweetiis_db` di dokumen ini
(`check-schema`, `set-admin-password`, server produksi, `expire-pesanan`
terjadwal) hanya berjalan di terminal, service, atau scheduler yang berisi
`SWEETIIS_ENV=production`. Tanpa itu, perintah menolak start tanpa membuat
koneksi database. Mode production juga menolak `FLASK_DEBUG` aktif. Setiap
koneksi diperiksa dengan `current_database()` dan diberi `application_name`
`sweetiis-production`, sehingga terlihat di `pg_stat_activity`.

---

## 1. Backup sebelum perubahan

Lokasi: `C:\Users\ASUS\sweetiis-backup\`. Folder ini berada di luar folder
website dan repository, dan aksesnya hanya untuk akun ASUS dan SYSTEM.

Isinya:

- `sweetiis_db-20261222-161649-WIT.dump`: format custom pg_dump, skema dan data
- `.dump.sha256`: checksum
- `.dump.txt`: metadata, tanpa data sensitif

Sebelum migration, periksa ulang checksum:

```powershell
Get-FileHash C:\Users\ASUS\sweetiis-backup\sweetiis_db-20261222-161649-WIT.dump -Algorithm SHA256
# harus: 9FC8EEAE044ACC1FBDAFCECE5D955A8BC1C42482CAFA3DFCF75FC71EC1B8D3AC
```

Jika ada transaksi baru setelah tanggal backup, buat backup baru dengan
prosedur di `BACKUP_RESTORE.md`.

## 2. Migration 07: kolom `nomor_resi`

File: `database/07_tambah_nomor_resi.sql`. Rollback:
`database/07_tambah_nomor_resi_rollback.sql`.

### SQL yang dieksekusi (ringkas)

```sql
BEGIN;
SET LOCAL lock_timeout = '5s';
ALTER TABLE pengiriman ADD COLUMN IF NOT EXISTS nomor_resi VARCHAR(50);
-- hanya jika belum ada:
ALTER TABLE pengiriman ADD CONSTRAINT ck_pengiriman_nomor_resi
  CHECK (nomor_resi IS NULL OR BTRIM(nomor_resi) <> '');
COMMENT ON COLUMN pengiriman.nomor_resi IS '...';
COMMIT;
```

### Dampak

- **Kolom baru.** Bersifat nullable dan tanpa default. Semua baris lama (saat
  ini 3) otomatis berisi NULL, dan tidak ada data lama yang diubah atau
  dihapus.
- **Constraint.** Menolak string kosong atau spasi saja; NULL tetap boleh.
  Panjang maksimal 50 sesuai model (`String(50)`).
- **Lock.** Tabel `pengiriman` dikunci ACCESS EXCLUSIVE sesaat (milidetik)
  untuk menambah kolom dan memvalidasi 3 baris. Jika ada koneksi lain yang
  memegang lock lebih dari 5 detik, migration gagal tanpa perubahan sama
  sekali (rollback otomatis), dan bisa diulang.
- **Siapa yang menjalankan.** User PostgreSQL pemilik tabel `pengiriman`.
  Script bersifat idempoten (`IF NOT EXISTS`), sehingga aman dijalankan dua
  kali.
- **Rollback.** Menghapus constraint dan kolom. **Seluruh nomor resi yang
  sudah diisi Admin ikut hilang permanen.** Jika rollback diperlukan setelah
  resi terisi, backup terlebih dahulu.

### Perintah (hanya setelah disetujui)

Tutup pgAdmin atau koneksi lain ke `sweetiis_db`, lalu jalankan:

```powershell
& "C:\Program Files\PostgreSQL\18\bin\psql.exe" -U <pemilik_tabel> -d sweetiis_db `
  -v ON_ERROR_STOP=1 -f database\07_tambah_nomor_resi.sql
$env:SWEETIIS_ENV = "production"   # hanya untuk terminal ini
.\backend\.venv\Scripts\python.exe -m flask --app backend/app check-schema
```

`check-schema` harus melaporkan skema sesuai.

## 3. Password Admin: `set-admin-password`

Perintah ini hanya mengubah `admin.password_hash` milik satu Admin yang dituju.

- **Hashing.** Memakai scrypt dari `utils.security.hash_password`, sama seperti
  proses login.
- **Input password.** Diketik dua kali dengan input tersembunyi. Password
  tidak pernah dicetak, dicatat di log, atau disimpan sebagai teks biasa.
- **Pengaman.** Perintah menolak jika database aktif bukan nilai `--database`,
  jika email Admin tidak ditemukan, atau jika password lemah (minimal 12
  karakter, huruf dan angka, tidak memuat nama email).
- **Session lama.** Setelah password diganti, session lama Admin tersebut
  otomatis tidak berlaku.

Perintah (hanya setelah migration 07 dan setelah disetujui):

```powershell
Remove-Item Env:DB_NAME -ErrorAction SilentlyContinue
$env:SWEETIIS_ENV = "production"   # hanya untuk terminal ini; FLASK_DEBUG harus false
.\backend\.venv\Scripts\python.exe -m flask --app backend/app set-admin-password `
  --email <email Admin> --database sweetiis_db
```

Ikuti prompt, lalu ketik `y` pada konfirmasi. Setelah itu, uji login di
`/admin/` dengan password baru.

## 4. Akun Customer

Kedua akun Customer produksi memakai hash placeholder, sehingga tidak bisa
login. Aplikasi belum memiliki fitur reset password. Password Customer
**tidak** boleh ditetapkan oleh Admin atau pengembang.

Pilihan penyelesaian (perlu keputusan pemilik):

1. **Tautan aktivasi sekali pakai.**
   - Pemilik memverifikasi identitas Customer melalui kontak yang sudah
     dikenal (nomor WhatsApp yang tercatat pada pesanan).
   - Admin membuat token acak dengan masa berlaku singkat, misalnya 30 menit.
   - Customer membuka tautan dan menentukan password sendiri.
   - Membutuhkan fitur dan tabel token baru (pengembangan terpisah).
2. **Reset lewat email.** Sama seperti pilihan 1, tetapi tautan dikirim ke
   email terdaftar. Membutuhkan layanan SMTP.
3. **Daftar ulang.** Tidak bisa memakai email yang sama karena email unik.
   Riwayat pesanan lama tetap terhubung ke akun lama, sehingga pilihan ini
   tidak disarankan.

## 5. Konfigurasi `.env` produksi

Gunakan `backend/.env.example` sebagai template. Yang wajib berubah dari
`.env` saat ini:

- `SWEETIIS_ENV=production` (wajib; tanpa ini backend menolak `sweetiis_db`)
- `FLASK_DEBUG=false` (wajib; debug aktif ditolak dalam mode production)
- `SECRET_KEY` baru yang acak dan panjang
- `SESSION_COOKIE_SECURE=true` (jika lewat HTTPS)
- `TRUST_PROXY_HOPS` sesuai jumlah proxy yang nyata
- `UPLOAD_FOLDER` diarahkan ke folder privat
- `CHECKOUT_WAJIB_TARIF=true`

User database aplikasi sebaiknya role khusus non-superuser. Contoh SQL di
bawah ini dijalankan oleh superuser, hanya setelah disetujui. Password
diketik saat dijalankan dan tidak ditulis di file.

```sql
CREATE ROLE sweetiis_app LOGIN;            -- lalu: \password sweetiis_app
GRANT CONNECT ON DATABASE sweetiis_db TO sweetiis_app;
GRANT USAGE ON SCHEMA public TO sweetiis_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO sweetiis_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO sweetiis_app;
```

## 6. Tiga pembayaran Pending (dibiarkan apa adanya)

| pembayaran_id | pesanan_id | Metode | Jumlah | Tanggal |
|---|---|---|---|---|
| 1 | 2 | QRIS | Rp60.000 | 2026-12-04 |
| 2 | 3 | Transfer Bank | Rp45.000 | 2026-12-04 |
| 3 | 4 | QRIS | Rp60.000 | 2026-12-04 |

Ketiganya dibuat oleh sistem lama:

- Ongkir Rp0 dan tanpa tarif wilayah.
- Path bukti pembayaran memakai format lama, dan file buktinya tidak ada di
  server.
- Stok masih tercadang, dan `expire-pesanan` tidak memprosesnya karena status
  pembayarannya Pending.

Yang perlu diverifikasi pemilik:

1. Apakah uang benar diterima (cek mutasi QRIS/rekening pada tanggal tersebut)?
2. Jika diterima: apakah ongkir perlu ditagih terpisah, dan apakah pesanan
   tetap dikirim?
3. Jika tidak diterima: setujui penolakan pembayaran, yang membatalkan
   pesanan dan mengembalikan stok.

Keputusan dijalankan Admin melalui halaman verifikasi pembayaran setelah login,
bukan dengan SQL langsung.

## 7. Data dari pemilik

- Daftar wilayah atau kecamatan yang dilayani
- Tarif ongkir per wilayah
- Gambar QRIS resmi
- Nama merchant QRIS
- Nama bank
- Nomor rekening
- Nama pemilik rekening
