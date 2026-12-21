/* =========================================================
   SWEETIIS - SINKRONISASI KATALOG (CUSTOMER)

   Halaman Customer membaca katalog yang sama dengan Admin
   (products-data.js -> localStorage "sweetiisProducts").

   - products.html : daftar produk dibangun dari katalog;
                     hanya produk berstatus Active yang tampil.
   - index.html    : kartu best seller diperbarui; produk Draft
                     atau terhapus disembunyikan.
   - Halaman detail: nama, gambar, deskripsi, dan harga terbaru;
                     produk Draft/terhapus tidak bisa dibeli.
   - detail.html   : halaman detail untuk produk baru dari Admin
                     (detail.html?id=<id produk>).
   - Keranjang     : nama, harga, dan gambar item mengikuti katalog,
                     sehingga subtotal & total memakai harga terbaru.
                     Item yang produknya Draft/terhapus TIDAK dihapus,
                     melainkan disimpan sementara di "cartUnavailable"
                     dan otomatis kembali jika produk aktif lagi.
                     Item tersebut tampil di keranjang sebagai
                     "tidak tersedia", tidak dihitung dalam total,
                     dan dapat dihapus oleh Customer.

   Wajib dimuat SETELAH products-data.js.
   Tidak mengubah layout, warna, maupun ukuran card.
========================================================= */

