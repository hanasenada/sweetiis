"""Model tabel kategori, produk, dan tarif_pengiriman."""

from datetime import datetime
from decimal import Decimal
from typing import Optional

from sqlalchemy import (
    BigInteger, DateTime, ForeignKey, Identity, Integer, Numeric, String, Text, func, text,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from extensions import db
from utils.waktu import iso


class Kategori(db.Model):
    __tablename__ = "kategori"

    kategori_id: Mapped[int] = mapped_column(BigInteger, Identity(always=True), primary_key=True)
    nama_kategori: Mapped[str] = mapped_column(String(100), nullable=False, unique=True)
    deskripsi: Mapped[Optional[str]] = mapped_column(Text)

    produk = relationship("Produk", back_populates="kategori", lazy="select")

    def to_dict(self):
        return {
            "kategori_id": self.kategori_id,
            "nama_kategori": self.nama_kategori,
            "deskripsi": self.deskripsi,
        }


class Produk(db.Model):
    __tablename__ = "produk"

    produk_id: Mapped[int] = mapped_column(BigInteger, Identity(always=True), primary_key=True)
    kategori_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("kategori.kategori_id", ondelete="RESTRICT"), nullable=False
    )
    nama_produk: Mapped[str] = mapped_column(String(150), nullable=False)
    deskripsi: Mapped[Optional[str]] = mapped_column(Text)
    harga: Mapped[Decimal] = mapped_column(Numeric(12, 2), nullable=False)
    stok: Mapped[int] = mapped_column(Integer, nullable=False, server_default=text("0"))
    # CHECK: 'Active' atau 'Draft'
    status_produk: Mapped[str] = mapped_column(
        String(20), nullable=False, server_default=text("'Active'")
    )
    slug: Mapped[str] = mapped_column(String(100), nullable=False, unique=True)
    # Path gambar di server; file-nya sendiri tidak disimpan di database
    gambar_produk: Mapped[Optional[str]] = mapped_column(Text)

    kategori = relationship("Kategori", back_populates="produk", lazy="joined")

    def to_dict(self):
        return {
            "produk_id": self.produk_id,
            "kategori_id": self.kategori_id,
            "nama_kategori": self.kategori.nama_kategori if self.kategori else None,
            "nama_produk": self.nama_produk,
            "deskripsi": self.deskripsi,
            "harga": float(self.harga),
            "stok": self.stok,
            "status_produk": self.status_produk,
            "slug": self.slug,
            "gambar_produk": self.gambar_produk,
        }


class TarifPengiriman(db.Model):
    __tablename__ = "tarif_pengiriman"

    tarif_pengiriman_id: Mapped[int] = mapped_column(
        BigInteger, Identity(always=True), primary_key=True
    )
    nama_wilayah: Mapped[str] = mapped_column(String(150), nullable=False, unique=True)
    biaya_pengiriman: Mapped[Decimal] = mapped_column(Numeric(12, 2), nullable=False)
    # CHECK: 'Active' atau 'Inactive'
    status_tarif: Mapped[str] = mapped_column(
        String(20), nullable=False, server_default=text("'Active'")
    )
    dibuat_oleh_admin_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("admin.admin_id", ondelete="RESTRICT"), nullable=False
    )
    tanggal_dibuat: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.current_timestamp()
    )
    tanggal_diperbarui: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))

    def to_dict(self):
        return {
            "tarif_pengiriman_id": self.tarif_pengiriman_id,
            "nama_wilayah": self.nama_wilayah,
            "biaya_pengiriman": float(self.biaya_pengiriman),
            "status_tarif": self.status_tarif,
            "dibuat_oleh_admin_id": self.dibuat_oleh_admin_id,
            "tanggal_dibuat": iso(self.tanggal_dibuat),
            "tanggal_diperbarui": iso(self.tanggal_diperbarui),
        }
