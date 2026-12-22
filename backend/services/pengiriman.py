"""Logika bisnis tarif pengiriman (Admin) dan pengiriman pesanan (Admin).

Tarif pengiriman (tabel tarif_pengiriman):
- Nama wilayah wajib, maks. 150 karakter, unik tanpa membedakan huruf besar
  kecil ("Abepura" = "abepura"). UNIQUE di database membedakan huruf besar
  kecil, jadi pemeriksaan nama dijalankan di bawah kunci advisory per nama
  (huruf kecil): dua Admin yang menyimpan nama yang sama bersamaan diproses
  berurutan dan yang kedua mendapat 409.
- Biaya diisi Admin dalam rupiah bulat dan wajib lebih dari Rp0 (checkout
  menolak ongkir Rp0). Backend tidak pernah mengisi biaya perkiraan.
- Tidak ada status Active/Inactive yang diatur Admin: semua tarif yang
  tersimpan dapat dipilih Customer. Kolom status_tarif tetap ada di tabel
  (tanpa perubahan skema) dan selalu bernilai bawaan 'Active'.
- Perubahan biaya TIDAK mengubah pesanan lama: biaya disalin ke
  pengiriman.biaya_pengiriman (snapshot) saat checkout.
- Tabel pengiriman tidak punya salinan nama wilayah; nama wilayah pesanan
  lama dibaca dari tarif yang dirujuk. Karena itu nama wilayah tarif yang
  SUDAH dipakai pesanan tidak dapat diubah (riwayat pesanan lama akan ikut
  berubah). Untuk wilayah baru: buat tarif baru. Biayanya tetap dapat diubah
  dan hanya berlaku untuk pesanan berikutnya.
- Hapus hanya untuk tarif yang belum pernah dipakai pesanan (FK
  pengiriman -> tarif_pengiriman ON DELETE RESTRICT), agar relasi dan riwayat
  pesanan lama tidak rusak.
- Ubah/hapus mengunci baris tarif (FOR UPDATE). Checkout mengunci tarif yang
  dipilih FOR SHARE (services/pesanan._parse_tarif), sehingga keduanya
  berjalan berurutan.

Pengiriman (Admin), SATU transaksi:
  kunci pesanan -> kunci pengiriman -> pesanan harus Processing (sudah
  dibayar) dan pengiriman Preparing -> pengiriman Shipped + tanggal_pengiriman
  (+ nomor_resi opsional) -> pesanan Shipped -> riwayat Pengiriman & Pesanan.
  Urutan status: Preparing -> Shipped (aksi ini) -> Delivered (hanya lewat
  persetujuan bukti penerimaan, services/bukti_penerimaan.py).

Informasi pengiriman (Tahap 6):
- nomor_resi disimpan di pengiriman.nomor_resi (migration 07). Opsional:
  kurir toko sendiri tidak memiliki resi.
- Tabel pengiriman TIDAK memiliki kolom kurir. Nama kurir dicatat di
  keterangan riwayat_status_pesanan (terlihat Admin dan Customer).
- perbarui_info_pengiriman(): koreksi/isi resi atau kurir HANYA selama
  pengiriman Shipped. Status tidak berubah; riwayat Pengiriman
  Shipped -> Shipped mencatat perubahan (resi lama -> resi baru).
  Data penerima (snapshot nama/telepon/alamat) TIDAK dapat diubah.

Urutan kunci di seluruh aplikasi: pesanan -> pembayaran / pengiriman ->
bukti_penerimaan -> produk.
"""

import re
from datetime import datetime, timedelta

from sqlalchemy import func, select, text
from sqlalchemy.exc import IntegrityError

from extensions import db
from models import Pembayaran, Pengiriman, RiwayatStatusPesanan, TarifPengiriman
from services.pesanan import kunci_pesanan
from utils.responses import ApiError
from utils.validators import clean, parse_money, raise_if_errors, validate_text
from utils.waktu import business_tz, iso, now

