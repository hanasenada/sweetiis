"""Validasi input.

Aturan disamakan dengan frontend (customer-account.js) agar pesan error di
browser dan server konsisten, dan dibatasi sesuai panjang kolom database.
"""

import re
from datetime import date
from decimal import Decimal, InvalidOperation
import unicodedata

from flask import request

from models.constants import JENIS_KELAMIN
from utils.responses import ApiError

MIN_PASSWORD_LENGTH = 8
MAX_PASSWORD_LENGTH = 128  # mencegah hashing teks yang sangat panjang

_NAME_SYMBOLS = set(" .'\u2019-")
_EMAIL_RE = re.compile(r"^[^\s@]+@[^\s@]+\.[^\s@]+$")


def json_body():
    """Isi request JSON berupa object. Selain itu 400.

    Mewajibkan Content-Type application/json juga mencegah form HTML dari
    situs lain mengirim request ke API ini (perlindungan dasar CSRF).
    """
    if not request.is_json:
        raise ApiError("Request harus berupa JSON (Content-Type: application/json).", 415)
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        raise ApiError("Format JSON tidak valid.", 400)
    return data


def clean(value):
    return "" if value is None else str(value).strip()


def normalize_email(value):
    return clean(value).lower()


def _is_valid_name(name):
    """Setara regex frontend ^\\p{L}[\\p{L}\\p{M} .'’-]*$ :
    diawali huruf, lalu huruf, tanda diakritik, spasi, . ' ’ atau -."""
    if not name[0].isalpha():
        return False
    return all(
        ch.isalpha() or unicodedata.category(ch).startswith("M") or ch in _NAME_SYMBOLS
        for ch in name[1:]
    )


def validate_name(value):
    name = clean(value)
    if not name:
        return "Nama lengkap wajib diisi."
    if any(ch.isdigit() for ch in name):
        return "Nama tidak boleh mengandung angka."
    if not _is_valid_name(name):
        return "Nama hanya boleh berisi huruf, spasi, titik, tanda hubung (-), atau apostrof (')."
    if len(name) > 100:
        return "Nama maksimal 100 karakter."
    return ""


def validate_email(value):
    email = normalize_email(value)
    if not email:
        return "Email wajib diisi."
    if len(email) > 150 or not _EMAIL_RE.match(email):
        return "Format email tidak valid."
    return ""


def validate_phone(value):
    phone = clean(value)
    if not phone:
        return "Nomor HP wajib diisi."
    if not phone.isascii() or not phone.isdigit():
        return "Nomor HP hanya boleh berisi angka."
    if not 8 <= len(phone) <= 15:
        return "Nomor HP harus terdiri dari 8–15 angka."
    return ""


def validate_address(value, required=True):
    address = clean(value)
    if not address:
        return "Alamat tidak boleh kosong." if required else ""
    if len(address) > 300:
        return "Alamat maksimal 300 karakter."
    return ""


def validate_gender(value, required=True):
    if value in (None, ""):
        return "Pilih jenis kelamin." if required else ""
    if value not in JENIS_KELAMIN:
        return "Jenis kelamin harus Laki-laki atau Perempuan."
    return ""


def validate_password(value):
    # Password tidak di-strip: spasi termasuk bagian password
    password = "" if value is None else str(value)
    if not password:
        return "Password wajib diisi."
    if len(password) < MIN_PASSWORD_LENGTH:
        return f"Password minimal {MIN_PASSWORD_LENGTH} karakter."
    if len(password) > MAX_PASSWORD_LENGTH:
        return f"Password maksimal {MAX_PASSWORD_LENGTH} karakter."
    return ""


MIN_ADMIN_PASSWORD_LENGTH = 12


def validate_admin_password(value, email=""):
    """Aturan password Admin (lebih ketat dari Customer karena Admin dapat
    mengubah stok, pembayaran, dan pesanan): minimal 12 karakter, memuat
    huruf dan angka, bukan satu karakter berulang, dan tidak memuat nama
    email Admin. Dipakai flask set-admin-password dan endpoint ganti password."""
    message = validate_password(value)
    if message:
        return message
    password = str(value)
    if len(password) < MIN_ADMIN_PASSWORD_LENGTH:
        return f"Password Admin minimal {MIN_ADMIN_PASSWORD_LENGTH} karakter."
    if not any(ch.isalpha() for ch in password) or not any(ch.isdigit() for ch in password):
        return "Password Admin wajib memuat huruf dan angka."
    if len(set(password)) < 4:
        return "Password Admin terlalu mudah ditebak."
    lokal = clean(email).lower().split("@")[0]
    if len(lokal) >= 3 and lokal in password.lower():
        return "Password Admin tidak boleh memuat nama email Admin."
    return ""


