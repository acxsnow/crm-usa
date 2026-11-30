"""Limpieza de bodega del 30 nov 2026: se cargaron más artículos de los que eran.

Pedido de Mariana: «todo lo que no tenga existencia, chao». Con cuidado:
- Sin existencias y sin historial (nunca se movió, ni está en una lista, salida,
  recepción, presupuesto, diario de obra, cotización ni QuickBooks): se BORRA.
- Sin existencias pero con historial: se INACTIVA (borrarlo dañaría costos de
  obras, contabilidad o documentos ya emitidos).
- Con existencias: no se toca.

Por defecto solo muestra el plan. Con --apply hace los cambios en una sola
transacción y deja un respaldo JSON de lo borrado.

    python -m scripts.purge_unused_items                 # plan, todas las organizaciones
    python -m scripts.purge_unused_items --apply --backup /app/storage/purga_bodega.json
"""
import argparse
import asyncio
import json
from datetime import datetime, timezone

from sqlalchemy import select

import app.db.all_models  # noqa: F401  (todos los modelos, para las relaciones)
from app.db.session import AsyncSessionLocal
from app.modules.organizations.models import Organization
from app.modules.warehouse.item_status import purge_plan, purge_unused


def _fila(item) -> dict:
    return {"id": str(item.id), "name": item.name, "sku": item.sku, "category": item.category,
            "unit": item.unit, "unit_cost": str(item.unit_cost), "active": item.active,
            "supplier_name": item.supplier_name, "brand": item.brand,
            "manufacturer_part": item.manufacturer_part}


async def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--org", help="id de la organización (por defecto, todas)")
    ap.add_argument("--apply", action="store_true", help="hacer los cambios (sin esto solo muestra el plan)")
    ap.add_argument("--backup", default="purga_bodega.json", help="archivo JSON con lo borrado")
    ap.add_argument("--show", type=int, default=15, help="cuántos ejemplos mostrar por grupo")
    args = ap.parse_args()

    respaldo = {"at": datetime.now(timezone.utc).isoformat(), "organizations": []}
    async with AsyncSessionLocal() as db:
        orgs = (await db.execute(select(Organization).order_by(Organization.created_at))).scalars().all()
        for org in orgs:
            if args.org and str(org.id) != args.org:
                continue
            plan = await purge_plan(db, org.id)
            print(f"\n=== {org.name} ({org.id})")
            print(f"Artículos: {plan['total']} · con existencias (no se tocan): {plan['kept_with_stock']} · "
                  f"sin existencias: {plan['without_stock']}")
            print(f"  Se BORRAN (sin historial): {len(plan['delete'])}")
            for i in plan["delete"][:args.show]:
                print(f"    - {i.name} [{i.sku or 'sin código'}]")
            print(f"  Se INACTIVAN (tienen historial): {len(plan['deactivate'])}")
            for i, usos in plan["deactivate"][:args.show]:
                print(f"    - {i.name} [{i.sku or 'sin código'}] · usado en: {', '.join(usos)}")
            respaldo["organizations"].append({
                "id": str(org.id), "name": org.name,
                "deleted": [_fila(i) for i in plan["delete"]],
                "deactivated": [{**_fila(i), "used_in": u} for i, u in plan["deactivate"]]})
            if args.apply:
                # El respaldo se escribe ANTES de borrar.
                with open(args.backup, "w", encoding="utf-8") as f:
                    json.dump(respaldo, f, ensure_ascii=False, indent=1)
                r = await purge_unused(db, organization_id=org.id, user=None, plan=plan)
                print(f"  HECHO: {r['deleted']} borrados, {r['deactivated']} inactivados. Respaldo: {args.backup}")
    if not args.apply:
        print("\nSolo plan: no se cambió nada. Para aplicar: --apply")


if __name__ == "__main__":
    asyncio.run(main())
