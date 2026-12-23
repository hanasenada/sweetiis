
import os
import re
from datetime import datetime, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from dotenv import load_dotenv
from sqlalchemy.engine import URL
from urllib.parse import urlsplit

# Lokasi folder backend
BASE_DIR = Path(__file__).resolve().parent

# Membaca konfigurasi dari backend/.env
load_dotenv(BASE_DIR / ".env")


# =========================================================
# Mode lingkungan: SWEETIIS_ENV
#   (kosong / tidak diisi) atau "development"  -> development (default)
#   "production" (ditulis persis)              -> production
#   nilai lain (mis. salah ketik "produksi")   -> aplikasi menolak start
#
# development : database WAJIB salah satu dari DB_DEVELOPMENT_DIIZINKAN:
#                 - sweetiis_dev  : database pengembangan lokal (katalog asli,
#                                   dipakai launcher secara default)
#                 - sweetiis_test : database pengujian, hanya jika dipilih
#                                   secara eksplisit (DB_NAME=sweetiis_test)
#               Nilai DB_NAME lain (termasuk sweetiis_db dari backend/.env)
#               ditolak SEBELUM koneksi apa pun dibuat; tidak pernah dialihkan
#               diam-diam.
# production  : hanya aktif dengan deklarasi eksplisit SWEETIIS_ENV=production;
#               FLASK_DEBUG aktif ditolak.
# Setiap koneksi baru juga diperiksa dengan current_database() di
# create_app() (app.py), sehingga berlaku untuk server, perintah flask, dan
# kode yang mengimpor aplikasi.
# =========================================================
LINGKUNGAN_VALID = ("development", "production")
DB_DEVELOPMENT = "sweetiis_dev"
DB_PENGUJIAN = "sweetiis_test"
DB_DEVELOPMENT_DIIZINKAN = (DB_DEVELOPMENT, DB_PENGUJIAN)
_NILAI_BENAR = ("1", "true", "yes", "on")


class KonfigurasiDitolak(RuntimeError):
    """Konfigurasi tidak aman: aplikasi tidak dijalankan, tidak ada koneksi database."""


def tentukan_lingkungan():
    nilai = os.getenv("SWEETIIS_ENV")
    if nilai is None or nilai == "":
        return "development"
    if nilai not in LINGKUNGAN_VALID:
        raise KonfigurasiDitolak(
            f"SWEETIIS_ENV={nilai!r} tidak dikenal. Gunakan 'development' (default) "
            "atau 'production' (ditulis persis, huruf kecil)."
        )
    return nilai


def periksa_lingkungan(lingkungan, db_name, debug_aktif):
    """Menolak kombinasi lingkungan/database/debug yang tidak aman.
    Pesan hanya memuat nama database, tidak pernah password/connection string."""
    if lingkungan not in LINGKUNGAN_VALID:
        raise KonfigurasiDitolak(f"Lingkungan {lingkungan!r} tidak dikenal.")
    if lingkungan == "development" and db_name not in DB_DEVELOPMENT_DIIZINKAN:
        raise KonfigurasiDitolak(
            f"Mode development hanya boleh memakai database {DB_DEVELOPMENT} "
            f"(pengembangan) atau {DB_PENGUJIAN} (pengujian), tetapi "
            f"DB_NAME={db_name!r}. Aplikasi tidak dijalankan dan tidak ada "
            "koneksi database yang dibuat.\n"
            "  - Pengembangan lokal: jalankan backend\\jalankan-lokal.ps1 "
            f"(database {DB_DEVELOPMENT}).\n"
            "  - Produksi: set SWEETIIS_ENV=production secara eksplisit."
        )
    if lingkungan == "production" and debug_aktif:
        raise KonfigurasiDitolak(
            "Mode production menolak FLASK_DEBUG aktif (debugger Werkzeug berbahaya). "
            "Set FLASK_DEBUG=false."
        )


_NAMA_BUCKET = re.compile(r"^[a-z0-9][a-z0-9._-]{1,62}$")
_HOST_LOKAL = ("localhost", "127.0.0.1")


