"""Server PENGEMBANGAN LOKAL Sweetiis - HANYA untuk database lokal.

Dijalankan lewat backend/jalankan-lokal.ps1 (lihat petunjuk di sana).

Database yang diizinkan:
- sweetiis_dev  : pengembangan lokal (DEFAULT, katalog produk Sweetiis asli)
- sweetiis_test : pengujian, hanya jika dipilih eksplisit
                  (jalankan-lokal.ps1 -Database sweetiis_test)
Database lain, termasuk sweetiis_db (produksi), SELALU ditolak.

Pengaman berlapis (tidak bergantung pada PGOPTIONS):
0. SWEETIIS_ENV wajib kosong atau "development" (lalu diisi "development").
   SWEETIIS_ENV=production atau nilai lain di terminal -> server tidak dijalankan.
   Aplikasi sendiri (config.py/app.py) juga menolak database selain
   sweetiis_dev/sweetiis_test dalam mode development; pemeriksaan di bawah
   adalah lapisan tambahan.
1. DB_NAME di environment wajib sweetiis_dev atau sweetiis_test. Jika kosong,
   diisi sweetiis_dev (mengalahkan backend/.env, karena load_dotenv tidak
   menimpa variabel yang sudah ada). Nilai lain -> server tidak dijalankan.
2. Nama database pada URI aplikasi diperiksa setelah konfigurasi dibaca.
3. SETIAP koneksi baru ke PostgreSQL diperiksa dengan current_database();
   selain database yang dipilih, koneksi ditutup dan request gagal.

Untuk produksi JANGAN memakai file ini; gunakan app.py dengan .env produksi.
"""

import os
import sys

DB_DEV = "sweetiis_dev"
DB_UJI = "sweetiis_test"
DB_DIIZINKAN = (DB_DEV, DB_UJI)


def _tolak(pesan):
    sys.exit(f"[DITOLAK] {pesan}\nServer lokal hanya boleh memakai database "
             f"{DB_DEV} (pengembangan) atau {DB_UJI} (pengujian).")


_mode = os.environ.get("SWEETIIS_ENV")
if _mode not in (None, "", "development"):
    _tolak(f"SWEETIIS_ENV={_mode!r}; server lokal hanya berjalan dalam mode development.")
os.environ["SWEETIIS_ENV"] = "development"

_diminta = os.environ.get("DB_NAME")
if _diminta is None:
    os.environ["DB_NAME"] = DB_DEV
elif _diminta not in DB_DIIZINKAN:
    _tolak(f"DB_NAME={_diminta!r}.")
DB_DIPAKAI = os.environ["DB_NAME"]

from sqlalchemy import event  # noqa: E402

import app as app_module  # noqa: E402  (membuat aplikasi dengan DB_NAME di atas)
from extensions import db  # noqa: E402

app = app_module.app

_uri = app.config["SQLALCHEMY_DATABASE_URI"]
_nama = getattr(_uri, "database", None) or str(_uri).rsplit("/", 1)[-1].split("?")[0]
if _nama != DB_DIPAKAI:
    _tolak(f"URI aplikasi menunjuk database {_nama!r}.")


class BukanDatabaseLokal(RuntimeError):
    pass


with app.app_context():
    @event.listens_for(db.engine, "connect")
    def _cek_koneksi(dbapi_conn, _record):
        cur = dbapi_conn.cursor()
        cur.execute("select current_database()")
        aktual = cur.fetchone()[0]
        cur.close()
        if aktual != DB_DIPAKAI:
            dbapi_conn.close()
            raise BukanDatabaseLokal(f"koneksi ke {aktual} ditolak; hanya {DB_DIPAKAI}")

    db.engine.dispose()  # semua koneksi dibuat ulang lewat pemeriksaan di atas
    try:
        with db.engine.connect() as conn:
            aktual = conn.exec_driver_sql("select current_database()").scalar()
    except BukanDatabaseLokal as exc:
        _tolak(str(exc))
    except Exception as exc:  # PostgreSQL mati, database belum dibuat, password salah, dll.
        sys.exit(f"Tidak dapat terhubung ke database {DB_DIPAKAI}: {type(exc).__name__}. "
                 "Pastikan PostgreSQL berjalan dan database tersebut sudah dibuat.")
    if aktual != DB_DIPAKAI:
        _tolak(f"Database aktif {aktual!r}.")


if __name__ == "__main__":
    # Sama seperti app.py: jangan start jika port 5000 sudah dipakai server lain
    if os.environ.get("WERKZEUG_RUN_MAIN") != "true" and app_module.port_in_use("127.0.0.1", 5000):
        sys.exit("Port 5000 sudah dipakai server lain. Hentikan dulu server tersebut (Ctrl+C), lalu jalankan ulang.")
    print(f" * Database terverifikasi: {DB_DIPAKAI}")
    app.run(host="127.0.0.1", port=5000, debug=app.config["DEBUG"])