NAMA_WILAYAH_MAX = 150
CATATAN_MAX = 500
KURIR_MAX = 50
RESI_MAX = 50  # = VARCHAR(50) kolom pengiriman.nomor_resi
# Huruf/angka, boleh tanda hubung, garis miring, atau titik di tengah. Tanpa spasi.
_POLA_RESI = re.compile(r"^[A-Za-z0-9](?:[A-Za-z0-9./-]{0,48}[A-Za-z0-9])?$")
# Toleransi selisih jam komputer Admin saat mengisi tanggal pengiriman
TOLERANSI_MASA_DEPAN = timedelta(minutes=5)

_FIELD_TARIF = {"nama_wilayah", "biaya_pengiriman"}
_FIELD_KIRIM = {"tanggal_pengiriman", "catatan", "nomor_resi", "kurir"}
_FIELD_INFO = {"nomor_resi", "kurir", "catatan"}


# ---------------------------------------------------------------------
# Tarif pengiriman
# ---------------------------------------------------------------------

def jumlah_pemakaian(tarif_ids):
    """{tarif_pengiriman_id: jumlah pengiriman yang merujuknya}."""
    if not tarif_ids:
        return {}
    return dict(db.session.execute(
        select(Pengiriman.tarif_pengiriman_id, func.count())
        .where(Pengiriman.tarif_pengiriman_id.in_(list(tarif_ids)))
        .group_by(Pengiriman.tarif_pengiriman_id)
    ).all())


def tarif_dict(tarif, dipakai=None):
    data = tarif.to_dict()
    if dipakai is None:
        dipakai = jumlah_pemakaian([tarif.tarif_pengiriman_id]).get(tarif.tarif_pengiriman_id, 0)
    data["jumlah_pesanan"] = dipakai
    data["dapat_dihapus"] = dipakai == 0
    data["nama_dapat_diubah"] = dipakai == 0
    return data


def kunci_tarif(tarif_id):
    tarif = db.session.execute(
        select(TarifPengiriman).where(TarifPengiriman.tarif_pengiriman_id == tarif_id)
        .with_for_update().execution_options(populate_existing=True)
    ).scalar_one_or_none()
    if tarif is None:
        raise ApiError("Tarif pengiriman tidak ditemukan.", 404)
    return tarif


def _cek_nama_wilayah(nama, kecuali_id=None):
    message = validate_text(nama, "Nama wilayah", NAMA_WILAYAH_MAX, required=True)
    if message:
        raise ApiError(message, 422, {"nama_wilayah": message})
    nama = " ".join(clean(nama).split())  # spasi ganda dirapikan
    # Serialisasi per nama (huruf kecil) sampai transaksi selesai
    db.session.execute(text("SELECT pg_advisory_xact_lock(hashtextextended(:kunci, 0))"),
                       {"kunci": f"sweetiis:tarif:wilayah:{nama.lower()}"})
    query = select(TarifPengiriman.tarif_pengiriman_id).where(
        func.lower(TarifPengiriman.nama_wilayah) == nama.lower())
    if kecuali_id is not None:
        query = query.where(TarifPengiriman.tarif_pengiriman_id != kecuali_id)
    if db.session.scalar(query) is not None:
        message = "Nama wilayah sudah terdaftar."
        raise ApiError(message, 409, {"nama_wilayah": message})
    return nama


def _flush_unik():
    """flush; bentrok UNIQUE nama_wilayah menjadi 409 (bukan 500)."""
    try:
        db.session.flush()
    except IntegrityError:
        db.session.rollback()
        message = "Nama wilayah sudah terdaftar."
        raise ApiError(message, 409, {"nama_wilayah": message})


