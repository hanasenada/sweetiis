"""Uji integrasi alur upload dengan database sweetiis_test + Supabase PALSU.

TIDAK ikut `unittest discover` (nama file tidak diawali test_). Jalankan
secara eksplisit dari folder backend:

    $env:SWEETIIS_UJI_INTEGRASI="sweetiis_test"
    .\\.venv\\Scripts\\python.exe -m unittest tests.integrasi_sweetiis_test -v

Pengaman:
- DB_NAME dipaksa sweetiis_test; current_database() diperiksa SEBELUM
  pengujian, selain sweetiis_test -> berhenti.
- Semua query memakai SATU koneksi yang membuka transaksi luar. Session
  aplikasi bergabung dengan join_transaction_mode="create_savepoint", sehingga
  db.session.commit() di kode aplikasi hanya melepas SAVEPOINT. Di akhir,
  transaksi luar di-ROLLBACK. Penjaga: (1) koneksi database baru apa pun
  ditolak, (2) COMMIT pada transaksi luar dicatat dan menggagalkan uji.
- Setiap test berjalan di SAVEPOINT sendiri yang di-rollback.
- Supabase diganti server palsu lokal (supabase_palsu.py); tidak ada request ke
  Supabase asli. Folder upload/session/idempotensi = folder sementara yang
  dihapus di akhir.
"""

import io
import os
import shutil
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock
from urllib import error as urlerror, request as urlrequest

BACKEND = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(BACKEND))
sys.path.insert(0, str(BACKEND / "tests"))

DB_UJI = "sweetiis_test"
if os.environ.get("SWEETIIS_UJI_INTEGRASI") != DB_UJI:
    raise unittest.SkipTest("Set SWEETIIS_UJI_INTEGRASI=sweetiis_test untuk menjalankan uji ini.")

from supabase_palsu import SupabasePalsu  # noqa: E402

KUNCI = "sb_secret_UJI_palsu_integrasi"
SB = SupabasePalsu(KUNCI)
_TMP = Path(tempfile.mkdtemp(prefix="sweetiis-integrasi-"))

os.environ.update({
    "SWEETIIS_ENV": "development",
    "DB_NAME": DB_UJI,
    "FLASK_DEBUG": "false",
    "SUPABASE_URL": SB.url,
    "SUPABASE_SECRET_KEY": KUNCI,
    "SUPABASE_BUCKET_PRODUK": "produk",
    "SUPABASE_BUCKET_PEMBAYARAN": "bukti-pembayaran",
    "SUPABASE_BUCKET_PENERIMAAN": "penerimaan",
    "SUPABASE_TIMEOUT": "5",
    "UPLOAD_FOLDER": str(_TMP / "uploads"),
    "SESSION_DIR": str(_TMP / "sessions"),
    "IDEMPOTENCY_DIR": str(_TMP / "idem"),
    # Data uji sudah lama: masa reservasi diperpanjang HANYA di proses ini agar
    # pesanan uji tidak dibatalkan otomatis (data tidak diubah).
    "PESANAN_KEDALUWARSA_JAM": str(24 * 365 * 50),
})

from PIL import Image  # noqa: E402
from sqlalchemy import event, text  # noqa: E402
from sqlalchemy.orm import scoped_session, sessionmaker  # noqa: E402

import app as app_module  # noqa: E402
from extensions import db  # noqa: E402
from models import Admin, Customer  # noqa: E402
from routes import admin_katalog  # noqa: E402
from services import bukti_penerimaan as svc_terima  # noqa: E402
from services import pembayaran as svc_bayar  # noqa: E402
from services.upload import save_image as save_image_asli  # noqa: E402
from utils.security import ROLE_ADMIN, ROLE_CUSTOMER, login_user  # noqa: E402

app = app_module.app
assert app.config["STORAGE_BACKEND"] == "supabase"
assert app.config["UPLOAD_FOLDER"].startswith(str(_TMP))

