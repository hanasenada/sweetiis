# WEBSITE-SWEETIIS


## Menjalankan Sweetiis Secara Lokal

Panduan ini untuk pengembangan dan pengujian di komputer sendiri.

### Database lokal

Backend Sweetiis memakai Flask dengan PostgreSQL. Secara lokal ada dua database yang boleh dipakai:

- `sweetiis_dev`: database pengembangan, berisi katalog 15 produk Sweetiis (kategori Makanan dan Minuman). Dipakai secara default.
- `sweetiis_test`: database pengujian otomatis, berisi data uji. Hanya dipakai jika dipilih secara eksplisit.

Database produksi `sweetiis_db` selalu ditolak oleh backend lokal.

`sweetiis_dev` dibuat dari file SQL di folder `database` dengan urutan: `02_create_tables.sql`, `07_tambah_nomor_resi.sql`, `03_insert_data.sql`, `04_insert_sample_data.sql`, `10_lengkapi_katalog_produk.sql`, lalu `11_insert_tarif_pengiriman.sql` (tarif pengiriman resmi wilayah Timika).

Fungsi setiap file SQL, urutan untuk database demo (`08_insert_sample_transaksi.sql` dan `09_complex_query.sql`), serta isi folder `database/arsip/` (riwayat versi lama yang tidak boleh dijalankan pada skema saat ini) dijelaskan di [`database/README.md`](database/README.md).

### Cara resmi menjalankan backend

Cara resmi menjalankan backend lokal adalah lewat launcher berikut, dijalankan dari folder utama proyek (folder yang berisi `README.md` ini):

```powershell
powershell -ExecutionPolicy Bypass -File .\backend\jalankan-lokal.ps1
```

Perintah di atas memakai `sweetiis_dev`. Untuk pengujian dengan `sweetiis_test`, sebutkan database secara eksplisit:

```powershell
powershell -ExecutionPolicy Bypass -File .\backend\jalankan-lokal.ps1 -Database sweetiis_test
```

Launcher ini:

- hanya menerima `sweetiis_dev` atau `sweetiis_test`, dan memeriksa database saat start serta pada setiap koneksi, sehingga backend lokal tidak pernah tersambung ke database produksi;
- tidak mengubah file `backend\.env`;
- menyimpan file sesi dan upload lokal di luar folder proyek, terpisah untuk setiap database.

Backend siap dipakai jika terminal menampilkan `Database terverifikasi: sweetiis_dev` (atau `sweetiis_test`) dan `Running on http://127.0.0.1:5000`.

Jangan menjalankan backend lokal dengan `python app.py` atau `flask run`. Dalam mode development, aplikasi menolak start (pesan `[DITOLAK]`) jika konfigurasinya tidak menunjuk `sweetiis_dev` atau `sweetiis_test`. Akibatnya, halaman website tetap terbuka tetapi produk tidak muncul dan login gagal karena tidak ada backend yang menjawab.

### Membuka website

Biarkan terminal backend tetap terbuka, lalu buka salah satu alamat berikut:

- http://127.0.0.1:5000/products.html (website disajikan langsung oleh backend Flask)
- http://127.0.0.1:5500/products.html (jika memakai VS Code Live Server; data tetap diambil dari backend di port 5000, jadi backend juga harus berjalan)

### Login Admin lokal

- Website Customer: http://127.0.0.1:5000/ . Pintu masuk Admin: http://127.0.0.1:5000/admin (setelah online: `https://<domain>/admin`). Jika belum login sebagai Admin, `/admin` menampilkan halaman login Admin; jika sudah, langsung diarahkan ke dashboard (`/admin/index.html`). Alamat lama `signin.html?admin=1` tetap berfungsi. Logout Admin: tombol Logout di sidebar; jika JavaScript gagal dimuat, buka `/admin/logout` lalu tekan Logout (form POST dengan token CSRF, session diakhiri di server). Email Admin yang dimasukkan di halaman login biasa (`signin.html`) diperlakukan sebagai login Customer dan akan ditolak.
- Gunakan akun Admin lokal yang tersedia di database yang sedang dipakai. Untuk `sweetiis_dev`, email dan password akun lokal disimpan di file pribadi `%LOCALAPPDATA%\sweetiis-dev\sweetiis_dev\AKUN-LOKAL.txt` di komputer pengembang (di luar folder proyek; jangan di-commit atau dibagikan). Untuk `sweetiis_test`, gunakan akun Admin pengujian di database tersebut.
- Akun Admin produksi tidak ada di database lokal, sehingga tidak dapat dipakai untuk login lokal.
- Login dibatasi 5 percobaan per 60 detik. Jika muncul pesan "Terlalu banyak percobaan login", tunggu sekitar satu menit lalu coba lagi.

### Menghentikan backend dengan aman

- Klik jendela terminal tempat launcher berjalan, lalu tekan `Ctrl+C`. Server berhenti dan koneksi database ditutup.
- Jangan menghentikan backend dengan menutup paksa proses lain (misalnya PostgreSQL, Live Server, atau pgAdmin), karena proses tersebut bukan bagian dari backend Sweetiis.
- Untuk menyalakan kembali, jalankan ulang perintah launcher di atas. Jika muncul pesan bahwa port 5000 sudah dipakai, berarti backend lain masih berjalan; hentikan dulu dengan `Ctrl+C` di terminalnya.
