"use strict";

// Aturan pesanan (sama dengan yang tertulis di sweetiis-store.js):
// - Pesanan baru: Waiting Payment + pembayaran Pending; stok belum berubah.
// - Admin memverifikasi pembayaran: stok berkurang, pesanan Processing.
// - Admin menolak: alasan wajib, Customer boleh mengirim bukti baru.
// - Pesanan yang stoknya sudah dikurangi lalu dibatalkan: stok kembali.
// - Shipped menjadi Completed hanya lewat persetujuan bukti penerimaan.

const crypto = require("node:crypto");
const { query, transaction } = require("./db");
const { AppError } = require("./errors");
const catalog = require("./catalog");
const shipping = require("./shipping");
const uploads = require("./uploads");
const validate = require("./validate");

const STATUS_LABEL = {
    "Waiting Payment": "Menunggu Pembayaran",
    "Processing": "Diproses",
    "Shipped": "Dikirim",
    "Completed": "Selesai",
    "Cancelled": "Dibatalkan"
};
// Perubahan status manual oleh Admin
const NEXT_STATUS = { "Waiting Payment": ["Cancelled"], "Processing": ["Shipped", "Cancelled"] };

/* ---------------- Membaca pesanan ---------------- */

function groupBy(rows, key) {
    const groups = new Map();
    for (const row of rows) {
        if (!groups.has(row[key])) groups.set(row[key], []);
        groups.get(row[key]).push(row);
    }
    return (id) => groups.get(id) || [];
}

function toPayment(row) {
    const verified = row.status_pembayaran === "Verified";
    const rejected = row.status_pembayaran === "Rejected";
    return {
        id: row.pembayaran_id,
        method: row.metode_pembayaran,
        amount: Number(row.jumlah_bayar),
        imageKey: `/api/files/payments/${row.pembayaran_id}`,
        fileName: "",
        submittedAt: row.waktu_upload || row.tanggal_pembayaran,
        status: row.status_pembayaran,
        verifiedAt: verified ? row.waktu_verifikasi : null,
        verifiedBy: verified ? row.nama_admin : null,
        rejectedAt: rejected ? row.waktu_verifikasi : null,
        rejectedBy: rejected ? row.nama_admin : null,
        rejectReason: row.alasan_penolakan || ""
    };
}

