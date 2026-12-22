/* =========================================================
   SWEETIIS - DATA STOK & PESANAN

   Data dibaca dari dan diubah lewat backend (PostgreSQL). File ini
   hanya memuat label, aturan tampilan (tombol mana yang boleh muncul),
   dan ringkasan angka. Semua aturan di bawah ditegakkan oleh server
   (backend/src/orders.js dan catalog.js).

   Status mengikuti CHECK constraint di database/02_create_tables.sql:
     pesanan.status_pesanan      : Waiting Payment, Processing, Shipped,
                                   Completed, Cancelled
     pembayaran.status_pembayaran: Pending, Verified, Rejected
     pengiriman.status_pengiriman: Preparing, Shipped, Delivered
     bukti_penerimaan.status_verifikasi: Pending, Approved, Rejected

   Aturan bukti pembayaran:
   - Customer mengunggah foto bukti saat checkout; pesanan dibuat
     dengan status Waiting Payment dan pembayaran Pending.
   - Setiap bukti yang dikirim = satu baris di order.payments (tabel
     pembayaran). Bukti lama tidak pernah dihapus atau ditimpa.
   - Bukti baru hanya boleh dikirim jika bukti terakhir Rejected.
   - order.payment = ringkasan pembayaran terbaru.
   - Admin menyetujui -> Verified, pesanan Processing, stok berkurang.
     Admin menolak -> Rejected (alasan wajib), pesanan tetap
     Waiting Payment.

   Aturan stok:
   - Pesanan baru TIDAK mengurangi stok.
   - Verifikasi ditolak jika stok tidak cukup (stok tidak pernah negatif).
   - Pesanan terverifikasi yang dibatalkan -> stok dikembalikan.

   Aturan bukti penerimaan barang:
   - Dikirim oleh Customer pemilik pesanan, hanya saat Shipped.
   - Paling banyak satu bukti Pending/Approved per pesanan.
   - Pesanan menjadi Completed HANYA saat Admin menyetujui bukti.

   Fungsi yang mengubah data mengembalikan { ok, error, order }.
   Yang mengirim foto (createOrder, submitPayment, addReceipt)
   mengembalikan Promise berisi hasil yang sama.

   Wajib dimuat SETELAH products-data.js.
========================================================= */

