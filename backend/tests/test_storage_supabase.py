"""Pengujian integrasi Supabase Storage (tanpa menyentuh Supabase asli).

Jalankan dari folder backend:
    .\\.venv\\Scripts\\python.exe -m unittest discover -s tests -v

Keamanan pengujian:
- Supabase diganti server PALSU lokal (127.0.0.1, port acak) yang meniru
  REST API Storage: bucket public/private, x-upsert, apikey. Tidak ada objek
  Supabase asli yang dibuat atau dihapus; secret key yang dipakai palsu.
- Database: sweetiis_dev, SETIAP koneksi dipaksa READ ONLY (diverifikasi).
  Tidak ada INSERT/UPDATE/DELETE yang dapat berhasil. Alur upload yang
  membutuhkan tulis database diuji dengan sesi database palsu (lihat
  SesiPalsu); bagian yang hanya membaca memakai database asli.
- Session, idempotensi, dan folder upload lokal memakai folder sementara.
"""

import io
import json
import logging
import os
import sys
import tempfile
import threading
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from types import SimpleNamespace
from unittest import mock
from urllib import error as urlerror, parse, request as urlrequest

BACKEND = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(BACKEND))

KUNCI_PALSU = "sb_secret_UJI_palsu_bukan_kunci_asli"
_TMP = Path(tempfile.mkdtemp(prefix="sweetiis-uji-storage-"))


# ---------------------------------------------------------------------
# Server Supabase Storage palsu
# ---------------------------------------------------------------------

class SupabasePalsu:
    def __init__(self):
        self.buckets = {"produk": True, "bukti-pembayaran": False, "penerimaan": False}  # nama -> public
        self.objek = {}          # (bucket, key) -> (bytes, content_type)
        self.log = []            # (method, path, apikey_benar)
        self.gagal_upload = False
        self.gagal_hapus = False
        self.gagal_baca = False
        palsu = self

        class Handler(BaseHTTPRequestHandler):
            def log_message(self, *args):
                pass

            def _json(self, status, data):
                body = json.dumps(data).encode()
                self.send_response(status)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)

            def _auth(self):
                return self.headers.get("apikey") == KUNCI_PALSU

            def _body(self):
                return self.rfile.read(int(self.headers.get("Content-Length") or 0))

            def _bagian(self):
                path = parse.urlsplit(self.path).path
                prefix = "/storage/v1/object/"
                if not path.startswith(prefix):
                    return None
                return [parse.unquote(p) for p in path[len(prefix):].split("/")]

            def _catat(self):
                palsu.log.append((self.command, self.path, self._auth()))

            def do_GET(self):
                self._catat()
                b = self._bagian()
                if not b:
                    return self._json(404, {})
                if b[0] == "public":
                    bucket, key = b[1], "/".join(b[2:])
                    if not palsu.buckets.get(bucket):  # private / tidak ada
                        return self._json(400, {"statusCode": "404", "error": "Bucket not found",
                                                "message": "Bucket not found"})
                elif b[0] == "authenticated" or len(b) >= 2:
                    if b[0] == "authenticated":
                        b = b[1:]
                    bucket, key = b[0], "/".join(b[1:])
                    if not self._auth():
                        return self._json(400, {"statusCode": "403", "error": "Unauthorized",
                                                "message": "Invalid Compact JWS"})
                    if palsu.gagal_baca:
                        return self._json(500, {"statusCode": "500", "error": "internal"})
                if (bucket, key) not in palsu.objek:
                    return self._json(400, {"statusCode": "404", "error": "not_found",
                                            "message": "Object not found"})
                data, ctype = palsu.objek[(bucket, key)]
                self.send_response(200)
                self.send_header("Content-Type", ctype)
                self.send_header("Content-Length", str(len(data)))
                self.end_headers()
                self.wfile.write(data)

            def do_POST(self):
                self._catat()
                b = self._bagian()
                body = self._body()
                if not self._auth():
                    return self._json(400, {"statusCode": "403", "error": "Unauthorized"})
                if b and b[0] == "list":
                    nama = sorted(k for (bk, k) in palsu.objek if bk == b[1])
                    return self._json(200, [{"name": n, "id": n} for n in nama])
                bucket, key = b[0], "/".join(b[1:])
                if bucket not in palsu.buckets:
                    return self._json(400, {"statusCode": "404", "error": "Bucket not found"})
                if palsu.gagal_upload:
                    return self._json(500, {"statusCode": "500", "error": "internal"})
                if (bucket, key) in palsu.objek and self.headers.get("x-upsert") != "true":
                    return self._json(400, {"statusCode": "409", "error": "Duplicate",
                                            "message": "The resource already exists"})
                palsu.objek[(bucket, key)] = (body, self.headers.get("Content-Type"))
                return self._json(200, {"Key": f"{bucket}/{key}"})

            def do_DELETE(self):
                self._catat()
                b = self._bagian()
                body = self._body()
                if not self._auth():
                    return self._json(400, {"statusCode": "403", "error": "Unauthorized"})
                if palsu.gagal_hapus:
                    return self._json(500, {"statusCode": "500", "error": "internal"})
                hasil = []
                for key in json.loads(body or b"{}").get("prefixes", []):
                    if palsu.objek.pop((b[0], key), None) is not None:
                        hasil.append({"name": key})
                return self._json(200, hasil)

        self.server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.url = f"http://127.0.0.1:{self.server.server_address[1]}"
        threading.Thread(target=self.server.serve_forever, daemon=True).start()

    def reset(self):
        self.objek.clear()
        self.log.clear()
        self.gagal_upload = self.gagal_hapus = self.gagal_baca = False

    def kunci_di(self, bucket):
        return sorted(k for (b, k) in self.objek if b == bucket)


