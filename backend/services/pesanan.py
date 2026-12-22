"""Logika bisnis pesanan.

Aturan (mengikuti alur frontend yang sudah disetujui, lihat
sweetiis-store.js, dan constraint di database):

Membuat pesanan (Customer):
- Harga satuan dan nama produk diambil dari DATABASE saat pesanan dibuat
  (snapshot di detail_pesanan), bukan dari kiriman browser.
- Produk harus Active dan STOK TERSEDIA cukup (stok fisik dikurangi
  reservasi pesanan aktif, lihat services/reservasi.py). Baris produk dikunci
  (SELECT ... FOR UPDATE, urut produk_id) selama checkout sehingga dua
  Customer tidak dapat memesan stok terakhir yang sama.
- Stok fisik TIDAK dikurangi saat pesanan dibuat; pesanan Waiting Payment
  menahan stok sebagai reservasi. Saat pembayaran diverifikasi,
  potong_stok_pesanan() mengubah reservasi menjadi mutasi Keluar.
- total_harga = jumlah subtotal + biaya pengiriman.
- Urutan kunci checkout: kunci advisory Customer -> tarif (FOR SHARE) ->
  produk (FOR UPDATE, urut produk_id).
- Ongkir: Customer WAJIB memilih tarif_pengiriman berstatus Active dan
  biayanya disalin ke pengiriman.biaya_pengiriman. Selama belum ada tarif
  aktif (atau biaya tarif Rp0), pesanan baru DITOLAK 409 dan pratinjau
  menandai dapat_dipesan = false (CHECKOUT_WAJIB_TARIF, default aktif;
  hanya dimatikan untuk uji lama di database uji, perilaku lama: ongkir 0).
- total_harga_diharapkan (opsional): total yang dilihat Customer di
  pratinjau. Jika total hasil hitung ulang server berbeda (harga/ongkir
  berubah), pesanan ditolak 409 dan Customer diminta memuat ulang pratinjau.
- Penerima (nama, telepon, alamat) disalin ke tabel pengiriman sebagai
  snapshot; perubahan profil kemudian tidak mengubah pesanan lama.
- Satu pesanan = pesanan + detail_pesanan + pengiriman (Preparing) +
  riwayat_status_pesanan, disimpan dalam SATU transaksi.
- Perlindungan klik ganda:
  * Dengan header Idempotency-Key (UUID per tindakan checkout): kiriman
    ulang dengan UUID yang sama selalu mengembalikan pesanan yang sama;
    UUID sama dengan isi berbeda ditolak 409; UUID baru = pesanan baru.
  * Tanpa header (cadangan): pesanan identik dari Customer yang sama dalam
    10 detik terakhir tidak dibuat dua kali.
  Keduanya berjalan di bawah kunci advisory PostgreSQL per Customer.

Kedaluwarsa (System):
- Pesanan Waiting Payment yang reservasinya lewat masa berlaku diubah
  menjadi Cancelled oleh kedaluwarsakan() (perintah flask expire-pesanan).

Membatalkan pesanan (Admin):
- Hanya dari Waiting Payment atau Processing. Shipped/Completed tidak bisa.
- Ditolak jika masih ada bukti pembayaran Pending (Admin harus memverifikasi
  atau menolaknya dulu agar tidak ada pembayaran menggantung).
- Stok dikembalikan HANYA sebanyak yang tercatat pernah dikurangi untuk
  pesanan itu di mutasi_stok (Keluar dikurangi Masuk ber-pesanan_id sama).
  Pesanan yang stoknya belum dipotong tidak menambah stok.
"""

from datetime import timedelta
from decimal import Decimal

from sqlalchemy import case, func, select, text
from sqlalchemy.orm import lazyload, selectinload

from extensions import db
from models import (
    BuktiPenerimaan, DetailPesanan, MutasiStok, Pembayaran, Pengiriman, Pesanan, Produk,
    RiwayatStatusPesanan, TarifPengiriman,
)
from services.reservasi import (
    batas_pembayaran, batas_waktu, jumlah_reservasi, kondisi_kedaluwarsa, sudah_kedaluwarsa, tersedia,
)
from services.stok import ubah_stok
from utils import idempotensi
from utils.responses import ApiError
from utils.validators import (
    MAX_MONEY, clean, parse_int, raise_if_errors, validate_address, validate_name, validate_phone,
    validate_text,
)
from utils.waktu import iso, now

MAKS_JENIS_PRODUK = 50        # baris berbeda per pesanan
MAKS_JUMLAH_PER_PRODUK = 1000
JEDA_DUPLIKAT = timedelta(seconds=10)
ALASAN_MAX = 500

STATUS_DAPAT_DIBATALKAN = ("Waiting Payment", "Processing")

