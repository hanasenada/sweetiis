"""Perintah terminal Flask untuk Sweetiis.

Jalankan dari folder project (C:\\Users\\ASUS\\sweetiis) dengan venv:

  flask --app backend/app check-schema
      Membandingkan model SQLAlchemy dengan struktur tabel aktual di
      PostgreSQL. HANYA MEMBACA (transaksi READ ONLY), tidak mengubah apa pun.

  flask --app backend/app cleanup-sessions
      Menghapus file session login yang sudah kedaluwarsa dari
      backend/instance/sessions/ (aman dijalankan kapan saja).

  flask --app backend/app storage-yatim
      Mendaftar objek di bucket Supabase yang tidak dirujuk database
      (mis. tersisa setelah log OBJEK_YATIM). HANYA MEMBACA, tidak menghapus.

  flask --app backend/app storage-salin-lokal [--jalankan]
      Menyalin file upload lama dari UPLOAD_FOLDER ke bucket Supabase dengan
      nama yang sama (database tidak berubah, file lokal tidak dihapus, objek
      yang sudah ada tidak ditimpa). Tanpa --jalankan hanya menampilkan rencana.

  flask --app backend/app set-admin-password [--email <email admin>] [--database sweetiis_db]
      Mengganti password_hash satu Admin. Password diketik di terminal
      (tidak tampil dan tidak masuk riwayat terminal), lalu disimpan
      sebagai hash. Password dan hash tidak pernah dicetak.
      - Tanpa --email: dipakai jika di database hanya ada satu Admin.
      - Database yang terhubung harus sama dengan --database (default
        sweetiis_db); jika berbeda, perintah berhenti tanpa mengubah apa pun.
      - Aturan password Admin: utils/validators.validate_admin_password.
      - Ada konfirmasi sebelum menyimpan.
"""

import time
from pathlib import Path

import click
from sqlalchemy import func, select, text

from extensions import db
from models import ALL_MODELS, Admin
from utils.security import hash_password
from utils.validators import normalize_email, validate_admin_password

# Tipe SQLAlchemy -> data_type di information_schema PostgreSQL
_TYPE_NAMES = {
    "BIG_INTEGER": "bigint",
    "BIGINT": "bigint",
    "INTEGER": "integer",
    "TEXT": "text",
    "VARCHAR": "character varying",
    "NUMERIC": "numeric",
    "DATETIME": "timestamp with time zone",
}


def _expected_type(column):
    name = type(column.type).__visit_name__.upper()
    if name == "STRING":
        name = "VARCHAR"
    if name == "DATETIME" and not getattr(column.type, "timezone", False):
        return "timestamp without time zone"
    return _TYPE_NAMES.get(name, name.lower())


