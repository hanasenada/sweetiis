/* =========================================================
   SWEETIIS - KLIEN API (SATU-SATUNYA JALUR KE BACKEND FLASK)

   Website disajikan Flask dari origin yang SAMA dengan API
   (http://127.0.0.1:5000), jadi cukup path relatif "/api/...".

   Session
   - Login disimpan di cookie "sweetiis_session" (HttpOnly): JavaScript
     tidak dapat dan tidak perlu membacanya. fetch memakai
     credentials "same-origin" sehingga cookie ikut otomatis.
   - Satu peran aktif per browser: login Admin menggantikan login
     Customer, dan sebaliknya (mekanisme session backend).
   - SweetiisApi.session() -> { authenticated, role, user } dari
     GET /api/auth/me (disimpan sementara selama halaman terbuka).

   CSRF
   - Token dari respons login atau GET /api/auth/me, disimpan HANYA di
     memori halaman (tidak di localStorage/sessionStorage).
   - Dikirim sebagai header X-CSRF-Token pada POST/PUT/PATCH/DELETE.
   - Jika server menolak karena token (403, errors.csrf = "token"),
     token diambil ulang lalu request diulang SATU kali. Request yang
     ditolak karena CSRF belum diproses server, jadi aman diulang.

   Idempotency-Key (checkout)
   - SweetiisApi.idempotency.key(scope, isi) -> UUID yang SAMA selama
     isi (mis. keranjang + alamat) sama, juga setelah halaman dimuat
     ulang (sessionStorage). Klik ganda / kirim ulang / koneksi putus
     tidak membuat pesanan kedua.
   - Setelah berhasil panggil idempotency.clear(scope): checkout
     berikutnya memakai UUID baru.

   Hasil setiap request (Promise yang TIDAK pernah reject):
     { ok, status, data, message, errors, retryAfter }
     status 0 = tidak dapat terhubung / waktu habis.
   401 -> event "sweetiis:unauthorized" di window (halaman memutuskan
          apakah mengarahkan ke login). 403 -> "sweetiis:forbidden".

   Antar-tab: login, logout, dan ganti password diberitahukan ke tab lain
   (BroadcastChannel "sweetiis-auth", hanya berisi jenis peristiwa, tanpa
   data akun). Tab lain membuang cache session/token lalu memancarkan
   event "sweetiis:session-changed" di window.

   Hanya path relatif ke server ini ("/api/...", "/uploads/...") yang
   diterima, agar token CSRF tidak pernah terkirim ke situs lain.

   Alamat backend (API_BASE)
   - Dibuka lewat Flask (http://127.0.0.1:5000/...): API_BASE kosong,
     request memakai path relatif seperti biasa (same-origin).
   - Dibuka lewat VS Code Live Server (port 5500): file HTML disajikan
     Live Server, tetapi API tetap di Flask. API_BASE otomatis menjadi
     http://<host yang sama>:5000 dan fetch memakai credentials "include".
     Backend harus dijalankan dengan CSRF_TRUSTED_ORIGINS berisi origin
     Live Server (lihat backend/jalankan-lokal.ps1).
   - SweetiisApi.url(path) membentuk URL lengkap untuk <img> yang
     diambil dari backend (foto bukti, gambar upload produk).
========================================================= */