// Bentuk data mengikuti sweetiis-store.js di browser.
// filter: { customerId, code, id }; tanpa filter = semua pesanan.
async function list(filter = {}, client = { query }) {
    const { rows: orders } = await client.query(
        `SELECT o.*, c.email, c.nama AS nama_customer, c.no_telepon AS telepon_customer,
                s.nama_penerima, s.no_telepon, s.alamat_pengiriman, s.distrik, s.kelurahan, s.biaya_pengiriman,
                s.status_pengiriman, s.tanggal_pengiriman, s.tanggal_diterima
         FROM pesanan o
         JOIN customer c USING (customer_id)
         LEFT JOIN pengiriman s USING (pesanan_id)
         WHERE ($1::BIGINT IS NULL OR o.customer_id = $1)
           AND ($2::TEXT IS NULL OR o.kode_pesanan = $2)
           AND ($3::BIGINT IS NULL OR o.pesanan_id = $3)
         ORDER BY o.tanggal_pesanan DESC, o.pesanan_id DESC`,
        [filter.customerId ?? null, filter.code ?? null, filter.id ?? null]);
    if (!orders.length) return [];

    const related = async (sql) => {
        const { rows } = await client.query(sql, [orders.map((o) => o.pesanan_id)]);
        return groupBy(rows, "pesanan_id");
    };
    const itemsOf = await related(
        `SELECT d.*, p.slug, p.nama_produk, p.gambar FROM detail_pesanan d JOIN produk p USING (produk_id)
         WHERE d.pesanan_id = ANY($1) ORDER BY d.detail_id`);
    const paymentsOf = await related(
        `SELECT b.*, a.nama AS nama_admin FROM pembayaran b LEFT JOIN admin a USING (admin_id)
         WHERE b.pesanan_id = ANY($1) ORDER BY b.pembayaran_id`);
    const receiptsOf = await related(
        `SELECT b.*, s.pesanan_id, a.nama AS nama_admin
         FROM bukti_penerimaan b JOIN pengiriman s USING (pengiriman_id) LEFT JOIN admin a USING (admin_id)
         WHERE s.pesanan_id = ANY($1) ORDER BY b.bukti_penerimaan_id`);
    const historyOf = await related(
        `SELECT r.*, a.nama AS nama_admin FROM riwayat_status_pesanan r LEFT JOIN admin a USING (admin_id)
         WHERE r.pesanan_id = ANY($1) ORDER BY r.riwayat_id`);
    const stockOf = await related(
        `SELECT pesanan_id, MIN(tanggal_mutasi) FILTER (WHERE jenis_mutasi = 'Keluar') AS keluar,
                MAX(tanggal_mutasi) FILTER (WHERE jenis_mutasi = 'Masuk') AS masuk
         FROM mutasi_stok WHERE pesanan_id = ANY($1) GROUP BY pesanan_id`);

    return orders.map((o) => {
        const id = o.pesanan_id;
        const total = Number(o.total_harga);
        const shippingFee = Number(o.biaya_pengiriman) || 0;
        const address = [o.alamat_pengiriman, o.kelurahan && `Kel. ${o.kelurahan}`, o.distrik && `Distrik ${o.distrik}`]
            .filter(Boolean).join(", ");
        const payments = paymentsOf(id).map(toPayment);
        const latest = payments.at(-1);
        const stock = stockOf(id)[0] || {};
        return {
            id: o.kode_pesanan,
            createdAt: o.tanggal_pesanan,
            customer: {
                name: o.nama_penerima || o.nama_customer,
                email: o.email.toLowerCase(),
                phone: o.no_telepon || o.telepon_customer,
                address
            },
            items: itemsOf(id).map((d) => ({
                productId: d.slug,
                name: d.nama_produk,
                price: Number(d.harga_satuan),
                qty: d.jumlah,
                subtotal: Number(d.subtotal),
                image: d.gambar || ""
            })),
            subtotal: total - shippingFee,
            shippingFee,
            total,
            status: o.status_pesanan,
            // Ringkasan bukti pembayaran terbaru
            payment: latest
                ? { ...latest, paymentId: latest.id, proof: null, proofName: "" }
                : { method: "", amount: total, proof: null, proofName: "", status: "Pending", submittedAt: null, rejectReason: "" },
            payments,
            shipping: {
                address,
                status: o.status_pengiriman || "Preparing",
                shippedAt: o.tanggal_pengiriman,
                deliveredAt: o.tanggal_diterima
            },
            stock: {
                deducted: !!stock.keluar, deductedAt: stock.keluar || null,
                returned: !!stock.masuk, returnedAt: stock.masuk || null
            },
            receipts: receiptsOf(id).map((r) => ({
                id: r.bukti_penerimaan_id,
                imageKey: `/api/files/receipts/${r.bukti_penerimaan_id}`,
                fileName: "",
                uploadedAt: r.waktu_upload,
                status: r.status_verifikasi,
                verifiedAt: r.waktu_verifikasi,
                verifiedBy: r.nama_admin,
                rejectReason: r.alasan_penolakan || ""
            })),
            history: historyOf(id).map((h) => ({
                at: h.waktu_perubahan,
                from: h.status_sebelumnya,
                to: h.status_baru,
                by: h.nama_admin || (h.pelaku === "System" ? "Sistem" : h.pelaku || "-"),
                note: h.keterangan || ""
            }))
        };
    });
}

/* ---------------- Alat bantu perubahan ---------------- */

// Kunci pesanan sampai transaksi selesai. Dua permintaan bersamaan untuk
// pesanan yang sama diproses bergantian. customerId = wajib miliknya.
async function lockOrder(client, code, customerId = null) {
    const { rows } = await client.query(
        `SELECT * FROM pesanan WHERE kode_pesanan = $1 AND ($2::BIGINT IS NULL OR customer_id = $2) FOR UPDATE`,
        [code, customerId]);
    if (!rows[0]) {
        throw new AppError(404, customerId ? "Pesanan tidak ditemukan di akun Anda." : "Pesanan tidak ditemukan.");
    }
    return rows[0];
}