_FIELD_PESANAN = {"items", "nama_penerima", "no_telepon_penerima", "alamat_pengiriman",
                  "tarif_pengiriman_id", "total_harga_diharapkan"}
PESAN_TANPA_TARIF = ("Tarif pengiriman belum tersedia, sehingga pesanan belum dapat dibuat. "
                     "Silakan coba lagi nanti atau hubungi Sweetiis.")
_FIELD_ITEM = {"produk_id", "jumlah"}


def _uang(value):
    return float(value) if value is not None else None


# ---------------------------------------------------------------------
# Validasi keranjang dan perhitungan total
# ---------------------------------------------------------------------

def _parse_items(raw):
    """[(produk_id, jumlah), ...] dari kiriman. Kesalahan -> ApiError 422."""
    if not isinstance(raw, list) or not raw:
        raise ApiError("Keranjang kosong. Pilih minimal satu produk.", 422,
                       {"items": "Pilih minimal satu produk."})
    if len(raw) > MAKS_JENIS_PRODUK:
        raise ApiError(f"Maksimal {MAKS_JENIS_PRODUK} jenis produk per pesanan.", 422,
                       {"items": f"Maksimal {MAKS_JENIS_PRODUK} jenis produk per pesanan."})

    items, errors, seen = [], {}, set()
    for index, entry in enumerate(raw):
        key = f"items[{index}]"
        if not isinstance(entry, dict):
            errors[key] = "Format item tidak valid."
            continue
        unknown = set(entry) - _FIELD_ITEM
        if unknown:
            errors[key] = "Field tidak dikenal: " + ", ".join(sorted(unknown)) + "."
            continue
        produk_id, message = parse_int(entry.get("produk_id"), "ID produk", minimum=1)
        if message:
            errors[f"{key}.produk_id"] = message
            continue
        jumlah, message = parse_int(entry.get("jumlah"), "Jumlah", minimum=1,
                                    maximum=MAKS_JUMLAH_PER_PRODUK)
        if message:
            errors[f"{key}.jumlah"] = message
            continue
        if produk_id in seen:
            errors[key] = "Produk yang sama tercantum lebih dari sekali. Gabungkan jumlahnya."
            continue
        seen.add(produk_id)
        items.append((produk_id, jumlah))
    raise_if_errors(errors)
    return items


def _parse_tarif(raw, kunci=False, wajib_pilih=True):
    """Tarif aktif yang dipilih (atau None jika belum ada tarif aktif).

    kunci=True (checkout): baris tarif dikunci FOR SHARE sampai transaksi
    selesai dan dibaca ulang setelah kunci didapat. Admin yang mengubah
    biaya, menonaktifkan, atau menghapus tarif (FOR UPDATE) menunggu checkout
    ini selesai, atau sebaliknya; biaya yang disalin ke pesanan selalu biaya
    yang berlaku saat itu dan tarif yang baru dinonaktifkan/dihapus tidak
    dapat dipakai."""
    ada_tarif_aktif = db.session.scalar(
        select(func.count()).select_from(TarifPengiriman)
        .where(TarifPengiriman.status_tarif == "Active")
    ) > 0

    if raw is None or raw == "":
        if ada_tarif_aktif and wajib_pilih:
            raise ApiError("Pilih wilayah pengiriman.", 422,
                           {"tarif_pengiriman_id": "Pilih wilayah pengiriman."})
        return None

    tarif_id, message = parse_int(raw, "Wilayah pengiriman", minimum=1)
    if message:
        raise ApiError(message, 422, {"tarif_pengiriman_id": message})
    query = select(TarifPengiriman).where(TarifPengiriman.tarif_pengiriman_id == tarif_id)
    if kunci:
        query = query.with_for_update(read=True).execution_options(populate_existing=True)
    tarif = db.session.scalars(query).one_or_none()
    if tarif is None or tarif.status_tarif != "Active":
        raise ApiError("Wilayah pengiriman tidak tersedia.", 422,
                       {"tarif_pengiriman_id": "Wilayah pengiriman tidak tersedia."})
    return tarif


