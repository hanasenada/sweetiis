"use strict";

const path = require("node:path");

const BACKEND_DIR = path.join(__dirname, "..");
const ENV_FILE = path.join(BACKEND_DIR, ".env");

require("dotenv").config({ path: ENV_FILE, quiet: true });

const env = process.env;

module.exports = {
    ENV_FILE,
    SITE_DIR: path.join(BACKEND_DIR, ".."),
    DATABASE_DIR: path.join(BACKEND_DIR, "..", "database"),
    UPLOAD_DIR: env.UPLOAD_DIR || path.join(BACKEND_DIR, "uploads"),
    port: Number(env.PORT) || 3000,
    db: {
        host: env.DB_HOST || "localhost",
        port: Number(env.DB_PORT) || 5432,
        user: env.DB_USER || "postgres",
        password: env.DB_PASSWORD || "",
        database: env.DB_NAME || "sweetiis_db"
    },
    admin: {
        email: (env.ADMIN_EMAIL || "admin@sweetiis.example").trim().toLowerCase(),
        name: (env.ADMIN_NAME || "Hana").trim(),
        password: env.ADMIN_PASSWORD || ""
    },
    sessionSecret: env.SESSION_SECRET || "",
    cookieSecure: env.COOKIE_SECURE === "true",
    trustProxy: Number(env.TRUST_PROXY) || 0
};