// Kunci produk selalu berurutan ID agar transaksi tidak saling menunggu
async function lockItems(client, orderId) {
    const { rows } = await client.query(
        `SELECT p.*, d.jumlah FROM detail_pesanan d JOIN produk p USING (produk_id)
         WHERE d.pesanan_id = $1 ORDER BY p.produk_id FOR UPDATE OF p`, [orderId]);
    return rows;
}

async function setStatus(client, order, status) {
    await client.query("UPDATE pesanan SET status_pesanan = $2 WHERE pesanan_id = $1", [order.pesanan_id, status]);
}

async function addHistory(client, order, { to = order.status_pesanan, from = order.status_pesanan, activity, admin, note }) {
    await client.query(
        `INSERT INTO riwayat_status_pesanan
            (pesanan_id, admin_id, status_sebelumnya, status_baru, jenis_aktivitas, pelaku, keterangan)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [order.pesanan_id, admin ? admin.admin_id : null, from, to, activity, admin ? "Admin" : "Customer", note || null]);
}

async function addPayment(client, order, method, photoPath) {
    await client.query(
        `INSERT INTO pembayaran (pesanan_id, metode_pembayaran, jumlah_bayar, bukti_pembayaran)
         VALUES ($1, $2, $3, $4)`,
        [order.pesanan_id, method, order.total_harga, photoPath]);
}

async function result(client, order) {
    return (await list({ id: order.pesanan_id }, client))[0];
}

function requirePhoto(photo, message) {
    if (!photo) throw new AppError(400, message);
    return photo.buffer;
}

/* ---------------- Customer ---------------- */

// Produk yang sama digabung; harga selalu dari database, bukan dari browser
function readItems(input) {
    if (!Array.isArray(input) || !input.length) throw new AppError(400, "Keranjang kosong.");
    if (input.length > 100) throw new AppError(400, "Keranjang terlalu banyak.");
    const wanted = new Map();
    for (const item of input) {
        const slug = String(item?.productId || "");
        const qty = validate.positiveInt(item?.qty, "Jumlah produk tidak valid.", 10000);
        wanted.set(slug, (wanted.get(slug) || 0) + qty);
    }
    return wanted;
}

async function insertOrder(client, customerId, total) {
    for (let attempt = 0; attempt < 20; attempt++) {
        const { rows } = await client.query(
            `INSERT INTO pesanan (customer_id, total_harga, kode_pesanan) VALUES ($1, $2, $3)
             ON CONFLICT (kode_pesanan) DO NOTHING RETURNING *`,
            [customerId, total, `#UMKM-${crypto.randomInt(100000, 1000000)}`]);
        if (rows[0]) return rows[0];
    }
    throw new Error("Nomor pesanan unik tidak ditemukan");
}

