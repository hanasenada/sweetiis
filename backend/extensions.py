"""Objek ekstensi Flask yang dipakai bersama.

db dibuat di sini (bukan di app.py) supaya models, routes, dan commands
dapat mengimpornya tanpa circular import.

PENTING: tabel sweetiis_db sudah ada. Jangan pernah memanggil
db.create_all() atau db.drop_all().
"""

from flask_sqlalchemy import SQLAlchemy

db = SQLAlchemy()
