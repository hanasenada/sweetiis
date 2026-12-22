"use strict";

const { query } = require("./db");
const { AppError } = require("./errors");
const session = require("./session");
const uploads = require("./uploads");
const validate = require("./validate");

// Data akun yang boleh dikirim ke browser (tanpa password_hash)
function profileOf(row) {
    return row ? {
        nama: row.nama,
        email: row.email,
        no_telepon: row.no_telepon,
        jenis_kelamin: row.jenis_kelamin || "",
        alamat: row.alamat || "",
        // Nama file ikut di alamat agar foto baru langsung tampil
        foto: row.foto_profil ? `/api/customer/photo?v=${row.foto_profil.split("/").pop()}` : ""
    } : null;
}

async function registerCustomer(body) {
    const nama = validate.name(body.nama);
    const email = validate.email(body.email);
    const telepon = validate.phone(body.no_telepon);
    const kelamin = validate.gender(body.jenis_kelamin);
    const password = validate.newPassword(body.password, body.confirm);

    const admin = await query("SELECT 1 FROM admin WHERE LOWER(email) = $1", [email]);
    if (admin.rowCount) throw new AppError(400, "Email ini tidak dapat dipakai untuk akun Customer.", "email");

    const taken = new AppError(409, "Email sudah terdaftar. Silakan login.", "email");
    const existing = await query("SELECT 1 FROM customer WHERE LOWER(email) = $1", [email]);
    if (existing.rowCount) throw taken;

    const { rows } = await query(
        `INSERT INTO customer (nama, email, password_hash, no_telepon, jenis_kelamin)
         VALUES ($1, $2, $3, $4, $5) ON CONFLICT (email) DO NOTHING RETURNING *`,
        [nama, email, await session.hashPassword(password), telepon, kelamin]
    );
    if (!rows[0]) throw taken;
    return profileOf(rows[0]);
}

async function login(role, body) {
    const id = role === "admin" ? "admin_id" : "customer_id";
    const { rows } = await query(
        `SELECT ${id} AS id, * FROM ${role} WHERE LOWER(email) = $1 ORDER BY ${id} LIMIT 1`,
        [validate.normalizeEmail(body.email)]
    );
    if (!await session.checkPassword(body.password, rows[0]?.password_hash)) {
        throw new AppError(401, role === "admin"
            ? "Email atau password Admin salah."
            : "Email atau password salah. Belum punya akun? Daftar terlebih dahulu.");
    }
    return rows[0];
}

async function updateAddress(customer, alamat) {
    const { rows } = await query(
        "UPDATE customer SET alamat = $2 WHERE customer_id = $1 RETURNING *",
        [customer.customer_id, validate.address(alamat)]
    );
    return profileOf(rows[0]);
}

// buffer = null menghapus foto
async function updatePhoto(customer, buffer) {
    const store = async (stored) => {
        const { rows } = await query(
            "UPDATE customer SET foto_profil = $2 WHERE customer_id = $1 RETURNING *", [customer.customer_id, stored]);
        return profileOf(rows[0]);
    };
    const profile = buffer ? await uploads.withSaved("profiles", buffer, store) : await store(null);
    await uploads.remove(customer.foto_profil);
    return profile;
}

function photoFile(customer) {
    const file = uploads.absolutePath(customer.foto_profil);
    if (!file) throw new AppError(404, "Foto tidak ditemukan.");
    return file;
}

async function changeAdminPassword(admin, body) {
    if (!await session.checkPassword(body.oldPassword, admin.password_hash)) {
        throw new AppError(400, "Password saat ini salah.");
    }
    const password = validate.newPassword(body.newPassword, body.confirm, "Password baru");
    if (password === body.oldPassword) throw new AppError(400, "Password baru harus berbeda dari password saat ini.");
    const { rows } = await query(
        "UPDATE admin SET password_hash = $2 WHERE admin_id = $1 RETURNING admin_id AS id, *",
        [admin.admin_id, await session.hashPassword(password)]
    );
    return rows[0];
}

module.exports = { profileOf, registerCustomer, login, updateAddress, updatePhoto, photoFile, changeAdminPassword };