def _validasi_tarif(data, sebagian):
    unknown = set(data) - _FIELD_TARIF
    if unknown:
        raise ApiError("Field tidak dikenal: " + ", ".join(sorted(unknown)) + ".", 422)
    if sebagian and not data:
        raise ApiError("Tidak ada data yang diubah.", 422)
    nilai, errors = {}, {}
    if not sebagian or "biaya_pengiriman" in data:
        biaya, pesan = parse_money(data.get("biaya_pengiriman"), "Biaya pengiriman")
        if not pesan and biaya != biaya.to_integral_value():
            biaya, pesan = None, "Biaya pengiriman harus rupiah bulat (tanpa sen)."
        if not pesan and biaya <= 0:
            biaya, pesan = None, "Biaya pengiriman harus lebih dari Rp0."
        nilai["biaya_pengiriman"], errors["biaya_pengiriman"] = biaya, pesan
    raise_if_errors(errors)
    return nilai


def buat_tarif(data, admin):
    """Tambah tarif. Tidak commit (bentrok UNIQUE ditangani pemanggil)."""
    nilai = _validasi_tarif(data, sebagian=False)
    nama = _cek_nama_wilayah(data.get("nama_wilayah"))
    tarif = TarifPengiriman(nama_wilayah=nama, dibuat_oleh_admin_id=admin.admin_id,
                            tanggal_dibuat=now(), **nilai)
    db.session.add(tarif)
    _flush_unik()
    return tarif


def ubah_tarif(tarif_id, data):
    """Ubah sebagian/seluruh tarif. Tidak commit."""
    nilai = _validasi_tarif(data, sebagian=True)
    tarif = kunci_tarif(tarif_id)
    if "nama_wilayah" in data:
        nama = _cek_nama_wilayah(data.get("nama_wilayah"), kecuali_id=tarif_id)
        if nama != tarif.nama_wilayah:
            dipakai = jumlah_pemakaian([tarif_id]).get(tarif_id, 0)
            if dipakai:
                message = (f"Nama wilayah tidak dapat diubah karena tarif ini sudah dipakai {dipakai} "
                           "pesanan (nama wilayah pesanan lama akan ikut berubah). Buat tarif baru "
                           "untuk nama wilayah tersebut.")
                raise ApiError(message, 409, {"nama_wilayah": message})
            nilai["nama_wilayah"] = nama
    berubah = {k: v for k, v in nilai.items() if getattr(tarif, k) != v}
    for kolom, isi in berubah.items():
        setattr(tarif, kolom, isi)
    if berubah:
        tarif.tanggal_diperbarui = now()
    _flush_unik()
    return tarif, sorted(berubah)


def hapus_tarif(tarif_id):
    """Hapus tarif yang belum pernah dipakai. Tidak commit."""
    tarif = kunci_tarif(tarif_id)
    dipakai = jumlah_pemakaian([tarif_id]).get(tarif_id, 0)
    if dipakai:
        raise ApiError(f"Tarif ini sudah dipakai {dipakai} pesanan dan tidak dapat dihapus "
                       "agar riwayat pesanan lama tetap utuh.", 409)
    db.session.delete(tarif)
    db.session.flush()


# ---------------------------------------------------------------------
# Pengiriman: Preparing -> Shipped
# ---------------------------------------------------------------------

def kunci_pengiriman_pesanan(pesanan_id):
    kirim = db.session.execute(
        select(Pengiriman).where(Pengiriman.pesanan_id == pesanan_id)
        .with_for_update().execution_options(populate_existing=True)
    ).scalar_one_or_none()
    if kirim is None:
        raise ApiError("Data pengiriman pesanan ini tidak ditemukan.", 404)
    return kirim


