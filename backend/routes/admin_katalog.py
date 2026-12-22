"""Blueprint Admin: kelola kategori, produk, dan gambar produk.

Semua endpoint di sini hanya untuk Admin (login Admin). Customer: 403,
belum login: 401.

Kategori
  GET    /api/admin/kategori               Daftar + jumlah produk per kategori
  POST   /api/admin/kategori               Tambah        {nama_kategori, deskripsi?}
  PATCH  /api/admin/kategori/<id>          Ubah          {nama_kategori?, deskripsi?}
  DELETE /api/admin/kategori/<id>          Hapus (ditolak jika masih ada produk)

Produk
  GET    /api/admin/produk                 Daftar semua status (filter: services/katalog.py)
  GET    /api/admin/produk/<id>            Detail
  POST   /api/admin/produk                 Tambah  {kategori_id, nama_produk, harga,
                                                    stok?, status_produk?, deskripsi?}
  PATCH  /api/admin/produk/<id>            Ubah    {kategori_id?, nama_produk?, harga?,
                                                    status_produk?, deskripsi?, slug?}
  DELETE /api/admin/produk/<id>            Hapus (ditolak jika sudah punya riwayat)
  POST   /api/admin/produk/<id>/gambar     Upload/ganti gambar (multipart, field "gambar")
  DELETE /api/admin/produk/<id>/gambar     Lepas gambar

Catatan:
- Slug dibuat otomatis dari nama dan dijamin unik. Saat nama diubah, slug
  TIDAK ikut berubah agar tautan lama tetap berfungsi; kirim "slug" untuk
  menggantinya secara sengaja.
- Stok tidak dapat diubah lewat PATCH produk. Gunakan endpoint stok agar
  setiap perubahan tercatat di mutasi_stok. Stok awal saat produk dibuat
  dicatat sebagai mutasi "Masuk" (keterangan "Stok awal").
"""

from flask import Blueprint, g, request
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError

from extensions import db
from models import DetailPesanan, Kategori, MutasiStok, Produk
from models.constants import STATUS_PRODUK
from services.katalog import produk_dict, search_produk
from services.stok import ubah_stok
from services.upload import delete_upload, save_image
from utils.responses import ApiError, success
from utils.security import admin_required
from utils.slug import SLUG_MAX_LENGTH, slugify, unique_slug
from utils.validators import (
    clean, json_body, parse_int, parse_money, raise_if_errors, validate_text,
)

admin_katalog_bp = Blueprint("admin_katalog", __name__, url_prefix="/api/admin")


@admin_katalog_bp.before_request
@admin_required
def _only_admin():
    """Seluruh route di Blueprint ini wajib login Admin."""


# ---------------------------------------------------------------------
# Kategori
# ---------------------------------------------------------------------

def _kategori_or_404(kategori_id):
    kategori = db.session.get(Kategori, kategori_id)
    if kategori is None:
        raise ApiError("Kategori tidak ditemukan.", 404)
    return kategori


def _jumlah_produk(kategori_id):
    return db.session.scalar(
        select(func.count()).select_from(Produk).where(Produk.kategori_id == kategori_id)
    )


def _kategori_dict(kategori):
    return {**kategori.to_dict(), "jumlah_produk": _jumlah_produk(kategori.kategori_id)}


def _check_nama_kategori(nama, exclude_id=None):
    message = validate_text(nama, "Nama kategori", 100, required=True)
    if message:
        raise ApiError(message, 422, {"nama_kategori": message})
    query = select(Kategori).where(func.lower(Kategori.nama_kategori) == clean(nama).lower())
    if exclude_id is not None:
        query = query.where(Kategori.kategori_id != exclude_id)
    if db.session.scalars(query).first() is not None:
        raise ApiError("Nama kategori sudah dipakai.", 409, {"nama_kategori": "Nama kategori sudah dipakai."})


def _commit_unique(message, field):
    """Commit; bentrok UNIQUE (dua Admin menyimpan bersamaan) menjadi 409."""
    try:
        db.session.commit()
    except IntegrityError:
        db.session.rollback()
        raise ApiError(message, 409, {field: message})


@admin_katalog_bp.get("/kategori")
def admin_list_kategori():
    counts = dict(db.session.execute(
        select(Produk.kategori_id, func.count()).group_by(Produk.kategori_id)
    ).all())
    items = db.session.scalars(select(Kategori).order_by(Kategori.nama_kategori)).all()
    return success([
        {**k.to_dict(), "jumlah_produk": counts.get(k.kategori_id, 0)} for k in items
    ])