def hitung_keranjang(data, kunci=False, pratinjau=False):
    """Validasi keranjang terhadap database tanpa menyimpan apa pun.

    kunci=True (dipakai saat checkout): baris produk dikunci FOR UPDATE
    dalam urutan produk_id yang tetap, sampai transaksi selesai.
    pratinjau=True: wilayah boleh belum dipilih (subtotal tetap dihitung;
    masalah_tarif meminta Customer memilih wilayah).
    Mengembalikan dict berisi baris, subtotal, tarif, ongkir, total, dan
    daftar masalah stok/produk (kosong jika semua tersedia).
    """
    items = _parse_items(data.get("items"))
    tarif = _parse_tarif(data.get("tarif_pengiriman_id"), kunci=kunci, wajib_pilih=not pratinjau)
    ada_tarif_aktif = tarif is not None or db.session.scalar(
        select(func.count()).select_from(TarifPengiriman).where(TarifPengiriman.status_tarif == "Active")) > 0

    ids = sorted(produk_id for produk_id, _ in items)
    query = select(Produk).where(Produk.produk_id.in_(ids)).order_by(Produk.produk_id)
    if kunci:
        query = (query.options(lazyload(Produk.kategori))  # FOR UPDATE tanpa LEFT JOIN
                 .with_for_update().execution_options(populate_existing=True))
    produk_map = {p.produk_id: p for p in db.session.scalars(query).all()}
    # Dihitung SETELAH kunci didapat: pesanan yang baru di-commit transaksi
    # lain (yang memegang kunci sebelumnya) sudah ikut terhitung.
    reservasi = jumlah_reservasi(produk_map)

    baris, masalah = [], []
    subtotal_produk = Decimal("0.00")
    for produk_id, jumlah in items:
        produk = produk_map.get(produk_id)
        if produk is None or produk.status_produk != "Active":
            masalah.append({"produk_id": produk_id,
                            "nama_produk": produk.nama_produk if produk else None,
                            "pesan": "Produk tidak tersedia."})
            continue
        stok_tersedia = tersedia(produk.stok, reservasi.get(produk_id, 0))
        if stok_tersedia < jumlah:
            masalah.append({
                "produk_id": produk_id, "nama_produk": produk.nama_produk,
                "pesan": (f"Stok {produk.nama_produk} tidak mencukupi: dipesan {jumlah}, "
                          f"tersedia {stok_tersedia}."),
                "stok_tersedia": stok_tersedia,
            })
        subtotal = (produk.harga * jumlah).quantize(Decimal("0.01"))
        subtotal_produk += subtotal
        baris.append({"produk": produk, "jumlah": jumlah, "harga_satuan": produk.harga,
                      "subtotal": subtotal, "stok_tersedia": stok_tersedia})

    ongkir = tarif.biaya_pengiriman if tarif else Decimal("0.00")
    total = subtotal_produk + ongkir
    if total > MAX_MONEY:
        raise ApiError("Total pesanan terlalu besar.", 422, {"items": "Total pesanan terlalu besar."})
    return {"baris": baris, "subtotal_produk": subtotal_produk, "tarif": tarif,
            "biaya_pengiriman": ongkir, "total_harga": total, "masalah": masalah,
            "ada_tarif_aktif": ada_tarif_aktif}


def wajib_tarif():
    from flask import current_app
    return bool(current_app.config.get("CHECKOUT_WAJIB_TARIF", True))


def tarif_bermasalah(tarif):
    """Pesan jika checkout tidak boleh memakai tarif ini (None = boleh)."""
    if not wajib_tarif():
        return None
    if tarif is None or tarif.biaya_pengiriman <= 0:
        return PESAN_TANPA_TARIF
    return None


def keranjang_to_dict(hasil):
    masalah_tarif = tarif_bermasalah(hasil["tarif"])
    if hasil["tarif"] is None and hasil.get("ada_tarif_aktif"):
        masalah_tarif = "Pilih wilayah pengiriman."
    return {
        "items": [
            {
                "produk_id": b["produk"].produk_id,
                "nama_produk": b["produk"].nama_produk,
                "slug": b["produk"].slug,
                "gambar_produk": b["produk"].gambar_produk,
                "harga_satuan": _uang(b["harga_satuan"]),
                "jumlah": b["jumlah"],
                "subtotal": _uang(b["subtotal"]),
                "stok_tersedia": b["stok_tersedia"],
            }
            for b in hasil["baris"]
        ],
        "subtotal_produk": _uang(hasil["subtotal_produk"]),
        "tarif_pengiriman": hasil["tarif"].to_dict() if hasil["tarif"] else None,
        "biaya_pengiriman": _uang(hasil["biaya_pengiriman"]),
        "total_harga": _uang(hasil["total_harga"]),
        "dapat_dipesan": not hasil["masalah"] and not masalah_tarif,
        "masalah": hasil["masalah"],
        "masalah_tarif": masalah_tarif,
        "tarif_tersedia": bool(hasil.get("ada_tarif_aktif")),
    }


# ---------------------------------------------------------------------
# Membuat pesanan
# ---------------------------------------------------------------------

