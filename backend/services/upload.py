"""Validasi dan penyimpanan file gambar upload.

File disimpan lewat services/storage.py: Supabase Storage (bucket produk /
bukti-pembayaran / penerimaan) bila SUPABASE_URL dan SUPABASE_SECRET_KEY
diisi, atau folder UPLOAD_FOLDER (default backend/uploads/) untuk
pengembangan. Database hanya menyimpan path relatif uploads/<subfolder>/<nama>
dan metadatanya (format sama seperti sebelumnya).

Keamanan:
- Jenis file ditentukan dari ISI file, bukan dari nama file atau
  Content-Type kiriman browser, dalam dua lapis:
  1. signature (magic bytes) di awal file;
  2. gambar dibuka dan di-DECODE penuh dengan Pillow. File rusak/terpotong,
     file palsu, dan format lain (GIF, BMP, SVG, ...) ditolak.
- Dimensi diperiksa SEBELUM decoding (maks. 6000 px per sisi dan
  36 juta piksel) untuk mencegah "decompression bomb": file kecil yang
  memakan memori sangat besar saat dibuka.
- Hanya JPEG, PNG, dan WebP (sama dengan CHECK mime_type di database).
- Gambar animasi (PNG animasi/APNG, WebP animasi) DITOLAK. Pengecualian:
  JPEG multi-gambar (MPO) dari sebagian kamera HP bukan animasi, melainkan
  foto utama + gambar pendamping (pratinjau/kedalaman); yang disimpan foto
  utamanya sebagai JPEG biasa.
- Gambar yang lolos validasi DI-ENCODE ULANG tanpa metadata: EXIF
  (termasuk lokasi GPS, model kamera, waktu foto), XMP, dan komentar
  dibuang. Orientasi EXIF diterapkan lebih dulu ke piksel agar foto HP
  tidak tersimpan miring. Profil warna (ICC) dipertahankan agar warna
  tidak berubah. Yang disimpan di server adalah hasil encode ulang ini.
- Maksimal 5 MB (5242880 byte, sama dengan CHECK ukuran_file di database),
  baik file kiriman MAUPUN hasil encode ulang. JPEG/WebP dicoba pada
  beberapa tingkat kualitas yang tetap jernih (90 -> 80); jika masih di atas
  5 MB, atau PNG (lossless) hasilnya di atas 5 MB, upload ditolak.
- Nama file di server dibuat acak, jadi nama file kiriman tidak dipakai
  sebagai path (mencegah path traversal dan penimpaan file lain).
"""

import secrets
import warnings
from io import BytesIO
from pathlib import Path

from flask import Response, current_app
from PIL import Image, ImageOps
from werkzeug.utils import secure_filename

from models.constants import UKURAN_FILE_MAKS
from services import storage
from services.storage import PenyimpananGagal
from utils.responses import ApiError

_EXTENSIONS = {"image/jpeg": ".jpg", "image/png": ".png", "image/webp": ".webp"}
_ALLOWED_NAMES = (".jpg", ".jpeg", ".png", ".webp")
_PIL_FORMATS = {"JPEG": "image/jpeg", "PNG": "image/png", "WEBP": "image/webp"}
# Format yang dilaporkan Pillow -> mime. MPO = JPEG multi-gambar (bukan animasi).
_FOUND_MIME = {**_PIL_FORMATS, "MPO": "image/jpeg"}

MAX_SIDE = 6000              # piksel per sisi
MAX_PIXELS = 36_000_000      # lebar x tinggi (setara 6000 x 6000)


def detect_image_mime(head):
    if head.startswith(b"\xff\xd8\xff"):
        return "image/jpeg"
    if head.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png"
    if len(head) >= 12 and head[:4] == b"RIFF" and head[8:12] == b"WEBP":
        return "image/webp"
    return None


def _invalid(message):
    return ApiError(message, 422, {"gambar": message})


