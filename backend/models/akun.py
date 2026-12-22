"""Model tabel admin dan customer."""

from typing import Optional

from sqlalchemy import BigInteger, Identity, String, Text
from sqlalchemy.orm import Mapped, mapped_column, relationship

from extensions import db


class Admin(db.Model):
    """Tabel admin. Hanya satu jenis Admin: tidak ada kolom role."""

    __tablename__ = "admin"

    admin_id: Mapped[int] = mapped_column(BigInteger, Identity(always=True), primary_key=True)
    nama: Mapped[str] = mapped_column(String(100), nullable=False)
    email: Mapped[str] = mapped_column(String(150), nullable=False, unique=True)
    password_hash: Mapped[str] = mapped_column(Text, nullable=False)

    def to_dict(self):
        # password_hash sengaja tidak pernah dikirim ke luar
        return {"admin_id": self.admin_id, "nama": self.nama, "email": self.email}

    def __repr__(self):
        return f"<Admin {self.admin_id}>"


class Customer(db.Model):
    __tablename__ = "customer"

    customer_id: Mapped[int] = mapped_column(BigInteger, Identity(always=True), primary_key=True)
    nama: Mapped[str] = mapped_column(String(100), nullable=False)
    email: Mapped[str] = mapped_column(String(150), nullable=False, unique=True)
    password_hash: Mapped[str] = mapped_column(Text, nullable=False)
    no_telepon: Mapped[str] = mapped_column(String(20), nullable=False)
    alamat: Mapped[Optional[str]] = mapped_column(Text)
    # CHECK: NULL, 'Laki-laki', atau 'Perempuan'
    jenis_kelamin: Mapped[Optional[str]] = mapped_column(String(20))

    pesanan = relationship("Pesanan", back_populates="customer", lazy="select")

    def to_dict(self):
        return {
            "customer_id": self.customer_id,
            "nama": self.nama,
            "email": self.email,
            "no_telepon": self.no_telepon,
            "alamat": self.alamat or "",
            "jenis_kelamin": self.jenis_kelamin,
        }

    def __repr__(self):
        return f"<Customer {self.customer_id}>"
