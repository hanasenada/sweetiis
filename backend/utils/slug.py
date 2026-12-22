"""Pembuatan slug produk.

Aturannya sama dengan database/03_insert_data.sql
(LOWER(REGEXP_REPLACE(nama, '[^a-zA-Z0-9]+', '-'))), ditambah:
- huruf beraksen diubah ke huruf biasa (é -> e);
- tanda '-' di awal/akhir dibuang;
- maksimal 100 karakter (panjang kolom produk.slug);
- jika sudah dipakai, ditambah akhiran -2, -3, dan seterusnya.
"""

import re
import unicodedata

from sqlalchemy import select

from extensions import db
from models import Produk

SLUG_MAX_LENGTH = 100


def slugify(text):
    ascii_text = unicodedata.normalize("NFKD", str(text)).encode("ascii", "ignore").decode()
    slug = re.sub(r"[^a-zA-Z0-9]+", "-", ascii_text).strip("-").lower()
    return slug[:SLUG_MAX_LENGTH].strip("-") or "produk"


def unique_slug(text, exclude_produk_id=None):
    """Slug yang belum dipakai produk lain."""
    base = slugify(text)
    query = select(Produk.slug).where(
        (Produk.slug == base) | Produk.slug.like(base[:SLUG_MAX_LENGTH - 6] + "-%")
    )
    if exclude_produk_id is not None:
        query = query.where(Produk.produk_id != exclude_produk_id)
    taken = set(db.session.scalars(query))

    if base not in taken:
        return base
    number = 2
    while True:
        suffix = f"-{number}"
        candidate = base[:SLUG_MAX_LENGTH - len(suffix)].rstrip("-") + suffix
        if candidate not in taken:
            return candidate
        number += 1
