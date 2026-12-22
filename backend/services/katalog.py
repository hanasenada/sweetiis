"""Pencarian, filter, pengurutan, dan pagination produk.

Parameter query yang didukung (semua opsional):
  q           teks pencarian di nama dan deskripsi produk
  kategori_id id kategori
  kategori    nama kategori (tanpa membedakan huruf besar/kecil)
  harga_min   harga minimal
  harga_max   harga maksimal
  tersedia    true = hanya stok tersedia > 0, false = hanya yang habis
  sort        nama | nama_desc | harga | harga_desc | terbaru | stok
Stok tersedia = stok fisik - reservasi pesanan aktif (services/reservasi.py).
Publik hanya melihat stok_tersedia; Admin melihat stok (fisik),
stok_direservasi, dan stok_tersedia. Sort "stok" untuk publik memakai stok
tersedia, untuk Admin stok fisik.
  page        halaman (mulai 1), per_page maksimal 100
Khusus Admin:
  status      Active | Draft (publik selalu Active)
  stok_maks   stok fisik <= nilai ini (untuk melihat stok menipis)
"""

from math import ceil

from flask import request
from sqlalchemy import func, or_, select

from extensions import db
from models import Kategori, Produk
from models.constants import STATUS_PRODUK
from services.reservasi import jumlah_reservasi, subquery_reservasi, tersedia as hitung_tersedia
from utils.responses import ApiError
from utils.validators import (
    clean, escape_like, pagination_args, query_bool, query_int, query_money,
)

_SORTS = {
    "nama": (Produk.nama_produk.asc(), Produk.produk_id.asc()),
    "nama_desc": (Produk.nama_produk.desc(), Produk.produk_id.desc()),
    "harga": (Produk.harga.asc(), Produk.produk_id.asc()),
    "harga_desc": (Produk.harga.desc(), Produk.produk_id.desc()),
    "terbaru": (Produk.produk_id.desc(),),
    "stok": (Produk.stok.asc(), Produk.produk_id.asc()),
}


def produk_dicts(items, admin=False):
    """Data produk + stok tersedia (satu query reservasi untuk semua produk)."""
    reservasi = jumlah_reservasi(p.produk_id for p in items)
    hasil = []
    for produk in items:
        data = produk.to_dict()
        direservasi = reservasi.get(produk.produk_id, 0)
        data["stok_tersedia"] = hitung_tersedia(produk.stok, direservasi)
        if admin:
            data["stok_direservasi"] = direservasi
        else:
            data.pop("stok")  # publik hanya melihat stok yang dapat dipesan
        hasil.append(data)
    return hasil


def produk_dict(produk, admin=False):
    return produk_dicts([produk], admin)[0]


def search_produk(admin=False):
    reservasi = subquery_reservasi()
    stok_tersedia = func.greatest(Produk.stok - func.coalesce(reservasi.c.jumlah, 0), 0)
    query = select(Produk).outerjoin(reservasi, reservasi.c.produk_id == Produk.produk_id)

    if admin:
        status = request.args.get("status")
        if status:
            if status not in STATUS_PRODUK:
                raise ApiError("Status produk harus Active atau Draft.", 422)
            query = query.where(Produk.status_produk == status)
        stok_maks = query_int("stok_maks", "Stok maksimal")
        if stok_maks is not None:
            query = query.where(Produk.stok <= stok_maks)
    else:
        # Customer dan pengunjung hanya melihat produk yang dijual
        query = query.where(Produk.status_produk == "Active")

    keyword = clean(request.args.get("q"))[:100]
    if keyword:
        pattern = f"%{escape_like(keyword)}%"
        query = query.where(or_(
            Produk.nama_produk.ilike(pattern, escape="\\"),
            Produk.deskripsi.ilike(pattern, escape="\\"),
        ))

    kategori_id = query_int("kategori_id", "ID kategori", minimum=1)
    if kategori_id is not None:
        query = query.where(Produk.kategori_id == kategori_id)
    kategori_nama = clean(request.args.get("kategori"))
    if kategori_nama:
        query = query.join(Kategori, Produk.kategori_id == Kategori.kategori_id).where(
            func.lower(Kategori.nama_kategori) == kategori_nama.lower()
        )

    harga_min = query_money("harga_min", "Harga minimal")
    harga_max = query_money("harga_max", "Harga maksimal")
    if harga_min is not None and harga_max is not None and harga_min > harga_max:
        raise ApiError("Harga minimal tidak boleh lebih besar dari harga maksimal.", 422)
    if harga_min is not None:
        query = query.where(Produk.harga >= harga_min)
    if harga_max is not None:
        query = query.where(Produk.harga <= harga_max)

    tersedia = query_bool("tersedia")
    if tersedia is True:
        query = query.where(stok_tersedia > 0)
    elif tersedia is False:
        query = query.where(stok_tersedia == 0)

    sort = request.args.get("sort") or "nama"
    if sort not in _SORTS:
        raise ApiError("Pilihan sort: " + ", ".join(_SORTS) + ".", 422)

    page, per_page = pagination_args()
    total = db.session.scalar(select(func.count()).select_from(query.order_by(None).subquery()))
    order = _SORTS[sort]
    if sort == "stok" and not admin:
        order = (stok_tersedia.asc(), Produk.produk_id.asc())
    items = db.session.scalars(
        query.order_by(*order).limit(per_page).offset((page - 1) * per_page)
    ).unique().all()

    return {
        "items": produk_dicts(items, admin),
        "pagination": {
            "page": page,
            "per_page": per_page,
            "total": total,
            "total_pages": ceil(total / per_page) if total else 0,
        },
    }
