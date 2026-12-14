
-- =====================================================
-- SWEETIIS DATABASE
-- FILE: 04_insert_sample_data.sql
-- DATA CONTOH ADMIN DAN CUSTOMER
-- =====================================================

BEGIN;


-- 1. DATA ADMIN
INSERT INTO admin
    (nama, email, password_hash)
VALUES
    (
        'Sweetiis Admin',
        'admin@sweetiis.example',
        'TEMPORARY_HASH_NOT_FOR_LOGIN'
    )
ON CONFLICT (email) DO NOTHING;


-- 2. DATA CUSTOMER

INSERT INTO customer
    (nama, email, password_hash, no_telepon, alamat)
VALUES
    (
        'Customer Pertama',
        'customer1@example.com',
        'TEMPORARY_HASH_NOT_FOR_LOGIN',
        '081234567801',
        'Jl. Contoh No. 1, Timika'
    ),
    (
        'Customer Kedua',
        'customer2@example.com',
        'TEMPORARY_HASH_NOT_FOR_LOGIN',
        '081234567802',
        'Jl. Contoh No. 2, Timika'
    )
ON CONFLICT (email) DO NOTHING;


COMMIT;


-- =====================================================
-- END OF SAMPLE DATA
-- =====================================================
