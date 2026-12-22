# Backup & Restore Sweetiis (PostgreSQL + file upload)

Prosedur ini sudah diuji pada `sweetiis_test` → `sweetiis_restore_uji` (Tahap 7):
struktur, jumlah baris, checksum data 12 tabel, sequence ID, FK, CHECK, dan
UNIQUE identik/berfungsi setelah restore.

> Jangan menulis password di skrip atau dokumen. Gunakan file **pgpass**
> (lihat di bawah) atau ketik password saat diminta.
> Jangan pernah me-restore ke `sweetiis_db` tanpa keputusan pemilik sistem.

Alat (PostgreSQL 18): `C:\Program Files\PostgreSQL\18\bin\`
(`pg_dump.exe`, `pg_restore.exe`, `psql.exe`, `createdb.exe`).

## 1. Kredensial tanpa password di skrip (Windows)

Buat file `%APPDATA%\postgresql\pgpass.conf` milik akun Windows yang menjalankan
backup (hanya akun itu yang boleh membaca):

```
localhost:5432:sweetiis_db:<user_backup>:<password>
```

Disarankan user PostgreSQL khusus backup dengan hak baca saja.

## 2. Backup database

```powershell
$BIN = "C:\Program Files\PostgreSQL\18\bin"
$TUJUAN = "D:\sweetiis-backup"            # folder di luar folder website
$STAMP = Get-Date -Format "yyyyMMdd-HHmm"
& "$BIN\pg_dump.exe" -h localhost -U <user_backup> -d sweetiis_db `
    -Fc -Z 6 --no-owner --no-privileges -f "$TUJUAN\sweetiis_db-$STAMP.dump"
if ($LASTEXITCODE -ne 0) { throw "pg_dump gagal" }
# Sidik file untuk memeriksa integritas di kemudian hari
(Get-FileHash "$TUJUAN\sweetiis_db-$STAMP.dump" -Algorithm SHA256).Hash |
    Out-File "$TUJUAN\sweetiis_db-$STAMP.dump.sha256" -Encoding ascii
```

`pg_dump` membaca snapshot konsisten; aplikasi boleh tetap berjalan.

## 3. Memeriksa integritas file backup

```powershell
& "$BIN\pg_restore.exe" --list "$TUJUAN\sweetiis_db-<STAMP>.dump" | Select-String "TABLE DATA"
# Harus memuat 12 tabel: admin, customer, kategori, tarif_pengiriman, produk, pesanan,
# detail_pesanan, pembayaran, pengiriman, mutasi_stok, riwayat_status_pesanan, bukti_penerimaan
(Get-FileHash "$TUJUAN\sweetiis_db-<STAMP>.dump" -Algorithm SHA256).Hash   # bandingkan dengan .sha256
```

Uji restore berkala (mis. bulanan) ke database terpisah adalah satu-satunya
bukti backup dapat dipakai.

## 4. Restore (ke database TERPISAH dulu)

```powershell
& "$BIN\createdb.exe" -h localhost -U postgres -T template0 -E UTF8 sweetiis_restore_cek
& "$BIN\pg_restore.exe" -h localhost -U postgres -d sweetiis_restore_cek `
    --no-owner --no-privileges --exit-on-error -j 2 "$TUJUAN\sweetiis_db-<STAMP>.dump"
# Periksa struktur aplikasi terhadap model (read-only):
$env:DB_NAME = "sweetiis_restore_cek"
.\backend\.venv\Scripts\python.exe -m flask --app backend/app check-schema
Remove-Item Env:DB_NAME
```

Mengganti database produksi dengan hasil restore (hanya saat bencana, atas
keputusan pemilik): hentikan aplikasi → backup kondisi terakhir → ganti nama
database lama (`ALTER DATABASE sweetiis_db RENAME TO sweetiis_db_rusak_<tgl>`) →
ganti nama `sweetiis_restore_cek` menjadi `sweetiis_db` → `check-schema` →
jalankan aplikasi. Data lama tidak dihapus sampai dipastikan tidak diperlukan.

## 5. Backup file upload (WAJIB bersama database)

Database hanya menyimpan path; foto produk, bukti pembayaran, dan bukti
penerimaan ada di folder `UPLOAD_FOLDER` (default `backend\uploads\`).

```powershell
$UP = "C:\Users\ASUS\sweetiis\backend\uploads"     # atau nilai UPLOAD_FOLDER
Compress-Archive -Path "$UP\*" -DestinationPath "$TUJUAN\uploads-$STAMP.zip"
```

Restore: ekstrak ke `UPLOAD_FOLDER` dengan struktur subfolder yang sama
(`produk\`, `pembayaran\`, `penerimaan\`). Ambil backup database dan upload
pada waktu yang berdekatan.

## 6. Jadwal yang disarankan (Windows Task Scheduler)

| Tugas | Jadwal | Perintah |
|---|---|---|
| Backup database + upload | Harian 02:00 WIT, simpan 14 harian + 8 mingguan | skrip bagian 2 & 5 |
| Salin backup ke lokasi lain (drive eksternal/cloud) | Harian | sesuai fasilitas |
| Uji restore ke database terpisah | Bulanan | bagian 4 |
| Kedaluwarsa pesanan | Tiap 15 menit | `.\backend\.venv\Scripts\python.exe -m flask --app backend/app expire-pesanan` |
| Bersihkan session kedaluwarsa | Harian | `... -m flask --app backend/app cleanup-sessions` |

`expire-pesanan` aman dijalankan berulang dan bersamaan dengan aplikasi;
pesanan dengan bukti pembayaran Pending tidak pernah dibatalkan otomatis.
Coba dulu dengan `--dry-run`.

## 7. Rollback migration 07 (nomor resi)

`07_tambah_nomor_resi_rollback.sql` MENGHAPUS kolom `nomor_resi` beserta
isinya. Backup database (bagian 2) wajib dibuat sebelum rollback.
