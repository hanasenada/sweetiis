"""Blueprint pesanan untuk Customer, plus daftar tarif pengiriman (publik).

Customer (wajib login Customer; POST juga wajib header X-CSRF-Token):
  POST /api/pesanan/pratinjau   Hitung total & cek stok TANPA menyimpan.
       Wilayah boleh belum dipilih: dapat_dipesan = false dan masalah_tarif
       berisi alasannya (pilih wilayah / tarif belum tersedia).
  POST /api/pesanan             Buat pesanan (status Waiting Payment).
       {
         "items": [{"produk_id": 3, "jumlah": 2}, ...],
         "nama_penerima": "...", "no_telepon_penerima": "08...",
         "alamat_pengiriman": "...",
         "tarif_pengiriman_id": 1      // wajib hanya jika ada tarif aktif
       }
       Header opsional (disarankan): Idempotency-Key: <UUID per tindakan
       checkout>. Kiriman ulang dengan UUID sama -> pesanan yang sama (200);
       UUID sama dengan isi berbeda -> 409.
       Harga & nama produk diambil dari database, bukan dari kiriman.
       Stok yang dicek adalah STOK TERSEDIA (stok fisik - reservasi).
       201 = pesanan baru; 200 = pesanan yang sudah ada dikembalikan
       (retry Idempotency-Key, atau klik ganda tanpa key < 10 detik).
  GET  /api/pesanan             Riwayat pesanan milik Customer yang login.
       Filter: status, page, per_page. Setiap item juga berisi
       rincian_produk [{nama_produk, jumlah}], nama_wilayah,
       tanggal_pengiriman, dapat_unggah_pembayaran,
       dapat_unggah_bukti_penerimaan (dihitung server).
  GET  /api/pesanan/<id>        Detail pesanan milik sendiri. Pesanan milik
                                Customer lain dijawab 404 (tidak bocor).
Publik:
  GET  /api/tarif-pengiriman    Daftar tarif pengiriman berstatus Active.
"""

from math import ceil

from flask import Blueprint, g, request
from sqlalchemy import func, select
from sqlalchemy.orm import selectinload

from extensions import db
from models import Pengiriman, Pesanan, TarifPengiriman
from models.constants import STATUS_PESANAN
from services.pesanan import (
    _boleh_unggah_pembayaran, boleh_unggah_bukti_penerimaan, buat_pesanan, hitung_keranjang,
    keranjang_to_dict, opsi_muat_detail, pesanan_detail, pesanan_ringkas, wajib_tarif,
)
from utils.responses import ApiError, success
from utils.idempotensi import kunci_dari_request
from utils.security import customer_required
from utils.validators import json_body, pagination_args
from utils.waktu import iso

pesanan_bp = Blueprint("pesanan", __name__, url_prefix="/api")


@pesanan_bp.get("/tarif-pengiriman")
def daftar_tarif():
    query = select(TarifPengiriman).where(TarifPengiriman.status_tarif == "Active")
    if wajib_tarif():
        # Tahap 6: tarif Rp0 ditolak saat checkout, jadi tidak ditawarkan sebagai pilihan
        query = query.where(TarifPengiriman.biaya_pengiriman > 0)
    # Urut biaya (zona terdekat dulu), lalu urutan input
    tarif = db.session.scalars(query.order_by(TarifPengiriman.biaya_pengiriman,
                                              TarifPengiriman.tarif_pengiriman_id)).all()
    return success([
        {"tarif_pengiriman_id": t.tarif_pengiriman_id, "nama_wilayah": t.nama_wilayah,
         "biaya_pengiriman": float(t.biaya_pengiriman)}
        for t in tarif
    ])


@pesanan_bp.post("/pesanan/pratinjau")
@customer_required
def pratinjau():
    data = json_body()
    unknown = set(data) - {"items", "tarif_pengiriman_id"}
    if unknown:
        raise ApiError("Field tidak dikenal: " + ", ".join(sorted(unknown)) + ".", 422)
    return success(keranjang_to_dict(hitung_keranjang(data, pratinjau=True)))


@pesanan_bp.post("/pesanan")
@customer_required
def buat():
    kunci = kunci_dari_request()  # divalidasi sebelum apa pun
    pesanan, baru = buat_pesanan(g.current_user, json_body(), kunci)
    db.session.commit()  # pesanan + detail + pengiriman + riwayat sekaligus
    pesanan = _muat(pesanan.pesanan_id, g.current_user.customer_id)
    if not baru:
        data = pesanan_detail(pesanan)
        data["duplikat"] = True
        return success(data, "Pesanan yang sama baru saja dibuat. Pesanan tersebut yang ditampilkan.", 200)
    return success(pesanan_detail(pesanan),
                   "Pesanan berhasil dibuat. Silakan lakukan pembayaran.", 201)


def _muat(pesanan_id, customer_id):
    pesanan = db.session.scalars(
        select(Pesanan)
        .where(Pesanan.pesanan_id == pesanan_id, Pesanan.customer_id == customer_id)
        .options(*opsi_muat_detail())
        .execution_options(populate_existing=True)
    ).one_or_none()
    if pesanan is None:
        raise ApiError("Pesanan tidak ditemukan.", 404)
    return pesanan


def _ringkas_customer(pesanan):
    """Ringkasan daftar pesanan Customer: produk + jumlah, pengiriman singkat,
    dan tombol yang boleh tampil (dihitung server, bukan browser)."""
    data = pesanan_ringkas(pesanan)
    kirim = pesanan.pengiriman
    data.update({
        "rincian_produk": [{"nama_produk": d.nama_produk, "jumlah": d.jumlah} for d in pesanan.detail],
        "nama_wilayah": kirim.tarif.nama_wilayah if kirim is not None and kirim.tarif else None,
        "tanggal_pengiriman": iso(kirim.tanggal_pengiriman) if kirim is not None else None,
        "nomor_resi": kirim.nomor_resi if kirim is not None else None,
        "dapat_unggah_pembayaran": _boleh_unggah_pembayaran(pesanan),
        "dapat_unggah_bukti_penerimaan": boleh_unggah_bukti_penerimaan(pesanan),
    })
    return data


@pesanan_bp.get("/pesanan")
@customer_required
def riwayat_saya():
    query = select(Pesanan).where(Pesanan.customer_id == g.current_user.customer_id)
    status = request.args.get("status")
    if status:
        if status not in STATUS_PESANAN:
            raise ApiError("Status pesanan tidak dikenal.", 422, {"status": "Status tidak dikenal."})
        query = query.where(Pesanan.status_pesanan == status)

    page, per_page = pagination_args(default_per_page=10, max_per_page=50)
    total = db.session.scalar(select(func.count()).select_from(query.subquery()))
    items = db.session.scalars(
        query.options(selectinload(Pesanan.detail), selectinload(Pesanan.pembayaran),
                      selectinload(Pesanan.pengiriman).selectinload(Pengiriman.tarif),
                      selectinload(Pesanan.bukti_penerimaan))
        .order_by(Pesanan.tanggal_pesanan.desc(), Pesanan.pesanan_id.desc())
        .limit(per_page).offset((page - 1) * per_page)
    ).all()
    return success({
        "items": [_ringkas_customer(p) for p in items],
        "pagination": {"page": page, "per_page": per_page, "total": total,
                       "total_pages": ceil(total / per_page) if total else 0},
    })


@pesanan_bp.get("/pesanan/<int:pesanan_id>")
@customer_required
def detail_saya(pesanan_id):
    return success(pesanan_detail(_muat(pesanan_id, g.current_user.customer_id)))
