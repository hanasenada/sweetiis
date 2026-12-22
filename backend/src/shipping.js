"use strict";

// Tarif ongkir per distrik dan kelurahan (tabel tarif_pengiriman).
// Selama belum ada tarif aktif, checkout berjalan tanpa ongkir.

const { query } = require("./db");
const { AppError } = require("./errors");
const validate = require("./validate");

const FIELDS = `tarif_id AS id, distrik AS district, kelurahan AS village,
    biaya_pengiriman::FLOAT8 AS fee, status_tarif AS status`;

async function list({ activeOnly }) {
    const { rows } = await query(
        `SELECT ${FIELDS} FROM tarif_pengiriman WHERE status_tarif = 'Active' OR NOT $1
         ORDER BY LOWER(distrik), LOWER(kelurahan), tarif_id`, [activeOnly]);
    return rows;
}

function place(value, label) {
    const text = validate.clean(value).replace(/\s+/g, " ");
    if (!text) throw new AppError(400, `${label} wajib diisi.`);
    if (text.length > 100) throw new AppError(400, `${label} maksimal 100 karakter.`);
    if (/[<>]/.test(text)) throw new AppError(400, `${label} tidak boleh memuat tanda < atau >.`);
    return text;
}

function readInput(body) {
    const fee = body.fee === "" || body.fee === null ? NaN : Number(body.fee);
    if (!Number.isInteger(fee) || fee < 0 || fee > 10000000) {
        throw new AppError(400, "Ongkir harus berupa angka bulat, 0 atau lebih.");
    }
    if (!["Active", "Inactive"].includes(body.status)) throw new AppError(400, "Status tarif tidak dikenal.");
    return [place(body.district, "Distrik"), place(body.village, "Kelurahan"), fee, body.status];
}

// Satu lokasi hanya boleh punya satu tarif aktif (indeks unik di database)
async function write(sql, params) {
    try {
        const { rows } = await query(sql, params);
        if (!rows[0]) throw new AppError(404, "Tarif tidak ditemukan.");
        return rows[0];
    } catch (error) {
        if (error.code === "23505") throw new AppError(409, "Distrik dan kelurahan ini sudah punya tarif aktif.");
        throw error;
    }
}

function create(body) {
    return write(
        `INSERT INTO tarif_pengiriman (distrik, kelurahan, biaya_pengiriman, status_tarif)
         VALUES ($1, $2, $3, $4) RETURNING ${FIELDS}`, readInput({ status: "Active", ...body }));
}

function update(id, body) {
    return write(
        `UPDATE tarif_pengiriman SET distrik = $1, kelurahan = $2, biaya_pengiriman = $3, status_tarif = $4,
             tanggal_diubah = CURRENT_TIMESTAMP
         WHERE tarif_id::TEXT = $5 RETURNING ${FIELDS}`, [...readInput(body), id]);
}

// Tarif untuk pesanan baru. null = toko belum memakai ongkir.
async function forOrder(client, rateId) {
    if (rateId) {
        const { rows } = await client.query(
            `SELECT ${FIELDS} FROM tarif_pengiriman WHERE tarif_id::TEXT = $1 AND status_tarif = 'Active' FOR SHARE`,
            [String(rateId)]);
        if (!rows[0]) throw new AppError(409, "Ongkir untuk alamat ini berubah. Muat ulang halaman keranjang.");
        return rows[0];
    }
    const { rowCount } = await client.query("SELECT 1 FROM tarif_pengiriman WHERE status_tarif = 'Active' LIMIT 1");
    if (rowCount) throw new AppError(400, "Pilih distrik dan kelurahan pengiriman.");
    return null;
}

module.exports = { list, create, update, forOrder };