def _validasi_penerima(data):
    raise_if_errors({
        "nama_penerima": validate_name(data.get("nama_penerima")),
        "no_telepon_penerima": validate_phone(data.get("no_telepon_penerima")),
        "alamat_pengiriman": validate_address(data.get("alamat_pengiriman")),
    })
    return {
        "nama_penerima": clean(data.get("nama_penerima")),
        "no_telepon_penerima": clean(data.get("no_telepon_penerima")),
        "alamat_pengiriman": clean(data.get("alamat_pengiriman")),
    }


def _rupiah_teks(nilai):
    return "Rp " + f"{nilai:,.0f}".replace(",", ".")


def _cari_duplikat(customer_id, target_items, target_tarif, penerima, waktu):
    """Pesanan identik milik customer yang sama dalam JEDA_DUPLIKAT terakhir.
    target_items: [(produk_id, jumlah)] terurut; target_tarif: id atau None."""
    kandidat = db.session.scalars(
        select(Pesanan)
        .where(Pesanan.customer_id == customer_id,
               Pesanan.status_pesanan == "Waiting Payment",
               Pesanan.tanggal_pesanan >= waktu - JEDA_DUPLIKAT)
        .options(selectinload(Pesanan.detail), selectinload(Pesanan.pengiriman))
        .order_by(Pesanan.pesanan_id.desc())
    ).all()
    for pesanan in kandidat:
        kirim = pesanan.pengiriman
        if (kirim is not None
                and sorted((d.produk_id, d.jumlah) for d in pesanan.detail) == target_items
                and kirim.tarif_pengiriman_id == target_tarif
                and kirim.nama_penerima == penerima["nama_penerima"]
                and kirim.no_telepon_penerima == penerima["no_telepon_penerima"]
                and kirim.alamat_pengiriman == penerima["alamat_pengiriman"]):
            return pesanan
    return None


def buat_pesanan(customer, data, kunci_idem=None):
    """Membuat pesanan. Mengembalikan (pesanan, baru: bool). Tidak commit.

    kunci_idem: UUID dari header Idempotency-Key (atau None).
    """
    unknown = set(data) - _FIELD_PESANAN
    if unknown:
        raise ApiError("Field tidak dikenal: " + ", ".join(sorted(unknown)) + ".", 422)

    penerima = _validasi_penerima(data)
    diharapkan = data.get("total_harga_diharapkan")
    if diharapkan is not None:
        from utils.validators import parse_money
        diharapkan, message = parse_money(diharapkan, "Total yang diharapkan")
        if message:
            raise ApiError(message, 422, {"total_harga_diharapkan": message})

    # Serialisasi checkout per Customer (kunci dilepas otomatis saat transaksi
    # selesai, termasuk antarproses) agar dua kiriman bersamaan tidak lolos
    # cek Idempotency-Key / duplikat.
    db.session.execute(
        text("SELECT pg_advisory_xact_lock(hashtextextended(:kunci, 0))"),
        {"kunci": f"sweetiis:pesanan:customer:{customer.customer_id}"},
    )

    sidik_isi = idempotensi.sidik(data) if kunci_idem else None
    if kunci_idem:
        tercatat = idempotensi.baca(customer.customer_id, kunci_idem)
        if tercatat:
            if tercatat.get("sidik") != sidik_isi:
                message = ("Idempotency-Key ini sudah dipakai untuk checkout dengan isi berbeda. "
                           "Gunakan key baru untuk checkout baru.")
                raise ApiError(message, 409, {idempotensi.HEADER: message})
            sebelumnya = db.session.get(Pesanan, tercatat.get("pesanan_id"))
            if sebelumnya is not None and sebelumnya.customer_id == customer.customer_id:
                return sebelumnya, False
            # Menunjuk pesanan yang tidak pernah tersimpan (commit gagal): buat baru

    waktu = now()
    if not kunci_idem:
        # Cek duplikat SEBELUM cek stok: pesanan pertama sudah menahan stok,
        # jadi kiriman ulangnya pasti "tidak cukup" bila dicek stok dulu.
        items = sorted(_parse_items(data.get("items")))
        tarif = _parse_tarif(data.get("tarif_pengiriman_id"))
        duplikat = _cari_duplikat(customer.customer_id, items,
                                  tarif.tarif_pengiriman_id if tarif else None, penerima, waktu)
        if duplikat is not None:
            return duplikat, False

    hasil = hitung_keranjang(data, kunci=True)
    masalah_tarif = tarif_bermasalah(hasil["tarif"])
    if masalah_tarif:
        raise ApiError(masalah_tarif, 409, {"tarif_pengiriman_id": masalah_tarif})
    if hasil["masalah"]:
        pesan = " ".join(m["pesan"] for m in hasil["masalah"])
        raise ApiError(pesan, 409, {"items": hasil["masalah"]})
    if diharapkan is not None and diharapkan != hasil["total_harga"]:
        message = ("Total pesanan berubah menjadi " + _rupiah_teks(hasil["total_harga"]) +
                   " (harga atau ongkos kirim diperbarui). Periksa kembali ringkasan sebelum melanjutkan.")
        raise ApiError(message, 409, {"total_harga": message})

    pesanan = Pesanan(
        customer_id=customer.customer_id,
        tanggal_pesanan=waktu,
        total_harga=hasil["total_harga"],
        status_pesanan="Waiting Payment",
    )
    db.session.add(pesanan)
    db.session.flush()  # pesanan_id dibutuhkan tabel turunan

    for b in hasil["baris"]:
        db.session.add(DetailPesanan(
            pesanan_id=pesanan.pesanan_id,
            produk_id=b["produk"].produk_id,
            jumlah=b["jumlah"],
            harga_satuan=b["harga_satuan"],
            subtotal=b["subtotal"],
            nama_produk=b["produk"].nama_produk,
        ))
    db.session.add(Pengiriman(
        pesanan_id=pesanan.pesanan_id,
        status_pengiriman="Preparing",
        tarif_pengiriman_id=hasil["tarif"].tarif_pengiriman_id if hasil["tarif"] else None,
        biaya_pengiriman=hasil["biaya_pengiriman"],
        **penerima,
    ))
    db.session.add(RiwayatStatusPesanan(
        pesanan_id=pesanan.pesanan_id,
        jenis_aktivitas="Pesanan",
        status_sebelumnya=None,
        status_baru="Waiting Payment",
        waktu_perubahan=waktu,
        pelaku="Customer",
        keterangan="Pesanan dibuat dan menunggu pembayaran.",
    ))
    db.session.flush()  # constraint CHECK diperiksa sebelum commit
    if kunci_idem:
        # Ditulis sebelum commit, masih di bawah kunci advisory
        idempotensi.simpan(customer.customer_id, kunci_idem, pesanan.pesanan_id, sidik_isi)
    return pesanan, True


