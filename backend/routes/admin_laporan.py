"""Blueprint Admin: Dashboard dan Laporan (HANYA MEMBACA, hanya Admin).

  GET /api/admin/dashboard?periode=7|30|12m
      Ringkasan toko: jumlah Customer, produk (total/aktif/draft/stok menipis/
      habis + daftar perlu restock), pesanan per status, antrean verifikasi
      (pembayaran, bukti penerimaan, siap dikirim), pendapatan, grafik, dan
      5 pesanan terbaru.
  GET /api/admin/laporan?dari=YYYY-MM-DD&sampai=YYYY-MM-DD
      Laporan satu periode (WIT). Tanpa dari/sampai = seluruh data.
      Ringkasan pendapatan, penjualan per hari (per bulan jika > 62 hari),
      produk terlaris, status pesanan yang dibuat pada periode, dan arus stok
      (Masuk/Keluar/Penyesuaian) per produk.
      Daftar pesanan dan mutasi pada periode memakai endpoint yang sudah ada:
      /api/admin/pesanan?dari&sampai dan /api/admin/mutasi-stok?dari&sampai.

Definisi PENDAPATAN (sesuai status di database):
- Hanya pesanan berstatus Completed (bukti penerimaan sudah disetujui Admin).
- Nilai = pesanan.total_harga (subtotal produk + ongkos kirim snapshot),
  dipecah menjadi subtotal produk dan ongkos kirim.
- Tanggal pendapatan = waktu pesanan menjadi Completed menurut
  riwayat_status_pesanan (jenis Pesanan, status_baru Completed).
- TIDAK dihitung: Waiting Payment (termasuk bukti pembayaran Pending),
  Cancelled, serta Processing/Shipped. Pesanan Processing/Shipped sudah
  dibayar (Verified) tetapi belum selesai; nilainya ditampilkan terpisah
  sebagai "dalam proses", bukan pendapatan.
"""

from datetime import date, timedelta

from flask import Blueprint, current_app, request
from sqlalchemy import and_, case, func, select
from sqlalchemy.orm import selectinload

from extensions import db
from models import (
    BuktiPenerimaan, Customer, DetailPesanan, MutasiStok, Pembayaran, Pengiriman, Pesanan, Produk,
    RiwayatStatusPesanan,
)
from models.constants import STATUS_PESANAN
from services.katalog import produk_dicts
from services.pesanan import pesanan_ringkas
from utils.responses import ApiError, success
from utils.security import admin_required
from utils.validators import query_date
from utils.waktu import day_range, today

admin_laporan_bp = Blueprint("admin_laporan", __name__, url_prefix="/api/admin")

BATAS_STOK_MENIPIS = 5   # stok fisik 1..5 = menipis, 0 = habis (sama dengan tampilan Admin)
JUMLAH_RESTOCK = 8
RENTANG_HARIAN_MAKS = 62  # lebih dari ini grafik dikelompokkan per bulan
BULAN = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"]


@admin_laporan_bp.before_request
@admin_required
def _only_admin():
    """Seluruh route di Blueprint ini wajib login Admin."""


def _uang(nilai):
    return float(nilai or 0)


def _zona():
    return current_app.config["APP_TIMEZONE"]


def _waktu_selesai():
    """Subquery: pesanan_id -> waktu menjadi Completed (dari riwayat)."""
    return (
        select(RiwayatStatusPesanan.pesanan_id.label("pesanan_id"),
               func.max(RiwayatStatusPesanan.waktu_perubahan).label("selesai"))
        .where(RiwayatStatusPesanan.jenis_aktivitas == "Pesanan",
               RiwayatStatusPesanan.status_baru == "Completed")
        .group_by(RiwayatStatusPesanan.pesanan_id)
        .subquery()
    )


