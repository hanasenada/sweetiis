"use strict";

// npm test: menguji API dengan database terpisah "sweetiis_test"
// (dibuat ulang setiap kali). Database website tidak disentuh.

const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { before, after, test } = require("node:test");
const { Client } = require("pg");

const ADMIN = { email: "admin@sweetiis.example", password: "admin-uji-123" };

process.env.DB_NAME = "sweetiis_test";
process.env.ADMIN_EMAIL = ADMIN.email;
process.env.ADMIN_PASSWORD = ADMIN.password;
process.env.UPLOAD_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "sweetiis-"));

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
let base, server, pool;

before(async () => {
    const config = require("../src/config");
    const client = new Client({ ...config.db, database: "postgres" });
    await client.connect();
    await client.query("DROP DATABASE IF EXISTS sweetiis_test WITH (FORCE)");
    await client.end();
    execFileSync(process.execPath, [path.join(__dirname, "../scripts/setup.js")], { env: process.env });

    pool = require("../src/db").pool;
    server = require("../src/app").listen(0);
    await new Promise((resolve) => server.once("listening", resolve));
    base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
    server?.close();
    await pool?.end();
    fs.rmSync(process.env.UPLOAD_DIR, { recursive: true, force: true });
});

// Satu "browser" dengan cookie sendiri
function browser() {
    const jar = new Map();
    return async (method, url, body, headers = {}) => {
        const isForm = body instanceof FormData;
        const response = await fetch(base + url, {
            method,
            body: isForm || body === undefined ? body : JSON.stringify(body),
            headers: {
                cookie: [...jar].map(([k, v]) => `${k}=${v}`).join("; "),
                ...(isForm || body === undefined ? {} : { "content-type": "application/json" }),
                ...headers
            }
        });
        for (const line of response.headers.getSetCookie()) {
            const [, name, value] = /^([^=]+)=([^;]*)/.exec(line);
            jar.set(name, value);
        }
        const json = response.headers.get("content-type")?.includes("json");
        return { status: response.status, data: json ? await response.json() : null, jar };
    };
}

let counter = 0;
async function newCustomer() {
    const go = browser();
    const account = {
        nama: "Budi Uji", email: `budi${++counter}@test.id`, no_telepon: "081234567890",
        jenis_kelamin: "Laki-laki", password: "rahasia123", confirm: "rahasia123"
    };
    assert.equal((await go("POST", "/api/customer/register", account)).status, 201);
    assert.equal((await go("POST", "/api/customer/login", account)).status, 200);
    return go;
}

async function newAdmin() {
    const go = browser();
    assert.equal((await go("POST", "/api/admin/login", ADMIN)).status, 200);
    return go;
}

function photo(fields = {}, buffer = PNG) {
    const form = new FormData();
    for (const [key, value] of Object.entries(fields)) form.append(key, value);
    form.append("photo", new Blob([buffer]), "foto.png");
    return form;
}

function orderForm(items, total, extra = {}, buffer) {
    return photo({ data: JSON.stringify({
        name: "Budi Uji", phone: "081234567890", address: "Jl. Seroja 1", method: "QRIS", items, total, ...extra
    }) }, buffer);
}

async function stockOf(slug) {
    return (await pool.query("SELECT stok FROM produk WHERE slug = $1", [slug])).rows[0].stok;
}

const urlOf = (order) => `/api/admin/orders/${encodeURIComponent(order.id)}`;

async function placeOrder(go, slug = "brownie-box", qty = 2, price = 30000) {
    const { status, data } = await go("POST", "/api/orders", orderForm([{ productId: slug, qty }], price * qty));
    assert.equal(status, 201, JSON.stringify(data));
    return data.order;
}

test("pendaftaran dan login", async () => {
    const go = browser();
    const account = {
        nama: "Siti", email: "Siti@Test.id", no_telepon: "081234567890",
        jenis_kelamin: "Perempuan", password: "rahasia123", confirm: "rahasia123"
    };
    assert.equal((await go("POST", "/api/customer/register", { ...account, no_telepon: "12" })).data.field, "no_telepon");
    assert.equal((await go("POST", "/api/customer/register", { ...account, email: ADMIN.email })).status, 400);
    const created = await go("POST", "/api/customer/register", account);
    assert.equal(created.status, 201);
    assert.equal(created.data.profile.password_hash, undefined);
    assert.equal((await go("POST", "/api/customer/register", { ...account, email: "SITI@test.id" })).status, 409);
    assert.equal((await go("POST", "/api/customer/login", { email: "siti@test.id", password: "salah" })).status, 401);
    assert.equal((await go("GET", "/api/customer/me")).data.profile, null);
    await go("POST", "/api/customer/login", account);
    assert.equal((await go("GET", "/api/customer/me")).data.profile.email, "siti@test.id");
});

