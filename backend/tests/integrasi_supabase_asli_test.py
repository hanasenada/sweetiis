"""Uji integrasi dengan Supabase Storage ASLI + database sweetiis_test.

TIDAK ikut `unittest discover`. Jalankan eksplisit dari folder backend:

    .\\.venv\\Scripts\\python.exe -m unittest tests.integrasi_supabase_asli_test -v

Syarat: file backend/.env.supabase-uji (diabaikan Git) berisi SUPABASE_URL dan
SUPABASE_SECRET_KEY. Nilai key tidak pernah dicetak.

Urutan pengaman:
1. Pemeriksaan awal (TANPA menulis apa pun): URL sama dengan Project URL yang
   dikonfirmasi, key diterima, ketiga bucket ada, produk PUBLIC, dua bucket
   bukti PRIVATE. Gagal -> seluruh uji berhenti; bucket tidak dibuat/diubah.
2. Database: hanya sweetiis_test (current_database() diperiksa). Satu koneksi,
   transaksi luar di-ROLLBACK; commit aplikasi = SAVEPOINT; koneksi baru dan
   commit transaksi luar ditolak/dicatat.
3. Objek: bagian acak nama file diganti kode sesi uji (format tetap 16 hex).
   Setiap objek yang dibuat dicatat. Penghapusan HANYA boleh untuk objek yang
   dibuat sesi ini; upaya menghapus objek lain digagalkan sebelum dikirim.
4. Akhir: sisa objek sesi dihapus, lalu isi ketiga bucket dibandingkan dengan
   isi sebelum uji (harus identik) dan tidak boleh ada nama berkode sesi.
"""

import io
import os
import secrets as _secrets
import shutil
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock
from urllib import error as urlerror, request as urlrequest

BACKEND = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(BACKEND))

URL_DIKONFIRMASI = "https://sdhffbuqpypispmubena.supabase.co"
BUCKET = {"produk": "produk", "pembayaran": "bukti-pembayaran", "penerimaan": "penerimaan"}
DB_UJI = "sweetiis_test"
FILE_KREDENSIAL = BACKEND / ".env.supabase-uji"

if not FILE_KREDENSIAL.is_file():
    raise unittest.SkipTest("backend/.env.supabase-uji belum ada.")

from dotenv import dotenv_values  # noqa: E402

_kred = dotenv_values(FILE_KREDENSIAL)
_url = (_kred.get("SUPABASE_URL") or "").strip().rstrip("/")
_key = (_kred.get("SUPABASE_SECRET_KEY") or "").strip()
if _url != URL_DIKONFIRMASI:
    raise RuntimeError("BERHENTI: SUPABASE_URL di .env.supabase-uji bukan Project URL yang dikonfirmasi.")
if not _key:
    raise RuntimeError("BERHENTI: SUPABASE_SECRET_KEY kosong.")

SESI = _secrets.token_hex(4)          # 8 hex: penanda objek uji sesi ini
_TMP = Path(tempfile.mkdtemp(prefix="sweetiis-supabase-asli-"))

os.environ.update({
    "SWEETIIS_ENV": "development",
    "DB_NAME": DB_UJI,
    "FLASK_DEBUG": "false",
    "SUPABASE_URL": _url,
    "SUPABASE_SECRET_KEY": _key,
    "SUPABASE_BUCKET_PRODUK": BUCKET["produk"],
    "SUPABASE_BUCKET_PEMBAYARAN": BUCKET["pembayaran"],
    "SUPABASE_BUCKET_PENERIMAAN": BUCKET["penerimaan"],
    "SUPABASE_TIMEOUT": "30",
    "UPLOAD_FOLDER": str(_TMP / "uploads"),
    "SESSION_DIR": str(_TMP / "sessions"),
    "IDEMPOTENCY_DIR": str(_TMP / "idem"),
    "PESANAN_KEDALUWARSA_JAM": str(24 * 365 * 50),  # hanya di proses ini (data tidak diubah)
})
del _key

import json  # noqa: E402

from PIL import Image  # noqa: E402
from sqlalchemy import event, text  # noqa: E402
from sqlalchemy.orm import scoped_session, sessionmaker  # noqa: E402

