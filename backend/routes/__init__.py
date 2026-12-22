"""Pendaftaran seluruh Blueprint ke aplikasi Flask.

Tambahkan Blueprint baru (pesanan, pembayaran, dan seterusnya) di fungsi
register_blueprints().
"""

from routes.admin_bukti_penerimaan import admin_bukti_bp
from routes.akun import akun_bp
from routes.admin_katalog import admin_katalog_bp
from routes.admin_laporan import admin_laporan_bp
from routes.admin_pembayaran import admin_pembayaran_bp
from routes.admin_pengiriman import admin_pengiriman_bp
from routes.admin_pesanan import admin_pesanan_bp
from routes.admin_stok import admin_stok_bp
from routes.admin_tarif import admin_tarif_bp
from routes.auth import auth_bp
from routes.frontend import frontend_bp
from routes.health import health_bp
from routes.katalog import katalog_bp
from routes.pembayaran import pembayaran_bp
from routes.pengiriman import pengiriman_bp
from routes.pesanan import pesanan_bp


def register_blueprints(app):
    app.register_blueprint(health_bp)
    app.register_blueprint(auth_bp)
    app.register_blueprint(akun_bp)
    app.register_blueprint(katalog_bp)
    app.register_blueprint(admin_katalog_bp)
    app.register_blueprint(admin_stok_bp)
    app.register_blueprint(pesanan_bp)
    app.register_blueprint(admin_pesanan_bp)
    app.register_blueprint(pembayaran_bp)
    app.register_blueprint(admin_pembayaran_bp)
    app.register_blueprint(admin_tarif_bp)
    app.register_blueprint(pengiriman_bp)
    app.register_blueprint(admin_pengiriman_bp)
    app.register_blueprint(admin_bukti_bp)
    app.register_blueprint(admin_laporan_bp)
    # Terakhir: website statis (daftar izin, lihat routes/frontend.py)
    app.register_blueprint(frontend_bp)
