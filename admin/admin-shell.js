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

   Tahap 6: tidak lagi memakai sweetiis-store.js / products-data.js.
   - Nama Admin dari session server (SweetiisAdminAuth).
   - Angka antrean di menu dari GET /api/admin/pesanan/ringkasan.
   - Helper bersama (window.SweetiisAdmin): pembuat elemen DOM aman
     (el: teks selalu lewat textContent), format, label status, badge,
     grafik, modal, toast, CSV.
========================================================= */

(function (global) {
    "use strict";

    var Api = global.SweetiisApi;

    var ICONS = {
        dashboard: '<rect x="3" y="3" width="7" height="9" rx="1"/><rect x="14" y="3" width="7" height="5" rx="1"/><rect x="14" y="12" width="7" height="9" rx="1"/><rect x="3" y="16" width="7" height="5" rx="1"/>',
        orders: '<path d="M6 2 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4Z"/><path d="M3 6h18"/><path d="M16 10a4 4 0 0 1-8 0"/>',
        shipping: '<path d="M1 3h15v13H1z"/><path d="M16 8h4l3 3v5h-7z"/><circle cx="5.5" cy="18.5" r="2.5"/><circle cx="18.5" cy="18.5" r="2.5"/>',
        products: '<rect x="2" y="3" width="20" height="5" rx="1"/><path d="M4 8v11a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8"/><path d="M10 12h4"/>',
        inventory: '<path d="M22 8.35V20a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V8.35A2 2 0 0 1 3.26 6.5l8-3.2a2 2 0 0 1 1.48 0l8 3.2A2 2 0 0 1 22 8.35Z"/><path d="M6 18h12"/><path d="M6 14h12"/><rect x="6" y="10" width="12" height="12"/>',
        tariffs: '<path d="M20.59 13.41 13.42 20.58a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82Z"/><line x1="7" y1="7" x2="7.01" y2="7"/>',
        reports: '<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M8 17v-4"/><path d="M12 17V7"/><path d="M16 17v-7"/>',
        shipping: '<path d="M14 18V6a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v11a1 1 0 0 0 1 1h2"/><path d="M15 18H9"/><path d="M19 18h2a1 1 0 0 0 1-1v-3.65a1 1 0 0 0-.22-.62l-3.48-4.35A1 1 0 0 0 17.52 8H14"/><circle cx="17" cy="18" r="2"/><circle cx="7" cy="18" r="2"/>',
        website: '<circle cx="12" cy="12" r="10"/><line x1="2" y1="12" x2="22" y2="12"/><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/>',
        logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" y1="12" x2="9" y2="12"/>',
        key: '<circle cx="7.5" cy="15.5" r="4.5"/><path d="m10.7 12.3 9.8-9.8"/><path d="m17 6 3 3"/><path d="m15 8 2 2"/>',
        menu: '<line x1="3" y1="6" x2="21" y2="6"/><line x1="3" y1="12" x2="21" y2="12"/><line x1="3" y1="18" x2="21" y2="18"/>'
    };

    // Urutan menu sesuai alur kerja Admin Sweetiis
    var NAV = [
        { key: "dashboard", href: "index.html", label: "Dashboard" },
        { key: "orders", href: "orders.html", label: "Orders & Payments" },
        { key: "shipping", href: "shipping.html", label: "Pengiriman" },
        { key: "products", href: "products.html", label: "Products" },
        { key: "inventory", href: "inventory.html", label: "Manage Inventory" },
        { key: "tariffs", href: "tariffs.html", label: "Tarif Pengiriman" },
        { key: "reports", href: "reports.html", label: "Reports" }
    ];

    // Ikon SVG statis (bukan data dari server)
    function icon(name, extraClass) {
        return '<svg class="db-icon' + (extraClass ? " " + extraClass : "") +
               '" viewBox="0 0 24 24" aria-hidden="true">' + (ICONS[name] || "") + "</svg>";
    }

    /* ---------------- Pembuat elemen DOM (aman) ----------------
       el("td", { className: "is-num", text: nilai, attrs: { title: x } }, [anak...])
       - text      -> textContent (tidak pernah ditafsirkan sebagai HTML)
       - anak      -> Node, string (jadi text node), atau null (dilewati)
       - on        -> { click: fn }
       - selain itu: properti langsung (href, hidden, disabled, type, value...) */
    function el(tag, props, kids) {
        var node = document.createElement(tag);
        props = props || {};
        Object.keys(props).forEach(function (k) {
            var v = props[k];
            if (v === undefined || v === null) return;
            if (k === "text") node.textContent = String(v);
            else if (k === "className") node.className = v;
            else if (k === "attrs") Object.keys(v).forEach(function (a) { if (v[a] != null) node.setAttribute(a, String(v[a])); });
            else if (k === "on") Object.keys(v).forEach(function (e) { node.addEventListener(e, v[e]); });
            else if (k === "dataset") Object.keys(v).forEach(function (d) { node.dataset[d] = String(v[d]); });
            else node[k] = v;
        });
        append(node, kids);
        return node;
    }

    function append(node, kids) {
        if (kids === undefined || kids === null) return node;
        (Array.isArray(kids) ? kids : [kids]).forEach(function (kid) {
            if (kid === undefined || kid === null || kid === false) return;
            node.appendChild(kid.nodeType ? kid : document.createTextNode(String(kid)));
        });
        return node;
    }

    function clear(node) {
        while (node.firstChild) node.removeChild(node.firstChild);
        return node;
    }

    function iconEl(name, extraClass) {
        var span = document.createElement("span");
        span.innerHTML = icon(name, extraClass); // string statis dari ICONS
        return span.firstChild;
    }

    /* ---------------- Format ---------------- */

    function escapeHtml(text) {
        return String(text == null ? "" : text)
            .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
            .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
    }

    function formatRupiah(value) {
        return "Rp " + Number(value || 0).toLocaleString("id-ID", { maximumFractionDigits: 2 });
    }

    function formatNumber(value) {
        return Number(value || 0).toLocaleString("id-ID");
    }

    var MONTHS = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"];

    function pad(n) { return (n < 10 ? "0" : "") + n; }

    function formatDate(iso) {
        if (!iso) return "-";
        var d = new Date(iso);
        if (isNaN(d)) return "-";
        return d.getDate() + " " + MONTHS[d.getMonth()] + " " + d.getFullYear();
    }

    function formatDateTime(iso) {
        if (!iso) return "-";
        var d = new Date(iso);
        if (isNaN(d)) return "-";
        return formatDate(iso) + ", " + pad(d.getHours()) + "." + pad(d.getMinutes());
    }

    // Tanggal lokal "YYYY-MM-DD" (untuk filter tanggal)
    function dateKey(value) {
        var d = value instanceof Date ? value : new Date(value);
        if (isNaN(d)) return "";
        return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate());
    }

    // ?a=1&b=2 (nilai kosong / "all" dilewati)
    function query(params) {
        var parts = [];
        Object.keys(params || {}).forEach(function (k) {
            var v = params[k];
            if (v === undefined || v === null || v === "" || v === "all") return;
            parts.push(encodeURIComponent(k) + "=" + encodeURIComponent(v));
        });
        return parts.length ? "?" + parts.join("&") : "";
    }

    // Path gambar produk dari backend: images/... atau uploads/produk/... (relatif ke admin/)
    function imageSrc(path) {
        var p = String(path || "").replace(/^\/+/, "");
        if (!p || p.indexOf("..") > -1 || /^[a-z]+:/i.test(p)) return "";
        if (p.indexOf("images/") !== 0 && p.indexOf("uploads/produk/") !== 0) return "";
        // Gambar upload disajikan Flask; saat dibuka lewat Live Server pakai alamat backend
        if (Api && Api.apiBase && p.indexOf("uploads/") === 0) return Api.url("/" + p);
        return "../" + p;
    }

    function orderNo(id) {
        return Api ? Api.orderNumber(id) : "#" + id;
    }

    // Teks pencarian: "#SWT-000123" / "SWT-123" / "#123" -> "123" (ID pesanan) agar
    // cocok di backend. Angka tanpa # (mis. nomor telepon) dibiarkan apa adanya.
    function searchTerm(text) {
        var t = String(text == null ? "" : text).trim();
        if (Api && /^(#|SWT-?)/i.test(t)) {
            var n = Api.parseOrderNumber(t);
            if (n) return String(n);
        }
        return t;
    }

    /* ---------------- Label status (nilai CHECK database) ---------------- */

    var ORDER_STATUS = {
        "Waiting Payment": "Menunggu Pembayaran", "Processing": "Diproses", "Shipped": "Dikirim",
        "Completed": "Selesai", "Cancelled": "Dibatalkan"
    };
    var PAYMENT_STATUS = { "Pending": "Menunggu Verifikasi", "Verified": "Terverifikasi", "Rejected": "Ditolak" };
    var SHIPPING_STATUS = { "Preparing": "Disiapkan", "Shipped": "Dikirim", "Delivered": "Diterima" };
    var RECEIPT_STATUS = { "Pending": "Menunggu Verifikasi Admin", "Approved": "Disetujui", "Rejected": "Ditolak" };

    var ORDER_VARIANT = { "Waiting Payment": "warn", "Processing": "info", "Shipped": "maroon", "Completed": "ok", "Cancelled": "muted" };
    var PAYMENT_VARIANT = { "Pending": "warn", "Verified": "ok", "Rejected": "danger" };
    var SHIPPING_VARIANT = { "Preparing": "muted", "Shipped": "maroon", "Delivered": "ok" };
    var RECEIPT_VARIANT = { "Pending": "warn", "Approved": "ok", "Rejected": "danger" };
    var STOCK_VARIANT = { ok: "ok", low: "warn", out: "danger" };
    var MUTATION_VARIANT = { "Masuk": "ok", "Keluar": "danger", "Penyesuaian": "info" };

    var LOW_STOCK_THRESHOLD = 5; // sama dengan backend (BATAS_STOK_MENIPIS)

    // variant: ok | warn | danger | info | muted | maroon  -> <span> (teks aman)
    function badge(label, variant) {
        return el("span", { className: "ad-badge is-" + (variant || "muted"), text: label });
    }

    function orderBadge(status) { return badge(ORDER_STATUS[status] || status || "-", ORDER_VARIANT[status]); }

    // orderStatus opsional: bukti yang tidak sempat diperiksa sebelum pesanan dibatalkan
    function paymentBadge(status, orderStatus) {
        if (!status) return badge("Belum ada bukti", "muted");
        if (orderStatus === "Cancelled" && status === "Pending") return badge("Tidak diproses", "muted");
        return badge(PAYMENT_STATUS[status] || status, PAYMENT_VARIANT[status]);
    }

    function shippingBadge(status) { return badge(SHIPPING_STATUS[status] || status || "-", SHIPPING_VARIANT[status]); }

    function receiptBadge(status, prefix) {
        return badge((prefix || "") + (RECEIPT_STATUS[status] || status), RECEIPT_VARIANT[status]);
    }

    function stockStatus(stock) {
        if (stock <= 0) return { key: "out", label: "Habis" };
        if (stock <= LOW_STOCK_THRESHOLD) return { key: "low", label: "Stok Menipis" };
        return { key: "ok", label: "Tersedia" };
    }

    function stockBadge(stock) {
        var st = stockStatus(stock);
        return badge(st.label, STOCK_VARIANT[st.key]);
    }

    function mutationBadge(type) { return badge(type, MUTATION_VARIANT[type]); }

    /* ---------------- Status tabel: memuat / kosong / gagal ---------------- */

    function tableMessage(tbody, cols, title, text, retry) {
        clear(tbody);
        var cell = el("td", { className: "ad-empty", attrs: { colspan: cols } }, [
            title ? el("strong", { text: title }) : null,
            text || ""
        ]);
        if (retry) {
            cell.appendChild(el("div", { style: "margin-top:12px" }, el("button", {
                type: "button", className: "pr-btn-outline ad-btn-sm", text: "Coba Lagi", on: { click: retry }
            })));
        }
        tbody.appendChild(el("tr", null, cell));
    }

    function loadingRow(tbody, cols) { tableMessage(tbody, cols, "", "Memuat data..."); }

    function blockMessage(box, title, text, retry) {
        clear(box);
        box.appendChild(el("div", { className: "ad-empty" }, [title ? el("strong", { text: title }) : null, text || ""]));
        if (retry) box.firstChild.appendChild(el("div", { style: "margin-top:12px" }, el("button", {
            type: "button", className: "pr-btn-outline ad-btn-sm", text: "Coba Lagi", on: { click: retry }
        })));
    }

    // Pesan error dari respons api-client (tanpa detail teknis)
    function errorText(res) {
        if (!res) return "Terjadi kesalahan. Silakan coba lagi.";
        if (res.status === 0) return res.message || "Tidak dapat terhubung ke server. Periksa koneksi lalu coba lagi.";
        return res.message || "Terjadi kesalahan. Silakan coba lagi.";
    }

    // Tombol sibuk: cegah klik ganda selama request berjalan
    function busy(button, on, label) {
        if (!button) return;
        if (on) {
            if (!button.dataset.label) button.dataset.label = button.textContent;
            button.disabled = true;
            button.setAttribute("aria-busy", "true");
            button.textContent = label || "Memproses...";
        } else {
            button.disabled = false;
            button.removeAttribute("aria-busy");
            if (button.dataset.label) { button.textContent = button.dataset.label; delete button.dataset.label; }
        }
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
                // Cegah formula injection saat dibuka di spreadsheet
                if (/^[=+\-@\t\r]/.test(text) && isNaN(Number(text))) text = "'" + text;
                return /[",;\n\r]/.test(text) ? '"' + text.replace(/"/g, '""') + '"' : text;
            }).join(",");
        }).join("\r\n");
        var blob = new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8" });
        var link = document.createElement("a");
        link.href = URL.createObjectURL(blob);
        link.download = filename;
        document.body.appendChild(link);
        link.click();
        setTimeout(function () { URL.revokeObjectURL(link.href); link.remove(); }, 0);
    }

    // Semua halaman daftar (per_page maksimal 100 di backend)
    function fetchAll(path, maxPages) {
        var items = [];
        var sep = path.indexOf("?") > -1 ? "&" : "?";
        function page(n) {
            return Api.get(path + sep + "per_page=100&page=" + n).then(function (res) {
                if (!res.ok) return res;
                items = items.concat(res.data.items || []);
                var p = res.data.pagination || {};
                if (n < (p.total_pages || 0) && n < (maxPages || 20)) return page(n + 1);
                return { ok: true, status: 200, data: { items: items, pagination: p, truncated: n < (p.total_pages || 0) } };
            });
        }
        return page(1);
    }

    /* ---------------- Modal (komponen .pr-modal dari products.css) ---------------- */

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
            if (e.target.closest("[data-close]") && !modal.hasAttribute("data-busy")) closeModal(modal);
        });
        document.addEventListener("keydown", function (e) {
            if (e.key === "Escape" && !modal.hidden && !modal.hasAttribute("data-busy")) closeModal(modal);
        });
    }

    /* ---------------- Grafik batang ----------------
       points: [{ label, value, orders }] dari backend (pendapatan pesanan Selesai) */

    function shortRupiah(v) {
        if (v >= 1000000) return "Rp" + (v / 1000000).toLocaleString("id-ID", { maximumFractionDigits: 1 }) + "jt";
        if (v >= 1000) return "Rp" + Math.round(v / 1000) + "rb";
        return "Rp" + v;
    }

    function renderBarChart(box, points) {
        clear(box);
        var max = points.reduce(function (m, p) { return Math.max(m, p.value); }, 0);
        var every = Math.ceil(points.length / 12); // label sumbu-x dijarangkan jika batang banyak
        var chart = el("div", { className: "ad-chart", attrs: { role: "img", "aria-label": "Grafik pendapatan" } });
        var labels = el("div", { className: "ad-chart-labels", attrs: { "aria-hidden": "true" } });
        points.forEach(function (p, i) {
            var h = max ? Math.max(2, Math.round(p.value / max * 100)) : 0;
            chart.appendChild(el("div", {
                className: "ad-chart-col",
                title: p.label + ": " + formatRupiah(p.value) + " (" + p.orders + " pesanan)"
            }, [
                p.value ? el("span", { className: "ad-chart-value", text: shortRupiah(p.value) }) : null,
                el("div", { className: "ad-chart-bar" + (p.value ? " has-value" : ""), style: "height:" + h + "%" })
            ]));
            labels.appendChild(el("span", { text: i % every === 0 ? p.label : "" }));
        });
        box.appendChild(chart);
        box.appendChild(labels);
    }

    /* ---------------- Sidebar & topbar ---------------- */

    var counts = { orders: 0, shipping: 0 };

    function renderSidebar(sidebar, page) {
        var links = NAV.map(function (item) {
            var active = item.key === page;
            var n = counts[item.key] || 0;
            var title = item.key === "orders" ? "Pembayaran atau bukti penerimaan menunggu verifikasi"
                                              : "Pesanan sudah dibayar dan siap dikirim";
            return '<a href="' + item.href + '"' + (active ? ' class="active" aria-current="page"' : "") + ">" +
                   icon(item.key) + "<span>" + escapeHtml(item.label) + "</span>" +
                   (n > 0 ? '<span class="db-nav-count" title="' + title + '">' + formatNumber(n) + "</span>" : "") + "</a>";
        }).join("");

        sidebar.setAttribute("aria-label", "Menu Admin");
        sidebar.innerHTML =
            '<a href="index.html" class="db-logo"><img src="../images/logo sweetii.png" alt="Sweetiis"></a>' +
            '<div class="db-profile">' +
                '<img src="../images/person-circle 2.png" alt="">' +
                "<div>" +
                    '<span class="db-profile-name" id="dbProfileName">Hallo, Admin!</span>' +
                    '<span class="db-profile-role">Admin</span>' +
                    '<a href="password.html" class="db-profile-link' + (page === "password" ? " is-active" : "") + '">' +
                        icon("key") + "Ubah Password</a>" +
                "</div>" +
            "</div>" +
            '<nav class="db-nav" aria-label="Admin menu">' + links + "</nav>" +
            '<div class="db-sidebar-bottom">' +
                '<a href="../index.html">' + icon("website") + "<span>Back to Website</span></a>" +
                // Logout: admin-auth.js menangani klik (API). Tanpa JS -> halaman
                // konfirmasi server /admin/logout (form POST + token CSRF).
                '<a href="/admin/logout">' + icon("logout") + "<span>Logout</span></a>" +
            "</div>";
        showAdminName();
    }

    var adminName = "";

    // Nama dari session server; textContent agar aman
    function showAdminName() {
        var target = document.getElementById("dbProfileName");
        if (target && adminName) target.textContent = "Hallo, " + adminName + "!";
    }

    function loadAdminName() {
        var Auth = global.SweetiisAdminAuth;
        if (!Auth) return;
        Auth.ready().then(function () {
            var me = Auth.current();
            if (me && me.nama) {
                adminName = String(me.nama).split(" ")[0];
                showAdminName();
            }
        });
    }

    function loadCounts() {
        if (!Api) return Promise.resolve();
        return Api.get("/api/admin/pesanan/ringkasan").then(function (res) {
            if (!res.ok || !res.data) return;
            counts.orders = (res.data.pembayaran_perlu_verifikasi || 0) + (res.data.bukti_penerimaan_menunggu || 0);
            counts.shipping = res.data.siap_dikirim || 0;
            var sidebar = document.getElementById("dbSidebar");
            if (sidebar) renderSidebar(sidebar, document.body.getAttribute("data-admin-page") || "");
        });
    }

    function renderTopbar(topbar, title) {
        topbar.innerHTML =
            '<button type="button" class="db-icon-btn db-menu-toggle" id="dbMenuToggle" aria-label="Buka menu" ' +
                'aria-controls="dbSidebar" aria-expanded="false">' + icon("menu") + "</button>" +
            '<p class="db-topbar-title">' + escapeHtml(title || "") + "</p>" +
            '<p class="db-topbar-date">' + escapeHtml(formatDate(new Date().toISOString())) + "</p>";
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
        loadAdminName();
        loadCounts();
    }

    global.SweetiisAdmin = {
        icon: icon,
        iconEl: iconEl,
        el: el,
        append: append,
        clear: clear,
        escapeHtml: escapeHtml,
        formatRupiah: formatRupiah,
        formatNumber: formatNumber,
        formatDate: formatDate,
        formatDateTime: formatDateTime,
        dateKey: dateKey,
        orderNo: orderNo,
        searchTerm: searchTerm,
        query: query,
        imageSrc: imageSrc,
        ORDER_STATUS: ORDER_STATUS,
        PAYMENT_STATUS: PAYMENT_STATUS,
        SHIPPING_STATUS: SHIPPING_STATUS,
        RECEIPT_STATUS: RECEIPT_STATUS,
        LOW_STOCK_THRESHOLD: LOW_STOCK_THRESHOLD,
        badge: badge,
        orderBadge: orderBadge,
        paymentBadge: paymentBadge,
        shippingBadge: shippingBadge,
        receiptBadge: receiptBadge,
        stockStatus: stockStatus,
        stockBadge: stockBadge,
        mutationBadge: mutationBadge,
        tableMessage: tableMessage,
        loadingRow: loadingRow,
        blockMessage: blockMessage,
        errorText: errorText,
        busy: busy,
        toast: toast,
        downloadCsv: downloadCsv,
        fetchAll: fetchAll,
        openModal: openModal,
        closeModal: closeModal,
        bindModal: bindModal,
        renderBarChart: renderBarChart,
        refreshSidebar: loadCounts
    };

    init();
})(window);
