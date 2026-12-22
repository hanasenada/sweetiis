"""Blueprint akun: profil Customer dan ganti password Admin.

Endpoint (JSON; perubahan data wajib header X-CSRF-Token, lihat utils/csrf.py):
  GET   /api/customer/profil   Profil Customer yang sedang login
  PATCH /api/customer/profil   Ubah profil Customer yang sedang login
  POST  /api/admin/password    Ganti password Admin yang sedang login

Pemilik data SELALU diambil dari session login, tidak pernah dari isi
request: kolom customer_id, email, password, dan kolom lain yang tidak
tercantum di PROFIL_DAPAT_DIUBAH ditolak dengan 422.
"""

from flask import Blueprint, current_app, g

from extensions import db
from utils.csrf import csrf_token
from utils.responses import ApiError, success
from utils.security import (
    ROLE_ADMIN,
    admin_required,
    customer_required,
    hash_password,
    login_user,
    verify_password,
)
from utils.validators import (
    clean,
    json_body,
    raise_if_errors,
    validate_address,
    validate_admin_password,
    validate_gender,
    validate_name,
    validate_phone,
)

akun_bp = Blueprint("akun", __name__, url_prefix="/api")

# Kolom tabel customer yang boleh diubah Customer sendiri.
# email tidak dapat diubah (dipakai untuk login dan identitas pesanan).
PROFIL_DAPAT_DIUBAH = ("nama", "no_telepon", "jenis_kelamin", "alamat")
_VALIDATOR = {
    "nama": validate_name,
    "no_telepon": validate_phone,
    "jenis_kelamin": validate_gender,
    # Alamat boleh dikosongkan (kolom alamat boleh NULL)
    "alamat": lambda v: validate_address(v, required=False),
}


@akun_bp.get("/customer/profil")
@customer_required
def profil_saya():
    return success(g.current_user.to_dict())


@akun_bp.patch("/customer/profil")
@customer_required
def ubah_profil():
    data = json_body()
    errors = {k: "Kolom ini tidak dapat diubah." for k in data if k not in PROFIL_DAPAT_DIUBAH}
    if errors:
        raise ApiError("Ada kolom yang tidak dapat diubah: " + ", ".join(sorted(errors)) + ".", 422, errors)
    if not data:
        raise ApiError("Tidak ada data profil yang dikirim.", 422)
    for kolom, nilai in data.items():
        if nilai is not None and not isinstance(nilai, str):
            errors[kolom] = "Nilai harus berupa teks."
        else:
            errors[kolom] = _VALIDATOR[kolom](nilai)
    raise_if_errors(errors)

    customer = g.current_user  # SELALU Customer yang sedang login
    for kolom, nilai in data.items():
        nilai = clean(nilai)
        if kolom == "alamat":
            nilai = nilai or None
        setattr(customer, kolom, nilai)
    db.session.commit()
    return success(customer.to_dict(), "Profil berhasil diperbarui.")


def _cek_batas_ganti_password(admin_id):
    limiter = current_app.extensions["sweetiis_password_limiter"]
    allowed, retry_after = limiter.hit(f"ganti-password:admin:{admin_id}")
    if not allowed:
        raise ApiError(
            f"Terlalu banyak percobaan ganti password. Coba lagi dalam {retry_after} detik.",
            429, headers={"Retry-After": str(retry_after)},
        )


@akun_bp.post("/admin/password")
@admin_required
def ganti_password_admin():
    """{"password_lama", "password_baru", "konfirmasi"}.

    Berhasil -> hash baru disimpan, session ini diganti dengan session baru
    (ID dan token CSRF baru, dikembalikan di respons), dan semua session lain
    akun ini (perangkat lain) otomatis tidak berlaku (utils/security.py "pv").
    """
    admin = g.current_user
    _cek_batas_ganti_password(admin.admin_id)
    data = json_body()
    lama, baru, konfirmasi = data.get("password_lama"), data.get("password_baru"), data.get("konfirmasi")

    if not isinstance(lama, str) or not lama:
        raise ApiError("Password saat ini wajib diisi.", 422, {"password_lama": "Password saat ini wajib diisi."})
    if not verify_password(admin.password_hash, lama):
        raise ApiError("Password saat ini salah.", 422, {"password_lama": "Password saat ini salah."})

    errors = {"password_baru": validate_admin_password(baru if isinstance(baru, str) else "", admin.email)}
    if not errors["password_baru"]:
        if baru == lama:
            errors["password_baru"] = "Password baru harus berbeda dari password saat ini."
        elif konfirmasi != baru:
            errors["konfirmasi"] = "Konfirmasi password tidak sama."
    raise_if_errors(errors)

    admin.password_hash = hash_password(baru)
    db.session.commit()
    login_user(ROLE_ADMIN, admin)  # session baru untuk browser ini
    return success({"csrf_token": csrf_token()},
                   "Password berhasil diganti. Login di perangkat lain telah diakhiri.")