import app as app_module  # noqa: E402
from extensions import db  # noqa: E402
from models import Admin, Customer  # noqa: E402
from services import bukti_penerimaan as svc_terima  # noqa: E402
from services import pembayaran as svc_bayar  # noqa: E402
from services import storage  # noqa: E402
from services import upload as svc_upload  # noqa: E402
from services.upload import save_image as save_image_asli  # noqa: E402
from utils.security import ROLE_ADMIN, ROLE_CUSTOMER, login_user  # noqa: E402

app = app_module.app
assert app.config["STORAGE_BACKEND"] == "supabase"

S = {"conn": None, "commit_luar": 0, "koneksi_baru": 0, "dibuat": [], "dihapus": [],
     "isi_awal": {}, "laporan": {}}
HITUNGAN = ("SELECT (SELECT count(*) FROM pesanan), (SELECT count(*) FROM pembayaran), "
            "(SELECT count(*) FROM bukti_penerimaan), (SELECT count(*) FROM riwayat_status_pesanan), "
            "(SELECT md5(string_agg(produk_id || ':' || coalesce(gambar_produk,''), ',' ORDER BY produk_id)) FROM produk)")


# ---------------------------------------------------------------------
# Pembungkus storage: catat objek sesi, tolak penghapusan objek lain
# ---------------------------------------------------------------------

_simpan_asli, _hapus_asli = storage._sb_simpan, storage._sb_hapus
_hitung = {"n": 0}


def _token_uji(_n=8):
    _hitung["n"] += 1
    return f"{SESI}{_hitung['n']:08x}"   # 16 hex, format nama sama dengan aslinya


def _simpan_tercatat(subfolder, nama, data, mime):
    assert SESI in nama, "nama objek uji wajib memuat kode sesi"
    _simpan_asli(subfolder, nama, data, mime)
    S["dibuat"].append((subfolder, nama))


def _hapus_terjaga(subfolder, nama):
    if (subfolder, nama) not in S["dibuat"]:
        raise AssertionError(f"DITOLAK: menghapus objek yang bukan milik sesi uji ({subfolder}/{nama}).")
    ok = _hapus_asli(subfolder, nama)
    if ok:
        S["dihapus"].append((subfolder, nama))
    return ok


def _isi_bucket():
    with app.app_context():
        return {sub: set(storage.daftar_objek(sub)) for sub in BUCKET}


# ---------------------------------------------------------------------
# Pemeriksaan awal (tanpa menulis)
# ---------------------------------------------------------------------

def _api(method, path, key=True, data=None, headers=None):
    h = dict(headers or {})
    if key:
        k = app.config["SUPABASE_SECRET_KEY"]
        h.update({"apikey": k, "Authorization": f"Bearer {k}"})
    req = urlrequest.Request(_url + path, data=data, method=method, headers=h)
    try:
        with urlrequest.urlopen(req, timeout=30) as r:
            return r.status, r.read()
    except urlerror.HTTPError as exc:
        return exc.code, exc.read()


def pemeriksaan_awal():
    status, body = _api("GET", "/storage/v1/bucket")
    if status != 200:
        raise RuntimeError(f"BERHENTI: secret key ditolak atau daftar bucket gagal (HTTP {status}).")
    ada = {b["name"]: b for b in json.loads(body)}
    hasil = {}
    for sub, nama in BUCKET.items():
        if nama not in ada:
            raise RuntimeError(f"BERHENTI: bucket {nama!r} tidak ada. Bucket tidak dibuat otomatis.")
        b = ada[nama]
        harus_public = sub == "produk"
        if bool(b.get("public")) != harus_public:
            raise RuntimeError(f"BERHENTI: bucket {nama!r} public={b.get('public')} "
                               f"(seharusnya {harus_public}). Bucket tidak diubah.")
        hasil[nama] = {"public": b.get("public"), "file_size_limit": b.get("file_size_limit"),
                       "allowed_mime_types": b.get("allowed_mime_types")}
    S["laporan"]["bucket"] = hasil
    return hasil


def _tolak_koneksi_baru(*_a):
    S["koneksi_baru"] += 1
    raise RuntimeError("Koneksi database baru ditolak selama uji.")


