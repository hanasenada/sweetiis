"use strict";

const app = require("./src/app");
const config = require("./src/config");
const { pool } = require("./src/db");

function stop(message) {
    console.error(message);
    process.exit(1);
}

async function main() {
    if (config.sessionSecret.length < 32) stop("SESSION_SECRET belum ada. Jalankan dulu: npm run setup");
    try {
        await pool.query("SELECT kode_pesanan FROM pesanan LIMIT 0");
        await pool.query("SELECT slug FROM produk LIMIT 0");
        await pool.query("SELECT foto_profil FROM customer LIMIT 0");
    } catch (error) {
        stop(`Database belum siap (${error.message || error.code}).\n` +
            "Pastikan PostgreSQL berjalan dan isi .env benar, lalu jalankan: npm run setup");
    }
    app.listen(config.port, (error) => {
        if (error) {
            stop(error.code === "EADDRINUSE"
                ? `Port ${config.port} sedang dipakai program lain. Ganti PORT di file .env.` : error.message);
        }
        console.log(`Website Sweetiis : http://localhost:${config.port}`);
        console.log(`Halaman Admin    : http://localhost:${config.port}/signin.html?admin=1`);
    });
}

main();
