"""Blueprint Admin: pengelolaan pesanan.

  GET  /api/admin/pesanan             Daftar pesanan semua Customer.
       Filter: status, customer_id, q (nomor pesanan / nama / email /
               telepon Customer / nama atau telepon penerima),
               status_pembayaran (Pending|Verified|Rejected|Tidak Ada) dan
               status_bukti (Pending|Approved|Rejected|Tidak Ada): status
               pembayaran / bukti penerimaan TERAKHIR pesanan,
               dari & sampai (YYYY-MM-DD, WIT),
               sort (terbaru | terlama | total | total_desc), page, per_page.
  GET  /api/admin/pesanan/ringkasan   Jumlah pesanan per status, bukti
                                      pembayaran & bukti penerimaan yang
                                      menunggu verifikasi, pesanan siap dikirim.
  GET  /api/admin/pesanan/<id>        Detail lengkap pesanan.
  POST /api/admin/pesanan/<id>/batal  {"alasan": "..."}  (wajib)
       Hanya Waiting Payment / Processing. Stok yang pernah dipotong untuk
       pesanan ini dikembalikan (mutasi Masuk), dalam transaksi yang sama.

Perubahan status lain punya aksi sendiri:
Waiting Payment -> Processing lewat verifikasi pembayaran
(/api/admin/pembayaran), Processing -> Shipped lewat /api/admin/pengiriman,
Shipped -> Completed lewat persetujuan bukti penerimaan
(/api/admin/bukti-penerimaan).
"""

from math import ceil

from flask import Blueprint, g, request
from sqlalchemy import cast, func, or_, select, String
from sqlalchemy.orm import selectinload

from extensions import db
from models import BuktiPenerimaan, Customer, Pembayaran, Pengiriman, Pesanan
from models.constants import STATUS_BUKTI, STATUS_PEMBAYARAN, STATUS_PESANAN
from services.pesanan import batalkan_pesanan, opsi_muat_detail, pesanan_detail, pesanan_ringkas
from utils.responses import ApiError, success
from utils.security import admin_required
from utils.validators import (
    clean, escape_like, json_body, pagination_args, query_date, query_int,
)
from utils.waktu import day_range

admin_pesanan_bp = Blueprint("admin_pesanan", __name__, url_prefix="/api/admin/pesanan")

_SORT = {
    "terbaru": (Pesanan.tanggal_pesanan.desc(), Pesanan.pesanan_id.desc()),
    "terlama": (Pesanan.tanggal_pesanan.asc(), Pesanan.pesanan_id.asc()),
    "total": (Pesanan.total_harga.asc(), Pesanan.pesanan_id.asc()),
    "total_desc": (Pesanan.total_harga.desc(), Pesanan.pesanan_id.desc()),
}


@admin_pesanan_bp.before_request
@admin_required
def _only_admin():
    """Seluruh route di Blueprint ini wajib login Admin."""


def _muat(pesanan_id):
    pesanan = db.session.scalars(
        select(Pesanan).where(Pesanan.pesanan_id == pesanan_id)
        .options(*opsi_muat_detail())
        .execution_options(populate_existing=True)
    ).one_or_none()
    if pesanan is None:
        raise ApiError("Pesanan tidak ditemukan.", 404)
    return pesanan