def setUpModule():
    pemeriksaan_awal()                       # 1. tanpa menulis apa pun
    S["isi_awal"] = _isi_bucket()            # isi bucket sebelum uji
    with app.app_context():                  # 2. database
        engine = db.engine
        conn = engine.connect()
        nama = conn.execute(text("SELECT current_database()")).scalar()
        if nama != DB_UJI:
            conn.close()
            raise RuntimeError(f"BERHENTI: terhubung ke {nama!r}, bukan {DB_UJI}.")
        conn.rollback()
        S["luar"] = conn.begin()
        S["db_awal"] = tuple(conn.execute(text(HITUNGAN)).one())
        event.listen(conn, "commit", lambda _c: S.__setitem__("commit_luar", S["commit_luar"] + 1))
        event.listen(engine, "connect", _tolak_koneksi_baru)
        S.update(conn=conn, engine=engine, nama_db=nama)
    db.session = scoped_session(sessionmaker(bind=conn, join_transaction_mode="create_savepoint"))
    # 3. objek uji
    S["patch"] = [mock.patch.object(svc_upload.secrets, "token_hex", _token_uji),
                  mock.patch.object(storage, "_sb_simpan", _simpan_tercatat),
                  mock.patch.object(storage, "_sb_hapus", _hapus_terjaga)]
    for p in S["patch"]:
        p.start()


def tearDownModule():
    for p in S.get("patch", []):
        p.stop()
    if S.get("conn") is not None:
        db.session.remove()
        S["luar"].rollback()
        S["db_akhir"] = tuple(S["conn"].execute(text(HITUNGAN)).one())
        S["conn"].rollback()
        S["conn"].close()
        event.remove(S["engine"], "connect", _tolak_koneksi_baru)
    # 4. bersihkan sisa objek sesi (hanya yang dibuat sesi ini)
    gagal_hapus = []
    with app.app_context():
        for sub, nama in S["dibuat"]:
            if (sub, nama) not in S["dihapus"] and not _hapus_asli(sub, nama):
                gagal_hapus.append(f"{BUCKET[sub]}/{nama}")
    akhir = _isi_bucket() if S["isi_awal"] else {}
    sisa_sesi = sorted(f"{BUCKET[s]}/{n}" for s, ns in akhir.items() for n in ns if SESI in n)
    lama_sama = all(akhir.get(s) == S["isi_awal"].get(s) for s in BUCKET) if S["isi_awal"] else None
    shutil.rmtree(_TMP, ignore_errors=True)
    print("\n[ringkasan]",
          json.dumps({
              "database": S.get("nama_db"), "commit_transaksi_luar": S["commit_luar"],
              "koneksi_baru_ditolak": S["koneksi_baru"],
              "data_db_sama_setelah_rollback": S.get("db_awal") == S.get("db_akhir"),
              "bucket": S["laporan"].get("bucket"),
              "objek_awal_per_bucket": {BUCKET[s]: len(v) for s, v in S["isi_awal"].items()},
              "objek_uji_dibuat": len(S["dibuat"]), "gagal_dihapus": gagal_hapus,
              "objek_sesi_tersisa": sisa_sesi, "isi_bucket_sama_dengan_sebelum_uji": lama_sama,
              "folder_sementara_terhapus": not _TMP.exists(),
              "url_publik_setelah_hapus": {k: v for k, v in S["laporan"].items() if k.startswith("publik_")}},
             ensure_ascii=False, indent=1))
    assert S["commit_luar"] == 0
    assert S.get("db_awal") == S.get("db_akhir")
    assert not sisa_sesi and not gagal_hapus and lama_sama


@app.get("/__uji/masuk/<peran>/<int:uid>")
def _uji_masuk(peran, uid):
    model = Admin if peran == "admin" else Customer
    login_user(ROLE_ADMIN if peran == "admin" else ROLE_CUSTOMER, db.session.get(model, uid))
    return "ok"