STATE = {"conn": None, "luar": None, "commit_luar": 0, "koneksi_baru_ditolak": 0, "awal": None}

HITUNGAN = ("SELECT (SELECT count(*) FROM pesanan), (SELECT count(*) FROM pembayaran), "
            "(SELECT count(*) FROM mutasi_stok), (SELECT count(*) FROM riwayat_status_pesanan), "
            "(SELECT count(*) FROM bukti_penerimaan), (SELECT coalesce(sum(stok),0) FROM produk), "
            "(SELECT count(*) FROM produk WHERE gambar_produk IS NOT NULL), "
            "(SELECT md5(string_agg(produk_id || ':' || coalesce(gambar_produk,''), ',' ORDER BY produk_id)) FROM produk), "
            "(SELECT md5(string_agg(pembayaran_id || ':' || status_pembayaran || ':' || bukti_pembayaran, ',' "
            "ORDER BY pembayaran_id)) FROM pembayaran), "
            "(SELECT md5(string_agg(pesanan_id || ':' || status_pesanan, ',' ORDER BY pesanan_id)) FROM pesanan)")


def _tolak_koneksi_baru(*_args):
    STATE["koneksi_baru_ditolak"] += 1
    raise RuntimeError("Koneksi database baru ditolak selama uji integrasi.")


def setUpModule():
    with app.app_context():
        engine = db.engine
        conn = engine.connect()
        nama = conn.execute(text("SELECT current_database()")).scalar()
        if nama != DB_UJI:
            conn.close()
            raise RuntimeError(f"BERHENTI: terhubung ke {nama!r}, bukan {DB_UJI}.")
        STATE["nama_db"] = nama
        conn.rollback()
        STATE["luar"] = conn.begin()  # transaksi LUAR, di-rollback di akhir
        STATE["awal"] = tuple(conn.execute(text(HITUNGAN)).one())
        event.listen(conn, "commit", lambda _c: STATE.__setitem__("commit_luar", STATE["commit_luar"] + 1))
        event.listen(engine, "connect", _tolak_koneksi_baru)
        STATE["conn"], STATE["engine"] = conn, engine
    # Semua kode aplikasi memakai db.session -> diarahkan ke koneksi ini
    db.session = scoped_session(sessionmaker(bind=conn, join_transaction_mode="create_savepoint"))


def tearDownModule():
    conn = STATE["conn"]
    db.session.remove()
    STATE["luar"].rollback()
    STATE["akhir"] = tuple(conn.execute(text(HITUNGAN)).one())
    conn.rollback()
    conn.close()
    event.remove(STATE["engine"], "connect", _tolak_koneksi_baru)
    SB.reset()
    SB.tutup()
    shutil.rmtree(_TMP, ignore_errors=True)
    print("\n[ringkasan] database:", STATE["nama_db"],
          "| commit transaksi luar:", STATE["commit_luar"],
          "| koneksi baru ditolak:", STATE["koneksi_baru_ditolak"],
          "| data sama setelah rollback:", STATE["awal"] == STATE["akhir"],
          "| folder sementara terhapus:", not _TMP.exists(),
          "| objek palsu tersisa:", len(SB.objek))
    assert STATE["commit_luar"] == 0, "transaksi luar ter-commit!"
    assert STATE["awal"] == STATE["akhir"], "data berubah setelah rollback!"


@app.get("/__uji/masuk/<peran>/<int:uid>")
def _uji_masuk(peran, uid):
    model = Admin if peran == "admin" else Customer
    login_user(ROLE_ADMIN if peran == "admin" else ROLE_CUSTOMER, db.session.get(model, uid))
    return "ok"


def png(warna=(10, 120, 200)):
    buf = io.BytesIO()
    Image.new("RGB", (32, 24), warna).save(buf, "PNG")
    return buf.getvalue()