SB = SupabasePalsu()

# Lingkungan uji: HARUS diisi sebelum config/app diimpor
os.environ.update({
    "SWEETIIS_ENV": "development",
    "DB_NAME": "sweetiis_dev",
    "FLASK_DEBUG": "false",
    "SUPABASE_URL": SB.url,
    "SUPABASE_SECRET_KEY": KUNCI_PALSU,
    "SUPABASE_BUCKET_PRODUK": "produk",
    "SUPABASE_BUCKET_PEMBAYARAN": "bukti-pembayaran",
    "SUPABASE_BUCKET_PENERIMAAN": "penerimaan",
    "SUPABASE_TIMEOUT": "5",
    "UPLOAD_FOLDER": str(_TMP / "uploads"),
    "SESSION_DIR": str(_TMP / "sessions"),
    "IDEMPOTENCY_DIR": str(_TMP / "idem"),
})

from PIL import Image  # noqa: E402
from sqlalchemy import event, text  # noqa: E402
from werkzeug.datastructures import FileStorage, MultiDict  # noqa: E402

import app as app_module  # noqa: E402
from extensions import db  # noqa: E402
from models import Admin, BuktiPenerimaan, Customer, Pembayaran  # noqa: E402
from services import bukti_penerimaan as svc_terima  # noqa: E402
from services import pembayaran as svc_bayar  # noqa: E402
from services import storage  # noqa: E402
from services.upload import delete_upload, save_image  # noqa: E402
from utils.responses import ApiError  # noqa: E402
from utils.security import ROLE_ADMIN, ROLE_CUSTOMER, login_user  # noqa: E402

app = app_module.app
assert app.config["STORAGE_BACKEND"] == "supabase"
assert app.config["SESSION_FILE_DIR"].startswith(str(_TMP))

with app.app_context():
    @event.listens_for(db.engine, "connect")
    def _baca_saja(dbapi_conn, _rec):
        cur = dbapi_conn.cursor()
        cur.execute("SET SESSION CHARACTERISTICS AS TRANSACTION READ ONLY")
        cur.close()
        dbapi_conn.commit()


@app.get("/__uji/masuk/<peran>/<int:uid>")
def _uji_masuk(peran, uid):
    model = Admin if peran == "admin" else Customer
    login_user(ROLE_ADMIN if peran == "admin" else ROLE_CUSTOMER, db.session.get(model, uid))
    return "ok"


def _db_tersedia():
    try:
        with app.app_context():
            with db.engine.connect() as conn:
                ro = conn.execute(text("SHOW transaction_read_only")).scalar()
                return ro == "on"
    except Exception:  # noqa: BLE001
        return False


DB_OK = _db_tersedia()


def gambar(fmt="PNG", warna=(200, 50, 50), exif_gps=False):
    buf = io.BytesIO()
    img = Image.new("RGB", (40, 30), warna)
    params = {}
    if exif_gps:
        exif = Image.Exif()
        exif[0x010F] = "KameraUji"           # Make
        exif[0x8825] = {2: (1.0, 2.0, 3.0)}  # GPSInfo: GPSLatitude
        params["exif"] = exif.tobytes()
    img.save(buf, fmt, **params)
    return buf.getvalue()


