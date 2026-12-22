"""Blueprint health: cek API dan koneksi database."""

from flask import Blueprint, current_app, jsonify
from sqlalchemy import text
from sqlalchemy.exc import SQLAlchemyError

from extensions import db
from utils.security import admin_required
from utils.waktu import iso, now, today

health_bp = Blueprint("health", __name__)


# "/" sekarang menampilkan index.html (routes/frontend.py)
@health_bp.get("/api")
def home():
    return jsonify({"message": "Sweetiis API berjalan", "status": "success"})


@health_bp.get("/api/health/time")
@admin_required
def time_health():
    """Jam server dan jam database dalam zona waktu operasional (WIT).

    Khusus Admin yang login (alat diagnosis, mis. memastikan server baru tetap
    WIT): tanpa login 401, Customer 403 (utils.security.admin_required).
    """
    row = db.session.execute(
        text("SELECT now(), current_setting('TimeZone'), CURRENT_DATE")
    ).one()
    response = jsonify({
        "status": "success",
        "timezone": current_app.config["APP_TIMEZONE"],
        "server_time": iso(now()),
        "server_date": today().isoformat(),
        "database_time": iso(row[0]),
        "database_session_timezone": row[1],
        "database_date": row[2].isoformat(),
    })
    response.headers["Cache-Control"] = "no-store"
    return response


@health_bp.get("/api/health/db")
def database_health():
    """Health check publik (tanpa login): hanya status umum.

    Respons TIDAK memuat nama database, host, user, connection string, atau
    pesan error asli. Detail kegagalan hanya ditulis ke log server.
      200 {"status": "ok"}     database dapat dijangkau
      503 {"status": "error"}  database tidak dapat dijangkau
    """
    try:
        db.session.execute(text("SELECT 1")).scalar_one()
        response = jsonify({"status": "ok"})
        response.headers["Cache-Control"] = "no-store"
        return response

    except SQLAlchemyError as exc:
        db.session.rollback()
        # Pesan asli dari psycopg (misalnya "password authentication
        # failed") dicatat di terminal. Pesan ini tidak memuat password
        # maupun connection string.
        original = getattr(exc, "orig", None) or exc
        current_app.logger.error(
            "Database connection failed: %s: %s",
            type(original).__name__,
            (str(original).strip().splitlines() or ["(tanpa pesan)"])[0],
        )
        response = jsonify({"status": "error"})
        response.headers["Cache-Control"] = "no-store"
        return response, 503