(function (global) {
    "use strict";

    var Catalog = global.SweetiisCatalog;
    if (!Catalog) return;

    var Api = global.SweetiisApi;
    // Penanda perubahan untuk tab lain; datanya sendiri ada di server
    var ORDERS_KEY = "sweetiisSync:orders";
    var MUTATIONS_KEY = "sweetiisSync:mutations";
    var IS_ADMIN_PAGE = /\/admin(\/[^/]*|-profile\.html)$/.test(location.pathname);
    var LOW_STOCK_THRESHOLD = 5; // stok <= 5 dianggap "Stok Menipis"

    var ORDER_STATUS = {
        "Waiting Payment": "Menunggu Pembayaran",
        "Processing": "Diproses",
        "Shipped": "Dikirim",
        "Completed": "Selesai",
        "Cancelled": "Dibatalkan"
    };
    var PAYMENT_STATUS = {
        "Pending": "Menunggu Verifikasi",
        "Verified": "Terverifikasi",
        "Rejected": "Ditolak"
    };
    var SHIPPING_STATUS = {
        "Preparing": "Disiapkan",
        "Shipped": "Dikirim",
        "Delivered": "Diterima"
    };
    // Sesuai CHECK pembayaran.metode_pembayaran
    var PAYMENT_METHODS = ["QRIS", "Transfer Bank"];
    var RECEIPT_STATUS = {
        "Pending": "Menunggu Verifikasi Admin",
        "Approved": "Disetujui",
        "Rejected": "Ditolak"
    };
    // Perubahan status manual oleh Admin. Verifikasi pembayaran dan
    // persetujuan bukti penerimaan (Shipped -> Completed) punya aksi sendiri.
    var NEXT_STATUS = {
        "Waiting Payment": ["Cancelled"],
        "Processing": ["Shipped", "Cancelled"],
        "Shipped": [],
        "Completed": [],
        "Cancelled": []
    };

    function ok() { return { ok: true }; }
    function fail(error) { return { ok: false, error: error }; }

    // Setelah pesanan atau stok berubah, semua data dibaca ulang
    function finish(result) {
        if (result.ok) Api.changed([ORDERS_KEY, MUTATIONS_KEY, Catalog.STORAGE_KEY]);
        else Api.clear();
        return result;
    }

    function orderAction(id, action, body) {
        return finish(Api.request("POST", "/admin/orders/" + encodeURIComponent(id) + action, body || {}));
    }

    /* ---------------- Stok ---------------- */

    function stockOf(product) {
        var n = Number(product && product.stock);
        return isFinite(n) && n > 0 ? Math.floor(n) : 0;
    }

    function stockStatus(stock) {
        if (stock <= 0) return { key: "out", label: "Habis" };
        if (stock <= LOW_STOCK_THRESHOLD) return { key: "low", label: "Stok Menipis" };
        return { key: "ok", label: "Tersedia" };
    }

    function listMutations() {
        return Api.cached("/admin/stock-mutations").mutations || [];
    }

    // Mutasi manual dari halaman Inventory
    function recordMutation(input) {
        return finish(Api.request("POST", "/admin/stock-mutations", input));
    }

    // Pemeriksaan konsistensi: stok sekarang = jumlah semua mutasi
    // (stok awal juga tercatat sebagai mutasi Masuk).
    function auditStock() {
        var totals = {};
        listMutations().forEach(function (m) {
            totals[m.productId] = (totals[m.productId] || 0) + (m.type === "Masuk" ? m.qty : -m.qty);
        });
        return Catalog.load().filter(function (p) {
            return stockOf(p) !== (totals[p.id] || 0);
        }).map(function (p) {
            return { productId: p.id, name: p.name, stock: stockOf(p), expected: totals[p.id] || 0 };
        });
    }

    /* ---------------- Pesanan ---------------- */

    // Halaman Admin: semua pesanan. Halaman Customer: pesanan miliknya
    // sendiri (dipilih server dari sesi login). Terbaru di atas.
    function listOrders() {
        return Api.cached(IS_ADMIN_PAGE ? "/admin/orders" : "/orders").orders || [];
    }

    function getOrder(id) {
        return listOrders().filter(function (o) { return o.id === id; })[0] || null;
    }

    /* ---------------- Bukti pembayaran ---------------- */

    function paymentsOf(order) {
        return order && Array.isArray(order.payments) ? order.payments : [];
    }

    function latestPayment(order) {
        var list = paymentsOf(order);
        return list.length ? list[list.length - 1] : null;
    }

    // Boleh mengirim bukti pembayaran (baru / ulang) untuk pesanan ini?
    function checkPayment(order, email) {
        if (!order || !isOwner(order, email)) return fail("Pesanan tidak ditemukan di akun Anda.");
        if (order.status === "Cancelled") return fail("Pesanan ini dibatalkan.");
        if (order.payment.status === "Verified" || order.status !== "Waiting Payment") {
            return fail("Pembayaran pesanan ini sudah diverifikasi.");
        }
        if (order.payment.status === "Pending" && (latestPayment(order) || order.payment.proof)) {
            return fail("Bukti pembayaran sedang menunggu verifikasi Admin.");
        }
        return ok();
    }

    // photo: hasil SweetiisPaymentProofs.read()
    function submitPayment(id, method, photo) {
        return Api.upload("/orders/" + encodeURIComponent(id) + "/payments", { method: method }, photo).then(finish);
    }

    // Dipanggil oleh checkout-order.js.
    // data: { name, phone, address, method, items: [{ productId, qty }], total }
    function createOrder(data, photo) {
        return Api.upload("/orders", { data: JSON.stringify(data) }, photo).then(finish);
    }

    // Jumlah per produk dalam satu pesanan
    function qtyByProduct(order) {
        var map = {};
        order.items.forEach(function (i) {
            var key = i.productId || ("name:" + i.name);
            map[key] = (map[key] || 0) + i.qty;
        });
        return map;
    }

    // Cek ketersediaan stok untuk pesanan (tanpa mengubah apa pun)
    function checkOrderStock(order) {
        var products = Catalog.load();
        var problems = [];
        var map = qtyByProduct(order);
        Object.keys(map).forEach(function (key) {
            var product = null;
            for (var i = 0; i < products.length; i++) if (products[i].id === key) product = products[i];
            if (!product) {
                var name = key.indexOf("name:") === 0 ? key.slice(5) : key;
                order.items.forEach(function (it) { if (it.productId === key) name = it.name; });
                problems.push(name + " sudah tidak ada di katalog");
            } else if (stockOf(product) < map[key]) {
                problems.push(product.name + ": dipesan " + map[key] + ", stok tersedia " + stockOf(product));
            }
        });
        return problems;
    }

    // Bukti yang sedang dilihat Admin; server menolak jika sudah ada yang baru
    function reviewedPayment(id) {
        var payment = latestPayment(getOrder(id));
        return payment ? payment.id : "";
    }

    function verifyPayment(id) {
        return orderAction(id, "/payment/verify", { paymentId: reviewedPayment(id) });
    }

    function rejectPayment(id, reason) {
        return orderAction(id, "/payment/reject", { paymentId: reviewedPayment(id), reason: reason });
    }

    function updateStatus(id, newStatus, note) {
        return orderAction(id, "/status", { status: newStatus, note: note });
    }

    /* ---------------- Bukti penerimaan barang ---------------- */

    function normalizeEmail(email) {
        return String(email || "").trim().toLowerCase();
    }

    function isOwner(order, email) {
        email = normalizeEmail(email);
        return email !== "" && normalizeEmail(order.customer && order.customer.email) === email;
    }

    function listOrdersOf(email) {
        return listOrders().filter(function (o) { return isOwner(o, email); });
    }

    // Pesanan milik orang lain diperlakukan sama dengan tidak ditemukan
    function getOrderOf(id, email) {
        var order = getOrder(id);
        return order && isOwner(order, email) ? order : null;
    }

    // Urut dari yang paling lama; yang terakhir adalah bukti terbaru
    function receiptsOf(order) {
        return Array.isArray(order.receipts) ? order.receipts : [];
    }

    function findReceipt(order, status) {
        return receiptsOf(order).filter(function (r) { return r.status === status; })[0] || null;
    }

    function latestReceipt(order) {
        var list = receiptsOf(order);
        return list.length ? list[list.length - 1] : null;
    }

    // Bolehkah Customer ini mengirim bukti untuk pesanan ini?
    function checkReceipt(order, email) {
        if (!order || !isOwner(order, email)) return fail("Pesanan tidak ditemukan di akun Anda.");
        if (findReceipt(order, "Approved")) return fail("Bukti penerimaan pesanan ini sudah disetujui.");
        if (findReceipt(order, "Pending")) return fail("Bukti penerimaan sudah dikirim dan sedang menunggu verifikasi Admin.");
        if (order.status !== "Shipped") {
            return fail("Bukti penerimaan hanya dapat dikirim untuk pesanan yang sedang dikirim. Status pesanan ini: " +
                        (ORDER_STATUS[order.status] || order.status) + ".");
        }
        return ok();
    }

    // photo: hasil SweetiisReceipts.read()
    function addReceipt(id, photo) {
        return Api.upload("/orders/" + encodeURIComponent(id) + "/receipts", {}, photo).then(finish);
    }

    function approveReceipt(id, receiptId) {
        return orderAction(id, "/receipts/" + receiptId + "/approve");
    }

    // reason opsional, sesuai kolom alasan_penolakan yang boleh kosong
    function rejectReceipt(id, receiptId, reason) {
        return orderAction(id, "/receipts/" + receiptId + "/reject", { reason: reason });
    }

    /* ---------------- Ringkasan untuk Dashboard & Reports ---------------- */

    function isRevenue(order) {
        return order.payment && order.payment.status === "Verified" && order.status !== "Cancelled";
    }

    function summarize(orders) {
        var s = {
            totalOrders: orders.length,
            waitingPayment: 0,   // pembayaran ditolak / belum ada -> Customer perlu membayar
            pendingVerification: 0,
            processing: 0,
            shipped: 0,
            pendingReceipts: 0,  // bukti penerimaan menunggu verifikasi Admin
            completed: 0,
            cancelled: 0,
            revenue: 0,
            verifiedOrders: 0,
            itemsSold: 0
        };
        orders.forEach(function (o) {
            if (o.status === "Waiting Payment") {
                if (o.payment && o.payment.status === "Pending") s.pendingVerification++;
                else s.waitingPayment++;
            }
            if (o.status === "Processing") s.processing++;
            if (o.status === "Shipped") s.shipped++;
            if (findReceipt(o, "Pending")) s.pendingReceipts++;
            if (o.status === "Completed") s.completed++;
            if (o.status === "Cancelled") s.cancelled++;
            if (isRevenue(o)) {
                s.revenue += Number(o.total) || 0;
                s.verifiedOrders++;
                o.items.forEach(function (i) { s.itemsSold += i.qty; });
            }
        });
        return s;
    }

    global.SweetiisStore = {
        ORDERS_KEY: ORDERS_KEY,
        MUTATIONS_KEY: MUTATIONS_KEY,
        LOW_STOCK_THRESHOLD: LOW_STOCK_THRESHOLD,
        ORDER_STATUS: ORDER_STATUS,
        PAYMENT_STATUS: PAYMENT_STATUS,
        SHIPPING_STATUS: SHIPPING_STATUS,
        RECEIPT_STATUS: RECEIPT_STATUS,
        PAYMENT_METHODS: PAYMENT_METHODS,
        NEXT_STATUS: NEXT_STATUS,
        stockOf: stockOf,
        stockStatus: stockStatus,
        listMutations: listMutations,
        recordMutation: recordMutation,
        auditStock: auditStock,
        listOrders: listOrders,
        getOrder: getOrder,
        createOrder: createOrder,
        checkOrderStock: checkOrderStock,
        verifyPayment: verifyPayment,
        rejectPayment: rejectPayment,
        paymentsOf: paymentsOf,
        latestPayment: latestPayment,
        checkPayment: checkPayment,
        submitPayment: submitPayment,
        updateStatus: updateStatus,
        listOrdersOf: listOrdersOf,
        getOrderOf: getOrderOf,
        receiptsOf: receiptsOf,
        findReceipt: findReceipt,
        latestReceipt: latestReceipt,
        checkReceipt: checkReceipt,
        addReceipt: addReceipt,
        approveReceipt: approveReceipt,
        rejectReceipt: rejectReceipt,
        isRevenue: isRevenue,
        summarize: summarize
    };

    /* ---------------- Pembaruan otomatis (Admin) ---------------- */

    // Pesanan dari perangkat lain: periksa penanda versi setiap 20 detik dan
    // render ulang hanya jika ada perubahan. Ditunda selama Admin mengisi
    // formulir agar isiannya tidak hilang.
    if (IS_ADMIN_PAGE) {
        var version = null; // penanda saat halaman ini terakhir dirender
        var checkVersion = function () {
            if (document.hidden) return;
            fetch("/api/admin/version").then(function (response) {
                return response.ok ? response.json() : null;
            }).then(function (data) {
                if (!data || data.version === version) return;
                if (version === null) { version = data.version; return; }
                if (/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName) ||
                    document.querySelector(".pr-modal:not([hidden])")) return;
                version = data.version;
                [ORDERS_KEY, Catalog.STORAGE_KEY].forEach(function (key) {
                    global.dispatchEvent(new StorageEvent("storage", { key: key }));
                });
            }).catch(function () { /* coba lagi pada putaran berikutnya */ });
        };
        checkVersion();
        setInterval(checkVersion, 20000);
    }
})(window);