def file_upload(data, nama="foto.png", ctype="image/png"):
    return FileStorage(stream=io.BytesIO(data), filename=nama, content_type=ctype)


# ---------------------------------------------------------------------
# Sesi database palsu untuk alur upload (tidak ada SQL yang dijalankan)
# ---------------------------------------------------------------------

class SesiPalsu:
    def __init__(self, gagal_commit=False):
        self.gagal_commit = gagal_commit
        self.tertunda, self.tersimpan = [], []
        self.rollback_n = 0
        self._id = 900

    def add(self, obj):
        self.tertunda.append(obj)

    def flush(self):
        for obj in self.tertunda:
            for kolom in ("pembayaran_id", "bukti_penerimaan_id", "riwayat_id"):
                if hasattr(obj, kolom) and getattr(obj, kolom) is None:
                    self._id += 1
                    setattr(obj, kolom, self._id)

    def commit(self):
        if self.gagal_commit:
            raise RuntimeError("simulasi: commit database gagal")
        self.tersimpan.extend(self.tertunda)
        self.tertunda = []

    def rollback(self):
        self.rollback_n += 1
        self.tertunda = []

    def get(self, model, ident):
        for obj in self.tersimpan:
            if isinstance(obj, model) and ident in (getattr(obj, "pembayaran_id", None),
                                                    getattr(obj, "bukti_penerimaan_id", None)):
                return obj
        return None


CUSTOMER = SimpleNamespace(customer_id=77)


def pesanan_palsu(status="Waiting Payment"):
    return SimpleNamespace(pesanan_id=55, customer_id=77, status_pesanan=status, total_harga=125000)


class DasarUji(unittest.TestCase):
    def setUp(self):
        SB.reset()


# ---------------------------------------------------------------------
# 1. Konfigurasi
# ---------------------------------------------------------------------

class UjiKonfigurasi(unittest.TestCase):
    B = {"SUPABASE_BUCKET_PRODUK": "produk", "SUPABASE_BUCKET_PEMBAYARAN": "bukti-pembayaran",
         "SUPABASE_BUCKET_PENERIMAAN": "penerimaan"}

    def test_lengkap_supabase_kosong_lokal(self):
        from config import tentukan_penyimpanan
        self.assertEqual(tentukan_penyimpanan("production", "https://abc.supabase.co", "k", None, self.B), "supabase")
        self.assertEqual(tentukan_penyimpanan("development", "", "", None, self.B), "local")

    def test_tolak_setengah_dan_tidak_aman(self):
        from config import KonfigurasiDitolak, tentukan_penyimpanan
        kasus = [("https://abc.supabase.co", ""), ("", "k"), ("http://abc.supabase.co", "k"),
                 ("https://abc.supabase.co/storage/v1", "k")]
        for url, key in kasus:
            with self.subTest(url=url, key=bool(key)), self.assertRaises(KonfigurasiDitolak) as ctx:
                tentukan_penyimpanan("production", url, key, None, self.B)
        with self.assertRaises(KonfigurasiDitolak):  # production tanpa penyimpanan permanen
            tentukan_penyimpanan("production", "", "", None, self.B)
        with self.assertRaises(KonfigurasiDitolak):  # bucket sama
            tentukan_penyimpanan("production", "https://a.supabase.co", "k", None,
                                 {**self.B, "SUPABASE_BUCKET_PENERIMAAN": "produk"})
        self.assertEqual(tentukan_penyimpanan("production", "", "", "D:/data/uploads", self.B), "local")

    def test_secret_key_tidak_bocor_di_pesan_error(self):
        from config import KonfigurasiDitolak, tentukan_penyimpanan
        with self.assertRaises(KonfigurasiDitolak) as ctx:
            tentukan_penyimpanan("production", "", "sb_secret_RAHASIA123", None, self.B)
        self.assertNotIn("RAHASIA123", str(ctx.exception))


# ---------------------------------------------------------------------
# 2. Lapisan storage dan validasi upload
# ---------------------------------------------------------------------

