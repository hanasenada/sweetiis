"""Nilai yang diizinkan oleh constraint CHECK di sweetiis_db.

Disalin dari database/02_create_tables.sql. Jika constraint di database
berubah, perbarui juga daftar di sini.
"""

JENIS_KELAMIN = ("Laki-laki", "Perempuan")

STATUS_TARIF = ("Active", "Inactive")
STATUS_PRODUK = ("Active", "Draft")

STATUS_PESANAN = ("Waiting Payment", "Processing", "Shipped", "Completed", "Cancelled")

METODE_PEMBAYARAN = ("QRIS", "Transfer Bank")
STATUS_PEMBAYARAN = ("Pending", "Verified", "Rejected")
STATUS_PEMBAYARAN_AKTIF = ("Pending", "Verified")  # maksimal satu per pesanan

STATUS_PENGIRIMAN = ("Preparing", "Shipped", "Delivered")

JENIS_MUTASI = ("Masuk", "Keluar", "Penyesuaian")

JENIS_AKTIVITAS = ("Pesanan", "Pembayaran", "Pengiriman", "Bukti Penerimaan")
PELAKU = ("Customer", "Admin", "System")

STATUS_BUKTI = ("Pending", "Approved", "Rejected")
STATUS_BUKTI_AKTIF = ("Pending", "Approved")  # maksimal satu per pesanan

MIME_GAMBAR = ("image/jpeg", "image/png", "image/webp")
UKURAN_FILE_MAKS = 5 * 1024 * 1024  # 5242880 byte, sama dengan CHECK di database
