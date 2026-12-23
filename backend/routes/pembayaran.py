"""Blueprint pembayaran untuk Customer (wajib login Customer; POST juga wajib
header X-CSRF-Token).

  POST /api/pembayaran/upload/<pesanan_id>
       multipart/form-data:
         bukti              file gambar (JPEG/PNG/WebP statis, maks. 5 MB)
         metode_pembayaran  "QRIS" | "Transfer Bank"
         jumlah_bayar       opsional; jika dikirim harus sama dengan total pesanan
       Header opsional (disarankan): Idempotency-Key: <UUID per tindakan upload>.
       Kiriman ulang dengan UUID sama -> pembayaran yang sama (200, tanpa
       file/baris baru); UUID sama dengan isi berbeda -> 409.
  GET  /api/pembayaran                  Riwayat pembayaran milik sendiri
                                        (filter: status, pesanan_id, page, per_page)
  GET  /api/pembayaran/<id>             Detail pembayaran milik sendiri
  GET  /api/pembayaran/<id>/bukti       Gambar bukti (hanya pemilik)

Pembayaran/pesanan milik Customer lain dijawab 404 (tidak bocor).
"""

from math import ceil

from flask import Blueprint, g, request
from sqlalchemy import func, select

from extensions import db
from models import Pembayaran, Pesanan
from models.constants import STATUS_PEMBAYARAN
from services.pembayaran import unggah_bukti
from services.pesanan import pembayaran_dict
from services.upload import kirim_file_privat
from utils.idempotensi import kunci_dari_request
from utils.responses import ApiError, success
from utils.security import customer_required
from utils.validators import pagination_args, query_int

pembayaran_bp = Blueprint("pembayaran", __name__, url_prefix="/api/pembayaran")


def kirim_bukti(bayar):
    """Kirim file bukti dari bucket PRIVATE (lewat backend, tanpa URL publik)."""
    return kirim_file_privat(bayar.bukti_pembayaran, "pembayaran", bayar.mime_type)


def _milik_saya(pembayaran_id):
    bayar = db.session.scalars(
        select(Pembayaran).join(Pesanan, Pesanan.pesanan_id == Pembayaran.pesanan_id)
        .where(Pembayaran.pembayaran_id == pembayaran_id,
               Pesanan.customer_id == g.current_user.customer_id)
    ).one_or_none()
    if bayar is None:
        raise ApiError("Pembayaran tidak ditemukan.", 404)
    return bayar


@pembayaran_bp.post("/upload/<int:pesanan_id>")
@customer_required
def upload(pesanan_id):
    kunci = kunci_dari_request()  # divalidasi sebelum apa pun
    files = list(request.files)
    if set(files) - {"bukti"}:
        raise ApiError("Kirim file bukti pada field 'bukti'.", 422)
    pembayaran_id = unggah_bukti(g.current_user, pesanan_id, request.form, request.files.get("bukti"),
                                 kunci_idem=kunci)
    bayar = db.session.get(Pembayaran, pembayaran_id)
    if getattr(g, "bukti_ulang", False):
        data = pembayaran_dict(bayar)
        data["duplikat"] = True
        return success(data, "Bukti pembayaran ini sudah diterima sebelumnya dan menunggu verifikasi Admin.", 200)
    return success(pembayaran_dict(bayar),
                   "Bukti pembayaran terkirim dan menunggu verifikasi Admin.", 201)


@pembayaran_bp.get("")
@customer_required
def daftar():
    query = (select(Pembayaran).join(Pesanan, Pesanan.pesanan_id == Pembayaran.pesanan_id)
             .where(Pesanan.customer_id == g.current_user.customer_id))
    status = request.args.get("status")
    if status:
        if status not in STATUS_PEMBAYARAN:
            raise ApiError("Status pembayaran harus Pending, Verified, atau Rejected.", 422)
        query = query.where(Pembayaran.status_pembayaran == status)
    pesanan_id = query_int("pesanan_id", "ID pesanan", minimum=1)
    if pesanan_id is not None:
        query = query.where(Pembayaran.pesanan_id == pesanan_id)

    page, per_page = pagination_args(default_per_page=20, max_per_page=50)
    total = db.session.scalar(select(func.count()).select_from(query.subquery()))
    items = db.session.scalars(
        query.order_by(Pembayaran.tanggal_pembayaran.desc(), Pembayaran.pembayaran_id.desc())
        .limit(per_page).offset((page - 1) * per_page)
    ).all()
    return success({
        "items": [pembayaran_dict(b) for b in items],
        "pagination": {"page": page, "per_page": per_page, "total": total,
                       "total_pages": ceil(total / per_page) if total else 0},
    })


@pembayaran_bp.get("/<int:pembayaran_id>")
@customer_required
def detail(pembayaran_id):
    return success(pembayaran_dict(_milik_saya(pembayaran_id)))


@pembayaran_bp.get("/<int:pembayaran_id>/bukti")
@customer_required
def bukti(pembayaran_id):
    return kirim_bukti(_milik_saya(pembayaran_id))
