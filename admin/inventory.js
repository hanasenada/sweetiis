/* =========================================================
   SWEETIIS ADMIN - MANAGE INVENTORY
   Sumber data: katalog produk (field "stock") dan
   riwayat mutasi dari sweetiis-store.js. Tidak ada angka
   contoh; semua dihitung dari data yang tersimpan.
========================================================= */

(function () {
    "use strict";

    var Catalog = window.SweetiisCatalog;
    var Store = window.SweetiisStore;
    var A = window.SweetiisAdmin;
    var $ = function (id) { return document.getElementById(id); };

    var PAGE_STEP = 20;
    var state = {
        search: "", category: "all", stock: "all",
        mutProduct: "all", mutType: "all", mutFrom: "", mutTo: "",
        mutLimit: PAGE_STEP
    };
    var products = [];

    function load() {
        products = Catalog.load();
    }

    function productById(id) {
        for (var i = 0; i < products.length; i++) if (products[i].id === id) return products[i];
        return null;
    }

    function stockKey(p) {
        return Store.stockStatus(Store.stockOf(p)).key;
    }

    /* ---------------- Info sumber & audit ---------------- */

    function renderNotes() {
        var src = Catalog.stockSource();
        $("stockSourceNote").innerHTML =
            "<span>Stok awal 15 produk bawaan: <strong>" + src.value + " unit</strong>, sesuai " +
            "<code>produk.stok</code> di PostgreSQL (diperiksa " + A.escapeHtml(A.formatDate(src.checkedAt)) + "). " +
            "Perubahan stok di halaman ini disimpan di browser (LocalStorage) dan belum tersambung langsung ke PostgreSQL. " +
            "Batas stok menipis: &le; " + Store.LOW_STOCK_THRESHOLD + " unit.</span>";

        var issues = Store.auditStock();
        var audit = $("auditNote");
        audit.hidden = issues.length === 0;
        if (issues.length) {
            audit.innerHTML = "<span><strong>Perhatian:</strong> stok berikut tidak sama dengan stok awal + riwayat mutasi: " +
                issues.map(function (i) {
                    return A.escapeHtml(i.name) + " (tercatat " + i.stock + ", seharusnya " + i.expected + ")";
                }).join(", ") + ". Data tidak diubah otomatis; periksa riwayat mutasi.</span>";
        }
    }

    /* ---------------- Ringkasan ---------------- */

    function renderStats() {
        var total = 0, ok = 0, low = 0, out = 0;
        products.forEach(function (p) {
            var s = Store.stockOf(p);
            total += s;
            var k = stockKey(p);
            if (k === "ok") ok++; else if (k === "low") low++; else out++;
        });
        var cards = [
            ["Total Produk", A.formatNumber(products.length), "Produk di katalog", ""],
            ["Total Stok", A.formatNumber(total), "Unit dari semua produk", "is-maroon"],
            ["Stok Tersedia", A.formatNumber(ok), "Stok di atas " + Store.LOW_STOCK_THRESHOLD + " unit", "is-ok"],
            ["Stok Menipis", A.formatNumber(low), "Stok 1-" + Store.LOW_STOCK_THRESHOLD + " unit", "is-warn"],
            ["Habis", A.formatNumber(out), "Stok 0, tidak bisa dibeli", "is-danger"]
        ];
        $("stockStats").innerHTML = cards.map(function (c) {
            return '<article class="ad-stat ' + c[3] + '"><p class="ad-stat-label">' + c[0] + '</p>' +
                   '<p class="ad-stat-value">' + c[1] + '</p><p class="ad-stat-hint">' + c[2] + "</p></article>";
        }).join("");
    }

    /* ---------------- Tabel inventory ---------------- */

    function thumb(p) {
        var src = Catalog.resolveImage(p.image, "../");
        return '<span class="pr-thumb">' +
            (src ? '<img src="' + A.escapeHtml(src) + '" alt="">' : "") + "</span>";
    }

    function renderTable() {
        var q = state.search.toLowerCase();
        var list = products.filter(function (p) {
            if (q && String(p.name).toLowerCase().indexOf(q) === -1) return false;
            if (state.category !== "all" && p.category !== state.category) return false;
            if (state.stock !== "all" && stockKey(p) !== state.stock) return false;
            return true;
        });

        if (!list.length) {
            $("invTableBody").innerHTML = '<tr><td colspan="6" class="ad-empty"><strong>Produk tidak ditemukan</strong>' +
                "Ubah kata kunci atau filter pencarian.</td></tr>";
            return;
        }

        $("invTableBody").innerHTML = list.map(function (p) {
            var stock = Store.stockOf(p);
            var key = stockKey(p);
            return "<tr>" +
                '<td class="is-nowrap"><code>' + A.escapeHtml(p.id) + "</code></td>" +
                '<td><div class="ad-product">' + thumb(p) + "<div>" +
                    '<span class="ad-cell-main">' + A.escapeHtml(p.name) + "</span>" +
                    '<span class="ad-cell-sub">' + (p.status === "Active" ? "Active" : "Draft (tidak tampil di website)") + "</span>" +
                "</div></div></td>" +
                "<td>" + A.escapeHtml(p.category) + "</td>" +
                '<td class="is-num"><span class="ad-stock' + (key === "out" ? " is-out" : key === "low" ? " is-low" : "") + '">' +
                    A.formatNumber(stock) + "</span></td>" +
                "<td>" + A.stockBadge(stock) + "</td>" +
                '<td><div class="ad-actions">' +
                    '<button type="button" class="pr-btn-outline ad-btn-sm" data-mutate="Masuk" data-id="' + A.escapeHtml(p.id) + '">+ Masuk</button>' +
                    '<button type="button" class="pr-btn-outline ad-btn-sm" data-mutate="Keluar" data-id="' + A.escapeHtml(p.id) + '"' +
                        (stock <= 0 ? " disabled" : "") + ">&minus; Keluar</button>" +
                "</div></td>" +
            "</tr>";
        }).join("");
    }

    /* ---------------- Riwayat mutasi ---------------- */

    function fillProductFilter() {
        var select = $("mutProduct");
        var current = select.value;
        var names = {};
        products.forEach(function (p) { names[p.id] = p.name; });
        Store.listMutations().forEach(function (m) { if (!names[m.productId]) names[m.productId] = m.productName; });
        select.innerHTML = '<option value="all">Semua produk</option>' + Object.keys(names).sort(function (a, b) {
            return String(names[a]).localeCompare(String(names[b]));
        }).map(function (id) {
            return '<option value="' + A.escapeHtml(id) + '">' + A.escapeHtml(names[id]) + "</option>";
        }).join("");
        select.value = names[current] ? current : "all";
    }

    function filteredMutations() {
        return Store.listMutations().filter(function (m) {
            if (state.mutProduct !== "all" && m.productId !== state.mutProduct) return false;
            if (state.mutType !== "all" && m.type !== state.mutType) return false;
            var day = A.dateKey(m.createdAt);
            if (state.mutFrom && day < state.mutFrom) return false;
            if (state.mutTo && day > state.mutTo) return false;
            return true;
        }).reverse(); // terbaru di atas
    }

    function renderMutations() {
        var all = Store.listMutations();
        var list = filteredMutations();
        $("mutationCount").textContent = all.length + " mutasi tercatat";

        if (!list.length) {
            $("mutTableBody").innerHTML = '<tr><td colspan="7" class="ad-empty"><strong>' +
                (all.length ? "Tidak ada mutasi yang cocok dengan filter" : "Belum ada mutasi stok") + "</strong>" +
                (all.length ? "Ubah filter untuk melihat data lain." :
                    "Mutasi tercatat saat Admin menambah/mengurangi stok atau memverifikasi pembayaran pesanan.") + "</td></tr>";
            $("mutShowing").textContent = "";
            $("mutMore").hidden = true;
            return;
        }

        var shown = list.slice(0, state.mutLimit);
        $("mutTableBody").innerHTML = shown.map(function (m) {
            var isIn = m.type === "Masuk";
            var note = A.escapeHtml(m.note || "-");
            if (m.orderId) {
                note += '<span class="ad-cell-sub"><a class="ad-link" href="order-detail.html?id=' +
                        encodeURIComponent(m.orderId) + '">Lihat pesanan ' + A.escapeHtml(m.orderId) + "</a></span>";
            }
            return "<tr>" +
                '<td class="is-nowrap">' + A.escapeHtml(A.formatDateTime(m.createdAt)) + "</td>" +
                '<td class="ad-cell-main">' + A.escapeHtml(m.productName) + "</td>" +
                "<td>" + A.badge(m.type, isIn ? "ok" : "danger") + "</td>" +
                '<td class="is-num"><span class="' + (isIn ? "ad-qty-in" : "ad-qty-out") + '">' + (isIn ? "+" : "&minus;") +
                    A.formatNumber(m.qty) + "</span></td>" +
                '<td class="is-num is-nowrap">' + m.stockBefore + " &rarr; " + m.stockAfter + "</td>" +
                "<td>" + note + "</td>" +
                "<td>" + A.escapeHtml(m.admin || "-") + "</td>" +
            "</tr>";
        }).join("");
        $("mutShowing").textContent = "Menampilkan " + shown.length + " dari " + list.length + " mutasi";
        $("mutMore").hidden = shown.length >= list.length;
    }

    function renderAll() {
        load();
        renderNotes();
        renderStats();
        renderTable();
        fillProductFilter();
        renderMutations();
    }

    /* ---------------- Modal mutasi ---------------- */

    var modal = $("mutationModal");
    var form = $("mutationForm");
    var productSelect = $("mutationProduct");
    var qtyInput = $("mutationQty");
    var noteInput = $("mutationNote");
    var errorEl = $("mutationError");

    function selectedType() {
        var checked = form.querySelector('input[name="mutationType"]:checked');
        return checked ? checked.value : "Masuk";
    }

    function updatePreview() {
        var p = productById(productSelect.value);
        var qty = Math.floor(Number(qtyInput.value));
        var preview = $("mutationPreview");
        if (!p) { preview.textContent = ""; return; }
        var stock = Store.stockOf(p);
        if (!(qty > 0)) { preview.textContent = "Stok saat ini: " + stock + " unit."; return; }
        var after = selectedType() === "Masuk" ? stock + qty : stock - qty;
        preview.textContent = "Stok saat ini " + stock + " unit → setelah mutasi " +
            (after < 0 ? "tidak cukup (kurang " + (-after) + " unit)" : after + " unit") + ".";
    }

    function openMutation(type, productId) {
        load();
        productSelect.innerHTML = products.map(function (p) {
            return '<option value="' + A.escapeHtml(p.id) + '">' + A.escapeHtml(p.name) +
                   " (stok " + Store.stockOf(p) + ")</option>";
        }).join("");
        if (productId) productSelect.value = productId;
        form.querySelectorAll('input[name="mutationType"]').forEach(function (r) { r.checked = r.value === type; });
        $("mutationTitle").textContent = "Stok " + type;
        qtyInput.value = "";
        noteInput.value = "";
        errorEl.textContent = "";
        updatePreview();
        A.openModal(modal, productId ? qtyInput : productSelect);
    }

    A.bindModal(modal);

    form.addEventListener("change", function (e) {
        if (e.target.name === "mutationType") $("mutationTitle").textContent = "Stok " + selectedType();
        updatePreview();
    });
    qtyInput.addEventListener("input", updatePreview);

    form.addEventListener("submit", function (e) {
        e.preventDefault();
        var qty = Number(qtyInput.value);
        if (!(qty > 0) || Math.floor(qty) !== qty) {
            errorEl.textContent = "Jumlah harus berupa bilangan bulat lebih dari 0.";
            qtyInput.focus();
            return;
        }
        if (!noteInput.value.trim()) {
            errorEl.textContent = "Keterangan wajib diisi agar mutasi dapat ditelusuri.";
            noteInput.focus();
            return;
        }
        var type = selectedType();
        var result = Store.recordMutation({
            productId: productSelect.value,
            type: type,
            qty: qty,
            note: noteInput.value
        });
        if (!result.ok) {
            errorEl.textContent = result.error;
            return;
        }
        var m = result.mutations[0];
        A.closeModal(modal);
        renderAll();
        A.toast("Stok " + type + " tersimpan", m.productName + ": " + m.stockBefore + " → " + m.stockAfter + " unit.");
    });

    /* ---------------- Event ---------------- */

    document.addEventListener("click", function (e) {
        var open = e.target.closest("[data-open-mutation]");
        if (open) { openMutation(open.getAttribute("data-open-mutation")); return; }
        var btn = e.target.closest("[data-mutate]");
        if (btn && !btn.disabled) openMutation(btn.getAttribute("data-mutate"), btn.getAttribute("data-id"));
    });

    $("invSearch").addEventListener("input", function () { state.search = this.value.trim(); renderTable(); });
    $("invCategory").addEventListener("change", function () { state.category = this.value; renderTable(); });
    $("invStatus").addEventListener("change", function () { state.stock = this.value; renderTable(); });

    function onMutFilter() {
        state.mutProduct = $("mutProduct").value;
        state.mutType = $("mutType").value;
        state.mutFrom = $("mutFrom").value;
        state.mutTo = $("mutTo").value;
        state.mutLimit = PAGE_STEP;
        renderMutations();
    }
    ["mutProduct", "mutType", "mutFrom", "mutTo"].forEach(function (id) { $(id).addEventListener("change", onMutFilter); });
    $("mutReset").addEventListener("click", function () {
        $("mutProduct").value = "all"; $("mutType").value = "all"; $("mutFrom").value = ""; $("mutTo").value = "";
        onMutFilter();
    });
    $("mutMore").addEventListener("click", function () { state.mutLimit += PAGE_STEP; renderMutations(); });

    // Data berubah di tab lain (mis. Customer checkout / Admin lain)
    window.addEventListener("storage", function (e) {
        if (e.key === Catalog.STORAGE_KEY || e.key === Store.MUTATIONS_KEY) renderAll();
    });

    renderAll();
})();
