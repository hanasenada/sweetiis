"""Blueprint frontend: menyajikan website (HTML/CSS/JS/gambar) dari origin
yang sama dengan API, sehingga cookie session dan CSRF bekerja tanpa CORS.

Yang DAPAT diakses (daftar izin, selain ini 404):
  /                          -> index.html (website Customer)
  /admin                     -> pintu masuk Admin: session Admin berlaku ->
                                302 ke /admin/index.html (dashboard); selain itu
                                halaman login Admin (signin.html mode Admin)
                                disajikan langsung di URL /admin
  /admin/                    -> 302 ke /admin (query string dibawa)
  /admin/logout   GET        -> halaman konfirmasi logout (khusus Admin; tidak
                                mengubah session). Selain Admin -> 302 /admin
                  POST       -> form logout tanpa JavaScript: Origin/Referer +
                                token CSRF (field "csrf_token", utils/csrf.py),
                                lalu logout_user() dan 303 ke /admin
  /admin-profile.html        -> halaman lama (sudah tidak disajikan): Admin ->
                                302 ke /admin/index.html; selain Admin ditolak
                                oleh penjaga yang sama dengan halaman Admin
  /<file>.html|.css|.js      file langsung di folder root website
  /admin/<file>.html|.css|.js
  /images/<file> dan /images/<subfolder>/<file>   (jpg, jpeg, png, webp, gif, svg, ico)

Yang TIDAK PERNAH dapat diakses: backend/ (termasuk .env, .venv, uploads,
instance/sessions), database/, .git/, file berawalan titik, README, file
.py/.sql/.md/.json, dan semua folder lain. Gambar hasil upload produk
dilayani terpisah oleh /uploads/produk/<file> (routes/katalog.py); bukti
pembayaran/penerimaan hanya lewat endpoint yang memeriksa hak akses.

Halaman Admin (semua file di admin/ dan admin-profile.html) hanya diberikan
kepada session Admin yang masih berlaku. Selain itu:
  - .html -> 302 ke /admin?alasan=<login|customer|sesi> (login Admin;
    /admin sendiri tidak dijaga, jadi tidak ada redirect loop);
  - .css/.js -> 404 (tidak dapat dipakai menebak isi folder admin).
Pemeriksaan dilakukan SEBELUM mencari file, dan respons halaman Admin memakai
Cache-Control: no-store supaya tombol Back setelah logout tidak menampilkan
salinan lama. Ini hanya lapisan tampilan: setiap endpoint /api/admin/* tetap
diperiksa sendiri oleh admin_required.

Pengaman path (penting di Windows, yang tidak membedakan huruf besar/kecil
dan mengenal nama pendek 8.3, alternate data stream "::$DATA", serta
mengabaikan titik/spasi di akhir nama):
- segmen kosong, ".", "..", berawalan titik, berakhiran titik/spasi, atau
  memuat \\ : % NUL ditolak;
- SETIAP segmen harus sama PERSIS (peka huruf besar/kecil) dengan nama yang
  benar-benar ada di folder induknya (os.listdir), jadi "ADMIN", "BACKEN~1",
  atau "index.html." tidak pernah cocok;
- symlink/junction tidak diikuti; hasil akhir wajib file biasa di dalam
  folder website.
"""

import os
from html import escape
from pathlib import Path

from flask import Blueprint, abort, current_app, redirect, request, send_file, session
from werkzeug.exceptions import HTTPException, MethodNotAllowed

from utils.csrf import CSRF_FORM_FIELD, csrf_token
from utils.security import ROLE_ADMIN, ROLE_CUSTOMER, current_user, logout_user

frontend_bp = Blueprint("frontend", __name__)

# charset=utf-8 ditambahkan otomatis oleh Werkzeug untuk text/*
_TEKS = {".html": "text/html", ".css": "text/css",
         ".js": "text/javascript"}
_GAMBAR = {".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".webp": "image/webp",
           ".gif": "image/gif", ".svg": "image/svg+xml", ".ico": "image/x-icon"}
# folder (segmen pertama) -> (jumlah segmen yang diizinkan, ekstensi yang diizinkan)
_FOLDER = {
    None: ({1}, _TEKS),           # file di root website
    "admin": ({2}, _TEKS),
    "images": ({2, 3}, _GAMBAR),
}
_KARAKTER_TERLARANG = set('\\:%\x00<>"|?*')
# Halaman Admin lama di folder root (tampilan statis, tidak ditautkan).
# admin-profile.html tidak lagi disajikan: lihat route legacy_admin_profile.
# Tetap terdaftar di sini sebagai lapisan pengaman kedua.
_HALAMAN_ADMIN_ROOT = {"admin-profile.html"}
# Pintu masuk / login Admin. /signin.html?admin=1 tetap berfungsi (alamat lama).
LOGIN_ADMIN = "/admin"
DASHBOARD_ADMIN = "/admin/index.html"


