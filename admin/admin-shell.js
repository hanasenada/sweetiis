/* =========================================================
   SWEETIIS ADMIN - KERANGKA HALAMAN (SIDEBAR + TOPBAR)

   Satu sumber untuk sidebar & topbar semua halaman Admin agar
   ukuran logo, urutan menu, dan jarak selalu sama.

   Pemakaian di HTML:
     <body class="db-body" data-admin-page="orders" data-admin-title="Orders & Payments">
       <aside class="db-sidebar" id="dbSidebar"></aside>
       <div class="db-overlay" id="dbOverlay"></div>
       <div class="db-main">
         <header class="db-topbar" id="dbTopbar"></header>
         ...
     <script src="admin-shell.js"></script>   (sebelum script halaman)

   Juga menyediakan helper bersama: window.SweetiisAdmin
========================================================= */

(function (global) {
    "use strict";

    var ICONS = {
        dashboard: '<rect x="3" y="3" width="7" height="9" rx="1"/><rect x="14" y="3" width="7" height="5" rx="1"/><rect x="14" y="12" width="7" height="9" rx="1"/><rect x="3" y="16" width="7" height="5" rx="1"/>',
        orders: '<path d="M6 2 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4Z"/><path d="M3 6h18"/><path d="M16 10a4 4 0 0 1-8 0"/>',
        products: '<rect x="2" y="3" width="20" height="5" rx="1"/><path d="M4 8v11a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8"/><path d="M10 12h4"/>',
        inventory: '<path d="M22 8.35V20a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V8.35A2 2 0 0 1 3.26 6.5l8-3.2a2 2 0 0 1 1.48 0l8 3.2A2 2 0 0 1 22 8.35Z"/><path d="M6 18h12"/><path d="M6 14h12"/><rect x="6" y="10" width="12" height="12"/>',
        reports: '<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M8 17v-4"/><path d="M12 17V7"/><path d="M16 17v-7"/>',
        shipping: '<path d="M14 18V6a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v11a1 1 0 0 0 1 1h2"/><path d="M15 18H9"/><path d="M19 18h2a1 1 0 0 0 1-1v-3.65a1 1 0 0 0-.22-.62l-3.48-4.35A1 1 0 0 0 17.52 8H14"/><circle cx="17" cy="18" r="2"/><circle cx="7" cy="18" r="2"/>',
        website: '<circle cx="12" cy="12" r="10"/><line x1="2" y1="12" x2="22" y2="12"/><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/>',
        logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" y1="12" x2="9" y2="12"/>',
        key: '<circle cx="7.5" cy="15.5" r="4.5"/><path d="m10.7 12.3 9.8-9.8"/><path d="m17 6 3 3"/><path d="m15 8 2 2"/>',
        menu: '<line x1="3" y1="6" x2="21" y2="6"/><line x1="3" y1="12" x2="21" y2="12"/><line x1="3" y1="18" x2="21" y2="18"/>'
    };

    // Urutan menu sesuai kebutuhan Admin Sweetiis
    var NAV = [
        { key: "dashboard", href: "index.html", label: "Dashboard" },
        { key: "orders", href: "orders.html", label: "Orders & Payments" },
        { key: "products", href: "products.html", label: "Products" },
        { key: "inventory", href: "inventory.html", label: "Manage Inventory" },
        { key: "shipping", href: "shipping.html", label: "Ongkir" },
        { key: "reports", href: "reports.html", label: "Reports" }
    ];

    function icon(name, extraClass) {
        return '<svg class="db-icon' + (extraClass ? " " + extraClass : "") +
               '" viewBox="0 0 24 24" aria-hidden="true">' + ICONS[name] + "</svg>";
    }

    /* ---------------- Helper bersama ---------------- */

    function escapeHtml(text) {
        return String(text == null ? "" : text)
            .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
            .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
    }

    function formatRupiah(value) {
        return "Rp " + Number(value || 0).toLocaleString("id-ID");
    }

    function formatNumber(value) {
        return Number(value || 0).toLocaleString("id-ID");
    }

    var MONTHS = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"];

    function pad(n) { return (n < 10 ? "0" : "") + n; }

    function formatDate(iso) {
        var d = new Date(iso);
        if (isNaN(d)) return "-";
        return d.getDate() + " " + MONTHS[d.getMonth()] + " " + d.getFullYear();
    }

    function formatDateTime(iso) {
        var d = new Date(iso);
        if (isNaN(d)) return "-";
        return formatDate(iso) + ", " + pad(d.getHours()) + "." + pad(d.getMinutes());
    }

    // Tanggal lokal "YYYY-MM-DD" (untuk filter tanggal)
    function dateKey(iso) {
        var d = new Date(iso);
        if (isNaN(d)) return "";
        return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate());
    }

    // variant: ok | warn | danger | info | muted | maroon
    function badge(label, variant) {
        return '<span class="ad-badge is-' + (variant || "muted") + '">' + escapeHtml(label) + "</span>";
    }

    var ORDER_VARIANT = { "Waiting Payment": "warn", "Processing": "info", "Shipped": "maroon", "Completed": "ok", "Cancelled": "muted" };
    var PAYMENT_VARIANT = { "Pending": "warn", "Verified": "ok", "Rejected": "danger" };
    var STOCK_VARIANT = { ok: "ok", low: "warn", out: "danger" };
    var RECEIPT_VARIANT = { "Pending": "warn", "Approved": "ok", "Rejected": "danger" };

    function orderBadge(status) {
        var Store = global.SweetiisStore;
        return badge(Store ? (Store.ORDER_STATUS[status] || status) : status, ORDER_VARIANT[status]);
    }

    // orderStatus opsional: pesanan dibatalkan sebelum pembayaran dicek
    // tidak lagi ditampilkan sebagai "Menunggu Verifikasi".
    function paymentBadge(status, orderStatus) {
        var Store = global.SweetiisStore;
        if (orderStatus === "Cancelled" && status === "Pending") return badge("Tidak diproses", "muted");
        return badge(Store ? (Store.PAYMENT_STATUS[status] || status) : status, PAYMENT_VARIANT[status]);
    }

    // Status bukti penerimaan barang
    function receiptBadge(status, prefix) {
        return badge((prefix || "") + (global.SweetiisStore.RECEIPT_STATUS[status] || status), RECEIPT_VARIANT[status]);
    }

    function stockBadge(stock) {
        var Store = global.SweetiisStore;
        var st = Store.stockStatus(stock);
        return badge(st.label, STOCK_VARIANT[st.key]);
    }

    function toast(title, message, type) {
        if (global.SweetiisToast) global.SweetiisToast.show(title, message, type);
        else alert(title + (message ? "\n" + message : ""));
    }

    // Unduh data sebagai CSV (dibuka dengan Excel / Google Sheets)
    function downloadCsv(filename, rows) {
        var csv = rows.map(function (row) {
            return row.map(function (cell) {
                var text = String(cell == null ? "" : cell);
                return /[",;\n\r]/.test(text) ? '"' + text.replace(/"/g, '""') + '"' : text;
            }).join(",");
        }).join("\r\n");
        var blob = new Blob(["﻿" + csv], { type: "text/csv;charset=utf-8" });
        var link = document.createElement("a");
        link.href = URL.createObjectURL(blob);
        link.download = filename;
        document.body.appendChild(link);
        link.click();
        setTimeout(function () { URL.revokeObjectURL(link.href); link.remove(); }, 0);
    }

    // Modal (memakai komponen .pr-modal dari products.css)
    var lastFocused = null;

    function openModal(modal, focusEl) {
        lastFocused = document.activeElement;
        modal.hidden = false;
        document.body.style.overflow = "hidden";
        if (focusEl) setTimeout(function () { focusEl.focus(); }, 0);
    }

    function closeModal(modal) {
        modal.hidden = true;
        document.body.style.overflow = "";
        if (lastFocused && document.body.contains(lastFocused)) lastFocused.focus();
    }

    function bindModal(modal) {
        modal.addEventListener("click", function (e) {
            if (e.target.closest("[data-close]")) closeModal(modal);
        });
        document.addEventListener("keydown", function (e) {
            if (e.key === "Escape" && !modal.hidden) closeModal(modal);
        });
    }

    /* ---------------- Grafik penjualan ---------------- */

    function startOfDay(d) { return new Date(d.getFullYear(), d.getMonth(), d.getDate()); }

    // Pendapatan per periode dari pesanan terverifikasi (tidak dibatalkan).
    // mode "day": satu batang per hari antara from..to;
    // mode "month": satu batang per bulan antara from..to.
    function salesSeries(orders, mode, from, to) {
        var Store = global.SweetiisStore;
        var points = [], index = {};
        var cursor = startOfDay(from), end = startOfDay(to);
        if (mode === "month") { cursor = new Date(from.getFullYear(), from.getMonth(), 1); end = new Date(to.getFullYear(), to.getMonth(), 1); }
        while (cursor <= end && points.length < 400) {
            var key = mode === "month"
                ? cursor.getFullYear() + "-" + pad(cursor.getMonth() + 1)
                : dateKey(cursor.toISOString());
            var label = mode === "month"
                ? MONTHS[cursor.getMonth()] + " " + String(cursor.getFullYear()).slice(2)
                : cursor.getDate() + " " + MONTHS[cursor.getMonth()];
            index[key] = points.length;
            points.push({ key: key, label: label, value: 0, orders: 0 });
            cursor = mode === "month"
                ? new Date(cursor.getFullYear(), cursor.getMonth() + 1, 1)
                : new Date(cursor.getFullYear(), cursor.getMonth(), cursor.getDate() + 1);
        }
        orders.forEach(function (o) {
            if (!Store.isRevenue(o)) return;
            var day = dateKey(o.createdAt);
            var key = mode === "month" ? day.slice(0, 7) : day;
            if (index[key] === undefined) return;
            points[index[key]].value += Number(o.total) || 0;
            points[index[key]].orders++;
        });
        return points;
    }

    function shortRupiah(v) {
        if (v >= 1000000) return "Rp" + (v / 1000000).toLocaleString("id-ID", { maximumFractionDigits: 1 }) + "jt";
        if (v >= 1000) return "Rp" + Math.round(v / 1000) + "rb";
        return "Rp" + v;
    }

    function renderBarChart(el, points) {
        var max = points.reduce(function (m, p) { return Math.max(m, p.value); }, 0);
        // Label sumbu-x dijarangkan jika batang banyak
        var every = Math.ceil(points.length / 12);
        el.innerHTML =
            '<div class="ad-chart" role="img" aria-label="Grafik pendapatan">' + points.map(function (p) {
                var h = max ? Math.max(2, Math.round(p.value / max * 100)) : 0;
                return '<div class="ad-chart-col" title="' + escapeHtml(p.label + ": " + formatRupiah(p.value) + " (" + p.orders + " pesanan)") + '">' +
                       (p.value ? '<span class="ad-chart-value">' + shortRupiah(p.value) + "</span>" : "") +
                       '<div class="ad-chart-bar' + (p.value ? " has-value" : "") + '" style="height:' + h + '%"></div></div>';
            }).join("") + "</div>" +
            '<div class="ad-chart-labels" aria-hidden="true">' + points.map(function (p, i) {
                return "<span>" + (i % every === 0 ? escapeHtml(p.label) : "") + "</span>";
            }).join("") + "</div>";
    }

    /* ---------------- Sidebar & topbar ---------------- */

    function pendingCount() {
        var Store = global.SweetiisStore;
        if (!Store) return 0;
        return Store.listOrders().filter(function (o) {
            return (o.status === "Waiting Payment" && o.payment && o.payment.status === "Pending") ||
                   (o.receipts || []).some(function (r) { return r.status === "Pending"; });
        }).length;
    }

    function renderSidebar(sidebar, page) {
        var pending = pendingCount();
        var links = NAV.map(function (item) {
            var active = item.key === page;
            var count = item.key === "orders" && pending > 0
                ? '<span class="db-nav-count" title="Pembayaran atau bukti penerimaan menunggu verifikasi">' + pending + "</span>" : "";
            return '<a href="' + item.href + '"' + (active ? ' class="active" aria-current="page"' : "") + ">" +
                   icon(item.key) + "<span>" + escapeHtml(item.label) + "</span>" + count + "</a>";
        }).join("");

        sidebar.setAttribute("aria-label", "Menu Admin");
        sidebar.innerHTML =
            '<a href="index.html" class="db-logo"><img src="../images/logo sweetii.png" alt="Sweetiis"></a>' +
            '<div class="db-profile">' +
                '<img src="../images/person-circle 2.png" alt="">' +
                "<div>" +
                    '<span class="db-profile-name">Hallo, Hana!</span>' +
                    '<span class="db-profile-role">Admin Manager</span>' +
                    '<a href="password.html" class="db-profile-link' + (page === "password" ? " is-active" : "") + '">' +
                        icon("key") + "Ubah Password</a>" +
                "</div>" +
            "</div>" +
            '<nav class="db-nav" aria-label="Admin menu">' + links + "</nav>" +
            '<div class="db-sidebar-bottom">' +
                '<a href="../index.html">' + icon("website") + "<span>Back to Website</span></a>" +
                '<a href="../signin.html">' + icon("logout") + "<span>Logout</span></a>" +
            "</div>";
    }

    function renderTopbar(topbar, title) {
        var today = new Date();
        topbar.innerHTML =
            '<button type="button" class="db-icon-btn db-menu-toggle" id="dbMenuToggle" aria-label="Buka menu" ' +
                'aria-controls="dbSidebar" aria-expanded="false">' + icon("menu") + "</button>" +
            '<p class="db-topbar-title">' + escapeHtml(title || "") + "</p>" +
            '<p class="db-topbar-date">' + escapeHtml(formatDate(today.toISOString())) + "</p>";
    }

    // Sidebar geser di layar <= 768px
    function bindMobileMenu() {
        var body = document.body;
        var toggle = document.getElementById("dbMenuToggle");
        var overlay = document.getElementById("dbOverlay");
        if (!toggle || !overlay) return;

        function setOpen(open) {
            body.classList.toggle("db-nav-open", open);
            toggle.setAttribute("aria-expanded", open ? "true" : "false");
        }

        toggle.addEventListener("click", function () { setOpen(!body.classList.contains("db-nav-open")); });
        overlay.addEventListener("click", function () { setOpen(false); });
        document.addEventListener("keydown", function (e) { if (e.key === "Escape") setOpen(false); });
        window.addEventListener("resize", function () { if (window.innerWidth > 768) setOpen(false); });
    }

    function init() {
        var body = document.body;
        var page = body.getAttribute("data-admin-page") || "";
        var sidebar = document.getElementById("dbSidebar");
        var topbar = document.getElementById("dbTopbar");
        if (sidebar) renderSidebar(sidebar, page);
        if (topbar) renderTopbar(topbar, body.getAttribute("data-admin-title") || document.title);
        bindMobileMenu();
    }

    global.SweetiisAdmin = {
        icon: icon,
        escapeHtml: escapeHtml,
        formatRupiah: formatRupiah,
        formatNumber: formatNumber,
        formatDate: formatDate,
        formatDateTime: formatDateTime,
        dateKey: dateKey,
        badge: badge,
        orderBadge: orderBadge,
        paymentBadge: paymentBadge,
        receiptBadge: receiptBadge,
        stockBadge: stockBadge,
        toast: toast,
        downloadCsv: downloadCsv,
        openModal: openModal,
        closeModal: closeModal,
        bindModal: bindModal,
        salesSeries: salesSeries,
        renderBarChart: renderBarChart,
        refreshSidebar: function () {
            var sidebar = document.getElementById("dbSidebar");
            if (sidebar) renderSidebar(sidebar, document.body.getAttribute("data-admin-page") || "");
        }
    };

    init();
})(window);
