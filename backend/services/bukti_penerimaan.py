"""Logika bisnis bukti penerimaan: upload (Customer), persetujuan dan
penolakan (Admin).

Upload (Customer pemilik pesanan):
- Pesanan harus Shipped dan pengirimannya Shipped.
- Tidak boleh ada bukti lain yang Pending/Approved (index unik parsial
  uq_bukti_penerimaan_aktif_per_pesanan). Setelah bukti ditolak, Customer
  boleh mengunggah bukti baru selama pesanan masih Shipped (tanpa batas
  waktu; tidak ada stok yang ditahan pada tahap ini).
- File lewat services/upload.save_image (Pillow, 5 MB, JPEG/PNG/WebP
  statis, EXIF/GPS dan metadata dihapus) ke bucket PRIVATE penerimaan
  (Supabase) atau uploads/penerimaan/ (lokal). Bukti lama TIDAK pernah
  ditimpa atau dihapus: setiap upload = baris baru + file baru.
- Upload file gagal -> 503, tidak ada baris database. Database gagal setelah
  file tersimpan -> HANYA file baru itu yang dihapus (gagal -> OBJEK_YATIM).
- Upload saja TIDAK menyelesaikan pesanan; harus disetujui Admin.
- Header Idempotency-Key (opsional): kiriman ulang dengan UUID yang sama
  (retry setelah koneksi putus) mengembalikan bukti yang sama tanpa baris
  atau file baru; UUID sama dengan foto/pesanan lain ditolak 409.

Persetujuan (Admin), SATU transaksi:
  kunci pesanan -> kunci pengiriman -> kunci bukti -> bukti masih Pending,
  pesanan & pengiriman masih Shipped -> bukti Approved + admin_id +
  waktu_verifikasi -> pengiriman Delivered + tanggal_diterima (= waktu
  Customer mengunggah bukti yang disetujui) -> pesanan Completed -> riwayat
  Bukti Penerimaan, Pengiriman, dan Pesanan. Gagal di langkah mana pun =
  rollback semua.

Penolakan (Admin): alasan wajib; Rejected + admin_id + waktu_verifikasi;
pengiriman tetap Shipped, pesanan tetap Shipped; riwayat dicatat.

Keputusan kedua atas bukti yang sama (dua Admin bersamaan, atau klik ulang)
ditolak 409 tanpa mengubah data: kedua request antre di kunci baris pesanan,
dan yang kedua membaca ulang status bukti setelah kunci didapat.
"""

from flask import current_app, g
from sqlalchemy import select

from extensions import db
from models import BuktiPenerimaan, RiwayatStatusPesanan
from services.pengiriman import kunci_pengiriman_pesanan
from services.pesanan import kunci_pesanan
from services.upload import delete_upload, save_image
from utils import idempotensi
from utils.responses import ApiError
from utils.validators import clean, validate_text
from utils.waktu import now

ALASAN_MAX = 500
SUBFOLDER = "penerimaan"


def _status_terakhir(pesanan_id):
    return db.session.scalar(
        select(BuktiPenerimaan.status_bukti).where(BuktiPenerimaan.pesanan_id == pesanan_id)
        .order_by(BuktiPenerimaan.bukti_penerimaan_id.desc()).limit(1)
    )


def _kunci_bukti(bukti_id):
    bukti = db.session.execute(
        select(BuktiPenerimaan).where(BuktiPenerimaan.bukti_penerimaan_id == bukti_id)
        .with_for_update().execution_options(populate_existing=True)
    ).scalar_one_or_none()
    if bukti is None:
        raise ApiError("Bukti penerimaan tidak ditemukan.", 404)
    return bukti


# ---------------------------------------------------------------------
# Customer: upload
# ---------------------------------------------------------------------

