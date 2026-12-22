"""Blueprint Admin: verifikasi pembayaran.

  GET  /api/admin/pembayaran              Daftar pembayaran.
       Filter: status (Pending|Verified|Rejected), metode (QRIS|Transfer Bank),
               customer_id, pesanan_id, q (#nomor pesanan / nama / email),
               dari & sampai (YYYY-MM-DD, WIT, atas tanggal_pembayaran),
               sort (terbaru | terlama), page, per_page.
               Riwayat seluruh pembayaran satu pesanan: ?pesanan_id=<id>.
  GET  /api/admin/pembayaran/ringkasan    Ringkasan yang menunggu verifikasi.
  GET  /api/admin/pembayaran/<id>         Detail pembayaran + pesanan + seluruh
                                          riwayat pembayaran pesanan tsb.
  GET  /api/admin/pembayaran/<id>/bukti   Gambar bukti.
  POST /api/admin/pembayaran/<id>/verifikasi   (tanpa body)
  POST /api/admin/pembayaran/<id>/tolak        {"alasan": "..."} (wajib)
"""

from math import ceil

from flask import Blueprint, g, request
from sqlalchemy import String, cast, func, or_, select

from extensions import db
from models import Customer, Pembayaran, Pesanan
from models.constants import METODE_PEMBAYARAN, STATUS_PEMBAYARAN
from routes.pembayaran import kirim_bukti
from services.pembayaran import tolak_pembayaran, verifikasi_pembayaran
from services.pesanan import opsi_muat_detail, pembayaran_dict, pesanan_detail
from utils.responses import ApiError, success
from utils.security import admin_required
from utils.validators import clean, escape_like, json_body, pagination_args, query_date, query_int
from utils.waktu import day_range, iso

admin_pembayaran_bp = Blueprint("admin_pembayaran", __name__, url_prefix="/api/admin/pembayaran")


@admin_pembayaran_bp.before_request
@admin_required
def _only_admin():
    """Seluruh route di Blueprint ini wajib login Admin."""


def _dict_admin(bayar, pesanan, customer):
    data = pembayaran_dict(bayar, untuk_admin=True)
    data.update({
        "status_pesanan": pesanan.status_pesanan,
        "total_pesanan": float(pesanan.total_harga),
        "customer": {"customer_id": customer.customer_id, "nama": customer.nama, "email": customer.email},
    })
    return data


def _get_or_404(pembayaran_id):
    bayar = db.session.get(Pembayaran, pembayaran_id)
    if bayar is None:
        raise ApiError("Pembayaran tidak ditemukan.", 404)
    return bayar


@admin_pembayaran_bp.get("")
def daftar():
    query = (select(Pembayaran, Pesanan, Customer)
             .join(Pesanan, Pesanan.pesanan_id == Pembayaran.pesanan_id)
             .join(Customer, Customer.customer_id == Pesanan.customer_id))

    status = request.args.get("status")
    if status:
        if status not in STATUS_PEMBAYARAN:
            raise ApiError("Status pembayaran harus Pending, Verified, atau Rejected.", 422)
        query = query.where(Pembayaran.status_pembayaran == status)
    metode = request.args.get("metode")
    if metode:
        if metode not in METODE_PEMBAYARAN:
            raise ApiError("Metode harus QRIS atau Transfer Bank.", 422)
        query = query.where(Pembayaran.metode_pembayaran == metode)
    for name, column, label in (("customer_id", Pesanan.customer_id, "ID customer"),
                                ("pesanan_id", Pembayaran.pesanan_id, "ID pesanan")):
        value = query_int(name, label, minimum=1)
        if value is not None:
            query = query.where(column == value)

    q = clean(request.args.get("q"))[:100]
    if q:
        pola = f"%{escape_like(q.lstrip('#'))}%"
        kondisi = [Customer.nama.ilike(pola, escape="\\"), Customer.email.ilike(pola, escape="\\")]
        if q.lstrip("#").isdigit():
            kondisi.append(cast(Pembayaran.pesanan_id, String) == q.lstrip("#"))
        query = query.where(or_(*kondisi))

    dari, sampai = query_date("dari"), query_date("sampai")
    if dari and sampai and dari > sampai:
        raise ApiError("Tanggal 'dari' tidak boleh setelah tanggal 'sampai'.", 422)
    if dari:
        query = query.where(Pembayaran.tanggal_pembayaran >= day_range(dari)[0])
    if sampai:
        query = query.where(Pembayaran.tanggal_pembayaran < day_range(sampai)[1])

    sort = request.args.get("sort") or "terbaru"
    if sort not in ("terbaru", "terlama"):
        raise ApiError("Urutan harus terbaru atau terlama.", 422)
    order = ((Pembayaran.tanggal_pembayaran.desc(), Pembayaran.pembayaran_id.desc()) if sort == "terbaru"
             else (Pembayaran.tanggal_pembayaran.asc(), Pembayaran.pembayaran_id.asc()))

    page, per_page = pagination_args(default_per_page=20)
    total = db.session.scalar(select(func.count()).select_from(query.subquery()))
    rows = db.session.execute(query.order_by(*order).limit(per_page).offset((page - 1) * per_page)).all()
    return success({
        "items": [_dict_admin(b, p, c) for b, p, c in rows],
        "pagination": {"page": page, "per_page": per_page, "total": total,
                       "total_pages": ceil(total / per_page) if total else 0},
    })


