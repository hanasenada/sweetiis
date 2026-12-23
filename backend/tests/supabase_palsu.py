"""Server Supabase Storage PALSU untuk pengujian (127.0.0.1, port acak).

Meniru bagian REST API Storage yang dipakai services/storage.py: upload
(x-upsert), baca terautentikasi, URL publik (hanya bucket public), hapus, dan
daftar objek. Isi hanya di memori; tidak pernah menghubungi Supabase asli.
"""

import json
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib import parse


class SupabasePalsu:
    def __init__(self, kunci):
        self.kunci = kunci
        self.buckets = {"produk": True, "bukti-pembayaran": False, "penerimaan": False}  # nama -> public
        self.objek = {}          # (bucket, key) -> (bytes, content_type)
        self.log = []            # (method, path, apikey_benar)
        self.gagal_upload = self.gagal_hapus = self.gagal_baca = False
        palsu = self

        class Handler(BaseHTTPRequestHandler):
            def log_message(self, *args):
                pass

            def _json(self, status, data):
                body = json.dumps(data).encode()
                self.send_response(status)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)

            def _auth(self):
                return self.headers.get("apikey") == palsu.kunci

            def _body(self):
                return self.rfile.read(int(self.headers.get("Content-Length") or 0))

            def _bagian(self):
                path = parse.urlsplit(self.path).path
                prefix = "/storage/v1/object/"
                if not path.startswith(prefix):
                    return None
                return [parse.unquote(p) for p in path[len(prefix):].split("/")]

            def do_GET(self):
                palsu.log.append((self.command, self.path, self._auth()))
                b = self._bagian()
                if not b or len(b) < 2:
                    return self._json(404, {})
                if b[0] == "public":
                    bucket, key = b[1], "/".join(b[2:])
                    if not palsu.buckets.get(bucket):  # private atau tidak ada
                        return self._json(400, {"statusCode": "404", "error": "Bucket not found"})
                else:
                    if b[0] == "authenticated":
                        b = b[1:]
                    bucket, key = b[0], "/".join(b[1:])
                    if not self._auth():
                        return self._json(400, {"statusCode": "403", "error": "Unauthorized"})
                    if palsu.gagal_baca:
                        return self._json(500, {"statusCode": "500", "error": "internal"})
                if (bucket, key) not in palsu.objek:
                    return self._json(400, {"statusCode": "404", "error": "not_found",
                                            "message": "Object not found"})
                data, ctype = palsu.objek[(bucket, key)]
                self.send_response(200)
                self.send_header("Content-Type", ctype)
                self.send_header("Content-Length", str(len(data)))
                self.end_headers()
                self.wfile.write(data)

            def do_POST(self):
                palsu.log.append((self.command, self.path, self._auth()))
                b = self._bagian()
                body = self._body()
                if not self._auth():
                    return self._json(400, {"statusCode": "403", "error": "Unauthorized"})
                if b and b[0] == "list":
                    nama = sorted(k for (bk, k) in palsu.objek if bk == b[1])
                    return self._json(200, [{"name": n, "id": n} for n in nama])
                bucket, key = b[0], "/".join(b[1:])
                if bucket not in palsu.buckets:
                    return self._json(400, {"statusCode": "404", "error": "Bucket not found"})
                if palsu.gagal_upload:
                    return self._json(500, {"statusCode": "500", "error": "internal"})
                if (bucket, key) in palsu.objek and self.headers.get("x-upsert") != "true":
                    return self._json(400, {"statusCode": "409", "error": "Duplicate"})
                palsu.objek[(bucket, key)] = (body, self.headers.get("Content-Type"))
                return self._json(200, {"Key": f"{bucket}/{key}"})

            def do_DELETE(self):
                palsu.log.append((self.command, self.path, self._auth()))
                b = self._bagian()
                body = self._body()
                if not self._auth():
                    return self._json(400, {"statusCode": "403", "error": "Unauthorized"})
                if palsu.gagal_hapus:
                    return self._json(500, {"statusCode": "500", "error": "internal"})
                hasil = []
                for key in json.loads(body or b"{}").get("prefixes", []):
                    if palsu.objek.pop((b[0], key), None) is not None:
                        hasil.append({"name": key})
                return self._json(200, hasil)

        self.server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.url = f"http://127.0.0.1:{self.server.server_address[1]}"
        threading.Thread(target=self.server.serve_forever, daemon=True).start()

    def reset(self):
        self.objek.clear()
        self.log.clear()
        self.gagal_upload = self.gagal_hapus = self.gagal_baca = False

    def kunci_di(self, bucket):
        return sorted(k for (b, k) in self.objek if b == bucket)

    def jumlah(self, method):
        return sum(1 for (m, _, _) in self.log if m == method)

    def tutup(self):
        self.server.shutdown()
        self.server.server_close()
