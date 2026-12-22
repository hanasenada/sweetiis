"use strict";

const { query, transaction } = require("./db");
const { AppError } = require("./errors");
const uploads = require("./uploads");
const validate = require("./validate");

const SELECT = `
    SELECT p.*, k.nama_kategori
    FROM produk p JOIN kategori k USING (kategori_id)`;

// Nama field mengikuti products-data.js di browser
function toProduct(row) {
    return {
        id: row.slug,
        name: row.nama_produk,
        category: row.nama_kategori,
        price: Number(row.harga),
        stock: row.stok,
        status: row.status_produk,
        image: row.gambar || "",
        detailPage: row.halaman_detail || "",
        description: row.deskripsi || ""
    };
}

// Untuk Customer: produk Active, ditambah produk Draft/terhapus yang punya
// halaman detail sendiri. Halaman itu tetap dapat dibuka, jadi website perlu
// tahu bahwa produknya tidak tersedia.
async function listPublic() {
    const { rows } = await query(`${SELECT}
        WHERE (p.status_produk = 'Active' AND p.tanggal_dihapus IS NULL) OR p.halaman_detail IS NOT NULL
        ORDER BY p.urutan, p.produk_id`);
    return rows.map((row) => ({
        ...toProduct(row),
        status: row.tanggal_dihapus ? "Draft" : row.status_produk
    }));
}

async function listAdmin() {
    const { rows } = await query(`${SELECT} WHERE p.tanggal_dihapus IS NULL ORDER BY p.urutan, p.produk_id`);
    return rows.map(toProduct);
}

async function findActive(client, slug) {
    const { rows } = await client.query(
        "SELECT * FROM produk WHERE slug = $1 AND tanggal_dihapus IS NULL FOR UPDATE", [slug]);
    if (!rows[0]) throw new AppError(404, "Produk tidak ditemukan di katalog.");
    return rows[0];
}

/* ---------------- Tambah, ubah, hapus ---------------- */

function text(value, label, max) {
    const result = validate.clean(value);
    if (!result) throw new AppError(400, `${label} wajib diisi.`);
    if (result.length > max) throw new AppError(400, `${label} maksimal ${max} karakter.`);
    if (/[<>]/.test(result)) throw new AppError(400, `${label} tidak boleh memuat tanda < atau >.`);
    return result;
}

// Hanya field yang dikirim yang diperiksa dan diubah
async function columnsOf(client, body) {
    const columns = {};
    if (body.name !== undefined) columns.nama_produk = text(body.name, "Nama produk", 150);
    if (body.description !== undefined) columns.deskripsi = text(body.description, "Deskripsi", 2000);
    if (body.price !== undefined) {
        columns.harga = validate.positiveInt(body.price, "Harga harus berupa angka bulat lebih dari 0.", 999999999);
    }
    if (body.status !== undefined) {
        if (!["Active", "Draft"].includes(body.status)) throw new AppError(400, "Status produk tidak dikenal.");
        columns.status_produk = body.status;
    }
    if (body.category !== undefined) {
        const { rows } = await client.query("SELECT kategori_id FROM kategori WHERE nama_kategori = $1", [body.category]);
        if (!rows[0]) throw new AppError(400, "Kategori tidak ditemukan.");
        columns.kategori_id = rows[0].kategori_id;
    }
    return columns;
}

// Foto dari formulir Admin dikirim sebagai data URL
function decodeImage(image) {
    const match = /^data:image\/[\w.+-]+;base64,([A-Za-z0-9+/=]+)$/.exec(image);
    if (!match) throw new AppError(400, "Gambar produk tidak valid.");
    return Buffer.from(match[1], "base64");
}

// work(columns) menerima kolom siap simpan, termasuk gambar bila diganti
function withImage(body, currentImage, columns, work) {
    if (body.image === undefined || body.image === currentImage) return work(columns);
    if (!body.image) return work({ ...columns, gambar: null });
    return uploads.withSaved("products", decodeImage(String(body.image)),
        (stored) => work({ ...columns, gambar: stored }));
}

async function toClient(client, id) {
    const { rows } = await client.query(`${SELECT} WHERE p.produk_id = $1`, [id]);
    return toProduct(rows[0]);
}

async function assertNameFree(client, name, exceptId) {
    const { rowCount } = await client.query(
        `SELECT 1 FROM produk WHERE LOWER(nama_produk) = LOWER($1) AND tanggal_dihapus IS NULL
         AND produk_id IS DISTINCT FROM $2`, [name, exceptId]);
    if (rowCount) throw new AppError(409, "Nama produk ini sudah dipakai.");
}

function slugBase(name) {
    return name.normalize("NFKD").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60)
        || "produk";
}