def jpeg_exif():
    buf = io.BytesIO()
    exif = Image.Exif()
    exif[0x010F] = "KameraIntegrasi"
    exif[0x8825] = {2: (4.0, 5.0, 6.0)}
    Image.new("RGB", (32, 24), (90, 90, 10)).save(buf, "JPEG", exif=exif.tobytes())
    return buf.getvalue()


class Dasar(unittest.TestCase):
    def setUp(self):
        SB.reset()
        self.sp = STATE["conn"].begin_nested()  # SAVEPOINT per test

    def tearDown(self):
        db.session.remove()
        self.sp.rollback()
        SB.reset()
        shutil.rmtree(_TMP / "uploads", ignore_errors=True)

    # --- bantuan ---
    def satu(self, sql, **p):
        return db.session.execute(text(sql), p).first()

    def nilai(self, sql, **p):
        return db.session.execute(text(sql), p).scalar()

    def klien(self, peran=None, uid=None):
        c = app.test_client()
        if peran:
            self.assertEqual(c.get(f"/__uji/masuk/{peran}/{uid}").status_code, 200)
            c.token = c.get("/api/auth/csrf-token").get_json()["data"]["csrf_token"]
        return c

    def kirim(self, c, url, field, data, nama="bukti.png", ctype="image/png", form=None, kunci=None):
        headers = {"X-CSRF-Token": c.token, "Origin": "http://localhost"}
        if kunci:
            headers["Idempotency-Key"] = kunci
        isi = dict(form or {})
        isi[field] = (io.BytesIO(data), nama, ctype)
        r = c.post(url, data=isi, headers=headers, content_type="multipart/form-data")
        db.session.remove()  # baca ulang dari database setelah request
        return r

    def admin_id(self):
        return self.nilai("SELECT min(admin_id) FROM admin")

    def customer_lain(self, kecuali):
        return self.nilai("SELECT min(customer_id) FROM customer WHERE customer_id <> :c", c=kecuali)


# ---------------------------------------------------------------------
class UjiPengaman(Dasar):
    def test_database_adalah_sweetiis_test(self):
        self.assertEqual(self.nilai("SELECT current_database()"), DB_UJI)
        self.assertEqual(STATE["nama_db"], DB_UJI)

    def test_commit_aplikasi_hanya_savepoint(self):
        db.session.execute(text("SELECT 1"))
        db.session.commit()
        self.assertTrue(STATE["conn"].in_transaction())
        self.assertEqual(STATE["commit_luar"], 0)


