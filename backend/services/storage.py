"""Tempat penyimpanan file upload: Supabase Storage atau folder lokal.

Format path di DATABASE TIDAK BERUBAH (data lama tetap berlaku):

    uploads/<subfolder>/<nama_file>

    subfolder    folder lokal (lama)       bucket Supabase (baru)
    -----------  ------------------------  ------------------------------------
    produk       UPLOAD_FOLDER/produk/     SUPABASE_BUCKET_PRODUK      (PUBLIC)
    pembayaran   UPLOAD_FOLDER/pembayaran/ SUPABASE_BUCKET_PEMBAYARAN  (PRIVATE)
    penerimaan   UPLOAD_FOLDER/penerimaan/ SUPABASE_BUCKET_PENERIMAAN  (PRIVATE)

Object key di bucket = <nama_file> saja (tanpa folder). Nama file selalu
dibuat acak oleh services/upload.py, sehingga file lama (lokal) dan baru
(Supabase) tidak pernah bertabrakan.

Mode (config.STORAGE_BACKEND):
- "supabase": file BARU disimpan di Supabase. Saat membaca/menghapus, file
  lama yang masih ada di folder lokal tetap dilayani (masa transisi).
- "local": perilaku lama (folder UPLOAD_FOLDER), untuk pengembangan.

Keamanan:
- SUPABASE_SECRET_KEY hanya dipakai di server (header apikey); tidak pernah
  dikirim ke browser, dicetak, atau dicatat di log.
- Bukti pembayaran/penerimaan TIDAK pernah diberi URL publik atau signed
  URL: browser selalu mengambilnya lewat endpoint backend yang memeriksa hak
  akses (lihat services/upload.kirim_file_privat).
- Nama file divalidasi ketat (huruf, angka, . _ -) sebelum dipakai sebagai
  path lokal atau object key: tidak ada path traversal.
- Upload memakai x-upsert: false -> objek yang sudah ada tidak pernah ditimpa.

PostgreSQL dan Supabase BUKAN satu transaksi atomik. Urutan pemanggil:
upload objek -> simpan database -> (gagal) hapus objek baru. Jika penghapusan
juga gagal, log level ERROR dengan penanda OBJEK_YATIM (lihat
catat_objek_yatim) dan perintah `flask storage-yatim` dapat mendaftar objek
yang tidak dirujuk database.
"""

import json
import os
import re
from pathlib import Path
from urllib import error as urlerror
from urllib import parse, request as urlrequest

from flask import current_app

SUBFOLDER_BUCKET = {
    "produk": "SUPABASE_BUCKET_PRODUK",
    "pembayaran": "SUPABASE_BUCKET_PEMBAYARAN",
    "penerimaan": "SUPABASE_BUCKET_PENERIMAAN",
}
SUBFOLDER_PUBLIK = frozenset({"produk"})

_NAMA_AMAN = re.compile(r"^[A-Za-z0-9_-][A-Za-z0-9._-]{0,254}$")
_PATH_UPLOAD = re.compile(r"^uploads/(produk|pembayaran|penerimaan)/([^/\\]+)$")


class PenyimpananGagal(Exception):
    """Layanan penyimpanan tidak dapat dihubungi atau menolak permintaan.
    Pesan tidak pernah memuat secret key."""


# ---------------------------------------------------------------------
# Path dan nama
# ---------------------------------------------------------------------

def nama_aman(nama):
    return bool(nama) and bool(_NAMA_AMAN.match(nama)) and ".." not in nama


def urai_path(relative_path):
    """'uploads/<subfolder>/<nama>' -> (subfolder, nama); selain itu None."""
    cocok = _PATH_UPLOAD.match(relative_path or "")
    if not cocok or not nama_aman(cocok.group(2)):
        return None
    return cocok.group(1), cocok.group(2)


def path_db(subfolder, nama):
    return f"uploads/{subfolder}/{nama}"


def mode():
    return current_app.config.get("STORAGE_BACKEND", "local")


def bucket(subfolder):
    return current_app.config[SUBFOLDER_BUCKET[subfolder]]


