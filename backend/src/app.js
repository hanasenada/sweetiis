"use strict";

const path = require("node:path");
const express = require("express");
const { rateLimit } = require("express-rate-limit");
const multer = require("multer");
const accounts = require("./accounts");
const catalog = require("./catalog");
const config = require("./config");
const { query } = require("./db");
const { AppError } = require("./errors");
const orders = require("./orders");
const session = require("./session");
const shipping = require("./shipping");
const uploads = require("./uploads");

const app = express();
app.disable("x-powered-by");
app.set("trust proxy", config.trustProxy);

app.use((req, res, next) => {
    res.set({
        "X-Content-Type-Options": "nosniff",
        "X-Frame-Options": "SAMEORIGIN",
        "Referrer-Policy": "same-origin"
    });
    next();
});

/* =========================================================
   API
========================================================= */

const api = express.Router();
const customerOnly = session.requireRole("customer");
const adminOnly = session.requireRole("admin");

api.use((req, res, next) => {
    res.set("Cache-Control", "no-store");
    // Permintaan yang mengubah data hanya diterima dari website ini sendiri
    const origin = req.headers.origin;
    if (req.method !== "GET" && origin && URL.parse(origin)?.host !== req.headers.host) {
        throw new AppError(403, "Permintaan dari website lain ditolak.");
    }
    next();
});
// Foto produk dari formulir Admin dikirim di dalam JSON
api.use("/admin/products", adminOnly, express.json({ limit: "8mb" }));
api.use(express.json({ limit: "100kb" }));
api.use((req, res, next) => { req.body ??= {}; next(); });

function sendPhoto(res, file) {
    res.sendFile(path.basename(file), { root: path.dirname(file), cacheControl: false });
}

function limiter(limit, minutes, message, skipSuccessfulRequests) {
    return rateLimit({
        windowMs: minutes * 60 * 1000, limit, skipSuccessfulRequests,
        standardHeaders: true, legacyHeaders: false,
        handler: (req, res) => res.status(429).json({ error: message })
    });
}
const loginLimit = limiter(10, 15, "Terlalu banyak percobaan login. Coba lagi dalam 15 menit.", true);
const registerLimit = limiter(30, 60, "Terlalu banyak pendaftaran dari jaringan ini. Coba lagi nanti.", false);

api.get("/health", async (req, res) => {
    await query("SELECT 1");
    res.json({ status: "ok" });
});

api.get("/products", async (req, res) => res.json({ products: await catalog.listPublic() }));

api.get("/shipping-rates", async (req, res) => res.json({ rates: await shipping.list({ activeOnly: true }) }));

/* ---------------- Akun Customer ---------------- */

api.post("/customer/register", registerLimit, async (req, res) => {
    res.status(201).json({ profile: await accounts.registerCustomer(req.body) });
});
api.post("/customer/login", loginLimit, async (req, res) => {
    const customer = await accounts.login("customer", req.body);
    session.start(res, "customer", customer);
    res.json({ profile: accounts.profileOf(customer) });
});
api.post("/customer/logout", (req, res) => {
    session.end(res, "customer");
    res.json({});
});
// Belum login bukan kesalahan: profile = null
api.get("/customer/me", async (req, res) => {
    res.json({ profile: accounts.profileOf(await session.current(req, "customer")) });
});
api.patch("/customer/me", customerOnly, async (req, res) => {
    res.json({ profile: await accounts.updateAddress(req.customer, req.body.alamat) });
});

api.get("/customer/photo", customerOnly, (req, res) => sendPhoto(res, accounts.photoFile(req.customer)));
api.post("/customer/photo", customerOnly, uploads.photoField, async (req, res) => {
    if (!req.file) throw new AppError(400, "Pilih foto terlebih dahulu.");
    res.json({ profile: await accounts.updatePhoto(req.customer, req.file.buffer) });
});
api.delete("/customer/photo", customerOnly, async (req, res) => {
    res.json({ profile: await accounts.updatePhoto(req.customer, null) });
});

/* ---------------- Pesanan Customer ---------------- */

api.get("/orders", customerOnly, async (req, res) => {
    res.json({ orders: await orders.list({ customerId: req.customer.customer_id }) });
});
api.post("/orders", customerOnly, uploads.photoField, async (req, res) => {
    let data;
    try { data = JSON.parse(req.body.data); } catch { data = null; }
    if (!data || typeof data !== "object") throw new AppError(400, "Data pesanan tidak valid.");
    res.status(201).json({ order: await orders.create(req.customer, data, req.file) });
});
api.post("/orders/:code/payments", customerOnly, uploads.photoField, async (req, res) => {
    res.status(201).json({ order: await orders.submitPayment(req.customer, req.params.code, req.body, req.file) });
});
api.post("/orders/:code/receipts", customerOnly, uploads.photoField, async (req, res) => {
    res.status(201).json({ order: await orders.submitReceipt(req.customer, req.params.code, req.file) });
});

api.get("/files/:kind/:id", async (req, res) => {
    const admin = await session.current(req, "admin");
    const customer = admin ? null : await session.current(req, "customer");
    const file = await orders.photoFile(req.params.kind, req.params.id, admin, customer);
    sendPhoto(res, file);
});

/* ---------------- Admin ---------------- */

const adminProfile = (admin) => admin ? { nama: admin.nama, email: admin.email } : null;