def unggah_bukti_penerimaan(customer, pesanan_id, form, file_storage, kunci_idem=None):
    """Simpan bukti penerimaan baru. Melakukan COMMIT sendiri karena harus
    membersihkan file bila penyimpanan database gagal. Mengembalikan id.

    kunci_idem: lihat docstring modul (g.bukti_ulang = True untuk kiriman ulang)."""
    if form:
        raise ApiError("Field tidak dikenal: " + ", ".join(sorted(form)) + ".", 422)

    pesanan = kunci_pesanan(pesanan_id)
    if pesanan.customer_id != customer.customer_id:
        raise ApiError("Pesanan tidak ditemukan.", 404)  # tidak membocorkan pesanan orang lain

    sidik_isi = None
    if kunci_idem:
        sidik_isi = idempotensi.sidik_bukti(pesanan_id, form, file_storage)
        tercatat = idempotensi.baca_terima(customer.customer_id, kunci_idem)
        if tercatat:
            if tercatat.get("sidik") != sidik_isi or tercatat.get("pesanan_id") != pesanan_id:
                message = ("Idempotency-Key ini sudah dipakai untuk upload bukti yang berbeda. "
                           "Gunakan key baru untuk upload baru.")
                raise ApiError(message, 409, {idempotensi.HEADER: message})
            sebelumnya = db.session.get(BuktiPenerimaan, tercatat.get("bukti_penerimaan_id"))
            if sebelumnya is not None and sebelumnya.pesanan_id == pesanan_id:
                g.bukti_ulang = True
                return sebelumnya.bukti_penerimaan_id
            # Menunjuk bukti yang tidak pernah tersimpan (commit gagal): proses biasa
    kirim = kunci_pengiriman_pesanan(pesanan_id)
    if pesanan.status_pesanan != "Shipped" or kirim.status_pengiriman != "Shipped":
        if pesanan.status_pesanan == "Completed":
            raise ApiError("Pesanan sudah selesai; bukti penerimaan sudah disetujui.", 409)
        raise ApiError(f"Bukti penerimaan hanya dapat dikirim setelah pesanan dikirim "
                       f"(status saat ini: {pesanan.status_pesanan}).", 409)

    status_terakhir = _status_terakhir(pesanan_id)
    if status_terakhir in ("Pending", "Approved"):
        raise ApiError("Bukti penerimaan sebelumnya masih menunggu pemeriksaan atau sudah disetujui. "
                       "Bukti baru hanya dapat dikirim jika bukti terakhir ditolak.", 409)
    if file_storage is None:
        message = "Unggah foto bukti penerimaan."
        raise ApiError(message, 422, {"bukti": message})

    saved = save_image(file_storage, SUBFOLDER, f"terima-{pesanan_id}")
    try:
        bukti = BuktiPenerimaan(
            pesanan_id=pesanan_id,
            path_bukti=saved["path"],
            nama_file=saved["nama_file"],
            mime_type=saved["mime_type"],
            ukuran_file=saved["ukuran_file"],
            status_bukti="Pending",
            tanggal_upload=now(),
        )
        db.session.add(bukti)
        db.session.add(RiwayatStatusPesanan(
            pesanan_id=pesanan_id,
            jenis_aktivitas="Bukti Penerimaan",
            status_sebelumnya=status_terakhir,  # None atau Rejected
            status_baru="Pending",
            pelaku="Customer",
            keterangan=(f"Bukti penerimaan {'baru ' if status_terakhir else ''}dikirim; "
                        "menunggu pemeriksaan Admin."),
            waktu_perubahan=bukti.tanggal_upload,  # setelah pesanan dikunci
        ))
        db.session.flush()
        bukti_id = bukti.bukti_penerimaan_id
        if kunci_idem and not idempotensi.simpan_terima(
                customer.customer_id, kunci_idem, pesanan_id, bukti_id, sidik_isi):
            # Tanpa catatan kunci, retry bisa salah dianggap upload baru: batalkan
            raise ApiError("Bukti penerimaan sedang tidak dapat diproses. Silakan coba lagi.", 503)
        db.session.commit()
    except Exception:
        db.session.rollback()
        if not delete_upload(saved["path"]):
            current_app.logger.warning("File bukti penerimaan tidak terhapus setelah gagal simpan: %s",
                                       saved["path"])
        raise
    return bukti_id


