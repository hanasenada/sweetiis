/* =========================================================
   SWEETIIS - KATALOG CUSTOMER DARI BACKEND (TAHAP 3)

   Sumber data: API Flask melalui api-client.js (window.SweetiisApi).
     GET /api/produk              daftar produk Active (+ filter & sort)
     GET /api/kategori            daftar kategori
     GET /api/produk/slug/<slug>  detail produk berdasarkan slug
     GET /api/produk/<id>         detail produk berdasarkan ID angka
   localStorage "sweetiisProducts" (katalog demo lama) TIDAK dibaca
   dan TIDAK diubah oleh file ini.

   Customer hanya melihat stok_tersedia (stok fisik dikurangi
   reservasi pesanan aktif, dihitung backend). Frontend tidak
   menghitung ulang stok.

   - products.html : kartu produk dibangun dari hasil API. Pencarian,
                     kategori, harga, ketersediaan, dan urutan dikirim
                     sebagai parameter API (lihat SweetiisShop.search).
   - index.html    : kartu best seller diisi data API; produk Draft
                     atau terhapus disembunyikan.
   - Halaman detail: 15 halaman lama dipetakan ke slug di database
                     (PAGE_SLUG). Produk lain: detail.html?slug=<slug>.
                     Tombol beli nonaktif sampai data selesai dimuat.
   - Keranjang     : nama, harga, dan gambar item mengikuti API.
                     Item yang produknya Draft/terhapus/stok habis
                     disimpan sementara di "cartUnavailable" dan kembali
                     otomatis jika produk tersedia lagi.

   Wajib dimuat SETELAH api-client.js.
   Tidak mengubah layout, warna, maupun ukuran card.
========================================================= */