def _root():
    return Path(current_app.config["FRONTEND_DIR"]).resolve()


def _segmen_aman(segmen):
    return (segmen not in ("", ".", "..") and not segmen.startswith(".")
            and not segmen.endswith((".", " ")) and not (_KARAKTER_TERLARANG & set(segmen)))


def _bukan_link(path):
    return not path.is_symlink() and not (hasattr(path, "is_junction") and path.is_junction())


def _cari_file(relatif):
    """Path file yang diizinkan, atau None."""
    segmen = relatif.split("/")
    if not all(_segmen_aman(s) for s in segmen):
        return None
    folder = segmen[0] if len(segmen) > 1 else None
    aturan = _FOLDER.get(folder)
    if aturan is None:
        return None
    jumlah, ekstensi = aturan
    if len(segmen) not in jumlah:
        return None
    ext = os.path.splitext(segmen[-1])[1]
    if ext not in ekstensi:  # peka huruf besar/kecil: ".JS" tidak diizinkan
        return None

    root = _root()
    lokasi = root
    for s in segmen:
        try:
            if s not in os.listdir(lokasi):  # nama harus persis sama
                return None
        except OSError:
            return None
        lokasi = lokasi / s
        if not _bukan_link(lokasi):
            return None
    if not lokasi.is_file():
        return None
    nyata = lokasi.resolve()
    if root not in nyata.parents:
        return None
    return nyata, ekstensi[ext]


def _khusus_admin(relatif):
    return relatif.startswith("admin/") or relatif in _HALAMAN_ADMIN_ROOT


def _tolak_bukan_admin(relatif):
    """None jika session Admin berlaku; selain itu respons penolakan."""
    ada_login = isinstance(session.get("auth"), dict)
    role, _ = current_user()  # session kedaluwarsa/tidak valid dibersihkan di sini
    if role == ROLE_ADMIN:
        return None
    if not relatif.endswith(".html"):
        abort(404)
    alasan = "customer" if role == ROLE_CUSTOMER else ("sesi" if ada_login else "login")
    response = redirect(f"{LOGIN_ADMIN}?alasan={alasan}", 302)
    response.headers["Cache-Control"] = "no-store"
    return response


def _kirim(relatif):
    admin = _khusus_admin(relatif)
    if admin:
        tolak = _tolak_bukan_admin(relatif)
        if tolak is not None:
            return tolak
    hasil = _cari_file(relatif)
    if hasil is None:
        abort(404)
    path, mimetype = hasil
    response = send_file(path, mimetype=mimetype, conditional=True, max_age=0)
    # Selalu periksa ulang ke server (ETag/Last-Modified): perubahan file langsung
    # terlihat. Halaman Admin tidak disimpan sama sekali (Back setelah logout).
    response.headers["Cache-Control"] = "no-store" if admin else "no-cache"
    if admin:
        response.vary.add("Cookie")
    response.headers["X-Frame-Options"] = "SAMEORIGIN"
    response.headers["Referrer-Policy"] = "same-origin"
    return response


@frontend_bp.get("/")
def beranda():
    return _kirim("index.html")


@frontend_bp.get("/admin")
def admin_index():
    """Pintu masuk Admin. Admin yang masih login -> dashboard; selain itu
    (belum login, session berakhir, atau login sebagai Customer) -> halaman
    login Admin. Ini hanya tampilan: dashboard tetap dijaga _tolak_bukan_admin
    dan setiap /api/admin/* tetap diperiksa admin_required."""
    role, _ = current_user()  # session kedaluwarsa/tidak valid dibersihkan di sini
    if role == ROLE_ADMIN:
        response = redirect(DASHBOARD_ADMIN, 302)
    else:
        # signin.html memakai path relatif ("style.css", "admin/index.html"),
        # yang dari URL /admin (tanpa garis miring) tetap mengacu ke root situs.
        response = _kirim("signin.html")
    response.headers["Cache-Control"] = "no-store"
    response.vary.add("Cookie")
    return response


@frontend_bp.get("/admin-profile.html")
def legacy_admin_profile():
    """Halaman profil Admin lama (data statis, menu ke halaman yang tidak
    ada). URL dipertahankan agar tidak 404, tetapi isinya tidak dikirim lagi.
    Autentikasi diperiksa DULU dengan penjaga halaman Admin yang sama:
    tanpa login -> /admin?alasan=login, session berakhir -> alasan=sesi,
    Customer -> /admin?alasan=customer. Hanya Admin yang diarahkan ke dashboard."""
    tolak = _tolak_bukan_admin("admin-profile.html")
    if tolak is not None:
        return tolak
    response = redirect(DASHBOARD_ADMIN, 302)
    response.headers["Cache-Control"] = "no-store"
    response.vary.add("Cookie")
    return response


