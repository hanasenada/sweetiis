"use strict";

// npm run setup: menyiapkan .env, database, dan akun Admin.
// Aman dijalankan ulang; data yang sudah ada tidak dihapus.

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { Client } = require("pg");
const config = require("../src/config");
const { hashPassword } = require("../src/session");

function readSql(file) {
    return fs.readFileSync(path.join(config.DATABASE_DIR, file), "utf8").replace(/^\uFEFF/, "");
}

function ensureSessionSecret() {
    if (config.sessionSecret.length >= 32) return;
    const line = `SESSION_SECRET=${crypto.randomBytes(32).toString("hex")}`;
    const text = fs.readFileSync(config.ENV_FILE, "utf8");
    fs.writeFileSync(config.ENV_FILE, /^SESSION_SECRET=.*$/m.test(text)
        ? text.replace(/^SESSION_SECRET=.*$/m, line) : `${text.trimEnd()}\n${line}\n`);
    console.log("✓ SESSION_SECRET dibuat di .env");
}

async function connect(database) {
    const client = new Client({ ...config.db, database });
    await client.connect();
    return client;
}

// Database dibuat jika belum ada
async function openDatabase() {
    try {
        return await connect(config.db.database);
    } catch (error) {
        if (error.code !== "3D000") throw error;
    }
    const server = await connect("postgres");
    await server.query(`CREATE DATABASE ${server.escapeIdentifier(config.db.database)} ENCODING 'UTF8' TEMPLATE template0`);
    await server.end();
    console.log(`✓ Database ${config.db.database} dibuat`);
    return connect(config.db.database);
}

async function tableExists(client, table) {
    const { rows } = await client.query("SELECT to_regclass($1) IS NOT NULL AS ada", [`public.${table}`]);
    return rows[0].ada;
}

async function prepareTables(client) {
    if (!await tableExists(client, "customer")) {
        await client.query(readSql("02_create_tables.sql"));
        await client.query(readSql("03_insert_data.sql"));
        console.log("✓ 12 tabel dan 15 produk awal dibuat");
    } else if (!await tableExists(client, "tarif_pengiriman")) {
        throw new Error("Database ini masih versi lama (10 tabel). Backup dulu, jalankan " +
            "database/06_migration_v2.sql di pgAdmin, lalu ulangi npm run setup.");
    } else {
        console.log("✓ Tabel sudah ada, data tidak diubah");
    }
    await client.query(readSql("07_backend.sql"));
    await client.query(readSql("08_foto_profil.sql"));
    console.log("✓ Kolom untuk backend siap");
}

async function prepareAdmin(client) {
    const { email, name } = config.admin;
    const { rows } = await client.query("SELECT * FROM admin WHERE LOWER(email) = $1", [email]);
    if (rows[0]?.password_hash.startsWith("$2")) {
        console.log(`✓ Akun Admin ${email} sudah ada, password tidak diubah`);
        console.log("  Lupa password? Jalankan: npm run admin-password");
        return;
    }
    const password = config.admin.password || crypto.randomBytes(9).toString("base64url");
    if (password.length < 8) throw new Error("ADMIN_PASSWORD di .env minimal 8 karakter.");
    const hash = await hashPassword(password);
    if (rows[0]) await client.query("UPDATE admin SET password_hash = $2 WHERE admin_id = $1", [rows[0].admin_id, hash]);
    else await client.query("INSERT INTO admin (nama, email, password_hash) VALUES ($1, $2, $3)", [name, email, hash]);
    console.log(`✓ Akun Admin siap: ${email}`);
    console.log(config.admin.password
        ? "  Password: sesuai ADMIN_PASSWORD di .env"
        : `  Password: ${password}   <- catat, hanya ditampilkan sekali`);
}

async function main() {
    if (!fs.existsSync(config.ENV_FILE)) {
        throw new Error("File .env belum ada. Salin .env.example menjadi .env, lalu isi DB_PASSWORD.");
    }
    ensureSessionSecret();
    const client = await openDatabase();
    try {
        await prepareTables(client);
        await prepareAdmin(client);
    } finally {
        await client.end();
    }
    console.log("\nSelesai. Jalankan website dengan: npm start");
}

main().catch((error) => {
    const hints = {
        ECONNREFUSED: "PostgreSQL tidak berjalan, atau DB_HOST/DB_PORT di .env salah.",
        "28P01": "DB_USER atau DB_PASSWORD di .env salah."
    };
    console.error(`\nSetup gagal: ${hints[error.code] || error.message}`);
    process.exit(1);
});
