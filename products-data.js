/* =========================================================
   SWEETIIS - KATALOG PRODUK (SUMBER DATA BERSAMA)

   Sumber kebenaran data produk untuk Admin dan Customer.
   Nama & harga mengikuti desain Figma (sama dengan
   database/03_insert_data.sql); gambar sesuai halaman Customer;
   deskripsi diambil dari halaman detail masing-masing produk.
   Harga di halaman Customer, detail, dan keranjang disamakan
   dengan data ini oleh price-sync.js.

   Penyimpanan: localStorage, key "sweetiisProducts"
   (sama seperti keranjang Customer yang memakai key "cart").

   Path gambar ditulis relatif dari ROOT website ("images/...").
   Halaman di subfolder (mis. admin/) memakai resolveImage().

   Struktur field disiapkan agar mudah dipetakan ke tabel
   "produk" di database/02_create_tables.sql nanti:
     name -> nama_produk, description -> deskripsi,
     category -> kategori.nama_kategori, price -> harga,
     status -> status_produk ('Active' | 'Draft').
========================================================= */

(function (global) {
    "use strict";

    var STORAGE_KEY = "sweetiisProducts";
    var VERSION_KEY = "sweetiisProductsVersion";
    // Naikkan angka ini jika katalog awal berubah, agar data lama diganti.
    // v8: stok produk (field "stock") sesuai PostgreSQL produk.stok
    // v7: foto Beef Mentai Rice & Mentai Chicken Rice ditukar sesuai Figma
    // v6: pemulihan dijalankan sekali lagi untuk katalog v5 (produk terhapus setelah v5)
    // v5: kembalikan produk bawaan yang terhapus (sekali jalan)
    // v4: nama Klapetart sesuai Figma; v3: harga sesuai Figma
    var CATALOG_VERSION = 8;

    // Stok awal 15 produk bawaan = nilai produk.stok di PostgreSQL
    // (diperiksa melalui pgAdmin pada 2026-12-04: 15 produk, stok 20, Active).
    // Produk baru dari Admin mulai dari stok 0 dan diisi lewat mutasi Masuk.
    var VERIFIED_STOCK = 20;
    var STOCK_SOURCE = { value: VERIFIED_STOCK, source: "PostgreSQL produk.stok", checkedAt: "2026-12-04" };

    // v6 -> v7: pemetaan foto yang tertukar (id produk -> [gambar lama, gambar benar])
    var IMAGE_FIXES = {
        "beef-mentai-rice": ["images/Beef mentai rice regular.jpeg", "images/mentai chicken rice.jpeg"],
        "mentai-chicken-rice": ["images/mentai chicken rice.jpeg", "images/Beef mentai rice regular.jpeg"]
    };

    // Penggantian nama produk (nama lama -> nama baru). Dipakai untuk
    // memperbarui data tersimpan tanpa menghapus perubahan dari Admin,
    // dan oleh price-sync.js untuk item lama di keranjang.
    var RENAMED = {
        "Klapatart Large": "Klapetart Large",
        "Klapatart Oval": "Klapetart Oval",
        "Mochimangga": "Mochi Mangga"
    };

    var DEFAULT_PRODUCTS = [
        {
            id: "brownie-box",
            name: "Brownie Box",
            category: "Makanan",
            price: 30000,
            status: "Active",
            image: "images/brownie.jpeg",
            detailPage: "product-detail.html",
            description: "Brownie cokelat premium dengan tekstur fudgy, lembut di dalam, dan kaya rasa cokelat di setiap gigitan."
        },
        {
            id: "beef-mentai-rice",
            name: "Beef Mentai Rice",
            category: "Makanan",
            price: 45000,
            status: "Active",
            image: "images/mentai chicken rice.jpeg",
            detailPage: "beef-mentai-detail.html",
            description: "Perpaduan nasi hangat, potongan daging sapi gurih, dan saus mentai creamy melimpah yang dibakar hingga harum, dalam porsi lebih besar yang bikin makan lebih puas, cocok dinikmati sendiri maupun sharing bersama orang tersayang."
        },
        {
            id: "cookies-classic",
            name: "Cookies Classic",
            category: "Makanan",
            price: 10000,
            status: "Active",
            image: "images/cookies.jpg",
            detailPage: "cookies-classic-detail.html",
            description: "Dengan tekstur renyah di luar dan lembut di dalam, dipadukan dengan chocolate chips premium yang manis dan lezat di setiap gigitan."
        },
        {
            id: "sate-taichan",
            name: "Sate Taichan",
            category: "Makanan",
            price: 35000,
            status: "Active",
            image: "images/sate taichan.jpeg",
            detailPage: "sate-taichan-detail.html",
            description: "Sate Taichan dengan daging ayam lembut yang dibakar sempurna, disajikan dengan nasi hangat dan sambal khas yang gurih pedas menggugah selera."
        },
        {
            id: "cappucino-cincau",
            name: "Cappucino Cincau",
            category: "Minuman",
            price: 15000,
            status: "Active",
            image: "images/cappucino cincau.jpeg",
            detailPage: "cappucino-cincau-detail.html",
            description: "Perpaduan kopi cappuccino creamy dan cincau lembut yang menyegarkan di setiap tegukan. Disajikan dingin dengan rasa manis yang pas."
        },
        {
            id: "klapatart-large",
            name: "Klapetart Large",
            category: "Makanan",
            price: 115000,
            status: "Active",
            image: "images/Klapatart Large.jpeg",
            detailPage: "klapatart-large-detail.html",
            description: "Hadir dalam porsi lebih besar dengan topping premium yang lebih melimpah, cocok untuk sharing bersama keluarga atau menemani momen spesial agar terasa lebih puas dan berkesan."
        },
        {
            id: "dimsum-mentai",
            name: "Dimsum Mentai",
            category: "Makanan",
            price: 60000,
            status: "Active",
            image: "images/dimsum mentai.jpeg",
            detailPage: "dimsum-mentai-detail.html",
            description: "Dimsum lembut dan saus mentai creamy melimpah yang dibakar hingga harum dan gurih, menghadirkan rasa savory dan lumer di setiap gigitan bikin menu satu ini jadi comfort food favorit yang nagih banget."
        },
        {
            id: "mango-sticky-rice",
            name: "Mango Sticky Rice",
            category: "Makanan",
            price: 30000,
            status: "Active",
            image: "images/mango sticky rice.jpeg",
            detailPage: "mango-sticky-rice-detail.html",
            description: "Perpaduan mangga manis segar, sticky rice lembut, dan saus creamy melimpah yang lumer di setiap suapan, bikin dessert ini jadi favorit untuk dinikmati kapan saja."
        },
        {
            id: "mentai-chicken-rice",
            name: "Mentai Chicken Rice",
            category: "Makanan",
            price: 130000,
            status: "Active",
            image: "images/Beef mentai rice regular.jpeg",
            detailPage: "mentai-chicken-rice-detail.html",
            description: "Dengan perpaduan nasi hangat, daging ayam lembut, dan saus mentai creamy yang gurih serta lumer di setiap gigitan."
        },
        {
            id: "mochi-mangga",
            name: "Mochi Mangga",
            category: "Makanan",
            price: 130000,
            status: "Active",
            image: "images/mochi mangga.jpg",
            detailPage: "mochi-mangga-detail.html",
            description: "Dengan tekstur lembut dan kenyal, mochi ini dipadukan isian whipped cream creamy serta potongan buah mangga segar yang lumer manis di setiap gigitan."
        },
        {
            id: "mango-smoothies",
            name: "Mango Smoothies",
            category: "Minuman",
            price: 30000,
            status: "Active",
            image: "images/mango smoothies.jpg",
            detailPage: "mango-smoothies-detail.html",
            description: "Dengan mangga segar, tekstur creamy lembut, dan topping melimpah yang menyegarkan di setiap tegukan. Manisnya yang pas bikin sekali coba langsung jatuh hati."
        },
        {
            id: "mochi-chocolate",
            name: "Mochi Chocolate",
            category: "Makanan",
            price: 110000,
            status: "Active",
            image: "images/mochi chocolate.jpg",
            detailPage: "mochi-chocolate-detail.html",
            description: "Dengan tekstur lembut dan kenyal serta isian cokelat creamy yang lumer di setiap gigitan. Rasa cokelatnya yang manis dan pas bikin dessert ini jadi favorit para pecinta chocolate."
        },
        {
            id: "sweet-choco",
            name: "Sweet Choco",
            category: "Minuman",
            price: 25000,
            status: "Active",
            image: "images/sweet choco.jpg",
            detailPage: "sweet-choco-detail.html",
            description: "Perpaduan rasa cokelat yang creamy dan manis yang pas, disajikan dingin untuk memberikan sensasi segar di setiap tegukan."
        },
        {
            id: "mochi-mix-isi-16",
            name: "Mochi Mix Isi 16",
            category: "Makanan",
            price: 210000,
            status: "Active",
            image: "images/mochi mix isi 16.jpg",
            detailPage: "mochi-mix-isi-16-detail.html",
            description: "Dengan pilihan rasa strawberry, cookies n cream, chocolate, dan strawberry chocolate dalam satu box, setiap mochi menghadirkan perpaduan rasa manis yang pas dengan isian melimpah yang bikin setiap gigitan terasa spesial."
        },
        {
            id: "klapatart-oval",
            name: "Klapetart Oval",
            category: "Makanan",
            price: 20000,
            status: "Active",
            image: "images/klapatart oval.jpeg",
            detailPage: "klapatart-oval-detail.html",
            description: "Perpaduan tekstur lembut, topping melimpah, dan rasa manis creamy yang lezat di setiap suapan, menghadirkan dessert premium yang cocok dinikmati kapan saja."
        }
    ];

    // Semua produk bawaan membawa stok terverifikasi (lihat VERIFIED_STOCK)
    DEFAULT_PRODUCTS.forEach(function (p) { p.stock = VERIFIED_STOCK; });

    function clone(value) {
        return JSON.parse(JSON.stringify(value));
    }

    // Produk bawaan: stok terverifikasi dari PostgreSQL; produk lain: 0
    function addInitialStock(list) {
        var defaultIds = {};
        DEFAULT_PRODUCTS.forEach(function (d) { defaultIds[d.id] = true; });
        list.forEach(function (p) {
            if (!p || typeof p.stock === "number") return;
            p.stock = defaultIds[p.id] ? VERIFIED_STOCK : 0;
        });
    }

    function save(list) {
        try {
            localStorage.setItem(STORAGE_KEY, JSON.stringify(list));
            localStorage.setItem(VERSION_KEY, String(CATALOG_VERSION));
            return true;
        } catch (e) {
            return false; // mis. penyimpanan penuh
        }
    }

    function normalizeName(name) {
        return String(name || "").replace(/\s+/g, " ").trim().toLowerCase();
    }

    // Posisi produk di katalog bawaan (berdasarkan id), -1 jika produk tambahan Admin
    function defaultIndex(product) {
        if (!product) return -1;
        for (var i = 0; i < DEFAULT_PRODUCTS.length; i++) {
            if (DEFAULT_PRODUCTS[i].id === product.id) return i;
        }
        return -1;
    }

    // v4 -> v5: kembalikan produk bawaan yang terhapus.
    // - Produk yang masih ada (cocok id ATAU nama) tidak diubah sama sekali.
    // - Produk yang dikembalikan memakai data asli (gambar, deskripsi, harga Figma).
    // - Disisipkan di posisi aslinya; urutan produk lain tidak berubah.
    function restoreMissingDefaults(list) {
        var restored = [];
        DEFAULT_PRODUCTS.forEach(function (def, i) {
            var exists = list.some(function (p) {
                return p && (p.id === def.id || normalizeName(p.name) === normalizeName(def.name));
            });
            if (exists) return;

            // Sisipkan setelah produk bawaan terakhir yang urutannya sebelum produk ini
            var pos = -1;
            for (var j = 0; j < list.length; j++) {
                var dj = defaultIndex(list[j]);
                if (dj !== -1 && dj < i) pos = j;
            }
            if (pos === -1) {
                // Tidak ada pendahulu: sisipkan sebelum produk bawaan berikutnya, atau di akhir
                pos = list.length - 1;
                for (var k = 0; k < list.length; k++) {
                    if (defaultIndex(list[k]) > i) { pos = k - 1; break; }
                }
            }
            list.splice(pos + 1, 0, clone(def));
            restored.push(def.name);
        });
        return restored;
    }

    function load() {
        try {
            var version = Number(localStorage.getItem(VERSION_KEY));
            var raw = localStorage.getItem(STORAGE_KEY);
            if (raw && version === CATALOG_VERSION) {
                var parsed = JSON.parse(raw);
                if (Array.isArray(parsed)) return parsed;
            }
            // Migrasi bertahap dari v3-v6; perubahan dari Admin tetap dipertahankan
            if (raw && version >= 3 && version < CATALOG_VERSION) {
                var stored = JSON.parse(raw);
                if (Array.isArray(stored)) {
                    // v3 -> v4: hanya ganti nama
                    if (version === 3) {
                        stored.forEach(function (p) {
                            if (p && RENAMED[p.name]) p.name = RENAMED[p.name];
                        });
                    }
                    // v4/v5 -> v6: kembalikan produk bawaan yang terhapus
                    // (tidak dijalankan untuk v6, agar penghapusan setelah pemulihan tetap berlaku)
                    if (version <= 5) restoreMissingDefaults(stored);
                    // v6 -> v7: tukar foto hanya jika masih memakai gambar lama bawaan
                    stored.forEach(function (p) {
                        var fix = p && IMAGE_FIXES[p.id];
                        if (fix && p.image === fix[0]) p.image = fix[1];
                    });
                    // v7 -> v8: tambahkan stok hanya jika belum ada (stok yang sudah ada tidak diubah)
                    if (version <= 7) addInitialStock(stored);
                    save(stored);
                    return stored;
                }
            }
        } catch (e) {
            /* data rusak -> kembali ke katalog awal */
        }
        // Belum ada data, data rusak, atau data dari versi katalog lama
        var fresh = clone(DEFAULT_PRODUCTS);
        save(fresh);
        return fresh;
    }

    function reset() {
        var fresh = clone(DEFAULT_PRODUCTS);
        save(fresh);
        return fresh;
    }

    // basePath: "" untuk halaman di root, "../" untuk halaman di admin/
    function resolveImage(image, basePath) {
        if (!image) return "";
        if (/^(data:|https?:|blob:|\/)/i.test(image)) return image;
        return (basePath || "") + image;
    }

    global.SweetiisCatalog = {
        STORAGE_KEY: STORAGE_KEY,
        load: load,
        save: save,
        reset: reset,
        resolveImage: resolveImage,
        renamedFrom: function (oldName) { return RENAMED[oldName] || null; },
        defaults: function () { return clone(DEFAULT_PRODUCTS); },
        stockSource: function () { return clone(STOCK_SOURCE); }
    };
})(window);