def _parse_tanggal_kirim(raw, pesanan, waktu):
    """Tanggal pengiriman opsional (ISO 8601). Tanpa zona waktu = WIT.
    Tidak boleh di masa depan dan tidak boleh sebelum pembayaran diverifikasi."""
    if raw is None or raw == "":
        return waktu
    if not isinstance(raw, str):
        raise ApiError("Format tanggal pengiriman tidak valid.", 422,
                       {"tanggal_pengiriman": "Gunakan format ISO 8601, mis. 2026-12-22T10:30."})
    try:
        nilai = datetime.fromisoformat(raw.strip())
    except ValueError:
        raise ApiError("Format tanggal pengiriman tidak valid.", 422,
                       {"tanggal_pengiriman": "Gunakan format ISO 8601, mis. 2026-12-22T10:30."})
    if nilai.tzinfo is None or nilai.utcoffset() is None:
        nilai = nilai.replace(tzinfo=business_tz())
    if nilai > waktu + TOLERANSI_MASA_DEPAN:
        message = "Tanggal pengiriman tidak boleh di masa depan."
        raise ApiError(message, 422, {"tanggal_pengiriman": message})
    dibayar = db.session.scalar(
        select(func.max(Pembayaran.waktu_verifikasi))
        .where(Pembayaran.pesanan_id == pesanan.pesanan_id, Pembayaran.status_pembayaran == "Verified")
    )
    batas_awal = dibayar or pesanan.tanggal_pesanan
    if nilai < batas_awal:
        message = (f"Tanggal pengiriman tidak boleh sebelum pembayaran diverifikasi "
                   f"({iso(batas_awal)}).")
        raise ApiError(message, 422, {"tanggal_pengiriman": message})
    return min(nilai, waktu)


def _parse_resi(raw):
    """None/"" -> None. Selain itu harus pola resi yang wajar (maks. 50)."""
    if raw is None:
        return None
    if not isinstance(raw, str):
        message = "Nomor resi harus berupa teks."
        raise ApiError(message, 422, {"nomor_resi": message})
    nilai = raw.strip()
    if not nilai:
        return None
    if len(nilai) > RESI_MAX:
        message = f"Nomor resi maksimal {RESI_MAX} karakter."
        raise ApiError(message, 422, {"nomor_resi": message})
    if not _POLA_RESI.match(nilai):
        message = "Nomor resi hanya boleh berisi huruf, angka, '-', '/', atau '.', tanpa spasi."
        raise ApiError(message, 422, {"nomor_resi": message})
    return nilai


def _teks_opsional(data, field, label, maks):
    message = validate_text(data.get(field), label, maks)
    if message:
        raise ApiError(message, 422, {field: message})
    return " ".join(clean(data.get(field)).split())


def _keterangan_info(dasar, kurir, resi, catatan):
    bagian = [dasar]
    if kurir:
        bagian.append(f"Kurir: {kurir}.")
    if resi:
        bagian.append(f"No. resi: {resi}.")
    if catatan:
        bagian.append(f"Catatan: {catatan}")
    return " ".join(bagian)


def kirim_pesanan(pesanan_id, admin, data):
    """Tandai pesanan dikirim (Preparing -> Shipped). Tidak commit."""
    unknown = set(data) - _FIELD_KIRIM
    if unknown:
        raise ApiError("Field tidak dikenal: " + ", ".join(sorted(unknown)) + ".", 422)
    catatan = _teks_opsional(data, "catatan", "Catatan", CATATAN_MAX)
    kurir = _teks_opsional(data, "kurir", "Kurir", KURIR_MAX)
    resi = _parse_resi(data.get("nomor_resi"))

    pesanan = kunci_pesanan(pesanan_id)
    kirim = kunci_pengiriman_pesanan(pesanan_id)
    if kirim.status_pengiriman != "Preparing":
        raise ApiError(f"Pengiriman sudah berstatus {kirim.status_pengiriman}. Hanya pengiriman "
                       "Preparing yang dapat ditandai dikirim.", 409)
    if pesanan.status_pesanan != "Processing":
        alasan = {
            "Waiting Payment": "pembayarannya belum diverifikasi",
            "Cancelled": "pesanan sudah dibatalkan",
        }.get(pesanan.status_pesanan, f"pesanan berstatus {pesanan.status_pesanan}")
        raise ApiError(f"Pesanan belum dapat dikirim: {alasan}.", 409)
    terverifikasi = db.session.scalar(
        select(func.count()).select_from(Pembayaran)
        .where(Pembayaran.pesanan_id == pesanan_id, Pembayaran.status_pembayaran == "Verified")
    )
    if not terverifikasi:  # pengaman: Processing selalu berasal dari verifikasi pembayaran
        raise ApiError("Pesanan belum memiliki pembayaran terverifikasi.", 409)

    waktu = now()
    tanggal = _parse_tanggal_kirim(data.get("tanggal_pengiriman"), pesanan, waktu)
    kirim.status_pengiriman = "Shipped"
    kirim.tanggal_pengiriman = tanggal
    kirim.nomor_resi = resi
    pesanan.status_pesanan = "Shipped"
    keterangan = _keterangan_info("Pesanan dikirim ke penerima.", kurir, resi, catatan)
    db.session.add_all([
        RiwayatStatusPesanan(
            pesanan_id=pesanan_id, admin_id=admin.admin_id, jenis_aktivitas="Pengiriman",
            status_sebelumnya="Preparing", status_baru="Shipped", waktu_perubahan=waktu,
            pelaku="Admin", keterangan=keterangan,
        ),
        RiwayatStatusPesanan(
            pesanan_id=pesanan_id, admin_id=admin.admin_id, jenis_aktivitas="Pesanan",
            status_sebelumnya="Processing", status_baru="Shipped", waktu_perubahan=waktu,
            pelaku="Admin", keterangan="Pesanan dalam pengiriman; menunggu bukti penerimaan Customer.",
        ),
    ])
    db.session.flush()
    return pesanan, kirim


