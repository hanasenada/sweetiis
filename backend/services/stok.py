"""Satu-satunya jalur perubahan stok produk.

ubah_stok() mengunci baris produk (SELECT ... FOR UPDATE), menghitung stok
baru, memperbarui produk.stok, dan menambah baris mutasi_stok. Fungsi ini
TIDAK melakukan commit: pemanggil melakukan commit sekali sehingga
perubahan stok dan pencatatan mutasi selalu masuk/batal bersama.

Aturan (mengikuti CHECK ck_mutasi_stok_perhitungan di database):
- Masuk:       stok_sesudah = stok_sebelum + jumlah
- Keluar:      jumlah <= stok_sebelum, stok_sesudah = stok_sebelum - jumlah
- Penyesuaian: stok_sesudah = stok hasil hitung fisik (stok_baru),
               harus berbeda dari stok_sebelum, jumlah = selisih absolut,
               keterangan wajib diisi.

Reservasi (services/reservasi.py): Keluar dan Penyesuaian tidak boleh
membuat stok fisik lebih rendah daripada jumlah yang sedang direservasi
pesanan aktif. Untuk Keluar ber-pesanan_id (pemotongan stok saat pembayaran
diverifikasi), reservasi pesanan itu sendiri tidak ikut dihitung karena
justru sedang dikonversi menjadi pengurangan stok fisik. Pemeriksaan
dilakukan SETELAH baris produk dikunci, sehingga tidak dapat balapan dengan
checkout yang juga mengunci baris produk yang sama.
"""

from sqlalchemy import select
from sqlalchemy.orm import lazyload

from extensions import db
from models import MutasiStok, Produk
from models.constants import JENIS_MUTASI
from services.reservasi import jumlah_reservasi
from utils.responses import ApiError
from utils.validators import MAX_INT, clean, parse_int

KETERANGAN_MAX = 500


def ubah_stok(produk_id, jenis_mutasi, *, jumlah=None, stok_baru=None, keterangan=None,
              admin_id=None, pesanan_id=None):
    if jenis_mutasi not in JENIS_MUTASI:
        raise ApiError("Jenis mutasi harus Masuk, Keluar, atau Penyesuaian.", 422,
                       {"jenis_mutasi": "Jenis mutasi harus Masuk, Keluar, atau Penyesuaian."})

    if jenis_mutasi == "Penyesuaian":
        stok_baru, message = parse_int(stok_baru, "Stok baru", minimum=0)
        if message:
            raise ApiError(message, 422, {"stok_baru": message})
    else:
        jumlah, message = parse_int(jumlah, "Jumlah", minimum=1)
        if message:
            raise ApiError(message, 422, {"jumlah": message})

    keterangan = clean(keterangan) or None
    if keterangan and len(keterangan) > KETERANGAN_MAX:
        raise ApiError(f"Keterangan maksimal {KETERANGAN_MAX} karakter.", 422,
                       {"keterangan": f"Keterangan maksimal {KETERANGAN_MAX} karakter."})

    produk = db.session.execute(
        select(Produk)
        .where(Produk.produk_id == produk_id)
        .options(lazyload(Produk.kategori))  # FOR UPDATE tidak boleh dengan LEFT JOIN
        .with_for_update()
        .execution_options(populate_existing=True)  # baca stok terbaru, bukan cache
    ).scalar_one_or_none()
    if produk is None:
        raise ApiError("Produk tidak ditemukan.", 404)

    sebelum = produk.stok
    if jenis_mutasi == "Masuk":
        sesudah = sebelum + jumlah
        if sesudah > MAX_INT:
            raise ApiError("Stok melebihi batas maksimal.", 422, {"jumlah": "Stok melebihi batas maksimal."})
    elif jenis_mutasi == "Keluar":
        if jumlah > sebelum:
            raise ApiError(f"Stok tidak cukup. Stok saat ini {sebelum}.", 409,
                           {"jumlah": f"Stok tidak cukup. Stok saat ini {sebelum}."})
        sesudah = sebelum - jumlah
    else:  # Penyesuaian
        if not keterangan:
            raise ApiError("Keterangan wajib diisi untuk penyesuaian stok.", 422,
                           {"keterangan": "Keterangan wajib diisi untuk penyesuaian stok."})
        if stok_baru == sebelum:
            raise ApiError(f"Stok baru sama dengan stok saat ini ({sebelum}).", 422,
                           {"stok_baru": f"Stok baru sama dengan stok saat ini ({sebelum})."})
        sesudah = stok_baru
        jumlah = abs(stok_baru - sebelum)

    if sesudah < sebelum:
        direservasi = jumlah_reservasi([produk.produk_id], kecuali_pesanan=pesanan_id)[produk.produk_id]
        if sesudah < direservasi:
            field = "stok_baru" if jenis_mutasi == "Penyesuaian" else "jumlah"
            message = (f"Stok tidak boleh kurang dari jumlah yang sedang direservasi pesanan "
                       f"aktif ({direservasi}). Stok fisik {sebelum}, tersedia {max(sebelum - direservasi, 0)}.")
            raise ApiError(message, 409, {field: message})

    produk.stok = sesudah
    mutasi = MutasiStok(
        produk_id=produk.produk_id,
        admin_id=admin_id,
        pesanan_id=pesanan_id,
        jenis_mutasi=jenis_mutasi,
        jumlah=jumlah,
        keterangan=keterangan,
        stok_sebelum=sebelum,
        stok_sesudah=sesudah,
    )
    db.session.add(mutasi)
    db.session.flush()  # constraint CHECK database diperiksa di sini, sebelum commit
    return produk, mutasi