test("Customer tidak dapat memakai API Admin, cookie palsu ditolak", async () => {
    const go = await newCustomer();
    assert.equal((await go("GET", "/api/admin/orders")).status, 401);
    assert.equal((await go("POST", "/api/admin/products", { name: "x" })).status, 401);
    const { jar } = await go("GET", "/api/customer/me");
    const token = jar.get("sweetiis_customer");
    const forge = (cookie) => browser()("GET", "/api/admin/orders", undefined, { cookie });
    assert.equal((await forge(`sweetiis_admin=${token}`)).status, 401);
    const other = await browser()("GET", "/api/customer/me", undefined,
        { cookie: `sweetiis_customer=${token.replace(/^\d+/, "1")}x` });
    assert.equal(other.data.profile, null);
});

test("permintaan dari website lain ditolak", async () => {
    const go = await newCustomer();
    assert.equal((await go("PATCH", "/api/customer/me", { alamat: "X" }, { origin: "https://jahat.example" })).status, 403);
});

test("alur lengkap: tolak, kirim ulang, verifikasi, kirim, terima", async () => {
    const [go, admin] = [await newCustomer(), await newAdmin()];
    const before = await stockOf("brownie-box");
    let order = await placeOrder(go);
    assert.equal(order.status, "Waiting Payment");
    assert.equal(await stockOf("brownie-box"), before, "stok belum berubah");

    const again = () => go("POST", `/api/orders/${encodeURIComponent(order.id)}/payments`, photo({ method: "Transfer Bank" }));
    assert.equal((await again()).status, 409, "bukti masih menunggu");
    const first = order.payment.paymentId;
    assert.equal((await admin("POST", `${urlOf(order)}/payment/reject`, { paymentId: first })).status, 400, "alasan wajib");
    assert.equal((await admin("POST", `${urlOf(order)}/payment/reject`, { paymentId: first, reason: "Buram" })).status, 200);
    order = (await again()).data.order;
    assert.equal(order.payments.length, 2);
    assert.equal((await admin("POST", `${urlOf(order)}/payment/verify`, { paymentId: first })).status, 409, "bukti lama");

    const verify = () => admin("POST", `${urlOf(order)}/payment/verify`, { paymentId: order.payment.paymentId });
    const both = await Promise.all([verify(), verify()]);
    assert.deepEqual(both.map((r) => r.status).sort(), [200, 409], "verifikasi ganda");
    assert.equal(await stockOf("brownie-box"), before - 2);

    const receipt = () => go("POST", `/api/orders/${encodeURIComponent(order.id)}/receipts`, photo());
    assert.equal((await receipt()).status, 409, "belum dikirim");
    assert.equal((await admin("POST", `${urlOf(order)}/status`, { status: "Completed" })).status, 409);
    assert.equal((await admin("POST", `${urlOf(order)}/status`, { status: "Shipped" })).status, 200);
    order = (await receipt()).data.order;
    const done = await admin("POST", `${urlOf(order)}/receipts/${order.receipts[0].id}/approve`, {});
    assert.equal(done.data.order.status, "Completed");
    assert.equal(done.data.order.shipping.status, "Delivered");
});

test("pembatalan mengembalikan stok satu kali", async () => {
    const [go, admin] = [await newCustomer(), await newAdmin()];
    const before = await stockOf("cookies-classic");
    const order = await placeOrder(go, "cookies-classic", 3, 10000);
    await admin("POST", `${urlOf(order)}/payment/verify`, { paymentId: order.payment.paymentId });
    assert.equal(await stockOf("cookies-classic"), before - 3);
    const cancel = () => admin("POST", `${urlOf(order)}/status`, { status: "Cancelled" });
    assert.equal((await cancel()).data.order.stock.returned, true);
    assert.equal((await cancel()).status, 409);
    assert.equal(await stockOf("cookies-classic"), before);
});

test("harga, stok, dan foto diperiksa server", async () => {
    const go = await newCustomer();
    const send = (...args) => go("POST", "/api/orders", orderForm(...args));
    const item = [{ productId: "brownie-box", qty: 1 }];
    assert.equal((await send(item, 1)).status, 409, "harga dipalsukan");
    assert.equal((await send([{ productId: "brownie-box", qty: 9999 }], 9999 * 30000)).status, 409, "stok kurang");
    assert.equal((await send([{ productId: "brownie-box", qty: -1 }], -30000)).status, 400);
    assert.equal((await send(item, 30000, {}, Buffer.from("<script>alert(1)</script>"))).status, 400, "bukan foto");
    assert.equal((await send(item, 30000, {}, Buffer.concat([PNG, Buffer.alloc(6 * 1024 * 1024)]))).status, 400, "terlalu besar");
    assert.equal((await go("GET", "/api/orders")).data.orders.length, 0);
});

test("pesanan dan foto bukti hanya untuk pemilik dan Admin", async () => {
    const [owner, stranger, admin] = [await newCustomer(), await newCustomer(), await newAdmin()];
    const order = await placeOrder(owner);
    const file = order.payment.imageKey;
    assert.equal((await owner("GET", file)).status, 200);
    assert.equal((await admin("GET", file)).status, 200);
    assert.equal((await stranger("GET", file)).status, 404);
    assert.equal((await browser()("GET", file)).status, 404);
    assert.equal((await stranger("GET", "/api/orders")).data.orders.length, 0);
    const code = encodeURIComponent(order.id);
    assert.equal((await stranger("POST", `/api/orders/${code}/payments`, photo({ method: "QRIS" }))).status, 404);
});

