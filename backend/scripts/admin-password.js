"use strict";

// npm run admin-password: membuat password Admin baru jika lupa.

const crypto = require("node:crypto");
const config = require("../src/config");
const { pool } = require("../src/db");
const { hashPassword } = require("../src/session");

async function main() {
    const password = crypto.randomBytes(9).toString("base64url");
    const { rowCount } = await pool.query(
        "UPDATE admin SET password_hash = $2 WHERE LOWER(email) = $1",
        [config.admin.email, await hashPassword(password)]);
    if (!rowCount) throw new Error(`Admin ${config.admin.email} tidak ditemukan. Jalankan: npm run setup`);
    console.log(`Password baru untuk ${config.admin.email}: ${password}`);
    console.log("Ganti lewat menu Ubah Password setelah login.");
}

main().catch((error) => {
    console.error("Gagal:", error.message);
    process.exitCode = 1;
}).finally(() => pool.end());