(function (global) {
    "use strict";

    var UNSAFE = { POST: true, PUT: true, PATCH: true, DELETE: true };
    var TOKEN_FREE = ["/api/auth/customer/login", "/api/auth/admin/login", "/api/auth/customer/register"];
    var TIMEOUT_MS = 30000;
    var UPLOAD_TIMEOUT_MS = 120000;
    var IDEM_PREFIX = "sweetiisIdem:";
    var IDEM_MAX_AGE_MS = 24 * 3600 * 1000; // backend menyimpan key 7 hari
    var ORDER_PREFIX = "#SWT-";
    var ORDER_DIGITS = 6;

    var MSG_NETWORK = "Tidak dapat terhubung ke server. Periksa koneksi Anda, lalu coba lagi.";
    var MSG_TIMEOUT = "Server terlalu lama merespons. Coba lagi sebentar lagi.";
    var MSG_GENERIC = "Terjadi kesalahan. Silakan coba lagi.";

    // Live Server (pengembangan lokal) -> API di Flask port 5000, host sama
    var LIVE_SERVER_PORTS = { "5500": true, "5501": true };
    var LOCAL_HOSTS = { "127.0.0.1": true, "localhost": true };
    var API_BASE = (function () {
        var loc = global.location || {};
        if (loc.protocol === "http:" && LOCAL_HOSTS[loc.hostname] && LIVE_SERVER_PORTS[loc.port]) {
            return "http://" + loc.hostname + ":5000";
        }
        return "";
    })();
    var CREDENTIALS = API_BASE ? "include" : "same-origin";

    var csrfToken = null;
    var sessionPromise = null;
    var memoryStore = {}; // cadangan jika sessionStorage tidak tersedia

    /* ---------------- Utilitas ---------------- */

    function isSafePath(path) {
        return typeof path === "string" && path.charAt(0) === "/" && path.charAt(1) !== "/" &&
               path.charAt(1) !== "\\" && path.indexOf("://") === -1;
    }

    function emit(name, detail) {
        try { global.dispatchEvent(new CustomEvent(name, { detail: detail })); } catch (e) { /* abaikan */ }
    }

    function uuid() {
        var c = global.crypto;
        if (c && typeof c.randomUUID === "function") return c.randomUUID();
        var b = new Uint8Array(16);
        c.getRandomValues(b);
        b[6] = (b[6] & 0x0f) | 0x40;
        b[8] = (b[8] & 0x3f) | 0x80;
        var h = Array.prototype.map.call(b, function (x) { return (x < 16 ? "0" : "") + x.toString(16); }).join("");
        return h.slice(0, 8) + "-" + h.slice(8, 12) + "-" + h.slice(12, 16) + "-" + h.slice(16, 20) + "-" + h.slice(20);
    }

    // Sidik isi (FNV-1a 32-bit): cukup untuk membedakan isi checkout
    function fingerprint(value) {
        var text = typeof value === "string" ? value : JSON.stringify(value);
        var hash = 0x811c9dc5;
        for (var i = 0; i < text.length; i++) {
            hash ^= text.charCodeAt(i);
            hash = Math.imul(hash, 0x01000193) >>> 0;
        }
        return text.length + ":" + hash.toString(16);
    }

    function storeGet(key) {
        try { return global.sessionStorage.getItem(key); } catch (e) { return memoryStore[key] || null; }
    }

    function storeSet(key, value) {
        try { global.sessionStorage.setItem(key, value); } catch (e) { memoryStore[key] = value; }
    }

    function storeRemove(key) {
        try { global.sessionStorage.removeItem(key); } catch (e) { /* abaikan */ }
        delete memoryStore[key];
    }

    function result(ok, status, body, headers) {
        body = body || {};
        var retry = headers && headers.get ? Number(headers.get("Retry-After")) || null : null;
        return {
            ok: ok,
            status: status,
            data: body.data === undefined ? null : body.data,
            message: body.message || (ok ? "" : MSG_GENERIC),
            errors: body.errors || {},
            retryAfter: retry
        };
    }

    /* ---------------- Inti request ---------------- */

    function send(method, path, options) {
        var headers = { "Accept": "application/json" };
        var body;
        if (options.form) {
            body = options.form; // FormData: browser mengisi Content-Type + boundary sendiri
        } else if (options.json !== undefined) {
            headers["Content-Type"] = "application/json";
            body = JSON.stringify(options.json);
        }
        if (UNSAFE[method] && csrfToken) headers["X-CSRF-Token"] = csrfToken;
        if (options.idempotencyKey) headers["Idempotency-Key"] = options.idempotencyKey;

        var controller = typeof AbortController === "function" ? new AbortController() : null;
        var timedOut = false;
        var timer = controller ? setTimeout(function () { timedOut = true; controller.abort(); },
                                            options.form ? UPLOAD_TIMEOUT_MS : TIMEOUT_MS) : null;

        return fetch(API_BASE + path, {
            method: method,
            headers: headers,
            body: body,
            credentials: CREDENTIALS,
            cache: "no-store",
            signal: controller ? controller.signal : undefined
        }).then(function (response) {
            var type = response.headers.get("Content-Type") || "";
            var isJson = type.indexOf("application/json") > -1;
            if (!isJson && global.console) {
                // Bukan jawaban API Sweetiis (mis. 404 HTML dari server statis):
                // catat penyebab aslinya di console untuk pemeriksaan.
                console.warn("SweetiisApi: " + method + " " + API_BASE + path + " -> HTTP " +
                             response.status + " (" + (type || "tanpa Content-Type") + ", bukan JSON API)");
            }
            var parse = isJson
                ? response.json().then(null, function () { return {}; })
                : Promise.resolve({});
            return parse.then(function (json) {
                if (json && json.data && typeof json.data.csrf_token === "string") {
                    csrfToken = json.data.csrf_token;
                }
                return result(response.ok, response.status, json, response.headers);
            });
        }, function (err) {
            if (global.console) {
                console.warn("SweetiisApi: " + method + " " + API_BASE + path + " gagal terhubung" +
                             (timedOut ? " (waktu habis)" : "") + (err && err.message ? ": " + err.message : ""));
            }
            return result(false, 0, { message: timedOut ? MSG_TIMEOUT : MSG_NETWORK });
        }).then(function (res) {
            if (timer) clearTimeout(timer);
            return res;
        });
    }

    function request(method, path, options) {
        method = String(method || "GET").toUpperCase();
        options = options || {};
        if (!isSafePath(path)) {
            return Promise.resolve(result(false, 0, { message: "Alamat API tidak valid." }));
        }
        var needsToken = UNSAFE[method] && TOKEN_FREE.indexOf(path.split("?")[0]) === -1;
        var ready = needsToken && !csrfToken ? refreshCsrf() : Promise.resolve();

        return ready.then(function () {
            return send(method, path, options);
        }).then(function (res) {
            if (res.status === 403 && res.errors.csrf === "token" && !options._retried) {
                // Token kedaluwarsa/berganti (mis. login di tab lain): ambil baru, ulang sekali
                csrfToken = null;
                return refreshCsrf().then(function () {
                    var again = {};
                    for (var k in options) again[k] = options[k];
                    again._retried = true;
                    return request(method, path, again);
                });
            }
            if (res.status === 401 && TOKEN_FREE.indexOf(path.split("?")[0]) === -1) {
                // Session berakhir (bukan password salah saat login)
                csrfToken = null;
                sessionPromise = null;
                emit("sweetiis:unauthorized", { path: path, message: res.message });
            } else if (res.status === 403 && !res.errors.csrf) {
                emit("sweetiis:forbidden", { path: path, message: res.message });
            }
            return res;
        });
    }

    /* ---------------- Session & CSRF ---------------- */

    function loadSession() {
        return send("GET", "/api/auth/me", {}).then(function (res) {
            var d = res.ok && res.data ? res.data : null;
            if (!d || !d.authenticated) {
                csrfToken = null;
                return { authenticated: false, role: null, user: null, ok: res.ok, status: res.status };
            }
            return { authenticated: true, role: d.role, user: d.user, ok: true, status: res.status };
        });
    }

    // Status login dari server. refresh=true memaksa membaca ulang.
    function session(refresh) {
        if (refresh || !sessionPromise) {
            sessionPromise = loadSession().then(function (s) {
                if (!s.ok) sessionPromise = null; // gagal terhubung: jangan disimpan
                return s;
            });
        }
        return sessionPromise;
    }

    function refreshCsrf() {
        sessionPromise = null;
        return session(true);
    }

    /* ---------------- Antar-tab ---------------- */

    var channel = null;
    try { channel = typeof BroadcastChannel === "function" ? new BroadcastChannel("sweetiis-auth") : null; }
    catch (e) { channel = null; }

    function forgetSession() {
        csrfToken = null;
        sessionPromise = null;
    }

    // Beri tahu tab lain (isi hanya jenis peristiwa)
    function announce(kind) {
        if (channel) { try { channel.postMessage({ kind: kind }); } catch (e) { /* abaikan */ } }
    }

    if (channel) {
        channel.onmessage = function (event) {
            forgetSession();
            emit("sweetiis:session-changed", { kind: event && event.data && event.data.kind, remote: true });
        };
    }

    function login(role, email, password) {
        if (role !== "customer" && role !== "admin") {
            return Promise.resolve(result(false, 0, { message: "Peran login tidak dikenal." }));
        }
        return request("POST", "/api/auth/" + role + "/login", { json: { email: email, password: password } })
            .then(function (res) {
                sessionPromise = null;
                if (res.ok && res.data) {
                    sessionPromise = Promise.resolve({ authenticated: true, role: res.data.role,
                                                       user: res.data.user, ok: true, status: res.status });
                    announce("login");
                }
                return res;
            });
    }

    function logout() {
        return request("POST", "/api/auth/logout", {}).then(function (res) {
            csrfToken = null;
            sessionPromise = Promise.resolve({ authenticated: false, role: null, user: null, ok: true, status: 200 });
            announce("logout");
            return res;
        });
    }

    /* ---------------- Idempotency-Key ---------------- */

    var idempotency = {
        // UUID untuk satu tindakan (scope) dengan isi tertentu
        key: function (scope, isi) {
            var name = IDEM_PREFIX + scope;
            var fp = fingerprint(isi);
            try {
                var saved = JSON.parse(storeGet(name));
                if (saved && saved.fp === fp && Date.now() - saved.at < IDEM_MAX_AGE_MS && saved.key) {
                    return saved.key;
                }
            } catch (e) { /* data rusak: buat baru */ }
            var fresh = uuid();
            storeSet(name, JSON.stringify({ key: fresh, fp: fp, at: Date.now() }));
            return fresh;
        },
        clear: function (scope) { storeRemove(IDEM_PREFIX + scope); }
    };

    /* ---------------- Nomor pesanan ---------------- */

    // 12 -> "#SWT-000012"; ID lebih panjang dari 6 digit tetap utuh
    function orderNumber(id) {
        var n = Number(id);
        if (!(n > 0) || Math.floor(n) !== n) return "-";
        var text = String(n);
        while (text.length < ORDER_DIGITS) text = "0" + text;
        return ORDER_PREFIX + text;
    }

    // "#SWT-000012" / "SWT-12" / "12" -> 12, selain itu null
    function parseOrderNumber(text) {
        var m = /^\s*#?(?:SWT-)?0*(\d{1,15})\s*$/i.exec(String(text == null ? "" : text));
        var n = m ? Number(m[1]) : NaN;
        return n > 0 ? n : null;
    }

    /* ---------------- API publik ---------------- */

    global.SweetiisApi = {
        request: request,
        // URL lengkap ke backend untuk <img> dan sejenisnya. Hanya path
        // relatif server ini; selain itu dikembalikan "" (tidak dipakai).
        url: function (path) { return isSafePath(path) ? API_BASE + path : ""; },
        apiBase: API_BASE,
        get: function (path, options) { return request("GET", path, options); },
        post: function (path, json, options) { var o = options || {}; o.json = json === undefined ? {} : json; return request("POST", path, o); },
        put: function (path, json, options) { var o = options || {}; o.json = json; return request("PUT", path, o); },
        patch: function (path, json, options) { var o = options || {}; o.json = json; return request("PATCH", path, o); },
        del: function (path, options) { return request("DELETE", path, options); },
        upload: function (path, formData, options) { var o = options || {}; o.form = formData; return request("POST", path, o); },
        session: session,
        login: login,
        logout: logout,
        // Setelah ganti password / ubah profil: session dibaca ulang dari
        // server; kind diberitahukan ke tab lain ("password", "profil")
        sessionChanged: function (kind) { sessionPromise = null; announce(kind || "session"); },
        csrf: {
            has: function () { return !!csrfToken; },
            clear: function () { csrfToken = null; }
        },
        idempotency: idempotency,
        orderNumber: orderNumber,
        parseOrderNumber: parseOrderNumber,
        MESSAGES: { network: MSG_NETWORK, timeout: MSG_TIMEOUT, generic: MSG_GENERIC }
    };
})(window);