@frontend_bp.get("/admin/")
def admin_index_slash():
    # /admin/ -> /admin agar path relatif di halaman login tidak mengarah ke admin/
    query = request.query_string.decode("latin-1")
    return redirect(LOGIN_ADMIN + ("?" + query if query else ""), 302)


# Halaman konfirmasi logout Admin. Dibuat server (bukan file statis) karena
# memuat token CSRF session; dipakai bila admin-auth.js tidak berjalan.
_HALAMAN_LOGOUT = """<!DOCTYPE html>
<html lang="id">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>Logout Admin - Sweetiis</title>
<style>
body{{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;
background:#F7F4F0;font-family:Poppins,Arial,sans-serif;color:#2D2D2D}}
.box{{width:min(420px,calc(100% - 32px));padding:32px 28px;background:#fff;border-radius:16px;
box-shadow:0 8px 24px rgba(0,0,0,.08);text-align:center}}
h1{{margin:0 0 8px;font-size:22px;color:#8D2E43}}
p{{margin:0 0 24px;font-size:15px;line-height:1.5;color:#555}}
button{{width:100%;height:48px;border:0;border-radius:10px;background:#8D2E43;color:#fff;
font:inherit;font-size:16px;font-weight:600;cursor:pointer}}
button:hover,button:focus-visible{{background:#741F34}}
a{{display:inline-block;margin-top:16px;color:#8D2E43;font-size:14px}}
</style>
</head>
<body>
<main class="box">
<h1>Logout Admin</h1>
<p>Akhiri sesi Admin Sweetiis di browser ini?</p>
<form method="post" action="/admin/logout">
<input type="hidden" name="{field}" value="{token}">
<button type="submit">Logout</button>
</form>
<a href="/admin/index.html">Batal, kembali ke Dashboard</a>
</main>
</body>
</html>
"""


def _ke_login_admin(alasan=None):
    response = redirect(LOGIN_ADMIN + (f"?alasan={alasan}" if alasan else ""), 302)
    response.headers["Cache-Control"] = "no-store"
    return response


@frontend_bp.get("/admin/logout")
def admin_logout_page():
    """Konfirmasi logout (GET tidak pernah mengubah session)."""
    role, _ = current_user()
    if role != ROLE_ADMIN:
        return _ke_login_admin("customer" if role == ROLE_CUSTOMER else None)
    token = csrf_token()
    if not token:
        return _ke_login_admin("sesi")
    response = current_app.make_response(
        _HALAMAN_LOGOUT.format(field=CSRF_FORM_FIELD, token=escape(token, quote=True)))
    response.mimetype = "text/html"
    response.headers["Cache-Control"] = "no-store"
    response.headers["X-Frame-Options"] = "SAMEORIGIN"
    response.headers["Referrer-Policy"] = "same-origin"
    response.vary.add("Cookie")
    return response


@frontend_bp.post("/admin/logout")
def admin_logout():
    """Logout Admin lewat form HTML. Origin/Referer dan token CSRF sudah
    diperiksa utils/csrf.py SEBELUM fungsi ini (token salah/kosong -> 403).
    Hanya session Admin yang diakhiri; session lain tidak disentuh."""
    role, _ = current_user()
    if role == ROLE_ADMIN:
        logout_user()  # data session di server dihapus, cookie dihapus
    response = redirect(LOGIN_ADMIN, 303)
    response.headers["Cache-Control"] = "no-store"
    return response


def _tolak_api():
    """Path API/upload yang sampai di sini: 405 bila path itu ada untuk method
    lain (mis. GET ke endpoint khusus POST), selain itu 404 JSON."""
    adapter = current_app.url_map.bind_to_environ(request.environ)
    boleh = set()
    for metode in ("POST", "PUT", "PATCH", "DELETE"):
        try:
            endpoint, _ = adapter.match(request.path, method=metode)
        except HTTPException:
            continue
        if endpoint != "frontend.berkas":
            boleh.add(metode)
    if boleh:
        raise MethodNotAllowed(valid_methods=sorted(boleh))
    abort(404)


@frontend_bp.get("/<path:relatif>")
def berkas(relatif):
    # Route API/upload tidak pernah dicari di folder website
    if relatif.startswith(("api/", "uploads/")) or relatif in ("api", "uploads"):
        _tolak_api()
    return _kirim(relatif)