@admin_katalog_bp.post("/kategori")
def admin_create_kategori():
    data = json_body()
    _check_nama_kategori(data.get("nama_kategori"))
    raise_if_errors({"deskripsi": validate_text(data.get("deskripsi"), "Deskripsi", 1000)})

    kategori = Kategori(nama_kategori=clean(data.get("nama_kategori")),
                        deskripsi=clean(data.get("deskripsi")) or None)
    db.session.add(kategori)
    _commit_unique("Nama kategori sudah dipakai.", "nama_kategori")
    return success(_kategori_dict(kategori), "Kategori berhasil ditambahkan.", 201)


@admin_katalog_bp.route("/kategori/<int:kategori_id>", methods=["PATCH", "PUT"])
def admin_update_kategori(kategori_id):
    kategori = _kategori_or_404(kategori_id)
    data = json_body()
    if "nama_kategori" in data:
        _check_nama_kategori(data.get("nama_kategori"), exclude_id=kategori_id)
        kategori.nama_kategori = clean(data["nama_kategori"])
    if "deskripsi" in data:
        raise_if_errors({"deskripsi": validate_text(data.get("deskripsi"), "Deskripsi", 1000)})
        kategori.deskripsi = clean(data["deskripsi"]) or None
    _commit_unique("Nama kategori sudah dipakai.", "nama_kategori")
    return success(_kategori_dict(kategori), "Kategori berhasil diperbarui.")


@admin_katalog_bp.delete("/kategori/<int:kategori_id>")
def admin_delete_kategori(kategori_id):
    kategori = _kategori_or_404(kategori_id)
    jumlah = _jumlah_produk(kategori_id)
    if jumlah:
        # FK produk -> kategori memakai ON DELETE RESTRICT
        raise ApiError(
            f"Kategori masih dipakai {jumlah} produk. Pindahkan produk ke kategori lain "
            "terlebih dahulu.", 409)
    db.session.delete(kategori)
    db.session.commit()
    return success(message="Kategori berhasil dihapus.")


# ---------------------------------------------------------------------
# Produk
# ---------------------------------------------------------------------

def _produk_or_404(produk_id):
    produk = db.session.get(Produk, produk_id)
    if produk is None:
        raise ApiError("Produk tidak ditemukan.", 404)
    return produk


def _validate_produk(data, partial):
    """Validasi field produk. partial=True untuk PATCH (hanya field yang dikirim)."""
    errors, values = {}, {}

    def wanted(field):
        return field in data or not partial

    if wanted("nama_produk"):
        errors["nama_produk"] = validate_text(data.get("nama_produk"), "Nama produk", 150, required=True)
        values["nama_produk"] = clean(data.get("nama_produk"))
    if wanted("deskripsi"):
        errors["deskripsi"] = validate_text(data.get("deskripsi"), "Deskripsi", 5000)
        values["deskripsi"] = clean(data.get("deskripsi")) or None
    if wanted("harga"):
        values["harga"], errors["harga"] = parse_money(data.get("harga"), "Harga")
        if not errors["harga"] and values["harga"] <= 0:
            # Produk berharga Rp0 tidak dijual (sejalan dengan larangan checkout Rp0)
            errors["harga"] = "Harga harus lebih dari 0."
    if wanted("kategori_id"):
        kategori_id, message = parse_int(data.get("kategori_id"), "Kategori", minimum=1)
        if not message and db.session.get(Kategori, kategori_id) is None:
            message = "Kategori tidak ditemukan."
        values["kategori_id"], errors["kategori_id"] = kategori_id, message
    if "status_produk" in data or not partial:
        status = data.get("status_produk", "Active")
        if status not in STATUS_PRODUK:
            errors["status_produk"] = "Status produk harus Active atau Draft."
        values["status_produk"] = status
    if partial and "stok" in data:
        errors["stok"] = ("Stok tidak dapat diubah dari sini. Gunakan Stok Masuk, "
                          "Stok Keluar, atau Penyesuaian agar tercatat di riwayat mutasi.")
    if partial and "slug" in data:
        slug = clean(data.get("slug"))
        if not slug:
            errors["slug"] = "Slug tidak boleh kosong."
        elif len(slug) > SLUG_MAX_LENGTH or slugify(slug) != slug:
            errors["slug"] = "Slug hanya boleh huruf kecil, angka, dan tanda hubung (maks. 100 karakter)."
        values["slug"] = slug
    if not partial:
        values["stok"], errors["stok"] = parse_int(data.get("stok", 0), "Stok awal", minimum=0)
    if "gambar_produk" in data:
        errors["gambar_produk"] = "Gunakan endpoint upload gambar untuk mengubah gambar produk."

    raise_if_errors(errors)
    return values


