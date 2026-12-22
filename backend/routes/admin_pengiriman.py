"""Blueprint Admin: pengelolaan pengiriman (hanya Admin).

  GET  /api/admin/pengiriman              Daftar pengiriman semua pesanan.
       Filter: status (Preparing|Shipped|Delivered),
               status_pesanan (Waiting Payment|Processing|Shipped|Completed|Cancelled),
               siap_kirim=true (sudah dibayar & masih Preparing),
               tarif_pengiriman_id, customer_id, pesanan_id,
               q (#nomor pesanan / nama penerima / telepon / nama atau email Customer /
                  nomor resi),
               dari & sampai (YYYY-MM-DD, WIT) atas tanggal yang dipilih lewat
               berdasarkan = pesanan (default) | pengiriman | diterima,
               sort (terbaru | terlama | dikirim_terbaru | dikirim_terlama), page, per_page.
  GET  /api/admin/pengiriman/ringkasan    Jumlah per status, siap dikirim, menunggu bukti.
  GET  /api/admin/pengiriman/<id>         Detail pengiriman + penerima + pesanan lengkap.
  POST /api/admin/pengiriman/<id>/kirim   Preparing -> Shipped.
       {"tanggal_pengiriman": "2026-12-22T10:30" (opsional, default sekarang; tanpa
        zona waktu = WIT), "nomor_resi": "..." (opsional, disimpan di
        pengiriman.nomor_resi), "kurir": "..." (opsional, masuk riwayat),
        "catatan": "..." (opsional, masuk riwayat)}
  PATCH /api/admin/pengiriman/<id>        Isi/koreksi resi atau kurir selama Shipped.
       {"nomor_resi": "..." | null, "kurir": "...", "catatan": "..."}
       Status tidak berubah; perubahan dicatat di riwayat (Shipped -> Shipped).
       Data penerima (snapshot) tidak dapat diubah.

Delivered hanya lewat persetujuan bukti penerimaan (/api/admin/bukti-penerimaan).
"""

from math import ceil

from flask import Blueprint, g, request
from sqlalchemy import String, cast, exists, func, or_, select

from extensions import db
from models import BuktiPenerimaan, Customer, Pengiriman, Pesanan
from models.constants import STATUS_PENGIRIMAN, STATUS_PESANAN
from services.pengiriman import kirim_pesanan, perbarui_info_pengiriman
from services.pesanan import opsi_muat_detail, pengiriman_dict, pesanan_detail
from utils.responses import ApiError, success
from utils.security import admin_required
from utils.validators import (
    clean, escape_like, json_body, pagination_args, query_bool, query_date, query_int,
)
from utils.waktu import day_range, iso

admin_pengiriman_bp = Blueprint("admin_pengiriman", __name__, url_prefix="/api/admin/pengiriman")

_KOLOM_TANGGAL = {
    "pesanan": Pesanan.tanggal_pesanan,
    "pengiriman": Pengiriman.tanggal_pengiriman,
    "diterima": Pengiriman.tanggal_diterima,
}
_SORT = {
    "terbaru": (Pesanan.tanggal_pesanan.desc(), Pesanan.pesanan_id.desc()),
    "terlama": (Pesanan.tanggal_pesanan.asc(), Pesanan.pesanan_id.asc()),
    "dikirim_terbaru": (Pengiriman.tanggal_pengiriman.desc().nulls_last(), Pesanan.pesanan_id.desc()),
    "dikirim_terlama": (Pengiriman.tanggal_pengiriman.asc().nulls_last(), Pesanan.pesanan_id.asc()),
}


@admin_pengiriman_bp.before_request
@admin_required
def _only_admin():
    """Seluruh route di Blueprint ini wajib login Admin."""


def _siap_kirim():
    return (Pengiriman.status_pengiriman == "Preparing") & (Pesanan.status_pesanan == "Processing")


