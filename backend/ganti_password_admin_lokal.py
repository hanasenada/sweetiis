"""Ganti password akun Admin LOKAL (admin.lokal@sweetiis.test) di sweetiis_dev.

Cara pakai (PowerShell, dari folder proyek):
    .\\backend\\.venv\\Scripts\\python.exe .\\backend\\ganti_password_admin_lokal.py

Sifat skrip:
- HANYA sweetiis_dev. DB_NAME di environment diisi sweetiis_dev (mengalahkan
  backend/.env karena load_dotenv tidak menimpa variabel yang sudah ada).
  current_database() diperiksa sebelum akun dibaca; selain sweetiis_dev ->
  berhenti tanpa perubahan. sweetiis_db dan sweetiis_test tidak pernah dipakai.
- Password baru diketik interaktif (getpass, tidak tampil di layar), tidak
  dicetak, tidak ditulis ke file, dan tidak ada di skrip ini.
- Hash dibuat dengan utils.security.hash_password (werkzeug scrypt + salt
  acak), fungsi yang sama dengan pendaftaran/login aplikasi. Aturan password
  Admin = utils.validators.validate_admin_password (sama dengan endpoint
  ganti password Admin).
- Hanya kolom password_hash milik SATU baris admin tersebut yang diubah.
  Sidik hash akun Admin lain dan semua Customer dibandingkan sebelum/sesudah.
- Verifikasi: login lewat endpoint asli POST /api/auth/admin/login (in-process,
  test client Flask) memakai password yang baru diketik; yang dicetak hanya
  status HTTP dan peran, lalu session uji di-logout.
- Session Admin ini yang masih login di browser otomatis berakhir, karena
  session menyimpan sidik password_hash (utils.security.sidik_password).
"""

import getpass
import os
import sys
from pathlib import Path

DB_DEV = "sweetiis_dev"
EMAIL = "admin.lokal@sweetiis.test"


def berhenti(pesan):
    sys.exit(f"[BERHENTI] {pesan} Tidak ada yang diubah.")


# ---- Pengaman environment (sebelum aplikasi diimpor) -------------------------
mode = os.environ.get("SWEETIIS_ENV")
if mode not in (None, "", "development"):
    berhenti(f"SWEETIIS_ENV={mode!r}; skrip ini hanya untuk mode development.")
diminta = os.environ.get("DB_NAME")
if diminta not in (None, "", DB_DEV):
    berhenti(f"DB_NAME={diminta!r} di terminal ini; skrip ini hanya untuk {DB_DEV}.")
os.environ["SWEETIIS_ENV"] = "development"
os.environ["DB_NAME"] = DB_DEV
# Folder runtime sama dengan server lokal sweetiis_dev (session uji login di sini)
_runtime = Path(os.environ["LOCALAPPDATA"]) / "sweetiis-dev" / DB_DEV
os.environ["SESSION_DIR"] = str(_runtime / "sessions")
os.environ["IDEMPOTENCY_DIR"] = str(_runtime / "idempotency")
os.environ["UPLOAD_FOLDER"] = str(_runtime / "uploads")

BACKEND = Path(__file__).resolve().parent
sys.path.insert(0, str(BACKEND))
os.chdir(BACKEND)

from sqlalchemy import event, func, select, text  # noqa: E402
from sqlalchemy.engine import make_url  # noqa: E402

from app import create_app  # noqa: E402
from extensions import db  # noqa: E402
from models import Admin  # noqa: E402
from utils.security import hash_password, verify_password  # noqa: E402
from utils.validators import validate_admin_password  # noqa: E402

app = create_app()

_uri = app.config["SQLALCHEMY_DATABASE_URI"]
if make_url(str(_uri)).database != DB_DEV:
    berhenti("URI aplikasi tidak menunjuk sweetiis_dev.")

