/* =========================================================
   SWEETIIS - PENANDA PRODUK BARU DI IKON KERANJANG (NAVBAR)

   Titik kecil pada ikon keranjang setelah produk berhasil
   ditambahkan (dipanggil price-sync.js) dan belum dilihat.
   Hilang saat ikon keranjang diklik atau halaman Cart dibuka.

   Hanya menyimpan penanda "sweetiisCartUnread" di localStorage
   (seperti keranjang "cart"), sehingga konsisten di semua halaman
   dan tab. Isi keranjang tidak pernah diubah oleh file ini.

   API: SweetiisCartBadge.markUnread(), SweetiisCartBadge.markRead()
========================================================= */

(function (global) {
    "use strict";

    var KEY = "sweetiisCartUnread";

    function onCartPage() {
        return /(^|\/)cart\.html$/i.test(location.pathname);
    }

    function isUnread() {
        try { return localStorage.getItem(KEY) === "1"; } catch (e) { return false; }
    }

    function cartLinks() {
        return document.querySelectorAll('nav .icons a[href="cart.html"]');
    }

    function render() {
        var unread = isUnread() && !onCartPage();
        Array.prototype.forEach.call(cartLinks(), function (link) {
            link.classList.toggle("has-cart-dot", unread);
            link.setAttribute("aria-label", unread ? "Keranjang, ada produk baru" : "Keranjang");
        });
    }

    function set(unread) {
        try {
            if (unread) localStorage.setItem(KEY, "1");
            else localStorage.removeItem(KEY);
        } catch (e) { /* tanpa penyimpanan: penanda tidak dipakai */ }
        render();
    }

    // Di halaman Cart produk baru langsung terlihat
    function markUnread() {
        if (!onCartPage()) set(true);
    }

    function markRead() {
        set(false);
    }

    if (onCartPage()) markRead();
    else render();

    // Klik ikon: penanda hilang, lalu tautan membuka cart.html seperti biasa
    document.addEventListener("click", function (e) {
        var link = e.target.closest && e.target.closest('nav .icons a[href="cart.html"]');
        if (link) markRead();
    });

    // Tab lain menambah produk / membuka Cart
    global.addEventListener("storage", function (e) {
        if (e.key === KEY || e.key === null) render();
    });

    // Dibuka lagi lewat tombol Back
    global.addEventListener("pageshow", function (e) {
        if (e.persisted) render();
    });

    global.SweetiisCartBadge = { markUnread: markUnread, markRead: markRead };
})(window);