async function create(customer, body, photo) {
    const name = validate.name(body.name, "fullName");
    const phone = validate.phone(body.phone, "phoneNumber");
    const address = validate.address(body.address, "address");
    const method = validate.paymentMethod(body.method);
    const wanted = readItems(body.items);
    const buffer = requirePhoto(photo, "Unggah foto bukti pembayaran terlebih dahulu.");

    return uploads.withSaved("payments", buffer, (photoPath) => transaction(async (client) => {
        const { rows: products } = await client.query(
            `SELECT * FROM produk WHERE slug = ANY($1) AND status_produk = 'Active' AND tanggal_dihapus IS NULL
             ORDER BY produk_id FOR SHARE`, [[...wanted.keys()]]);
        if (products.length !== wanted.size) {
            throw new AppError(409, "Ada produk yang sudah tidak tersedia. Muat ulang halaman keranjang.");
        }
        const short = products.filter((p) => p.stok < wanted.get(p.slug));
        if (short.length) {
            throw new AppError(409, `Stok tidak mencukupi: ${short.map((p) =>
                `${p.nama_produk}: dipesan ${wanted.get(p.slug)}, stok tersedia ${p.stok}`).join("; ")}.`);
        }
        const rate = await shipping.forOrder(client, body.rateId);
        const fee = rate ? rate.fee : 0;
        const total = products.reduce((sum, p) => sum + Number(p.harga) * wanted.get(p.slug), fee);
        // Total yang dilihat (dan dibayar) Customer harus sama dengan harga terbaru
        if (Number(body.total) !== total) {
            throw new AppError(409, "Harga produk atau ongkir berubah. Muat ulang halaman keranjang untuk melihat total terbaru.");
        }

        const order = await insertOrder(client, customer.customer_id, total);
        for (const p of products) {
            const qty = wanted.get(p.slug);
            await client.query(
                `INSERT INTO detail_pesanan (pesanan_id, produk_id, jumlah, harga_satuan, subtotal)
                 VALUES ($1, $2, $3, $4, $5)`,
                [order.pesanan_id, p.produk_id, qty, p.harga, Number(p.harga) * qty]);
        }
        await client.query(
            `INSERT INTO pengiriman (pesanan_id, nama_penerima, no_telepon, alamat_pengiriman,
                 distrik, kelurahan, biaya_pengiriman) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
            [order.pesanan_id, name, phone, address, rate?.district ?? null, rate?.village ?? null, fee]);
        await addPayment(client, order, method, photoPath);
        await addHistory(client, order, {
            from: null, activity: "Pesanan Dibuat",
            note: `Pesanan dibuat (${method}); bukti pembayaran dikirim, menunggu verifikasi Admin.`
        });
        return result(client, order);
    }));
}

async function latestPayment(client, order) {
    const { rows } = await client.query(
        "SELECT * FROM pembayaran WHERE pesanan_id = $1 ORDER BY pembayaran_id DESC LIMIT 1", [order.pesanan_id]);
    return rows[0];
}

// Kirim ulang bukti pembayaran setelah bukti sebelumnya ditolak
async function submitPayment(customer, code, body, photo) {
    const method = validate.paymentMethod(body.method);
    const buffer = requirePhoto(photo, "Unggah foto bukti pembayaran terlebih dahulu.");
    return uploads.withSaved("payments", buffer, (photoPath) => transaction(async (client) => {
        const order = await lockOrder(client, code, customer.customer_id);
        if (order.status_pesanan === "Cancelled") throw new AppError(409, "Pesanan ini dibatalkan.");
        if (order.status_pesanan !== "Waiting Payment") {
            throw new AppError(409, "Pembayaran pesanan ini sudah diverifikasi.");
        }
        if ((await latestPayment(client, order))?.status_pembayaran === "Pending") {
            throw new AppError(409, "Bukti pembayaran sedang menunggu verifikasi Admin.");
        }
        await addPayment(client, order, method, photoPath);
        await addHistory(client, order, {
            activity: "Bukti Pembayaran Dikirim",
            note: `Bukti pembayaran baru dikirim (${method}); menunggu verifikasi Admin.`
        });
        return result(client, order);
    }));
}

async function submitReceipt(customer, code, photo) {
    const buffer = requirePhoto(photo, "Pilih foto bukti penerimaan terlebih dahulu.");
    return uploads.withSaved("receipts", buffer, (photoPath) => transaction(async (client) => {
        const order = await lockOrder(client, code, customer.customer_id);
        if (order.status_pesanan !== "Shipped") {
            throw new AppError(409, "Bukti penerimaan hanya dapat dikirim untuk pesanan yang sedang dikirim. " +
                `Status pesanan ini: ${STATUS_LABEL[order.status_pesanan]}.`);
        }
        const active = await client.query(
            `SELECT 1 FROM bukti_penerimaan JOIN pengiriman USING (pengiriman_id)
             WHERE pesanan_id = $1 AND status_verifikasi IN ('Pending', 'Approved')`, [order.pesanan_id]);
        if (active.rowCount) {
            throw new AppError(409, "Bukti penerimaan sudah dikirim dan sedang menunggu verifikasi Admin.");
        }
        await client.query(
            `INSERT INTO bukti_penerimaan (pengiriman_id, path_bukti)
             SELECT pengiriman_id, $2 FROM pengiriman WHERE pesanan_id = $1`, [order.pesanan_id, photoPath]);
        await addHistory(client, order, {
            activity: "Bukti Penerimaan Dikirim",
            note: "Bukti penerimaan dikirim; menunggu verifikasi Admin."
        });
        return result(client, order);
    }));
}

/* ---------------- Admin ---------------- */

// paymentId = bukti yang sedang dilihat Admin, agar keputusan tidak jatuh
// ke bukti lain yang baru dikirim
async function pendingPayment(client, order, paymentId) {
    if (order.status_pesanan === "Cancelled") throw new AppError(409, "Pesanan sudah dibatalkan.");
    const payment = await latestPayment(client, order);
    if (!payment || payment.status_pembayaran !== "Pending" || order.status_pesanan !== "Waiting Payment") {
        throw new AppError(409, "Tidak ada pembayaran yang menunggu verifikasi.");
    }
    if (String(paymentId || "") !== payment.pembayaran_id) {
        throw new AppError(409, "Bukti pembayaran sudah berubah. Muat ulang halaman, lalu periksa lagi.");
    }
    return payment;
}

async function reviewPayment(client, payment, admin, status, reason = null) {
    await client.query(
        `UPDATE pembayaran SET status_pembayaran = $2, admin_id = $3, waktu_verifikasi = CURRENT_TIMESTAMP,
             alasan_penolakan = $4 WHERE pembayaran_id = $1`,
        [payment.pembayaran_id, status, admin.admin_id, reason]);
}

async function verifyPayment(admin, code, paymentId) {
    return transaction(async (client) => {
        const order = await lockOrder(client, code);
        const payment = await pendingPayment(client, order, paymentId);
        const items = await lockItems(client, order.pesanan_id);
        const short = items.filter((i) => i.stok < i.jumlah);
        if (short.length) {
            throw new AppError(409, `Stok tidak mencukupi, verifikasi dibatalkan: ${short.map((i) =>
                `${i.nama_produk}: dipesan ${i.jumlah}, stok tersedia ${i.stok}`).join("; ")}.`);
        }
        for (const item of items) {
            await catalog.moveStock(client, {
                product: item, type: "Keluar", qty: item.jumlah, note: `Penjualan - pesanan ${code}`,
                adminId: admin.admin_id, orderId: order.pesanan_id
            });
        }
        await reviewPayment(client, payment, admin, "Verified");
        await setStatus(client, order, "Processing");
        await addHistory(client, order, {
            to: "Processing", activity: "Pembayaran Diverifikasi", admin,
            note: "Pembayaran diverifikasi; stok dikurangi."
        });
        return result(client, order);
    });
}

async function rejectPayment(admin, code, paymentId, reasonInput) {
    const reason = validate.note(reasonInput);
    if (!reason) throw new AppError(400, "Alasan penolakan wajib diisi.");
    return transaction(async (client) => {
        const order = await lockOrder(client, code);
        const payment = await pendingPayment(client, order, paymentId);
        await reviewPayment(client, payment, admin, "Rejected", reason);
        await addHistory(client, order, {
            activity: "Pembayaran Ditolak", admin, note: `Pembayaran ditolak: ${reason}`
        });
        return result(client, order);
    });
}

// Kembalikan stok jika pesanan ini pernah mengurangi stok. true = ada yang kembali
async function returnStock(client, order, admin) {
    const { rows } = await client.query(
        "SELECT COALESCE(SUM(selisih), 0)::INTEGER AS saldo FROM mutasi_stok WHERE pesanan_id = $1", [order.pesanan_id]);
    if (rows[0].saldo >= 0) return false;
    for (const item of await lockItems(client, order.pesanan_id)) {
        await catalog.moveStock(client, {
            product: item, type: "Masuk", qty: item.jumlah,
            note: `Pengembalian stok - pesanan ${order.kode_pesanan} dibatalkan`,
            adminId: admin.admin_id, orderId: order.pesanan_id
        });
    }
    return true;
}

async function updateStatus(admin, code, status, noteInput) {
    let note = validate.note(noteInput);
    return transaction(async (client) => {
        const order = await lockOrder(client, code);
        if (status === "Completed") {
            throw new AppError(409, "Pesanan hanya dapat selesai setelah Admin menyetujui bukti penerimaan dari Customer.");
        }
        if (!(NEXT_STATUS[order.status_pesanan] || []).includes(status)) {
            throw new AppError(409, `Status ${STATUS_LABEL[order.status_pesanan]} tidak dapat diubah menjadi ` +
                `${STATUS_LABEL[status] || "status itu"}.`);
        }
        if (status === "Cancelled" && await returnStock(client, order, admin)) {
            note = `${note} Stok dikembalikan.`.trim();
        }
        if (status === "Shipped") {
            await client.query(
                `UPDATE pengiriman SET status_pengiriman = 'Shipped', tanggal_pengiriman = CURRENT_TIMESTAMP
                 WHERE pesanan_id = $1`, [order.pesanan_id]);
        }
        await setStatus(client, order, status);
        await addHistory(client, order, {
            to: status, activity: status === "Shipped" ? "Pesanan Dikirim" : "Pesanan Dibatalkan", admin, note
        });
        return result(client, order);
    });
}

async function reviewReceipt(admin, code, receiptId, approve, reasonInput) {
    const reason = validate.note(reasonInput);
    return transaction(async (client) => {
        const order = await lockOrder(client, code);
        const { rows } = await client.query(
            `SELECT b.* FROM bukti_penerimaan b JOIN pengiriman s USING (pengiriman_id)
             WHERE s.pesanan_id = $1 AND b.bukti_penerimaan_id::TEXT = $2`, [order.pesanan_id, receiptId]);
        if (!rows[0]) throw new AppError(404, "Bukti penerimaan tidak ditemukan.");
        if (rows[0].status_verifikasi !== "Pending") {
            throw new AppError(409, "Bukti penerimaan ini sudah diverifikasi sebelumnya.");
        }
        if (order.status_pesanan !== "Shipped") throw new AppError(409, "Pesanan ini tidak sedang dikirim.");

        await client.query(
            `UPDATE bukti_penerimaan SET status_verifikasi = $2, admin_id = $3,
                 waktu_verifikasi = CURRENT_TIMESTAMP, alasan_penolakan = $4 WHERE bukti_penerimaan_id = $1`,
            [rows[0].bukti_penerimaan_id, approve ? "Approved" : "Rejected", admin.admin_id, approve ? null : reason || null]);
        if (approve) {
            await client.query(
                `UPDATE pengiriman SET status_pengiriman = 'Delivered', tanggal_diterima = CURRENT_TIMESTAMP
                 WHERE pesanan_id = $1`, [order.pesanan_id]);
            await setStatus(client, order, "Completed");
            await addHistory(client, order, {
                to: "Completed", activity: "Bukti Penerimaan Disetujui", admin,
                note: "Bukti penerimaan disetujui; pesanan selesai."
            });
        } else {
            await addHistory(client, order, {
                activity: "Bukti Penerimaan Ditolak", admin,
                note: `Bukti penerimaan ditolak${reason ? `: ${reason}` : "."}`
            });
        }
        return result(client, order);
    });
}

/* ---------------- Foto bukti ---------------- */

const FILES = {
    payments: `SELECT b.bukti_pembayaran AS path, o.customer_id FROM pembayaran b JOIN pesanan o USING (pesanan_id)
               WHERE b.pembayaran_id::TEXT = $1`,
    receipts: `SELECT b.path_bukti AS path, o.customer_id FROM bukti_penerimaan b JOIN pengiriman USING (pengiriman_id)
               JOIN pesanan o USING (pesanan_id) WHERE b.bukti_penerimaan_id::TEXT = $1`
};

// Lokasi file, hanya untuk Admin atau pemilik pesanan
async function photoFile(kind, id, admin, customer) {
    const { rows } = Object.hasOwn(FILES, kind) ? await query(FILES[kind], [id]) : { rows: [] };
    const allowed = rows[0] && (admin || customer?.customer_id === rows[0].customer_id);
    const file = allowed && uploads.absolutePath(rows[0].path);
    if (!file) throw new AppError(404, "Foto tidak ditemukan.");
    return file;
}

module.exports = {
    list, create, submitPayment, submitReceipt,
    verifyPayment, rejectPayment, updateStatus, reviewReceipt, photoFile
};