def png(warna):
    """PNG 24x18 berpola (bukan satu warna rata), supaya perbandingan piksel
    dapat membedakan gambar yang tertukar, tergeser, atau terpotong."""
    r0, g0, b0 = warna
    gambar = Image.new("RGB", (24, 18))
    gambar.putdata([((r0 + x * 9) % 256, (g0 + y * 13) % 256, (b0 + x * y) % 256)
                    for y in range(18) for x in range(24)])
    buf = io.BytesIO()
    gambar.save(buf, "PNG")
    return buf.getvalue()


def periksa_gambar(tc, tersimpan, asli):
    """Bandingkan file hasil upload dengan gambar asli SESUAI alur aplikasi.

    Aplikasi meng-encode ulang setiap gambar tanpa metadata
    (services/upload.py: strip_metadata), jadi byte yang tersimpan BUKAN byte
    kiriman. Pemeriksaan:
    1. byte tersimpan == strip_metadata(asli, "image/png") (alur aplikasi);
    2. gambar tersimpan dapat didekode utuh sebagai PNG (gambar rusak gagal);
    3. dimensi dan nilai setiap piksel setelah didekode sama dengan gambar
       asli (gambar berbeda/tertukar gagal), bukan byte kompresinya.
    """
    tc.assertIsNotNone(tersimpan, "file tidak ditemukan")
    tc.assertIsInstance(tersimpan, bytes)
    harapan, _ = svc_upload.strip_metadata(asli, "image/png")
    tc.assertEqual(tersimpan, harapan, "byte tidak sama dengan hasil strip_metadata")
    try:
        with Image.open(io.BytesIO(tersimpan), formats=["PNG"]) as hasil, \
                Image.open(io.BytesIO(asli), formats=["PNG"]) as sumber:
            hasil.load()
            sumber.load()
            tc.assertEqual(hasil.size, sumber.size, "dimensi berbeda")
            tc.assertEqual(hasil.convert("RGB").tobytes(), sumber.convert("RGB").tobytes(),
                           "nilai piksel berbeda")
    except (OSError, SyntaxError, ValueError) as exc:  # PIL: file rusak/terpotong
        tc.fail(f"gambar tersimpan tidak dapat didekode: {exc}")


def buka_tanpa_key(url):
    try:
        with urlrequest.urlopen(url, timeout=30) as r:
            return r.status, r.read()
    except urlerror.HTTPError as exc:
        return exc.code, exc.read()


class Dasar(unittest.TestCase):
    def setUp(self):
        self.sp = S["conn"].begin_nested()

    def tearDown(self):
        db.session.remove()
        self.sp.rollback()

    def nilai(self, sql, **p):
        return db.session.execute(text(sql), p).scalar()

    def satu(self, sql, **p):
        return db.session.execute(text(sql), p).first()

    def klien(self, peran=None, uid=None):
        c = app.test_client()
        if peran:
            self.assertEqual(c.get(f"/__uji/masuk/{peran}/{uid}").status_code, 200)
            c.token = c.get("/api/auth/csrf-token").get_json()["data"]["csrf_token"]
        return c

    def kirim(self, c, url, field, data, form=None, kunci=None, method="POST"):
        headers = {"X-CSRF-Token": c.token, "Origin": "http://localhost"}
        if kunci:
            headers["Idempotency-Key"] = kunci
        isi = dict(form or {})
        if data is not None:
            isi[field] = (io.BytesIO(data), "uji.png", "image/png")
        r = c.open(url, method=method, data=isi, headers=headers, content_type="multipart/form-data")
        db.session.remove()
        return r

    def ada_di_bucket(self, sub, nama):
        with app.app_context():
            return storage.baca(sub, nama)

    def admin_id(self):
        return self.nilai("SELECT min(admin_id) FROM admin")

    def lain(self, cid):
        return self.nilai("SELECT min(customer_id) FROM customer WHERE customer_id <> :c", c=cid)


# ---------------------------------------------------------------------
class UjiAwal(unittest.TestCase):
    def test_bucket_dan_key(self):
        hasil = S["laporan"]["bucket"]
        self.assertTrue(hasil["produk"]["public"])
        self.assertFalse(hasil["bukti-pembayaran"]["public"])
        self.assertFalse(hasil["penerimaan"]["public"])

    def test_database_sweetiis_test(self):
        self.assertEqual(S["nama_db"], DB_UJI)


