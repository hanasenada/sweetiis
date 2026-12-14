/* =========================================================
   SWEETIIS ADMIN - PRODUCT MANAGEMENT
   Data produk berasal dari katalog bersama ../products-data.js
   (window.SweetiisCatalog), disimpan di localStorage dengan key
   "sweetiisProducts" - sejalan dengan keranjang Customer ("cart").
========================================================= */

(function () {
    "use strict";

    var Catalog = window.SweetiisCatalog;
    var IMAGE_BASE = "../";   // halaman ini berada di folder admin/
    var PAGE_SIZE = 6;        // 15 produk -> 3 halaman
    var MAX_IMAGE_SIDE = 320; // px, gambar upload diperkecil agar muat di localStorage

    var ICONS = {
        image: '<svg class="db-icon" viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/></svg>',
        edit: '<svg class="db-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>',
        trash: '<svg class="db-icon" viewBox="0 0 24 24" aria-hidden="true"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/></svg>',
        prev: '<svg class="db-icon" viewBox="0 0 24 24" aria-hidden="true"><polyline points="15 18 9 12 15 6"/></svg>',
        next: '<svg class="db-icon" viewBox="0 0 24 24" aria-hidden="true"><polyline points="9 18 15 12 9 6"/></svg>'
    };

    /* ---------------- State ---------------- */

    var products = loadProducts();
    var state = {
        search: "",
        category: "all",
        status: "all",
        page: 1
    };
    var editingId = null;     // null = mode Add
    var deletingId = null;
    var formImage = "";       // gambar yang sedang dipilih di form
    var lastFocused = null;   // untuk mengembalikan fokus setelah modal ditutup

    /* ---------------- Elemen ---------------- */

    var $ = function (id) { return document.getElementById(id); };

    var tableBody = $("productTableBody");
    var showingText = $("showingText");
    var pagination = $("pagination");
    var searchInput = $("productSearch");
    var filterBtn = $("filterBtn");
    var filterPanel = $("filterPanel");
    var filterCount = $("filterCount");

    var productModal = $("productModal");
    var productForm = $("productForm");
    var modalTitle = $("productModalTitle");
    var nameInput = $("productName");
    var descInput = $("productDesc");
    var categoryInput = $("productCategory");
    var priceInput = $("productPrice");
    var imageInput = $("productImage");
    var imagePreview = $("imagePreview");
    var removeImageBtn = $("removeImageBtn");

    var deleteModal = $("deleteModal");
    var deleteText = $("deleteModalText");
    var toastEl = $("toast");

    /* ---------------- Storage ---------------- */

    function loadProducts() {
        return Catalog.load();
    }

    function saveProducts(list) {
        list = list || products;
        // Stok dikelola halaman Manage Inventory & verifikasi pesanan.
        // Ambil stok terbaru dari penyimpanan agar halaman ini (yang mungkin
        // sudah lama terbuka) tidak menimpa stok dengan nilai lama.
        var latest = {};
        Catalog.load().forEach(function (p) { latest[p.id] = p.stock; });
        list.forEach(function (p) {
            if (typeof latest[p.id] === "number") p.stock = latest[p.id];
            else if (typeof p.stock !== "number") p.stock = 0; // produk baru
        });
        if (Catalog.save(list)) return true;
        showToast("Penyimpanan browser penuh. Coba gunakan gambar yang lebih kecil.");
        return false;
    }

    // Path gambar katalog relatif dari root ("images/...") -> "../images/..."
    function imageSrc(image) {
        return Catalog.resolveImage(image, IMAGE_BASE);
    }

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

    function findProduct(id) {
        for (var i = 0; i < products.length; i++) {
            if (products[i].id === id) return products[i];
        }
        return null;
    }

    var toastTimer = null;
    function showToast(message) {
        toastEl.textContent = message;
        toastEl.hidden = false;
        clearTimeout(toastTimer);
        toastTimer = setTimeout(function () { toastEl.hidden = true; }, 2600);
    }

    /* ---------------- Render ---------------- */

    function getFilteredProducts() {
        var q = state.search.trim().toLowerCase();
        return products.filter(function (p) {
            if (q && p.name.toLowerCase().indexOf(q) === -1) return false;
            if (state.category !== "all" && p.category !== state.category) return false;
            if (state.status !== "all" && p.status !== state.status) return false;
            return true;
        });
    }

    function thumbHtml(image, name) {
        if (image) {
            return '<div class="pr-thumb"><img src="' + escapeHtml(imageSrc(image)) + '" alt="' + escapeHtml(name) + '"></div>';
        }
        return '<div class="pr-thumb" title="Belum ada gambar">' + ICONS.image + '</div>';
    }

    function render() {
        var list = getFilteredProducts();
        var total = list.length;
        var totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

        if (state.page > totalPages) state.page = totalPages;
        if (state.page < 1) state.page = 1;

        var start = (state.page - 1) * PAGE_SIZE;
        var pageItems = list.slice(start, start + PAGE_SIZE);

        // Tabel
        if (pageItems.length === 0) {
            var msg = products.length === 0
                ? "Belum ada produk. Klik “Add Product” untuk menambahkan."
                : "Tidak ada produk yang cocok dengan pencarian atau filter.";
            tableBody.innerHTML = '<tr class="pr-empty"><td colspan="5">' + msg + '</td></tr>';
        } else {
            tableBody.innerHTML = pageItems.map(function (p) {
                var isActive = p.status === "Active";
                return (
                    '<tr>' +
                        '<td><div class="pr-product">' +
                            thumbHtml(p.image, p.name) +
                            '<div class="pr-product-text">' +
                                '<p class="pr-product-name" title="' + escapeHtml(p.name) + '">' + escapeHtml(p.name) + '</p>' +
                                '<p class="pr-product-desc" title="' + escapeHtml(p.description) + '">' + escapeHtml(p.description) + '</p>' +
                            '</div>' +
                        '</div></td>' +
                        '<td><span class="pr-category">' + escapeHtml(p.category) + '</span></td>' +
                        '<td><span class="pr-price">' + formatRupiah(p.price) + '</span></td>' +
                        '<td><button type="button" class="pr-status" data-action="toggle" data-id="' + escapeHtml(p.id) + '" ' +
                            'title="Klik untuk mengubah ke ' + (isActive ? "Draft" : "Active") + '" ' +
                            'aria-label="Status ' + p.status + '. Klik untuk mengubah ke ' + (isActive ? "Draft" : "Active") + '">' +
                            '<i class="pr-dot ' + (isActive ? "pr-dot-active" : "pr-dot-draft") + '"></i>' + p.status +
                        '</button></td>' +
                        '<td><div class="pr-actions">' +
                            '<button type="button" class="pr-icon-action" data-action="edit" data-id="' + escapeHtml(p.id) + '" aria-label="Edit ' + escapeHtml(p.name) + '" title="Edit">' + ICONS.edit + '</button>' +
                            '<button type="button" class="pr-icon-action is-danger" data-action="delete" data-id="' + escapeHtml(p.id) + '" aria-label="Delete ' + escapeHtml(p.name) + '" title="Delete">' + ICONS.trash + '</button>' +
                        '</div></td>' +
                    '</tr>'
                );
            }).join("");
        }

        // Info jumlah
        showingText.textContent = total === 0
            ? "Showing 0 of 0 products"
            : "Showing " + (start + 1) + " to " + (start + pageItems.length) + " of " + total + " products";

        // Pagination
        var html = '<button type="button" class="pr-page-btn is-arrow" data-page="' + (state.page - 1) + '" aria-label="Previous page"' + (state.page === 1 ? " disabled" : "") + '>' + ICONS.prev + '</button>';
        for (var i = 1; i <= totalPages; i++) {
            html += '<button type="button" class="pr-page-btn' + (i === state.page ? " is-current" : "") + '" data-page="' + i + '"' +
                (i === state.page ? ' aria-current="page"' : "") + ' aria-label="Page ' + i + '">' + i + '</button>';
        }
        html += '<button type="button" class="pr-page-btn is-arrow" data-page="' + (state.page + 1) + '" aria-label="Next page"' + (state.page === totalPages ? " disabled" : "") + '>' + ICONS.next + '</button>';
        pagination.innerHTML = html;

        // Indikator filter
        var activeFilters = (state.category !== "all" ? 1 : 0) + (state.status !== "all" ? 1 : 0);
        filterCount.textContent = activeFilters;
        filterCount.hidden = activeFilters === 0;
        filterBtn.classList.toggle("is-active", activeFilters > 0);
    }

    /* ---------------- Search ---------------- */

    searchInput.addEventListener("input", function () {
        state.search = this.value;
        state.page = 1;
        render();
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
                var on = chip.getAttribute("data-value") === state[key];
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
        render();
    });

    $("filterReset").addEventListener("click", function () {
        state.category = "all";
        state.status = "all";
        state.page = 1;
        syncChips();
        render();
    });

    document.addEventListener("click", function () {
        if (!filterPanel.hidden) setFilterPanel(false);
    });

    /* ---------------- Pagination ---------------- */

    pagination.addEventListener("click", function (e) {
        var btn = e.target.closest(".pr-page-btn");
        if (!btn || btn.disabled) return;
        state.page = Number(btn.getAttribute("data-page"));
        render();
    });

    /* ---------------- Aksi tabel ---------------- */

    tableBody.addEventListener("click", function (e) {
        var btn = e.target.closest("[data-action]");
        if (!btn) return;
        var id = btn.getAttribute("data-id");
        var product = findProduct(id);
        if (!product) return;

        var action = btn.getAttribute("data-action");
        if (action === "edit") openProductModal(product);
        if (action === "delete") openDeleteModal(product);
        if (action === "toggle") {
            product.status = product.status === "Active" ? "Draft" : "Active";
            saveProducts();
            render();
            showToast("Status “" + product.name + "” diubah menjadi " + product.status + ".");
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
        modal.hidden = true;
        document.body.style.overflow = "";
        if (lastFocused && document.body.contains(lastFocused)) lastFocused.focus();
    }

    [productModal, deleteModal].forEach(function (modal) {
        modal.addEventListener("click", function (e) {
            if (e.target.closest("[data-close]")) closeModal(modal);
        });
    });

    document.addEventListener("keydown", function (e) {
        if (e.key !== "Escape") return;
        if (!productModal.hidden) closeModal(productModal);
        else if (!deleteModal.hidden) closeModal(deleteModal);
        else if (!filterPanel.hidden) setFilterPanel(false);
    });

    /* ---------------- Add / Edit ---------------- */

    function setPreview(image) {
        formImage = image || "";
        imagePreview.innerHTML = formImage
            ? '<img src="' + escapeHtml(imageSrc(formImage)) + '" alt="Preview">'
            : ICONS.image;
        removeImageBtn.hidden = !formImage;
    }

    function clearErrors() {
        ["name", "desc", "price"].forEach(function (k) { $(k + "Error").textContent = ""; });
        [nameInput, descInput, priceInput].forEach(function (el) { el.classList.remove("is-invalid"); });
    }

    function openProductModal(product) {
        editingId = product ? product.id : null;
        modalTitle.textContent = product ? "Edit Product" : "Add Product";
        productForm.reset();
        clearErrors();

        nameInput.value = product ? product.name : "";
        descInput.value = product ? product.description : "";
        categoryInput.value = product ? product.category : "Makanan";
        priceInput.value = product ? product.price : "";
        var status = product ? product.status : "Active";
        productForm.querySelector('input[name="productStatus"][value="' + status + '"]').checked = true;
        setPreview(product ? product.image : "");

        openModal(productModal, nameInput);
    }

    $("addProductBtn").addEventListener("click", function () {
        openProductModal(null);
    });

    removeImageBtn.addEventListener("click", function () {
        setPreview("");
        imageInput.value = "";
    });

    imageInput.addEventListener("change", function () {
        var file = this.files && this.files[0];
        if (!file) return;
        if (!/^image\//.test(file.type)) {
            showToast("File harus berupa gambar (JPG atau PNG).");
            this.value = "";
            return;
        }

        var reader = new FileReader();
        reader.onload = function () {
            var img = new Image();
            img.onload = function () {
                var scale = Math.min(1, MAX_IMAGE_SIDE / Math.max(img.width, img.height));
                var canvas = document.createElement("canvas");
                canvas.width = Math.round(img.width * scale);
                canvas.height = Math.round(img.height * scale);
                var ctx = canvas.getContext("2d");
                ctx.fillStyle = "#ffffff";
                ctx.fillRect(0, 0, canvas.width, canvas.height);
                ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
                setPreview(canvas.toDataURL("image/jpeg", 0.82));
            };
            img.onerror = function () { showToast("Gambar tidak dapat dibaca."); };
            img.src = reader.result;
        };
        reader.readAsDataURL(file);
    });

    function validate() {
        clearErrors();
        var ok = true;

        if (!nameInput.value.trim()) {
            $("nameError").textContent = "Nama produk wajib diisi.";
            nameInput.classList.add("is-invalid");
            ok = false;
        }
        if (!descInput.value.trim()) {
            $("descError").textContent = "Deskripsi wajib diisi.";
            descInput.classList.add("is-invalid");
            ok = false;
        }
        var price = Number(priceInput.value);
        if (!priceInput.value || !isFinite(price) || price <= 0 || Math.floor(price) !== price) {
            $("priceError").textContent = "Harga harus berupa angka bulat lebih dari 0.";
            priceInput.classList.add("is-invalid");
            ok = false;
        }

        if (!ok) {
            var firstInvalid = productForm.querySelector(".is-invalid");
            if (firstInvalid) firstInvalid.focus();
        }
        return ok;
    }

    productForm.addEventListener("submit", function (e) {
        e.preventDefault();
        if (!validate()) return;

        var data = {
            name: nameInput.value.trim(),
            description: descInput.value.trim(),
            category: categoryInput.value,
            price: Number(priceInput.value),
            status: productForm.querySelector('input[name="productStatus"]:checked').value,
            image: formImage
        };

        var backup = JSON.stringify(products);

        if (editingId) {
            var product = findProduct(editingId);
            if (product) Object.keys(data).forEach(function (k) { product[k] = data[k]; });
        } else {
            data.id = "p" + Date.now();
            products.unshift(data); // produk baru tampil paling atas
            state.page = 1;
        }

        if (!saveProducts()) {
            products = JSON.parse(backup); // batalkan jika gagal disimpan
            return;
        }

        closeModal(productModal);
        render();
        showToast(editingId ? "Produk berhasil diperbarui." : "Produk berhasil ditambahkan.");
    });

    /* ---------------- Delete ---------------- */

    function openDeleteModal(product) {
        deletingId = product.id;
        deleteText.textContent = "“" + product.name + "” akan dihapus dari katalog. Tindakan ini tidak dapat dibatalkan.";
        openModal(deleteModal, deleteModal.querySelector(".pr-btn-outline"));
    }

    $("confirmDeleteBtn").addEventListener("click", function () {
        var product = findProduct(deletingId);
        products = products.filter(function (p) { return p.id !== deletingId; });
        saveProducts();
        closeModal(deleteModal);
        render();
        if (product) showToast("“" + product.name + "” berhasil dihapus.");
        deletingId = null;
    });

    /* Sidebar mobile ditangani admin-shell.js (sama di semua halaman Admin) */

    /* ---------------- Init ---------------- */

    syncChips();
    render();
})();