# ---------------------------------------------------------------------
# Pembatalan oleh Admin
# ---------------------------------------------------------------------

def stok_terpotong(pesanan_id):
    """{produk_id: jumlah} stok yang SAAT INI masih terpotong untuk pesanan
    ini menurut mutasi_stok (Keluar - Masuk). Hanya nilai > 0."""
    rows = db.session.execute(
        select(
            MutasiStok.produk_id,
            func.sum(
                case(
                    (MutasiStok.jenis_mutasi == "Keluar", MutasiStok.jumlah),
                    (MutasiStok.jenis_mutasi == "Masuk", -MutasiStok.jumlah),
                    else_=0,
                )
            ),
        )
        .where(MutasiStok.pesanan_id == pesanan_id)
        .group_by(MutasiStok.produk_id)
    ).all()
    return {produk_id: int(jumlah) for produk_id, jumlah in rows if jumlah and jumlah > 0}


def kunci_pesanan(pesanan_id):
    """Ambil pesanan dengan kunci baris (FOR UPDATE), atau 404."""
    pesanan = db.session.execute(
        select(Pesanan).where(Pesanan.pesanan_id == pesanan_id)
        .with_for_update().execution_options(populate_existing=True)
    ).scalar_one_or_none()
    if pesanan is None:
        raise ApiError("Pesanan tidak ditemukan.", 404)
    return pesanan


def batalkan_pesanan(pesanan_id, admin, alasan):
    """Batalkan pesanan oleh Admin. Tidak commit. Mengembalikan
    (pesanan, {produk_id: jumlah dikembalikan})."""
    message = validate_text(alasan, "Alasan pembatalan", ALASAN_MAX, required=True)
    if message:
        raise ApiError(message, 422, {"alasan": message})
    alasan = clean(alasan)

    pesanan = kunci_pesanan(pesanan_id)
    if pesanan.status_pesanan not in STATUS_DAPAT_DIBATALKAN:
        raise ApiError(
            f"Pesanan berstatus {pesanan.status_pesanan} tidak dapat dibatalkan. "
            "Pembatalan hanya untuk pesanan Waiting Payment atau Processing.", 409)

    ada_pending = db.session.scalar(
        select(func.count()).select_from(Pembayaran)
        .where(Pembayaran.pesanan_id == pesanan_id, Pembayaran.status_pembayaran == "Pending")
    )
    if ada_pending:
        raise ApiError("Masih ada bukti pembayaran yang menunggu verifikasi. Verifikasi atau "
                       "tolak bukti tersebut sebelum membatalkan pesanan.", 409)

    dikembalikan = stok_terpotong(pesanan_id)
    for produk_id in sorted(dikembalikan):  # urutan tetap: mencegah deadlock
        ubah_stok(produk_id, "Masuk", jumlah=dikembalikan[produk_id],
                  keterangan=f"Pengembalian stok - pesanan #{pesanan_id} dibatalkan",
                  admin_id=admin.admin_id, pesanan_id=pesanan_id)

    sebelumnya = pesanan.status_pesanan
    pesanan.status_pesanan = "Cancelled"
    keterangan = f"Dibatalkan Admin: {alasan}"
    if dikembalikan:
        keterangan += " Stok dikembalikan."
    db.session.add(RiwayatStatusPesanan(
        pesanan_id=pesanan_id,
        admin_id=admin.admin_id,
        jenis_aktivitas="Pesanan",
        status_sebelumnya=sebelumnya,
        status_baru="Cancelled",
        pelaku="Admin",
        keterangan=keterangan,
        # Waktu diambil SETELAH pesanan dikunci. Default database
        # (current_timestamp = awal transaksi) bisa lebih awal dari riwayat
        # transaksi lain yang selesai lebih dulu saat kita menunggu kunci.
        waktu_perubahan=now(),
    ))
    db.session.flush()
    return pesanan, dikembalikan