def _baris_dict(kirim, pesanan, customer, status_bukti):
    data = pengiriman_dict(kirim)
    data.update({
        "pesanan_id": pesanan.pesanan_id,
        "tanggal_pesanan": iso(pesanan.tanggal_pesanan),
        "status_pesanan": pesanan.status_pesanan,
        "total_harga": float(pesanan.total_harga),
        "customer": {"customer_id": customer.customer_id, "nama": customer.nama, "email": customer.email},
        "status_bukti_penerimaan": status_bukti,
        "dapat_dikirim": kirim.status_pengiriman == "Preparing" and pesanan.status_pesanan == "Processing",
    })
    return data


@admin_pengiriman_bp.get("")
def daftar():
    bukti_terakhir = (
        select(BuktiPenerimaan.status_bukti)
        .where(BuktiPenerimaan.pesanan_id == Pesanan.pesanan_id)
        .order_by(BuktiPenerimaan.bukti_penerimaan_id.desc()).limit(1)
        .correlate(Pesanan).scalar_subquery()
    )
    query = (select(Pengiriman, Pesanan, Customer, bukti_terakhir)
             .join(Pesanan, Pesanan.pesanan_id == Pengiriman.pesanan_id)
             .join(Customer, Customer.customer_id == Pesanan.customer_id))

    status = request.args.get("status")
    if status:
        if status not in STATUS_PENGIRIMAN:
            raise ApiError("Status pengiriman harus Preparing, Shipped, atau Delivered.", 422)
        query = query.where(Pengiriman.status_pengiriman == status)
    status_pesanan = request.args.get("status_pesanan")
    if status_pesanan:
        if status_pesanan not in STATUS_PESANAN:
            raise ApiError("Status pesanan tidak dikenal.", 422)
        query = query.where(Pesanan.status_pesanan == status_pesanan)
    siap = query_bool("siap_kirim")
    if siap is not None:
        query = query.where(_siap_kirim() if siap else ~_siap_kirim())
    for name, column, label in (("customer_id", Pesanan.customer_id, "ID customer"),
                                ("pesanan_id", Pengiriman.pesanan_id, "ID pesanan"),
                                ("tarif_pengiriman_id", Pengiriman.tarif_pengiriman_id, "ID tarif")):
        value = query_int(name, label, minimum=1)
        if value is not None:
            query = query.where(column == value)

    q = clean(request.args.get("q"))[:100]
    if q:
        pola = f"%{escape_like(q.lstrip('#'))}%"
        kondisi = [Pengiriman.nama_penerima.ilike(pola, escape="\\"),
                   Pengiriman.no_telepon_penerima.ilike(pola, escape="\\"),
                   Customer.nama.ilike(pola, escape="\\"), Customer.email.ilike(pola, escape="\\"),
                   Pengiriman.nomor_resi.ilike(pola, escape="\\")]
        if q.lstrip("#").isdigit():
            kondisi.append(cast(Pengiriman.pesanan_id, String) == q.lstrip("#"))
        query = query.where(or_(*kondisi))

    berdasarkan = request.args.get("berdasarkan") or "pesanan"
    if berdasarkan not in _KOLOM_TANGGAL:
        raise ApiError("Parameter berdasarkan harus pesanan, pengiriman, atau diterima.", 422)
    kolom = _KOLOM_TANGGAL[berdasarkan]
    dari, sampai = query_date("dari"), query_date("sampai")
    if dari and sampai and dari > sampai:
        raise ApiError("Tanggal 'dari' tidak boleh setelah tanggal 'sampai'.", 422)
    if dari:
        query = query.where(kolom >= day_range(dari)[0])
    if sampai:
        query = query.where(kolom < day_range(sampai)[1])

    sort = request.args.get("sort") or "terbaru"
    if sort not in _SORT:
        raise ApiError("Urutan harus terbaru, terlama, dikirim_terbaru, atau dikirim_terlama.", 422)

    page, per_page = pagination_args(default_per_page=20)
    total = db.session.scalar(select(func.count()).select_from(query.subquery()))
    rows = db.session.execute(query.order_by(*_SORT[sort]).limit(per_page).offset((page - 1) * per_page)).all()
    return success({
        "items": [_baris_dict(k, p, c, sb) for k, p, c, sb in rows],
        "pagination": {"page": page, "per_page": per_page, "total": total,
                       "total_pages": ceil(total / per_page) if total else 0},
    })


