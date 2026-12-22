"""Blueprint Admin: tarif pengiriman (hanya Admin; Customer 403, belum login 401).

  GET    /api/admin/tarif-pengiriman        Daftar semua tarif + jumlah pesanan
         yang memakainya. Filter: q (nama wilayah),
         sort (nama | biaya | biaya_desc | terbaru).
  GET    /api/admin/tarif-pengiriman/<id>   Detail.
  POST   /api/admin/tarif-pengiriman        Tambah {nama_wilayah, biaya_pengiriman}
  PATCH  /api/admin/tarif-pengiriman/<id>   Ubah   {nama_wilayah?, biaya_pengiriman?}
         Nama wilayah tarif yang sudah dipakai pesanan tidak dapat diubah.
  DELETE /api/admin/tarif-pengiriman/<id>   Hapus (hanya jika belum pernah dipakai).

Tidak ada status Active/Inactive: semua tarif yang tersimpan dapat dipilih
Customer lewat GET /api/tarif-pengiriman (routes/pesanan.py).
Aturan lengkap: services/pengiriman.py.
"""

from flask import Blueprint, g, request
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError

from extensions import db
from models import TarifPengiriman
from services.pengiriman import buat_tarif, hapus_tarif, jumlah_pemakaian, tarif_dict, ubah_tarif
from utils.responses import ApiError, success
from utils.security import admin_required
from utils.validators import clean, escape_like, json_body

admin_tarif_bp = Blueprint("admin_tarif", __name__, url_prefix="/api/admin/tarif-pengiriman")

_SORT = {
    "nama": (func.lower(TarifPengiriman.nama_wilayah).asc(), TarifPengiriman.tarif_pengiriman_id.asc()),
    "biaya": (TarifPengiriman.biaya_pengiriman.asc(), func.lower(TarifPengiriman.nama_wilayah).asc()),
    "biaya_desc": (TarifPengiriman.biaya_pengiriman.desc(), func.lower(TarifPengiriman.nama_wilayah).asc()),
    "terbaru": (TarifPengiriman.tanggal_dibuat.desc(), TarifPengiriman.tarif_pengiriman_id.desc()),
}


@admin_tarif_bp.before_request
@admin_required
def _only_admin():
    """Seluruh route di Blueprint ini wajib login Admin."""


def _get_or_404(tarif_id):
    tarif = db.session.get(TarifPengiriman, tarif_id)
    if tarif is None:
        raise ApiError("Tarif pengiriman tidak ditemukan.", 404)
    return tarif


def _commit_unique():
    """Commit; bentrok UNIQUE nama_wilayah (dua Admin bersamaan) menjadi 409."""
    try:
        db.session.commit()
    except IntegrityError:
        db.session.rollback()
        message = "Nama wilayah sudah terdaftar."
        raise ApiError(message, 409, {"nama_wilayah": message})


@admin_tarif_bp.get("")
def daftar():
    query = select(TarifPengiriman)
    q = clean(request.args.get("q"))[:150]
    if q:
        query = query.where(TarifPengiriman.nama_wilayah.ilike(f"%{escape_like(q)}%", escape="\\"))
    sort = request.args.get("sort") or "nama"
    if sort not in _SORT:
        raise ApiError("Urutan harus nama, biaya, biaya_desc, atau terbaru.", 422)
    items = db.session.scalars(query.order_by(*_SORT[sort])).all()
    dipakai = jumlah_pemakaian([t.tarif_pengiriman_id for t in items])
    return success({
        "items": [tarif_dict(t, dipakai.get(t.tarif_pengiriman_id, 0)) for t in items],
        "jumlah_total": db.session.scalar(select(func.count()).select_from(TarifPengiriman)),
    })


@admin_tarif_bp.get("/<int:tarif_id>")
def detail(tarif_id):
    return success(tarif_dict(_get_or_404(tarif_id)))


@admin_tarif_bp.post("")
def tambah():
    tarif = buat_tarif(json_body(), g.current_user)
    _commit_unique()
    return success(tarif_dict(tarif), "Tarif pengiriman berhasil ditambahkan.", 201)


@admin_tarif_bp.route("/<int:tarif_id>", methods=["PATCH", "PUT"])
def ubah(tarif_id):
    tarif, berubah = ubah_tarif(tarif_id, json_body())
    _commit_unique()
    if not berubah:
        return success(tarif_dict(tarif), "Tidak ada perubahan.")
    pesan = "Tarif pengiriman berhasil diperbarui."
    if "biaya_pengiriman" in berubah:
        pesan += " Biaya baru hanya berlaku untuk pesanan berikutnya."
    return success(tarif_dict(tarif), pesan)


@admin_tarif_bp.delete("/<int:tarif_id>")
def hapus(tarif_id):
    hapus_tarif(tarif_id)
    try:
        db.session.commit()
    except IntegrityError:  # pengaman: FK RESTRICT dari pengiriman
        db.session.rollback()
        raise ApiError("Tarif ini sudah dipakai pesanan dan tidak dapat dihapus "
                       "agar riwayat pesanan lama tetap utuh.", 409)
    return success(message="Tarif pengiriman berhasil dihapus.")