# ---------------------------------------------------------------------
# Konversi reservasi saat pembayaran diverifikasi (dipakai modul pembayaran)
# ---------------------------------------------------------------------

def potong_stok_pesanan(pesanan, admin_id):
    """Ubah reservasi pesanan menjadi pengurangan stok fisik (mutasi Keluar
    ber-pesanan_id), satu kali saja. Pemanggil sudah mengunci pesanan
    (kunci_pesanan) dan melakukan commit SEKALIGUS bersama perubahan status
    pembayaran, status pesanan, dan riwayat. Tidak commit."""
    if stok_terpotong(pesanan.pesanan_id):
        raise ApiError("Stok pesanan ini sudah pernah dikurangi.", 409)
    for detail in sorted(pesanan.detail, key=lambda d: d.produk_id):  # urutan kunci tetap
        ubah_stok(detail.produk_id, "Keluar", jumlah=detail.jumlah,
                  keterangan=f"Penjualan - pesanan #{pesanan.pesanan_id}",
                  admin_id=admin_id, pesanan_id=pesanan.pesanan_id)


# ---------------------------------------------------------------------
# Kedaluwarsa (System)
# ---------------------------------------------------------------------

def daftar_kedaluwarsa(waktu=None):
    """ID pesanan Waiting Payment yang reservasinya sudah lewat masa berlaku."""
    return db.session.scalars(
        select(Pesanan.pesanan_id).where(kondisi_kedaluwarsa(batas_waktu(waktu)))
        .order_by(Pesanan.pesanan_id)
    ).all()


def kedaluwarsakan(pesanan_id, waktu=None):
    """Batalkan pesanan jika (masih) kedaluwarsa, dengan pelaku System.
    Mengembalikan pesanan yang dibatalkan, atau None jika tidak kedaluwarsa.
    Tidak commit."""
    pesanan = kunci_pesanan(pesanan_id)
    # Diperiksa ulang SETELAH dikunci: Customer mungkin baru mengunggah bukti
    masih_kedaluwarsa = db.session.scalar(
        select(func.count()).select_from(Pesanan)
        .where(Pesanan.pesanan_id == pesanan_id, kondisi_kedaluwarsa(batas_waktu(waktu)))
    )
    if not masih_kedaluwarsa:
        return None

    ada_bukti = db.session.scalar(
        select(func.count()).select_from(Pembayaran).where(Pembayaran.pesanan_id == pesanan_id)
    )
    keterangan = (
        "Pesanan kedaluwarsa: bukti pembayaran tidak diunggah ulang dalam batas waktu setelah ditolak."
        if ada_bukti else
        "Pesanan kedaluwarsa: tidak ada bukti pembayaran dalam batas waktu."
    )
    # Pengaman: pesanan Waiting Payment seharusnya belum pernah dipotong stoknya
    dikembalikan = stok_terpotong(pesanan_id)
    for produk_id in sorted(dikembalikan):
        ubah_stok(produk_id, "Masuk", jumlah=dikembalikan[produk_id],
                  keterangan=f"Pengembalian stok - pesanan #{pesanan_id} kedaluwarsa",
                  pesanan_id=pesanan_id)
    if dikembalikan:
        keterangan += " Stok dikembalikan."

    pesanan.status_pesanan = "Cancelled"
    db.session.add(RiwayatStatusPesanan(
        pesanan_id=pesanan_id,
        jenis_aktivitas="Pesanan",
        status_sebelumnya="Waiting Payment",
        status_baru="Cancelled",
        pelaku="System",
        keterangan=keterangan,
        waktu_perubahan=now(),  # setelah dikunci (lihat batalkan_pesanan)
    ))
    db.session.flush()
    return pesanan