@admin_pesanan_bp.get("")
def daftar():
    query = select(Pesanan).join(Customer, Customer.customer_id == Pesanan.customer_id)

    status = request.args.get("status")
    if status:
        if status not in STATUS_PESANAN:
            raise ApiError("Status pesanan tidak dikenal.", 422, {"status": "Status tidak dikenal."})
        query = query.where(Pesanan.status_pesanan == status)

    customer_id = query_int("customer_id", "ID customer", minimum=1)
    if customer_id is not None:
        query = query.where(Pesanan.customer_id == customer_id)

    q = clean(request.args.get("q"))[:100]
    if q:
        pola = f"%{escape_like(q.lstrip('#'))}%"
        penerima = (select(Pengiriman.pesanan_id)
                    .where(or_(Pengiriman.nama_penerima.ilike(pola, escape="\\"),
                               Pengiriman.no_telepon_penerima.ilike(pola, escape="\\"))))
        kondisi = [Customer.nama.ilike(pola, escape="\\"), Customer.email.ilike(pola, escape="\\"),
                   Customer.no_telepon.ilike(pola, escape="\\"), Pesanan.pesanan_id.in_(penerima)]
        nomor = q.lstrip("#")
        if nomor.isdigit():
            kondisi.append(cast(Pesanan.pesanan_id, String) == nomor)
        query = query.where(or_(*kondisi))

    for nama, model, kolom_status, kolom_id, sah in (
            ("status_pembayaran", Pembayaran, Pembayaran.status_pembayaran,
             Pembayaran.pembayaran_id, STATUS_PEMBAYARAN),
            ("status_bukti", BuktiPenerimaan, BuktiPenerimaan.status_bukti,
             BuktiPenerimaan.bukti_penerimaan_id, STATUS_BUKTI)):
        nilai = request.args.get(nama)
        if not nilai:
            continue
        if nilai not in sah and nilai != "Tidak Ada":
            message = f"{nama} harus salah satu dari: {', '.join(sah)}, Tidak Ada."
            raise ApiError(message, 422, {nama: message})
        terakhir = (select(kolom_status).where(model.pesanan_id == Pesanan.pesanan_id)
                    .order_by(kolom_id.desc()).limit(1).correlate(Pesanan).scalar_subquery())
        query = query.where(terakhir.is_(None) if nilai == "Tidak Ada" else terakhir == nilai)

    dari, sampai = query_date("dari"), query_date("sampai")
    if dari and sampai and dari > sampai:
        raise ApiError("Tanggal 'dari' tidak boleh setelah tanggal 'sampai'.", 422)
    if dari:
        query = query.where(Pesanan.tanggal_pesanan >= day_range(dari)[0])
    if sampai:
        query = query.where(Pesanan.tanggal_pesanan < day_range(sampai)[1])

    sort = request.args.get("sort") or "terbaru"
    if sort not in _SORT:
        raise ApiError("Urutan harus terbaru, terlama, total, atau total_desc.", 422)

    page, per_page = pagination_args(default_per_page=20)
    total = db.session.scalar(select(func.count()).select_from(query.subquery()))
    items = db.session.scalars(
        query.options(selectinload(Pesanan.detail), selectinload(Pesanan.pembayaran),
                      selectinload(Pesanan.pengiriman), selectinload(Pesanan.customer))
        .order_by(*_SORT[sort]).limit(per_page).offset((page - 1) * per_page)
    ).all()
    return success({
        "items": [pesanan_ringkas(p, untuk_admin=True) for p in items],
        "pagination": {"page": page, "per_page": per_page, "total": total,
                       "total_pages": ceil(total / per_page) if total else 0},
    })


@admin_pesanan_bp.get("/ringkasan")
def ringkasan():
    per_status = dict(db.session.execute(
        select(Pesanan.status_pesanan, func.count()).group_by(Pesanan.status_pesanan)
    ).all())
    menunggu_verifikasi = db.session.scalar(
        select(func.count()).select_from(Pembayaran).where(Pembayaran.status_pembayaran == "Pending")
    )
    # Yang masih dapat diproses Admin (pesanan belum dibatalkan / belum lewat)
    perlu_verifikasi = db.session.scalar(
        select(func.count()).select_from(Pembayaran)
        .join(Pesanan, Pesanan.pesanan_id == Pembayaran.pesanan_id)
        .where(Pembayaran.status_pembayaran == "Pending", Pesanan.status_pesanan == "Waiting Payment")
    )
    bukti_menunggu = db.session.scalar(
        select(func.count()).select_from(BuktiPenerimaan).where(BuktiPenerimaan.status_bukti == "Pending")
    )
    siap_dikirim = db.session.scalar(
        select(func.count()).select_from(Pengiriman)
        .join(Pesanan, Pesanan.pesanan_id == Pengiriman.pesanan_id)
        .where(Pengiriman.status_pengiriman == "Preparing", Pesanan.status_pesanan == "Processing")
    )
    return success({
        "per_status": {status: per_status.get(status, 0) for status in STATUS_PESANAN},
        "total": sum(per_status.values()),
        "pembayaran_menunggu_verifikasi": menunggu_verifikasi,
        "pembayaran_perlu_verifikasi": perlu_verifikasi,
        "bukti_penerimaan_menunggu": bukti_menunggu,
        "siap_dikirim": siap_dikirim,
    })


@admin_pesanan_bp.get("/<int:pesanan_id>")
def detail(pesanan_id):
    return success(pesanan_detail(_muat(pesanan_id), untuk_admin=True))


@admin_pesanan_bp.post("/<int:pesanan_id>/batal")
def batal(pesanan_id):
    data = json_body()
    unknown = set(data) - {"alasan"}
    if unknown:
        raise ApiError("Field tidak dikenal: " + ", ".join(sorted(unknown)) + ".", 422)
    _, dikembalikan = batalkan_pesanan(pesanan_id, g.current_user, data.get("alasan"))
    db.session.commit()  # status + riwayat + pengembalian stok sekaligus
    pesan = "Pesanan dibatalkan."
    if dikembalikan:
        pesan += " Stok produk dikembalikan."
    return success(pesanan_detail(_muat(pesanan_id), untuk_admin=True), pesan)