def perbarui_info_pengiriman(pesanan_id, admin, data):
    """Isi/koreksi nomor resi atau kurir saat pengiriman Shipped. Tidak commit.

    Status tidak berubah. Mengembalikan (pesanan, kirim, berubah: bool).
    Kiriman ulang dengan isi sama tidak membuat riwayat baru.
    """
    unknown = set(data) - _FIELD_INFO
    if unknown:
        raise ApiError("Field tidak dikenal: " + ", ".join(sorted(unknown)) + ".", 422)
    if not data or not ({"nomor_resi", "kurir"} & set(data)):
        message = "Isi nomor resi atau kurir yang ingin diperbarui."
        raise ApiError(message, 422, {"nomor_resi": message})
    catatan = _teks_opsional(data, "catatan", "Catatan", CATATAN_MAX)
    kurir = _teks_opsional(data, "kurir", "Kurir", KURIR_MAX)
    ubah_resi = "nomor_resi" in data
    resi = _parse_resi(data.get("nomor_resi")) if ubah_resi else None

    pesanan = kunci_pesanan(pesanan_id)
    kirim = kunci_pengiriman_pesanan(pesanan_id)
    if kirim.status_pengiriman != "Shipped" or pesanan.status_pesanan != "Shipped":
        if kirim.status_pengiriman == "Preparing":
            alasan = "pesanan belum dikirim; isi resi saat menandai pesanan dikirim"
        elif kirim.status_pengiriman == "Delivered":
            alasan = "pesanan sudah diterima Customer"
        else:
            alasan = f"pesanan berstatus {pesanan.status_pesanan}"
        raise ApiError(f"Informasi pengiriman tidak dapat diubah: {alasan}.", 409)

    resi_lama = kirim.nomor_resi
    resi_berubah = ubah_resi and resi != resi_lama
    if not resi_berubah and not kurir:
        return pesanan, kirim, False  # tidak ada yang berubah

    bagian = ["Informasi pengiriman diperbarui."]
    if kurir:
        bagian.append(f"Kurir: {kurir}.")
    if resi_berubah:
        kirim.nomor_resi = resi
        if resi_lama and resi:
            bagian.append(f"No. resi: {resi_lama} -> {resi}.")
        elif resi:
            bagian.append(f"No. resi: {resi}.")
        else:
            bagian.append(f"No. resi {resi_lama} dihapus.")
    if catatan:
        bagian.append(f"Catatan: {catatan}")
    db.session.add(RiwayatStatusPesanan(
        pesanan_id=pesanan_id, admin_id=admin.admin_id, jenis_aktivitas="Pengiriman",
        status_sebelumnya="Shipped", status_baru="Shipped", waktu_perubahan=now(),
        pelaku="Admin", keterangan=" ".join(bagian),
    ))
    db.session.flush()
    return pesanan, kirim, True