@admin_pembayaran_bp.get("/ringkasan")
def ringkasan():
    per_status = dict(db.session.execute(
        select(Pembayaran.status_pembayaran, func.count()).group_by(Pembayaran.status_pembayaran)
    ).all())
    pending = select(Pembayaran).where(Pembayaran.status_pembayaran == "Pending").subquery()
    jumlah, nominal, tertua = db.session.execute(
        select(func.count(), func.coalesce(func.sum(pending.c.jumlah_bayar), 0),
               func.min(pending.c.tanggal_pembayaran))
    ).one()
    per_metode = dict(db.session.execute(
        select(pending.c.metode_pembayaran, func.count()).group_by(pending.c.metode_pembayaran)
    ).all())
    return success({
        "menunggu_verifikasi": jumlah,
        "nominal_menunggu": float(nominal),
        "pending_tertua": iso(tertua),
        "menunggu_per_metode": {m: per_metode.get(m, 0) for m in METODE_PEMBAYARAN},
        "per_status": {s: per_status.get(s, 0) for s in STATUS_PEMBAYARAN},
    })


def _detail(pembayaran_id):
    bayar = _get_or_404(pembayaran_id)
    pesanan = db.session.scalars(
        select(Pesanan).where(Pesanan.pesanan_id == bayar.pesanan_id)
        .options(*opsi_muat_detail()).execution_options(populate_existing=True)
    ).one()
    db.session.refresh(bayar)
    data = _dict_admin(bayar, pesanan, pesanan.customer)
    data["pesanan"] = pesanan_detail(pesanan, untuk_admin=True)  # termasuk seluruh riwayat pembayaran
    return data


@admin_pembayaran_bp.get("/<int:pembayaran_id>")
def detail(pembayaran_id):
    return success(_detail(pembayaran_id))


@admin_pembayaran_bp.get("/<int:pembayaran_id>/bukti")
def bukti(pembayaran_id):
    return kirim_bukti(_get_or_404(pembayaran_id))


@admin_pembayaran_bp.post("/<int:pembayaran_id>/verifikasi")
def verifikasi(pembayaran_id):
    if request.get_data():
        data = json_body()
        if data:
            raise ApiError("Verifikasi tidak menerima data tambahan.", 422)
    verifikasi_pembayaran(pembayaran_id, g.current_user)
    db.session.commit()  # pembayaran + stok + mutasi + status pesanan + riwayat sekaligus
    return success(_detail(pembayaran_id), "Pembayaran diverifikasi. Pesanan diproses dan stok dikurangi.")


@admin_pembayaran_bp.post("/<int:pembayaran_id>/tolak")
def tolak(pembayaran_id):
    data = json_body()
    if set(data) - {"alasan"}:
        raise ApiError("Field tidak dikenal: " + ", ".join(sorted(set(data) - {"alasan"})) + ".", 422)
    tolak_pembayaran(pembayaran_id, g.current_user, data.get("alasan"))
    db.session.commit()
    return success(_detail(pembayaran_id),
                   "Pembayaran ditolak. Customer dapat mengunggah bukti baru dalam 24 jam.")
