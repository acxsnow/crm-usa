"""Convierte a JPEG (con marca de agua) las fotos HEIC/HEIF que se subieron
antes del arreglo del 4 dic 2026 y que el navegador mostraba en negro.

Uso, desde la Shell del servicio de la API en Render:
    python -m scripts.convert_heic_files            # solo muestra qué convertiría
    python -m scripts.convert_heic_files --apply    # convierte

No borra los originales: el registro pasa a apuntar al JPEG nuevo.
"""
import argparse
import asyncio
import uuid

import app.db.all_models  # noqa: F401  (todos los modelos, para las relaciones)
from app.db.session import AsyncSessionLocal
from app.shared.files.heic import convert_existing


async def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--org", help="id de la organización (por defecto, todas)")
    ap.add_argument("--apply", action="store_true", help="convertir (sin esto solo muestra la lista)")
    args = ap.parse_args()
    async with AsyncSessionLocal() as db:
        filas = await convert_existing(db, apply=args.apply,
                                       organization_id=uuid.UUID(args.org) if args.org else None)
    for f in filas:
        print(f"{f['resultado']:9} {f['tipo']:8} {f['id']}  {f['archivo']}  {f.get('nuevo') or f.get('error') or ''}")
    cuenta = {r: sum(1 for f in filas if f["resultado"] == r) for r in ("pending", "converted", "failed")}
    print(f"Total {len(filas)}: {cuenta}")


if __name__ == "__main__":
    asyncio.run(main())
