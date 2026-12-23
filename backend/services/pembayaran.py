"""Logika bisnis pembayaran: upload bukti (Customer), verifikasi dan
penolakan (Admin).

Aturan (disetujui pemilik aplikasi; reservasi lihat services/reservasi.py):

Upload bukti (Customer pemilik pesanan):
- Pesanan harus Waiting Payment dan BELUM kedaluwarsa. Pesanan yang ternyata
  sudah kedaluwarsa langsung dibatalkan (pelaku System) lalu ditolak 409.
- Tidak boleh ada bukti lain yang Pending/Verified (index unik parsial
  uq_pembayaran_aktif_per_pesanan). Setelah Rejected, Customer boleh
  mengunggah bukti baru dalam 24 jam sejak penolakan terakhir.
- Metode: QRIS atau Transfer Bank. Jumlah bayar = total_harga pesanan dari
  database (jika dikirim, harus sama persis).
- File lewat services/upload.save_image (Pillow, 5 MB, JPEG/PNG/WebP statis,
  EXIF/GPS dihapus) ke bucket PRIVATE bukti-pembayaran (Supabase) atau
  uploads/pembayaran/ (lokal); path di database tetap uploads/pembayaran/<nama>.
  Bukti lama TIDAK pernah ditimpa atau dihapus: setiap upload = baris
  pembayaran baru + file baru.
- Upload file gagal -> 503, tidak ada baris database. Database gagal setelah
  file tersimpan -> HANYA file baru itu yang dihapus; jika penghapusan juga
  gagal, dicatat OBJEK_YATIM di log (database dan Supabase bukan satu
  transaksi atomik).

Verifikasi (Admin), SATU transaksi:
  kunci pesanan -> kunci pembayaran -> cek Pending -> cek pesanan Waiting
  Payment & tidak kedaluwarsa -> cek jumlah -> potong_stok_pesanan() (kunci
  produk urut produk_id, mutasi Keluar, sekaligus memeriksa reservasi) ->
  pembayaran Verified + admin_id + waktu_verifikasi -> pesanan Processing ->
  riwayat Pembayaran & Pesanan. Gagal di langkah mana pun = rollback semua.

Penolakan (Admin): alasan wajib; Rejected + admin_id + waktu_verifikasi;
stok TIDAK berubah; reservasi tetap 24 jam sejak penolakan; riwayat dicatat.

Urutan kunci di seluruh aplikasi: pesanan -> pembayaran -> produk (urut
produk_id). Checkout hanya mengunci produk, sehingga tidak ada siklus.
"""

from flask import current_app, g
from sqlalchemy import func, select

from extensions import db
from models import Pembayaran, Pesanan, RiwayatStatusPesanan
from models.constants import METODE_PEMBAYARAN
from services.pesanan import kedaluwarsakan, kunci_pesanan, potong_stok_pesanan
from services.reservasi import batas_waktu, kondisi_kedaluwarsa
from services.upload import delete_upload, save_image
from utils import idempotensi
from utils.responses import ApiError
from utils.validators import clean, parse_money, validate_text
from utils.waktu import now

ALASAN_MAX = 500
SUBFOLDER = "pembayaran"


def _rupiah(nilai):
    return "Rp " + f"{nilai:,.0f}".replace(",", ".")


def _masih_kedaluwarsa(pesanan_id):
    return bool(db.session.scalar(
        select(func.count()).select_from(Pesanan)
        .where(Pesanan.pesanan_id == pesanan_id, kondisi_kedaluwarsa(batas_waktu()))
    ))


def _status_terakhir(pesanan_id):
    return db.session.scalar(
        select(Pembayaran.status_pembayaran).where(Pembayaran.pesanan_id == pesanan_id)
        .order_by(Pembayaran.pembayaran_id.desc()).limit(1)
    )


def _kunci_pembayaran(pembayaran_id):
    bayar = db.session.execute(
        select(Pembayaran).where(Pembayaran.pembayaran_id == pembayaran_id)
        .with_for_update().execution_options(populate_existing=True)
    ).scalar_one_or_none()
    if bayar is None:
        raise ApiError("Pembayaran tidak ditemukan.", 404)
    return bayar


# ---------------------------------------------------------------------
# Customer: upload bukti
# ---------------------------------------------------------------------