# ---------------------------------------------------------------------
# Folder lokal (perilaku lama, juga untuk file lama selama transisi)
# ---------------------------------------------------------------------

def upload_root():
    return Path(current_app.config["UPLOAD_FOLDER"]).resolve()


def file_lokal(subfolder, nama):
    """Path file lokal jika file itu ADA dan berada tepat di folder
    subfoldernya; selain itu None."""
    if subfolder not in SUBFOLDER_BUCKET or not nama_aman(nama):
        return None
    folder = (upload_root() / subfolder).resolve()
    target = (folder / nama).resolve()
    if target.parent != folder or not target.is_file():
        return None
    return target


def _simpan_lokal(subfolder, nama, data):
    folder = upload_root() / subfolder
    folder.mkdir(parents=True, exist_ok=True)
    target = folder / nama
    temporary = target.with_suffix(target.suffix + ".tmp")
    temporary.write_bytes(data)
    os.replace(temporary, target)  # file baru muncul utuh, tidak setengah tertulis


def _hapus_lokal(subfolder, nama):
    target = file_lokal(subfolder, nama)
    if target is None:
        return False
    try:
        target.unlink()
        return True
    except OSError:
        return False


# ---------------------------------------------------------------------
# Supabase Storage (REST API, tanpa library tambahan)
# ---------------------------------------------------------------------

def _url_objek(*bagian):
    base = current_app.config["SUPABASE_URL"]
    return base + "/storage/v1/object/" + "/".join(parse.quote(b, safe="") for b in bagian)


def _panggil(method, url, data=None, headers=None):
    """Kirim request ke Supabase. Mengembalikan (status, body). Error jaringan
    -> PenyimpananGagal (pesan tanpa secret key dan tanpa header)."""
    key = current_app.config["SUPABASE_SECRET_KEY"]
    semua = {"apikey": key, "Authorization": f"Bearer {key}"}
    semua.update(headers or {})
    req = urlrequest.Request(url, data=data, method=method, headers=semua)
    try:
        with urlrequest.urlopen(req, timeout=current_app.config.get("SUPABASE_TIMEOUT", 20)) as resp:
            return resp.status, resp.read()
    except urlerror.HTTPError as exc:
        try:
            body = exc.read()
        except Exception:  # noqa: BLE001
            body = b""
        return exc.code, body
    except (urlerror.URLError, TimeoutError, OSError) as exc:
        alasan = getattr(exc, "reason", exc)
        raise PenyimpananGagal(f"Supabase Storage tidak dapat dihubungi ({type(alasan).__name__}).") from None


def _ringkas(status, body):
    """Ringkasan error yang aman untuk log (kode saja, tanpa isi panjang)."""
    try:
        info = json.loads(body.decode("utf-8") or "{}")
        kode = info.get("error") or info.get("statusCode") or ""
        pesan = str(info.get("message") or "")[:120]
    except Exception:  # noqa: BLE001
        kode, pesan = "", ""
    return f"HTTP {status} {kode} {pesan}".strip()


def _tidak_ditemukan(status, body):
    if status == 404:
        return True
    if status == 400:
        teks = body[:500].decode("utf-8", "replace").lower()
        return "not_found" in teks or "not found" in teks or '"404"' in teks
    return False


def _sb_simpan(subfolder, nama, data, mime_type):
    headers = {"Content-Type": mime_type, "x-upsert": "false",
               "cache-control": "max-age=86400" if subfolder in SUBFOLDER_PUBLIK else "no-store"}
    try:
        status, body = _panggil("POST", _url_objek(bucket(subfolder), nama), data, headers)
    except PenyimpananGagal:
        # Hasil tidak pasti (mis. timeout setelah data terkirim): coba hapus
        # agar tidak ada objek tanpa baris database.
        if not _sb_hapus(subfolder, nama):
            catat_objek_yatim(subfolder, nama, "upload terputus")
        raise
    if status not in (200, 201):
        raise PenyimpananGagal(f"Upload ke bucket {bucket(subfolder)} ditolak ({_ringkas(status, body)}).")


