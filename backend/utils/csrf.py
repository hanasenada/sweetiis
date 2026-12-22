"""Perlindungan CSRF dan CORS untuk API Sweetiis.

Request yang mengubah data (POST, PUT, PATCH, DELETE) melewati lapisan:

1. Cookie session SameSite=Lax (config.py): browser tidak mengirim cookie
   login pada POST dari situs lain.
2. Pemeriksaan Origin/Referer:
   - Jika ada, asalnya wajib origin server ini atau CSRF_TRUSTED_ORIGINS.
     Origin "null" (iframe sandbox, file://) selalu ditolak.
   - Jika request MEMBAWA COOKIE SESSION, Origin/Referer WAJIB ada.
     Browser modern selalu mengirim Origin pada POST/PATCH/DELETE.
   - Request tanpa cookie dan tanpa Origin/Referer (curl, aplikasi
     non-browser) diizinkan: request seperti itu tidak membawa login
     siapa pun, jadi tidak bisa menjadi serangan CSRF.
3. Token CSRF (synchronizer token): dibuat saat login, disimpan di session
   SERVER (tidak di cookie). Setiap request pengubah data dari pengguna yang
   login wajib mengirim header X-CSRF-Token yang sama. Situs lain tidak bisa
   membaca token ini. Header khusus ini juga memaksa preflight CORS.
   Pengecualian: login dan registrasi (belum ada token; dilindungi lapisan 2,
   dan login selalu membuat session baru).
   Satu-satunya endpoint yang JUGA menerima token dari field form
   "csrf_token" adalah POST /admin/logout (form HTML logout Admin yang tetap
   berfungsi tanpa JavaScript). Lapisan 1-2 dan pembandingan token tetap
   sama; endpoint lain hanya menerima header X-CSRF-Token.

CORS: hanya origin di CSRF_TRUSTED_ORIGINS (mis. frontend di Live Server
http://127.0.0.1:5500) yang mendapat izin membaca respons dengan cookie.
Origin server ini sendiri tidak memerlukan CORS.

Cara frontend memakai:
    // ambil token setelah login (ada di respons login, /api/auth/me,
    // atau GET /api/auth/csrf-token)
    fetch("/api/admin/kategori", {
        method: "POST",
        credentials: "include",
        headers: {"Content-Type": "application/json", "X-CSRF-Token": token},
        body: JSON.stringify({...}),
    })
"""

import hmac
from urllib.parse import urlsplit

from flask import request, session

from utils.responses import error
from utils.security import CSRF_SESSION_KEY, current_user

CSRF_HEADER = "X-CSRF-Token"
CSRF_FORM_FIELD = "csrf_token"
# Endpoint yang boleh mengirim token lewat field form (bukan header).
# JANGAN ditambah tanpa pertimbangan: form HTML dapat dikirim tanpa preflight.
FORM_TOKEN_ENDPOINTS = {"frontend.admin_logout"}
UNSAFE_METHODS = {"POST", "PUT", "PATCH", "DELETE"}

# Endpoint yang belum memiliki session login (token belum ada)
TOKEN_EXEMPT_ENDPOINTS = {
    "auth.login_customer",
    "auth.login_admin",
    "auth.register_customer",
}

_CORS_ALLOW_HEADERS = f"Content-Type, {CSRF_HEADER}, Idempotency-Key"
_CORS_ALLOW_METHODS = "GET, POST, PUT, PATCH, DELETE, OPTIONS"


def csrf_token():
    """Token CSRF session saat ini (dibuat oleh login_user)."""
    return session.get(CSRF_SESSION_KEY)


def _origin_of(url):
    parts = urlsplit(url)
    return f"{parts.scheme}://{parts.netloc}" if parts.scheme and parts.netloc else "null"


def _allowed_origins(app):
    return {request.host_url.rstrip("/"), *app.config["CSRF_TRUSTED_ORIGINS"]}


def _reject(app, reason, jenis="origin"):
    """jenis "token": token CSRF tidak ada/tidak cocok (api-client.js boleh
    mengambil token baru lalu mengulang SEKALI; request ini belum diproses).
    jenis "origin": asal request tidak diizinkan (tidak diulang)."""
    app.logger.warning("CSRF: %s %s ditolak (%s)", request.method, request.path, reason)
    return error("Permintaan ditolak demi keamanan. Muat ulang halaman lalu coba lagi.", 403,
                 {"csrf": jenis})


def init_csrf(app):
    @app.before_request
    def csrf_protect():
        if request.method == "OPTIONS":
            return _preflight(app)
        if request.method not in UNSAFE_METHODS:
            return None

        # Lapisan 2: Origin / Referer
        origin = request.headers.get("Origin")
        referer = request.headers.get("Referer")
        source = origin if origin is not None else (_origin_of(referer) if referer else None)
        has_session_cookie = app.config["SESSION_COOKIE_NAME"] in request.cookies

        if source is None:
            if has_session_cookie:
                return _reject(app, "cookie session tanpa Origin/Referer")
            return None  # tanpa cookie: tidak membawa login siapa pun
        if source.rstrip("/") not in _allowed_origins(app):
            return _reject(app, f"Origin {source}")

        # Lapisan 3: token CSRF untuk pengguna yang sedang login
        if request.endpoint in TOKEN_EXEMPT_ENDPOINTS:
            return None
        _, user = current_user()
        if user is None:
            return None  # tidak login: route yang butuh login akan menjawab 401
        expected = csrf_token()
        sent = request.headers.get(CSRF_HEADER, "")
        if not sent and request.endpoint in FORM_TOKEN_ENDPOINTS:
            sent = request.form.get(CSRF_FORM_FIELD, "")
        if not expected or not sent or not hmac.compare_digest(sent, expected):
            return _reject(app, "token CSRF tidak ada/tidak cocok", "token")
        return None

    def _preflight(app):
        origin = request.headers.get("Origin")
        if origin and origin.rstrip("/") in app.config["CSRF_TRUSTED_ORIGINS"]:
            response = app.make_response(("", 204))
            response.headers["Access-Control-Allow-Methods"] = _CORS_ALLOW_METHODS
            response.headers["Access-Control-Allow-Headers"] = _CORS_ALLOW_HEADERS
            response.headers["Access-Control-Max-Age"] = "600"
            return response
        return None  # origin lain: tanpa header CORS, browser memblokir

    @app.after_request
    def cors_and_security_headers(response):
        origin = request.headers.get("Origin")
        if origin and origin.rstrip("/") in app.config["CSRF_TRUSTED_ORIGINS"]:
            response.headers["Access-Control-Allow-Origin"] = origin.rstrip("/")
            response.headers["Access-Control-Allow-Credentials"] = "true"
            response.vary.add("Origin")
        # Browser tidak boleh menebak jenis file (mis. gambar dianggap HTML)
        response.headers.setdefault("X-Content-Type-Options", "nosniff")
        # Halaman Sweetiis (terutama Admin) tidak boleh dibingkai situs lain
        # (clickjacking). Peta di contact-us.html tidak terpengaruh: header
        # ini hanya mengatur apakah halaman KITA boleh di-iframe.
        response.headers.setdefault("X-Frame-Options", "SAMEORIGIN")
        # URL lengkap (mis. ?id= pesanan) tidak dikirim ke situs lain;
        # request ke origin sendiri tetap membawa Referer lengkap.
        response.headers.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")
        return response