def inspect_image(data, expected_mime):
    """Buka dan decode gambar dengan Pillow. Mengembalikan (lebar, tinggi).

    Ditolak jika: bukan JPEG/PNG/WebP, format tidak sama dengan signature,
    gambar animasi, dimensi tidak wajar, atau gambar rusak/terpotong.
    """
    try:
        with warnings.catch_warnings():
            # Peringatan "decompression bomb" Pillow diperlakukan sebagai error
            warnings.simplefilter("error", Image.DecompressionBombWarning)

            with Image.open(BytesIO(data), formats=list(_PIL_FORMATS)) as image:
                found = _FOUND_MIME.get(image.format)
                width, height = image.size
                animated = image.format != "MPO" and (
                    getattr(image, "is_animated", False) or getattr(image, "n_frames", 1) > 1
                )
            if found != expected_mime:
                raise _invalid("Isi file tidak sesuai dengan format gambarnya.")
            if animated:
                raise _invalid(
                    "Gambar animasi tidak diizinkan. Unggah gambar diam (bukan animasi) "
                    "berformat JPG, PNG, atau WebP."
                )
            if not (1 <= width <= MAX_SIDE and 1 <= height <= MAX_SIDE) or width * height > MAX_PIXELS:
                raise _invalid(
                    f"Dimensi gambar {width}x{height} tidak diizinkan. "
                    f"Maksimal {MAX_SIDE}x{MAX_SIDE} piksel."
                )

            # verify() memeriksa struktur file; load() men-decode seluruh piksel
            # (menangkap file terpotong/rusak yang lolos verify()).
            # MPO dibuka lewat pembaca JPEG (Pillow tidak punya pembuka "MPO" sendiri)
            pil_format = "JPEG" if image.format == "MPO" else image.format
            with Image.open(BytesIO(data), formats=[pil_format]) as image:
                image.verify()
            with Image.open(BytesIO(data), formats=[pil_format]) as image:
                image.load()
    except ApiError:
        raise
    except Exception:  # Pillow memakai banyak jenis exception untuk file rusak
        raise _invalid("File gambar rusak atau tidak dapat dibaca.")
    return width, height


# Urutan percobaan encode JPEG/WebP. Percobaan pertama kualitas 90 dengan
# warna penuh 4:4:4 agar teks kecil (mis. nominal di foto bukti transfer)
# tetap tajam. Hanya jika hasilnya > 5 MB, dicoba setelan yang lebih hemat
# namun tetap jernih. Tidak pernah di bawah kualitas 80.
_JPEG_ATTEMPTS = (
    {"quality": 90, "subsampling": 0},
    {"quality": 90, "subsampling": 2},
    {"quality": 85, "subsampling": 2},
    {"quality": 80, "subsampling": 2},
)
_WEBP_ATTEMPTS = ({"quality": 90}, {"quality": 85}, {"quality": 80})


def _too_large():
    message = "Ukuran gambar setelah diproses melebihi 5 MB. Perkecil resolusi gambar lalu coba lagi."
    return ApiError(message, 413, {"gambar": message})


def strip_metadata(data, mime_type, max_bytes=None):
    """Encode ulang gambar TANPA metadata. Mengembalikan (bytes, (lebar, tinggi)).

    Dipanggil setelah inspect_image(), jadi gambar sudah pasti valid dan
    bukan animasi. Format tetap sama (JPEG tetap JPEG, dst.). Hasil dijamin
    tidak melebihi max_bytes (default 5 MB); jika tidak bisa, ApiError 413.
    """
    max_bytes = UKURAN_FILE_MAKS if max_bytes is None else max_bytes
    fmt = {mime: name for name, mime in _PIL_FORMATS.items()}[mime_type]
    # MPO (JPEG multi-gambar) terbuka lewat pembaca JPEG; load() hanya
    # memuat frame 0 = foto utama, gambar pendampingnya tidak ikut disimpan.
    with Image.open(BytesIO(data), formats=[fmt]) as source:
        source.load()
        icc_profile = source.info.get("icc_profile")
        transparency = source.info.get("transparency")
        # Terapkan orientasi EXIF ke piksel, hasilnya salinan baru
        image = ImageOps.exif_transpose(source)

    # Pillow menyalin sebagian info (mis. komentar JPEG, XMP) saat menyimpan;
    # dikosongkan agar tidak ada metadata yang ikut.
    image.info = {}
    params = {}
    if icc_profile:
        params["icc_profile"] = icc_profile

    if fmt == "JPEG":
        if image.mode not in ("RGB", "L", "CMYK"):
            image = image.convert("RGB")
        # Sengaja TANPA optimize=True: pada Pillow 13 buffer encoder optimize
        # hanya lebar x tinggi byte, sehingga gambar sangat detail (4:4:4)
        # gagal disimpan ("broken data stream"). Batas 5 MB tetap dijaga oleh
        # urutan percobaan kualitas di bawah.
        attempts = _JPEG_ATTEMPTS
    elif fmt == "PNG":
        params["optimize"] = True
        if transparency is not None:
            params["transparency"] = transparency
        attempts = ({},)  # lossless: tidak ada tingkat kualitas
    else:  # WEBP
        if image.mode not in ("RGB", "RGBA"):
            image = image.convert("RGBA" if "A" in image.getbands() else "RGB")
        params["method"] = 4
        attempts = _WEBP_ATTEMPTS

    for attempt in attempts:
        output = BytesIO()
        # tanpa exif=, xmp=, comment=, pnginfo= -> metadata tidak ikut
        image.save(output, fmt, **params, **attempt)
        encoded = output.getvalue()
        if len(encoded) <= max_bytes:
            return encoded, image.size
    raise _too_large()