@admin_pengiriman_bp.get("/ringkasan")
def ringkasan():
    per_status = dict(db.session.execute(
        select(Pengiriman.status_pengiriman, func.count()).group_by(Pengiriman.status_pengiriman)
    ).all())
    siap = db.session.scalar(
        select(func.count()).select_from(Pengiriman)
        .join(Pesanan, Pesanan.pesanan_id == Pengiriman.pesanan_id).where(_siap_kirim()))
    ada_bukti_pending = exists().where(BuktiPenerimaan.pesanan_id == Pengiriman.pesanan_id,
                                       BuktiPenerimaan.status_bukti == "Pending")
    dikirim_tanpa_bukti = db.session.scalar(
        select(func.count()).select_from(Pengiriman)
        .where(Pengiriman.status_pengiriman == "Shipped", ~ada_bukti_pending))
    bukti_pending = db.session.scalar(
        select(func.count()).select_from(BuktiPenerimaan).where(BuktiPenerimaan.status_bukti == "Pending"))
    return success({
        "per_status": {s: per_status.get(s, 0) for s in STATUS_PENGIRIMAN},
        "siap_dikirim": siap,
        "dikirim_menunggu_bukti_customer": dikirim_tanpa_bukti,
        "bukti_penerimaan_menunggu": bukti_pending,
    })


def _detail(pengiriman_id):
    kirim = db.session.get(Pengiriman, pengiriman_id)
    if kirim is None:
        raise ApiError("Pengiriman tidak ditemukan.", 404)
    pesanan = db.session.scalars(
        select(Pesanan).where(Pesanan.pesanan_id == kirim.pesanan_id)
        .options(*opsi_muat_detail()).execution_options(populate_existing=True)
    ).one()
    kirim = pesanan.pengiriman
    bukti = pesanan.bukti_penerimaan[-1] if pesanan.bukti_penerimaan else None
    data = _baris_dict(kirim, pesanan, pesanan.customer, bukti.status_bukti if bukti else None)
    data["pesanan"] = pesanan_detail(pesanan, untuk_admin=True)
    return data


@admin_pengiriman_bp.get("/<int:pengiriman_id>")
def detail(pengiriman_id):
    return success(_detail(pengiriman_id))


@admin_pengiriman_bp.post("/<int:pengiriman_id>/kirim")
def kirim(pengiriman_id):
    data = json_body() if request.get_data() else {}
    awal = db.session.get(Pengiriman, pengiriman_id)
    if awal is None:
        raise ApiError("Pengiriman tidak ditemukan.", 404)
    kirim_pesanan(awal.pesanan_id, g.current_user, data)
    db.session.commit()  # pengiriman + pesanan + riwayat sekaligus
    return success(_detail(pengiriman_id), "Pesanan ditandai dikirim.")


@admin_pengiriman_bp.patch("/<int:pengiriman_id>")
def perbarui(pengiriman_id):
    data = json_body()
    awal = db.session.get(Pengiriman, pengiriman_id)
    if awal is None:
        raise ApiError("Pengiriman tidak ditemukan.", 404)
    _, _, berubah = perbarui_info_pengiriman(awal.pesanan_id, g.current_user, data)
    db.session.commit()  # nomor resi + riwayat sekaligus
    return success(_detail(pengiriman_id),
                   "Informasi pengiriman diperbarui." if berubah else "Tidak ada perubahan.")