class UjiStorage(DasarUji):
    def test_urai_path_dan_traversal(self):
        self.assertEqual(storage.urai_path("uploads/produk/a-1.png"), ("produk", "a-1.png"))
        for buruk in ("uploads/produk/../x.png", "uploads/produk/a/b.png", "uploads/rahasia/a.png",
                      "images/a.png", "uploads/produk/..", "uploads/produk/.htaccess",
                      "uploads/produk/a\\b.png", "", None, "uploads/pembayaran/%2e%2e"):
            with self.subTest(buruk=buruk):
                self.assertIsNone(storage.urai_path(buruk))

    def test_upload_foto_produk_ke_bucket_produk(self):
        with app.app_context():
            saved = save_image(file_upload(gambar("PNG")), "produk", "brownie coklat")
        nama = saved["path"].split("/")[-1]
        self.assertTrue(saved["path"].startswith("uploads/produk/brownie_coklat-"))
        self.assertEqual(SB.kunci_di("produk"), [nama])
        self.assertEqual(SB.objek[("produk", nama)][1], "image/png")
        self.assertEqual(SB.kunci_di("bukti-pembayaran"), [])
        self.assertTrue(all(ok for (_, _, ok) in SB.log), "semua request membawa apikey")
        self.assertFalse(any(KUNCI_PALSU in p for (_, p, _) in SB.log), "key tidak di URL")

    def test_exif_gps_dihapus_sebelum_upload(self):
        asli = gambar("JPEG", exif_gps=True)
        with Image.open(io.BytesIO(asli)) as im:
            self.assertTrue(len(im.getexif()) > 0)
        with app.app_context():
            saved = save_image(file_upload(asli, "f.jpg", "image/jpeg"), "pembayaran", "bayar-1")
        data = SB.objek[("bukti-pembayaran", saved["path"].split("/")[-1])][0]
        with Image.open(io.BytesIO(data)) as im:
            self.assertEqual(len(im.getexif()), 0)
            self.assertNotIn(b"KameraUji", data)

    def test_validasi_tetap_menolak_sebelum_upload(self):
        gif = io.BytesIO()
        Image.new("RGB", (5, 5)).save(gif, "GIF")
        anim = io.BytesIO()
        Image.new("RGB", (5, 5), "red").save(anim, "PNG", save_all=True,
                                             append_images=[Image.new("RGB", (5, 5), "blue")])
        kasus = [(b"bukan gambar sama sekali", "x.png"), (gif.getvalue(), "x.png"),
                 (anim.getvalue(), "x.png"), (gambar("PNG")[:60], "x.png"),
                 (gambar("PNG"), "x.gif"), (b"\x89PNG" + b"0" * (5 * 1024 * 1024 + 10), "x.png")]
        with app.app_context():
            for data, nama in kasus:
                with self.subTest(nama=nama, n=len(data)), self.assertRaises(ApiError) as ctx:
                    save_image(file_upload(data, nama), "produk", "p")
                self.assertIn(ctx.exception.status, (413, 422))
        self.assertEqual(SB.objek, {}, "file tidak valid tidak pernah dikirim ke Supabase")

    def test_upload_gagal_503_tanpa_objek(self):
        SB.gagal_upload = True
        with app.app_context(), self.assertRaises(ApiError) as ctx:
            save_image(file_upload(gambar()), "pembayaran", "bayar-1")
        self.assertEqual(ctx.exception.status, 503)
        self.assertNotIn(KUNCI_PALSU, ctx.exception.message)
        self.assertEqual(SB.objek, {})

    def test_supabase_tidak_terjangkau_503(self):
        with app.app_context():
            with mock.patch.dict(app.config, {"SUPABASE_URL": "http://127.0.0.1:9"}), \
                    self.assertRaises(ApiError) as ctx:
                save_image(file_upload(gambar()), "produk", "p")
        self.assertEqual(ctx.exception.status, 503)

    def test_tidak_menimpa_objek_yang_ada(self):
        SB.objek[("produk", "sama.png")] = (b"lama", "image/png")
        with app.app_context(), self.assertRaises(storage.PenyimpananGagal):
            storage.simpan("produk", "sama.png", b"baru", "image/png")
        self.assertEqual(SB.objek[("produk", "sama.png")][0], b"lama")

    def test_delete_upload_hanya_path_upload(self):
        SB.objek[("produk", "a.png")] = (b"x", "image/png")
        with app.app_context():
            self.assertFalse(delete_upload("images/brownie.jpeg"))
            self.assertFalse(delete_upload("uploads/produk/../a.png"))
            self.assertTrue(delete_upload("uploads/produk/a.png"))
        self.assertEqual(SB.objek, {})

    def test_hapus_gagal_dicatat_objek_yatim(self):
        SB.objek[("produk", "a.png")] = (b"x", "image/png")
        SB.gagal_hapus = True
        with app.app_context(), self.assertLogs(app.logger, logging.ERROR) as log:
            self.assertFalse(delete_upload("uploads/produk/a.png"))
        teks = "\n".join(log.output)
        self.assertIn("OBJEK_YATIM", teks)
        self.assertIn("a.png", teks)
        self.assertNotIn(KUNCI_PALSU, teks)


