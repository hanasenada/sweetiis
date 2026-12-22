/* =========================================================
   SWEETIIS ADMIN - PRODUCT MANAGEMENT (TAHAP 3: DATA BACKEND)

   Semua data lewat ../api-client.js (window.SweetiisApi):
     GET    /api/admin/produk              daftar (q, kategori_id, status, page, per_page)
     POST   /api/admin/produk              tambah (stok awal dicatat backend sebagai mutasi "Masuk")
     PATCH  /api/admin/produk/<id>         ubah nama/deskripsi/kategori/harga/status (TANPA stok)
     DELETE /api/admin/produk/<id>         hapus (409 jika sudah punya riwayat -> sarankan Draft)
     POST   /api/admin/produk/<id>/gambar  upload gambar (multipart, field "gambar")
     DELETE /api/admin/produk/<id>/gambar  lepas gambar
     GET/POST/PATCH/DELETE /api/admin/kategori[/<id>]  kelola kategori

   Stok fisik, stok direservasi, dan stok tersedia ditampilkan apa adanya
   dari backend (tidak dihitung ulang). Perubahan stok hanya melalui
   endpoint mutasi stok (halaman Manage Inventory).
   localStorage "sweetiisProducts" (katalog demo lama) tidak dipakai di sini.
========================================================= */