def _query_pendapatan(selesai, awal=None, akhir=None):
    ongkir = func.coalesce(Pengiriman.biaya_pengiriman, 0)
    query = (
        select(func.count(Pesanan.pesanan_id), func.coalesce(func.sum(Pesanan.total_harga), 0),
               func.coalesce(func.sum(ongkir), 0))
        .select_from(Pesanan)
        .join(selesai, selesai.c.pesanan_id == Pesanan.pesanan_id)
        .outerjoin(Pengiriman, Pengiriman.pesanan_id == Pesanan.pesanan_id)
        .where(Pesanan.status_pesanan == "Completed")
    )
    if awal is not None:
        query = query.where(selesai.c.selesai >= awal)
    if akhir is not None:
        query = query.where(selesai.c.selesai < akhir)
    return query


def _ringkas_pendapatan(baris):
    jumlah, total, ongkir = baris
    return {
        "jumlah_pesanan": int(jumlah or 0),
        "total": _uang(total),
        "ongkos_kirim": _uang(ongkir),
        "subtotal_produk": _uang(total) - _uang(ongkir),
    }


def _seri(selesai, mulai, akhir, mode):
    """Pendapatan per hari/bulan (WIT) antara tanggal mulai..akhir (inklusif)."""
    unit = "month" if mode == "bulan" else "day"
    kunci = func.date_trunc(unit, func.timezone(_zona(), selesai.c.selesai))
    awal_dt, akhir_dt = day_range(mulai)[0], day_range(akhir)[1]
    rows = db.session.execute(
        select(kunci.label("k"), func.count(Pesanan.pesanan_id), func.coalesce(func.sum(Pesanan.total_harga), 0))
        .select_from(Pesanan)
        .join(selesai, selesai.c.pesanan_id == Pesanan.pesanan_id)
        .where(Pesanan.status_pesanan == "Completed", selesai.c.selesai >= awal_dt, selesai.c.selesai < akhir_dt)
        .group_by(kunci)
    ).all()
    peta = {}
    for k, n, total in rows:
        label = k.strftime("%Y-%m") if mode == "bulan" else k.strftime("%Y-%m-%d")
        peta[label] = (int(n), _uang(total))

    items = []
    if mode == "bulan":
        y, m = mulai.year, mulai.month
        while (y, m) <= (akhir.year, akhir.month) and len(items) < 400:
            k = f"{y:04d}-{m:02d}"
            n, total = peta.get(k, (0, 0.0))
            items.append({"kunci": k, "label": f"{BULAN[m - 1]} {str(y)[2:]}", "pesanan": n, "pendapatan": total})
            y, m = (y + 1, 1) if m == 12 else (y, m + 1)
    else:
        d = mulai
        while d <= akhir and len(items) < 400:
            k = d.isoformat()
            n, total = peta.get(k, (0, 0.0))
            items.append({"kunci": k, "label": f"{d.day} {BULAN[d.month - 1]}", "pesanan": n, "pendapatan": total})
            d += timedelta(days=1)
    return items


def _pembayaran_menunggu():
    """Bukti pembayaran Pending yang masih dapat diverifikasi (pesanan Waiting Payment)."""
    return db.session.scalar(
        select(func.count()).select_from(Pembayaran)
        .join(Pesanan, Pesanan.pesanan_id == Pembayaran.pesanan_id)
        .where(Pembayaran.status_pembayaran == "Pending", Pesanan.status_pesanan == "Waiting Payment")
    )


