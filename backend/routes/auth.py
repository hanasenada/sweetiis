"""Blueprint auth: registrasi, login, logout, dan status login.

Endpoint (semua menerima/mengembalikan JSON):
  POST /api/auth/customer/register  Daftar akun Customer (tidak langsung login)
  POST /api/auth/customer/login     Login Customer
  POST /api/auth/admin/login        Login Admin
  POST /api/auth/logout             Logout (Customer maupun Admin)
  GET  /api/auth/me                 Siapa yang sedang login (+ csrf_token)
  GET  /api/auth/csrf-token         Token CSRF untuk header X-CSRF-Token

Setelah login, setiap POST/PUT/PATCH/DELETE wajib mengirim header
X-CSRF-Token berisi csrf_token (lihat utils/csrf.py).
"""

from flask import Blueprint, current_app, request
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError

from extensions import db
from models import Admin, Customer
from utils.csrf import csrf_token
from utils.responses import ApiError, success
from utils.security import (
    ROLE_ADMIN,
    ROLE_CUSTOMER,
    burn_password_check,
    current_user,
    hash_password,
    login_user,
    logout_user,
    verify_password,
)
from utils.validators import (
    clean,
    json_body,
    normalize_email,
    raise_if_errors,
    validate_email,
    validate_gender,
    validate_name,
    validate_password,
    validate_phone,
)

auth_bp = Blueprint("auth", __name__, url_prefix="/api/auth")

LOGIN_FAILED = "Email atau password salah."


def _find_by_email(model, email):
    # Email dibandingkan tanpa membedakan huruf besar/kecil
    return db.session.execute(
        select(model).where(func.lower(model.email) == email)
    ).scalar_one_or_none()


@auth_bp.post("/customer/register")
def register_customer():
    data = json_body()
    email = normalize_email(data.get("email"))
    password = data.get("password")

    errors = {
        "nama": validate_name(data.get("nama")),
        "email": validate_email(email),
        "no_telepon": validate_phone(data.get("no_telepon")),
        "jenis_kelamin": validate_gender(data.get("jenis_kelamin")),
        "password": validate_password(password),
    }
    if not errors["password"] and "confirm" in data and data.get("confirm") != password:
        errors["confirm"] = "Konfirmasi password tidak sama."
    raise_if_errors(errors)

    if _find_by_email(Admin, email) is not None:
        raise ApiError("Email ini tidak dapat dipakai untuk akun Customer.", 409,
                       {"email": "Email ini tidak dapat dipakai untuk akun Customer."})
    if _find_by_email(Customer, email) is not None:
        raise ApiError("Email sudah terdaftar. Silakan login.", 409,
                       {"email": "Email sudah terdaftar. Silakan login."})

    customer = Customer(
        nama=clean(data.get("nama")),
        email=email,
        password_hash=hash_password(password),
        no_telepon=clean(data.get("no_telepon")),
        jenis_kelamin=data.get("jenis_kelamin"),
        alamat=None,  # alamat diisi kemudian dari halaman profil
    )
    db.session.add(customer)
    try:
        db.session.commit()
    except IntegrityError:
        # Dua pendaftaran email yang sama pada saat bersamaan
        db.session.rollback()
        raise ApiError("Email sudah terdaftar. Silakan login.", 409,
                       {"email": "Email sudah terdaftar. Silakan login."})

    return success(customer.to_dict(), "Akun berhasil dibuat. Silakan login.", 201)


def _check_login_rate_limit():
    """Maksimal LOGIN_RATE_LIMIT percobaan per LOGIN_RATE_WINDOW detik per IP.
    Login Customer dan Admin dihitung bersama, dan setiap percobaan dihitung
    (berhasil atau gagal), jadi responsnya sama untuk email terdaftar maupun
    tidak."""
    limiter = current_app.extensions["sweetiis_login_limiter"]
    allowed, retry_after = limiter.hit(f"login:{request.remote_addr}")
    if not allowed:
        raise ApiError(
            f"Terlalu banyak percobaan login. Coba lagi dalam {retry_after} detik.",
            429, headers={"Retry-After": str(retry_after)},
        )


def _login(model, role):
    _check_login_rate_limit()
    data = json_body()
    email = normalize_email(data.get("email"))
    password = data.get("password")
    if not email or not isinstance(password, str) or not password:
        raise ApiError("Email dan password wajib diisi.", 422)

    user = _find_by_email(model, email)
    if user is None:
        burn_password_check(password)
        raise ApiError(LOGIN_FAILED, 401)
    if not verify_password(user.password_hash, password):
        raise ApiError(LOGIN_FAILED, 401)

    login_user(role, user)
    return success({"role": role, "user": user.to_dict(), "csrf_token": csrf_token()},
                   "Login berhasil.")


@auth_bp.post("/customer/login")
def login_customer():
    return _login(Customer, ROLE_CUSTOMER)


@auth_bp.post("/admin/login")
def login_admin():
    return _login(Admin, ROLE_ADMIN)


@auth_bp.post("/logout")
def logout():
    logout_user()
    return success(message="Logout berhasil.")


@auth_bp.get("/me")
def me():
    role, user = current_user()
    if user is None:
        return success({"authenticated": False})
    return success({"authenticated": True, "role": role, "user": user.to_dict(),
                    "csrf_token": csrf_token()})


@auth_bp.get("/csrf-token")
def get_csrf_token():
    _, user = current_user()
    if user is None:
        raise ApiError("Silakan login terlebih dahulu.", 401)
    return success({"csrf_token": csrf_token()})