def _validasi_form(form, pesanan):
    unknown = set(form) - {"metode_pembayaran", "jumlah_bayar"}
    if unknown:
        raise ApiError("Field tidak dikenal: " + ", ".join(sorted(unknown)) + ".", 422)
    metode = clean(form.get("metode_pembayaran"))
    if metode not in METODE_PEMBAYARAN:
        message = "Pilih metode pembayaran QRIS atau Transfer Bank."
        raise ApiError(message, 422, {"metode_pembayaran": message})
    raw = form.get("jumlah_bayar")
    if raw not in (None, ""):
        jumlah, message = parse_money(raw, "Jumlah bayar")
        if message:
            raise ApiError(message, 422, {"jumlah_bayar": message})
        if jumlah != pesanan.total_harga:
            message = (f"Jumlah pembayaran harus sama dengan total pesanan "
                       f"({_rupiah(pesanan.total_harga)}).")
            raise ApiError(message, 422, {"jumlah_bayar": message})
    return metode


def unggah_bukti(customer, pesanan_id, form, file_storage, kunci_idem=None):
    """Simpan bukti pembayaran baru. Melakukan COMMIT sendiri karena harus
    membersihkan file bila penyimpanan database gagal. Mengembalikan id.

    kunci_idem (header Idempotency-Key, opsional): kiriman ulang dengan UUID
    yang sama mengembalikan pembayaran yang sudah tersimpan (g.bukti_ulang =
    True) tanpa file/baris baru. Diperiksa di bawah kunci baris pesanan."""
    pesanan = kunci_pesanan(pesanan_id)
    if pesanan.customer_id != customer.customer_id:
        raise ApiError("Pesanan tidak ditemukan.", 404)  # tidak membocorkan pesanan orang lain

    sidik_isi = None
    if kunci_idem:
        sidik_isi = idempotensi.sidik_bukti(pesanan_id, form, file_storage)
        tercatat = idempotensi.baca_bukti(customer.customer_id, kunci_idem)
        if tercatat:
            if tercatat.get("sidik") != sidik_isi or tercatat.get("pesanan_id") != pesanan_id:
                message = ("Idempotency-Key ini sudah dipakai untuk upload bukti yang berbeda. "
                           "Gunakan key baru untuk upload baru.")
                raise ApiError(message, 409, {idempotensi.HEADER: message})
            sebelumnya = db.session.get(Pembayaran, tercatat.get("pembayaran_id"))
            if sebelumnya is not None and sebelumnya.pesanan_id == pesanan_id:
                g.bukti_ulang = True
                return sebelumnya.pembayaran_id
            # Menunjuk pembayaran yang tidak pernah tersimpan (commit gagal): proses biasa

    if pesanan.status_pesanan == "Waiting Payment" and _masih_kedaluwarsa(pesanan_id):
        kedaluwarsakan(pesanan_id)
        db.session.commit()
        raise ApiError("Batas waktu pembayaran pesanan ini sudah lewat. Pesanan dibatalkan "
                       "otomatis; silakan buat pesanan baru.", 409)
    if pesanan.status_pesanan != "Waiting Payment":
        raise ApiError(f"Pesanan berstatus {pesanan.status_pesanan} tidak dapat menerima "
                       "bukti pembayaran.", 409)

    status_terakhir = _status_terakhir(pesanan_id)
    if status_terakhir in ("Pending", "Verified"):
        raise ApiError("Bukti pembayaran sebelumnya masih menunggu verifikasi atau sudah "
                       "diverifikasi. Bukti baru hanya dapat dikirim jika bukti terakhir ditolak.", 409)

    metode = _validasi_form(form, pesanan)
    if file_storage is None:
        message = "Unggah foto bukti pembayaran."
        raise ApiError(message, 422, {"bukti": message})

    saved = save_image(file_storage, SUBFOLDER, f"bayar-{pesanan_id}")
    try:
        bayar = Pembayaran(
            pesanan_id=pesanan_id,
            tanggal_pembayaran=now(),
            metode_pembayaran=metode,
            jumlah_bayar=pesanan.total_harga,
            bukti_pembayaran=saved["path"],
            status_pembayaran="Pending",
            nama_file=saved["nama_file"],
            mime_type=saved["mime_type"],
            ukuran_file=saved["ukuran_file"],
        )
        db.session.add(bayar)
        db.session.add(RiwayatStatusPesanan(
            pesanan_id=pesanan_id,
            jenis_aktivitas="Pembayaran",
            status_sebelumnya=status_terakhir,  # None atau Rejected
            status_baru="Pending",
            pelaku="Customer",
            keterangan=(f"Bukti pembayaran {'baru ' if status_terakhir else ''}dikirim ({metode}); "
                        "menunggu verifikasi Admin."),
            waktu_perubahan=bayar.tanggal_pembayaran,
        ))
        db.session.flush()
        pembayaran_id = bayar.pembayaran_id
        if kunci_idem and not idempotensi.simpan_bukti(
                customer.customer_id, kunci_idem, pesanan_id, pembayaran_id, sidik_isi):
            # Tanpa catatan kunci, retry bisa salah dianggap upload baru: batalkan
            raise ApiError("Bukti pembayaran sedang tidak dapat diproses. Silakan coba lagi.", 503)
        db.session.commit()
    except Exception:
        db.session.rollback()
        if not delete_upload(saved["path"]):
            current_app.logger.warning("File bukti tidak terhapus setelah gagal simpan: %s", saved["path"])
        raise
    return pembayaran_id