def upload_root():
    return storage.upload_root()


def _penyimpanan_tidak_tersedia():
    return ApiError("Penyimpanan file sedang tidak tersedia. Silakan coba lagi beberapa saat lagi.", 503)


def save_image(file_storage, subfolder, prefix):
    """Validasi dan simpan gambar. Mengembalikan metadata untuk database:
    {path, nama_file, mime_type, ukuran_file}."""
    if file_storage is None or not file_storage.filename:
        raise ApiError("Pilih file gambar terlebih dahulu.", 422, {"gambar": "File gambar wajib diisi."})

    original_name = file_storage.filename
    if not original_name.lower().endswith(_ALLOWED_NAMES):
        raise ApiError("Format file harus JPG, PNG, atau WebP.", 422,
                       {"gambar": "Format file harus JPG, PNG, atau WebP."})

    data = file_storage.stream.read(UKURAN_FILE_MAKS + 1)
    if not data:
        raise ApiError("File gambar kosong.", 422, {"gambar": "File gambar kosong."})
    if len(data) > UKURAN_FILE_MAKS:
        raise ApiError("Ukuran file maksimal 5 MB.", 413, {"gambar": "Ukuran file maksimal 5 MB."})

    mime_type = detect_image_mime(data[:16])
    if mime_type is None:
        raise ApiError("File bukan gambar JPG, PNG, atau WebP yang valid.", 422,
                       {"gambar": "File bukan gambar JPG, PNG, atau WebP yang valid."})
    inspect_image(data, mime_type)
    data, (width, height) = strip_metadata(data, mime_type)
    if len(data) > UKURAN_FILE_MAKS:  # pengaman ganda; strip_metadata sudah menjamin
        raise _too_large()

    filename = f"{secure_filename(prefix)[:40] or 'file'}-{secrets.token_hex(8)}{_EXTENSIONS[mime_type]}"
    try:
        # Supabase: x-upsert false (tidak pernah menimpa); lokal: tulis atomik.
        # Gagal di sini -> belum ada baris database yang merujuk file ini.
        storage.simpan(subfolder, filename, data, mime_type)
    except PenyimpananGagal as exc:
        current_app.logger.error("Upload %s/%s gagal: %s", subfolder, filename, exc)
        raise _penyimpanan_tidak_tersedia() from None

    return {
        "path": f"uploads/{subfolder}/{filename}",
        "nama_file": (secure_filename(original_name) or filename)[:255],
        "mime_type": mime_type,
        "ukuran_file": len(data),
        "lebar": width,
        "tinggi": height,
    }


def delete_upload(relative_path):
    """Hapus file hasil upload (Supabase dan/atau file lokal lama). Path di
    luar uploads/<subfolder>/ (misalnya gambar bawaan frontend images/...)
    tidak pernah dihapus. Gagal -> dicatat sebagai OBJEK_YATIM."""
    bagian = storage.urai_path(relative_path)
    if bagian is None:
        return False
    if storage.hapus(*bagian):
        return True
    storage.catat_objek_yatim(*bagian, "penghapusan gagal")
    return False


def kirim_file_privat(relative_path, subfolder, mime_type=None):
    """Kirim file upload PRIVAT (bukti pembayaran / bukti penerimaan).

    Backend menjadi proxy: file diambil dari bucket PRIVATE dengan secret key
    di server (atau dari folder lokal untuk file lama), lalu dikirim ke
    browser. Tidak ada URL publik/signed URL yang keluar ke browser.
    Hanya path uploads/<subfolder>/<nama> yang dilayani; path lain (mis.
    data contoh 'sample/...' atau upaya path traversal) dijawab 404.
    Pemanggil WAJIB sudah memeriksa hak akses (pemilik pesanan atau Admin).
    Respons tidak boleh di-cache (data pribadi)."""
    bagian = storage.urai_path(relative_path)
    if bagian is None or bagian[0] != subfolder:
        raise ApiError("File bukti tidak tersedia.", 404)
    try:
        data = storage.baca(*bagian)
    except PenyimpananGagal as exc:
        current_app.logger.error("Baca bukti %s/%s gagal: %s", subfolder, bagian[1], exc)
        raise _penyimpanan_tidak_tersedia() from None
    if data is None:
        raise ApiError("File bukti tidak tersedia.", 404)
    nama = Path(bagian[1]).name
    response = Response(data, mimetype=mime_type or "application/octet-stream")
    response.headers["Content-Disposition"] = f'inline; filename="{nama}"'
    response.headers["Cache-Control"] = "private, no-store"
    response.headers["X-Content-Type-Options"] = "nosniff"
    return response