def tentukan_penyimpanan(lingkungan, supabase_url, secret_key, upload_folder, buckets):
    """Mengembalikan "supabase" atau "local". Konfigurasi setengah jadi atau
    tidak aman ditolak saat start (pesan tanpa isi secret key)."""
    if bool(supabase_url) != bool(secret_key):
        kurang = "SUPABASE_SECRET_KEY" if supabase_url else "SUPABASE_URL"
        raise KonfigurasiDitolak(
            f"Konfigurasi Supabase Storage belum lengkap: {kurang} kosong. Isi "
            "SUPABASE_URL dan SUPABASE_SECRET_KEY bersama-sama, atau kosongkan keduanya."
        )
    if supabase_url:
        bagian = urlsplit(supabase_url)
        aman = bagian.scheme == "https" or (bagian.scheme == "http" and bagian.hostname in _HOST_LOKAL)
        if not aman or not bagian.hostname or bagian.path not in ("", "/") or bagian.query:
            raise KonfigurasiDitolak(
                "SUPABASE_URL harus berupa Project URL https, mis. https://<ref>.supabase.co "
                "(tanpa /storage/v1 atau path lain)."
            )
        for nama_env, nilai in buckets.items():
            if not _NAMA_BUCKET.match(nilai):
                raise KonfigurasiDitolak(f"{nama_env}={nilai!r} bukan nama bucket yang valid.")
        if len(set(buckets.values())) != len(buckets):
            raise KonfigurasiDitolak("Bucket produk, pembayaran, dan penerimaan harus berbeda.")
        return "supabase"
    if lingkungan == "production" and not upload_folder:
        raise KonfigurasiDitolak(
            "Mode production membutuhkan Supabase Storage (SUPABASE_URL dan "
            "SUPABASE_SECRET_KEY) atau UPLOAD_FOLDER yang menunjuk ke folder permanen. "
            "Tanpa itu, foto dan bukti pembayaran hilang saat server di-restart."
        )
    return "local"


def build_database_url():
    required = ["DB_USER", "DB_PASSWORD", "DB_NAME"]
    missing = [key for key in required if not os.getenv(key)]

    if missing:
        raise RuntimeError(
            f"Konfigurasi database belum lengkap: {', '.join(missing)}"
        )

    database_url = URL.create(
        drivername="postgresql+psycopg",
        username=os.getenv("DB_USER"),
        password=os.getenv("DB_PASSWORD"),
        host=os.getenv("DB_HOST", "localhost"),
        port=int(os.getenv("DB_PORT", "5432")),
        database=os.getenv("DB_NAME"),
    )

    return database_url.render_as_string(hide_password=False)


def _check_timezone(name, offset_text):
    try:
        zone = ZoneInfo(name)
    except (ZoneInfoNotFoundError, ValueError):
        raise RuntimeError(
            f"APP_TIMEZONE '{name}' tidak dikenal. Di Windows pastikan paket tzdata terpasang."
        )
    try:
        offset = int(offset_text)
    except ValueError:
        raise RuntimeError("APP_UTC_OFFSET harus berupa angka jam, mis. 9")
    actual = datetime.now(zone).utcoffset().total_seconds() / 3600
    if actual != offset:
        raise RuntimeError(
            f"APP_UTC_OFFSET={offset} tidak sesuai dengan {name} (UTC{actual:+g})."
        )
    return offset


