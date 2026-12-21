/* =========================================================
   SWEETIIS - DATA STOK & PESANAN (FRONTEND, LOCALSTORAGE)

   PENTING: ini BUKAN koneksi ke PostgreSQL. Website belum memiliki
   backend, sehingga data disimpan di localStorage browser dengan
   struktur yang meniru tabel database agar mudah dipindahkan:

     sweetiisProducts        -> produk (field "stock" = produk.stok)
                                dikelola oleh products-data.js
     sweetiisStockMutations  -> mutasi_stok
     sweetiisOrders          -> pesanan + detail_pesanan + pembayaran
                                + pengiriman + riwayat_status_pesanan
                                + pembayaran (order.payments; fotonya di
                                IndexedDB, lihat payment-proof-store.js)
                                + bukti_penerimaan (order.receipts; fotonya
                                di IndexedDB, lihat receipt-store.js)

   Status mengikuti CHECK constraint di database/02_create_tables.sql:
     pesanan.status_pesanan      : Waiting Payment, Processing, Shipped,
                                   Completed, Cancelled
     pembayaran.status_pembayaran: Pending, Verified, Rejected
     pengiriman.status_pengiriman: Preparing, Shipped, Delivered
     mutasi_stok.jenis_mutasi    : Masuk, Keluar
     bukti_penerimaan.status_verifikasi (06_migration_v2.sql):
                                   Pending, Approved, Rejected

   Aturan bukti pembayaran (berbeda dari bukti penerimaan barang):
   - Customer mengunggah foto bukti saat checkout; pesanan dibuat
     dengan status Waiting Payment dan pembayaran Pending.
   - Setiap bukti yang dikirim = satu baris di order.payments (tabel
     pembayaran). Bukti lama tidak pernah dihapus atau ditimpa.
   - Bukti baru hanya boleh dikirim jika bukti terakhir Rejected.
   - order.payment = ringkasan pembayaran terbaru (untuk badge,
     filter, dan laporan).
   - Admin menyetujui -> Verified, pesanan Processing, stok berkurang.
     Admin menolak -> Rejected (alasan wajib), pesanan tetap
     Waiting Payment.

   Aturan stok:
   - Pesanan baru TIDAK mengurangi stok.
   - Stok berkurang saat Admin memverifikasi pembayaran (sekali saja,
     ditandai order.stock.deducted).
   - Verifikasi ditolak jika stok tidak cukup (stok tidak pernah negatif).
   - Pesanan terverifikasi yang dibatalkan -> stok dikembalikan
     (mutasi Masuk, ditandai order.stock.returned).

   Aturan bukti penerimaan barang:
   - Dikirim oleh Customer pemilik pesanan (order.customer.email) dan
     hanya saat pesanan Shipped.
   - Paling banyak satu bukti Pending/Approved per pesanan; bukti
     Rejected tetap disimpan sebagai riwayat.
   - Pesanan menjadi Completed HANYA lewat approveReceipt(), yaitu saat
     Admin menyetujui bukti. updateStatus() tidak dapat melakukannya.

   Wajib dimuat SETELAH products-data.js.
========================================================= */