(function () {
    "use strict";

    var Api = window.SweetiisApi;
    var IMAGE_BASE = "../";   // halaman ini berada di folder admin/
    var PAGE_SIZE = 6;
    var MAX_IMAGE_BYTES = 5 * 1024 * 1024; // sama dengan batas backend
    var IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"];

    var ICONS = {
        image: '<svg class="db-icon" viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/></svg>',
        edit: '<svg class="db-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>',
        trash: '<svg class="db-icon" viewBox="0 0 24 24" aria-hidden="true"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/></svg>',
        prev: '<svg class="db-icon" viewBox="0 0 24 24" aria-hidden="true"><polyline points="15 18 9 12 15 6"/></svg>',
        next: '<svg class="db-icon" viewBox="0 0 24 24" aria-hidden="true"><polyline points="9 18 15 12 9 6"/></svg>'
    };

    /* ---------------- State ---------------- */

    var products = [];        // produk di halaman tabel saat ini
    var categories = [];      // dari /api/admin/kategori
    var state = {
        search: "",
        category: "all",      // "all" atau kategori_id (string)
        status: "all",
        page: 1
    };
    var paging = { total: 0, totalPages: 0 };
    var listNo = 0;           // nomor permintaan daftar (abaikan hasil lama)
    var searchTimer = null;
    var editing = null;       // produk yang diedit (null = mode Add)
    var deleting = null;
    var pendingFile = null;   // file gambar baru yang akan diunggah saat simpan
    var removeImage = false;  // lepas gambar lama saat simpan
    var editingCategory = null;
    var lastFocused = null;
    var busy = false;

    /* ---------------- Elemen ---------------- */

    var $ = function (id) { return document.getElementById(id); };

    var tableBody = $("productTableBody");
    var showingText = $("showingText");
    var pagination = $("pagination");
    var searchInput = $("productSearch");
    var filterBtn = $("filterBtn");
    var filterPanel = $("filterPanel");
    var filterCount = $("filterCount");
    var categoryChips = $("categoryChips");

    var productModal = $("productModal");
    var productForm = $("productForm");
    var modalTitle = $("productModalTitle");
    var nameInput = $("productName");
    var descInput = $("productDesc");
    var categoryInput = $("productCategory");
    var priceInput = $("productPrice");
    var stockInput = $("productStock");
    var imageInput = $("productImage");
    var imagePreview = $("imagePreview");
    var removeImageBtn = $("removeImageBtn");
    var saveBtn = $("saveProductBtn");

    var deleteModal = $("deleteModal");
    var deleteTitle = $("deleteModalTitle");
    var deleteText = $("deleteModalText");
    var confirmDeleteBtn = $("confirmDeleteBtn");
    var draftInsteadBtn = $("draftInsteadBtn");

    var categoryModal = $("categoryModal");
    var categoryForm = $("categoryForm");
    var categoryName = $("categoryName");
    var categoryList = $("categoryList");
    var saveCategoryBtn = $("saveCategoryBtn");
    var cancelCategoryEdit = $("cancelCategoryEdit");

    var toastEl = $("toast");

    /* ---------------- Helpers ---------------- */

    function escapeHtml(text) {
        return String(text == null ? "" : text)
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;")
            .replace(/"/g, "&quot;")
            .replace(/'/g, "&#39;");
    }

    function formatRupiah(value) {
        return "Rp " + Number(value || 0).toLocaleString("id-ID");
    }

    function formatNumber(value) {
        return Number(value || 0).toLocaleString("id-ID");
    }

    // Path gambar dari backend: images/... atau uploads/produk/...
    function imageSrc(path) {
        var p = String(path || "").replace(/^\/+/, "");
        if (!p || p.indexOf("..") > -1 || /^[a-z]+:/i.test(p)) return "";
        if (p.indexOf("images/") !== 0 && p.indexOf("uploads/produk/") !== 0) return "";
        // Gambar upload disajikan Flask; saat dibuka lewat Live Server pakai alamat backend
        if (Api && Api.apiBase && p.indexOf("uploads/") === 0) return Api.url("/" + p);
        return IMAGE_BASE + p;
    }

    function query(params) {
        var parts = [];
        Object.keys(params).forEach(function (k) {
            var v = params[k];
            if (v === undefined || v === null || v === "" || v === "all") return;
            parts.push(encodeURIComponent(k) + "=" + encodeURIComponent(v));
        });
        return parts.length ? "?" + parts.join("&") : "";
    }

    function findProduct(id) {
        for (var i = 0; i < products.length; i++) {
            if (String(products[i].produk_id) === String(id)) return products[i];
        }
        return null;
    }

    function findCategory(id) {
        for (var i = 0; i < categories.length; i++) {
            if (String(categories[i].kategori_id) === String(id)) return categories[i];
        }
        return null;
    }

    var toastTimer = null;
    function showToast(message) {
        toastEl.textContent = message;
        toastEl.hidden = false;
        clearTimeout(toastTimer);
        toastTimer = setTimeout(function () { toastEl.hidden = true; }, 3200);
    }

    // Pesan error backend per field -> elemen form; sisanya ke toast
    function firstError(res) {
        var errs = res.errors || {};
        var keys = Object.keys(errs).filter(function (k) { return typeof errs[k] === "string"; });
        return keys.length ? errs[keys[0]] : (res.message || "Terjadi kesalahan.");
    }

    function setBusy(button, on, label) {
        if (!button) return;
        if (on) {
            button.dataset.label = button.textContent;
            button.textContent = label || "Menyimpan...";
        } else if (button.dataset.label) {
            button.textContent = button.dataset.label;
        }
        button.disabled = on;
        button.setAttribute("aria-busy", on ? "true" : "false");
    }

    /* ---------------- Daftar produk ---------------- */

    function setTableMessage(text, retry) {
        tableBody.innerHTML = '<tr class="pr-empty"><td colspan="6">' + escapeHtml(text) +
            (retry ? '<button type="button" class="pr-link-btn" data-action="retry">Coba lagi</button>' : "") +
            "</td></tr>";
    }

    function loadProducts() {
        var no = ++listNo;
        tableBody.setAttribute("aria-busy", "true");
        if (!products.length) setTableMessage("Memuat produk...");

        if (!Api) {
            setTableMessage("api-client.js belum dimuat. Muat ulang halaman.");
            return Promise.resolve();
        }
        return Api.get("/api/admin/produk" + query({
            q: state.search.trim(),
            kategori_id: state.category,
            status: state.status,
            sort: "terbaru",
            page: state.page,
            per_page: PAGE_SIZE
        })).then(function (res) {
            if (no !== listNo) return;
            tableBody.removeAttribute("aria-busy");
            if (!res.ok) {
                products = [];
                paging = { total: 0, totalPages: 0 };
                setTableMessage(res.message || "Produk gagal dimuat.", res.status !== 401 && res.status !== 403);
                renderFooter();
                return;
            }
            var data = res.data || {};
            products = data.items || [];
            var pg = data.pagination || {};
            paging = { total: pg.total || 0, totalPages: pg.total_pages || 0 };
            // Halaman melewati batas (mis. setelah hapus): mundur satu halaman
            if (!products.length && state.page > 1 && paging.totalPages && state.page > paging.totalPages) {
                state.page = paging.totalPages;
                return loadProducts();
            }
            render();
        });
    }

    function thumbHtml(path, name) {
        var src = imageSrc(path);
        if (src) {
            return '<div class="pr-thumb"><img src="' + escapeHtml(src) + '" alt="' + escapeHtml(name) + '"></div>';
        }
        return '<div class="pr-thumb" title="Belum ada gambar">' + ICONS.image + '</div>';
    }

    function stockHtml(p) {
        return '<div class="pr-stock">' +
            '<strong class="' + (p.stok_tersedia > 0 ? "" : "is-empty") + '">' + formatNumber(p.stok_tersedia) + ' tersedia</strong>' +
            '<span>Fisik ' + formatNumber(p.stok) + ' · Reservasi ' + formatNumber(p.stok_direservasi) + '</span>' +
            '</div>';
    }

    function render() {
        var filtered = state.search.trim() || state.category !== "all" || state.status !== "all";

        if (products.length === 0) {
            setTableMessage(filtered
                ? "Tidak ada produk yang cocok dengan pencarian atau filter."
                : "Belum ada produk. Klik “Add Product” untuk menambahkan.");
        } else {
            tableBody.innerHTML = products.map(function (p) {
                var isActive = p.status_produk === "Active";
                var next = isActive ? "Draft" : "Active";
                var id = escapeHtml(p.produk_id);
                return (
                    '<tr>' +
                        '<td><div class="pr-product">' +
                            thumbHtml(p.gambar_produk, p.nama_produk) +
                            '<div class="pr-product-text">' +
                                '<p class="pr-product-name" title="' + escapeHtml(p.nama_produk) + '">' + escapeHtml(p.nama_produk) + '</p>' +
                                '<p class="pr-product-desc" title="' + escapeHtml(p.deskripsi) + '">' + escapeHtml(p.deskripsi || "-") + '</p>' +
                            '</div>' +
                        '</div></td>' +
                        '<td><span class="pr-category">' + escapeHtml(p.nama_kategori) + '</span></td>' +
                        '<td><span class="pr-price">' + formatRupiah(p.harga) + '</span></td>' +
                        '<td>' + stockHtml(p) + '</td>' +
                        '<td><button type="button" class="pr-status" data-action="toggle" data-id="' + id + '" ' +
                            'title="Klik untuk mengubah ke ' + next + '" ' +
                            'aria-label="Status ' + escapeHtml(p.status_produk) + '. Klik untuk mengubah ke ' + next + '">' +
                            '<i class="pr-dot ' + (isActive ? "pr-dot-active" : "pr-dot-draft") + '"></i>' + escapeHtml(p.status_produk) +
                        '</button></td>' +
                        '<td><div class="pr-actions">' +
                            '<button type="button" class="pr-icon-action" data-action="edit" data-id="' + id + '" aria-label="Edit ' + escapeHtml(p.nama_produk) + '" title="Edit">' + ICONS.edit + '</button>' +
                            '<button type="button" class="pr-icon-action is-danger" data-action="delete" data-id="' + id + '" aria-label="Delete ' + escapeHtml(p.nama_produk) + '" title="Delete">' + ICONS.trash + '</button>' +
                        '</div></td>' +
                    '</tr>'
                );
            }).join("");
        }
        renderFooter();
    }

    function renderFooter() {
        var total = paging.total;
        var totalPages = Math.max(1, paging.totalPages);
        var start = (state.page - 1) * PAGE_SIZE;

        showingText.textContent = total === 0
            ? "Showing 0 of 0 products"
            : "Showing " + (start + 1) + " to " + (start + products.length) + " of " + total + " products";

        var html = '<button type="button" class="pr-page-btn is-arrow" data-page="' + (state.page - 1) + '" aria-label="Previous page"' + (state.page <= 1 ? " disabled" : "") + '>' + ICONS.prev + '</button>';
        for (var i = 1; i <= totalPages; i++) {
            html += '<button type="button" class="pr-page-btn' + (i === state.page ? " is-current" : "") + '" data-page="' + i + '"' +
                (i === state.page ? ' aria-current="page"' : "") + ' aria-label="Page ' + i + '">' + i + '</button>';
        }
        html += '<button type="button" class="pr-page-btn is-arrow" data-page="' + (state.page + 1) + '" aria-label="Next page"' + (state.page >= totalPages ? " disabled" : "") + '>' + ICONS.next + '</button>';
        pagination.innerHTML = html;

        var activeFilters = (state.category !== "all" ? 1 : 0) + (state.status !== "all" ? 1 : 0);
        filterCount.textContent = activeFilters;
        filterCount.hidden = activeFilters === 0;
        filterBtn.classList.toggle("is-active", activeFilters > 0);
    }

    /* ---------------- Kategori (data) ---------------- */

    function loadCategories() {
        if (!Api) return Promise.resolve();
        return Api.get("/api/admin/kategori").then(function (res) {
            if (!res.ok) {
                showToast("Kategori gagal dimuat: " + (res.message || "coba lagi."));
                return;
            }
            categories = Array.isArray(res.data) ? res.data : [];
            renderCategoryChips();
            renderCategoryOptions();
            renderCategoryList();
        });
    }

    function renderCategoryChips() {
        if (state.category !== "all" && !findCategory(state.category)) state.category = "all";
        categoryChips.innerHTML = '<button type="button" class="pr-chip" data-value="all">All</button>' +
            categories.map(function (k) {
                return '<button type="button" class="pr-chip" data-value="' + escapeHtml(k.kategori_id) + '">' +
                    escapeHtml(k.nama_kategori) + '</button>';
            }).join("");
        syncChips();
    }

    function renderCategoryOptions() {
        var current = categoryInput.value;
        categoryInput.innerHTML = categories.length
            ? categories.map(function (k) {
                return '<option value="' + escapeHtml(k.kategori_id) + '">' + escapeHtml(k.nama_kategori) + '</option>';
            }).join("")
            : '<option value="">Belum ada kategori</option>';
        if (current && findCategory(current)) categoryInput.value = current;
    }

    /* ---------------- Search ---------------- */

    searchInput.addEventListener("input", function () {
        state.search = this.value;
        state.page = 1;
        clearTimeout(searchTimer);
        searchTimer = setTimeout(loadProducts, 300);
    });

    /* ---------------- Filter ---------------- */

    function setFilterPanel(open) {
        filterPanel.hidden = !open;
        filterBtn.setAttribute("aria-expanded", open ? "true" : "false");
    }

    function syncChips() {
        document.querySelectorAll(".pr-chips").forEach(function (group) {
            var key = group.getAttribute("data-filter");
            group.querySelectorAll(".pr-chip").forEach(function (chip) {
                var on = chip.getAttribute("data-value") === String(state[key]);
                chip.classList.toggle("is-active", on);
                chip.setAttribute("aria-pressed", on ? "true" : "false");
            });
        });
    }

    filterBtn.addEventListener("click", function (e) {
        e.stopPropagation();
        setFilterPanel(filterPanel.hidden);
    });

    filterPanel.addEventListener("click", function (e) {
        e.stopPropagation();
        var chip = e.target.closest(".pr-chip");
        if (!chip) return;
        var key = chip.parentElement.getAttribute("data-filter");
        state[key] = chip.getAttribute("data-value");
        state.page = 1;
        syncChips();
        loadProducts();
    });

    $("filterReset").addEventListener("click", function () {
        state.category = "all";
        state.status = "all";
        state.page = 1;
        syncChips();
        loadProducts();
    });

    document.addEventListener("click", function () {
        if (!filterPanel.hidden) setFilterPanel(false);
    });

    /* ---------------- Pagination ---------------- */

    pagination.addEventListener("click", function (e) {
        var btn = e.target.closest(".pr-page-btn");
        if (!btn || btn.disabled) return;
        state.page = Number(btn.getAttribute("data-page"));
        loadProducts();
    });

    /* ---------------- Aksi tabel ---------------- */

    function changeStatus(product, status, button) {
        if (button) button.disabled = true;
        return Api.patch("/api/admin/produk/" + product.produk_id, { status_produk: status }).then(function (res) {
            if (button) button.disabled = false;
            if (!res.ok) {
                showToast(firstError(res));
                return res;
            }
            showToast("Status “" + res.data.nama_produk + "” diubah menjadi " + res.data.status_produk + ".");
            return loadProducts().then(function () { return res; });
        });
    }

    tableBody.addEventListener("click", function (e) {
        var btn = e.target.closest("[data-action]");
        if (!btn) return;
        var action = btn.getAttribute("data-action");
        if (action === "retry") { loadProducts(); return; }
        var product = findProduct(btn.getAttribute("data-id"));
        if (!product) return;

        if (action === "edit") openProductModal(product);
        if (action === "delete") openDeleteModal(product);
        if (action === "toggle") {
            changeStatus(product, product.status_produk === "Active" ? "Draft" : "Active", btn);
        }
    });

    /* ---------------- Modal umum ---------------- */

    function openModal(modal, focusEl) {
        lastFocused = document.activeElement;
        modal.hidden = false;
        document.body.style.overflow = "hidden";
        if (focusEl) setTimeout(function () { focusEl.focus(); }, 0);
    }

    function closeModal(modal) {
        if (busy) return; // jangan tutup saat permintaan berjalan
        modal.hidden = true;
        document.body.style.overflow = "";
        if (lastFocused && document.body.contains(lastFocused)) lastFocused.focus();
    }

    [productModal, deleteModal, categoryModal].forEach(function (modal) {
        modal.addEventListener("click", function (e) {
            if (e.target.closest("[data-close]")) closeModal(modal);
        });
    });

    document.addEventListener("keydown", function (e) {
        if (e.key !== "Escape") return;
        if (!productModal.hidden) closeModal(productModal);
        else if (!deleteModal.hidden) closeModal(deleteModal);
        else if (!categoryModal.hidden) closeModal(categoryModal);
        else if (!filterPanel.hidden) setFilterPanel(false);
    });

    /* ---------------- Add / Edit ---------------- */

    var previewUrl = null;

    function setPreview(src) {
        if (previewUrl && src !== previewUrl) { URL.revokeObjectURL(previewUrl); previewUrl = null; }
        imagePreview.innerHTML = src
            ? '<img src="' + escapeHtml(src) + '" alt="Preview">'
            : ICONS.image;
        removeImageBtn.hidden = !src;
    }

    function showError(field, input, message) {
        $(field + "Error").textContent = message || "";
        if (input) input.classList.toggle("is-invalid", !!message);
    }

    function clearErrors() {
        showError("name", nameInput, "");
        showError("desc", descInput, "");
        showError("price", priceInput, "");
        showError("category", categoryInput, "");
        showError("stock", stockInput, "");
        showError("image", null, "");
    }

    function openProductModal(product) {
        editing = product;
        pendingFile = null;
        removeImage = false;
        modalTitle.textContent = product ? "Edit Product" : "Add Product";
        productForm.reset();
        clearErrors();
        renderCategoryOptions();

        nameInput.value = product ? product.nama_produk : "";
        descInput.value = product ? (product.deskripsi || "") : "";
        if (product) categoryInput.value = String(product.kategori_id);
        else if (state.category !== "all") categoryInput.value = state.category;
        priceInput.value = product ? Math.round(product.harga) : "";
        var status = product ? product.status_produk : "Active";
        productForm.querySelector('input[name="productStatus"][value="' + status + '"]').checked = true;
        setPreview(product ? imageSrc(product.gambar_produk) : "");

        // Stok awal hanya saat Add; saat Edit stok hanya ditampilkan
        $("stockField").hidden = !!product;
        $("stockInfoField").hidden = !product;
        stockInput.value = product ? "" : "0";
        if (product) {
            $("stockInfo").textContent = "Fisik " + formatNumber(product.stok) +
                " · Reservasi " + formatNumber(product.stok_direservasi) +
                " · Tersedia " + formatNumber(product.stok_tersedia) +
                ". Ubah stok melalui Manage Inventory agar tercatat di riwayat mutasi.";
        }

        openModal(productModal, nameInput);
    }

    $("addProductBtn").addEventListener("click", function () {
        openProductModal(null);
    });

    removeImageBtn.addEventListener("click", function () {
        pendingFile = null;
        imageInput.value = "";
        removeImage = !!(editing && editing.gambar_produk);
        showError("image", null, "");
        setPreview("");
    });

    imageInput.addEventListener("change", function () {
        var file = this.files && this.files[0];
        showError("image", null, "");
        if (!file) return;
        // Pemeriksaan awal; validasi utama (isi file, ukuran piksel) tetap di backend
        if (IMAGE_TYPES.indexOf(file.type) === -1 || !/\.(jpe?g|png|webp)$/i.test(file.name)) {
            showError("image", null, "File harus berupa gambar JPG, PNG, atau WEBP.");
            this.value = "";
            return;
        }
        if (file.size > MAX_IMAGE_BYTES) {
            showError("image", null, "Ukuran gambar maksimal 5 MB.");
            this.value = "";
            return;
        }
        pendingFile = file;
        removeImage = false;
        previewUrl = URL.createObjectURL(file);
        setPreview(previewUrl);
    });

    function validate() {
        clearErrors();
        var ok = true;

        if (!nameInput.value.trim()) {
            showError("name", nameInput, "Nama produk wajib diisi.");
            ok = false;
        }
        if (!descInput.value.trim()) {
            showError("desc", descInput, "Deskripsi wajib diisi.");
            ok = false;
        }
        if (!categoryInput.value) {
            showError("category", categoryInput, "Pilih kategori. Tambahkan kategori lewat Manage Categories.");
            ok = false;
        }
        var price = Number(priceInput.value);
        if (!priceInput.value || !isFinite(price) || price <= 0 || Math.floor(price) !== price) {
            showError("price", priceInput, "Harga harus berupa angka bulat lebih dari 0.");
            ok = false;
        }
        if (!editing) {
            var stock = Number(stockInput.value || 0);
            if (!isFinite(stock) || stock < 0 || Math.floor(stock) !== stock) {
                showError("stock", stockInput, "Stok awal harus angka bulat 0 atau lebih.");
                ok = false;
            }
        }

        if (!ok) {
            var firstInvalid = productForm.querySelector(".is-invalid");
            if (firstInvalid) firstInvalid.focus();
        }
        return ok;
    }

    var FIELD_MAP = {
        nama_produk: ["name", nameInput],
        deskripsi: ["desc", descInput],
        harga: ["price", priceInput],
        kategori_id: ["category", categoryInput],
        stok: ["stock", stockInput],
        gambar: ["image", null]
    };

    function showServerErrors(res) {
        var errs = res.errors || {};
        var shown = false;
        Object.keys(errs).forEach(function (k) {
            if (FIELD_MAP[k] && typeof errs[k] === "string") {
                showError(FIELD_MAP[k][0], FIELD_MAP[k][1], errs[k]);
                shown = true;
            }
        });
        if (!shown) showToast(res.message || "Produk gagal disimpan.");
    }

    // Gambar diproses SETELAH data produk tersimpan
    function syncImage(product) {
        if (pendingFile) {
            var form = new FormData();
            form.append("gambar", pendingFile);
            return Api.upload("/api/admin/produk/" + product.produk_id + "/gambar", form).then(function (res) {
                return { ok: res.ok, message: res.ok ? "" : firstError(res) };
            });
        }
        if (removeImage && product.gambar_produk) {
            return Api.del("/api/admin/produk/" + product.produk_id + "/gambar").then(function (res) {
                return { ok: res.ok, message: res.ok ? "" : firstError(res) };
            });
        }
        return Promise.resolve({ ok: true });
    }

    productForm.addEventListener("submit", function (e) {
        e.preventDefault();
        if (busy || !validate()) return;

        var body = {
            nama_produk: nameInput.value.trim(),
            deskripsi: descInput.value.trim(),
            kategori_id: Number(categoryInput.value),
            harga: Number(priceInput.value),
            status_produk: productForm.querySelector('input[name="productStatus"]:checked').value
        };
        if (!editing) body.stok = Number(stockInput.value || 0);

        var wasEditing = !!editing;
        busy = true;
        setBusy(saveBtn, true);

        var request = wasEditing
            ? Api.patch("/api/admin/produk/" + editing.produk_id, body)
            : Api.post("/api/admin/produk", body);

        request.then(function (res) {
            if (!res.ok) {
                busy = false;
                setBusy(saveBtn, false);
                showServerErrors(res);
                return;
            }
            var saved = res.data;
            return syncImage(saved).then(function (img) {
                busy = false;
                setBusy(saveBtn, false);
                if (!img.ok) {
                    // Data produk sudah tersimpan; tetap di modal (mode Edit) agar gambar bisa dicoba lagi
                    editing = saved;
                    modalTitle.textContent = "Edit Product";
                    $("stockField").hidden = true;
                    pendingFile = null;
                    imageInput.value = "";
                    showError("image", null, "Produk tersimpan, tetapi gambar gagal: " + img.message);
                    setPreview(imageSrc(saved.gambar_produk));
                    loadProducts();
                    loadCategories();
                    return;
                }
                closeModal(productModal);
                if (!wasEditing) state.page = 1;
                loadProducts();
                loadCategories(); // jumlah produk per kategori
                showToast(wasEditing ? "Produk berhasil diperbarui." : "Produk berhasil ditambahkan.");
            });
        });
    });

    /* ---------------- Delete ---------------- */

    function openDeleteModal(product) {
        deleting = product;
        deleteTitle.textContent = "Delete Product?";
        deleteText.textContent = "“" + product.nama_produk + "” akan dihapus dari katalog. Tindakan ini tidak dapat dibatalkan.";
        confirmDeleteBtn.hidden = false;
        draftInsteadBtn.hidden = true;
        openModal(deleteModal, deleteModal.querySelector(".pr-btn-outline"));
    }

    confirmDeleteBtn.addEventListener("click", function () {
        if (!deleting || busy) return;
        var product = deleting;
        busy = true;
        setBusy(confirmDeleteBtn, true, "Menghapus...");
        Api.del("/api/admin/produk/" + product.produk_id).then(function (res) {
            busy = false;
            setBusy(confirmDeleteBtn, false);
            if (res.status === 409) {
                // Produk punya riwayat pesanan/stok: backend menolak, sarankan Draft
                deleteTitle.textContent = "Produk tidak dapat dihapus";
                deleteText.textContent = res.message;
                confirmDeleteBtn.hidden = true;
                draftInsteadBtn.hidden = product.status_produk === "Draft";
                if (!draftInsteadBtn.hidden) draftInsteadBtn.focus();
                return;
            }
            if (!res.ok) {
                showToast(res.message || "Produk gagal dihapus.");
                return;
            }
            closeModal(deleteModal);
            deleting = null;
            loadProducts();
            loadCategories();
            showToast("“" + product.nama_produk + "” berhasil dihapus.");
        });
    });

    draftInsteadBtn.addEventListener("click", function () {
        if (!deleting || busy) return;
        var product = deleting;
        busy = true;
        setBusy(draftInsteadBtn, true);
        changeStatus(product, "Draft").then(function (res) {
            busy = false;
            setBusy(draftInsteadBtn, false);
            if (res && res.ok) {
                deleting = null;
                closeModal(deleteModal);
            }
        });
    });

    /* ---------------- Kelola kategori ---------------- */

    function renderCategoryList() {
        if (!categories.length) {
            categoryList.innerHTML = '<li class="pr-category-empty">Belum ada kategori.</li>';
            return;
        }
        categoryList.innerHTML = categories.map(function (k) {
            var id = escapeHtml(k.kategori_id);
            return '<li>' +
                '<div><p>' + escapeHtml(k.nama_kategori) + '</p>' +
                '<span class="pr-category-count">' + formatNumber(k.jumlah_produk) + ' produk</span></div>' +
                '<div class="pr-actions">' +
                    '<button type="button" class="pr-icon-action" data-cat-action="edit" data-id="' + id + '" aria-label="Ubah kategori ' + escapeHtml(k.nama_kategori) + '" title="Edit">' + ICONS.edit + '</button>' +
                    '<button type="button" class="pr-icon-action is-danger" data-cat-action="delete" data-id="' + id + '" aria-label="Hapus kategori ' + escapeHtml(k.nama_kategori) + '"' +
                        (k.jumlah_produk ? ' disabled title="Masih dipakai produk"' : ' title="Delete"') + '>' + ICONS.trash + '</button>' +
                '</div></li>';
        }).join("");
    }

    function resetCategoryForm() {
        editingCategory = null;
        categoryForm.reset();
        $("categoryFormLabel").textContent = "New Category";
        saveCategoryBtn.textContent = "Add";
        cancelCategoryEdit.hidden = true;
        showError("categoryName", categoryName, "");
    }

    $("manageCategoryBtn").addEventListener("click", function () {
        resetCategoryForm();
        renderCategoryList();
        openModal(categoryModal, categoryName);
        loadCategories();
    });

    cancelCategoryEdit.addEventListener("click", resetCategoryForm);

    categoryList.addEventListener("click", function (e) {
        var btn = e.target.closest("[data-cat-action]");
        if (!btn || btn.disabled || busy) return;
        var kategori = findCategory(btn.getAttribute("data-id"));
        if (!kategori) return;

        if (btn.getAttribute("data-cat-action") === "edit") {
            editingCategory = kategori;
            categoryName.value = kategori.nama_kategori;
            $("categoryFormLabel").textContent = "Rename “" + kategori.nama_kategori + "”";
            saveCategoryBtn.textContent = "Save";
            cancelCategoryEdit.hidden = false;
            showError("categoryName", categoryName, "");
            categoryName.focus();
            return;
        }

        if (!window.confirm("Hapus kategori “" + kategori.nama_kategori + "”?")) return;
        busy = true;
        btn.disabled = true;
        Api.del("/api/admin/kategori/" + kategori.kategori_id).then(function (res) {
            busy = false;
            btn.disabled = false;
            if (!res.ok) {
                showError("categoryName", null, res.message || "Kategori gagal dihapus.");
                return;
            }
            if (editingCategory && editingCategory.kategori_id === kategori.kategori_id) resetCategoryForm();
            showToast("Kategori “" + kategori.nama_kategori + "” dihapus.");
            loadCategories();
        });
    });

    categoryForm.addEventListener("submit", function (e) {
        e.preventDefault();
        if (busy) return;
        var nama = categoryName.value.trim();
        if (!nama) {
            showError("categoryName", categoryName, "Nama kategori wajib diisi.");
            categoryName.focus();
            return;
        }
        showError("categoryName", categoryName, "");
        busy = true;
        setBusy(saveCategoryBtn, true, "...");
        var isEdit = !!editingCategory;
        var request = isEdit
            ? Api.patch("/api/admin/kategori/" + editingCategory.kategori_id, { nama_kategori: nama })
            : Api.post("/api/admin/kategori", { nama_kategori: nama });
        request.then(function (res) {
            busy = false;
            setBusy(saveCategoryBtn, false);
            if (!res.ok) {
                showError("categoryName", categoryName, (res.errors && res.errors.nama_kategori) || res.message || "Kategori gagal disimpan.");
                return;
            }
            showToast(isEdit ? "Kategori diperbarui." : "Kategori “" + res.data.nama_kategori + "” ditambahkan.");
            resetCategoryForm();
            loadCategories();
            if (isEdit) loadProducts(); // nama kategori di tabel
        });
    });

    /* Sidebar mobile ditangani admin-shell.js (sama di semua halaman Admin) */

    /* ---------------- Init ---------------- */

    syncChips();
    renderFooter();
    loadCategories();
    loadProducts();
})();