async function create(body) {
    const input = { name: "", description: "", price: 0, category: "", status: "Active", ...body };
    const columns = await columnsOf({ query }, input);
    return withImage(input, "", columns, (values) => transaction(async (client) => {
        // Satu per satu: slug dan urutan dihitung dari data yang ada
        await client.query("LOCK TABLE produk IN SHARE ROW EXCLUSIVE MODE");
        await assertNameFree(client, values.nama_produk, null);

        const base = slugBase(values.nama_produk);
        let slug = base;
        for (let n = 2; (await client.query("SELECT 1 FROM produk WHERE slug = $1", [slug])).rowCount; n++) {
            slug = `${base}-${n}`;
        }
        // Produk baru tampil paling atas; stok diisi lewat Manage Inventory
        const { rows } = await client.query(
            `INSERT INTO produk (kategori_id, nama_produk, deskripsi, harga, stok, status_produk, gambar, slug, urutan)
             VALUES ($1, $2, $3, $4, 0, $5, $6, $7, (SELECT COALESCE(MIN(urutan), 1) - 1 FROM produk))
             RETURNING produk_id`,
            [values.kategori_id, values.nama_produk, values.deskripsi, values.harga, values.status_produk,
                values.gambar || null, slug]);
        return toClient(client, rows[0].produk_id);
    }));
}

async function update(slug, body) {
    const columns = await columnsOf({ query }, body);
    const before = await query("SELECT gambar FROM produk WHERE slug = $1", [slug]);
    const oldImage = before.rows[0]?.gambar || "";

    const product = await withImage(body, oldImage, columns, (values) => transaction(async (client) => {
        const row = await findActive(client, slug);
        if (values.nama_produk) await assertNameFree(client, values.nama_produk, row.produk_id);
        const names = Object.keys(values);
        if (names.length) {
            await client.query(
                `UPDATE produk SET ${names.map((n, i) => `${n} = $${i + 2}`).join(", ")} WHERE produk_id = $1`,
                [row.produk_id, ...names.map((n) => values[n])]);
        }
        return toClient(client, row.produk_id);
    }));
    if (product.image !== oldImage) await uploads.remove(oldImage);
    return product;
}

async function remove(slug) {
    await transaction(async (client) => {
        const row = await findActive(client, slug);
        await client.query("UPDATE produk SET tanggal_dihapus = CURRENT_TIMESTAMP WHERE produk_id = $1", [row.produk_id]);
    });
}

/* ---------------- Stok ---------------- */

// Ubah stok dan catat mutasinya. Baris produk harus sudah dikunci (FOR UPDATE).
async function moveStock(client, { product, type, qty, note, adminId, orderId = null }) {
    const before = product.stok;
    const after = type === "Masuk" ? before + qty : before - qty;
    if (after < 0) {
        throw new AppError(409, `Stok ${product.nama_produk} tidak mencukupi (tersedia ${before}, diminta ${qty}).`);
    }
    await client.query("UPDATE produk SET stok = $2 WHERE produk_id = $1", [product.produk_id, after]);
    const { rows } = await client.query(
        `INSERT INTO mutasi_stok
            (produk_id, admin_id, pesanan_id, jenis_mutasi, jumlah, stok_sebelum, stok_sesudah, selisih, keterangan)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING mutasi_id`,
        [product.produk_id, adminId, orderId, type, qty, before, after, after - before, note]);
    return rows[0].mutasi_id;
}

async function listMutations(client = { query }, id = null) {
    const { rows } = await client.query(
        `SELECT m.*, p.slug, p.nama_produk, a.nama AS nama_admin, o.kode_pesanan
         FROM mutasi_stok m
         JOIN produk p USING (produk_id)
         LEFT JOIN admin a ON a.admin_id = m.admin_id
         LEFT JOIN pesanan o ON o.pesanan_id = m.pesanan_id
         WHERE $1::BIGINT IS NULL OR m.mutasi_id = $1
         ORDER BY m.mutasi_id`, [id]);
    return rows.map((m) => ({
        id: `MUT-${m.mutasi_id}`,
        productId: m.slug,
        productName: m.nama_produk,
        // Penyesuaian tampil sebagai Masuk/Keluar sesuai arah perubahannya
        type: m.selisih > 0 ? "Masuk" : "Keluar",
        qty: m.jumlah,
        stockBefore: m.stok_sebelum,
        stockAfter: m.stok_sesudah,
        note: m.keterangan || "",
        admin: m.nama_admin || "Sistem",
        orderId: m.kode_pesanan || null,
        createdAt: m.tanggal_mutasi
    }));
}

async function recordMutation(admin, body) {
    if (!["Masuk", "Keluar"].includes(body.type)) throw new AppError(400, "Jenis mutasi tidak dikenal.");
    const qty = validate.positiveInt(body.qty, "Jumlah mutasi harus berupa bilangan bulat lebih dari 0.");
    const note = validate.note(body.note);
    if (!note) throw new AppError(400, "Keterangan wajib diisi.");
    return transaction(async (client) => {
        const product = await findActive(client, String(body.productId || ""));
        const id = await moveStock(client, { product, type: body.type, qty, note, adminId: admin.admin_id });
        return listMutations(client, id);
    });
}

module.exports = { listPublic, listAdmin, create, update, remove, moveStock, listMutations, recordMutation };
