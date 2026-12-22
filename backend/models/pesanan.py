"""Model tabel pesanan beserta tabel turunannya.

pesanan, detail_pesanan, pembayaran, pengiriman, riwayat_status_pesanan,
bukti_penerimaan, dan mutasi_stok.

Semua foreign key di database memakai ON DELETE RESTRICT, jadi relasi di
sini tidak memakai cascade delete. Data pesanan disimpan sebagai riwayat.
"""

from datetime import datetime
from decimal import Decimal
from typing import Optional

from sqlalchemy import (
    BigInteger, DateTime, ForeignKey, Identity, Integer, Numeric, String, Text, func, text,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from extensions import db
from utils.waktu import iso


def _iso(value):
    # Ditulis dalam zona waktu operasional (WIT, +09:00); titik waktunya tetap
    return iso(value)


class Pesanan(db.Model):
    __tablename__ = "pesanan"

    pesanan_id: Mapped[int] = mapped_column(BigInteger, Identity(always=True), primary_key=True)
    customer_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("customer.customer_id", ondelete="RESTRICT"), nullable=False,
        index=True,
    )
    tanggal_pesanan: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.current_timestamp()
    )
    total_harga: Mapped[Decimal] = mapped_column(
        Numeric(12, 2), nullable=False, server_default=text("0")
    )
    status_pesanan: Mapped[str] = mapped_column(
        String(30), nullable=False, server_default=text("'Waiting Payment'")
    )

    customer = relationship("Customer", back_populates="pesanan")
    detail = relationship(
        "DetailPesanan", back_populates="pesanan", order_by="DetailPesanan.detail_id"
    )
    pembayaran = relationship(
        "Pembayaran", back_populates="pesanan", order_by="Pembayaran.pembayaran_id"
    )
    # pengiriman.pesanan_id UNIQUE: satu pesanan satu pengiriman
    pengiriman = relationship("Pengiriman", back_populates="pesanan", uselist=False)
    riwayat = relationship(
        "RiwayatStatusPesanan", back_populates="pesanan",
        order_by="RiwayatStatusPesanan.riwayat_id",
    )
    bukti_penerimaan = relationship(
        "BuktiPenerimaan", back_populates="pesanan",
        order_by="BuktiPenerimaan.bukti_penerimaan_id",
    )


class DetailPesanan(db.Model):
    __tablename__ = "detail_pesanan"

    detail_id: Mapped[int] = mapped_column(BigInteger, Identity(always=True), primary_key=True)
    pesanan_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("pesanan.pesanan_id", ondelete="RESTRICT"), nullable=False
    )
    produk_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("produk.produk_id", ondelete="RESTRICT"), nullable=False
    )
    jumlah: Mapped[int] = mapped_column(Integer, nullable=False)
    harga_satuan: Mapped[Decimal] = mapped_column(Numeric(12, 2), nullable=False)
    # CHECK: subtotal = harga_satuan * jumlah
    subtotal: Mapped[Decimal] = mapped_column(Numeric(12, 2), nullable=False)
    # Snapshot nama produk saat pesanan dibuat
    nama_produk: Mapped[str] = mapped_column(String(150), nullable=False)

    pesanan = relationship("Pesanan", back_populates="detail")
    produk = relationship("Produk")


class Pembayaran(db.Model):
    """Riwayat bukti pembayaran. Tidak ada kolom waktu_upload.

    Index unik parsial uq_pembayaran_aktif_per_pesanan: maksimal satu
    pembayaran Pending/Verified per pesanan; Rejected tetap disimpan.
    """

    __tablename__ = "pembayaran"

    pembayaran_id: Mapped[int] = mapped_column(BigInteger, Identity(always=True), primary_key=True)
    pesanan_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("pesanan.pesanan_id", ondelete="RESTRICT"), nullable=False
    )
    admin_id: Mapped[Optional[int]] = mapped_column(
        BigInteger, ForeignKey("admin.admin_id", ondelete="RESTRICT"), index=True
    )
    tanggal_pembayaran: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.current_timestamp()
    )
    metode_pembayaran: Mapped[str] = mapped_column(String(30), nullable=False)
    jumlah_bayar: Mapped[Decimal] = mapped_column(Numeric(12, 2), nullable=False)
    # Path file bukti di server
    bukti_pembayaran: Mapped[str] = mapped_column(Text, nullable=False)
    status_pembayaran: Mapped[str] = mapped_column(
        String(20), nullable=False, server_default=text("'Pending'")
    )
    alasan_penolakan: Mapped[Optional[str]] = mapped_column(Text)
    waktu_verifikasi: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))
    nama_file: Mapped[str] = mapped_column(String(255), nullable=False)
    mime_type: Mapped[Optional[str]] = mapped_column(String(100))
    ukuran_file: Mapped[Optional[int]] = mapped_column(BigInteger)

    pesanan = relationship("Pesanan", back_populates="pembayaran")
    admin = relationship("Admin")