test("ongkir per kelurahan", async () => {
    const [go, admin] = [await newCustomer(), await newAdmin()];
    const add = (body) => admin("POST", "/api/admin/shipping-rates", body);
    const area = { district: "Distrik Uji", village: "Kelurahan Uji", fee: 10000 };
    assert.equal((await go("POST", "/api/admin/shipping-rates", area)).status, 401);
    assert.equal((await add({ ...area, fee: -1 })).status, 400);
    assert.equal((await add({ ...area, fee: "" })).status, 400);
    const { data: { rate } } = await add(area);
    assert.equal((await add({ ...area, village: "KELURAHAN uji" })).status, 409, "lokasi ganda");

    const items = [{ productId: "brownie-box", qty: 1 }];
    const send = (total, rateId) => go("POST", "/api/orders", orderForm(items, total, { rateId }));
    assert.equal((await send(30000)).status, 400, "wajib pilih lokasi");
    assert.equal((await send(30000, rate.id)).status, 409, "ongkir tidak dihitung");
    const { data: { order } } = await send(40000, rate.id);
    assert.deepEqual([order.subtotal, order.shippingFee, order.total, order.payment.amount], [30000, 10000, 40000, 40000]);
    assert.match(order.shipping.address, /Kel\. Kelurahan Uji, Distrik Distrik Uji$/);

    const off = await admin("PATCH", `/api/admin/shipping-rates/${rate.id}`, { ...area, status: "Inactive" });
    assert.equal(off.data.rate.status, "Inactive");
    assert.equal((await go("GET", "/api/shipping-rates")).data.rates.length, 0);
    assert.equal((await send(40000, rate.id)).status, 409, "tarif nonaktif");
    assert.equal((await send(30000)).status, 201, "tanpa tarif aktif");
});

test("foto profil hanya untuk pemiliknya", async () => {
    const [go, other] = [await newCustomer(), await newCustomer()];
    assert.equal((await go("GET", "/api/customer/photo")).status, 404);
    assert.equal((await go("POST", "/api/customer/photo", photo({}, Buffer.from("bukan foto sama sekali")))).status, 400);
    const { data: { profile } } = await go("POST", "/api/customer/photo", photo());
    assert.equal((await go("GET", profile.foto)).status, 200);
    assert.equal((await other("GET", profile.foto)).status, 404);
    assert.equal((await go("DELETE", "/api/customer/photo")).data.profile.foto, "");
    assert.equal(fs.readdirSync(path.join(process.env.UPLOAD_DIR, "profiles")).length, 0, "file lama dihapus");
});

test("produk: tambah, ubah, hapus, stok", async () => {
    const admin = await newAdmin();
    const image = `data:image/png;base64,${PNG.toString("base64")}`;
    const input = { name: "Kue Lapis", description: "Enak", price: 12000, category: "Makanan", status: "Active", image };
    const { data: { product } } = await admin("POST", "/api/admin/products", input);
    assert.equal(product.id, "kue-lapis");
    assert.equal((await admin("GET", `/${product.image}`)).status, 200);
    assert.equal((await admin("POST", "/api/admin/products", input)).status, 409, "nama ganda");

    const mutate = (type, qty) => admin("POST", "/api/admin/stock-mutations",
        { productId: product.id, type, qty, note: "Uji" });
    assert.equal((await mutate("Masuk", 5)).data.mutations[0].stockAfter, 5);
    assert.equal((await mutate("Keluar", 6)).status, 409);
    const changed = await admin("PATCH", `/api/admin/products/${product.id}`, { price: 15000 });
    assert.equal(changed.data.product.price, 15000);
    assert.equal(changed.data.product.stock, 5);
    assert.equal((await admin("DELETE", `/api/admin/products/${product.id}`)).status, 200);
    const list = (await admin("GET", "/api/products")).data.products;
    assert.ok(!list.some((p) => p.id === product.id));
});

test("file backend tidak dapat dibuka lewat website", async () => {
    const go = browser();
    assert.equal((await go("GET", "/index.html")).status, 200);
    for (const url of ["/backend/.env", "/backend/server.js", "/database/02_create_tables.sql", "/.gitignore",
        "/images/..%2fbackend%2fserver.js"]) {
        assert.equal((await go("GET", url)).status, 404, url);
    }
});

test("ganti password Admin mengakhiri sesi lain", async () => {
    const [one, two] = [await newAdmin(), await newAdmin()];
    const change = (oldPassword, newPassword) => one("POST", "/api/admin/password",
        { oldPassword, newPassword, confirm: newPassword });
    assert.equal((await change("salah", "password-baru")).status, 400);
    assert.equal((await change(ADMIN.password, "password-baru")).status, 200);
    assert.equal((await one("GET", "/api/admin/orders")).status, 200);
    assert.equal((await two("GET", "/api/admin/orders")).status, 401);
    assert.equal((await change("password-baru", ADMIN.password)).status, 200);
});