(function () {
    "use strict";

    var Api = window.SweetiisApi;
    // Gambar netral (bukan logo) untuk produk tanpa foto atau foto gagal dimuat
    var PLACEHOLDER = "images/produk-placeholder.svg";
    var PER_PAGE = 100; // batas maksimal backend

    // Halaman detail lama -> slug produk di database
    var PAGE_SLUG = {
        "product-detail.html": "brownie-box",
        "beef-mentai-detail.html": "beef-mentai-rice",
        "cookies-classic-detail.html": "cookies-classic",
        "sate-taichan-detail.html": "sate-taichan",
        "cappucino-cincau-detail.html": "cappucino-cincau",
        "klapatart-large-detail.html": "klapatart-large",
        "dimsum-mentai-detail.html": "dimsum-mentai",
        "mango-sticky-rice-detail.html": "mango-sticky-rice",
        "mentai-chicken-rice-detail.html": "mentai-chicken-rice",
        "mochi-mangga-detail.html": "mochi-mangga",
        "mango-smoothies-detail.html": "mango-smoothies",
        "mochi-chocolate-detail.html": "mochi-chocolate",
        "sweet-choco-detail.html": "sweet-choco",
        "mochi-mix-isi-16-detail.html": "mochi-mix-isi-16",
        "klapatart-oval-detail.html": "klapatart-oval"
    };
    var SLUG_PAGE = {};
    Object.keys(PAGE_SLUG).forEach(function (page) { SLUG_PAGE[PAGE_SLUG[page]] = page; });

    var products = [];      // seluruh produk Active (setelah dimuat)
    var loadState = "loading"; // loading | ready | error
    var loadMessage = "";

    /* ---------------- Helpers ---------------- */

    function normalize(text) {
        return String(text || "").replace(/\s+/g, " ").trim().toLowerCase();
    }

    function fileName(path) {
        var clean = String(path || "").split("#")[0].split("?")[0];
        try { clean = decodeURIComponent(clean); } catch (e) { /* biarkan */ }
        return clean.substring(clean.lastIndexOf("/") + 1);
    }

    // Hanya path gambar publik yang diterima (images/... atau uploads/produk/...)
    function safeImage(path) {
        var p = String(path || "").replace(/^\/+/, "");
        if (!p || p.indexOf("..") > -1 || p.indexOf("\\") > -1 || /^[a-z]+:/i.test(p)) return "";
        if (p.indexOf("images/") === 0) return p;
        if (p.indexOf("uploads/produk/") === 0) {
            // Gambar upload disajikan Flask; saat dibuka lewat Live Server pakai alamat backend
            return Api && Api.apiBase ? Api.url("/" + p) : p;
        }
        return "";
    }

    // Data API -> bentuk yang dipakai halaman (id = slug, sama seperti katalog lama)
    function fromApi(d) {
        return {
            id: d.slug,
            produkId: d.produk_id,
            kategoriId: d.kategori_id,
            name: d.nama_produk,
            category: d.nama_kategori || "",
            price: Number(d.harga) || 0,
            status: d.status_produk,
            image: safeImage(d.gambar_produk),
            description: d.deskripsi || "",
            stock: Math.max(0, Math.floor(Number(d.stok_tersedia) || 0)),
            detailPage: SLUG_PAGE[d.slug] || ""
        };
    }

    function findById(id) {
        if (!id) return null;
        for (var i = 0; i < products.length; i++) {
            if (products[i].id === id) return products[i];
        }
        return null;
    }

    function findByName(name) {
        var key = normalize(name);
        if (!key) return null;
        for (var i = 0; i < products.length; i++) {
            if (normalize(products[i].name) === key) return products[i];
        }
        return null;
    }

    function findByPage(page) {
        return findById(PAGE_SLUG[fileName(page)]);
    }

    function isAvailable(product) {
        return !!product && product.status === "Active";
    }

    function imageOf(product) {
        return (product && product.image) || PLACEHOLDER;
    }

    // Memasang gambar produk; jika file gagal dimuat (hilang/rusak), diganti
    // placeholder netral SATU kali (tidak berulang jika placeholder juga gagal).
    function setImage(img, src) {
        if (!img) return;
        img.onerror = function () {
            img.onerror = null;
            if (fileName(img.getAttribute("src") || "") !== fileName(PLACEHOLDER)) img.src = PLACEHOLDER;
        };
        img.src = src || PLACEHOLDER;
    }

    function detailUrl(product) {
        return product.detailPage || ("detail.html?slug=" + encodeURIComponent(product.id));
    }

    function formatNumber(value) {
        return Number(value || 0).toLocaleString("id-ID");
    }

    function readList(key) {
        try {
            var list = JSON.parse(localStorage.getItem(key));
            return Array.isArray(list) ? list : [];
        } catch (e) {
            return [];
        }
    }

    function writeList(key, list) {
        try {
            localStorage.setItem(key, JSON.stringify(list));
        } catch (e) { /* abaikan */ }
    }

    function productOfItem(item) {
        return findById(item.productId) || findByName(item.name);
    }

    function stockOf(product) {
        return product ? product.stock : 0; // stok_tersedia dari backend
    }

    function canBuy(product) {
        return isAvailable(product) && stockOf(product) > 0;
    }

    function cartQtyOf(product) {
        var total = 0;
        readList("cart").forEach(function (item) {
            if (item && (item.productId === product.id || normalize(item.name) === normalize(product.name))) {
                total += Number(item.qty) || 0;
            }
        });
        return total;
    }

    /* ---------------- Akses API ---------------- */

    function apiMissing() {
        return Promise.resolve({ ok: false, status: 0, message: "Layanan katalog belum dimuat. Muat ulang halaman." });
    }

    function buildQuery(params) {
        var parts = [];
        Object.keys(params || {}).forEach(function (key) {
            var value = params[key];
            if (value === undefined || value === null || value === "") return;
            parts.push(encodeURIComponent(key) + "=" + encodeURIComponent(value));
        });
        return parts.length ? "?" + parts.join("&") : "";
    }

    // Ambil semua halaman hasil /api/produk (katalog UMKM kecil)
    function fetchAll(params) {
        if (!Api) return apiMissing();
        var items = [];
        function page(n) {
            var p = {};
            Object.keys(params || {}).forEach(function (k) { p[k] = params[k]; });
            p.page = n;
            p.per_page = PER_PAGE;
            return Api.get("/api/produk" + buildQuery(p)).then(function (res) {
                if (!res.ok) return res;
                var data = res.data || {};
                (data.items || []).forEach(function (d) { items.push(fromApi(d)); });
                var pages = (data.pagination && data.pagination.total_pages) || 0;
                if (n < pages && n < 50) return page(n + 1);
                return { ok: true, status: res.status, items: items };
            });
        }
        return page(1);
    }

    function fetchCategories() {
        if (!Api) return apiMissing();
        return Api.get("/api/kategori").then(function (res) {
            if (!res.ok) return res;
            var list = Array.isArray(res.data) ? res.data : (res.data && res.data.items) || [];
            return { ok: true, status: res.status, items: list };
        });
    }

    function fetchDetail(ref) {
        if (!Api) return apiMissing();
        var path = /^\d+$/.test(ref)
            ? "/api/produk/" + ref
            : "/api/produk/slug/" + encodeURIComponent(ref);
        return Api.get(path).then(function (res) {
            if (!res.ok) return res;
            return { ok: true, status: res.status, product: fromApi(res.data || {}) };
        });
    }

    /* ---------------- 1. Keranjang ---------------- */

    var CART_SYNC_KEY = "sweetiisCartSync"; // sessionStorage: catatan setelah muat ulang

    function syncCart() {
        var cartRaw = localStorage.getItem("cart");
        var parkedRaw = localStorage.getItem("cartUnavailable");
        var cart = readList("cart");
        var parked = readList("cartUnavailable");
        if (cart.length === 0 && parked.length === 0) return { changed: false, adjusted: [] };

        var active = [];
        var stillParked = [];
        var adjusted = [];

        function place(item) {
            if (!item) return;
            var product = productOfItem(item);
            if (product) { item.productId = product.id; item.produkId = product.produkId; }

            if (canBuy(product)) {
                item.name = product.name;
                item.price = product.price;
                item.image = imageOf(product);
                for (var i = 0; i < active.length; i++) {
                    if (active[i].productId === item.productId) {
                        active[i].qty = (Number(active[i].qty) || 0) + (Number(item.qty) || 0);
                        return;
                    }
                }
                active.push(item);
            } else {
                stillParked.push(item);
            }
        }

        cart.forEach(place);
        parked.forEach(place);

        active.forEach(function (item) {
            var stock = stockOf(findById(item.productId));
            if ((Number(item.qty) || 0) > stock) {
                item.qty = stock;
                adjusted.push(item.name + " (maks. " + stock + ")");
            }
        });

        var changed = false;
        if (JSON.stringify(active) !== cartRaw) { writeList("cart", active); changed = true; }
        if (stillParked.length === 0) {
            if (parkedRaw !== null) { localStorage.removeItem("cartUnavailable"); changed = true; }
        } else if (JSON.stringify(stillParked) !== parkedRaw) {
            writeList("cartUnavailable", stillParked);
            changed = true;
        }
        return { changed: changed, adjusted: adjusted };
    }

    // cart.html menggambar keranjang langsung saat dimuat. Jika data API
    // mengubah keranjang (harga/stok/status), halaman dimuat ulang sekali
    // agar subtotal dan total memakai data terbaru. Pengaman loop: tidak
    // memuat ulang dua kali untuk isi keranjang hasil sinkron yang sama.
    function afterCartSync(result) {
        var onCart = !!document.getElementById("cartItems");
        if (!onCart) return;
        if (result.changed) {
            var state = (localStorage.getItem("cart") || "") + "|" + (localStorage.getItem("cartUnavailable") || "");
            var lastState = null;
            try { lastState = (JSON.parse(sessionStorage.getItem(CART_SYNC_KEY) || "{}") || {}).state; } catch (e) { lastState = null; }
            if (state !== lastState) {
                try {
                    sessionStorage.setItem(CART_SYNC_KEY, JSON.stringify({ state: state, adjusted: result.adjusted }));
                } catch (e) { /* abaikan */ }
                location.reload();
                return;
            }
        }
        var note = null;
        try { note = JSON.parse(sessionStorage.getItem(CART_SYNC_KEY)); } catch (e) { note = null; }
        var adjusted = result.adjusted.concat(note && Array.isArray(note.adjusted) ? note.adjusted : []);
        if (adjusted.length) {
            showToast("Jumlah disesuaikan dengan stok", adjusted.join(", "), false, "error");
        }
        if (note && note.adjusted) {
            try { sessionStorage.setItem(CART_SYNC_KEY, JSON.stringify({ state: note.state })); } catch (e) { /* abaikan */ }
        }
    }

    function tagCartItem(product) {
        var cart = readList("cart");
        var changed = false;
        cart.forEach(function (item) {
            if (item && item.name === product.name && item.productId !== product.id) {
                item.productId = product.id;
                item.produkId = product.produkId;
                changed = true;
            }
        });
        if (changed) writeList("cart", cart);
    }

    /* ---------------- 2. addToCart ---------------- */

    var originalAddToCart = null;

    function addProductToCart(product) {
        if (!isAvailable(product)) {
            showToast("Produk tidak tersedia", "Maaf, produk ini sedang tidak tersedia.", false, "error");
            return;
        }
        var stock = stockOf(product);
        if (stock <= 0) {
            showToast(product.name, "Stok habis. Produk belum dapat dibeli.", false, "error");
            return;
        }
        var inCart = cartQtyOf(product);
        if (inCart + 1 > stock) {
            showToast(product.name, "Stok tersisa " + stock + " dan semuanya sudah ada di keranjang.", true, "error");
            return;
        }
        if (typeof originalAddToCart !== "function") return;
        try {
            sessionStorage.setItem(TOAST_KEY, JSON.stringify({ name: product.name, at: Date.now() }));
        } catch (e) { /* abaikan */ }
        // Nama, harga, dan gambar selalu dari backend
        originalAddToCart(product.name, product.price, imageOf(product));
        tagCartItem(product);
        markCartUnread();
    }

    function markCartUnread() {
        if (window.SweetiisCartBadge) window.SweetiisCartBadge.markUnread();
    }

    function notReadyToast() {
        if (loadState === "error") {
            showToast("Katalog tidak dapat dimuat", loadMessage || "Periksa koneksi lalu muat ulang halaman.", false, "error");
        } else {
            showToast("Katalog sedang dimuat", "Tunggu sebentar lalu coba lagi.", false, "error");
        }
    }

    function installAddToCart() {
        if (typeof window.addToCart !== "function" || window.addToCart.__catalogSynced) return;
        originalAddToCart = window.addToCart;

        // Tombol lama (onclick="addToCart('Nama', harga, 'gambar')"): harga di
        // HTML tidak pernah dipakai; produk dicari di data backend.
        var wrapped = function (name) {
            if (loadState !== "ready") return notReadyToast();
            var product = findByName(name);
            if (product) return addProductToCart(product);
            showToast("Produk tidak tersedia", "Maaf, produk ini sedang tidak tersedia.", false, "error");
        };
        wrapped.__catalogSynced = true;
        window.addToCart = wrapped;
    }

    function bindButton(button, product) {
        if (!button) return;
        button.removeAttribute("onclick");
        button.disabled = false;
        button.onclick = function (e) {
            if (e) e.preventDefault();
            addProductToCart(product);
        };
    }

    /* ---------------- 3. Kartu produk ---------------- */

    function buildCard(product) {
        var card = document.createElement("div");
        card.className = "product-card " + normalize(product.category);
        card.dataset.category = normalize(product.category);

        var link = document.createElement("a");
        link.href = detailUrl(product);
        var img = document.createElement("img");
        setImage(img, imageOf(product));
        img.alt = product.name;
        img.loading = "lazy";
        link.appendChild(img);

        var info = document.createElement("div");
        info.className = "product-info";
        var title = document.createElement("h3");
        title.textContent = product.name;
        var price = document.createElement("p");
        price.textContent = "Rp. " + formatNumber(product.price);
        var button = document.createElement("button");
        button.type = "button";
        button.textContent = "Add To Cart";
        if (stockOf(product) > 0) bindButton(button, product);
        else markSoldOut(button, "Habis");

        info.appendChild(title);
        info.appendChild(price);
        info.appendChild(button);
        card.appendChild(link);
        card.appendChild(info);
        return card;
    }

    function renderProductGrid(grid, items) {
        var fragment = document.createDocumentFragment();
        items.filter(isAvailable).forEach(function (product) {
            fragment.appendChild(buildCard(product));
        });
        grid.innerHTML = "";
        grid.appendChild(fragment);
    }

    // index.html: kartu best seller yang sudah ada diisi data backend
    function prepareExistingCards(cards) {
        cards.forEach(function (card) {
            var price = card.querySelector(".product-info p");
            if (price) price.style.visibility = "hidden"; // harga statis tidak ditampilkan
            var button = card.querySelector(".product-info button");
            if (button) button.setAttribute("aria-busy", "true");
        });
    }

    function syncExistingCards(cards) {
        cards.forEach(function (card) {
            var link = card.querySelector("a[href]");
            var title = card.querySelector("h3");
            var price = card.querySelector(".product-info p");
            var cardButton = card.querySelector(".product-info button");
            if (cardButton) cardButton.removeAttribute("aria-busy");

            if (loadState !== "ready") {
                if (price) { price.textContent = "Harga belum dapat dimuat"; price.style.visibility = ""; }
                return;
            }
            var product = (link && findByPage(link.getAttribute("href"))) ||
                          (title && findByName(title.textContent));
            if (!isAvailable(product)) {
                card.style.display = "none";
                return;
            }
            card.style.display = "";
            if (link) link.setAttribute("href", detailUrl(product));
            var img = card.querySelector("img");
            if (img) { setImage(img, imageOf(product)); img.alt = product.name; }
            if (title) title.textContent = product.name;
            if (price) { price.textContent = "Rp. " + formatNumber(product.price); price.style.visibility = ""; }
            if (stockOf(product) > 0) bindButton(cardButton, product);
            else markSoldOut(cardButton, "Habis");
        });
    }

    /* ---------------- 4. Halaman detail ---------------- */

    function setDetailBackground(section, src) {
        if (!section || !src) return;
        var style = document.getElementById("sw-detail-bg");
        if (!style) {
            style = document.createElement("style");
            style.id = "sw-detail-bg";
            document.head.appendChild(style);
        }
        section.classList.add("sw-detail-bg");
        style.textContent = ".product-detail.sw-detail-bg::before{background-image:url(" +
            JSON.stringify(src) + ") !important;}";
    }

    function markUnavailable(button, label) {
        if (!button) return;
        button.removeAttribute("onclick");
        button.onclick = null;
        button.disabled = true;
        button.textContent = label || "Tidak Tersedia";
        button.style.opacity = "0.6";
        button.style.cursor = "not-allowed";
    }

    function markSoldOut(button, label) {
        if (!button) return;
        button.removeAttribute("onclick");
        button.onclick = null;
        button.disabled = true;
        button.textContent = label;
        button.classList.add("sw-soldout");
        button.setAttribute("aria-label", "Stok habis");
    }

    // Referensi produk halaman ini: ?slug=, ?id= (angka = produk_id,
    // selain itu slug lama), atau nama file halaman detail lama.
    function detailRef() {
        var params = new URLSearchParams(location.search);
        var slug = (params.get("slug") || "").trim();
        var id = (params.get("id") || "").trim();
        if (slug) return { ref: slug, fromQuery: true };
        if (id) return { ref: id, fromQuery: true };
        var page = PAGE_SLUG[fileName(location.pathname)];
        return page ? { ref: page, fromQuery: false } : null;
    }

    function syncDetailPage() {
        var section = document.querySelector(".product-detail");
        var content = document.querySelector(".detail-content");
        if (!section || !content) return;

        var heading = content.querySelector("h1");
        var desc = content.querySelector("p");
        var button = content.querySelector("button");
        var tag = document.querySelector(".price-tag");
        var img = document.querySelector(".detail-image img");
        var buttonLabel = button ? button.textContent.trim() || "Add To Cart" : "";
        var info = detailRef();

        function notFound() {
            if (info && info.fromQuery || !info) {
                if (heading) heading.textContent = "Produk tidak ditemukan";
                if (desc) desc.textContent = "Produk ini tidak tersedia atau sudah tidak dijual.";
            }
            if (tag) tag.style.display = "none";
            markUnavailable(button);
        }

        if (!info) { notFound(); return; }

        // Selama memuat: harga statis disembunyikan, tombol beli nonaktif
        if (tag) tag.style.visibility = "hidden";
        if (button) {
            button.removeAttribute("onclick");
            button.onclick = null;
            button.disabled = true;
            button.setAttribute("aria-busy", "true");
            button.textContent = "Memuat...";
        }

        fetchDetail(info.ref).then(function (res) {
            if (button) { button.removeAttribute("aria-busy"); button.textContent = buttonLabel; }
            if (tag) tag.style.visibility = "";

            if (!res.ok) {
                if (res.status === 404) { notFound(); return; }
                if (tag) tag.style.display = "none";
                markUnavailable(button, "Gagal memuat");
                showToast("Produk gagal dimuat", res.message || "Periksa koneksi lalu muat ulang halaman.", false, "error");
                return;
            }

            var product = res.product;
            // Produk ini dipakai juga oleh addToCart (keranjang)
            if (!findById(product.id)) products.push(product);

            if (heading) heading.textContent = product.name;
            if (desc && product.description) desc.textContent = product.description;
            var src = imageOf(product);
            if (img) {
                var before = img.getAttribute("src") || "";
                if (product.image || !before) setImage(img, src);
                img.alt = product.name;
                // Latar blur bawaan CSS tetap dipakai kecuali gambar berbeda
                if (product.image && fileName(before) !== fileName(src)) setDetailBackground(section, src);
            }
            if (tag) { tag.textContent = "Rp." + formatNumber(product.price); tag.style.display = ""; }
            if (info.fromQuery || !product.detailPage) document.title = product.name + " - Sweetiis";

            if (!isAvailable(product)) markUnavailable(button);
            else if (stockOf(product) <= 0) markSoldOut(button, "Stok Habis");
            else bindButton(button, product);
        });
    }

    /* ---------------- 5. Item tidak tersedia di keranjang ---------------- */

    function removeUnavailable(index) {
        var parked = readList("cartUnavailable");
        if (index < 0 || index >= parked.length) return;
        parked.splice(index, 1);
        if (parked.length === 0) localStorage.removeItem("cartUnavailable");
        else writeList("cartUnavailable", parked);
        location.reload();
    }

    function buildUnavailableItem(item, index) {
        var row = document.createElement("div");
        row.className = "order-item order-item-unavailable";

        var img = document.createElement("img");
        setImage(img, safeImage(item.image) || PLACEHOLDER);
        img.alt = item.name || "Produk";

        var info = document.createElement("div");
        info.className = "item-info";
        var title = document.createElement("h4");
        title.textContent = item.name || "Produk";
        var badge = document.createElement("span");
        badge.className = "unavailable-badge";
        var product = productOfItem(item);
        badge.textContent = isAvailable(product) && stockOf(product) <= 0
            ? "Stok habis" : "Produk sudah tidak tersedia";
        var trash = document.createElement("i");
        trash.className = "fa-regular fa-trash-can trash-icon";
        trash.title = "Hapus dari keranjang";
        trash.setAttribute("role", "button");
        trash.setAttribute("aria-label", "Hapus " + (item.name || "produk") + " dari keranjang");
        trash.onclick = function () { removeUnavailable(index); };

        info.appendChild(title);
        info.appendChild(badge);
        info.appendChild(trash);

        var price = document.createElement("div");
        price.className = "item-price";
        price.textContent = "Tidak dihitung";

        row.appendChild(img);
        row.appendChild(info);
        row.appendChild(price);
        return row;
    }

    function renderUnavailable() {
        var container = document.getElementById("cartItems");
        if (!container) return;
        var old = container.querySelectorAll(".unavailable-note, .order-item-unavailable");
        Array.prototype.forEach.call(old, function (el) { el.parentNode.removeChild(el); });
        var parked = readList("cartUnavailable");
        if (parked.length === 0) return;

        var note = document.createElement("p");
        note.className = "unavailable-note";
        note.textContent = "Produk berikut sedang tidak tersedia dan tidak dihitung " +
                           "dalam subtotal maupun total pembayaran.";
        container.appendChild(note);
        parked.forEach(function (item, index) {
            if (item) container.appendChild(buildUnavailableItem(item, index));
        });
    }

    /* ---------------- 6. Toast ---------------- */

    var TOAST_KEY = "sweetiisCartToast"; // sessionStorage
    var TOAST_DURATION = 2800;
    var toastTimer = null;

    function showCartToast(name) {
        try { sessionStorage.removeItem(TOAST_KEY); } catch (e) { /* abaikan */ }
        showToast(name, "berhasil ditambahkan ke cart", !document.getElementById("cartItems"));
    }

    function showToast(title, message, withCartLink, type) {
        if (!document.body) return;

        var toast = document.getElementById("sw-cart-toast");
        if (!toast) {
            toast = document.createElement("div");
            toast.id = "sw-cart-toast";
            toast.className = "cart-toast";
            toast.setAttribute("role", "status");
            toast.setAttribute("aria-live", "polite");
            document.body.appendChild(toast);
        }
        toast.innerHTML = "";

        var icon = document.createElement("i");
        icon.className = (type === "error" ? "fa-solid fa-circle-exclamation" : "fa-solid fa-circle-check") +
            " cart-toast-icon";
        toast.setAttribute("role", type === "error" ? "alert" : "status");
        icon.setAttribute("aria-hidden", "true");
        var text = document.createElement("div");
        text.className = "cart-toast-text";
        var strong = document.createElement("strong");
        strong.textContent = title;
        text.appendChild(strong);
        if (message) {
            var span = document.createElement("span");
            span.textContent = message;
            text.appendChild(span);
        }
        toast.appendChild(icon);
        toast.appendChild(text);

        if (withCartLink) {
            var link = document.createElement("a");
            link.className = "cart-toast-link";
            link.href = "cart.html";
            link.textContent = "Lihat Cart";
            toast.appendChild(link);
        }

        toast.classList.remove("show");
        void toast.offsetWidth;
        toast.classList.add("show");

        clearTimeout(toastTimer);
        toastTimer = setTimeout(function () { toast.classList.remove("show"); }, TOAST_DURATION);
    }

    window.showCartToast = showCartToast;

    function showPendingToast() {
        var pending = null;
        try { pending = JSON.parse(sessionStorage.getItem(TOAST_KEY)); } catch (e) { pending = null; }
        if (!pending) return;
        if (pending.name && Date.now() - Number(pending.at) < 10000) showCartToast(pending.name);
        else try { sessionStorage.removeItem(TOAST_KEY); } catch (e) { /* abaikan */ }
    }

    function showQueuedToast() {
        if (window.SweetiisToast) return;
        var item = null;
        try {
            item = JSON.parse(sessionStorage.getItem("sweetiisToast"));
            sessionStorage.removeItem("sweetiisToast");
        } catch (e) { item = null; }
        if (item && item.title && Date.now() - Number(item.at) < 10000) {
            showToast(item.title, item.message, false, item.type);
        }
    }

    /* ---------------- 7. Batas jumlah di keranjang ---------------- */

    function installQtyGuard() {
        if (!document.getElementById("cartItems")) return;
        if (typeof window.increaseQty !== "function" || window.increaseQty.__stockGuard) return;
        var original = window.increaseQty;
        var guarded = function (index) {
            if (loadState !== "ready") return notReadyToast();
            var item = readList("cart")[index];
            var product = item && productOfItem(item);
            if (!product) {
                showToast(item ? item.name : "Produk", "Produk sedang tidak tersedia.", false, "error");
                return;
            }
            if ((Number(item.qty) || 0) + 1 > stockOf(product)) {
                showToast(product.name, "Jumlah maksimal " + stockOf(product) + " sesuai stok tersedia.", false, "error");
                return;
            }
            return original.call(this, index);
        };
        guarded.__stockGuard = true;
        window.increaseQty = guarded;
    }

    /* ---------------- API publik untuk halaman ---------------- */

    var readyPromise = null;

    function loadAll() {
        if (readyPromise) return readyPromise;
        readyPromise = fetchAll({ sort: "nama" }).then(function (res) {
            if (res.ok) {
                products = res.items;
                loadState = "ready";
            } else {
                loadState = "error";
                loadMessage = res.message || "Katalog tidak dapat dimuat.";
            }
            return res;
        });
        return readyPromise;
    }

    window.SweetiisShop = {
        ready: loadAll,
        state: function () { return loadState; },
        // params: q, kategori_id, harga_min, harga_max, tersedia, sort
        search: fetchAll,
        categories: fetchCategories,
        detail: fetchDetail,
        renderGrid: renderProductGrid,
        toast: showToast,
        // cart.html (Tahap 4): path gambar aman & daftar item tidak tersedia
        safeImage: safeImage,
        // Gambar netral & pemasang gambar dengan cadangan jika gagal dimuat
        placeholder: PLACEHOLDER,
        setImage: setImage,
        renderUnavailable: renderUnavailable
    };

    function cartSynced() {
        try { window.dispatchEvent(new CustomEvent("sweetiis:cart-synced")); } catch (e) { /* abaikan */ }
    }

    /* ---------------- Init ---------------- */

    function syncPage() {
        installAddToCart();
        showQueuedToast();
        showPendingToast();
        installQtyGuard();

        var bestSeller = document.querySelectorAll(".best-seller .product-card");
        if (bestSeller.length) prepareExistingCards(bestSeller);

        syncDetailPage();

        loadAll().then(function () {
            if (bestSeller.length) syncExistingCards(bestSeller);
            if (loadState === "ready") {
                afterCartSync(syncCart());
                renderUnavailable();
                cartSynced();
            } else if (document.getElementById("cartItems")) {
                showToast("Harga belum diperbarui", loadMessage, false, "error");
                renderUnavailable();
            }
        });
    }

    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", syncPage);
    } else {
        syncPage();
    }
})();