# ---------------------------------------------------------------------
# Bentuk data untuk respons API
# ---------------------------------------------------------------------

def opsi_muat_detail():
    """Relasi yang dimuat sekaligus untuk tampilan pesanan."""
    return (
        selectinload(Pesanan.detail).selectinload(DetailPesanan.produk),
        selectinload(Pesanan.pengiriman).selectinload(Pengiriman.tarif),
        selectinload(Pesanan.pembayaran),
        selectinload(Pesanan.riwayat),
        selectinload(Pesanan.bukti_penerimaan),
        selectinload(Pesanan.customer),
    )


def _pembayaran_terakhir(pesanan):
    return pesanan.pembayaran[-1] if pesanan.pembayaran else None


def _subtotal_produk(pesanan):
    return sum((d.subtotal for d in pesanan.detail), Decimal("0.00"))


def pengiriman_dict(kirim):
    if kirim is None:
        return None
    return {
        "pengiriman_id": kirim.pengiriman_id,
        "status_pengiriman": kirim.status_pengiriman,
        "nama_penerima": kirim.nama_penerima,
        "no_telepon_penerima": kirim.no_telepon_penerima,
        "alamat_pengiriman": kirim.alamat_pengiriman,
        "tarif_pengiriman_id": kirim.tarif_pengiriman_id,
        "nama_wilayah": kirim.tarif.nama_wilayah if kirim.tarif else None,
        "biaya_pengiriman": _uang(kirim.biaya_pengiriman),
        "tanggal_pengiriman": iso(kirim.tanggal_pengiriman),
        "tanggal_diterima": iso(kirim.tanggal_diterima),
        "nomor_resi": kirim.nomor_resi,
    }


def pembayaran_dict(bayar, untuk_admin=False):
    """Data satu pembayaran. Path file di server TIDAK dikirim; gambar bukti
    diambil lewat url_bukti yang memeriksa hak akses (bukan folder publik)."""
    data = {
        "pembayaran_id": bayar.pembayaran_id,
        "pesanan_id": bayar.pesanan_id,
        "tanggal_pembayaran": iso(bayar.tanggal_pembayaran),
        "metode_pembayaran": bayar.metode_pembayaran,
        "jumlah_bayar": _uang(bayar.jumlah_bayar),
        "status_pembayaran": bayar.status_pembayaran,
        "alasan_penolakan": bayar.alasan_penolakan,
        "waktu_verifikasi": iso(bayar.waktu_verifikasi),
        "nama_file": bayar.nama_file,
        "mime_type": bayar.mime_type,
        "ukuran_file": bayar.ukuran_file,
        "url_bukti": (f"/api/admin/pembayaran/{bayar.pembayaran_id}/bukti" if untuk_admin
                      else f"/api/pembayaran/{bayar.pembayaran_id}/bukti"),
    }
    if untuk_admin:
        data["admin_id"] = bayar.admin_id
    return data


def bukti_penerimaan_dict(bukti, untuk_admin=False):
    """Data satu bukti penerimaan. Path file TIDAK dikirim; foto diambil lewat
    url_foto yang memeriksa hak akses (pemilik pesanan atau Admin)."""
    data = {
        "bukti_penerimaan_id": bukti.bukti_penerimaan_id,
        "pesanan_id": bukti.pesanan_id,
        "status_bukti": bukti.status_bukti,
        "tanggal_upload": iso(bukti.tanggal_upload),
        "waktu_verifikasi": iso(bukti.waktu_verifikasi),
        "alasan_penolakan": bukti.alasan_penolakan,
        "nama_file": bukti.nama_file,
        "mime_type": bukti.mime_type,
        "ukuran_file": bukti.ukuran_file,
        "url_foto": (f"/api/admin/bukti-penerimaan/{bukti.bukti_penerimaan_id}/foto" if untuk_admin
                     else f"/api/bukti-penerimaan/{bukti.bukti_penerimaan_id}/foto"),
    }
    if untuk_admin:
        data["admin_id"] = bukti.admin_id
    return data


def _riwayat_dict(r, untuk_admin):
    data = {
        "riwayat_id": r.riwayat_id,
        "jenis_aktivitas": r.jenis_aktivitas,
        "status_sebelumnya": r.status_sebelumnya,
        "status_baru": r.status_baru,
        "pelaku": r.pelaku,
        "keterangan": r.keterangan,
        "waktu_perubahan": iso(r.waktu_perubahan),
    }
    if untuk_admin:
        data["admin_id"] = r.admin_id
    return data