def raise_if_errors(errors):
    errors = {field: msg for field, msg in errors.items() if msg}
    if errors:
        # Pesan utama = error pertama, seperti perilaku frontend
        raise ApiError(next(iter(errors.values())), 422, errors)


# ---------------------------------------------------------------------
# Angka, teks bebas, dan parameter query
# ---------------------------------------------------------------------

MAX_INT = 2147483647                      # batas kolom INTEGER PostgreSQL
MAX_MONEY = Decimal("9999999999.99")      # batas kolom NUMERIC(12,2)


def parse_money(value, label="Harga"):
    """(Decimal, "") jika valid, selain itu (None, pesan error)."""
    if value is None or isinstance(value, bool) or (isinstance(value, str) and not value.strip()):
        return None, f"{label} wajib diisi."
    try:
        amount = Decimal(str(value).strip())
    except InvalidOperation:
        return None, f"{label} harus berupa angka."
    if not amount.is_finite():
        return None, f"{label} harus berupa angka."
    if amount < 0:
        return None, f"{label} tidak boleh negatif."
    if amount.as_tuple().exponent < -2:
        return None, f"{label} maksimal 2 angka di belakang koma."
    if amount > MAX_MONEY:
        return None, f"{label} terlalu besar."
    return amount.quantize(Decimal("0.01")), ""


def parse_int(value, label, minimum=0, maximum=MAX_INT, required=True):
    """(int, "") jika valid, selain itu (None, pesan error).
    Menerima 5 atau "5"; menolak 5.5, "5a", dan true/false."""
    if value is None or (isinstance(value, str) and not value.strip()):
        return None, (f"{label} wajib diisi." if required else "")
    if isinstance(value, bool) or isinstance(value, float) and not value.is_integer():
        return None, f"{label} harus berupa bilangan bulat."
    try:
        number = int(str(value).strip()) if not isinstance(value, float) else int(value)
    except ValueError:
        return None, f"{label} harus berupa bilangan bulat."
    if number < minimum:
        return None, f"{label} minimal {minimum}."
    if number > maximum:
        return None, f"{label} maksimal {maximum}."
    return number, ""


def validate_text(value, label, max_length, required=False):
    text_value = clean(value)
    if not text_value:
        return f"{label} wajib diisi." if required else ""
    if len(text_value) > max_length:
        return f"{label} maksimal {max_length} karakter."
    return ""


def query_bool(name):
    value = request.args.get(name)
    if value is None or value == "":
        return None
    if value.lower() in ("1", "true", "ya", "yes"):
        return True
    if value.lower() in ("0", "false", "tidak", "no"):
        return False
    raise ApiError(f"Parameter {name} harus true atau false.", 422)


def query_int(name, label, minimum=0, maximum=MAX_INT, default=None):
    raw = request.args.get(name)
    if raw is None or raw == "":
        return default
    number, message = parse_int(raw, label, minimum, maximum)
    if message:
        raise ApiError(message, 422, {name: message})
    return number


def query_money(name, label):
    raw = request.args.get(name)
    if raw is None or raw == "":
        return None
    amount, message = parse_money(raw, label)
    if message:
        raise ApiError(message, 422, {name: message})
    return amount


def pagination_args(default_per_page=20, max_per_page=100):
    page = query_int("page", "Halaman", minimum=1, default=1)
    per_page = query_int("per_page", "Jumlah per halaman", minimum=1,
                         maximum=max_per_page, default=default_per_page)
    return page, per_page


def escape_like(value):
    """Escape % dan _ agar teks pencarian tidak dianggap wildcard."""
    return value.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


def query_date(name):
    """Parameter query tanggal YYYY-MM-DD -> date, atau None jika kosong."""
    raw = request.args.get(name)
    if not raw:
        return None
    try:
        return date.fromisoformat(raw)
    except ValueError:
        raise ApiError(f"Format tanggal {name} harus YYYY-MM-DD.", 422, {name: "Format YYYY-MM-DD."})
