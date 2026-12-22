"""Titik masuk backend Sweetiis.

Menjalankan server (dari folder C:\\Users\\ASUS\\sweetiis):
    .\\backend\\.venv\\Scripts\\python.exe .\\backend\\app.py

Perintah terminal tambahan: lihat commands.py.

PENTING: tabel sweetiis_db sudah ada. Aplikasi ini tidak pernah
memanggil db.create_all().

Lingkungan (lihat config.py): tanpa SWEETIIS_ENV aplikasi berjalan dalam mode
development dan HANYA menerima database sweetiis_dev (pengembangan) atau
sweetiis_test (pengujian, dipilih eksplisit). Dengan backend/.env yang berisi
DB_NAME=sweetiis_db, perintah di atas menolak start. Untuk pengembangan lokal
gunakan backend\\jalankan-lokal.ps1; untuk produksi set SWEETIIS_ENV=production
secara eksplisit.
"""

import os
import socket
import sys

from cachelib.file import FileSystemCache
from flask import Flask, request
from werkzeug.middleware.proxy_fix import ProxyFix
from sqlalchemy import event
from sqlalchemy.engine import make_url
from sqlalchemy.exc import SQLAlchemyError
from werkzeug.exceptions import HTTPException

from commands import register_commands

try:
    from config import Config, periksa_lingkungan
except RuntimeError as _exc:  # KonfigurasiDitolak, SECRET_KEY kosong, dll.
    if __name__ == "__main__":
        # Pesan singkat tanpa traceback; tidak memuat password/connection string
        sys.exit(f"[DITOLAK] {_exc}")
    raise

from extensions import db
from routes import register_blueprints
from utils.csrf import init_csrf
from utils.rate_limit import RateLimiter
from utils.session_store import SweetiisSessionInterface
from utils.responses import ApiError, error

# Pesan HTTP umum dalam Bahasa Indonesia
_HTTP_MESSAGES = {
    400: "Request tidak valid.",
    401: "Silakan login terlebih dahulu.",
    403: "Anda tidak memiliki akses ke fitur ini.",
    404: "Data atau halaman tidak ditemukan.",
    405: "Metode request tidak diizinkan.",
    413: "Ukuran file melebihi batas 5 MB.",
    415: "Format request tidak didukung.",
    429: "Terlalu banyak percobaan. Coba lagi nanti.",
}


def register_error_handlers(app):
    @app.errorhandler(ApiError)
    def handle_api_error(exc):
        return error(exc.message, exc.status, exc.errors, exc.headers)

    @app.errorhandler(HTTPException)
    def handle_http_error(exc):
        return error(_HTTP_MESSAGES.get(exc.code, exc.description), exc.code)

    @app.errorhandler(SQLAlchemyError)
    def handle_db_error(exc):
        db.session.rollback()
        original = getattr(exc, "orig", None) or exc
        # Detail asli hanya di terminal; tidak memuat password/connection string
        app.logger.error(
            "Database error pada %s %s: %s: %s",
            request.method, request.path, type(original).__name__,
            str(original).strip().splitlines()[0] if str(original).strip() else "",
        )
        return error("Terjadi kesalahan database. Silakan coba lagi.", 500)

    @app.errorhandler(Exception)
    def handle_unexpected(exc):
        db.session.rollback()
        app.logger.exception("Error tidak terduga pada %s %s", request.method, request.path)
        return error("Terjadi kesalahan pada server.", 500)


class DatabaseTidakDiizinkan(RuntimeError):
    """Koneksi PostgreSQL ke database yang tidak diizinkan untuk lingkungan ini."""