def register_commands(app):
    @app.cli.command("check-schema")
    def check_schema():
        """Cek kecocokan model dengan database (hanya baca)."""
        problems = []
        with db.engine.connect() as conn:
            conn.execute(text("SET TRANSACTION READ ONLY"))
            for model in ALL_MODELS:
                table = model.__table__
                rows = conn.execute(text("""
                    SELECT column_name, data_type, is_nullable, character_maximum_length,
                           numeric_precision, numeric_scale, is_identity, identity_generation,
                           column_default
                    FROM information_schema.columns
                    WHERE table_schema = 'public' AND table_name = :t
                """), {"t": table.name}).mappings().all()
                actual = {row["column_name"]: row for row in rows}
                if not actual:
                    problems.append(f"{table.name}: tabel tidak ada di database")
                    continue

                for name in set(actual) - set(table.columns.keys()):
                    problems.append(f"{table.name}.{name}: ada di database, tidak ada di model")

                for column in table.columns:
                    row = actual.get(column.name)
                    where = f"{table.name}.{column.name}"
                    if row is None:
                        problems.append(f"{where}: ada di model, tidak ada di database")
                        continue
                    if row["data_type"] != _expected_type(column):
                        problems.append(f"{where}: tipe {row['data_type']} != {_expected_type(column)}")
                    length = getattr(column.type, "length", None)
                    if length and row["character_maximum_length"] != length:
                        problems.append(f"{where}: panjang {row['character_maximum_length']} != {length}")
                    precision = getattr(column.type, "precision", None)
                    if row["data_type"] == "numeric" and (
                        row["numeric_precision"], row["numeric_scale"]
                    ) != (precision, column.type.scale):
                        problems.append(f"{where}: presisi numeric berbeda")
                    if (row["is_nullable"] == "YES") != bool(column.nullable):
                        problems.append(f"{where}: nullable database={row['is_nullable']}")
                    if column.identity is not None:
                        if row["is_identity"] != "YES" or row["identity_generation"] != "ALWAYS":
                            problems.append(f"{where}: seharusnya GENERATED ALWAYS AS IDENTITY")
                    # Kolom IDENTITY tidak punya column_default di PostgreSQL
                    has_default = column.server_default is not None and column.identity is None
                    if has_default != (row["column_default"] is not None):
                        problems.append(f"{where}: default database={row['column_default']!r}")

                fks = conn.execute(text("""
                    SELECT kcu.column_name, ccu.table_name AS ref_table,
                           ccu.column_name AS ref_column
                    FROM information_schema.table_constraints tc
                    JOIN information_schema.key_column_usage kcu
                      ON tc.constraint_name = kcu.constraint_name
                     AND tc.table_schema = kcu.table_schema
                    JOIN information_schema.constraint_column_usage ccu
                      ON tc.constraint_name = ccu.constraint_name
                     AND tc.table_schema = ccu.table_schema
                    WHERE tc.table_schema = 'public' AND tc.table_name = :t
                      AND tc.constraint_type = 'FOREIGN KEY'
                """), {"t": table.name}).all()
                actual_fks = {(c, f"{rt}.{rc}") for c, rt, rc in fks}
                model_fks = {
                    (fk.parent.name, f"{fk.column.table.name}.{fk.column.name}")
                    for fk in table.foreign_keys
                }
                for fk in actual_fks ^ model_fks:
                    side = "database" if fk in actual_fks else "model"
                    problems.append(f"{table.name}.{fk[0]} -> {fk[1]}: FK hanya ada di {side}")

                click.echo(f"  {table.name:24} {len(table.columns):2} kolom diperiksa")
            conn.rollback()

        if problems:
            click.echo(f"\nDITEMUKAN {len(problems)} PERBEDAAN:")
            for problem in problems:
                click.echo(f"  - {problem}")
            raise SystemExit(1)
        click.echo(f"\nOK: {len(ALL_MODELS)} model sesuai dengan struktur database aktual.")

    @app.cli.command("cleanup-sessions")
    def cleanup_sessions():
        """Hapus file session login yang sudah kedaluwarsa."""
        cache = app.config["SESSION_CACHELIB"]
        folder = Path(app.config["SESSION_FILE_DIR"])
        before = sum(1 for f in folder.glob("*") if f.is_file()) if folder.exists() else 0
        # cachelib tidak menyediakan API publik untuk ini; _remove_expired
        # menghapus hanya entri yang waktu kedaluwarsanya sudah lewat.
        cache._remove_expired(time.time())
        after = sum(1 for f in folder.glob("*") if f.is_file()) if folder.exists() else 0
        click.echo(f"Session kedaluwarsa dihapus: {before - after}. Tersisa: {after}.")

    @app.cli.command("expire-pesanan")
    @click.option("--dry-run", is_flag=True, help="Hanya tampilkan pesanan yang kedaluwarsa, tanpa mengubah.")
    def expire_pesanan(dry_run):
        """Batalkan pesanan Waiting Payment yang reservasinya lewat masa berlaku.

        Aman dijalankan berkali-kali dan bersamaan dengan aplikasi: setiap
        pesanan diproses dalam transaksinya sendiri dengan kunci baris, dan
        diperiksa ulang setelah dikunci. Reservasi yang kedaluwarsa SUDAH
        tidak dihitung walaupun perintah ini belum dijalankan.
        """
        from services.pesanan import daftar_kedaluwarsa, kedaluwarsakan

        ids = daftar_kedaluwarsa()
        db.session.rollback()
        if dry_run:
            click.echo(f"{len(ids)} pesanan kedaluwarsa: {', '.join(f'#{i}' for i in ids) or '-'}")
            return
        dibatalkan = dilewati = gagal = 0
        for pesanan_id in ids:
            try:
                if kedaluwarsakan(pesanan_id) is None:
                    dilewati += 1
                    db.session.rollback()
                else:
                    db.session.commit()
                    dibatalkan += 1
                    click.echo(f"  #{pesanan_id} -> Cancelled (kedaluwarsa)")
            except Exception as exc:  # satu pesanan gagal tidak menghentikan yang lain
                db.session.rollback()
                gagal += 1
                click.echo(f"  #{pesanan_id} gagal: {type(exc).__name__}", err=True)
        click.echo(f"Selesai: {dibatalkan} dibatalkan, {dilewati} dilewati, {gagal} gagal.")
        if gagal:
            raise SystemExit(1)

    def _path_terpakai():
        """Semua path uploads/... yang dirujuk database (transaksi READ ONLY)."""
        with db.engine.connect() as conn:
            conn.execute(text("SET TRANSACTION READ ONLY"))
            rows = conn.execute(text(
                "SELECT gambar_produk FROM produk WHERE gambar_produk LIKE 'uploads/%' "
                "UNION SELECT bukti_pembayaran FROM pembayaran "
                "UNION SELECT path_bukti FROM bukti_penerimaan")).scalars().all()
            conn.rollback()
        return set(rows)

    @app.cli.command("storage-yatim")
    def storage_yatim():
        """Daftar objek Supabase yang tidak dirujuk database (HANYA MEMBACA,
        tidak menghapus apa pun). Cocokkan dengan log OBJEK_YATIM."""
        from services import storage

        if storage.mode() != "supabase":
            click.echo("Supabase Storage tidak aktif (SUPABASE_URL/SUPABASE_SECRET_KEY kosong).")
            return
        terpakai = _path_terpakai()
        total = 0
        for subfolder in storage.SUBFOLDER_BUCKET:
            nama = storage.daftar_objek(subfolder)
            yatim = [n for n in nama if storage.path_db(subfolder, n) not in terpakai]
            total += len(yatim)
            click.echo(f"{storage.bucket(subfolder)}: {len(nama)} objek, {len(yatim)} tidak dirujuk")
            for n in yatim:
                click.echo(f"  {n}")
        click.echo(f"Selesai. {total} objek tidak dirujuk (tidak ada yang dihapus).")

    @app.cli.command("storage-salin-lokal")
    @click.option("--jalankan", is_flag=True, help="Benar-benar mengunggah. Tanpa ini hanya menampilkan rencana.")
    def storage_salin_lokal(jalankan):
        """Salin file upload LAMA dari UPLOAD_FOLDER ke bucket Supabase dengan
        nama yang sama, hanya file yang dirujuk database. Database tidak
        diubah, file lokal tidak dihapus, objek yang sudah ada tidak ditimpa."""
        from services import storage

        if storage.mode() != "supabase":
            click.echo("Supabase Storage tidak aktif (SUPABASE_URL/SUPABASE_SECRET_KEY kosong).")
            raise SystemExit(1)
        rencana = []
        for path in sorted(_path_terpakai()):
            bagian = storage.urai_path(path)
            if bagian and storage.file_lokal(*bagian) is not None:
                rencana.append(bagian)
        click.echo(f"{len(rencana)} file lokal dirujuk database.")
        if not jalankan:
            for subfolder, nama in rencana:
                click.echo(f"  {subfolder}/{nama} -> {storage.bucket(subfolder)}")
            click.echo("Mode rencana: tidak ada yang diunggah. Tambahkan --jalankan untuk mengunggah.")
            return
        import mimetypes

        berhasil = ada = gagal = 0
        for subfolder, nama in rencana:
            if storage._sb_baca(subfolder, nama) is not None:
                ada += 1
                continue
            mime = mimetypes.guess_type(nama)[0] or "application/octet-stream"
            try:
                storage._sb_simpan(subfolder, nama, storage.file_lokal(subfolder, nama).read_bytes(), mime)
                berhasil += 1
            except storage.PenyimpananGagal as exc:
                gagal += 1
                click.echo(f"  {subfolder}/{nama} gagal: {exc}", err=True)
        click.echo(f"Selesai: {berhasil} diunggah, {ada} sudah ada, {gagal} gagal.")
        if gagal:
            raise SystemExit(1)

    @app.cli.command("set-admin-password")
    @click.option("--email", default=None, help="Email Admin (boleh dikosongkan jika hanya ada satu Admin).")
    @click.option("--database", "expected_db", default="sweetiis_db", show_default=True,
                  help="Nama database yang WAJIB terhubung.")
    def set_admin_password(email, expected_db):
        """Ganti password Admin (disimpan sebagai hash)."""
        aktual = db.session.execute(text("SELECT current_database()")).scalar_one()
        if aktual != expected_db:
            raise click.ClickException(
                f"Terhubung ke database '{aktual}', bukan '{expected_db}'. Tidak ada yang diubah.")
        click.echo(f"Database: {aktual}")

        if email:
            admin = db.session.execute(
                select(Admin).where(func.lower(Admin.email) == normalize_email(email))
            ).scalar_one_or_none()
            if admin is None:
                raise click.ClickException("Admin dengan email tersebut tidak ditemukan.")
        else:
            semua = db.session.scalars(select(Admin).order_by(Admin.admin_id)).all()
            if len(semua) != 1:
                raise click.ClickException(
                    f"Ada {len(semua)} akun Admin; sebutkan --email untuk memilih salah satunya.")
            admin = semua[0]

        click.echo(f"Admin: {admin.nama} <{admin.email}> (admin_id {admin.admin_id})")
        click.echo(f"Aturan: minimal 12 karakter, memuat huruf dan angka, tidak memuat nama email.")
        password = click.prompt(
            "Password baru", hide_input=True, confirmation_prompt="Ulangi password baru"
        )
        message = validate_admin_password(password, admin.email)
        if message:
            raise click.ClickException(message)

        click.confirm("Simpan password baru untuk Admin ini?", abort=True)
        admin.password_hash = hash_password(password)
        db.session.commit()
        click.echo("Password Admin berhasil diperbarui (disimpan sebagai hash).")
