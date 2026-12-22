"""Tanggal dan waktu Sweetiis (zona waktu operasional: WIT, Asia/Jayapura).

Prinsip:
- Semua datetime di backend timezone-aware. Datetime tanpa zona waktu
  (naive) ditolak agar tidak terjadi pergeseran jam diam-diam.
- PostgreSQL menyimpan TIMESTAMPTZ sebagai satu titik waktu (instant).
  Mengubah zona waktu tampilan TIDAK mengubah nilai yang tersimpan;
  hanya cara menampilkannya (+09:00).
- Filter tanggal ("hari ini", dari/sampai) memakai batas tengah malam WIT.
"""

from datetime import date, datetime, time, timedelta
from zoneinfo import ZoneInfo

from flask import current_app, has_app_context


def business_tz():
    """ZoneInfo zona waktu operasional (APP_TIMEZONE, default Asia/Jayapura)."""
    if has_app_context():
        name = current_app.config["APP_TIMEZONE"]
    else:
        from config import Config
        name = Config.APP_TIMEZONE
    return ZoneInfo(name)


def now():
    """Waktu sekarang dalam zona waktu operasional (aware)."""
    return datetime.now(business_tz())


def today():
    """Tanggal hari ini menurut zona waktu operasional (bukan jam komputer)."""
    return now().date()


def day_range(start_date: date, end_date: date | None = None):
    """(awal, akhir) untuk filter: awal <= waktu < akhir.

    Contoh WIT: 22 Des 2026 -> [22 Des 00:00 WIT, 23 Des 00:00 WIT)
    = [21 Des 15:00 UTC, 22 Des 15:00 UTC).
    """
    tz = business_tz()
    end_date = end_date or start_date
    return (
        datetime.combine(start_date, time.min, tz),
        datetime.combine(end_date + timedelta(days=1), time.min, tz),
    )


def iso(value):
    """Datetime -> ISO 8601 di zona waktu operasional, mis. 2026-12-22T01:53:09+09:00.
    Titik waktunya sama persis; hanya penulisan zonanya yang disesuaikan."""
    if value is None:
        return None
    if value.tzinfo is None or value.utcoffset() is None:
        raise ValueError("Datetime tanpa zona waktu (naive) tidak diizinkan.")
    return value.astimezone(business_tz()).isoformat()
