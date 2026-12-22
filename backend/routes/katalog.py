"""Blueprint katalog publik (pengunjung dan Customer): HANYA MEMBACA.

  GET /api/kategori                 Daftar kategori
  GET /api/produk                   Daftar produk Active (pencarian & filter:
                                    lihat services/katalog.py)
  GET /api/produk/<id>              Detail produk Active
  GET /api/produk/slug/<slug>       Detail produk Active berdasarkan slug
  GET /uploads/produk/<file>        Gambar produk hasil upload

Produk berstatus Draft tidak pernah tampil di sini.
"""

from flask import Blueprint, send_from_directory
from sqlalchemy import select

from extensions import db
from models import Kategori, Produk
from services.katalog import produk_dict, search_produk
from services.upload import upload_root
from utils.responses import ApiError, success

katalog_bp = Blueprint("katalog", __name__)


@katalog_bp.get("/api/kategori")
def list_kategori():
    items = db.session.scalars(select(Kategori).order_by(Kategori.nama_kategori)).all()
    return success([kategori.to_dict() for kategori in items])


@katalog_bp.get("/api/produk")
def list_produk():
    return success(search_produk(admin=False))


def _active_or_404(produk):
    if produk is None or produk.status_produk != "Active":
        raise ApiError("Produk tidak ditemukan.", 404)
    return success(produk_dict(produk))


@katalog_bp.get("/api/produk/<int:produk_id>")
def detail_produk(produk_id):
    return _active_or_404(db.session.get(Produk, produk_id))


@katalog_bp.get("/api/produk/slug/<slug>")
def detail_produk_slug(slug):
    return _active_or_404(
        db.session.scalars(select(Produk).where(Produk.slug == slug)).unique().one_or_none()
    )


@katalog_bp.get("/uploads/produk/<path:filename>")
def gambar_produk(filename):
    # Hanya folder produk yang publik. Bukti pembayaran/penerimaan nanti
    # disimpan di folder lain yang TIDAK dapat diakses dari sini.
    # send_from_directory menolak path di luar folder (../).
    return send_from_directory(upload_root() / "produk", filename, max_age=86400)
