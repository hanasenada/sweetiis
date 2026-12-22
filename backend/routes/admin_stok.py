"""Blueprint Admin: manajemen stok dan riwayat mutasi_stok.

  POST /api/admin/produk/<id>/stok
       Stok Masuk:   {"jenis_mutasi": "Masuk",  "jumlah": 10, "keterangan"?: "..."}
       Stok Keluar:  {"jenis_mutasi": "Keluar", "jumlah": 2,  "keterangan"?: "..."}
       Penyesuaian:  {"jenis_mutasi": "Penyesuaian", "stok_baru": 17,
                      "keterangan": "Hasil stock opname"}   (keterangan WAJIB)
  GET  /api/admin/produk/<id>/mutasi    Riwayat mutasi satu produk
  GET  /api/admin/mutasi-stok           Semua riwayat mutasi
       Filter: produk_id, jenis_mutasi, dari (YYYY-MM-DD), sampai (YYYY-MM-DD),
               page, per_page. Tanggal dibaca dalam WIT (APP_TIMEZONE):
               dari=2026-12-22 berarti mulai 22 Des 00:00 WIT.

Penyesuaian memakai stok hasil hitung fisik (stok_baru); jumlah mutasi
dihitung otomatis dari selisihnya. Perubahan stok dan baris mutasi_stok
disimpan dalam satu transaksi (lihat services/stok.py).

Header Idempotency-Key (UUID, opsional, dipakai halaman Manage Inventory):
kiriman ulang dengan UUID yang sama (klik ganda / retry) mengembalikan
mutasi yang sama (200, data.duplikat=true), tidak mencatat mutasi kedua.
UUID sama dengan isi berbeda ditolak 409.
"""

from datetime import date
from math import ceil

from flask import Blueprint, g, request
from sqlalchemy import func, select, text

from extensions import db
from models import MutasiStok, Produk
from models.constants import JENIS_MUTASI
from services.katalog import produk_dict
from services.stok import ubah_stok
from utils import idempotensi
from utils.responses import ApiError, success
from utils.security import admin_required
from utils.validators import json_body, pagination_args, query_int
from utils.waktu import day_range

admin_stok_bp = Blueprint("admin_stok", __name__, url_prefix="/api/admin")



@admin_stok_bp.before_request
@admin_required
def _only_admin():
    """Seluruh route di Blueprint ini wajib login Admin."""


@admin_stok_bp.post("/produk/<int:produk_id>/stok")
def ubah_stok_produk(produk_id):
    data = json_body()
    allowed = {"jenis_mutasi", "jumlah", "stok_baru", "keterangan"}
    unknown = set(data) - allowed
    if unknown:
        raise ApiError("Field tidak dikenal: " + ", ".join(sorted(unknown)) + ".", 422)

    jenis = data.get("jenis_mutasi")
    if jenis == "Penyesuaian" and "jumlah" in data:
        raise ApiError("Untuk penyesuaian, kirim stok_baru (hasil hitung fisik), bukan jumlah.", 422,
                       {"stok_baru": "Isi stok hasil hitung fisik."})
    if jenis in ("Masuk", "Keluar") and "stok_baru" in data:
        raise ApiError("stok_baru hanya untuk penyesuaian. Gunakan jumlah.", 422,
                       {"jumlah": "Isi jumlah barang."})

    admin_id = g.current_user.admin_id
    kunci = idempotensi.kunci_dari_request()
    sidik_isi = None
    if kunci:
        sidik_isi = idempotensi.sidik({"produk_id": produk_id, **data})
        # Request paralel dengan UUID sama diproses berurutan sampai commit
        db.session.execute(text("SELECT pg_advisory_xact_lock(hashtextextended(:k, 0))"),
                           {"k": f"sweetiis:stok:{admin_id}:{kunci}"})
        tercatat = idempotensi.baca_stok(admin_id, kunci)
        if tercatat:
            if tercatat.get("sidik") != sidik_isi:
                message = "Idempotency-Key ini sudah dipakai untuk mutasi stok yang berbeda."
                raise ApiError(message, 409, {idempotensi.HEADER: message})
            lama = db.session.get(MutasiStok, tercatat.get("mutasi_id"))
            if lama is not None:
                db.session.rollback()
                produk = db.session.get(Produk, lama.produk_id)
                hasil = {"produk": produk_dict(produk, admin=True), "mutasi": lama.to_dict(),
                         "duplikat": True}
                return success(hasil, "Mutasi ini sudah tercatat sebelumnya.", 200)

    produk, mutasi = ubah_stok(
        produk_id, jenis,
        jumlah=data.get("jumlah"),
        stok_baru=data.get("stok_baru"),
        keterangan=data.get("keterangan"),
        admin_id=admin_id,
    )
    if kunci and not idempotensi.simpan_stok(admin_id, kunci, mutasi.mutasi_id, sidik_isi):
        db.session.rollback()
        raise ApiError("Mutasi stok sedang tidak dapat diproses. Silakan coba lagi.", 503)
    db.session.commit()  # stok produk + mutasi tersimpan bersama
    return success(
        {"produk": produk_dict(produk, admin=True), "mutasi": mutasi.to_dict()},
        f"Stok {jenis.lower()} berhasil dicatat." if jenis != "Penyesuaian"
        else "Penyesuaian stok berhasil dicatat.",
        201,
    )


def _parse_date(name):
    raw = request.args.get(name)
    if not raw:
        return None
    try:
        return date.fromisoformat(raw)
    except ValueError:
        raise ApiError(f"Format tanggal {name} harus YYYY-MM-DD.", 422, {name: "Format YYYY-MM-DD."})


def _mutasi_page(produk_id=None):
    query = select(MutasiStok)
    if produk_id is not None:
        query = query.where(MutasiStok.produk_id == produk_id)

    jenis = request.args.get("jenis_mutasi")
    if jenis:
        if jenis not in JENIS_MUTASI:
            raise ApiError("Jenis mutasi harus Masuk, Keluar, atau Penyesuaian.", 422)
        query = query.where(MutasiStok.jenis_mutasi == jenis)

    dari, sampai = _parse_date("dari"), _parse_date("sampai")
    if dari and sampai and dari > sampai:
        raise ApiError("Tanggal 'dari' tidak boleh setelah tanggal 'sampai'.", 422)
    if dari:
        query = query.where(MutasiStok.tanggal_mutasi >= day_range(dari)[0])
    if sampai:
        query = query.where(MutasiStok.tanggal_mutasi < day_range(sampai)[1])

    page, per_page = pagination_args(default_per_page=50)
    total = db.session.scalar(select(func.count()).select_from(query.subquery()))
    items = db.session.scalars(
        query.order_by(MutasiStok.tanggal_mutasi.desc(), MutasiStok.mutasi_id.desc())
        .limit(per_page).offset((page - 1) * per_page)
    ).all()
    return {
        "items": [m.to_dict() for m in items],
        "pagination": {"page": page, "per_page": per_page, "total": total,
                       "total_pages": ceil(total / per_page) if total else 0},
    }


@admin_stok_bp.get("/produk/<int:produk_id>/mutasi")
def mutasi_produk(produk_id):
    if db.session.get(Produk, produk_id) is None:
        raise ApiError("Produk tidak ditemukan.", 404)
    return success(_mutasi_page(produk_id))


@admin_stok_bp.get("/mutasi-stok")
def semua_mutasi():
    return success(_mutasi_page(query_int("produk_id", "ID produk", minimum=1)))
