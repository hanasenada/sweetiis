-- =====================================================
-- SWEETIIS DATABASE
-- FILE: 08_foto_profil.sql
-- FOTO PROFIL CUSTOMER
--
-- - Hanya menambah 1 kolom, tidak menambah tabel.
-- - Tidak menghapus atau mengubah data yang sudah ada.
-- - Aman dijalankan lebih dari sekali.
-- - Dijalankan otomatis oleh "npm run setup",
--   setelah 07_backend.sql.
-- =====================================================

-- Path foto profil (uploads/profiles/...)
ALTER TABLE customer ADD COLUMN IF NOT EXISTS foto_profil TEXT;