api.post("/admin/login", loginLimit, async (req, res) => {
    const admin = await accounts.login("admin", req.body);
    session.start(res, "admin", admin);
    res.json({ admin: adminProfile(admin) });
});
api.post("/admin/logout", (req, res) => {
    session.end(res, "admin");
    res.json({});
});
api.get("/admin/me", async (req, res) => {
    res.json({ admin: adminProfile(await session.current(req, "admin")) });
});

api.use("/admin", adminOnly);

api.post("/admin/password", loginLimit, async (req, res) => {
    // Sesi lain gugur; sesi ini diperbarui agar Admin tetap login
    session.start(res, "admin", await accounts.changeAdminPassword(req.admin, req.body));
    res.json({});
});

api.get("/admin/products", async (req, res) => res.json({ products: await catalog.listAdmin() }));
api.post("/admin/products", async (req, res) => {
    res.status(201).json({ product: await catalog.create(req.body) });
});
api.patch("/admin/products/:slug", async (req, res) => {
    res.json({ product: await catalog.update(req.params.slug, req.body) });
});
api.delete("/admin/products/:slug", async (req, res) => {
    await catalog.remove(req.params.slug);
    res.json({});
});

api.get("/admin/stock-mutations", async (req, res) => res.json({ mutations: await catalog.listMutations() }));
api.post("/admin/stock-mutations", async (req, res) => {
    res.status(201).json({ mutations: await catalog.recordMutation(req.admin, req.body) });
});

api.get("/admin/shipping-rates", async (req, res) => {
    res.json({ rates: await shipping.list({ activeOnly: false }) });
});
api.post("/admin/shipping-rates", async (req, res) => {
    res.status(201).json({ rate: await shipping.create(req.body) });
});
api.patch("/admin/shipping-rates/:id", async (req, res) => {
    res.json({ rate: await shipping.update(req.params.id, req.body) });
});

api.get("/admin/orders", async (req, res) => res.json({ orders: await orders.list() }));
// Penanda ringan: berubah setiap ada aktivitas pesanan atau stok
api.get("/admin/version", async (req, res) => {
    const { rows } = await query(
        `SELECT CONCAT((SELECT MAX(riwayat_id) FROM riwayat_status_pesanan), '-',
                       (SELECT MAX(mutasi_id) FROM mutasi_stok)) AS version`);
    res.json(rows[0]);
});
api.post("/admin/orders/:code/payment/verify", async (req, res) => {
    res.json({ order: await orders.verifyPayment(req.admin, req.params.code, req.body.paymentId) });
});
api.post("/admin/orders/:code/payment/reject", async (req, res) => {
    res.json({ order: await orders.rejectPayment(req.admin, req.params.code, req.body.paymentId, req.body.reason) });
});
api.post("/admin/orders/:code/status", async (req, res) => {
    res.json({ order: await orders.updateStatus(req.admin, req.params.code, req.body.status, req.body.note) });
});
api.post("/admin/orders/:code/receipts/:id/approve", async (req, res) => {
    res.json({ order: await orders.reviewReceipt(req.admin, req.params.code, req.params.id, true) });
});
api.post("/admin/orders/:code/receipts/:id/reject", async (req, res) => {
    res.json({ order: await orders.reviewReceipt(req.admin, req.params.code, req.params.id, false, req.body.reason) });
});

api.use(() => { throw new AppError(404, "Alamat API tidak ditemukan."); });

api.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    let status = error.status || 500;
    let message = error.message;
    if (error instanceof multer.MulterError) {
        status = 400;
        message = error.code === "LIMIT_FILE_SIZE"
            ? "Ukuran foto lebih dari 5 MB. Pilih foto yang lebih kecil." : "Unggahan foto tidak valid.";
    } else if (!(error instanceof AppError)) {
        if (status >= 500) console.error(`${req.method} ${req.originalUrl}`, error);
        message = status >= 500 ? "Terjadi kesalahan di server. Coba lagi." :
            status === 413 ? "Data yang dikirim terlalu besar." : "Permintaan tidak valid.";
    }
    res.status(status).json({ error: message, field: error.field });
});

app.use("/api", api);

/* =========================================================
   HALAMAN WEBSITE
   Hanya file website yang dapat dibuka. Folder backend/, database/,
   dan file seperti .env tidak pernah dikirim ke browser.
========================================================= */

const SITE_FILE = /^\/(?:(?:admin|images|images\/profile)\/)?[^/]+\.(?:html|css|js|png|jpe?g|webp|svg|gif|ico)$/i;

app.get("/", (req, res) => res.redirect("/index.html"));
app.get(["/admin", "/admin/"], (req, res) => res.redirect("/admin/index.html"));

app.use("/uploads/products", express.static(path.join(config.UPLOAD_DIR, "products"), {
    index: false, immutable: true, maxAge: "30d"
}));

const site = express.static(config.SITE_DIR, {
    index: false, dotfiles: "ignore",
    // Browser selalu memeriksa versi terbaru HTML, CSS, dan JS
    setHeaders: (res) => res.set("Cache-Control", "no-cache")
});
app.use((req, res, next) => {
    let file;
    try { file = decodeURIComponent(req.path); } catch { return next(); }
    return SITE_FILE.test(file) && !/[\\\0]/.test(file) ? site(req, res, next) : next();
});

app.use((req, res) => res.status(404).type("text").send("Halaman tidak ditemukan."));

module.exports = app;