class Pengiriman(db.Model):
    """Snapshot penerima dan alamat. Tidak ada kolom distrik/kelurahan."""

    __tablename__ = "pengiriman"

    pengiriman_id: Mapped[int] = mapped_column(BigInteger, Identity(always=True), primary_key=True)
    pesanan_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("pesanan.pesanan_id", ondelete="RESTRICT"),
        nullable=False, unique=True,
    )
    alamat_pengiriman: Mapped[str] = mapped_column(Text, nullable=False)
    tanggal_pengiriman: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))
    tanggal_diterima: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))
    status_pengiriman: Mapped[str] = mapped_column(
        String(20), nullable=False, server_default=text("'Preparing'")
    )
    nama_penerima: Mapped[str] = mapped_column(String(100), nullable=False)
    no_telepon_penerima: Mapped[str] = mapped_column(String(20), nullable=False)
    tarif_pengiriman_id: Mapped[Optional[int]] = mapped_column(
        BigInteger, ForeignKey("tarif_pengiriman.tarif_pengiriman_id", ondelete="RESTRICT"),
        index=True,
    )
    biaya_pengiriman: Mapped[Decimal] = mapped_column(
        Numeric(12, 2), nullable=False, server_default=text("0")
    )
    # Migration database/07_tambah_nomor_resi.sql (Tahap 6). NULL = belum ada resi.
    # CHECK ck_pengiriman_nomor_resi: tidak boleh string kosong/spasi.
    nomor_resi: Mapped[Optional[str]] = mapped_column(String(50))

    pesanan = relationship("Pesanan", back_populates="pengiriman")
    tarif = relationship("TarifPengiriman")


class MutasiStok(db.Model):
    """Riwayat perubahan stok: Masuk, Keluar, Penyesuaian.

    Tidak ada kolom selisih. CHECK di database memastikan stok_sesudah
    sesuai jenis_mutasi dan jumlah; Penyesuaian wajib punya keterangan.
    """

    __tablename__ = "mutasi_stok"

    mutasi_id: Mapped[int] = mapped_column(BigInteger, Identity(always=True), primary_key=True)
    produk_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("produk.produk_id", ondelete="RESTRICT"), nullable=False, index=True
    )
    admin_id: Mapped[Optional[int]] = mapped_column(
        BigInteger, ForeignKey("admin.admin_id", ondelete="RESTRICT"), index=True
    )
    pesanan_id: Mapped[Optional[int]] = mapped_column(
        BigInteger, ForeignKey("pesanan.pesanan_id", ondelete="RESTRICT"), index=True
    )
    jenis_mutasi: Mapped[str] = mapped_column(String(20), nullable=False)
    jumlah: Mapped[int] = mapped_column(Integer, nullable=False)
    tanggal_mutasi: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.current_timestamp()
    )
    keterangan: Mapped[Optional[str]] = mapped_column(Text)
    stok_sebelum: Mapped[int] = mapped_column(Integer, nullable=False)
    stok_sesudah: Mapped[int] = mapped_column(Integer, nullable=False)

    produk = relationship("Produk")

    def to_dict(self):
        return {
            "mutasi_id": self.mutasi_id,
            "produk_id": self.produk_id,
            "nama_produk": self.produk.nama_produk if self.produk else None,
            "admin_id": self.admin_id,
            "pesanan_id": self.pesanan_id,
            "jenis_mutasi": self.jenis_mutasi,
            "jumlah": self.jumlah,
            "stok_sebelum": self.stok_sebelum,
            "stok_sesudah": self.stok_sesudah,
            "keterangan": self.keterangan,
            "tanggal_mutasi": _iso(self.tanggal_mutasi),
        }


class RiwayatStatusPesanan(db.Model):
    """Riwayat aktivitas pesanan, termasuk pembayaran dan bukti penerimaan.

    CHECK di database:
    - status_baru/status_sebelumnya harus sesuai jenis_aktivitas;
    - pelaku 'Admin' wajib admin_id, 'Customer'/'System' wajib tanpa admin_id.
    """

    __tablename__ = "riwayat_status_pesanan"

    riwayat_id: Mapped[int] = mapped_column(BigInteger, Identity(always=True), primary_key=True)
    pesanan_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("pesanan.pesanan_id", ondelete="RESTRICT"), nullable=False,
        index=True,
    )
    admin_id: Mapped[Optional[int]] = mapped_column(
        BigInteger, ForeignKey("admin.admin_id", ondelete="RESTRICT"), index=True
    )
    status_sebelumnya: Mapped[Optional[str]] = mapped_column(String(30))
    status_baru: Mapped[str] = mapped_column(String(30), nullable=False)
    waktu_perubahan: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.current_timestamp()
    )
    keterangan: Mapped[Optional[str]] = mapped_column(Text)
    jenis_aktivitas: Mapped[str] = mapped_column(
        String(30), nullable=False, server_default=text("'Pesanan'")
    )
    pelaku: Mapped[Optional[str]] = mapped_column(String(20))

    pesanan = relationship("Pesanan", back_populates="riwayat")


class BuktiPenerimaan(db.Model):
    """Bukti penerimaan terhubung langsung ke pesanan (bukan pengiriman).

    Index unik parsial uq_bukti_penerimaan_aktif_per_pesanan: maksimal
    satu bukti Pending/Approved per pesanan; Rejected tetap disimpan.
    """

    __tablename__ = "bukti_penerimaan"

    bukti_penerimaan_id: Mapped[int] = mapped_column(
        BigInteger, Identity(always=True), primary_key=True
    )
    pesanan_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("pesanan.pesanan_id", ondelete="RESTRICT"), nullable=False
    )
    admin_id: Mapped[Optional[int]] = mapped_column(
        BigInteger, ForeignKey("admin.admin_id", ondelete="RESTRICT"), index=True
    )
    path_bukti: Mapped[str] = mapped_column(Text, nullable=False)
    nama_file: Mapped[str] = mapped_column(String(255), nullable=False)
    mime_type: Mapped[str] = mapped_column(String(100), nullable=False)
    ukuran_file: Mapped[int] = mapped_column(BigInteger, nullable=False)
    status_bukti: Mapped[str] = mapped_column(
        String(20), nullable=False, server_default=text("'Pending'")
    )
    tanggal_upload: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.current_timestamp()
    )
    waktu_verifikasi: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))
    alasan_penolakan: Mapped[Optional[str]] = mapped_column(Text)

    pesanan = relationship("Pesanan", back_populates="bukti_penerimaan")
    admin = relationship("Admin")
