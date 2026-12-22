"""Model SQLAlchemy untuk 12 tabel sweetiis_db.

Model hanya MEMETAKAN tabel yang sudah ada. Tabel tidak dibuat dari sini:
jangan memanggil db.create_all(). Kecocokan model dengan database dapat
diperiksa (hanya baca) dengan perintah:  flask --app backend/app check-schema
"""

from models.akun import Admin, Customer
from models.katalog import Kategori, Produk, TarifPengiriman
from models.pesanan import (
    BuktiPenerimaan,
    DetailPesanan,
    MutasiStok,
    Pembayaran,
    Pengiriman,
    Pesanan,
    RiwayatStatusPesanan,
)

ALL_MODELS = (
    Admin,
    Customer,
    Kategori,
    TarifPengiriman,
    Produk,
    Pesanan,
    DetailPesanan,
    Pembayaran,
    Pengiriman,
    MutasiStok,
    RiwayatStatusPesanan,
    BuktiPenerimaan,
)

__all__ = [model.__name__ for model in ALL_MODELS] + ["ALL_MODELS"]
