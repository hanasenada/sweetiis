"use strict";

// Sesi login disimpan di cookie bertanda tangan (HttpOnly, tidak dapat
// dibaca JavaScript halaman). Hash password ikut menjadi kunci tanda
// tangan, sehingga semua sesi lama langsung gugur saat password diganti.

const crypto = require("node:crypto");
const bcrypt = require("bcryptjs");
const config = require("./config");
const { query } = require("./db");
const { AppError } = require("./errors");

const SESSION_MS = 8 * 3600 * 1000;
const BCRYPT_ROUNDS = 11;

const ROLES = {
    customer: {
        cookie: "sweetiis_customer",
        sql: "SELECT customer_id AS id, * FROM customer WHERE customer_id = $1",
        denied: "Silakan login sebagai Customer terlebih dahulu."
    },
    admin: {
        cookie: "sweetiis_admin",
        sql: "SELECT admin_id AS id, * FROM admin WHERE admin_id = $1",
        denied: "Sesi Admin berakhir. Silakan login kembali."
    }
};

// Dipakai jika email tidak terdaftar, agar lama prosesnya tetap sama
const DUMMY_HASH = bcrypt.hashSync(crypto.randomBytes(16).toString("hex"), BCRYPT_ROUNDS);

function hashPassword(password) {
    return bcrypt.hash(password, BCRYPT_ROUNDS);
}

async function checkPassword(password, hash) {
    const usable = typeof hash === "string" && hash.startsWith("$2");
    const match = await bcrypt.compare(String(password ?? ""), usable ? hash : DUMMY_HASH);
    return usable && match;
}

function sign(role, payload, passwordHash) {
    return crypto.createHmac("sha256", config.sessionSecret)
        .update(`${role}.${payload}.${passwordHash}`).digest("base64url");
}

function cookieOptions() {
    return { httpOnly: true, sameSite: "lax", secure: config.cookieSecure, path: "/" };
}

function start(res, role, account) {
    const payload = `${account.id}.${Date.now() + SESSION_MS}`;
    const token = `${payload}.${sign(role, payload, account.password_hash)}`;
    res.cookie(ROLES[role].cookie, token, { ...cookieOptions(), maxAge: SESSION_MS });
}

function end(res, role) {
    res.clearCookie(ROLES[role].cookie, cookieOptions());
}

function readCookie(req, name) {
    for (const part of String(req.headers.cookie || "").split(";")) {
        const at = part.indexOf("=");
        if (at > 0 && part.slice(0, at).trim() === name) return part.slice(at + 1).trim();
    }
    return "";
}

// Akun yang sedang login untuk peran ini, atau null
async function current(req, role) {
    const match = /^(\d{1,18})\.(\d{1,16})\.([\w-]{43})$/.exec(readCookie(req, ROLES[role].cookie));
    if (!match || Number(match[2]) <= Date.now()) return null;
    const { rows } = await query(ROLES[role].sql, [match[1]]);
    if (!rows[0]) return null;
    const expected = Buffer.from(sign(role, `${match[1]}.${match[2]}`, rows[0].password_hash));
    const actual = Buffer.from(match[3]);
    return expected.length === actual.length && crypto.timingSafeEqual(expected, actual) ? rows[0] : null;
}

// Middleware: req.customer / req.admin terisi, atau 401
function requireRole(role) {
    return async (req, res, next) => {
        req[role] = await current(req, role);
        if (!req[role]) throw new AppError(401, ROLES[role].denied);
        next();
    };
}

module.exports = { hashPassword, checkPassword, start, end, current, requireRole };
