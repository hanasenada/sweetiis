"""Blueprint Admin: pemeriksaan bukti penerimaan (hanya Admin).

  GET  /api/admin/bukti-penerimaan             Daftar bukti.
       Filter: status (Pending|Approved|Rejected), customer_id, pesanan_id,
               q (#nomor pesanan / nama / email Customer / nama penerima),
               dari & sampai (YYYY-MM-DD, WIT, atas tanggal_upload),
               sort (terbaru | terlama), page, per_page.
               Seluruh riwayat bukti satu pesanan: ?pesanan_id=<id>.
  GET  /api/admin/bukti-penerimaan/ringkasan   Jumlah per status, Pending tertua.
  GET  /api/admin/bukti-penerimaan/<id>        Detail bukti + pesanan + seluruh
                                               riwayat bukti pesanan tsb.
  GET  /api/admin/bukti-penerimaan/<id>/foto   Foto bukti.
  POST /api/admin/bukti-penerimaan/<id>/setujui   (tanpa body) -> Approved,
                                               pengiriman Delivered, pesanan Completed.
  POST /api/admin/bukti-penerimaan/<id>/tolak     {"alasan": "..."} (wajib)
"""

from math import ceil

from flask import Blueprint, g, request
from sqlalchemy import String, cast, func, or_, select

from extensions import db
from models import BuktiPenerimaan, Customer, Pengiriman, Pesanan
from models.constants import STATUS_BUKTI
from routes.pengiriman import kirim_foto_penerimaan
from services.bukti_penerimaan import setujui_bukti_penerimaan, tolak_bukti_penerimaan
from services.pesanan import bukti_penerimaan_dict, opsi_muat_detail, pesanan_detail
from utils.responses import ApiError, success
from utils.security import admin_required
from utils.validators import clean, escape_like, json_body, pagination_args, query_date, query_int
from utils.waktu import day_range, iso

admin_bukti_bp = Blueprint("admin_bukti_penerimaan", __name__, url_prefix="/api/admin/bukti-penerimaan")


@admin_bukti_bp.before_request
@admin_required
def _only_admin():
    """Seluruh route di Blueprint ini wajib login Admin."""


def _dict_admin(bukti, pesanan, customer, kirim):
    data = bukti_penerimaan_dict(bukti, untuk_admin=True)
    data.update({
        "status_pesanan": pesanan.status_pesanan,
        "status_pengiriman": kirim.status_pengiriman if kirim else None,
        "tanggal_pengiriman": iso(kirim.tanggal_pengiriman) if kirim else None,
        "nama_penerima": kirim.nama_penerima if kirim else None,
        "customer": {"customer_id": customer.customer_id, "nama": customer.nama, "email": customer.email},
    })
    return data


def _get_or_404(bukti_id):
    bukti = db.session.get(BuktiPenerimaan, bukti_id)
    if bukti is None:
        raise ApiError("Bukti penerimaan tidak ditemukan.", 404)
    return bukti