def _sb_baca(subfolder, nama):
    status, body = _panggil("GET", _url_objek(bucket(subfolder), nama))
    if status == 200:
        return body
    if _tidak_ditemukan(status, body):
        return None
    raise PenyimpananGagal(f"Gagal membaca dari bucket {bucket(subfolder)} ({_ringkas(status, body)}).")


def _sb_hapus(subfolder, nama):
    """True jika objek sudah tidak ada setelah panggilan ini."""
    try:
        status, body = _panggil(
            "DELETE", _url_objek(bucket(subfolder)),
            json.dumps({"prefixes": [nama]}).encode(), {"Content-Type": "application/json"})
    except PenyimpananGagal:
        return False
    if status == 200:
        return True
    current_app.logger.warning("Hapus objek %s/%s gagal: %s", bucket(subfolder), nama, _ringkas(status, body))
    return False


def daftar_objek(subfolder, batas=1000):
    """Semua nama objek di bucket subfolder (untuk perintah storage-yatim)."""
    hasil, offset = [], 0
    while True:
        status, body = _panggil(
            "POST", current_app.config["SUPABASE_URL"] + "/storage/v1/object/list/"
            + parse.quote(bucket(subfolder), safe=""),
            json.dumps({"prefix": "", "limit": batas, "offset": offset,
                        "sortBy": {"column": "name", "order": "asc"}}).encode(),
            {"Content-Type": "application/json"})
        if status != 200:
            raise PenyimpananGagal(f"Gagal mendaftar bucket {bucket(subfolder)} ({_ringkas(status, body)}).")
        isi = json.loads(body.decode("utf-8") or "[]")
        hasil.extend(o["name"] for o in isi if o.get("id"))  # tanpa id = folder
        if len(isi) < batas:
            return hasil
        offset += batas


# ---------------------------------------------------------------------
# Antarmuka yang dipakai services/upload.py dan route
# ---------------------------------------------------------------------

def simpan(subfolder, nama, data, mime_type):
    """Simpan objek baru. Gagal -> PenyimpananGagal (tidak ada objek tersisa
    sejauh dapat dipastikan)."""
    if subfolder not in SUBFOLDER_BUCKET or not nama_aman(nama):
        raise ValueError("Subfolder atau nama file tidak valid.")
    if mode() == "supabase":
        _sb_simpan(subfolder, nama, data, mime_type)
    else:
        _simpan_lokal(subfolder, nama, data)


def baca(subfolder, nama):
    """Isi file (bytes) atau None jika tidak ada. File lokal lama didahulukan."""
    lokal = file_lokal(subfolder, nama)
    if lokal is not None:
        return lokal.read_bytes()
    if mode() == "supabase" and nama_aman(nama):
        return _sb_baca(subfolder, nama)
    return None


def hapus(subfolder, nama):
    """Hapus objek/file. True jika sudah tidak ada di tempat penyimpanan aktif."""
    if subfolder not in SUBFOLDER_BUCKET or not nama_aman(nama):
        return False
    lokal_ada = file_lokal(subfolder, nama) is not None
    terhapus_lokal = _hapus_lokal(subfolder, nama) if lokal_ada else False
    if mode() == "supabase":
        return _sb_hapus(subfolder, nama)
    return terhapus_lokal


def url_publik(nama):
    """URL publik Supabase untuk foto produk (bucket PUBLIC)."""
    return (current_app.config["SUPABASE_URL"] + "/storage/v1/object/public/"
            + parse.quote(bucket("produk"), safe="") + "/" + parse.quote(nama, safe=""))


def catat_objek_yatim(subfolder, nama, alasan):
    """Catat objek yang mungkin tersisa tanpa baris database. Hanya nama
    bucket dan object key (data acak), tanpa data pribadi atau kredensial."""
    tempat = bucket(subfolder) if mode() == "supabase" else f"lokal:{subfolder}"
    current_app.logger.error("OBJEK_YATIM tempat=%s key=%s alasan=%s", tempat, nama, alasan)