class UjiProduk(Dasar):
    def _produk(self):
        # Hanya produk dengan foto bawaan images/ atau tanpa foto: penggantian
        # tidak pernah menyentuh objek lama di bucket.
        return self.satu("SELECT produk_id, gambar_produk FROM produk WHERE gambar_produk IS NULL "
                         "OR gambar_produk LIKE 'images/%' ORDER BY produk_id LIMIT 1")

    def test_tambah_ganti_hapus_foto_dan_akses_publik(self):
        pid, lama = self._produk()
        c = self.klien("admin", self.admin_id())
        # Tambah
        data1 = png((200, 30, 30))
        r = self.kirim(c, f"/api/admin/produk/{pid}/gambar", "gambar", data1)
        self.assertEqual(r.status_code, 200, r.get_json())
        path1 = self.nilai("SELECT gambar_produk FROM produk WHERE produk_id = :p", p=pid)
        nama1 = path1.split("/")[-1]
        self.assertIn(SESI, nama1)
        periksa_gambar(self, self.ada_di_bucket("produk", nama1), data1)    # tersimpan & terbaca (key)
        # Redirect ke URL publik diperiksa, tetapi URL publik foto pertama
        # TIDAK dibuka: foto ini akan dihapus, jadi jangan sampai masuk cache CDN.
        g = app.test_client().get("/" + path1)
        self.assertEqual(g.status_code, 302)
        self.assertEqual(g.headers["Location"], f"{_url}/storage/v1/object/public/produk/{nama1}")
        # Ganti: objek pertama (milik sesi) dihapus SETELAH commit
        data2 = png((30, 200, 30))
        r = self.kirim(c, f"/api/admin/produk/{pid}/gambar", "gambar", data2)
        self.assertEqual(r.status_code, 200)
        path2 = self.nilai("SELECT gambar_produk FROM produk WHERE produk_id = :p", p=pid)
        nama2 = path2.split("/")[-1]
        self.assertIn(SESI, nama2)
        self.assertNotEqual(nama1, nama2)
        periksa_gambar(self, self.ada_di_bucket("produk", nama2), data2)
        # Bukti foto pertama terhapus: baca dengan Secret Key + daftar objek Storage
        self.assertIsNone(self.ada_di_bucket("produk", nama1))
        with app.app_context():
            daftar = set(storage.daftar_objek("produk"))
        self.assertNotIn(nama1, daftar)
        self.assertIn(nama2, daftar)
        # URL publik setelah dihapus: 200 (cache CDN) atau 400 sama-sama diterima
        s1 = buka_tanpa_key(f"{_url}/storage/v1/object/public/produk/{nama1}")[0]
        self.assertIn(s1, (200, 400))
        S["laporan"]["publik_foto1_setelah_hapus"] = s1
        # Akses PUBLIK dibuktikan pada foto kedua, sebelum foto itu dihapus
        g = app.test_client().get("/" + path2)
        self.assertEqual(g.status_code, 302)
        self.assertEqual(g.headers["Location"], f"{_url}/storage/v1/object/public/produk/{nama2}")
        status, isi = buka_tanpa_key(g.headers["Location"])                  # PUBLIC tanpa key
        self.assertEqual(status, 200)
        periksa_gambar(self, isi, data2)
        # Hapus foto
        r = self.kirim(c, f"/api/admin/produk/{pid}/gambar", None, None, method="DELETE")
        self.assertEqual(r.status_code, 200)
        self.assertIsNone(self.nilai("SELECT gambar_produk FROM produk WHERE produk_id = :p", p=pid))
        self.assertIsNone(self.ada_di_bucket("produk", nama2))
        with app.app_context():
            self.assertNotIn(nama2, set(storage.daftar_objek("produk")))
        s2 = buka_tanpa_key(f"{_url}/storage/v1/object/public/produk/{nama2}")[0]
        self.assertIn(s2, (200, 400))                                       # 200 = cache CDN
        S["laporan"]["publik_foto2_setelah_hapus"] = s2
        # Foto lama (images/... atau kosong) bukan objek bucket: tidak pernah dihapus
        self.assertTrue(lama is None or lama.startswith("images/"))

    def test_foto_bawaan_tetap_tampil(self):
        semua = db.session.execute(text("SELECT DISTINCT gambar_produk FROM produk "
                                        "WHERE gambar_produk LIKE 'images/%' ORDER BY 1")).scalars().all()
        ada = [p for p in semua if (Path(app.config["FRONTEND_DIR"]) / p).is_file()]
        if not ada:
            self.skipTest("tidak ada foto bawaan yang filenya ada di repo")
        path = ada[0]
        r = app.test_client().get("/" + path.replace(" ", "%20"))
        self.assertEqual(r.status_code, 200)
        r.close()


