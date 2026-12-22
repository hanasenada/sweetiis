"use strict";

const { Pool } = require("pg");
const config = require("./config");

const pool = new Pool(config.db);

// Koneksi menganggur yang putus (mis. PostgreSQL dimulai ulang) tidak
// boleh mematikan server; koneksi baru dibuat pada permintaan berikutnya.
pool.on("error", (error) => console.error("Koneksi database terputus:", error.message));

function query(text, params) {
    return pool.query(text, params);
}

// Semua perubahan di dalam work(client) berhasil bersama atau batal bersama
async function transaction(work) {
    const client = await pool.connect();
    try {
        await client.query("BEGIN");
        const result = await work(client);
        await client.query("COMMIT");
        return result;
    } catch (error) {
        await client.query("ROLLBACK").catch(() => {});
        throw error;
    } finally {
        client.release();
    }
}

module.exports = { pool, query, transaction };