# ---------------------------------------------------------------------
# Admin: persetujuan dan penolakan
# ---------------------------------------------------------------------

def _kunci_untuk_keputusan(bukti_id):
    """Kunci pesanan -> pengiriman -> bukti (urutan tetap), pastikan Pending."""
    awal = db.session.get(BuktiPenerimaan, bukti_id)
    if awal is None:
        raise ApiError("Bukti penerimaan tidak ditemukan.", 404)
    pesanan = kunci_pesanan(awal.pesanan_id)
    kirim = kunci_pengiriman_pesanan(awal.pesanan_id)
    bukti = _kunci_bukti(bukti_id)  # dibaca ulang setelah kunci didapat
    if bukti.status_bukti != "Pending":
        raise ApiError(f"Bukti penerimaan ini sudah {bukti.status_bukti}. "
                       "Hanya bukti Pending yang dapat diputuskan.", 409)
    return pesanan, kirim, bukti


def setujui_bukti_penerimaan(bukti_id, admin):
    """Setujui bukti: pesanan selesai. Tidak commit."""
    pesanan, kirim, bukti = _kunci_untuk_keputusan(bukti_id)
    if pesanan.status_pesanan != "Shipped" or kirim.status_pengiriman != "Shipped":
        raise ApiError(f"Pesanan berstatus {pesanan.status_pesanan} dan pengiriman "
                       f"{kirim.status_pengiriman}; bukti penerimaan tidak dapat disetujui.", 409)

    waktu = now()
    # Ketiga kolom diisi bersama (CHECK chk_bukti_penerimaan_verifikasi)
    bukti.status_bukti = "Approved"
    bukti.admin_id = admin.admin_id
    bukti.waktu_verifikasi = waktu
    kirim.status_pengiriman = "Delivered"
    kirim.tanggal_diterima = bukti.tanggal_upload
    pesanan.status_pesanan = "Completed"
    db.session.add_all([
        RiwayatStatusPesanan(
            pesanan_id=pesanan.pesanan_id, admin_id=admin.admin_id, jenis_aktivitas="Bukti Penerimaan",
            status_sebelumnya="Pending", status_baru="Approved", waktu_perubahan=waktu, pelaku="Admin",
            keterangan="Bukti penerimaan disetujui.",
        ),
        RiwayatStatusPesanan(
            pesanan_id=pesanan.pesanan_id, admin_id=admin.admin_id, jenis_aktivitas="Pengiriman",
            status_sebelumnya="Shipped", status_baru="Delivered", waktu_perubahan=waktu, pelaku="Admin",
            keterangan="Pesanan diterima Customer.",
        ),
        RiwayatStatusPesanan(
            pesanan_id=pesanan.pesanan_id, admin_id=admin.admin_id, jenis_aktivitas="Pesanan",
            status_sebelumnya="Shipped", status_baru="Completed", waktu_perubahan=waktu, pelaku="Admin",
            keterangan="Pesanan selesai.",
        ),
    ])
    db.session.flush()
    return pesanan, bukti


def tolak_bukti_penerimaan(bukti_id, admin, alasan):
    """Tolak bukti Pending. Pengiriman & pesanan tetap Shipped. Tidak commit."""
    message = validate_text(alasan, "Alasan penolakan", ALASAN_MAX, required=True)
    if message:
        raise ApiError(message, 422, {"alasan": message})
    alasan = clean(alasan)

    pesanan, _kirim, bukti = _kunci_untuk_keputusan(bukti_id)
    waktu = now()
    bukti.status_bukti = "Rejected"
    bukti.alasan_penolakan = alasan
    bukti.admin_id = admin.admin_id
    bukti.waktu_verifikasi = waktu
    db.session.add(RiwayatStatusPesanan(
        pesanan_id=pesanan.pesanan_id, admin_id=admin.admin_id, jenis_aktivitas="Bukti Penerimaan",
        status_sebelumnya="Pending", status_baru="Rejected", waktu_perubahan=waktu, pelaku="Admin",
        keterangan=f"Bukti penerimaan ditolak: {alasan}",
    ))
    db.session.flush()
    return pesanan, bukti