(function () {
    "use strict";

    var Catalog = window.SweetiisCatalog;
    if (!Catalog) return; // products-data.js belum dimuat -> HTML statis tetap dipakai

    var products = Catalog.load();
    var IMAGE_BASE = ""; // semua halaman Customer berada di root

    /* ---------------- Helpers ---------------- */

    function normalize(text) {
        return String(text || "").replace(/\s+/g, " ").trim().toLowerCase();
    }

    function fileName(path) {
        var clean = String(path || "").split("#")[0].split("?")[0];
        return decodeURIComponent(clean.substring(clean.lastIndexOf("/") + 1));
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
        var renamed = Catalog.renamedFrom && Catalog.renamedFrom(String(name).trim());
        return renamed ? findByName(renamed) : null;
    }

    function findByPage(page) {
        var key = fileName(page);
        if (!key) return null;
        for (var i = 0; i < products.length; i++) {
            if (products[i].detailPage === key) return products[i];
        }
        return null;
    }

    function isAvailable(product) {
        return !!product && product.status === "Active";
    }

    function imageOf(product) {
        return Catalog.resolveImage(product.image, IMAGE_BASE);
    }

    function detailUrl(product) {
        return product.detailPage || ("detail.html?id=" + encodeURIComponent(product.id));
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

    // Produk yang dimaksud sebuah item keranjang (id lebih diutamakan dari nama)
    function productOfItem(item) {
        return findById(item.productId) || findByName(item.name);
    }

    /* ---------------- Stok ---------------- */
    // Stok = field "stock" di katalog (sama dengan halaman Inventory Admin)

    function stockOf(product) {
        var n = Number(product && product.stock);
        return isFinite(n) && n > 0 ? Math.floor(n) : 0;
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

    /* ---------------- 1. Keranjang ---------------- */
    // Dijalankan segera agar cart.html menghitung subtotal dengan data terbaru.
    var stockAdjusted = []; // item yang jumlahnya dikurangi karena stok

    (function syncCart() {
        var cartRaw = localStorage.getItem("cart");
        var parkedRaw = localStorage.getItem("cartUnavailable");
        var cart = readList("cart");
        var parked = readList("cartUnavailable");
        if (cart.length === 0 && parked.length === 0) return;

        var active = [];
        var stillParked = [];

        function place(item) {
            if (!item) return;
            var product = productOfItem(item);
            if (product) item.productId = product.id;

            // Stok habis diperlakukan seperti tidak tersedia: disimpan
            // sementara dan kembali otomatis saat stok diisi Admin.
            if (canBuy(product)) {
                item.name = product.name;
                item.price = product.price;
                item.image = imageOf(product);

                // Gabungkan item untuk produk yang sama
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

        cart.forEach(function (item) { place(item); });
        parked.forEach(function (item) { place(item); });

        // Jumlah di keranjang tidak boleh melebihi stok
        active.forEach(function (item) {
            var stock = stockOf(findById(item.productId));
            if ((Number(item.qty) || 0) > stock) {
                item.qty = stock;
                stockAdjusted.push(item.name + " (maks. " + stock + ")");
            }
        });

        var newCart = JSON.stringify(active);
        var newParked = JSON.stringify(stillParked);
        if (newCart !== cartRaw) writeList("cart", active);
        if (stillParked.length === 0) {
            if (parkedRaw !== null) localStorage.removeItem("cartUnavailable");
        } else if (newParked !== parkedRaw) {
            writeList("cartUnavailable", stillParked);
        }
    })();

    // Tandai item keranjang dengan id produk (dipanggil setelah addToCart asli)
    function tagCartItem(product) {
        var cart = readList("cart");
        var changed = false;
        cart.forEach(function (item) {
            if (item && item.name === product.name && item.productId !== product.id) {
                item.productId = product.id;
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
        // Toast tertunda untuk halaman yang langsung pindah ke cart.html
        // (Beranda & halaman detail). Dihapus saat toast langsung tampil.
        try {
            sessionStorage.setItem(TOAST_KEY, JSON.stringify({ name: product.name, at: Date.now() }));
        } catch (e) { /* abaikan */ }
        // Nama, harga, dan gambar selalu dari katalog
        originalAddToCart(product.name, product.price, imageOf(product));
        tagCartItem(product);
        markCartUnread();
    }

    // Titik penanda di ikon keranjang navbar (cart-badge.js)
    function markCartUnread() {
        if (window.SweetiisCartBadge) window.SweetiisCartBadge.markUnread();
    }

    function cartTotalQty() {
        return readList("cart").reduce(function (sum, item) { return sum + (Number(item && item.qty) || 0); }, 0);
    }

    function installAddToCart() {
        if (typeof window.addToCart !== "function" || window.addToCart.__catalogSynced) return;
        originalAddToCart = window.addToCart;

        // Untuk tombol lama (onclick="addToCart('Nama', harga, 'gambar')")
        var wrapped = function (name, price, image) {
            var product = findByName(name);
            if (product) return addProductToCart(product);
            var before = cartTotalQty();
            var result = originalAddToCart.call(this, name, price, image);
            if (cartTotalQty() > before) markCartUnread();
            return result;
        };
        wrapped.__catalogSynced = true;
        window.addToCart = wrapped;
    }

    function bindButton(button, product) {
        if (!button) return;
        button.removeAttribute("onclick");
        button.onclick = function (e) {
            if (e) e.preventDefault();
            addProductToCart(product);
        };
    }

    /* ---------------- 3. Kartu produk ---------------- */

    function buildCard(product) {
        var card = document.createElement("div");
        card.className = "product-card " + normalize(product.category);
        card.dataset.category = normalize(product.category); // dipakai filter di products.html

        var link = document.createElement("a");
        link.href = detailUrl(product);
        var img = document.createElement("img");
        img.src = imageOf(product);
        img.alt = product.name;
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

    // products.html: seluruh daftar dibangun dari katalog (Active saja)
    function renderProductGrid(grid) {
        var fragment = document.createDocumentFragment();
        products.filter(isAvailable).forEach(function (product) {
            fragment.appendChild(buildCard(product));
        });
        grid.innerHTML = "";
        grid.appendChild(fragment);
    }

    // index.html: kartu yang sudah ada diperbarui atau disembunyikan
    function syncExistingCards(cards) {
        cards.forEach(function (card) {
            var link = card.querySelector("a[href]");
            var title = card.querySelector("h3");
            var product = (link && findByPage(link.getAttribute("href"))) ||
                          (title && findByName(title.textContent));
            if (!product) return;

            if (!isAvailable(product)) {
                card.style.display = "none";
                return;
            }
            card.style.display = "";
            if (link) link.setAttribute("href", detailUrl(product));
            var img = card.querySelector("img");
            if (img) { img.src = imageOf(product); img.alt = product.name; }
            if (title) title.textContent = product.name;
            var price = card.querySelector(".product-info p");
            if (price) price.textContent = "Rp. " + formatNumber(product.price);
            var cardButton = card.querySelector(".product-info button");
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

    function markUnavailable(button) {
        if (!button) return;
        button.removeAttribute("onclick");
        button.onclick = null;
        button.disabled = true;
        button.textContent = "Tidak Tersedia";
        button.style.opacity = "0.6";
        button.style.cursor = "not-allowed";
    }

    // Stok 0: tombol nonaktif dengan label Habis (produk tetap tampil)
    function markSoldOut(button, label) {
        if (!button) return;
        button.removeAttribute("onclick");
        button.onclick = null;
        button.disabled = true;
        button.textContent = label;
        button.classList.add("sw-soldout");
        button.setAttribute("aria-label", "Stok habis");
    }

    function syncDetailPage() {
        var section = document.querySelector(".product-detail");
        var content = document.querySelector(".detail-content");
        if (!section || !content) return;

        var params = new URLSearchParams(location.search);
        var heading = content.querySelector("h1");
        var product = findById(params.get("id")) ||
                      findByPage(location.pathname) ||
                      (heading && findByName(heading.textContent));
        var button = content.querySelector("button");
        var tag = document.querySelector(".price-tag");

        if (!product) {
            // Produk sudah dihapus dari katalog
            if (heading && params.get("id")) heading.textContent = "Produk tidak ditemukan";
            if (tag && params.get("id")) tag.style.display = "none";
            markUnavailable(button);
            return;
        }

        if (heading) heading.textContent = product.name;
        var desc = content.querySelector("p");
        if (desc && product.description) desc.textContent = product.description;
        var img = document.querySelector(".detail-image img");
        if (img) {
            var src = imageOf(product);
            if (src) img.src = src; // tanpa foto: gambar bawaan halaman tetap dipakai
            img.alt = product.name;
        }
        if (tag) { tag.textContent = "Rp." + formatNumber(product.price); tag.style.display = ""; }
        // Latar blur bawaan CSS tetap dipakai, kecuali gambar diganti Admin
        // atau produk baru (tidak punya halaman detail sendiri).
        var original = Catalog.defaults().filter(function (d) { return d.id === product.id; })[0];
        if (product.image && (!product.detailPage || !original || original.image !== product.image)) {
            setDetailBackground(section, imageOf(product));
        }
        if (params.get("id") || !product.detailPage) document.title = product.name + " - Sweetiis";

        if (!isAvailable(product)) markUnavailable(button);
        else if (stockOf(product) <= 0) markSoldOut(button, "Stok Habis");
        else bindButton(button, product);
    }

    /* ---------------- 5. Item tidak tersedia di keranjang ---------------- */
    // Item di "cartUnavailable" ditampilkan di bawah daftar keranjang dengan
    // tanda "tidak tersedia". Item ini TIDAK masuk subtotal/total (cart.html
    // hanya menghitung "cart"), dan Customer bisa menghapusnya sendiri.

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
        img.src = item.image || "images/logo sweetii.png";
        img.alt = item.name || "Produk";

        var info = document.createElement("div");
        info.className = "item-info";
        var title = document.createElement("h4");
        title.textContent = item.name || "Produk";
        var badge = document.createElement("span");
        badge.className = "unavailable-badge";
        // Produk aktif dengan stok 0 -> "Stok habis"; Draft/terhapus -> tidak tersedia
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

    /* ---------------- 6. Toast "berhasil ditambahkan" ---------------- */
    // Pengganti alert browser: muncul sebentar, hilang otomatis,
    // tidak perlu menekan OK, dan tidak menghalangi tombol lain.

    var TOAST_KEY = "sweetiisCartToast"; // sessionStorage
    var TOAST_DURATION = 2800;
    var toastTimer = null;

    function showCartToast(name) {
        try { sessionStorage.removeItem(TOAST_KEY); } catch (e) { /* abaikan */ }
        showToast(name, "berhasil ditambahkan ke cart", !document.getElementById("cartItems"));
    }

    // Toast umum dengan tampilan yang sama (dipakai juga untuk "Login berhasil")
    // type: "error" untuk pesan gagal (ikon peringatan)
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

        // Di luar halaman Cart, beri pintasan ke Cart
        if (withCartLink) {
            var link = document.createElement("a");
            link.className = "cart-toast-link";
            link.href = "cart.html";
            link.textContent = "Lihat Cart";
            toast.appendChild(link);
        }

        // Mulai ulang animasi jika toast masih tampil (klik beruntun)
        toast.classList.remove("show");
        void toast.offsetWidth;
        toast.classList.add("show");

        clearTimeout(toastTimer);
        toastTimer = setTimeout(function () { toast.classList.remove("show"); }, TOAST_DURATION);
    }

    window.showCartToast = showCartToast;

    // Toast yang tertunda dari halaman sebelumnya (maks. 10 detik)
    function showPendingToast() {
        var pending = null;
        try { pending = JSON.parse(sessionStorage.getItem(TOAST_KEY)); } catch (e) { pending = null; }
        if (!pending) return;
        if (pending.name && Date.now() - Number(pending.at) < 10000) showCartToast(pending.name);
        else try { sessionStorage.removeItem(TOAST_KEY); } catch (e) { /* abaikan */ }
    }

    // Toast antrean umum dari toast.js (mis. "Login berhasil" setelah redirect).
    // Halaman Customer tidak memuat toast.js, jadi dibaca langsung di sini.
    function showQueuedToast() {
        if (window.SweetiisToast) return; // toast.js sudah menanganinya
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
    // Tombol + di cart.html tidak boleh melebihi stok produk.
    function installQtyGuard() {
        if (!document.getElementById("cartItems")) return;
        if (typeof window.increaseQty !== "function" || window.increaseQty.__stockGuard) return;
        var original = window.increaseQty;
        var guarded = function (index) {
            var item = readList("cart")[index];
            var product = item && productOfItem(item);
            if (product && (Number(item.qty) || 0) + 1 > stockOf(product)) {
                showToast(product.name, "Jumlah maksimal " + stockOf(product) + " sesuai stok tersedia.", false, "error");
                return;
            }
            return original.call(this, index);
        };
        guarded.__stockGuard = true;
        window.increaseQty = guarded;
    }

    function notifyStockAdjusted() {
        if (stockAdjusted.length && document.getElementById("cartItems")) {
            showToast("Jumlah disesuaikan dengan stok", stockAdjusted.join(", "), false, "error");
        }
    }

    /* ---------------- Init ---------------- */

    function syncPage() {
        installAddToCart();

        var grid = document.querySelector(".product-grid");
        if (grid) renderProductGrid(grid);

        var bestSeller = document.querySelectorAll(".best-seller .product-card");
        if (bestSeller.length) syncExistingCards(bestSeller);

        syncDetailPage();
        renderUnavailable();
        showQueuedToast();
        showPendingToast();
        installQtyGuard();
        notifyStockAdjusted();
    }

    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", syncPage);
    } else {
        syncPage();
    }
})();
