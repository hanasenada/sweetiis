/* =========================================================
   SWEETIIS ADMIN - MANAGE INVENTORY (TAHAP 6: DATA BACKEND)

   Endpoint (../api-client.js):
     GET   /api/admin/produk                 daftar produk + stok fisik/direservasi/tersedia
     GET   /api/admin/kategori               pilihan filter kategori
     PATCH /api/admin/produk/<id>            ubah status produk (Active/Draft) saja
     POST  /api/admin/produk/<id>/stok       mutasi Masuk / Keluar / Penyesuaian
                                             (header Idempotency-Key: klik ganda
                                             tidak mencatat mutasi kedua)
     GET   /api/admin/mutasi-stok            riwayat mutasi (produk_id, jenis_mutasi,
                                             dari, sampai, page, per_page)

   Stok TIDAK pernah dihitung atau diubah di browser: backend mengunci
   baris produk, menghitung stok sesudah, dan mencatat mutasi dalam satu
   transaksi. Tambah/edit/hapus produk ada di halaman Products.
========================================================= */

(function () {
    "use strict";

    var Api = window.SweetiisApi;
    var A = window.SweetiisAdmin;
    var el = A.el;
    var $ = function (id) { return document.getElementById(id); };

    var MUT_PAGE = 20;
    var INV_MAX_PAGES = 20; // batas pengaman daftar produk: 20 x 100 = 2.000 produk
    var state = {
        search: "", category: "all", productStatus: "all", stock: "all",
        mutProduct: "all", mutType: "all", mutFrom: "", mutTo: "", mutPage: 1
    };
    var products = [];
    var productTotal = 0;   // total produk menurut server
    var productsComplete = true;
    var loaded = false;
    var mutNo = 0;
    var mutItems = [];
    var me = null; // Admin yang login (untuk nama di kolom Admin)

    function productById(id) {
        for (var i = 0; i < products.length; i++) if (String(products[i].produk_id) === String(id)) return products[i];
        return null;
    }

    function stockKey(p) { return A.stockStatus(p.stok).key; }

    /* ---------------- Ringkasan ---------------- */

    // Daftar produk terpotong oleh batas pengaman: jangan tampilkan seolah lengkap
    function renderWarning() {
        var warn = $("invWarning");
        if (productsComplete) { warn.hidden = true; return; }
        A.clear(warn).appendChild(el("span", null, [
            el("strong", { text: "Daftar produk tidak lengkap. " }),
            "Hanya " + A.formatNumber(products.length) + " dari " + A.formatNumber(productTotal) +
            " produk yang dimuat (batas pengaman " + A.formatNumber(INV_MAX_PAGES * 100) + " produk). " +
            "Ringkasan stok, tabel, dan pilihan produk pada filter mutasi hanya mencakup produk yang dimuat. " +
            "Gunakan halaman Products untuk mencari produk lainnya."
        ]));
        warn.hidden = false;
    }

    function renderStats() {
        var total = 0, ok = 0, low = 0, out = 0;
        products.forEach(function (p) {
            total += p.stok;
            var k = stockKey(p);
            if (k === "ok") ok++; else if (k === "low") low++; else out++;
        });
        var box = A.clear($("stockStats"));
        [
            ["Total Produk", A.formatNumber(products.length),
             productsComplete ? "Semua produk di database"
                              : "Dimuat " + A.formatNumber(products.length) + " dari " + A.formatNumber(productTotal) + " produk", ""],
            ["Total Stok", A.formatNumber(total), "Unit fisik semua produk", "is-maroon"],
            ["Stok Tersedia", A.formatNumber(ok), "Stok di atas " + A.LOW_STOCK_THRESHOLD + " unit", "is-ok"],
            ["Stok Menipis", A.formatNumber(low), "Stok 1-" + A.LOW_STOCK_THRESHOLD + " unit", "is-warn"],
            ["Habis", A.formatNumber(out), "Stok 0, tidak bisa dibeli", "is-danger"]
        ].forEach(function (c) {
            box.appendChild(el("article", { className: "ad-stat " + c[3] }, [
                el("p", { className: "ad-stat-label", text: c[0] }),
                el("p", { className: "ad-stat-value", text: c[1] }),
                el("p", { className: "ad-stat-hint", text: c[2] })
            ]));
        });
    }

    /* ---------------- Tabel inventory ---------------- */

    function thumb(p) {
        var src = A.imageSrc(p.gambar_produk);
        return el("span", { className: "pr-thumb" }, src ? el("img", { src: src, alt: "" }) : null);
    }

    function renderTable() {
        var body = $("invTableBody");
        if (!loaded) return;
        var q = state.search.toLowerCase();
        var list = products.filter(function (p) {
            if (q && String(p.nama_produk).toLowerCase().indexOf(q) === -1) return false;
            if (state.category !== "all" && String(p.kategori_id) !== state.category) return false;
            if (state.productStatus !== "all" && p.status_produk !== state.productStatus) return false;
            if (state.stock !== "all" && stockKey(p) !== state.stock) return false;
            return true;
        });

        if (!products.length) {
            A.tableMessage(body, 6, "Belum ada produk", "Tambahkan produk di halaman Products.");
            return;
        }
        if (!list.length) {
            A.tableMessage(body, 6, "Produk tidak ditemukan", "Ubah kata kunci atau filter pencarian.");
            return;
        }

        A.clear(body);
        list.forEach(function (p) {
            var key = stockKey(p);
            var draft = p.status_produk !== "Active";
            body.appendChild(el("tr", null, [
                el("td", { className: "is-nowrap" }, el("code", { text: p.produk_id })),
                el("td", null, el("div", { className: "ad-product" }, [
                    thumb(p),
                    el("div", null, [
                        el("span", { className: "ad-cell-main", text: p.nama_produk }),
                        el("span", { className: "ad-cell-sub", text: draft ? "Draft (tidak tampil di website)" : "Active" })
                    ])
                ])),
                el("td", { text: p.nama_kategori || "-" }),
                el("td", { className: "is-num" }, [
                    el("span", { className: "ad-stock" + (key === "out" ? " is-out" : key === "low" ? " is-low" : ""),
                                 text: A.formatNumber(p.stok) }),
                    p.stok_direservasi
                        ? el("span", { className: "ad-cell-sub", text: A.formatNumber(p.stok_direservasi) + " direservasi · " +
                                       A.formatNumber(p.stok_tersedia) + " tersedia" })
                        : null
                ]),
                el("td", null, A.stockBadge(p.stok)),
                el("td", null, el("div", { className: "ad-actions" }, [
                    el("button", { type: "button", className: "pr-btn-outline ad-btn-sm", text: "+ Masuk",
                                   dataset: { mutate: "Masuk", id: p.produk_id } }),
                    el("button", { type: "button", className: "pr-btn-outline ad-btn-sm", text: "\u2212 Keluar",
                                   disabled: p.stok <= 0, dataset: { mutate: "Keluar", id: p.produk_id } }),
                    el("button", { type: "button", className: "pr-btn-outline ad-btn-sm", text: "Sesuaikan",
                                   dataset: { mutate: "Penyesuaian", id: p.produk_id } }),
                    el("button", { type: "button", className: "pr-btn-outline ad-btn-sm",
                                   text: draft ? "Aktifkan" : "Jadikan Draft",
                                   title: draft ? "Tampilkan produk di website" : "Sembunyikan produk dari website",
                                   dataset: { toggle: p.produk_id } })
                ]))
            ]));
        });
    }

    function loadProducts() {
        A.loadingRow($("invTableBody"), 6);
        return A.fetchAll("/api/admin/produk", INV_MAX_PAGES).then(function (res) {
            if (!res.ok) {
                loaded = false;
                if (res.status !== 401) A.tableMessage($("invTableBody"), 6, "Data produk gagal dimuat", A.errorText(res), loadProducts);
                return;
            }
            products = res.data.items;
            productTotal = Number((res.data.pagination || {}).total) || 0;
            productsComplete = !res.data.truncated && products.length >= productTotal;
            renderWarning();
            loaded = true;
            renderStats();
            renderTable();
            fillProductFilter();
        });
    }

    function loadCategories() {
        Api.get("/api/admin/kategori").then(function (res) {
            if (!res.ok) return;
            var select = $("invCategory");
            var items = Array.isArray(res.data) ? res.data : (res.data.items || []);
            items.forEach(function (k) {
                select.appendChild(el("option", { value: String(k.kategori_id), text: k.nama_kategori }));
            });
        });
    }

    /* ---------------- Ubah status produk ---------------- */

    function toggleStatus(button) {
        var p = productById(button.dataset.toggle);
        if (!p) return;
        var next = p.status_produk === "Active" ? "Draft" : "Active";
        if (next === "Draft" && !confirm("Jadikan \"" + p.nama_produk + "\" Draft? Produk tidak tampil di website.")) return;
        A.busy(button, true);
        Api.patch("/api/admin/produk/" + p.produk_id, { status_produk: next }).then(function (res) {
            A.busy(button, false);
            if (!res.ok) { if (res.status !== 401) A.toast("Gagal mengubah status", A.errorText(res), "error"); return; }
            A.toast("Status produk diperbarui", p.nama_produk + ": " + next);
            loadProducts();
        });
    }

    /* ---------------- Riwayat mutasi ---------------- */

    function fillProductFilter() {
        var select = $("mutProduct");
        var current = select.value;
        A.clear(select);
        select.appendChild(el("option", { value: "all", text: "Semua produk" }));
        products.slice().sort(function (a, b) { return String(a.nama_produk).localeCompare(String(b.nama_produk)); })
            .forEach(function (p) { select.appendChild(el("option", { value: String(p.produk_id), text: p.nama_produk })); });
        select.value = productById(current) ? current : "all";
    }

    function adminLabel(m) {
        if (!m.admin_id) return "Sistem";
        if (me && me.admin_id === m.admin_id && me.nama) return me.nama;
        return "Admin #" + m.admin_id;
    }

    function mutationRow(m) {
        var jenis = m.jenis_mutasi;
        var tanda = jenis === "Masuk" ? "+" : jenis === "Keluar" ? "\u2212" : (m.stok_sesudah >= m.stok_sebelum ? "+" : "\u2212");
        var naik = tanda === "+";
        return el("tr", null, [
            el("td", { className: "is-nowrap", text: A.formatDateTime(m.tanggal_mutasi) }),
            el("td", { className: "ad-cell-main", text: m.nama_produk || ("Produk #" + m.produk_id) }),
            el("td", null, A.mutationBadge(jenis)),
            el("td", { className: "is-num" }, el("span", { className: naik ? "ad-qty-in" : "ad-qty-out",
                                                          text: tanda + A.formatNumber(m.jumlah) })),
            el("td", { className: "is-num is-nowrap", text: m.stok_sebelum + " \u2192 " + m.stok_sesudah }),
            el("td", null, [
                m.keterangan || "-",
                m.pesanan_id ? el("span", { className: "ad-cell-sub" }, el("a", {
                    className: "ad-link", href: "order-detail.html?id=" + encodeURIComponent(m.pesanan_id),
                    text: "Lihat pesanan " + A.orderNo(m.pesanan_id) })) : null
            ]),
            el("td", { text: adminLabel(m) })
        ]);
    }

    function loadMutations(append) {
        var no = ++mutNo;
        var body = $("mutTableBody");
        if (!append) { state.mutPage = 1; mutItems = []; A.loadingRow(body, 7); }
        var more = $("mutMore");
        A.busy(more, true, "Memuat...");
        Api.get("/api/admin/mutasi-stok" + A.query({
            produk_id: state.mutProduct, jenis_mutasi: state.mutType,
            dari: state.mutFrom, sampai: state.mutTo, page: state.mutPage, per_page: MUT_PAGE
        })).then(function (res) {
            if (no !== mutNo) return;
            A.busy(more, false);
            if (!res.ok) {
                if (res.status === 401) return;
                if (append) { state.mutPage -= 1; A.toast("Gagal memuat mutasi", A.errorText(res), "error"); }
                else A.tableMessage(body, 7, "Riwayat mutasi gagal dimuat", A.errorText(res), function () { loadMutations(false); });
                return;
            }
            var pg = res.data.pagination;
            mutItems = mutItems.concat(res.data.items);
            var filtered = state.mutProduct !== "all" || state.mutType !== "all" || state.mutFrom || state.mutTo;
            $("mutationCount").textContent = A.formatNumber(pg.total) + " mutasi" + (filtered ? " sesuai filter" : " tercatat");
            if (!mutItems.length) {
                A.tableMessage(body, 7, filtered ? "Tidak ada mutasi yang cocok dengan filter" : "Belum ada mutasi stok",
                    filtered ? "Ubah filter untuk melihat data lain."
                             : "Mutasi tercatat saat Admin menambah/mengurangi/menyesuaikan stok atau memverifikasi pembayaran pesanan.");
                $("mutShowing").textContent = "";
                more.hidden = true;
                return;
            }
            if (!append) A.clear(body);
            res.data.items.forEach(function (m) { body.appendChild(mutationRow(m)); });
            $("mutShowing").textContent = "Menampilkan " + A.formatNumber(mutItems.length) + " dari " + A.formatNumber(pg.total) + " mutasi";
            more.hidden = mutItems.length >= pg.total;
        });
    }

    function onMutFilter() {
        state.mutProduct = $("mutProduct").value;
        state.mutType = $("mutType").value;
        state.mutFrom = $("mutFrom").value;
        state.mutTo = $("mutTo").value;
        if (state.mutFrom && state.mutTo && state.mutFrom > state.mutTo) {
            A.tableMessage($("mutTableBody"), 7, "Rentang tanggal tidak valid", "Tanggal awal tidak boleh setelah tanggal akhir.");
            $("mutShowing").textContent = "";
            $("mutMore").hidden = true;
            return;
        }
        loadMutations(false);
    }

    /* ---------------- Modal mutasi ---------------- */

    var modal = $("mutationModal");
    var form = $("mutationForm");
    var productSelect = $("mutationProduct");
    var qtyInput = $("mutationQty");
    var noteInput = $("mutationNote");
    var errorEl = $("mutationError");
    var submitBtn = $("mutationSubmit");
    var saving = false;

    function selectedType() {
        var checked = form.querySelector('input[name="mutationType"]:checked');
        return checked ? checked.value : "Masuk";
    }

    function applyType() {
        var type = selectedType();
        var adjust = type === "Penyesuaian";
        $("mutationTitle").textContent = adjust ? "Penyesuaian Stok" : "Stok " + type;
        $("mutationQtyLabel").textContent = adjust ? "Stok hasil hitung fisik" : "Jumlah";
        qtyInput.min = adjust ? "0" : "1";
        qtyInput.placeholder = adjust ? "Contoh: 17" : "Contoh: 10";
        $("mutationNoteLabel").textContent = adjust ? "Alasan penyesuaian (wajib)" : "Keterangan";
        updatePreview();
    }

    function updatePreview() {
        var p = productById(productSelect.value);
        var preview = $("mutationPreview");
        if (!p) { preview.textContent = ""; return; }
        var raw = qtyInput.value.trim();
        var qty = Number(raw);
        var type = selectedType();
        var info = "Stok saat ini " + p.stok + " unit" + (p.stok_direservasi ? " (" + p.stok_direservasi + " direservasi)" : "");
        if (raw === "" || !(qty >= 0) || Math.floor(qty) !== qty) { preview.textContent = info + "."; return; }
        var after = type === "Masuk" ? p.stok + qty : type === "Keluar" ? p.stok - qty : qty;
        var text = info + " \u2192 setelah mutasi " + after + " unit.";
        if (type === "Keluar" && after < 0) text = info + ": stok tidak cukup (kurang " + (-after) + " unit).";
        else if (after < p.stok_direservasi) text += " Di bawah stok yang direservasi; akan ditolak server.";
        else if (type === "Penyesuaian" && after === p.stok) text = info + ": sama dengan stok saat ini, tidak perlu penyesuaian.";
        preview.textContent = text;
    }

    function openMutation(type, productId) {
        if (!loaded) { A.toast("Data produk belum dimuat", "Tunggu sebentar lalu coba lagi.", "error"); return; }
        if (!products.length) { A.toast("Belum ada produk", "Tambahkan produk di halaman Products.", "error"); return; }
        A.clear(productSelect);
        products.forEach(function (p) {
            productSelect.appendChild(el("option", { value: String(p.produk_id), text: p.nama_produk + " (stok " + p.stok + ")" }));
        });
        if (productId) productSelect.value = String(productId);
        form.querySelectorAll('input[name="mutationType"]').forEach(function (r) { r.checked = r.value === type; });
        qtyInput.value = "";
        noteInput.value = "";
        errorEl.textContent = "";
        applyType();
        A.openModal(modal, productId ? qtyInput : productSelect);
    }

    A.bindModal(modal);

    form.addEventListener("change", function (e) {
        if (e.target.name === "mutationType") applyType(); else updatePreview();
    });
    qtyInput.addEventListener("input", updatePreview);

    form.addEventListener("submit", function (e) {
        e.preventDefault();
        if (saving) return; // cegah klik ganda selama request berjalan
        var type = selectedType();
        var adjust = type === "Penyesuaian";
        var raw = qtyInput.value.trim();
        var qty = Number(raw);
        var note = noteInput.value.trim();
        var p = productById(productSelect.value);
        errorEl.textContent = "";
        if (!p) { errorEl.textContent = "Pilih produk."; return; }
        if (raw === "" || Math.floor(qty) !== qty || qty < (adjust ? 0 : 1)) {
            errorEl.textContent = adjust ? "Stok hasil hitung fisik harus bilangan bulat 0 atau lebih."
                                         : "Jumlah harus berupa bilangan bulat lebih dari 0.";
            qtyInput.focus();
            return;
        }
        if (!note) {
            errorEl.textContent = adjust ? "Alasan penyesuaian wajib diisi." : "Keterangan wajib diisi agar mutasi dapat ditelusuri.";
            noteInput.focus();
            return;
        }
        var body = adjust ? { jenis_mutasi: type, stok_baru: qty, keterangan: note }
                          : { jenis_mutasi: type, jumlah: qty, keterangan: note };
        var scope = "stok-" + p.produk_id;
        var key = Api.idempotency.key(scope, body);

        saving = true;
        modal.setAttribute("data-busy", "");
        A.busy(submitBtn, true, "Menyimpan...");
        Api.post("/api/admin/produk/" + p.produk_id + "/stok", body, { idempotencyKey: key }).then(function (res) {
            saving = false;
            modal.removeAttribute("data-busy");
            A.busy(submitBtn, false);
            if (!res.ok) {
                if (res.status === 401) return;
                // Gagal jaringan: kunci disimpan, kirim ulang tidak mencatat mutasi ganda
                if (res.status !== 0) Api.idempotency.clear(scope);
                var errs = res.errors || {};
                errorEl.textContent = errs.jumlah || errs.stok_baru || errs.keterangan || A.errorText(res);
                return;
            }
            Api.idempotency.clear(scope);
            var m = res.data.mutasi;
            A.closeModal(modal);
            A.toast(res.data.duplikat ? "Mutasi sudah tercatat" : (adjust ? "Penyesuaian stok tersimpan" : "Stok " + type + " tersimpan"),
                    m.nama_produk + ": " + m.stok_sebelum + " \u2192 " + m.stok_sesudah + " unit.");
            loadProducts();
            loadMutations(false);
        });
    });

    /* ---------------- Event ---------------- */

    document.addEventListener("click", function (e) {
        var open = e.target.closest("[data-open-mutation]");
        if (open) { openMutation(open.getAttribute("data-open-mutation")); return; }
        var btn = e.target.closest("[data-mutate]");
        if (btn && !btn.disabled) { openMutation(btn.dataset.mutate, btn.dataset.id); return; }
        var toggle = e.target.closest("[data-toggle]");
        if (toggle && !toggle.disabled) toggleStatus(toggle);
    });

    $("invSearch").addEventListener("input", function () { state.search = this.value.trim(); renderTable(); });
    $("invCategory").addEventListener("change", function () { state.category = this.value; renderTable(); });
    $("invProductStatus").addEventListener("change", function () { state.productStatus = this.value; renderTable(); });
    $("invStatus").addEventListener("change", function () { state.stock = this.value; renderTable(); });

    ["mutProduct", "mutType", "mutFrom", "mutTo"].forEach(function (id) { $(id).addEventListener("change", onMutFilter); });
    $("mutReset").addEventListener("click", function () {
        $("mutProduct").value = "all"; $("mutType").value = "all"; $("mutFrom").value = ""; $("mutTo").value = "";
        onMutFilter();
    });
    $("mutMore").addEventListener("click", function () { state.mutPage += 1; loadMutations(true); });

    if (window.SweetiisAdminAuth) {
        window.SweetiisAdminAuth.ready().then(function (s) { me = s && s.admin ? s.admin : null; });
    }
    loadCategories();
    loadProducts();
    loadMutations(false);
})();