class UjiBuktiPembayaran(Dasar):
    def _pesanan(self):
        return self.satu(
            "SELECT p.pesanan_id, p.customer_id FROM pesanan p WHERE p.status_pesanan = 'Waiting Payment' "
            "AND NOT EXISTS (SELECT 1 FROM pembayaran b WHERE b.pesanan_id = p.pesanan_id) "
            "ORDER BY p.pesanan_id DESC LIMIT 1")

    def test_upload_baca_hak_akses_privat(self):
        oid, cid = self._pesanan()
        c = self.klien("customer", cid)
        data = png((10, 10, 200))
        r = self.kirim(c, f"/api/pembayaran/upload/{oid}", "bukti", data, form={"metode_pembayaran": "QRIS"})
        self.assertEqual(r.status_code, 201, r.get_json())
        bid = r.get_json()["data"]["pembayaran_id"]
        path = self.nilai("SELECT bukti_pembayaran FROM pembayaran WHERE pembayaran_id = :b", b=bid)
        nama = path.split("/")[-1]
        self.assertIn(SESI, nama)
        periksa_gambar(self, self.ada_di_bucket("pembayaran", nama), data)
        # PRIVATE: tidak terbuka tanpa key
        self.assertEqual(buka_tanpa_key(f"{_url}/storage/v1/object/public/bukti-pembayaran/{nama}")[0], 400)
        self.assertIn(buka_tanpa_key(f"{_url}/storage/v1/object/bukti-pembayaran/{nama}")[0], (400, 401, 403))
        self.assertIn(buka_tanpa_key(f"{_url}/storage/v1/object/authenticated/bukti-pembayaran/{nama}")[0],
                      (400, 401, 403))
        # Lewat backend
        g = c.get(f"/api/pembayaran/{bid}/bukti")
        self.assertEqual(g.status_code, 200)
        periksa_gambar(self, g.data, data)
        self.assertEqual(g.headers["Cache-Control"], "private, no-store")
        self.assertNotIn(_url, json.dumps(dict(g.headers)))
        self.assertEqual(app.test_client().get(f"/api/pembayaran/{bid}/bukti").status_code, 401)
        self.assertEqual(self.klien("customer", self.lain(cid)).get(f"/api/pembayaran/{bid}/bukti").status_code, 404)
        a = self.klien("admin", self.admin_id()).get(f"/api/admin/pembayaran/{bid}/bukti")
        self.assertEqual(a.status_code, 200)
        periksa_gambar(self, a.data, data)

    def test_database_gagal_objek_baru_dihapus_dari_bucket(self):
        oid, cid = self._pesanan()
        n0 = len(S["dibuat"])
        def save_rusak(*a, **k):
            return {**save_image_asli(*a, **k), "mime_type": "image/gif"}  # langgar CHECK asli
        with mock.patch.object(svc_bayar, "save_image", save_rusak):
            r = self.kirim(self.klien("customer", cid), f"/api/pembayaran/upload/{oid}", "bukti",
                           png((1, 2, 3)), form={"metode_pembayaran": "QRIS"})
        self.assertEqual(r.status_code, 500)
        self.assertEqual(len(S["dibuat"]), n0 + 1)
        sub, nama = S["dibuat"][-1]
        self.assertIn((sub, nama), S["dihapus"])
        self.assertIsNone(self.ada_di_bucket(sub, nama))
        self.assertEqual(self.nilai("SELECT count(*) FROM pembayaran WHERE pesanan_id = :o", o=oid), 0)

    def test_idempotency_tidak_membuat_objek_kedua(self):
        oid, cid = self._pesanan()
        c = self.klien("customer", cid)
        kunci, data, n0 = "1b4e28ba-2fa1-41d2-883f-0016d3cca427", png((7, 70, 140)), len(S["dibuat"])
        r1 = self.kirim(c, f"/api/pembayaran/upload/{oid}", "bukti", data, form={"metode_pembayaran": "QRIS"}, kunci=kunci)
        r2 = self.kirim(c, f"/api/pembayaran/upload/{oid}", "bukti", data, form={"metode_pembayaran": "QRIS"}, kunci=kunci)
        self.assertEqual((r1.status_code, r2.status_code), (201, 200))
        self.assertEqual(len(S["dibuat"]), n0 + 1)


