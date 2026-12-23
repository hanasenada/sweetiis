"""Blueprint pengiriman dan bukti penerimaan untuk Customer (wajib login
Customer; POST juga wajib header X-CSRF-Token).

Pengiriman (hanya milik sendiri):
  GET  /api/pengiriman                  Daftar pengiriman pesanan sendiri
                                        (filter: status, page, per_page)
  GET  /api/pengiriman/<id>             Detail pengiriman sendiri

Bukti penerimaan:
  POST /api/bukti-penerimaan/upload/<pesanan_id>
       multipart/form-data, field file "bukti" (JPEG/PNG/WebP statis, maks. 5 MB).
       Hanya untuk pesanan sendiri yang sudah dikirim (Shipped).
       Header Idempotency-Key (UUID, opsional): kiriman ulang = bukti yang
       sama (200, data.duplikat = true), bukan baris/file baru.
  GET  /api/bukti-penerimaan            Riwayat bukti sendiri (filter: status, pesanan_id)
  GET  /api/bukti-penerimaan/<id>       Detail bukti sendiri
  GET  /api/bukti-penerimaan/<id>/foto  Foto bukti (hanya pemilik; Admin lewat
                                        /api/admin/bukti-penerimaan/<id>/foto)

Data milik Customer lain dijawab 404 (tidak bocor).
"""

from math import ceil

from flask import Blueprint, g, request
from sqlalchemy import func, select

from extensions import db
from models import BuktiPenerimaan, Pengiriman, Pesanan
from models.constants import STATUS_BUKTI, STATUS_PENGIRIMAN
from services.bukti_penerimaan import unggah_bukti_penerimaan
from services.pesanan import bukti_penerimaan_dict, pengiriman_dict
from services.upload import kirim_file_privat
from utils.idempotensi import kunci_dari_request
from utils.responses import ApiError, success
from utils.security import customer_required
from utils.validators import pagination_args, query_int
from utils.waktu import iso

pengiriman_bp = Blueprint("pengiriman", __name__, url_prefix="/api")


def kirim_foto_penerimaan(bukti):
    """Kirim foto dari bucket PRIVATE (lewat backend, tanpa URL publik)."""
    return kirim_file_privat(bukti.path_bukti, "penerimaan", bukti.mime_type)


def _halaman(query, urutan, ke_dict):
    page, per_page = pagination_args(default_per_page=20, max_per_page=50)
    total = db.session.scalar(select(func.count()).select_from(query.subquery()))
    rows = db.session.execute(query.order_by(*urutan).limit(per_page).offset((page - 1) * per_page)).all()
    return success({
        "items": [ke_dict(*row) for row in rows],
        "pagination": {"page": page, "per_page": per_page, "total": total,
                       "total_pages": ceil(total / per_page) if total else 0},
    })


# ---------------------------------------------------------------------
# Pengiriman
# ---------------------------------------------------------------------

def _pengiriman_customer(kirim, pesanan):
    data = pengiriman_dict(kirim)
    data.update({"pesanan_id": pesanan.pesanan_id, "status_pesanan": pesanan.status_pesanan,
                 "tanggal_pesanan": iso(pesanan.tanggal_pesanan)})
    return data


def _query_pengiriman_saya():
    return (select(Pengiriman, Pesanan).join(Pesanan, Pesanan.pesanan_id == Pengiriman.pesanan_id)
            .where(Pesanan.customer_id == g.current_user.customer_id))


@pengiriman_bp.get("/pengiriman")
@customer_required
def daftar_pengiriman():
    query = _query_pengiriman_saya()
    status = request.args.get("status")
    if status:
        if status not in STATUS_PENGIRIMAN:
            raise ApiError("Status pengiriman harus Preparing, Shipped, atau Delivered.", 422)
        query = query.where(Pengiriman.status_pengiriman == status)
    return _halaman(query, (Pesanan.tanggal_pesanan.desc(), Pesanan.pesanan_id.desc()),
                    _pengiriman_customer)


@pengiriman_bp.get("/pengiriman/<int:pengiriman_id>")
@customer_required
def detail_pengiriman(pengiriman_id):
    row = db.session.execute(
        _query_pengiriman_saya().where(Pengiriman.pengiriman_id == pengiriman_id)).one_or_none()
    if row is None:
        raise ApiError("Pengiriman tidak ditemukan.", 404)
    return success(_pengiriman_customer(*row))


# ---------------------------------------------------------------------
# Bukti penerimaan
# ---------------------------------------------------------------------

def _bukti_saya(bukti_id):
    bukti = db.session.scalars(
        select(BuktiPenerimaan).join(Pesanan, Pesanan.pesanan_id == BuktiPenerimaan.pesanan_id)
        .where(BuktiPenerimaan.bukti_penerimaan_id == bukti_id,
               Pesanan.customer_id == g.current_user.customer_id)
    ).one_or_none()
    if bukti is None:
        raise ApiError("Bukti penerimaan tidak ditemukan.", 404)
    return bukti


@pengiriman_bp.post("/bukti-penerimaan/upload/<int:pesanan_id>")
@customer_required
def upload_bukti(pesanan_id):
    kunci = kunci_dari_request()  # divalidasi sebelum apa pun
    if set(request.files) - {"bukti"}:
        raise ApiError("Kirim foto bukti pada field 'bukti'.", 422)
    bukti_id = unggah_bukti_penerimaan(g.current_user, pesanan_id, request.form, request.files.get("bukti"),
                                       kunci_idem=kunci)
    bukti = db.session.get(BuktiPenerimaan, bukti_id)
    if getattr(g, "bukti_ulang", False):
        data = bukti_penerimaan_dict(bukti)
        data["duplikat"] = True
        return success(data, "Bukti penerimaan ini sudah diterima sebelumnya dan menunggu pemeriksaan Admin.", 200)
    return success(bukti_penerimaan_dict(bukti),
                   "Bukti penerimaan terkirim dan menunggu pemeriksaan Admin.", 201)


@pengiriman_bp.get("/bukti-penerimaan")
@customer_required
def daftar_bukti():
    query = (select(BuktiPenerimaan).join(Pesanan, Pesanan.pesanan_id == BuktiPenerimaan.pesanan_id)
             .where(Pesanan.customer_id == g.current_user.customer_id))
    status = request.args.get("status")
    if status:
        if status not in STATUS_BUKTI:
            raise ApiError("Status bukti harus Pending, Approved, atau Rejected.", 422)
        query = query.where(BuktiPenerimaan.status_bukti == status)
    pesanan_id = query_int("pesanan_id", "ID pesanan", minimum=1)
    if pesanan_id is not None:
        query = query.where(BuktiPenerimaan.pesanan_id == pesanan_id)
    return _halaman(query, (BuktiPenerimaan.tanggal_upload.desc(), BuktiPenerimaan.bukti_penerimaan_id.desc()),
                    bukti_penerimaan_dict)


@pengiriman_bp.get("/bukti-penerimaan/<int:bukti_id>")
@customer_required
def detail_bukti(bukti_id):
    return success(bukti_penerimaan_dict(_bukti_saya(bukti_id)))


@pengiriman_bp.get("/bukti-penerimaan/<int:bukti_id>/foto")
@customer_required
def foto_bukti(bukti_id):
    return kirim_foto_penerimaan(_bukti_saya(bukti_id))