# ---------------------------------------------------------------------
# 3. Alur upload bukti pembayaran / penerimaan (sesi database palsu)
# ---------------------------------------------------------------------

class UjiAlurPembayaran(DasarUji):
    def _jalankan(self, sesi, file_storage, kunci=None, status_terakhir=None, form=None):
        form = MultiDict(form or {"metode_pembayaran": "QRIS"})
        with app.test_request_context(), \
                mock.patch.object(svc_bayar, "db", SimpleNamespace(session=sesi)), \
                mock.patch.object(svc_bayar, "kunci_pesanan", return_value=pesanan_palsu()), \
                mock.patch.object(svc_bayar, "_masih_kedaluwarsa", return_value=False), \
                mock.patch.object(svc_bayar, "_status_terakhir", return_value=status_terakhir):
            return svc_bayar.unggah_bukti(CUSTOMER, 55, form, file_storage, kunci_idem=kunci)

    def test_upload_bukti_berhasil_ke_bucket_privat(self):
        sesi = SesiPalsu()
        pid = self._jalankan(sesi, file_upload(gambar()))
        bayar = sesi.get(Pembayaran, pid)
        nama = bayar.bukti_pembayaran.split("/")[-1]
        self.assertTrue(bayar.bukti_pembayaran.startswith("uploads/pembayaran/bayar-55-"))
        self.assertEqual(bayar.status_pembayaran, "Pending")
        self.assertEqual(SB.kunci_di("bukti-pembayaran"), [nama])
        self.assertEqual(SB.kunci_di("produk"), [])

    def test_bukti_lama_ditolak_tetap_ada_saat_upload_baru(self):
        SB.objek[("bukti-pembayaran", "bayar-55-lama.png")] = (b"lama", "image/png")
        sesi = SesiPalsu()
        self._jalankan(sesi, file_upload(gambar()), status_terakhir="Rejected")
        self.assertIn("bayar-55-lama.png", SB.kunci_di("bukti-pembayaran"))
        self.assertEqual(len(SB.kunci_di("bukti-pembayaran")), 2)
        self.assertFalse(any(m == "DELETE" for (m, _, _) in SB.log))

    def test_database_gagal_hanya_objek_baru_dihapus(self):
        SB.objek[("bukti-pembayaran", "bayar-55-lama.png")] = (b"lama", "image/png")
        sesi = SesiPalsu(gagal_commit=True)
        with self.assertRaises(RuntimeError):
            self._jalankan(sesi, file_upload(gambar()), status_terakhir="Rejected")
        self.assertEqual(SB.kunci_di("bukti-pembayaran"), ["bayar-55-lama.png"])
        self.assertEqual(sesi.tersimpan, [])
        self.assertGreaterEqual(sesi.rollback_n, 1)

    def test_database_gagal_dan_hapus_gagal_dicatat(self):
        SB.gagal_hapus = True
        with self.assertLogs(app.logger, logging.ERROR) as log, self.assertRaises(RuntimeError):
            self._jalankan(SesiPalsu(gagal_commit=True), file_upload(gambar()))
        self.assertIn("OBJEK_YATIM", "\n".join(log.output))
        self.assertEqual(len(SB.kunci_di("bukti-pembayaran")), 1)  # tersisa, tercatat

    def test_upload_storage_gagal_tidak_ada_baris(self):
        SB.gagal_upload = True
        sesi = SesiPalsu()
        with self.assertRaises(ApiError) as ctx:
            self._jalankan(sesi, file_upload(gambar()))
        self.assertEqual(ctx.exception.status, 503)
        self.assertEqual(sesi.tertunda + sesi.tersimpan, [])

    def test_idempotency_retry_tidak_membuat_objek_baru(self):
        sesi = SesiPalsu()
        data = gambar()
        pid1 = self._jalankan(sesi, file_upload(data), kunci="5d7c2b1e-7a4b-4c1e-9e0f-1a2b3c4d5e6f")
        pid2 = self._jalankan(sesi, file_upload(data), kunci="5d7c2b1e-7a4b-4c1e-9e0f-1a2b3c4d5e6f")
        self.assertEqual(pid1, pid2)
        self.assertEqual(len(SB.kunci_di("bukti-pembayaran")), 1)
        self.assertEqual(len([o for o in sesi.tersimpan if isinstance(o, Pembayaran)]), 1)
        with self.assertRaises(ApiError) as ctx:  # key sama, isi berbeda
            self._jalankan(sesi, file_upload(gambar(warna=(1, 2, 3))),
                           kunci="5d7c2b1e-7a4b-4c1e-9e0f-1a2b3c4d5e6f")
        self.assertEqual(ctx.exception.status, 409)
        self.assertEqual(len(SB.kunci_di("bukti-pembayaran")), 1)