@admin_laporan_bp.get("/dashboard")
def dashboard():
    periode = request.args.get("periode") or "7"
    if periode not in ("7", "30", "12m"):
        raise ApiError("Periode harus 7, 30, atau 12m.", 422, {"periode": "Pilih 7, 30, atau 12m."})

    produk = db.session.execute(select(
        func.count(),
        func.count().filter(Produk.status_produk == "Active"),
        func.count().filter(Produk.status_produk == "Draft"),
        func.count().filter(and_(Produk.stok > 0, Produk.stok <= BATAS_STOK_MENIPIS)),
        func.count().filter(Produk.stok <= 0),
    )).one()
    restock = db.session.scalars(
        select(Produk).where(Produk.stok <= BATAS_STOK_MENIPIS)
        .order_by(Produk.stok.asc(), Produk.nama_produk.asc()).limit(JUMLAH_RESTOCK)
    ).all()

    per_status = dict(db.session.execute(
        select(Pesanan.status_pesanan, func.count()).group_by(Pesanan.status_pesanan)).all())

    selesai = _waktu_selesai()
    hari_ini = today()
    awal_bulan = hari_ini.replace(day=1)
    pendapatan = _ringkas_pendapatan(db.session.execute(_query_pendapatan(selesai)).one())
    pendapatan["bulan_ini"] = _ringkas_pendapatan(db.session.execute(
        _query_pendapatan(selesai, day_range(awal_bulan)[0], day_range(hari_ini)[1])).one())
    proses = db.session.execute(
        select(func.count(), func.coalesce(func.sum(Pesanan.total_harga), 0))
        .where(Pesanan.status_pesanan.in_(("Processing", "Shipped")))).one()

    if periode == "12m":
        mode = "bulan"
        bulan = hari_ini.month - 11
        tahun = hari_ini.year + (bulan - 1) // 12
        mulai = date(tahun, (bulan - 1) % 12 + 1, 1)
    else:
        mode = "hari"
        mulai = hari_ini - timedelta(days=int(periode) - 1)

    terbaru = db.session.scalars(
        select(Pesanan).options(selectinload(Pesanan.detail), selectinload(Pesanan.pembayaran),
                                selectinload(Pesanan.pengiriman), selectinload(Pesanan.customer),
                                selectinload(Pesanan.bukti_penerimaan))
        .order_by(Pesanan.tanggal_pesanan.desc(), Pesanan.pesanan_id.desc()).limit(5)
    ).all()

    return success({
        "customer": {"total": db.session.scalar(select(func.count()).select_from(Customer))},
        "produk": {
            "total": produk[0], "aktif": produk[1], "draft": produk[2],
            "stok_menipis": produk[3], "habis": produk[4], "batas_menipis": BATAS_STOK_MENIPIS,
            "perlu_restock": produk_dicts(restock, admin=True),
        },
        "pesanan": {"total": sum(per_status.values()),
                    "per_status": {s: per_status.get(s, 0) for s in STATUS_PESANAN}},
        "pembayaran_menunggu_verifikasi": _pembayaran_menunggu(),
        "bukti_penerimaan_menunggu": db.session.scalar(
            select(func.count()).select_from(BuktiPenerimaan).where(BuktiPenerimaan.status_bukti == "Pending")),
        "siap_dikirim": db.session.scalar(
            select(func.count()).select_from(Pengiriman)
            .join(Pesanan, Pesanan.pesanan_id == Pengiriman.pesanan_id)
            .where(Pengiriman.status_pengiriman == "Preparing", Pesanan.status_pesanan == "Processing")),
        "pendapatan": pendapatan,
        "dalam_proses": {"jumlah_pesanan": int(proses[0]), "total": _uang(proses[1])},
        "grafik": {"periode": periode, "mode": mode, "dari": mulai.isoformat(), "sampai": hari_ini.isoformat(),
                   "items": _seri(selesai, mulai, hari_ini, mode)},
        "pesanan_terbaru": [pesanan_ringkas(p, untuk_admin=True) for p in terbaru],
    })


def _periode_laporan():
    dari, sampai = query_date("dari"), query_date("sampai")
    if dari and sampai and dari > sampai:
        raise ApiError("Tanggal 'dari' tidak boleh setelah tanggal 'sampai'.", 422)
    hari_ini = today()
    if sampai is None:
        sampai = hari_ini
    if dari is None:
        # Seluruh data: mulai dari pesanan/mutasi paling awal
        awal = db.session.execute(select(func.min(Pesanan.tanggal_pesanan), func.min(MutasiStok.tanggal_mutasi))).one()
        kandidat = [w for w in awal if w is not None]
        if kandidat:
            from utils.waktu import business_tz  # noqa: PLC0415
            dari = min(kandidat).astimezone(business_tz()).date()
        else:
            dari = sampai
        dari = min(dari, sampai)
    if (sampai - dari).days > 3660:
        raise ApiError("Rentang laporan maksimal 10 tahun.", 422)
    return dari, sampai