# ---------------------------------------------------------------------
# Admin: verifikasi dan penolakan
# ---------------------------------------------------------------------

def _kunci_untuk_keputusan(pembayaran_id):
    """Kunci pesanan lalu pembayarannya (urutan tetap), pastikan masih Pending."""
    awal = db.session.get(Pembayaran, pembayaran_id)
    if awal is None:
        raise ApiError("Pembayaran tidak ditemukan.", 404)
    pesanan = kunci_pesanan(awal.pesanan_id)
    bayar = _kunci_pembayaran(pembayaran_id)  # dibaca ulang setelah kunci didapat
    if bayar.status_pembayaran != "Pending":
        raise ApiError(f"Pembayaran ini sudah {bayar.status_pembayaran}. "
                       "Hanya pembayaran Pending yang dapat diputuskan.", 409)
    return pesanan, bayar


def verifikasi_pembayaran(pembayaran_id, admin):
    """Setujui pembayaran (lihat urutan di docstring modul). Tidak commit."""
    pesanan, bayar = _kunci_untuk_keputusan(pembayaran_id)
    if pesanan.status_pesanan != "Waiting Payment":
        raise ApiError(f"Pesanan berstatus {pesanan.status_pesanan}; pembayaran tidak dapat "
                       "diverifikasi.", 409)
    if _masih_kedaluwarsa(pesanan.pesanan_id):  # pengaman; bukti Pending tidak pernah kedaluwarsa
        raise ApiError("Pesanan sudah kedaluwarsa; pembayaran tidak dapat diverifikasi.", 409)
    if bayar.jumlah_bayar != pesanan.total_harga:
        raise ApiError("Jumlah pembayaran tidak sama dengan total pesanan.", 409)

    # Reservasi -> stok fisik: kunci produk urut produk_id, cek stok & reservasi
    # pesanan lain, mutasi Keluar ber-pesanan_id. Menolak bila sudah pernah.
    potong_stok_pesanan(pesanan, admin.admin_id)

    waktu = now()
    # Ketiga kolom diisi bersama (CHECK ck_pembayaran_verifikasi)
    bayar.status_pembayaran = "Verified"
    bayar.admin_id = admin.admin_id
    bayar.waktu_verifikasi = waktu
    pesanan.status_pesanan = "Processing"  # reservasi berakhir: bukan lagi Waiting Payment
    db.session.add_all([
        RiwayatStatusPesanan(
            pesanan_id=pesanan.pesanan_id, admin_id=admin.admin_id, jenis_aktivitas="Pembayaran",
            status_sebelumnya="Pending", status_baru="Verified", waktu_perubahan=waktu, pelaku="Admin",
            keterangan=f"Pembayaran {bayar.metode_pembayaran} {_rupiah(bayar.jumlah_bayar)} diverifikasi.",
        ),
        RiwayatStatusPesanan(
            pesanan_id=pesanan.pesanan_id, admin_id=admin.admin_id, jenis_aktivitas="Pesanan",
            status_sebelumnya="Waiting Payment", status_baru="Processing", waktu_perubahan=waktu,
            pelaku="Admin", keterangan="Pembayaran diverifikasi; stok dikurangi.",
        ),
    ])
    db.session.flush()
    return pesanan, bayar


def tolak_pembayaran(pembayaran_id, admin, alasan):
    """Tolak pembayaran Pending. Stok tidak berubah. Tidak commit."""
    message = validate_text(alasan, "Alasan penolakan", ALASAN_MAX, required=True)
    if message:
        raise ApiError(message, 422, {"alasan": message})
    alasan = clean(alasan)

    pesanan, bayar = _kunci_untuk_keputusan(pembayaran_id)
    waktu = now()
    bayar.status_pembayaran = "Rejected"
    bayar.alasan_penolakan = alasan
    bayar.admin_id = admin.admin_id
    bayar.waktu_verifikasi = waktu
    db.session.add(RiwayatStatusPesanan(
        pesanan_id=pesanan.pesanan_id, admin_id=admin.admin_id, jenis_aktivitas="Pembayaran",
        status_sebelumnya="Pending", status_baru="Rejected", waktu_perubahan=waktu, pelaku="Admin",
        keterangan=f"Pembayaran ditolak: {alasan}",
    ))
    db.session.flush()
    return pesanan, bayar
