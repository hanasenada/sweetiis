"""Penyimpanan session login di server dengan masa berlaku per peran.

Flask-Session bawaan memakai satu masa berlaku (PERMANENT_SESSION_LIFETIME)
untuk semua session. Kelas ini menyesuaikannya per peran, dihitung dari
WAKTU LOGIN (absolut, tidak diperpanjang oleh aktivitas):

  Customer: 7 hari     Admin: 8 jam

Batas tersebut berlaku di tiga tempat sekaligus:
1. cookie di browser: atribut Expires = waktu login + batas peran;
2. data session di server: TTL file = sisa waktu sampai batas tersebut;
3. pemeriksaan di utils/security.py setiap request (lapisan terakhir).

Jika batas sudah lewat, data di server dihapus dan cookie dikirim dengan
Expires di masa lalu sehingga browser menghapusnya.
"""

import time
from datetime import datetime, timedelta, timezone

from flask_session.cachelib import CacheLibSessionInterface

from utils.security import SESSION_MAX_AGE


def session_deadline(session):
    """Waktu kedaluwarsa (UTC, aware) session login, atau None jika bukan session login."""
    auth = session.get("auth")
    if not isinstance(auth, dict):
        return None
    max_age = SESSION_MAX_AGE.get(auth.get("role"))
    login_at = auth.get("at")
    if not max_age or not isinstance(login_at, int):
        return None
    return datetime.fromtimestamp(login_at + max_age, tz=timezone.utc)


class SweetiisSessionInterface(CacheLibSessionInterface):
    def _retrieve_session_data(self, store_id):
        data = self.cache.get(store_id)
        if data is None:
            # cachelib mengabaikan file yang kedaluwarsa tetapi tidak
            # menghapusnya; hapus langsung agar data login lama tidak tertinggal.
            self.cache.delete(store_id)
        return data

    def get_expiration_time(self, app, session):
        deadline = session_deadline(session)
        return deadline if deadline is not None else super().get_expiration_time(app, session)

    def _upsert_session(self, session_lifetime, session, store_id):
        deadline = session_deadline(session)
        if deadline is not None:
            remaining = deadline.timestamp() - time.time()
            if remaining <= 0:
                # Sudah kedaluwarsa: jangan disimpan lagi (TTL 0 di cachelib
                # justru berarti "tidak pernah kedaluwarsa").
                self._delete_session(store_id)
                return
            session_lifetime = timedelta(seconds=max(1, int(remaining)))
        super()._upsert_session(session_lifetime, session, store_id)
