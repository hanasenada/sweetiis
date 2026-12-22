# =========================================================
# Menjalankan backend Sweetiis untuk PENGEMBANGAN LOKAL
# HANYA dengan database lokal:
#   - sweetiis_dev  : pengembangan (DEFAULT; katalog produk Sweetiis asli)
#   - sweetiis_test : pengujian (hanya jika dipilih eksplisit)
#
# Pemakaian (dari folder C:\Users\ASUS\sweetiis):
#   powershell -ExecutionPolicy Bypass -File .\backend\jalankan-lokal.ps1
#   powershell -ExecutionPolicy Bypass -File .\backend\jalankan-lokal.ps1 -Database sweetiis_test
#
# Lalu buka salah satu:
#   http://127.0.0.1:5000/products.html   (website disajikan Flask)
#   http://127.0.0.1:5500/products.html   (VS Code Live Server, API tetap ke Flask :5000)
#
# Hentikan server dengan Ctrl+C di terminal ini.
#
# Pengaman database (berlapis, tidak bergantung pada PGOPTIONS):
#   - Skrip ini menolak nilai -Database selain sweetiis_dev/sweetiis_test
#     (termasuk sweetiis_db).
#   - Skrip ini menolak SWEETIIS_ENV selain kosong/"development" di terminal
#     (mis. production), lalu mengisi SWEETIIS_ENV=development.
#   - Aplikasi (backend\config.py dan backend\app.py) dalam mode development
#     hanya menerima sweetiis_dev/sweetiis_test dan memeriksa setiap koneksi.
#   - backend\jalankan_lokal.py memeriksa DB_NAME, URI aplikasi, dan SETIAP
#     koneksi PostgreSQL (current_database()); selain database yang dipilih
#     ditolak.
#
# Skrip ini TIDAK mengubah backend\.env. Nilai di bawah hanya berlaku untuk
# proses server yang dijalankan dari terminal ini.
# =========================================================
param(
    # sweetiis_dev (default) atau sweetiis_test; nilai lain ditolak
    [string]$Database = "sweetiis_dev"
)

$ErrorActionPreference = "Stop"
$DB_DEV = "sweetiis_dev"
$DB_UJI = "sweetiis_test"

# -ceq: perbandingan peka huruf besar/kecil, sama seperti aplikasi
if (-not (($Database -ceq $DB_DEV) -or ($Database -ceq $DB_UJI))) {
    Write-Host "[DITOLAK] Database '$Database' tidak diizinkan. Server lokal hanya boleh memakai $DB_DEV (pengembangan) atau $DB_UJI (pengujian)." -ForegroundColor Red
    exit 1
}

if ($env:SWEETIIS_ENV -and ($env:SWEETIIS_ENV -cne "development")) {
    Write-Host "[DITOLAK] SWEETIIS_ENV='$env:SWEETIIS_ENV' di terminal ini. Server lokal hanya berjalan dalam mode development." -ForegroundColor Red
    exit 1
}

$root = Split-Path -Parent $PSScriptRoot
$python = Join-Path $PSScriptRoot ".venv\Scripts\python.exe"
$launcher = Join-Path $PSScriptRoot "jalankan_lokal.py"

if (-not (Test-Path $python)) {
    Write-Host "Python virtualenv tidak ditemukan: $python" -ForegroundColor Red
    exit 1
}

# Hanya untuk proses ini (bukan .env)
$env:SWEETIIS_ENV = "development"
$env:DB_NAME = $Database
# Origin Live Server yang boleh memanggil API dengan cookie login
$env:CSRF_TRUSTED_ORIGINS = "http://127.0.0.1:5500,http://localhost:5500"

# File runtime disimpan DI LUAR folder website:
# - Live Server me-reload halaman setiap ada file berubah di folder project;
#   file session yang ditulis Flask memicu reload terus-menerus.
# - Foto lokal tidak bercampur dengan folder upload produksi (backend\uploads).
# Setiap database memakai folder sendiri agar session dan foto tidak tertukar:
# - sweetiis_test : folder lama (juga dipakai suite pengujian, sehingga gambar
#                   dan bukti pada data sweetiis_test tetap tersedia).
# - sweetiis_dev  : subfolder "sweetiis_dev".
$dev = Join-Path $env:LOCALAPPDATA "sweetiis-dev"
if ($Database -ceq $DB_DEV) {
    $dev = Join-Path $dev $DB_DEV
}
$env:SESSION_DIR = Join-Path $dev "sessions"
$env:IDEMPOTENCY_DIR = Join-Path $dev "idempotency"
$env:UPLOAD_FOLDER = Join-Path $dev "uploads"

Write-Host "Backend Sweetiis  : http://127.0.0.1:5000"
Write-Host "Database          : $Database (diverifikasi saat start)"
Write-Host "Folder data lokal : $dev"
Write-Host "Origin Live Server: $env:CSRF_TRUSTED_ORIGINS"

Push-Location $root
try {
    & $python $launcher
    exit $LASTEXITCODE
} finally {
    Pop-Location
}