class UjiAlurPenerimaan(DasarUji):
    def _jalankan(self, sesi, file_storage, kunci=None, status_terakhir=None):
        with app.test_request_context(), \
                mock.patch.object(svc_terima, "db", SimpleNamespace(session=sesi)), \
                mock.patch.object(svc_terima, "kunci_pesanan", return_value=pesanan_palsu("Shipped")), \
                mock.patch.object(svc_terima, "kunci_pengiriman_pesanan",
                                  return_value=SimpleNamespace(status_pengiriman="Shipped")), \
                mock.patch.object(svc_terima, "_status_terakhir", return_value=status_terakhir):
            return svc_terima.unggah_bukti_penerimaan(CUSTOMER, 55, MultiDict(), file_storage,
                                                      kunci_idem=kunci)

    def test_upload_bukti_penerimaan_ke_bucket_penerimaan(self):
        sesi = SesiPalsu()
        bid = self._jalankan(sesi, file_upload(gambar()))
        bukti = sesi.get(BuktiPenerimaan, bid)
        self.assertEqual(bukti.status_bukti, "Pending")  # belum menyelesaikan pesanan
        self.assertEqual(SB.kunci_di("penerimaan"), [bukti.path_bukti.split("/")[-1]])

    def test_database_gagal_objek_baru_dihapus_lama_tetap(self):
        SB.objek[("penerimaan", "terima-55-lama.png")] = (b"lama", "image/png")
        with self.assertRaises(RuntimeError):
            self._jalankan(SesiPalsu(gagal_commit=True), file_upload(gambar()), status_terakhir="Rejected")
        self.assertEqual(SB.kunci_di("penerimaan"), ["terima-55-lama.png"])

    def test_idempotency_penerimaan(self):
        sesi, data = SesiPalsu(), gambar()
        k = "0f0e0d0c-0b0a-4908-8706-050403020100"
        self.assertEqual(self._jalankan(sesi, file_upload(data), kunci=k),
                         self._jalankan(sesi, file_upload(data), kunci=k))
        self.assertEqual(len(SB.kunci_di("penerimaan")), 1)


# ---------------------------------------------------------------------
# 4. Akses publik foto produk dan bucket privat
# ---------------------------------------------------------------------

class UjiAksesPublik(DasarUji):
    def test_foto_produk_redirect_ke_url_publik(self):
        SB.objek[("produk", "brownie-abc.png")] = (gambar(), "image/png")
        resp = app.test_client().get("/uploads/produk/brownie-abc.png")
        self.assertEqual(resp.status_code, 302)
        lokasi = resp.headers["Location"]
        self.assertEqual(lokasi, f"{SB.url}/storage/v1/object/public/produk/brownie-abc.png")
        self.assertNotIn(KUNCI_PALSU, lokasi)
        with urlrequest.urlopen(lokasi) as r:  # tanpa apikey, seperti browser
            self.assertEqual(r.status, 200)
            self.assertEqual(r.read(), SB.objek[("produk", "brownie-abc.png")][0])

    def test_foto_produk_lama_lokal_tetap_dilayani(self):
        folder = Path(os.environ["UPLOAD_FOLDER"]) / "produk"
        folder.mkdir(parents=True, exist_ok=True)
        (folder / "lama-lokal.png").write_bytes(gambar())
        try:
            resp = app.test_client().get("/uploads/produk/lama-lokal.png")
            self.assertEqual(resp.status_code, 200)
            self.assertEqual(resp.mimetype, "image/png")
            resp.close()
        finally:
            (folder / "lama-lokal.png").unlink()

    def test_nama_berbahaya_404(self):
        c = app.test_client()
        for url in ("/uploads/produk/..%2f..%2f.env", "/uploads/produk/a%5cb.png",
                    "/uploads/produk/.hidden", "/uploads/pembayaran/x.png", "/uploads/penerimaan/x.png"):
            with self.subTest(url=url):
                self.assertIn(c.get(url).status_code, (404, 405))
        self.assertEqual([p for (_, p, _) in SB.log if "pembayaran" in p or "penerimaan" in p], [])

    def test_bucket_privat_tidak_dapat_diakses_tanpa_otorisasi(self):
        SB.objek[("bukti-pembayaran", "bayar-1-x.png")] = (b"rahasia", "image/png")
        SB.objek[("penerimaan", "terima-1-x.png")] = (b"rahasia", "image/png")
        for bucket, key in (("bukti-pembayaran", "bayar-1-x.png"), ("penerimaan", "terima-1-x.png")):
            for url in (f"{SB.url}/storage/v1/object/public/{bucket}/{key}",
                        f"{SB.url}/storage/v1/object/{bucket}/{key}",
                        f"{SB.url}/storage/v1/object/authenticated/{bucket}/{key}"):
                with self.subTest(url=url), self.assertRaises(urlerror.HTTPError) as ctx:
                    urlrequest.urlopen(url)
                self.assertEqual(ctx.exception.code, 400)