# ---------------------------------------------------------------------
class UjiFotoProduk(Dasar):
    def _produk(self):
        return self.satu("SELECT produk_id, gambar_produk FROM produk WHERE gambar_produk IS NULL "
                         "OR gambar_produk LIKE 'images/%' ORDER BY produk_id LIMIT 1")

    def test_upload_berhasil_path_dan_akses_publik(self):
        pid, lama = self._produk()
        c = self.klien("admin", self.admin_id())
        r = self.kirim(c, f"/api/admin/produk/{pid}/gambar", "gambar", png(), "foto.png")
        self.assertEqual(r.status_code, 200, r.get_json())
        path = self.nilai("SELECT gambar_produk FROM produk WHERE produk_id = :p", p=pid)
        nama = path.split("/")[-1]
        self.assertRegex(path, r"^uploads/produk/[A-Za-z0-9_-]+-[0-9a-f]{16}\.png$")
        self.assertEqual(SB.kunci_di("produk"), [nama])
        self.assertEqual(SB.kunci_di("bukti-pembayaran") + SB.kunci_di("penerimaan"), [])
        # Akses publik: route -> 302 -> URL publik dapat dibuka tanpa key
        g = app.test_client().get("/" + path)
        self.assertEqual(g.status_code, 302)
        with urlrequest.urlopen(g.headers["Location"]) as resp:
            self.assertEqual(resp.read(), SB.objek[("produk", nama)][0])
        self.assertNotIn(KUNCI, g.headers["Location"])
        # API katalog Admin memberi path yang sama
        self.assertEqual(r.get_json()["data"]["gambar_produk"], path)
        self.assertEqual(SB.jumlah("DELETE"), 0 if (lama or "").startswith("images/") or not lama else 1)

    def test_ganti_foto_upload_lama_dihapus_setelah_commit(self):
        # Aturan yang sudah ada: foto produk lama hasil upload dihapus SETELAH
        # perubahan database berhasil (foto bawaan images/ tidak pernah).
        pid, _ = self._produk()
        db.session.execute(text("UPDATE produk SET gambar_produk = 'uploads/produk/lama-0000000000000000.png' "
                                "WHERE produk_id = :p"), {"p": pid})
        db.session.commit()  # savepoint
        SB.objek[("produk", "lama-0000000000000000.png")] = (b"lama", "image/png")
        c = self.klien("admin", self.admin_id())
        r = self.kirim(c, f"/api/admin/produk/{pid}/gambar", "gambar", png(), "baru.png")
        self.assertEqual(r.status_code, 200)
        self.assertNotIn("lama-0000000000000000.png", SB.kunci_di("produk"))
        self.assertEqual(len(SB.kunci_di("produk")), 1)

    def test_validasi_file_ditolak_tanpa_upload(self):
        pid, lama = self._produk()
        c = self.klien("admin", self.admin_id())
        gif = io.BytesIO()
        Image.new("RGB", (4, 4)).save(gif, "GIF")
        for data, nama in ((b"bukan gambar", "x.png"), (gif.getvalue(), "x.png"),
                           (png()[:50], "x.png"), (png(), "x.svg")):
            with self.subTest(nama=nama, n=len(data)):
                r = self.kirim(c, f"/api/admin/produk/{pid}/gambar", "gambar", data, nama)
                self.assertEqual(r.status_code, 422)
        self.assertEqual(SB.jumlah("POST"), 0)
        self.assertEqual(self.nilai("SELECT gambar_produk FROM produk WHERE produk_id = :p", p=pid), lama)

    def test_supabase_gagal_database_tidak_berubah(self):
        pid, lama = self._produk()
        SB.gagal_upload = True
        r = self.kirim(self.klien("admin", self.admin_id()), f"/api/admin/produk/{pid}/gambar", "gambar", png())
        self.assertEqual(r.status_code, 503)
        self.assertEqual(self.nilai("SELECT gambar_produk FROM produk WHERE produk_id = :p", p=pid), lama)
        self.assertEqual(SB.objek, {})

    def test_commit_gagal_objek_baru_dibersihkan(self):
        # Kolom gambar_produk tidak punya CHECK, jadi kegagalan commit
        # DISIMULASIKAN (bukan error PostgreSQL asli).
        pid, lama = self._produk()
        c = self.klien("admin", self.admin_id())
        with mock.patch.object(admin_katalog.db.session, "commit", side_effect=RuntimeError("simulasi")):
            try:
                r = self.kirim(c, f"/api/admin/produk/{pid}/gambar", "gambar", png())
                self.assertEqual(r.status_code, 500)
            except RuntimeError:
                pass  # diteruskan ke klien uji (PROPAGATE_EXCEPTIONS)
        self.assertEqual(SB.jumlah("POST"), 1)
        self.assertEqual(SB.objek, {})
        self.assertEqual(self.nilai("SELECT gambar_produk FROM produk WHERE produk_id = :p", p=pid), lama)


