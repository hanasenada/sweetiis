"""Reservasi stok dan kedaluwarsa pesanan.

Definisi (disetujui pemilik aplikasi):
  stok fisik     = produk.stok (berubah HANYA lewat mutasi_stok)
  stok direservasi = jumlah produk di pesanan yang reservasinya masih aktif
  stok tersedia  = stok fisik - stok direservasi (tidak pernah < 0)

Reservasi pesanan AKTIF jika status_pesanan = 'Waiting Payment' dan:
  a. ada bukti pembayaran Pending             -> aktif sampai Admin memutuskan
  b. belum ada bukti sama sekali              -> aktif 24 jam sejak pesanan dibuat
  c. semua bukti Rejected                     -> aktif 24 jam sejak penolakan terakhir
Selain itu (lewat batas waktu) pesanan dianggap KEDALUWARSA: reservasinya
tidak dihitung lagi, walaupun statusnya belum diubah menjadi Cancelled oleh
perintah `flask expire-pesanan`.

Saat pembayaran Verified, pesanan menjadi Processing dan stoknya dipotong
lewat mutasi Keluar (services/pesanan.potong_stok_pesanan) dalam transaksi
yang sama, sehingga reservasi berubah menjadi pengurangan stok fisik.

Batas waktu memakai jam aplikasi (utils.waktu.now) dan dapat diubah lewat
PESANAN_KEDALUWARSA_JAM di .env (default 24).
"""

from datetime import timedelta

from flask import current_app
from sqlalchemy import and_, exists, func, or_, select

from extensions import db
from models import DetailPesanan, Pembayaran, Pesanan
from utils.waktu import now


def masa_berlaku():
    return timedelta(hours=current_app.config["PESANAN_KEDALUWARSA_JAM"])


def batas_waktu(waktu=None):
    """Titik waktu: pesanan/penolakan SEBELUM ini sudah lewat masa berlaku."""
    return (waktu or now()) - masa_berlaku()


def kondisi_reservasi_aktif(batas):
    """Ekspresi SQL atas Pesanan: reservasi masih aktif pada `batas`."""
    pending = exists().where(Pembayaran.pesanan_id == Pesanan.pesanan_id,
                             Pembayaran.status_pembayaran == "Pending")
    ada_bukti = exists().where(Pembayaran.pesanan_id == Pesanan.pesanan_id)
    penolakan_terakhir = (
        select(func.max(Pembayaran.waktu_verifikasi))
        .where(Pembayaran.pesanan_id == Pesanan.pesanan_id,
               Pembayaran.status_pembayaran == "Rejected")
        .scalar_subquery()
    )
    return and_(
        Pesanan.status_pesanan == "Waiting Payment",
        or_(
            pending,
            and_(~ada_bukti, Pesanan.tanggal_pesanan > batas),
            and_(ada_bukti, penolakan_terakhir > batas),
        ),
    )


def kondisi_kedaluwarsa(batas):
    """Pesanan Waiting Payment yang reservasinya sudah lewat masa berlaku."""
    return and_(Pesanan.status_pesanan == "Waiting Payment", ~kondisi_reservasi_aktif(batas))


def subquery_reservasi(batas=None, kecuali_pesanan=None):
    """Subquery (produk_id, jumlah) total reservasi aktif per produk."""
    query = (
        select(DetailPesanan.produk_id.label("produk_id"),
               func.sum(DetailPesanan.jumlah).label("jumlah"))
        .join(Pesanan, Pesanan.pesanan_id == DetailPesanan.pesanan_id)
        .where(kondisi_reservasi_aktif(batas or batas_waktu()))
        .group_by(DetailPesanan.produk_id)
    )
    if kecuali_pesanan is not None:
        query = query.where(Pesanan.pesanan_id != kecuali_pesanan)
    return query.subquery()


def jumlah_reservasi(produk_ids, kecuali_pesanan=None, batas=None):
    """{produk_id: jumlah direservasi} untuk produk yang diminta (0 jika tidak ada)."""
    ids = list(produk_ids)
    if not ids:
        return {}
    sub = subquery_reservasi(batas, kecuali_pesanan)
    rows = db.session.execute(select(sub.c.produk_id, sub.c.jumlah).where(sub.c.produk_id.in_(ids))).all()
    hasil = {pid: 0 for pid in ids}
    hasil.update({pid: int(jumlah) for pid, jumlah in rows})
    return hasil


def tersedia(stok_fisik, direservasi):
    return max(stok_fisik - direservasi, 0)


# ---------------------------------------------------------------------
# Batas waktu per pesanan (untuk ditampilkan; aturannya sama dengan SQL)
# ---------------------------------------------------------------------

def batas_pembayaran(pesanan):
    """Kapan reservasi pesanan berakhir, atau None jika tidak berbatas waktu
    (bukti Pending) / tidak relevan (bukan Waiting Payment)."""
    if pesanan.status_pesanan != "Waiting Payment":
        return None
    bukti = pesanan.pembayaran
    if any(b.status_pembayaran == "Pending" for b in bukti):
        return None
    if not bukti:
        return pesanan.tanggal_pesanan + masa_berlaku()
    ditolak = [b.waktu_verifikasi for b in bukti
               if b.status_pembayaran == "Rejected" and b.waktu_verifikasi is not None]
    return max(ditolak) + masa_berlaku() if ditolak else None


def sudah_kedaluwarsa(pesanan, waktu=None):
    batas = batas_pembayaran(pesanan)
    if pesanan.status_pesanan != "Waiting Payment":
        return False
    if batas is None:
        # Tanpa bukti Pending dan tanpa penolakan yang tercatat (data tidak
        # wajar): ikuti SQL, yaitu tidak aktif = kedaluwarsa.
        return not any(b.status_pembayaran == "Pending" for b in pesanan.pembayaran)
    return (waktu or now()) >= batas