@admin_laporan_bp.get("/laporan")
def laporan():
    dari, sampai = _periode_laporan()
    awal, akhir = day_range(dari)[0], day_range(sampai)[1]
    selesai = _waktu_selesai()
    mode = "bulan" if (sampai - dari).days + 1 > RENTANG_HARIAN_MAKS else "hari"

    pendapatan = _ringkas_pendapatan(db.session.execute(_query_pendapatan(selesai, awal, akhir)).one())
    item_terjual = db.session.scalar(
        select(func.coalesce(func.sum(DetailPesanan.jumlah), 0))
        .join(Pesanan, Pesanan.pesanan_id == DetailPesanan.pesanan_id)
        .join(selesai, selesai.c.pesanan_id == Pesanan.pesanan_id)
        .where(Pesanan.status_pesanan == "Completed", selesai.c.selesai >= awal, selesai.c.selesai < akhir))

    terlaris = db.session.execute(
        select(DetailPesanan.produk_id, func.min(DetailPesanan.nama_produk),
               func.sum(DetailPesanan.jumlah), func.sum(DetailPesanan.subtotal))
        .join(Pesanan, Pesanan.pesanan_id == DetailPesanan.pesanan_id)
        .join(selesai, selesai.c.pesanan_id == Pesanan.pesanan_id)
        .where(Pesanan.status_pesanan == "Completed", selesai.c.selesai >= awal, selesai.c.selesai < akhir)
        .group_by(DetailPesanan.produk_id)
        .order_by(func.sum(DetailPesanan.jumlah).desc(), func.sum(DetailPesanan.subtotal).desc())
        .limit(10)
    ).all()

    dibuat = dict(db.session.execute(
        select(Pesanan.status_pesanan, func.count())
        .where(Pesanan.tanggal_pesanan >= awal, Pesanan.tanggal_pesanan < akhir)
        .group_by(Pesanan.status_pesanan)).all())
    bayar_pending = db.session.scalar(
        select(func.count()).select_from(Pembayaran)
        .join(Pesanan, Pesanan.pesanan_id == Pembayaran.pesanan_id)
        .where(Pembayaran.status_pembayaran == "Pending", Pesanan.status_pesanan == "Waiting Payment",
               Pesanan.tanggal_pesanan >= awal, Pesanan.tanggal_pesanan < akhir))

    arus = db.session.execute(
        select(MutasiStok.produk_id,
               func.coalesce(func.sum(case((MutasiStok.jenis_mutasi == "Masuk", MutasiStok.jumlah), else_=0)), 0),
               func.coalesce(func.sum(case((MutasiStok.jenis_mutasi == "Keluar", MutasiStok.jumlah), else_=0)), 0),
               func.coalesce(func.sum(case((MutasiStok.jenis_mutasi == "Penyesuaian",
                                            MutasiStok.stok_sesudah - MutasiStok.stok_sebelum), else_=0)), 0),
               func.count())
        .where(MutasiStok.tanggal_mutasi >= awal, MutasiStok.tanggal_mutasi < akhir)
        .group_by(MutasiStok.produk_id)).all()

    return success({
        "dari": dari.isoformat(), "sampai": sampai.isoformat(), "mode": mode,
        "pendapatan": {**pendapatan, "item_terjual": int(item_terjual or 0),
                       "rata_rata": (pendapatan["total"] / pendapatan["jumlah_pesanan"])
                       if pendapatan["jumlah_pesanan"] else 0.0},
        "penjualan": _seri(selesai, dari, sampai, mode),
        "produk_terlaris": [
            {"produk_id": pid, "nama_produk": nama, "terjual": int(qty), "pendapatan": _uang(total)}
            for pid, nama, qty, total in terlaris
        ],
        "pesanan_dibuat": {"total": sum(dibuat.values()),
                           "per_status": {s: dibuat.get(s, 0) for s in STATUS_PESANAN},
                           "pembayaran_menunggu_verifikasi": bayar_pending},
        "arus_stok": [
            {"produk_id": pid, "masuk": int(masuk), "keluar": int(keluar), "penyesuaian": int(sesuai),
             "jumlah_mutasi": int(n)}
            for pid, masuk, keluar, sesuai, n in arus
        ],
        "batas_stok_menipis": BATAS_STOK_MENIPIS,
    })