SIDIK_LAIN = text(
    "SELECT md5(coalesce((SELECT string_agg(admin_id || ':' || password_hash, ',' ORDER BY admin_id)"
    "  FROM admin WHERE admin_id <> :id), '')) || md5(coalesce((SELECT string_agg("
    "  customer_id || ':' || password_hash, ',' ORDER BY customer_id) FROM customer), ''))"
)

with app.app_context():
    @event.listens_for(db.engine, "connect")
    def _cek_koneksi(dbapi_conn, _record):
        cur = dbapi_conn.cursor()
        cur.execute("select current_database()")
        aktual = cur.fetchone()[0]
        cur.close()
        if aktual != DB_DEV:
            dbapi_conn.close()
            raise RuntimeError(f"koneksi ke {aktual} ditolak; hanya {DB_DEV}")

    db.engine.dispose()

    aktual = db.session.execute(text("SELECT current_database()")).scalar_one()
    if aktual != DB_DEV:
        berhenti(f"Terhubung ke {aktual!r}, bukan {DB_DEV}.")
    print(f"Database   : {aktual}")

    cocok = db.session.scalars(select(Admin).where(func.lower(Admin.email) == EMAIL)).all()
    if len(cocok) != 1:
        berhenti(f"Akun Admin {EMAIL} ditemukan {len(cocok)} kali (harus tepat 1).")
    admin = cocok[0]
    admin_id = admin.admin_id
    print(f"Akun Admin : {admin.email} (admin_id {admin_id})")
    print("Aturan     : minimal 12 karakter, memuat huruf dan angka, tidak memuat nama email.")
    sidik_awal = db.session.execute(SIDIK_LAIN, {"id": admin_id}).scalar_one()
    db.session.rollback()  # tidak menahan transaksi selama mengetik password

    baru = getpass.getpass("Password baru (tidak tampil): ")
    ulang = getpass.getpass("Ulangi password baru      : ")
    if baru != ulang:
        berhenti("Kedua isian password tidak sama.")
    del ulang
    pesan = validate_admin_password(baru, EMAIL)
    if pesan:
        berhenti(pesan)

    if input("Simpan password baru untuk akun ini? (ya/tidak): ").strip().lower() not in ("ya", "y"):
        berhenti("Dibatalkan.")

    # ---- Ubah satu baris, satu transaksi ------------------------------------
    admin = db.session.execute(
        select(Admin).where(Admin.admin_id == admin_id).with_for_update()
    ).scalar_one()
    if verify_password(admin.password_hash, baru):
        db.session.rollback()
        berhenti("Password baru sama dengan password saat ini.")
    admin.password_hash = hash_password(baru)
    db.session.flush()
    if not verify_password(admin.password_hash, baru):
        db.session.rollback()
        berhenti("Hash baru gagal diverifikasi.")
    db.session.commit()
    print("Tersimpan  : password_hash diperbarui (scrypt). Password tidak disimpan di mana pun.")

    sidik_akhir = db.session.execute(SIDIK_LAIN, {"id": admin_id}).scalar_one()
    db.session.rollback()
    print("Akun lain  :", "tidak berubah" if sidik_akhir == sidik_awal else "BERUBAH - periksa!")

# ---- Verifikasi login lewat endpoint asli -----------------------------------
klien = app.test_client()
res = klien.post("/api/auth/admin/login", json={"email": EMAIL, "password": baru})
del baru
data = (res.get_json(silent=True) or {}).get("data") or {}
me = (klien.get("/api/auth/me").get_json(silent=True) or {}).get("data") or {}
print(f"Uji login  : HTTP {res.status_code}, peran={me.get('role')}, "
      f"email={(me.get('user') or {}).get('email')}")
token = data.get("csrf_token")
if token:
    klien.post("/api/auth/logout", headers={"X-CSRF-Token": token, "Origin": "http://localhost"})
if res.status_code != 200 or me.get("role") != "admin":
    sys.exit("[PERHATIAN] Password tersimpan, tetapi uji login tidak berhasil. Laporkan pesan ini.")
print("Selesai    : login Admin dengan password baru BERHASIL.")
