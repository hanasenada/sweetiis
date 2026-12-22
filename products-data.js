/* =========================================================
   SWEETIIS - KATALOG PRODUK (SUMBER DATA BERSAMA)

   Data produk berasal dari PostgreSQL (tabel produk + kategori)
   lewat backend, dipakai oleh halaman Customer dan Admin:
     halaman Customer -> GET /api/products
     halaman admin/   -> /api/admin/products (wajib login Admin)

   Path gambar ditulis relatif dari ROOT website ("images/..." untuk
   foto bawaan, "uploads/products/..." untuk foto dari Admin).
   Halaman di subfolder (mis. admin/) memakai resolveImage().

   Isi satu produk:
     id (produk.slug), name, category, price, stock, status
     ("Active" | "Draft"), image, detailPage, description

   API:
     SweetiisCatalog.load()           -> daftar produk
     SweetiisCatalog.create(data)     -> { ok, error, product }  (Admin)
     SweetiisCatalog.update(id, data) -> { ok, error, product }  (Admin)
     SweetiisCatalog.remove(id)       -> { ok, error }           (Admin)
========================================================= */

/* ---------------- Penghubung ke backend ----------------
   Blok yang sama ada di products-data.js, customer-session.js, dan
   admin-auth.js, karena tidak semua halaman memuat ketiganya. Yang
   dimuat pertama dipakai bersama. Jika diubah, ubah di ketiga file. */
window.SweetiisApi = window.SweetiisApi || (function () {
    "use strict";

    var OFFLINE = "Server Sweetiis tidak dapat dihubungi. Jalankan backend (npm start), " +
                  "lalu buka website lewat http://localhost:3000.";
    var cache = {};

    // Pemberitahuan tetap di atas halaman jika backend tidak berjalan
    function showOffline() {
        if (!document.body) { document.addEventListener("DOMContentLoaded", showOffline); return; }
        if (document.getElementById("sw-offline")) return;
        var bar = document.createElement("div");
        bar.id = "sw-offline";
        bar.setAttribute("role", "alert");
        bar.style.cssText = "position:fixed;top:0;left:0;right:0;z-index:10000;padding:12px 16px;" +
            "background:#8C1D2D;color:#fff;text-align:center;font:500 14px Poppins,sans-serif;";
        bar.textContent = OFFLINE;
        document.body.appendChild(bar);
    }

    // Hasil: { ok: true, ...data } atau { ok: false, status, error, field }
    function read(xhr) {
        var data = null;
        try { data = JSON.parse(xhr.responseText); } catch (e) { /* bukan dari backend */ }
        if (!data || typeof data !== "object") {
            showOffline();
            return { ok: false, status: 0, error: OFFLINE };
        }
        data.ok = xhr.status >= 200 && xhr.status < 300;
        data.status = xhr.status;
        return data;
    }

    // Sinkron: halaman Sweetiis menghitung tampilannya langsung saat dimuat
    function request(method, path, body) {
        var xhr = new XMLHttpRequest();
        try {
            xhr.open(method, "/api" + path, false);
            if (body !== undefined) xhr.setRequestHeader("Content-Type", "application/json");
            xhr.send(body === undefined ? null : JSON.stringify(body));
        } catch (e) { /* tidak terhubung: responseText kosong */ }
        return read(xhr);
    }

    // Unggah foto + data (tidak memblokir halaman). Promise -> hasil seperti request()
    function upload(path, fields, photo) {
        return new Promise(function (resolve) {
            var form = new FormData();
            Object.keys(fields).forEach(function (key) { form.append(key, fields[key]); });
            form.append("photo", photo.blob, "foto");
            var xhr = new XMLHttpRequest();
            xhr.open("POST", "/api" + path);
            xhr.onloadend = function () { resolve(read(xhr)); };
            xhr.send(form);
        });
    }

    // Data yang sama cukup diminta sekali sampai ada perubahan
    function cached(path) {
        if (!cache[path]) {
            var result = request("GET", path);
            if (!result.ok) return result;
            cache[path] = result;
        }
        return cache[path];
    }

    function clear() { cache = {}; }

    // Setelah data berubah: buang salinan lama dan beri tahu tab lain
    function changed(keys) {
        clear();
        keys.forEach(function (key) {
            try { localStorage.setItem(key, String(Date.now())); } catch (e) { /* abaikan */ }
        });
    }

    window.addEventListener("storage", clear);
    window.addEventListener("pageshow", function (e) { if (e.persisted) clear(); });

    return { request: request, upload: upload, cached: cached, clear: clear, changed: changed };
})();

(function (global) {
    "use strict";

    var Api = global.SweetiisApi;
    var STORAGE_KEY = "sweetiisSync:products"; // penanda perubahan untuk tab lain
    var PATH = /\/admin(\/[^/]*|-profile\.html)$/.test(location.pathname) ? "/admin/products" : "/products";

    // Nama lama yang mungkin masih ada di keranjang (dipakai price-sync.js)
    var RENAMED = {
        "Klapatart Large": "Klapetart Large",
        "Klapatart Oval": "Klapetart Oval",
        "Mochimangga": "Mochi Mangga"
    };

    function load() {
        return Api.cached(PATH).products || [];
    }

    function write(method, path, data) {
        var result = Api.request(method, "/admin/products" + path, data);
        if (result.ok) Api.changed([STORAGE_KEY]);
        return result;
    }

    // basePath: "" untuk halaman di root, "../" untuk halaman di admin/
    function resolveImage(image, basePath) {
        if (!image) return "";
        if (/^(data:|https?:|blob:|\/)/i.test(image)) return image;
        return (basePath || "") + image;
    }

    global.SweetiisCatalog = {
        STORAGE_KEY: STORAGE_KEY,
        load: load,
        create: function (data) { return write("POST", "", data); },
        update: function (id, data) { return write("PATCH", "/" + encodeURIComponent(id), data); },
        remove: function (id) { return write("DELETE", "/" + encodeURIComponent(id)); },
        resolveImage: resolveImage,
        renamedFrom: function (oldName) { return RENAMED[oldName] || null; }
    };
})(window);
