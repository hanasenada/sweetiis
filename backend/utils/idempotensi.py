"""Kunci idempotensi checkout (header Idempotency-Key).

Satu tindakan checkout di frontend = satu UUID. Kiriman ulang dengan UUID
yang sama (klik ganda, retry karena koneksi putus) mengembalikan pesanan
yang sama. Checkout baru yang disengaja memakai UUID baru.

Penyimpanan: file di IDEMPOTENCY_DIR (cachelib FileSystemCache), BUKAN
memori proses, sehingga:
  - tetap berlaku setelah server restart;
  - dipakai bersama oleh beberapa proses/worker di server yang sama.
Keamanan request paralel: pembacaan dan penulisan kunci hanya dilakukan
selama kunci advisory PostgreSQL per Customer dipegang (lihat
services/pesanan.buat_pesanan). Kunci ditulis SEBELUM commit; request
kedua baru bisa membaca setelah transaksi pertama selesai. Jika commit
pertama gagal, kunci menunjuk pesanan yang tidak ada dan dianggap kosong.

Batasan: jika aplikasi dijalankan di BEBERAPA SERVER (mesin berbeda),
folder ini harus dipakai bersama, atau gunakan tabel database khusus
(perlu persetujuan perubahan struktur database).
"""

import hashlib
import json
import uuid

from cachelib.file import FileSystemCache
from flask import current_app, request

from utils.responses import ApiError

HEADER = "Idempotency-Key"
_EXT_KEY = "sweetiis_idempotensi"


def _store():
    store = current_app.extensions.get(_EXT_KEY)
    if store is None:
        store = FileSystemCache(
            current_app.config["IDEMPOTENCY_DIR"], threshold=0, mode=0o600,
            default_timeout=current_app.config["IDEMPOTENCY_TTL_JAM"] * 3600,
        )
        current_app.extensions[_EXT_KEY] = store
    return store


def kunci_dari_request():
    """UUID dari header (huruf kecil), atau None jika header tidak dikirim."""
    raw = request.headers.get(HEADER)
    if raw is None or not raw.strip():
        return None
    try:
        return str(uuid.UUID(raw.strip()))
    except ValueError:
        message = f"Header {HEADER} harus berupa UUID."
        raise ApiError(message, 422, {HEADER: message})


def sidik(data):
    """Sidik isi request, untuk menolak UUID yang dipakai ulang dengan isi lain."""
    return hashlib.sha256(json.dumps(data, sort_keys=True, ensure_ascii=False).encode()).hexdigest()


def _nama(customer_id, kunci):
    return f"pesanan:{customer_id}:{kunci}"


# ---- Upload bukti pembayaran (header Idempotency-Key yang sama) ----
# Satu tindakan upload = satu UUID. Kiriman ulang dengan UUID sama (retry
# setelah koneksi putus/timeout) mengembalikan pembayaran yang sama;
# UUID sama dengan file/metode/pesanan berbeda ditolak 409.

def sidik_bukti(pesanan_id, form, file_storage):
    h = hashlib.sha256()
    h.update(f"{pesanan_id}|{form.get('metode_pembayaran')}|{form.get('jumlah_bayar')}|".encode())
    if file_storage is not None:
        stream = file_storage.stream
        posisi = stream.tell()
        for blok in iter(lambda: stream.read(65536), b""):
            h.update(blok)
        stream.seek(posisi)
    return h.hexdigest()


def baca_bukti(customer_id, kunci):
    return _store().get(f"bukti-bayar:{customer_id}:{kunci}")


def simpan_bukti(customer_id, kunci, pesanan_id, pembayaran_id, sidik_isi):
    return _store().set(f"bukti-bayar:{customer_id}:{kunci}",
                        {"pesanan_id": pesanan_id, "pembayaran_id": pembayaran_id, "sidik": sidik_isi})


# ---- Upload bukti penerimaan (pola sama dengan bukti pembayaran) ----

def baca_terima(customer_id, kunci):
    return _store().get(f"bukti-terima:{customer_id}:{kunci}")


def simpan_terima(customer_id, kunci, pesanan_id, bukti_id, sidik_isi):
    return _store().set(f"bukti-terima:{customer_id}:{kunci}",
                        {"pesanan_id": pesanan_id, "bukti_penerimaan_id": bukti_id, "sidik": sidik_isi})


# ---- Mutasi stok oleh Admin (Tahap 6) ----
# Satu tindakan simpan mutasi = satu UUID. Kiriman ulang (klik ganda, retry)
# mengembalikan mutasi yang sama, bukan mutasi kedua. Pemanggil memegang
# kunci advisory per Admin + UUID selama baca/tulis (routes/admin_stok.py).

def baca_stok(admin_id, kunci):
    return _store().get(f"stok:{admin_id}:{kunci}")


def simpan_stok(admin_id, kunci, mutasi_id, sidik_isi):
    return _store().set(f"stok:{admin_id}:{kunci}", {"mutasi_id": mutasi_id, "sidik": sidik_isi})


def baca(customer_id, kunci):
    return _store().get(_nama(customer_id, kunci))


def simpan(customer_id, kunci, pesanan_id, sidik_isi):
    if not _store().set(_nama(customer_id, kunci), {"pesanan_id": pesanan_id, "sidik": sidik_isi}):
        # Gagal menulis -> pesanan dibatalkan (rollback) daripada tanpa perlindungan
        raise ApiError("Checkout sedang tidak dapat diproses. Silakan coba lagi.", 503)