# ---------------------------------------------------------------------
class UjiBuktiPembayaran(Dasar):
    def _pesanan_baru(self):
        return self.satu(
            "SELECT p.pesanan_id, p.customer_id FROM pesanan p WHERE p.status_pesanan = 'Waiting Payment' "
            "AND NOT EXISTS (SELECT 1 FROM pembayaran b WHERE b.pesanan_id = p.pesanan_id) "
            "ORDER BY p.pesanan_id DESC LIMIT 1")

    def _pesanan_ditolak(self):
        return self.satu(
            "SELECT p.pesanan_id, p.customer_id FROM pesanan p WHERE p.status_pesanan = 'Waiting Payment' "
            "AND (SELECT b.status_pembayaran FROM pembayaran b WHERE b.pesanan_id = p.pesanan_id "
            "     ORDER BY b.pembayaran_id DESC LIMIT 1) = 'Rejected' ORDER BY p.pesanan_id DESC LIMIT 1")

    def _url(self, oid):
        return f"/api/pembayaran/upload/{oid}"

    def test_upload_path_riwayat_dan_hak_akses(self):
        oid, cid = self._pesanan_baru()
        riwayat0 = self.nilai("SELECT count(*) FROM riwayat_status_pesanan WHERE pesanan_id = :o", o=oid)
        c = self.klien("customer", cid)
        r = self.kirim(c, self._url(oid), "bukti", jpeg_exif(), "bukti.jpg", "image/jpeg",
                       form={"metode_pembayaran": "QRIS"})
        self.assertEqual(r.status_code, 201, r.get_json())
        bid = r.get_json()["data"]["pembayaran_id"]
        row = self.satu("SELECT bukti_pembayaran, status_pembayaran, mime_type, ukuran_file "
                        "FROM pembayaran WHERE pembayaran_id = :b", b=bid)
        nama = row.bukti_pembayaran.split("/")[-1]
        self.assertRegex(row.bukti_pembayaran, rf"^uploads/pembayaran/bayar-{oid}-[0-9a-f]{{16}}\.jpg$")
        self.assertEqual((row.status_pembayaran, row.mime_type), ("Pending", "image/jpeg"))
        data = SB.objek[("bukti-pembayaran", nama)][0]
        self.assertEqual(row.ukuran_file, len(data))
        self.assertNotIn(b"KameraIntegrasi", data)  # EXIF dibuang
        self.assertEqual(self.nilai("SELECT count(*) FROM riwayat_status_pesanan WHERE pesanan_id = :o",
                                    o=oid), riwayat0 + 1)
        self.assertNotIn(SB.url, r.get_data(as_text=True))
        # Hak akses
        g = c.get(f"/api/pembayaran/{bid}/bukti")
        self.assertEqual((g.status_code, g.data), (200, data))
        self.assertEqual(g.headers["Cache-Control"], "private, no-store")
        self.assertEqual(app.test_client().get(f"/api/pembayaran/{bid}/bukti").status_code, 401)
        lain = self.klien("customer", self.customer_lain(cid))
        self.assertEqual(lain.get(f"/api/pembayaran/{bid}/bukti").status_code, 404)
        self.assertEqual(lain.get(f"/api/admin/pembayaran/{bid}/bukti").status_code, 403)
        a = self.klien("admin", self.admin_id()).get(f"/api/admin/pembayaran/{bid}/bukti")
        self.assertEqual((a.status_code, a.data), (200, data))
        # Bucket privat tidak dapat dibuka langsung
        for url in (f"{SB.url}/storage/v1/object/public/bukti-pembayaran/{nama}",
                    f"{SB.url}/storage/v1/object/bukti-pembayaran/{nama}"):
            with self.subTest(url=url), self.assertRaises(urlerror.HTTPError):
                urlrequest.urlopen(url)

    def test_aturan_satu_pembayaran_aktif_tanpa_upload(self):
        oid, cid = self._pesanan_baru()
        c = self.klien("customer", cid)
        self.assertEqual(self.kirim(c, self._url(oid), "bukti", png(), form={"metode_pembayaran": "QRIS"}).status_code, 201)
        r = self.kirim(c, self._url(oid), "bukti", png((1, 1, 1)), form={"metode_pembayaran": "QRIS"})
        self.assertEqual(r.status_code, 409)
        self.assertEqual(SB.jumlah("POST"), 1, "upload kedua ditolak SEBELUM file dikirim")
        self.assertEqual(self.nilai("SELECT count(*) FROM pembayaran WHERE pesanan_id = :o", o=oid), 1)

    def test_customer_lain_tidak_dapat_upload(self):
        oid, cid = self._pesanan_baru()
        r = self.kirim(self.klien("customer", self.customer_lain(cid)), self._url(oid), "bukti", png(),
                       form={"metode_pembayaran": "QRIS"})
        self.assertEqual(r.status_code, 404)
        self.assertEqual(SB.jumlah("POST"), 0)

    def test_bukti_lama_tetap_setelah_ditolak(self):
        oid, cid = self._pesanan_ditolak()
        lama = db.session.execute(text("SELECT pembayaran_id, bukti_pembayaran, status_pembayaran FROM pembayaran "
                                       "WHERE pesanan_id = :o ORDER BY 1"), {"o": oid}).all()
        nama_lama = lama[-1].bukti_pembayaran.split("/")[-1]
        SB.objek[("bukti-pembayaran", nama_lama)] = (b"bukti-lama", "image/png")
        r = self.kirim(self.klien("customer", cid), self._url(oid), "bukti", png(),
                       form={"metode_pembayaran": "Transfer Bank"})
        self.assertEqual(r.status_code, 201, r.get_json())
        sesudah = db.session.execute(text("SELECT pembayaran_id, bukti_pembayaran, status_pembayaran FROM pembayaran "
                                          "WHERE pesanan_id = :o ORDER BY 1"), {"o": oid}).all()
        self.assertEqual(sesudah[:len(lama)], lama, "baris lama tidak berubah")
        self.assertEqual(len(sesudah), len(lama) + 1)
        self.assertEqual(SB.objek[("bukti-pembayaran", nama_lama)][0], b"bukti-lama")
        self.assertEqual(SB.jumlah("DELETE"), 0)

    def test_supabase_gagal_tidak_ada_baris(self):
        oid, cid = self._pesanan_baru()
        SB.gagal_upload = True
        r = self.kirim(self.klien("customer", cid), self._url(oid), "bukti", png(), form={"metode_pembayaran": "QRIS"})
        self.assertEqual(r.status_code, 503)
        self.assertEqual(self.nilai("SELECT count(*) FROM pembayaran WHERE pesanan_id = :o", o=oid), 0)
        self.assertEqual(SB.objek, {})

    def test_database_gagal_asli_objek_baru_dihapus(self):
        # Error PostgreSQL ASLI: mime_type di luar CHECK chk_pembayaran_mime_type
        oid, cid = self._pesanan_ditolak()
        def save_rusak(*a, **k):
            saved = save_image_asli(*a, **k)
            return {**saved, "mime_type": "image/gif"}
        SB.objek[("bukti-pembayaran", "bukti-lama-uji.png")] = (b"lama", "image/png")
        with mock.patch.object(svc_bayar, "save_image", save_rusak):
            r = self.kirim(self.klien("customer", cid), self._url(oid), "bukti", png(),
                           form={"metode_pembayaran": "QRIS"})
        self.assertEqual(r.status_code, 500)
        self.assertEqual(SB.jumlah("POST"), 1)
        self.assertEqual(SB.kunci_di("bukti-pembayaran"), ["bukti-lama-uji.png"], "hanya objek baru dihapus")
        self.assertEqual(self.nilai("SELECT count(*) FROM pembayaran WHERE pesanan_id = :o "
                                    "AND status_pembayaran = 'Pending'", o=oid), 0)

    def test_database_gagal_dan_hapus_gagal_tercatat(self):
        oid, cid = self._pesanan_baru()
        def save_rusak(*a, **k):
            return {**save_image_asli(*a, **k), "mime_type": "image/gif"}
        SB.gagal_hapus = True
        with mock.patch.object(svc_bayar, "save_image", save_rusak), \
                self.assertLogs(app.logger, "ERROR") as log:
            r = self.kirim(self.klien("customer", cid), self._url(oid), "bukti", png(),
                           form={"metode_pembayaran": "QRIS"})
        self.assertEqual(r.status_code, 500)
        teks = "\n".join(log.output)
        self.assertIn("OBJEK_YATIM", teks)
        self.assertIn(SB.kunci_di("bukti-pembayaran")[0], teks)
        self.assertNotIn(KUNCI, teks)

    def test_idempotency_key(self):
        oid, cid = self._pesanan_baru()
        c = self.klien("customer", cid)
        kunci, data = "3f2504e0-4f89-41d3-9a0c-0305e82c3301", png()
        r1 = self.kirim(c, self._url(oid), "bukti", data, form={"metode_pembayaran": "QRIS"}, kunci=kunci)
        r2 = self.kirim(c, self._url(oid), "bukti", data, form={"metode_pembayaran": "QRIS"}, kunci=kunci)
        self.assertEqual((r1.status_code, r2.status_code), (201, 200))
        self.assertTrue(r2.get_json()["data"]["duplikat"])
        self.assertEqual(r1.get_json()["data"]["pembayaran_id"], r2.get_json()["data"]["pembayaran_id"])
        self.assertEqual(SB.jumlah("POST"), 1)
        self.assertEqual(self.nilai("SELECT count(*) FROM pembayaran WHERE pesanan_id = :o", o=oid), 1)
        r3 = self.kirim(c, self._url(oid), "bukti", png((9, 9, 9)), form={"metode_pembayaran": "QRIS"}, kunci=kunci)
        self.assertEqual(r3.status_code, 409)
        self.assertEqual(SB.jumlah("POST"), 1)


