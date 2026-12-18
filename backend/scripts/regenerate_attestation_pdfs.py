"""Vuelve a generar el PDF de las actas ya firmadas con el nombre, el logo y
los datos actuales de la empresa (pedido del cliente, 17 dic 2026: el acta
decía «Demo Organization»).

Uso, desde la Shell del servicio de la API en Render, DESPUÉS de llenar
«Datos de la empresa» en la app:
    python -m scripts.regenerate_attestation_pdfs            # solo muestra la lista
    python -m scripts.regenerate_attestation_pdfs --apply    # las vuelve a generar

Las firmas y sus fechas no cambian. El PDF anterior no se borra: el acta pasa
a apuntar al nuevo y queda en la auditoría cuál era el anterior.
"""
import argparse
import asyncio
import uuid

import app.db.all_models  # noqa: F401  (todos los modelos, para las relaciones)
from app.db.session import AsyncSessionLocal
from app.modules.field_ops.service import regenerate_attestation_pdfs


async def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--org", help="id de la organización (por defecto, todas)")
    ap.add_argument("--apply", action="store_true", help="volver a generar (sin esto solo muestra la lista)")
    args = ap.parse_args()
    async with AsyncSessionLocal() as db:
        filas = await regenerate_attestation_pdfs(db, apply=args.apply,
                                                  organization_id=uuid.UUID(args.org) if args.org else None)
    for f in filas:
        print(f"{f['resultado']:12} {f['case_number'] or '—':16} {f['project']}  {f.get('nuevo') or f.get('error') or ''}")
    cuenta = {r: sum(1 for f in filas if f["resultado"] == r) for r in ("pending", "regenerated", "failed")}
    print(f"Total {len(filas)}: {cuenta}")


if __name__ == "__main__":
    asyncio.run(main())
