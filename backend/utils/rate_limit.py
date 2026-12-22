"""Pembatas percobaan (rate limiter) sederhana, sliding window, di memori.

Dipakai untuk login Customer dan Admin: default 5 percobaan per 60 detik
per alamat IP (LOGIN_RATE_LIMIT dan LOGIN_RATE_WINDOW di .env).

Keterbatasan (disengaja agar tanpa dependensi tambahan):
- Hitungan disimpan di memori satu proses server. Jika nanti server
  dijalankan dengan beberapa proses/worker (mis. gunicorn -w 4), setiap
  proses punya hitungan sendiri. Untuk itu gunakan penyimpanan bersama
  (mis. Redis + Flask-Limiter).
- Hitungan hilang saat server di-restart.
- Jika server berada di belakang reverse proxy, IP asli harus diteruskan
  (werkzeug ProxyFix); jika tidak, semua pengguna terlihat ber-IP sama.
"""

import math
import threading
import time
from collections import deque


class RateLimiter:
    def __init__(self, limit, window_seconds, clock=time.monotonic):
        if limit < 1 or window_seconds <= 0:
            raise ValueError("limit >= 1 dan window_seconds > 0")
        self.limit = limit
        self.window = window_seconds
        self._clock = clock
        self._hits = {}
        self._lock = threading.Lock()

    def hit(self, key):
        """Catat satu percobaan. (diizinkan, detik_tunggu)."""
        now = self._clock()
        with self._lock:
            hits = self._hits.setdefault(key, deque())
            while hits and hits[0] <= now - self.window:
                hits.popleft()
            if len(hits) >= self.limit:
                retry_after = max(1, math.ceil(hits[0] + self.window - now))
                return False, retry_after
            hits.append(now)
            if len(self._hits) > 10000:  # cegah memori membengkak
                self._purge(now)
            return True, 0

    def _purge(self, now):
        for key in [k for k, v in self._hits.items() if not v or v[-1] <= now - self.window]:
            del self._hits[key]

    def reset(self):
        with self._lock:
            self._hits.clear()
