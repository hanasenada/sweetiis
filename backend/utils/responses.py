"""Format respons JSON yang seragam untuk seluruh API.

Berhasil: {"status": "success", "message": "...", "data": {...}}
Gagal:    {"status": "error", "message": "...", "errors": {"field": "pesan"}}
"""

from flask import jsonify


def success(data=None, message=None, status=200):
    body = {"status": "success"}
    if message:
        body["message"] = message
    if data is not None:
        body["data"] = data
    return jsonify(body), status


def error(message, status=400, errors=None, headers=None):
    body = {"status": "error", "message": message}
    if errors:
        body["errors"] = errors
    return jsonify(body), status, (headers or {})


class ApiError(Exception):
    """Dilempar dari route/validasi; diubah menjadi respons JSON oleh app."""

    def __init__(self, message, status=400, errors=None, headers=None):
        super().__init__(message)
        self.message = message
        self.status = status
        self.errors = errors
        self.headers = headers