class Config:
    # Diperiksa PALING AWAL, sebelum URL database dibuat (lihat di atas).
    # FLASK_DEBUG dibaca luas ("1"/"true"/"yes"/"on") karena `flask --debug`
    # mengisi FLASK_DEBUG=1.
    SWEETIIS_ENV = tentukan_lingkungan()
    SWEETIIS_DATABASE = os.getenv("DB_NAME")
    periksa_lingkungan(
        SWEETIIS_ENV, SWEETIIS_DATABASE,
        os.getenv("FLASK_DEBUG", "false").strip().lower() in _NILAI_BENAR,
    )

    SECRET_KEY = os.getenv("SECRET_KEY")

    if not SECRET_KEY:
        raise RuntimeError("SECRET_KEY belum diatur di file backend/.env")

    SQLALCHEMY_DATABASE_URI = build_database_url()
    SQLALCHEMY_TRACK_MODIFICATIONS = False

    DEBUG = os.getenv("FLASK_DEBUG", "false").lower() == "true"

    # Zona waktu operasional Sweetiis: WIT (Asia/Jayapura, UTC+9, tanpa DST).
    # APP_UTC_OFFSET hanya pemeriksa konsistensi: harus sama dengan offset
    # APP_TIMEZONE, supaya salah ketik di .env langsung ketahuan saat start.
    APP_TIMEZONE = os.getenv("APP_TIMEZONE", "Asia/Jayapura")
    APP_UTC_OFFSET = _check_timezone(APP_TIMEZONE, os.getenv("APP_UTC_OFFSET", "9"))

    # - pool_pre_ping: koneksi terputus (mis. PostgreSQL di-restart) dibuat ulang.
    # - TimeZone per KONEKSI backend ini (bukan pengaturan global PostgreSQL):
    #   now()/CURRENT_DATE di query memakai WIT. Nilai TIMESTAMPTZ yang
    #   tersimpan tidak berubah; hanya penulisannya menjadi +09:00.
    # - application_name: koneksi aplikasi mudah dikenali di pg_stat_activity
    #   (sweetiis-development / sweetiis-production).
    SQLALCHEMY_ENGINE_OPTIONS = {
        "pool_pre_ping": True,
        "connect_args": {
            "options": f"-c TimeZone={APP_TIMEZONE}",
            "application_name": f"sweetiis-{SWEETIIS_ENV}",
        },
    }

    # Session login di sisi server (Flask-Session, disimpan sebagai file).
    # Cookie hanya berisi ID acak; data login ada di server, sehingga
    # logout benar-benar mencabut session: salinan cookie lama tidak berlaku.
    SESSION_TYPE = "cachelib"
    SESSION_FILE_DIR = os.getenv("SESSION_DIR") or str(BASE_DIR / "instance" / "sessions")
    SESSION_KEY_PREFIX = "sweetiis:"
    SESSION_COOKIE_NAME = "sweetiis_session"
    SESSION_COOKIE_HTTPONLY = True   # tidak bisa dibaca JavaScript
    SESSION_COOKIE_SAMESITE = "Lax"  # tidak dikirim pada POST dari situs lain
    # Wajib "true" di .env saat website memakai HTTPS
    SESSION_COOKIE_SECURE = os.getenv("SESSION_COOKIE_SECURE", "false").lower() == "true"
    # Umur maksimum session di server; batas per peran (Customer 7 hari,
    # Admin 8 jam) dicek di utils/security.py
    PERMANENT_SESSION_LIFETIME = timedelta(days=7)

    # Batas percobaan login per IP (Customer dan Admin dihitung bersama)
    LOGIN_RATE_LIMIT = int(os.getenv("LOGIN_RATE_LIMIT", "5"))
    LOGIN_RATE_WINDOW = int(os.getenv("LOGIN_RATE_WINDOW", "60"))  # detik
    # Ganti password Admin: maksimal 5 percobaan per 15 menit per akun Admin
    PASSWORD_CHANGE_LIMIT = int(os.getenv("PASSWORD_CHANGE_LIMIT", "5"))
    PASSWORD_CHANGE_WINDOW = int(os.getenv("PASSWORD_CHANGE_WINDOW", "900"))  # detik

    # Origin lain yang boleh mengirim request pengubah data (POST/PATCH/
    # DELETE) dengan cookie login, dipisah koma. Origin server ini sendiri
    # selalu diizinkan. Contoh: http://127.0.0.1:5500
    CSRF_TRUSTED_ORIGINS = [
        origin.strip().rstrip("/")
        for origin in os.getenv("CSRF_TRUSTED_ORIGINS", "").split(",")
        if origin.strip()
    ]

    # Jumlah reverse proxy tepercaya di depan Flask (mis. Nginx/Caddy/IIS yang
    # memegang HTTPS). 0 = tidak ada proxy (default, header X-Forwarded-*
    # diabaikan). Isi 1 jika tepat satu proxy meneruskan X-Forwarded-For/
    # -Proto/-Host. Tanpa ini, di belakang proxy HTTPS: pemeriksaan Origin
    # CSRF menolak semua POST (server mengira dirinya http://) dan pembatas
    # login melihat semua pengguna ber-IP sama. Jangan diisi jika Flask
    # langsung terbuka ke internet (header itu dapat dipalsukan klien).
    TRUST_PROXY_HOPS = int(os.getenv("TRUST_PROXY_HOPS", "0"))

    # Folder file upload di server (database hanya menyimpan path-nya).
    # Dapat diganti lewat UPLOAD_FOLDER di .env.
    UPLOAD_FOLDER = os.getenv("UPLOAD_FOLDER") or str(BASE_DIR / "uploads")

    # Supabase Storage (lihat services/storage.py). Diisi keduanya -> file
    # baru disimpan di bucket Supabase; kosong keduanya -> folder
    # UPLOAD_FOLDER (pengembangan). SUPABASE_SECRET_KEY hanya dipakai di
    # server, tidak pernah dikirim ke browser atau dicatat di log.
    # Bucket produk PUBLIC; bucket bukti pembayaran/penerimaan PRIVATE
    # (dilayani lewat backend dengan pemeriksaan hak akses).
    SUPABASE_URL = (os.getenv("SUPABASE_URL") or "").strip().rstrip("/")
    SUPABASE_SECRET_KEY = (os.getenv("SUPABASE_SECRET_KEY") or "").strip()
    SUPABASE_BUCKET_PRODUK = (os.getenv("SUPABASE_BUCKET_PRODUK") or "produk").strip()
    SUPABASE_BUCKET_PEMBAYARAN = (os.getenv("SUPABASE_BUCKET_PEMBAYARAN") or "bukti-pembayaran").strip()
    SUPABASE_BUCKET_PENERIMAAN = (os.getenv("SUPABASE_BUCKET_PENERIMAAN") or "penerimaan").strip()
    SUPABASE_TIMEOUT = int(os.getenv("SUPABASE_TIMEOUT", "20"))  # detik per request
    STORAGE_BACKEND = tentukan_penyimpanan(
        SWEETIIS_ENV, SUPABASE_URL, SUPABASE_SECRET_KEY, os.getenv("UPLOAD_FOLDER"),
        {"SUPABASE_BUCKET_PRODUK": SUPABASE_BUCKET_PRODUK,
         "SUPABASE_BUCKET_PEMBAYARAN": SUPABASE_BUCKET_PEMBAYARAN,
         "SUPABASE_BUCKET_PENERIMAAN": SUPABASE_BUCKET_PENERIMAAN},
    )

    # Folder website (HTML/CSS/JS/images) yang disajikan Flask dari origin
    # yang sama dengan API. Hanya daftar izin di routes/frontend.py yang
    # dapat diakses; folder backend/ dan database/ tidak pernah dilayani.
    FRONTEND_DIR = os.getenv("FRONTEND_DIR") or str(BASE_DIR.parent)

    # Masa berlaku reservasi pesanan Waiting Payment (lihat services/reservasi.py):
    # tanpa bukti bayar -> sejak pesanan dibuat; bukti ditolak -> sejak penolakan.
    PESANAN_KEDALUWARSA_JAM = int(os.getenv("PESANAN_KEDALUWARSA_JAM", "24"))

    # Checkout wajib memakai tarif pengiriman aktif dengan biaya > 0. Selama
    # belum ada tarif aktif, pesanan baru ditolak (tidak ada ongkir Rp0).
    # Hanya boleh dimatikan untuk pengujian lama di database uji.
    CHECKOUT_WAJIB_TARIF = os.getenv("CHECKOUT_WAJIB_TARIF", "true").strip().lower() not in ("0", "false", "no")

    # Kunci idempotensi checkout (header Idempotency-Key) disimpan sebagai
    # file di server: bertahan saat server restart dan dipakai bersama oleh
    # beberapa proses di server yang sama. Lihat utils/idempotensi.py.
    IDEMPOTENCY_DIR = os.getenv("IDEMPOTENCY_DIR") or str(BASE_DIR / "instance" / "idempotensi")
    IDEMPOTENCY_TTL_JAM = int(os.getenv("IDEMPOTENCY_TTL_JAM", "168"))  # 7 hari

    # Batas ukuran request: file 5 MB + ruang untuk data form lainnya
    MAX_CONTENT_LENGTH = 5 * 1024 * 1024 + 512 * 1024