# ---------------------------------------------------------------------
class UjiBuktiPenerimaan(Dasar):
    def _pesanan(self):
        return self.satu(
            "SELECT p.pesanan_id, p.customer_id FROM pesanan p JOIN pengiriman k USING (pesanan_id) "
            "WHERE p.status_pesanan = 'Shipped' AND k.status_pengiriman = 'Shipped' AND coalesce("
            "(SELECT t.status_bukti FROM bukti_penerimaan t WHERE t.pesanan_id = p.pesanan_id "
            " ORDER BY t.bukti_penerimaan_id DESC LIMIT 1), 'Rejected') = 'Rejected' "
            "ORDER BY p.pesanan_id DESC LIMIT 1")

    def _url(self, oid):
        return f"/api/bukti-penerimaan/upload/{oid}"

    def test_upload_path_status_dan_hak_akses(self):
        oid, cid = self._pesanan()
        lama = db.session.execute(text("SELECT bukti_penerimaan_id, path_bukti, status_bukti FROM bukti_penerimaan "
                                       "WHERE pesanan_id = :o ORDER BY 1"), {"o": oid}).all()
        c = self.klien("customer", cid)
        r = self.kirim(c, self._url(oid), "bukti", png())
        self.assertEqual(r.status_code, 201, r.get_json())
        bid = r.get_json()["data"]["bukti_penerimaan_id"]
        row = self.satu("SELECT path_bukti, status_bukti, mime_type FROM bukti_penerimaan "
                        "WHERE bukti_penerimaan_id = :b", b=bid)
        nama = row.path_bukti.split("/")[-1]
        self.assertRegex(row.path_bukti, rf"^uploads/penerimaan/terima-{oid}-[0-9a-f]{{16}}\.png$")
        self.assertEqual((row.status_bukti, row.mime_type), ("Pending", "image/png"))
        self.assertEqual(SB.kunci_di("penerimaan"), [nama])
        # Upload saja tidak menyelesaikan pesanan
        self.assertEqual(self.satu("SELECT p.status_pesanan, k.status_pengiriman FROM pesanan p "
                                   "JOIN pengiriman k USING (pesanan_id) WHERE p.pesanan_id = :o", o=oid),
                         ("Shipped", "Shipped"))
        sesudah = db.session.execute(text("SELECT bukti_penerimaan_id, path_bukti, status_bukti FROM bukti_penerimaan "
                                          "WHERE pesanan_id = :o ORDER BY 1"), {"o": oid}).all()
        self.assertEqual(sesudah[:len(lama)], lama, "bukti lama tidak berubah")
        # Hak akses
        data = SB.objek[("penerimaan", nama)][0]
        self.assertEqual((c.get(f"/api/bukti-penerimaan/{bid}/foto").status_code), 200)
        self.assertEqual(app.test_client().get(f"/api/bukti-penerimaan/{bid}/foto").status_code, 401)
        self.assertEqual(self.klien("customer", self.customer_lain(cid))
                         .get(f"/api/bukti-penerimaan/{bid}/foto").status_code, 404)
        a = self.klien("admin", self.admin_id()).get(f"/api/admin/bukti-penerimaan/{bid}/foto")
        self.assertEqual((a.status_code, a.data), (200, data))
        with self.assertRaises(urlerror.HTTPError):
            urlrequest.urlopen(f"{SB.url}/storage/v1/object/public/penerimaan/{nama}")

    def test_status_bukan_shipped_ditolak_tanpa_upload(self):
        row = self.satu("SELECT pesanan_id, customer_id FROM pesanan WHERE status_pesanan = 'Waiting Payment' "
                        "ORDER BY pesanan_id DESC LIMIT 1")
        r = self.kirim(self.klien("customer", row.customer_id), self._url(row.pesanan_id), "bukti", png())
        self.assertEqual(r.status_code, 409)
        self.assertEqual(SB.jumlah("POST"), 0)

    def test_validasi_file(self):
        oid, cid = self._pesanan()
        r = self.kirim(self.klien("customer", cid), self._url(oid), "bukti", b"GIF89a....", "x.png")
        self.assertEqual(r.status_code, 422)
        self.assertEqual(SB.jumlah("POST"), 0)

    def test_database_gagal_asli_objek_baru_dihapus(self):
        oid, cid = self._pesanan()
        n0 = self.nilai("SELECT count(*) FROM bukti_penerimaan WHERE pesanan_id = :o", o=oid)
        def save_rusak(*a, **k):
            return {**save_image_asli(*a, **k), "mime_type": "image/gif"}
        SB.objek[("penerimaan", "terima-lama-uji.png")] = (b"lama", "image/png")
        with mock.patch.object(svc_terima, "save_image", save_rusak):
            r = self.kirim(self.klien("customer", cid), self._url(oid), "bukti", png())
        self.assertEqual(r.status_code, 500)
        self.assertEqual(SB.jumlah("POST"), 1)
        self.assertEqual(SB.kunci_di("penerimaan"), ["terima-lama-uji.png"])
        self.assertEqual(self.nilai("SELECT count(*) FROM bukti_penerimaan WHERE pesanan_id = :o", o=oid), n0)

    def test_supabase_gagal_tidak_ada_baris(self):
        oid, cid = self._pesanan()
        n0 = self.nilai("SELECT count(*) FROM bukti_penerimaan WHERE pesanan_id = :o", o=oid)
        SB.gagal_upload = True
        self.assertEqual(self.kirim(self.klien("customer", cid), self._url(oid), "bukti", png()).status_code, 503)
        self.assertEqual(self.nilai("SELECT count(*) FROM bukti_penerimaan WHERE pesanan_id = :o", o=oid), n0)

    def test_idempotency_key(self):
        oid, cid = self._pesanan()
        c = self.klien("customer", cid)
        kunci, data = "6fa459ea-ee8a-4ca4-894e-db77e160355e", png()
        r1 = self.kirim(c, self._url(oid), "bukti", data, kunci=kunci)
        r2 = self.kirim(c, self._url(oid), "bukti", data, kunci=kunci)
        self.assertEqual((r1.status_code, r2.status_code), (201, 200))
        self.assertEqual(SB.jumlah("POST"), 1)


if __name__ == "__main__":
    unittest.main(verbosity=2)