def pasang_pengaman_database(app):
    """Pengaman database untuk SEMUA jalur: server, perintah flask, dan kode
    yang mengimpor aplikasi.

    1. Lingkungan, nama database pada URI, dan debug diperiksa ulang dengan
       aturan config.periksa_lingkungan (juga jika create_app dipanggil
       dengan config_class lain). Gagal -> KonfigurasiDitolak, tanpa koneksi.
    2. Setiap koneksi BARU ke PostgreSQL diperiksa dengan current_database();
       selain database yang diizinkan, koneksi ditutup dan dianggap gagal.
    """
    lingkungan = app.config.get("SWEETIIS_ENV") or "development"
    diizinkan = make_url(app.config["SQLALCHEMY_DATABASE_URI"]).database
    periksa_lingkungan(lingkungan, diizinkan, bool(app.config.get("DEBUG")))

    with app.app_context():
        engine = db.engine  # membuat engine tidak membuka koneksi

    @event.listens_for(engine, "connect")
    def _cek_database(dbapi_conn, _record):
        cur = dbapi_conn.cursor()
        try:
            cur.execute("SELECT current_database()")
            aktual = cur.fetchone()[0]
        finally:
            cur.close()
        if aktual != diizinkan:
            dbapi_conn.close()
            raise DatabaseTidakDiizinkan(
                f"Koneksi ke database {aktual!r} ditolak: lingkungan {lingkungan} "
                f"hanya mengizinkan {diizinkan!r}."
            )
        dbapi_conn.rollback()  # tidak meninggalkan transaksi terbuka dari pemeriksaan ini

    app.extensions["sweetiis_database"] = {"lingkungan": lingkungan, "database": diizinkan}


def create_app(config_class=Config):
    app = Flask(__name__)
    app.config.from_object(config_class)

    db.init_app(app)
    # Dipasang sebelum apa pun memakai database (lihat docstring di atas)
    pasang_pengaman_database(app)

    # Di belakang reverse proxy tepercaya: ambil skema (https), host, dan IP
    # asli dari header X-Forwarded-* (lihat TRUST_PROXY_HOPS di config.py).
    hops = app.config.get("TRUST_PROXY_HOPS", 0)
    if hops > 0:
        app.wsgi_app = ProxyFix(app.wsgi_app, x_for=hops, x_proto=hops, x_host=hops)

    # Session di sisi server, disimpan sebagai file di SESSION_FILE_DIR.
    # threshold=0: tidak ada batas jumlah session (default cachelib 500
    # akan menghapus session secara acak saat batas terlampaui).
    app.config["SESSION_CACHELIB"] = FileSystemCache(
        app.config["SESSION_FILE_DIR"], threshold=0, mode=0o600
    )
    # Sama dengan Session(app) untuk SESSION_TYPE "cachelib", tetapi masa
    # berlaku cookie dan data session mengikuti peran (utils/session_store.py)
    app.session_interface = SweetiisSessionInterface(
        app,
        client=app.config["SESSION_CACHELIB"],
        key_prefix=app.config["SESSION_KEY_PREFIX"],
        use_signer=False,
        permanent=True,
        sid_length=32,
        serialization_format="msgpack",
    )

    app.extensions["sweetiis_login_limiter"] = RateLimiter(
        app.config["LOGIN_RATE_LIMIT"], app.config["LOGIN_RATE_WINDOW"]
    )
    app.extensions["sweetiis_password_limiter"] = RateLimiter(
        app.config["PASSWORD_CHANGE_LIMIT"], app.config["PASSWORD_CHANGE_WINDOW"]
    )

    # Mendaftarkan model ke SQLAlchemy (hanya pemetaan, tidak membuat tabel)
    import models  # noqa: F401

    init_csrf(app)  # Origin/Referer, token CSRF, CORS origin tepercaya
    register_blueprints(app)
    register_error_handlers(app)
    register_commands(app)
    return app


app = create_app()


def port_in_use(host, port):
    """True jika sudah ada server lain yang menerima koneksi di host:port."""
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        sock.settimeout(0.5)
        return sock.connect_ex((host, port)) == 0


if __name__ == "__main__":
    # Di Windows, beberapa server Flask bisa bind ke port yang sama tanpa
    # error, sehingga server lama (dengan konfigurasi lama) ikut melayani
    # request. Karena itu server menolak start jika port sudah dipakai.
    # WERKZEUG_RUN_MAIN bernilai "true" pada proses anak reloader; proses
    # itu tidak perlu dicek ulang.
    if os.environ.get("WERKZEUG_RUN_MAIN") != "true" and port_in_use("127.0.0.1", 5000):
        sys.exit(
            "Port 5000 sudah dipakai server lain (kemungkinan Flask lama "
            "yang masih berjalan). Hentikan dulu dengan Ctrl+C di terminal "
            "tersebut, lalu jalankan ulang."
        )

    app.run(
        host="127.0.0.1",
        port=5000,
        debug=app.config["DEBUG"]
    )