def _boleh_unggah_pembayaran(pesanan):
    """Customer boleh mengirim bukti pembayaran: Waiting Payment, belum
    kedaluwarsa, dan belum ada pembayaran Pending/Verified (index unik
    parsial di database)."""
    return (pesanan.status_pesanan == "Waiting Payment" and not sudah_kedaluwarsa(pesanan)
            and not any(b.status_pembayaran in ("Pending", "Verified") for b in pesanan.pembayaran))


def boleh_unggah_bukti_penerimaan(pesanan):
    """Customer boleh mengirim bukti penerimaan: pesanan dan pengiriman
    Shipped, dan belum ada bukti Pending/Approved (index unik parsial)."""
    return (pesanan.status_pesanan == "Shipped" and pesanan.pengiriman is not None
            and pesanan.pengiriman.status_pengiriman == "Shipped"
            and not any(b.status_bukti in ("Pending", "Approved") for b in pesanan.bukti_penerimaan))


def dapat_dikirim(pesanan):
    """Admin boleh menandai pesanan dikirim: sudah dibayar (Processing) dan
    pengiriman masih Preparing."""
    return (pesanan.status_pesanan == "Processing" and pesanan.pengiriman is not None
            and pesanan.pengiriman.status_pengiriman == "Preparing")


def pesanan_ringkas(pesanan, untuk_admin=False):
    bayar = _pembayaran_terakhir(pesanan)
    bukti = pesanan.bukti_penerimaan[-1] if pesanan.bukti_penerimaan else None
    kirim = pesanan.pengiriman
    data = {
        "pesanan_id": pesanan.pesanan_id,
        "tanggal_pesanan": iso(pesanan.tanggal_pesanan),
        "status_pesanan": pesanan.status_pesanan,
        "total_harga": _uang(pesanan.total_harga),
        "jumlah_item": sum(d.jumlah for d in pesanan.detail),
        "produk": [d.nama_produk for d in pesanan.detail],
        "status_pembayaran": bayar.status_pembayaran if bayar else None,
        "status_pengiriman": kirim.status_pengiriman if kirim else None,
        "status_bukti_penerimaan": bukti.status_bukti if bukti else None,
        # Batas waktu reservasi (None jika bukti Pending atau bukan Waiting Payment)
        "batas_pembayaran": iso(batas_pembayaran(pesanan)),
        "kedaluwarsa": sudah_kedaluwarsa(pesanan),
    }
    if untuk_admin:
        data["customer"] = {
            "customer_id": pesanan.customer.customer_id,
            "nama": pesanan.customer.nama,
            "email": pesanan.customer.email,
        }
    return data


def pesanan_detail(pesanan, untuk_admin=False):
    data = pesanan_ringkas(pesanan, untuk_admin)
    data.update({
        "items": [
            {
                "detail_id": d.detail_id,
                "produk_id": d.produk_id,
                "nama_produk": d.nama_produk,           # snapshot saat dipesan
                "harga_satuan": _uang(d.harga_satuan),  # snapshot saat dipesan
                "jumlah": d.jumlah,
                "subtotal": _uang(d.subtotal),
                "slug": d.produk.slug if d.produk else None,
                "gambar_produk": d.produk.gambar_produk if d.produk else None,
            }
            for d in pesanan.detail
        ],
        "subtotal_produk": _uang(_subtotal_produk(pesanan)),
        "biaya_pengiriman": _uang(pesanan.pengiriman.biaya_pengiriman) if pesanan.pengiriman else 0.0,
        "pengiriman": pengiriman_dict(pesanan.pengiriman),
        "pembayaran": [pembayaran_dict(b, untuk_admin) for b in pesanan.pembayaran],
        "bukti_penerimaan": [bukti_penerimaan_dict(b, untuk_admin) for b in pesanan.bukti_penerimaan],
        "riwayat": [_riwayat_dict(r, untuk_admin) for r in pesanan.riwayat],
    })
    if untuk_admin:
        data["customer"]["no_telepon"] = pesanan.customer.no_telepon
        data["dapat_dibatalkan"] = pesanan.status_pesanan in STATUS_DAPAT_DIBATALKAN
        data["dapat_dikirim"] = dapat_dikirim(pesanan)
        data["stok_terpotong"] = [
            {"produk_id": pid, "jumlah": qty}
            for pid, qty in sorted(stok_terpotong(pesanan.pesanan_id).items())
        ]
    else:
        data["dapat_unggah_pembayaran"] = _boleh_unggah_pembayaran(pesanan)
        data["dapat_unggah_bukti_penerimaan"] = boleh_unggah_bukti_penerimaan(pesanan)
    return data