# ---------------------------------------------------------------------
# 5. Proxy bukti privat + otorisasi (database asli, READ ONLY)
# ---------------------------------------------------------------------

@unittest.skipUnless(DB_OK, "database sweetiis_dev (read only) tidak tersedia")
class UjiOtorisasiBukti(DasarUji):
    @classmethod
    def setUpClass(cls):
        with app.app_context():
            rows = db.session.execute(text(
                "SELECT b.pembayaran_id, b.bukti_pembayaran, b.mime_type, p.customer_id "
                "FROM pembayaran b JOIN pesanan p USING (pesanan_id) "
                "WHERE b.bukti_pembayaran LIKE 'uploads/pembayaran/%' ORDER BY 1")).all()
            terima = db.session.execute(text(
                "SELECT t.bukti_penerimaan_id, t.path_bukti, p.customer_id FROM bukti_penerimaan t "
                "JOIN pesanan p USING (pesanan_id) WHERE t.path_bukti LIKE 'uploads/penerimaan/%' "
                "ORDER BY 1")).all()
            customers = [r[0] for r in db.session.execute(text(
                "SELECT customer_id FROM customer ORDER BY 1")).all()]
            cls.admin_id = db.session.execute(text("SELECT min(admin_id) FROM admin")).scalar()
            cls.ro = db.session.execute(text("SHOW transaction_read_only")).scalar()
            db.session.rollback()
        cls.bayar = rows[0]
        cls.terima = terima[0] if terima else None
        cls.pemilik = cls.bayar.customer_id
        cls.orang_lain = next(c for c in customers if c != cls.pemilik)

    def setUp(self):
        super().setUp()
        self.isi = gambar()
        SB.objek[("bukti-pembayaran", self.bayar.bukti_pembayaran.split("/")[-1])] = (self.isi, "image/png")
        if self.terima:
            SB.objek[("penerimaan", self.terima.path_bukti.split("/")[-1])] = (self.isi, "image/png")

    def _klien(self, peran=None, uid=None):
        c = app.test_client()
        if peran:
            self.assertEqual(c.get(f"/__uji/masuk/{peran}/{uid}").status_code, 200)
        return c

    def test_koneksi_benar_benar_read_only(self):
        self.assertEqual(self.ro, "on")

    def test_tanpa_login_ditolak(self):
        c = self._klien()
        self.assertEqual(c.get(f"/api/pembayaran/{self.bayar.pembayaran_id}/bukti").status_code, 401)
        self.assertEqual(c.get(f"/api/admin/pembayaran/{self.bayar.pembayaran_id}/bukti").status_code, 401)

    def test_customer_lain_tidak_dapat_melihat(self):
        c = self._klien("customer", self.orang_lain)
        r = c.get(f"/api/pembayaran/{self.bayar.pembayaran_id}/bukti")
        self.assertEqual(r.status_code, 404)
        self.assertNotIn(self.isi, r.data)
        self.assertEqual(c.get(f"/api/admin/pembayaran/{self.bayar.pembayaran_id}/bukti").status_code, 403)

    def test_pemilik_dapat_melihat_tanpa_cache(self):
        r = self._klien("customer", self.pemilik).get(f"/api/pembayaran/{self.bayar.pembayaran_id}/bukti")
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.data, self.isi)
        self.assertEqual(r.headers["Cache-Control"], "private, no-store")
        self.assertEqual(r.headers["X-Content-Type-Options"], "nosniff")
        self.assertNotIn(SB.url, json.dumps(dict(r.headers)))
        self.assertNotIn(KUNCI_PALSU.encode(), r.data)

    def test_admin_dapat_melihat(self):
        r = self._klien("admin", self.admin_id).get(f"/api/admin/pembayaran/{self.bayar.pembayaran_id}/bukti")
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.data, self.isi)

    def test_bukti_penerimaan_otorisasi(self):
        if not self.terima:
            self.skipTest("tidak ada bukti penerimaan di database dev")
        bid, pemilik = self.terima.bukti_penerimaan_id, self.terima.customer_id
        lain = next(c for c in (self.pemilik, self.orang_lain) if c != pemilik)
        self.assertEqual(self._klien().get(f"/api/bukti-penerimaan/{bid}/foto").status_code, 401)
        self.assertEqual(self._klien("customer", lain).get(f"/api/bukti-penerimaan/{bid}/foto").status_code, 404)
        r = self._klien("customer", pemilik).get(f"/api/bukti-penerimaan/{bid}/foto")
        self.assertEqual((r.status_code, r.data), (200, self.isi))
        r = self._klien("admin", self.admin_id).get(f"/api/admin/bukti-penerimaan/{bid}/foto")
        self.assertEqual((r.status_code, r.data), (200, self.isi))

    def test_file_lama_lokal_tetap_dapat_dibuka(self):
        nama = self.bayar.bukti_pembayaran.split("/")[-1]
        SB.objek.clear()  # tidak ada di Supabase, hanya di folder lokal lama
        folder = Path(os.environ["UPLOAD_FOLDER"]) / "pembayaran"
        folder.mkdir(parents=True, exist_ok=True)
        (folder / nama).write_bytes(b"isi-file-lama")
        try:
            r = self._klien("customer", self.pemilik).get(f"/api/pembayaran/{self.bayar.pembayaran_id}/bukti")
            self.assertEqual((r.status_code, r.data), (200, b"isi-file-lama"))
        finally:
            (folder / nama).unlink()
        self.assertEqual(SB.log, [])  # tidak perlu ke Supabase

    def test_objek_hilang_404_dan_supabase_error_503(self):
        c = self._klien("customer", self.pemilik)
        SB.objek.clear()
        self.assertEqual(c.get(f"/api/pembayaran/{self.bayar.pembayaran_id}/bukti").status_code, 404)
        SB.gagal_baca = True
        r = c.get(f"/api/pembayaran/{self.bayar.pembayaran_id}/bukti")
        self.assertEqual(r.status_code, 503)
        self.assertNotIn(KUNCI_PALSU.encode(), r.data)

    def test_admin_upload_foto_produk_database_gagal_objek_dibersihkan(self):
        # Database READ ONLY -> UPDATE produk gagal setelah upload berhasil:
        # objek baru wajib dihapus, gambar lama (images/...) tidak disentuh.
        with app.app_context():
            produk_id, lama = db.session.execute(text(
                "SELECT produk_id, gambar_produk FROM produk ORDER BY 1 LIMIT 1")).one()
            db.session.rollback()
        c = self._klien("admin", self.admin_id)
        token = c.get("/api/auth/csrf-token").get_json()["data"]["csrf_token"]
        r = c.post(f"/api/admin/produk/{produk_id}/gambar",
                   data={"gambar": (io.BytesIO(gambar()), "baru.png", "image/png")},
                   headers={"X-CSRF-Token": token, "Origin": "http://localhost"},
                   content_type="multipart/form-data")
        self.assertGreaterEqual(r.status_code, 500)
        self.assertEqual(SB.kunci_di("produk"), [], "objek baru dibersihkan")
        self.assertEqual(len([1 for (m, _, _) in SB.log if m == "POST"]), 1, "upload sempat terjadi")
        self.assertEqual(len([1 for (m, _, _) in SB.log if m == "DELETE"]), 1, "hanya satu penghapusan")
        with app.app_context():
            self.assertEqual(db.session.execute(text(
                "SELECT gambar_produk FROM produk WHERE produk_id = :i"), {"i": produk_id}).scalar(), lama)
            db.session.rollback()


if __name__ == "__main__":
    unittest.main(verbosity=2)
