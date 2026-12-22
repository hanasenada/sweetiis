"""Login session, hashing password, dan pembatasan akses.

- Password di-hash dengan werkzeug.security (scrypt + salt acak).
  Yang disimpan di kolom password_hash hanya hasil hash-nya.
- Session disimpan di SERVER (Flask-Session). Cookie (HttpOnly,
  SameSite=Lax) hanya berisi ID acak 32 byte. Data di server: peran, id,
  dan waktu login; tidak pernah password atau hash.
- Logout menghapus session di server, jadi salinan cookie lama ditolak.
- Masa berlaku login dihitung dari waktu login: Admin 8 jam, Customer 7 hari.
  Berlaku untuk cookie browser dan data session di server
  (utils/session_store.py), serta dicek ulang di current_user().
- Session juga menyimpan sidik password ("pv", HMAC dari password_hash
  dengan SECRET_KEY, bukan hash itu sendiri). Jika password diganti, sidiknya
  berubah sehingga SEMUA session lama akun tersebut (browser/perangkat lain)
  otomatis tidak berlaku lagi.
"""

import hashlib
import hmac
import secrets
import time
from functools import wraps

from flask import current_app, g, session
from werkzeug.security import check_password_hash, generate_password_hash

from extensions import db
from models import Admin, Customer
from utils.responses import ApiError

CSRF_SESSION_KEY = "csrf"  # token CSRF disimpan di session server (lihat utils/csrf.py)

ROLE_ADMIN = "admin"
ROLE_CUSTOMER = "customer"

SESSION_MAX_AGE = {
    ROLE_ADMIN: 8 * 60 * 60,
    ROLE_CUSTOMER: 7 * 24 * 60 * 60,
}

_MODELS = {ROLE_ADMIN: Admin, ROLE_CUSTOMER: Customer}

# Dipakai saat email tidak ditemukan supaya waktu respons sama dengan saat
# password salah (tidak membocorkan email mana yang terdaftar).
_DUMMY_HASH = generate_password_hash("sweetiis-dummy-password")


def hash_password(password):
    return generate_password_hash(password)


def verify_password(password_hash, password):
    """True jika cocok. Hash yang tidak valid (mis. placeholder
    'TEMPORARY_HASH_NOT_FOR_LOGIN') selalu menghasilkan False."""
    if not password_hash:
        check_password_hash(_DUMMY_HASH, password)
        return False
    try:
        return check_password_hash(password_hash, password)
    except (ValueError, TypeError):
        return False


def burn_password_check(password):
    """Samakan waktu respons ketika akun tidak ditemukan."""
    check_password_hash(_DUMMY_HASH, password)


def sidik_password(password_hash):
    """Sidik pendek dari password_hash (HMAC-SHA256 dengan SECRET_KEY).
    Hanya disimpan di session server, tidak pernah dikirim ke browser."""
    kunci = str(current_app.config["SECRET_KEY"]).encode("utf-8")
    return hmac.new(kunci, str(password_hash or "").encode("utf-8"), hashlib.sha256).hexdigest()[:32]


def login_user(role, user):
    """Mulai session baru untuk objek Admin/Customer."""
    user_id = user.customer_id if role == ROLE_CUSTOMER else user.admin_id
    session.clear()
    session.permanent = True
    session["auth"] = {"role": role, "id": int(user_id), "at": int(time.time()),
                       "pv": sidik_password(user.password_hash)}
    session[CSRF_SESSION_KEY] = secrets.token_urlsafe(32)  # token CSRF baru per login
    # Ganti ID session setiap login (mencegah session fixation). Data session
    # lama di server ikut dihapus. Harus dipanggil SETELAH session berisi data.
    current_app.session_interface.regenerate(session)


def logout_user():
    # Session kosong + modified -> Flask-Session menghapus data di server dan
    # menghapus cookie. Salinan cookie lama tidak lagi menemukan session.
    session.clear()


def current_user():
    """(role, objek Admin/Customer) dari session, atau (None, None).

    Session dihapus jika kedaluwarsa atau akunnya sudah tidak ada.
    Hasilnya disimpan di flask.g agar database hanya dibaca sekali per request.
    """
    if "auth_user" in g:
        return g.auth_user

    result = (None, None)
    auth = session.get("auth")
    if isinstance(auth, dict):
        role, user_id, login_at = auth.get("role"), auth.get("id"), auth.get("at")
        model = _MODELS.get(role)
        fresh = isinstance(login_at, int) and time.time() - login_at <= SESSION_MAX_AGE.get(role, 0)
        if model is not None and isinstance(user_id, int) and fresh:
            user = db.session.get(model, user_id)
            pv = auth.get("pv")
            # Password sudah diganti sejak login ini -> session tidak berlaku
            if user is not None and isinstance(pv, str) and hmac.compare_digest(
                    pv, sidik_password(user.password_hash)):
                result = (role, user)
        if result == (None, None):
            session.clear()

    g.auth_user = result
    return result


def _require(role):
    def decorator(view):
        @wraps(view)
        def wrapped(*args, **kwargs):
            current_role, user = current_user()
            if user is None:
                raise ApiError("Silakan login terlebih dahulu.", 401)
            if current_role != role:
                raise ApiError("Anda tidak memiliki akses ke fitur ini.", 403)
            g.current_user = user
            return view(*args, **kwargs)

        return wrapped

    return decorator


customer_required = _require(ROLE_CUSTOMER)
admin_required = _require(ROLE_ADMIN)
