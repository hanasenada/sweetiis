"use strict";

// Foto disimpan di backend/uploads; database hanya menyimpan path-nya.
//   uploads/products  foto produk, dapat dilihat siapa saja
//   uploads/profiles  foto profil, hanya Customer itu sendiri
//   uploads/payments  bukti pembayaran, hanya pemilik pesanan dan Admin
//   uploads/receipts  bukti penerimaan, hanya pemilik pesanan dan Admin

const crypto = require("node:crypto");
const fs = require("node:fs/promises");
const path = require("node:path");
const multer = require("multer");
const config = require("./config");
const { AppError } = require("./errors");

const MAX_BYTES = 5 * 1024 * 1024;
const FORMAT_ERROR = "File bukan foto yang valid. Gunakan foto JPG, JPEG, PNG, atau WebP.";

const photoField = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: MAX_BYTES, files: 1, fields: 5, fieldSize: 64 * 1024 }
}).single("photo");

// Jenis gambar dari isi file; nama dan tipe dari browser bisa dipalsukan
function extensionOf(buffer) {
    if (buffer.length < 12) return "";
    if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return "jpg";
    if (buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "png";
    if (buffer.toString("latin1", 0, 4) === "RIFF" && buffer.toString("latin1", 8, 12) === "WEBP") return "webp";
    return "";
}

// Hasil: path relatif yang disimpan di database, mis. uploads/payments/ab12.jpg
async function save(folder, buffer) {
    const extension = extensionOf(buffer);
    if (!extension) throw new AppError(400, FORMAT_ERROR);
    if (buffer.length > MAX_BYTES) throw new AppError(400, "Ukuran foto lebih dari 5 MB. Pilih foto yang lebih kecil.");
    const file = `${crypto.randomUUID()}.${extension}`;
    const directory = path.join(config.UPLOAD_DIR, folder);
    await fs.mkdir(directory, { recursive: true });
    await fs.writeFile(path.join(directory, file), buffer, { flag: "wx" });
    return `uploads/${folder}/${file}`;
}

// null jika path bukan file unggahan (mis. foto bawaan images/...)
function absolutePath(stored) {
    const match = /^uploads\/(products|profiles|payments|receipts)\/([\w-]+\.(?:jpg|png|webp))$/.exec(stored || "");
    return match ? path.join(config.UPLOAD_DIR, match[1], match[2]) : null;
}

async function remove(stored) {
    const file = absolutePath(stored);
    if (file) await fs.rm(file, { force: true }).catch(() => {});
}

// Simpan foto, jalankan work(path); foto dihapus lagi jika work gagal
async function withSaved(folder, buffer, work) {
    const stored = await save(folder, buffer);
    try {
        return await work(stored);
    } catch (error) {
        await remove(stored);
        throw error;
    }
}

module.exports = { photoField, save, absolutePath, remove, withSaved };