def _slug_taken(slug, exclude_id):
    return db.session.scalars(
        select(Produk.produk_id).where(Produk.slug == slug, Produk.produk_id != exclude_id)
    ).first() is not None


@admin_katalog_bp.get("/produk")
def admin_list_produk():
    return success(search_produk(admin=True))


@admin_katalog_bp.get("/produk/<int:produk_id>")
def admin_detail_produk(produk_id):
    return success(produk_dict(_produk_or_404(produk_id), admin=True))


@admin_katalog_bp.post("/produk")
def admin_create_produk():
    values = _validate_produk(json_body(), partial=False)
    stok_awal = values.pop("stok")

    produk = Produk(**values, stok=0, slug=unique_slug(values["nama_produk"]))
    db.session.add(produk)
    db.session.flush()  # produk_id dibutuhkan untuk mutasi stok awal
    if stok_awal > 0:
        ubah_stok(produk.produk_id, "Masuk", jumlah=stok_awal, keterangan="Stok awal",
                  admin_id=g.current_user.admin_id)
    # Produk dan mutasi stok awal disimpan dalam SATU commit
    _commit_unique("Slug produk bentrok, silakan simpan ulang.", "slug")
    db.session.refresh(produk)
    return success(produk_dict(produk, admin=True), "Produk berhasil ditambahkan.", 201)


@admin_katalog_bp.route("/produk/<int:produk_id>", methods=["PATCH", "PUT"])
def admin_update_produk(produk_id):
    produk = _produk_or_404(produk_id)
    values = _validate_produk(json_body(), partial=True)
    if "slug" in values and _slug_taken(values["slug"], produk_id):
        raise ApiError("Slug sudah dipakai produk lain.", 409, {"slug": "Slug sudah dipakai produk lain."})
    for field, value in values.items():
        setattr(produk, field, value)
    _commit_unique("Slug sudah dipakai produk lain.", "slug")
    db.session.refresh(produk)
    return success(produk_dict(produk, admin=True), "Produk berhasil diperbarui.")


@admin_katalog_bp.delete("/produk/<int:produk_id>")
def admin_delete_produk(produk_id):
    produk = _produk_or_404(produk_id)
    dipesan = db.session.scalar(
        select(func.count()).select_from(DetailPesanan).where(DetailPesanan.produk_id == produk_id))
    mutasi = db.session.scalar(
        select(func.count()).select_from(MutasiStok).where(MutasiStok.produk_id == produk_id))
    if dipesan or mutasi:
        # Riwayat pesanan dan mutasi stok wajib tetap ada (FK ON DELETE RESTRICT)
        raise ApiError(
            "Produk sudah memiliki riwayat pesanan atau stok sehingga tidak dapat dihapus. "
            "Ubah status menjadi Draft untuk menyembunyikannya dari katalog.", 409)
    gambar = produk.gambar_produk
    db.session.delete(produk)
    db.session.commit()
    delete_upload(gambar)  # hanya file di uploads/, bukan gambar bawaan images/
    return success(message="Produk berhasil dihapus.")


@admin_katalog_bp.post("/produk/<int:produk_id>/gambar")
def admin_upload_gambar(produk_id):
    produk = _produk_or_404(produk_id)
    saved = save_image(request.files.get("gambar"), "produk", produk.slug)
    lama = produk.gambar_produk
    produk.gambar_produk = saved["path"]
    try:
        db.session.commit()
    except Exception:
        db.session.rollback()
        delete_upload(saved["path"])  # jangan tinggalkan file yatim
        raise
    delete_upload(lama)
    return success(
        {**produk_dict(produk, admin=True), "file": {k: saved[k] for k in ("nama_file", "mime_type", "ukuran_file")}},
        "Gambar produk berhasil disimpan.",
    )


@admin_katalog_bp.delete("/produk/<int:produk_id>/gambar")
def admin_delete_gambar(produk_id):
    produk = _produk_or_404(produk_id)
    lama = produk.gambar_produk
    produk.gambar_produk = None
    db.session.commit()
    delete_upload(lama)
    return success(produk_dict(produk, admin=True), "Gambar produk dilepas.")
