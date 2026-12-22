"use strict";

// Kesalahan yang pesannya aman ditampilkan ke pengguna
class AppError extends Error {
    constructor(status, message, field) {
        super(message);
        this.status = status;
        this.field = field;
    }
}

module.exports = { AppError };
