"use strict";

// Aturan yang sama dengan customer-account.js di browser. Pemeriksaan di
// browser hanya untuk kenyamanan; yang menentukan adalah yang di sini.

const { AppError } = require("./errors");

const GENDERS = ["Laki-laki", "Perempuan"];
const PAYMENT_METHODS = ["QRIS", "Transfer Bank"];
const MIN_PASSWORD_LENGTH = 8;
const MAX_PASSWORD_BYTES = 72; // batas bcrypt

function clean(value) {
    return typeof value === "string" || typeof value === "number" ? String(value).trim() : "";
}

function invalid(message, field) {
    return new AppError(400, message, field);
}

function name(value, field = "nama") {
    const text = clean(value);
    if (!text) throw invalid("Nama lengkap wajib diisi.", field);
    if (/\d/.test(text)) throw invalid("Nama tidak boleh mengandung angka.", field);
    if (!/^\p{L}[\p{L}\p{M} .'’-]*$/u.test(text)) {
        throw invalid("Nama hanya boleh berisi huruf, spasi, titik, tanda hubung (-), atau apostrof (').", field);
    }
    if (text.length > 100) throw invalid("Nama maksimal 100 karakter.", field);
    return text;
}

function phone(value, field = "no_telepon") {
    const text = clean(value);
    if (!text) throw invalid("Nomor HP wajib diisi.", field);
    if (/\D/.test(text)) throw invalid("Nomor HP hanya boleh berisi angka.", field);
    if (text.length < 8 || text.length > 15) throw invalid("Nomor HP harus terdiri dari 8–15 angka.", field);
    return text;
}

function address(value, field = "alamat") {
    const text = clean(value);
    if (!text) throw invalid("Alamat tidak boleh kosong.", field);
    if (text.length > 300) throw invalid("Alamat maksimal 300 karakter.", field);
    return text;
}

function normalizeEmail(value) {
    return clean(value).toLowerCase();
}

function email(value, field = "email") {
    const text = normalizeEmail(value);
    if (!text) throw invalid("Email wajib diisi.", field);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(text) || text.length > 150) {
        throw invalid("Format email tidak valid.", field);
    }
    return text;
}

function gender(value) {
    if (!GENDERS.includes(value)) throw invalid("Pilih jenis kelamin.", "jenis_kelamin");
    return value;
}

function newPassword(value, confirm, label = "Password") {
    const text = typeof value === "string" ? value : "";
    if (!text) throw invalid(`${label} wajib diisi.`, "password");
    if (text.length < MIN_PASSWORD_LENGTH) {
        throw invalid(`${label} minimal ${MIN_PASSWORD_LENGTH} karakter.`, "password");
    }
    if (Buffer.byteLength(text) > MAX_PASSWORD_BYTES) throw invalid(`${label} terlalu panjang.`, "password");
    if (text !== confirm) throw invalid("Konfirmasi password tidak sama.", "confirm");
    return text;
}

function paymentMethod(value) {
    if (!PAYMENT_METHODS.includes(value)) throw invalid("Pilih metode pembayaran QRIS atau Transfer Bank.");
    return value;
}

function note(value, max = 500) {
    const text = clean(value);
    if (text.length > max) throw invalid(`Keterangan maksimal ${max} karakter.`);
    return text;
}

function positiveInt(value, message, max = 1000000) {
    const number = Number(value);
    if (!Number.isInteger(number) || number < 1 || number > max) throw invalid(message);
    return number;
}

module.exports = {
    clean, name, phone, address, email, normalizeEmail, gender, newPassword,
    paymentMethod, note, positiveInt
};