@admin_bukti_bp.get("")
def daftar():
    query = (select(BuktiPenerimaan, Pesanan, Customer, Pengiriman)
             .join(Pesanan, Pesanan.pesanan_id == BuktiPenerimaan.pesanan_id)
             .join(Customer, Customer.customer_id == Pesanan.customer_id)
             .outerjoin(Pengiriman, Pengiriman.pesanan_id == Pesanan.pesanan_id))

    status = request.args.get("status")
    if status:
        if status not in STATUS_BUKTI:
            raise ApiError("Status bukti harus Pending, Approved, atau Rejected.", 422)
        query = query.where(BuktiPenerimaan.status_bukti == status)
    for name, column, label in (("customer_id", Pesanan.customer_id, "ID customer"),
                                ("pesanan_id", BuktiPenerimaan.pesanan_id, "ID pesanan")):
        value = query_int(name, label, minimum=1)
        if value is not None:
            query = query.where(column == value)

    q = clean(request.args.get("q"))[:100]
    if q:
        pola = f"%{escape_like(q.lstrip('#'))}%"
        kondisi = [Customer.nama.ilike(pola, escape="\\"), Customer.email.ilike(pola, escape="\\"),
                   Pengiriman.nama_penerima.ilike(pola, escape="\\")]
        if q.lstrip("#").isdigit():
            kondisi.append(cast(BuktiPenerimaan.pesanan_id, String) == q.lstrip("#"))
        query = query.where(or_(*kondisi))

    dari, sampai = query_date("dari"), query_date("sampai")
    if dari and sampai and dari > sampai:
        raise ApiError("Tanggal 'dari' tidak boleh setelah tanggal 'sampai'.", 422)
    if dari:
        query = query.where(BuktiPenerimaan.tanggal_upload >= day_range(dari)[0])
    if sampai:
        query = query.where(BuktiPenerimaan.tanggal_upload < day_range(sampai)[1])

    sort = request.args.get("sort") or "terbaru"
    if sort not in ("terbaru", "terlama"):
        raise ApiError("Urutan harus terbaru atau terlama.", 422)
    order = ((BuktiPenerimaan.tanggal_upload.desc(), BuktiPenerimaan.bukti_penerimaan_id.desc())
             if sort == "terbaru"
             else (BuktiPenerimaan.tanggal_upload.asc(), BuktiPenerimaan.bukti_penerimaan_id.asc()))

    page, per_page = pagination_args(default_per_page=20)
    total = db.session.scalar(select(func.count()).select_from(query.subquery()))
    rows = db.session.execute(query.order_by(*order).limit(per_page).offset((page - 1) * per_page)).all()
    return success({
        "items": [_dict_admin(b, p, c, k) for b, p, c, k in rows],
        "pagination": {"page": page, "per_page": per_page, "total": total,
                       "total_pages": ceil(total / per_page) if total else 0},
    })


@admin_bukti_bp.get("/ringkasan")
def ringkasan():
    per_status = dict(db.session.execute(
        select(BuktiPenerimaan.status_bukti, func.count()).group_by(BuktiPenerimaan.status_bukti)
    ).all())
    tertua = db.session.scalar(
        select(func.min(BuktiPenerimaan.tanggal_upload)).where(BuktiPenerimaan.status_bukti == "Pending"))
    return success({
        "menunggu_pemeriksaan": per_status.get("Pending", 0),
        "pending_tertua": iso(tertua),
        "per_status": {s: per_status.get(s, 0) for s in STATUS_BUKTI},
    })


def _detail(bukti_id):
    bukti = _get_or_404(bukti_id)
    pesanan = db.session.scalars(
        select(Pesanan).where(Pesanan.pesanan_id == bukti.pesanan_id)
        .options(*opsi_muat_detail()).execution_options(populate_existing=True)
    ).one()
    db.session.refresh(bukti)
    data = _dict_admin(bukti, pesanan, pesanan.customer, pesanan.pengiriman)
    data["pesanan"] = pesanan_detail(pesanan, untuk_admin=True)  # termasuk seluruh riwayat bukti
    return data


@admin_bukti_bp.get("/<int:bukti_id>")
def detail(bukti_id):
    return success(_detail(bukti_id))


@admin_bukti_bp.get("/<int:bukti_id>/foto")
def foto(bukti_id):
    return kirim_foto_penerimaan(_get_or_404(bukti_id))


@admin_bukti_bp.post("/<int:bukti_id>/setujui")
def setujui(bukti_id):
    if request.get_data():
        data = json_body()
        if data:
            raise ApiError("Persetujuan tidak menerima data tambahan.", 422)
    setujui_bukti_penerimaan(bukti_id, g.current_user)
    db.session.commit()  # bukti + pengiriman + pesanan + riwayat sekaligus
    return success(_detail(bukti_id), "Bukti penerimaan disetujui. Pesanan selesai.")


@admin_bukti_bp.post("/<int:bukti_id>/tolak")
def tolak(bukti_id):
    data = json_body()
    if set(data) - {"alasan"}:
        raise ApiError("Field tidak dikenal: " + ", ".join(sorted(set(data) - {"alasan"})) + ".", 422)
    tolak_bukti_penerimaan(bukti_id, g.current_user, data.get("alasan"))
    db.session.commit()
    return success(_detail(bukti_id),
                   "Bukti penerimaan ditolak. Customer dapat mengunggah bukti baru.")