(function (global) {
    "use strict";

    var Catalog = global.SweetiisCatalog;
    if (!Catalog) return;

    var ORDERS_KEY = "sweetiisOrders";
    var MUTATIONS_KEY = "sweetiisStockMutations";
    var LOW_STOCK_THRESHOLD = 5; // stok <= 5 dianggap "Stok Menipis"
    var ADMIN_NAME = "Hana";      // Admin Manager (akun Admin demo)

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

    /* ---------------- Penyimpanan ---------------- */

    function readList(key) {
        try {
            var list = JSON.parse(localStorage.getItem(key));
            return Array.isArray(list) ? list : [];
        } catch (e) {
            return [];
        }
    }

    function writeList(key, list) {
        try {
            localStorage.setItem(key, JSON.stringify(list));
            return true;
        } catch (e) {
            return false; // mis. penyimpanan penuh
        }
    }

    // Transaksi sederhana: jika salah satu penyimpanan gagal, semua
    // key dikembalikan ke kondisi sebelum transaksi.
    function transaction(work) {
        var keys = [Catalog.STORAGE_KEY, MUTATIONS_KEY, ORDERS_KEY];
        var snapshot = keys.map(function (k) { return localStorage.getItem(k); });
        var result;
        try {
            result = work();
        } catch (e) {
            result = fail("Terjadi kesalahan: " + e.message);
        }
        if (!result || !result.ok) {
            keys.forEach(function (k, i) {
                try {
                    if (snapshot[i] === null) localStorage.removeItem(k);
                    else localStorage.setItem(k, snapshot[i]);
                } catch (e) { /* abaikan */ }
            });
        }
        return result;
    }

    function ok(data) { var r = { ok: true }; if (data) for (var k in data) r[k] = data[k]; return r; }
    function fail(error) { return { ok: false, error: error }; }

    function nowISO() { return new Date().toISOString(); }

    function makeId(prefix) {
        return prefix + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    }

    function toInt(value) {
        var n = Number(value);
        return isFinite(n) ? Math.floor(n) : NaN;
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
        return readList(MUTATIONS_KEY);
    }

    // changes: [{ productId, type: "Masuk"|"Keluar", qty }]
    // meta   : { note, admin, orderId }
    // Dipanggil di dalam transaction().
    function applyMutations(changes, meta) {
        var products = Catalog.load();
        var mutations = listMutations();
        var at = nowISO();
        var created = [];

        for (var i = 0; i < changes.length; i++) {
            var c = changes[i];
            var qty = toInt(c.qty);
            if (c.type !== "Masuk" && c.type !== "Keluar") return fail("Jenis mutasi tidak dikenal.");
            if (!(qty > 0)) return fail("Jumlah mutasi harus berupa angka lebih dari 0.");

            var product = null;
            for (var j = 0; j < products.length; j++) {
                if (products[j].id === c.productId) { product = products[j]; break; }
            }
            if (!product) return fail("Produk tidak ditemukan di katalog.");

            var before = stockOf(product);
            var after = c.type === "Masuk" ? before + qty : before - qty;
            if (after < 0) {
                return fail("Stok " + product.name + " tidak mencukupi (tersedia " + before +
                            ", diminta " + qty + ").");
            }
            product.stock = after;

            var mutation = {
                id: makeId("MUT-"),
                productId: product.id,
                productName: product.name,
                type: c.type,
                qty: qty,
                stockBefore: before,
                stockAfter: after,
                note: String(meta.note || "").trim(),
                admin: meta.admin || ADMIN_NAME,
                orderId: meta.orderId || null,
                createdAt: at
            };
            mutations.push(mutation);
            created.push(mutation);
        }

        if (!Catalog.save(products)) return fail("Stok gagal disimpan (penyimpanan browser penuh?).");
        if (!writeList(MUTATIONS_KEY, mutations)) return fail("Riwayat mutasi gagal disimpan.");
        return ok({ mutations: created });
    }

    // Mutasi manual dari halaman Inventory
    function recordMutation(input) {
        var note = String(input.note || "").trim();
        if (!note) return fail("Keterangan wajib diisi.");
        return transaction(function () {
            return applyMutations(
                [{ productId: input.productId, type: input.type, qty: input.qty }],
                { note: note, admin: input.admin }
            );
        });
    }

    // Pemeriksaan konsistensi: stok sekarang = stok awal + Masuk - Keluar.
    // Stok awal produk bawaan = nilai PostgreSQL yang telah diverifikasi.
    function auditStock() {
        var products = Catalog.load();
        var source = Catalog.stockSource ? Catalog.stockSource() : { value: 0 };
        var defaults = {};
        Catalog.defaults().forEach(function (d) { defaults[d.id] = true; });
        var totals = {};
        listMutations().forEach(function (m) {
            var t = totals[m.productId] || (totals[m.productId] = 0);
            totals[m.productId] = t + (m.type === "Masuk" ? m.qty : -m.qty);
        });
        var issues = [];
        products.forEach(function (p) {
            var opening = defaults[p.id] ? source.value : 0;
            var expected = opening + (totals[p.id] || 0);
            if (stockOf(p) !== expected) {
                issues.push({ productId: p.id, name: p.name, stock: stockOf(p), expected: expected });
            }
        });
        return issues;
    }

    /* ---------------- Pesanan ---------------- */

    function listOrders() {
        return readList(ORDERS_KEY).sort(function (a, b) {
            return String(b.createdAt).localeCompare(String(a.createdAt));
        });
    }

    function findOrder(list, id) {
        for (var i = 0; i < list.length; i++) if (list[i].id === id) return list[i];
        return null;
    }

    function getOrder(id) {
        return findOrder(readList(ORDERS_KEY), id);
    }

    function addHistory(order, from, to, by, note) {
        order.history.push({ at: nowISO(), from: from || null, to: to, by: by, note: note || "" });
    }

    function randomOrderId() {
        return "#UMKM-" + Math.floor(100000 + Math.random() * 900000);
    }

    /* ---------------- Bukti pembayaran ---------------- */

    function paymentsOf(order) {
        return order && Array.isArray(order.payments) ? order.payments : [];
    }

    function latestPayment(order) {
        var list = paymentsOf(order);
        return list.length ? list[list.length - 1] : null;
    }

    // photo: { key (kunci foto di payment-proof-store.js), name, type, size }
    function newPayment(method, amount, photo) {
        return {
            id: makeId("PAY-"),
            method: method,
            amount: amount,
            imageKey: photo.key,
            fileName: String(photo.name || ""),
            fileType: String(photo.type || ""),
            fileSize: Number(photo.size) || 0,
            submittedAt: nowISO(),
            status: "Pending",
            verifiedAt: null,
            verifiedBy: null,
            rejectedAt: null,
            rejectedBy: null,
            rejectReason: ""
        };
    }

    function paymentInputError(method, photo) {
        if (PAYMENT_METHODS.indexOf(method) === -1) return "Pilih metode pembayaran QRIS atau Transfer Bank.";
        if (!photo || !photo.key) return "Foto bukti pembayaran belum tersimpan.";
        return "";
    }

    // order.payment mengikuti bukti pembayaran terbaru
    function syncPayment(order) {
        var p = latestPayment(order);
        if (!p) return;
        order.payment = {
            paymentId: p.id,
            method: p.method,
            amount: p.amount,
            proof: null,
            proofName: p.fileName,
            status: p.status,
            submittedAt: p.submittedAt,
            verifiedAt: p.verifiedAt,
            verifiedBy: p.verifiedBy,
            rejectedAt: p.rejectedAt,
            rejectedBy: p.rejectedBy,
            rejectReason: p.rejectReason
        };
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

    // Kirim ulang bukti setelah bukti sebelumnya ditolak
    function submitPayment(id, email, method, photo) {
        return transaction(function () {
            var order = getOrder(id);
            var allowed = checkPayment(order, email);
            if (!allowed.ok) return allowed;
            var invalid = paymentInputError(method, photo);
            if (invalid) return fail(invalid);

            var payment = newPayment(method, order.total, photo);
            order.payments = paymentsOf(order).concat(payment);
            syncPayment(order);
            addHistory(order, order.status, order.status, "Customer",
                       "Bukti pembayaran baru dikirim (" + method + "); menunggu verifikasi Admin.");
            if (!saveOrder(order)) return fail("Bukti pembayaran gagal disimpan (penyimpanan browser penuh?).");
            return ok({ order: order, payment: payment });
        });
    }

    // Dipanggil oleh checkout-order.js saat Customer mengirim bukti pembayaran di cart.html
    // input: { id, customer:{name,email,phone,address}, items:[{productId,name,price,qty,image}],
    //          method, paymentProof: { key, name, type, size } }
    // customer.email = email sesi Customer, penanda pemilik pesanan.
    // Tanpa paymentProof (data lama/uji) pesanan dibuat tanpa baris pembayaran.
    function createOrder(input) {
        var items = (input.items || []).filter(function (i) { return i && Number(i.qty) > 0; })
            .map(function (i) {
                var price = Number(i.price) || 0, qty = toInt(i.qty);
                return {
                    productId: i.productId || null,
                    name: String(i.name || ""),
                    price: price,
                    qty: qty,
                    subtotal: price * qty,
                    image: i.image || ""
                };
            });
        if (items.length === 0) return fail("Keranjang kosong.");

        var orders = readList(ORDERS_KEY);
        var id = input.id || randomOrderId();
        while (findOrder(orders, id)) id = randomOrderId(); // ID unik

        var subtotal = items.reduce(function (s, i) { return s + i.subtotal; }, 0);
        var shippingFee = 0; // checkout saat ini tidak memakai ongkir
        var at = nowISO();
        var customer = input.customer || {};
        var order = {
            id: id,
            createdAt: at,
            customer: {
                name: String(customer.name || "").trim(),
                email: normalizeEmail(customer.email),
                phone: String(customer.phone || "").trim(),
                address: String(customer.address || "").trim()
            },
            items: items,
            subtotal: subtotal,
            shippingFee: shippingFee,
            total: subtotal + shippingFee,
            status: "Waiting Payment",
            payment: {
                method: input.method || "",
                amount: subtotal + shippingFee,
                proof: input.proof || null,
                proofName: input.proofName || "",
                status: "Pending",
                submittedAt: at,
                verifiedAt: null,
                verifiedBy: null,
                rejectedAt: null,
                rejectedBy: null,
                rejectReason: ""
            },
            payments: [],
            shipping: { address: String(customer.address || "").trim(), status: "Preparing", shippedAt: null, deliveredAt: null },
            stock: { deducted: false, deductedAt: null, returned: false, returnedAt: null },
            history: []
        };
        if (input.paymentProof) {
            var invalid = paymentInputError(order.payment.method, input.paymentProof);
            if (invalid) return fail(invalid);
            order.payments.push(newPayment(order.payment.method, order.total, input.paymentProof));
            syncPayment(order);
        }
        addHistory(order, null, "Waiting Payment", "Customer",
                   "Pesanan dibuat (" + order.payment.method + ")" +
                   (order.payments.length ? "; bukti pembayaran dikirim, menunggu verifikasi Admin." : "."));
        orders.push(order);
        if (!writeList(ORDERS_KEY, orders)) return fail("Pesanan gagal disimpan (penyimpanan browser penuh?).");
        return ok({ order: order });
    }

    function saveOrder(order) {
        var orders = readList(ORDERS_KEY);
        for (var i = 0; i < orders.length; i++) {
            if (orders[i].id === order.id) { orders[i] = order; return writeList(ORDERS_KEY, orders); }
        }
        return false;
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

    function verifyPayment(id, admin) {
        admin = admin || ADMIN_NAME;
        return transaction(function () {
            var order = getOrder(id);
            if (!order) return fail("Pesanan tidak ditemukan.");
            if (order.status === "Cancelled") return fail("Pesanan sudah dibatalkan.");
            if (order.payment.status === "Verified" || order.stock.deducted) {
                return fail("Pembayaran pesanan ini sudah diverifikasi sebelumnya; stok tidak dikurangi lagi.");
            }
            if (order.payment.status !== "Pending") return fail("Tidak ada pembayaran yang menunggu verifikasi.");
            var payment = latestPayment(order);
            if (!payment && !order.payment.proof) return fail("Belum ada bukti pembayaran untuk diverifikasi.");

            var problems = checkOrderStock(order);
            if (problems.length) {
                return fail("Stok tidak mencukupi, verifikasi dibatalkan: " + problems.join("; ") + ".");
            }

            var map = qtyByProduct(order);
            var changes = Object.keys(map).map(function (pid) { return { productId: pid, type: "Keluar", qty: map[pid] }; });
            var res = applyMutations(changes, { note: "Penjualan - pesanan " + order.id, admin: admin, orderId: order.id });
            if (!res.ok) return res;

            var at = nowISO();
            order.payment.status = "Verified";
            order.payment.verifiedAt = at;
            order.payment.verifiedBy = admin;
            if (payment) {
                payment.status = "Verified";
                payment.verifiedAt = at;
                payment.verifiedBy = admin;
                syncPayment(order);
            }
            order.stock.deducted = true;
            order.stock.deductedAt = at;
            var from = order.status;
            order.status = "Processing";
            addHistory(order, from, "Processing", admin, "Pembayaran diverifikasi; stok dikurangi.");
            if (!saveOrder(order)) return fail("Pesanan gagal disimpan.");
            return ok({ order: order });
        });
    }

    function rejectPayment(id, reason, admin) {
        admin = admin || ADMIN_NAME;
        reason = String(reason || "").trim();
        if (!reason) return fail("Alasan penolakan wajib diisi.");
        return transaction(function () {
            var order = getOrder(id);
            if (!order) return fail("Pesanan tidak ditemukan.");
            if (order.payment.status !== "Pending") return fail("Tidak ada pembayaran yang menunggu verifikasi.");
            var payment = latestPayment(order);
            var target = payment || order.payment; // data lama tanpa order.payments
            target.status = "Rejected";
            target.rejectedAt = nowISO();
            target.rejectedBy = admin;
            target.rejectReason = reason;
            syncPayment(order);
            addHistory(order, order.status, order.status, admin, "Pembayaran ditolak: " + reason);
            if (!saveOrder(order)) return fail("Pesanan gagal disimpan.");
            return ok({ order: order });
        });
    }

    function updateStatus(id, newStatus, admin, note) {
        admin = admin || ADMIN_NAME;
        return transaction(function () {
            var order = getOrder(id);
            if (!order) return fail("Pesanan tidak ditemukan.");
            if (newStatus === "Completed") {
                return fail("Pesanan hanya dapat selesai setelah Admin menyetujui bukti penerimaan dari Customer.");
            }
            var allowed = NEXT_STATUS[order.status] || [];
            if (allowed.indexOf(newStatus) === -1) {
                return fail("Status " + (ORDER_STATUS[order.status] || order.status) + " tidak dapat diubah menjadi " +
                            (ORDER_STATUS[newStatus] || newStatus) + ".");
            }
            var at = nowISO();
            var extra = note ? String(note).trim() : "";

            if (newStatus === "Cancelled" && order.stock.deducted && !order.stock.returned) {
                var map = qtyByProduct(order);
                var products = Catalog.load();
                var changes = [], missing = [];
                Object.keys(map).forEach(function (pid) {
                    var exists = products.some(function (p) { return p.id === pid; });
                    if (exists) changes.push({ productId: pid, type: "Masuk", qty: map[pid] });
                    else missing.push(pid);
                });
                if (changes.length) {
                    var res = applyMutations(changes, { note: "Pengembalian stok - pesanan " + order.id + " dibatalkan", admin: admin, orderId: order.id });
                    if (!res.ok) return res;
                }
                order.stock.returned = true;
                order.stock.returnedAt = at;
                extra = (extra ? extra + " " : "") + "Stok dikembalikan." +
                        (missing.length ? " (Produk yang sudah dihapus dari katalog tidak dikembalikan.)" : "");
            }

            if (newStatus === "Shipped") { order.shipping.status = "Shipped"; order.shipping.shippedAt = at; }

            var from = order.status;
            order.status = newStatus;
            addHistory(order, from, newStatus, admin, extra);
            if (!saveOrder(order)) return fail("Pesanan gagal disimpan.");
            return ok({ order: order });
        });
    }

    /* ---------------- Bukti penerimaan barang ---------------- */

    function normalizeEmail(email) {
        return String(email || "").trim().toLowerCase();
    }

    // Pesanan lama tanpa email tidak punya pemilik yang dapat dipastikan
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

    // photo: { key (kunci foto di receipt-store.js), name, type, size }
    function addReceipt(id, email, photo) {
        return transaction(function () {
            var order = getOrder(id);
            var allowed = checkReceipt(order, email);
            if (!allowed.ok) return allowed;
            if (!photo || !photo.key) return fail("Foto bukti penerimaan belum tersimpan.");

            var receipt = {
                id: makeId("BKT-"),
                imageKey: photo.key,
                fileName: String(photo.name || ""),
                fileType: String(photo.type || ""),
                fileSize: Number(photo.size) || 0,
                uploadedAt: nowISO(),
                status: "Pending",
                verifiedAt: null,
                verifiedBy: null,
                rejectReason: ""
            };
            order.receipts = receiptsOf(order).concat(receipt);
            addHistory(order, order.status, order.status, "Customer",
                       "Bukti penerimaan dikirim; menunggu verifikasi Admin.");
            if (!saveOrder(order)) return fail("Bukti gagal disimpan (penyimpanan browser penuh?).");
            return ok({ order: order, receipt: receipt });
        });
    }

    // Menyetujui / menolak bukti yang masih Pending
    function reviewReceipt(id, receiptId, status, reason, admin) {
        admin = admin || ADMIN_NAME;
        reason = String(reason || "").trim();
        return transaction(function () {
            var order = getOrder(id);
            if (!order) return fail("Pesanan tidak ditemukan.");
            var receipt = receiptsOf(order).filter(function (r) { return r.id === receiptId; })[0];
            if (!receipt) return fail("Bukti penerimaan tidak ditemukan.");
            if (receipt.status !== "Pending") return fail("Bukti penerimaan ini sudah diverifikasi sebelumnya.");
            if (order.status !== "Shipped") return fail("Pesanan ini tidak sedang dikirim.");

            var at = nowISO();
            receipt.status = status;
            receipt.verifiedAt = at;
            receipt.verifiedBy = admin;
            if (status === "Approved") {
                order.shipping.status = "Delivered";
                order.shipping.deliveredAt = at;
                if (!order.shipping.shippedAt) order.shipping.shippedAt = at;
                order.status = "Completed";
                addHistory(order, "Shipped", "Completed", admin, "Bukti penerimaan disetujui; pesanan selesai.");
            } else {
                receipt.rejectReason = reason;
                addHistory(order, order.status, order.status, admin,
                           "Bukti penerimaan ditolak" + (reason ? ": " + reason : "."));
            }
            if (!saveOrder(order)) return fail("Pesanan gagal disimpan.");
            return ok({ order: order, receipt: receipt });
        });
    }

    function approveReceipt(id, receiptId, admin) {
        return reviewReceipt(id, receiptId, "Approved", "", admin);
    }

    // reason opsional, sesuai kolom alasan_penolakan yang boleh kosong
    function rejectReceipt(id, receiptId, reason, admin) {
        return reviewReceipt(id, receiptId, "Rejected", reason, admin);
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
        ADMIN_NAME: ADMIN_NAME,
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
})(window);
