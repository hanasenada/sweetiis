/* =========================================================
   SWEETIIS - TOAST NOTIFICATION (UMUM)

   Pengganti alert browser untuk halaman login & Admin.
   Tampilannya sama dengan toast Add to Cart (price-sync.js):
   kotak maroon di kanan bawah, Poppins, hilang otomatis.

   CSS disertakan di sini agar juga tampil di halaman Admin
   yang tidak memakai style.css.

   API:
     SweetiisToast.show(title, message, type)   type: "success" | "error"
     SweetiisToast.queue(title, message, type)  tampil di halaman berikutnya
                                                (setelah redirect)
   Toast antrean disimpan di sessionStorage "sweetiisToast" dan
   otomatis ditampilkan oleh toast.js atau price-sync.js.
========================================================= */

(function (global) {
    "use strict";

    var QUEUE_KEY = "sweetiisToast";
    var DURATION = 2800;
    var MAX_AGE = 10000;
    var timer = null;

    var CSS =
        ".sw-toast{position:fixed;right:24px;bottom:24px;z-index:9999;display:flex;align-items:center;gap:12px;" +
        "max-width:380px;padding:14px 18px;background:#8D2E43;color:#fff;border-radius:12px;" +
        "box-shadow:0 8px 24px rgba(0,0,0,.18);font-family:'Poppins',sans-serif;font-size:14px;" +
        "opacity:0;visibility:hidden;pointer-events:none;transform:translateY(16px);" +
        "transition:opacity .25s ease,transform .25s ease,visibility .25s;}" +
        ".sw-toast.show{opacity:1;visibility:visible;pointer-events:auto;transform:translateY(0);}" +
        ".sw-toast-icon{flex:none;width:22px;height:22px;color:#F3E3E8;}" +
        ".sw-toast-text{display:flex;flex-direction:column;line-height:1.35;}" +
        ".sw-toast-text strong{font-weight:600;}" +
        "@media (max-width:600px){.sw-toast{left:16px;right:16px;bottom:16px;max-width:none;}}";

    var ICONS = {
        success: '<svg class="sw-toast-icon" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="11" fill="currentColor"/>' +
                 '<path d="M7 12.5l3.2 3.2L17 9" fill="none" stroke="#8D2E43" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>',
        error:   '<svg class="sw-toast-icon" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="11" fill="currentColor"/>' +
                 '<path d="M12 6.5v7" stroke="#8D2E43" stroke-width="2.4" stroke-linecap="round"/><circle cx="12" cy="17.3" r="1.4" fill="#8D2E43"/></svg>'
    };

    function injectStyle() {
        if (document.getElementById("sw-toast-style")) return;
        var style = document.createElement("style");
        style.id = "sw-toast-style";
        style.textContent = CSS;
        (document.head || document.documentElement).appendChild(style);
    }

    function show(title, message, type) {
        if (!document.body) return;
        injectStyle();

        var toast = document.getElementById("sw-toast");
        if (!toast) {
            toast = document.createElement("div");
            toast.id = "sw-toast";
            toast.className = "sw-toast";
            toast.setAttribute("aria-live", "polite");
            document.body.appendChild(toast);
        }
        var isError = type === "error";
        toast.setAttribute("role", isError ? "alert" : "status");
        toast.setAttribute("data-type", isError ? "error" : "success");
        toast.innerHTML = ICONS[isError ? "error" : "success"];

        var text = document.createElement("div");
        text.className = "sw-toast-text";
        var strong = document.createElement("strong");
        strong.textContent = title || "";
        text.appendChild(strong);
        if (message) {
            var span = document.createElement("span");
            span.textContent = message;
            text.appendChild(span);
        }
        toast.appendChild(text);

        toast.classList.remove("show");
        void toast.offsetWidth; // mulai ulang animasi
        toast.classList.add("show");

        clearTimeout(timer);
        timer = setTimeout(function () { toast.classList.remove("show"); }, DURATION);
    }

    function queue(title, message, type) {
        try {
            sessionStorage.setItem(QUEUE_KEY, JSON.stringify({
                title: title, message: message || "", type: type || "success", at: Date.now()
            }));
        } catch (e) { /* abaikan */ }
    }

    // Ambil toast antrean (sekali pakai); dipakai juga oleh price-sync.js
    function takeQueued() {
        var item = null;
        try {
            item = JSON.parse(sessionStorage.getItem(QUEUE_KEY));
            sessionStorage.removeItem(QUEUE_KEY);
        } catch (e) { item = null; }
        if (!item || !item.title || Date.now() - Number(item.at) > MAX_AGE) return null;
        return item;
    }

    function showQueued() {
        var item = takeQueued();
        if (item) show(item.title, item.message, item.type);
    }

    global.SweetiisToast = { show: show, queue: queue, takeQueued: takeQueued, QUEUE_KEY: QUEUE_KEY };

    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", showQueued);
    else showQueued();
})(window);