class UjiBuktiPenerimaan(Dasar):
    def _pesanan(self):
        return self.satu(
            "SELECT p.pesanan_id, p.customer_id FROM pesanan p JOIN pengiriman k USING (pesanan_id) "
            "WHERE p.status_pesanan = 'Shipped' AND k.status_pengiriman = 'Shipped' AND coalesce("
            "(SELECT t.status_bukti FROM bukti_penerimaan t WHERE t.pesanan_id = p.pesanan_id "
            " ORDER BY t.bukti_penerimaan_id DESC LIMIT 1), 'Rejected') = 'Rejected' "
            "ORDER BY p.pesanan_id DESC LIMIT 1")

    def test_upload_baca_hak_akses_privat(self):
        oid, cid = self._pesanan()
        c = self.klien("customer", cid)
        data = png((140, 70, 7))
        r = self.kirim(c, f"/api/bukti-penerimaan/upload/{oid}", "bukti", data)
        self.assertEqual(r.status_code, 201, r.get_json())
        bid = r.get_json()["data"]["bukti_penerimaan_id"]
        nama = self.nilai("SELECT path_bukti FROM bukti_penerimaan WHERE bukti_penerimaan_id = :b",
                          b=bid).split("/")[-1]
        self.assertIn(SESI, nama)
        periksa_gambar(self, self.ada_di_bucket("penerimaan", nama), data)
        self.assertEqual(buka_tanpa_key(f"{_url}/storage/v1/object/public/penerimaan/{nama}")[0], 400)
        self.assertIn(buka_tanpa_key(f"{_url}/storage/v1/object/penerimaan/{nama}")[0], (400, 401, 403))
        f = c.get(f"/api/bukti-penerimaan/{bid}/foto")
        self.assertEqual(f.status_code, 200)
        periksa_gambar(self, f.data, data)
        self.assertEqual(f.headers["Cache-Control"], "private, no-store")
        self.assertEqual(app.test_client().get(f"/api/bukti-penerimaan/{bid}/foto").status_code, 401)
        self.assertEqual(self.klien("customer", self.lain(cid)).get(f"/api/bukti-penerimaan/{bid}/foto").status_code, 404)
        a = self.klien("admin", self.admin_id()).get(f"/api/admin/bukti-penerimaan/{bid}/foto")
        self.assertEqual(a.status_code, 200)
        periksa_gambar(self, a.data, data)
        self.assertEqual(self.satu("SELECT status_pesanan FROM pesanan WHERE pesanan_id = :o", o=oid)[0], "Shipped")

    def test_database_gagal_objek_baru_dihapus_dari_bucket(self):
        oid, cid = self._pesanan()
        def save_rusak(*a, **k):
            return {**save_image_asli(*a, **k), "mime_type": "image/gif"}
        with mock.patch.object(svc_terima, "save_image", save_rusak):
            r = self.kirim(self.klien("customer", cid), f"/api/bukti-penerimaan/upload/{oid}", "bukti",
                           png((3, 2, 1)))
        self.assertEqual(r.status_code, 500)
        sub, nama = S["dibuat"][-1]
        self.assertEqual(sub, "penerimaan")
        self.assertIsNone(self.ada_di_bucket(sub, nama))


class UjiPenjagaObjekLama(Dasar):
    def test_penghapusan_objek_bukan_milik_sesi_ditolak(self):
        with app.app_context(), self.assertRaises(AssertionError):
            storage.hapus("produk", "objek-lama-bukan-uji.png")


if __name__ == "__main__":
    unittest.main(verbosity=2)
