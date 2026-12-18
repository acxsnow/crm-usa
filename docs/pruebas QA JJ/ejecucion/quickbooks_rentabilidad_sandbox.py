"""Rentabilidad con QuickBooks, de punta a punta contra la sandbox real de Intuit (17 dic 2026).

Corre dentro del contenedor de la API con la conexión local a la sandbox activa:
  docker cp ... crm-usa-api-1:/tmp/ y `docker compose exec -w /app -e PYTHONPATH=/app api python /tmp/quickbooks_rentabilidad_sandbox.py`.
Deja en la base local el mapeo de cuentas de la sandbox (80 materiales, 59 contratistas, 55 gastos de
campo, 35 reembolsos, 41 tarjeta) y crea en la sandbox dos gastos y una factura de proveedor."""
import asyncio
import uuid
from datetime import date, timedelta, datetime, timezone
from decimal import Decimal

import app.db.all_models  # noqa
from sqlalchemy import select
from app.db.session import AsyncSessionLocal
from app.modules.finance.models import Expense
from app.modules.field_ops.models import Project
from app.modules.quickbooks import client, service
from app.modules.quickbooks.models import QuickBooksConnection, QuickBooksLink, QuickBooksRemoteRecord
from app.modules.users.models import User
from app.modules.warehouse.costing import project_actual_costs, quickbooks_costs
from app.workers.quickbooks_tasks import _process_queue

ok = fallas = 0


def chk(nombre, cond, extra=""):
    global ok, fallas
    ok, fallas = (ok + 1, fallas) if cond else (ok, fallas + 1)
    print(("OK   " if cond else "FALLA"), nombre, extra if not cond else "")


async def main():
    async with AsyncSessionLocal() as db:
        c = (await db.execute(select(QuickBooksConnection))).scalars().first()
        c.expense_account_id, c.contractor_account_id, c.field_expense_account_id = "80", "59", "55"
        c.expense_cash_account_id, c.expense_card_account_id = "35", "41"
        await db.commit()
        org = c.organization_id
        link = (await db.execute(select(QuickBooksLink).where(
            QuickBooksLink.organization_id == org, QuickBooksLink.local_entity_type == "project"))).scalars().first()
        chk("hay una obra enlazada en la sandbox", link is not None)
        project = (await db.execute(select(Project).where(Project.id == uuid.UUID(link.local_id)))).scalar_one()
        user = (await db.execute(select(User).where(User.organization_id == org))).scalars().first()
        antes = (await quickbooks_costs(db, org, {project.id}))[project.id]

        # 1. Gasto de campo aprobado -> Purchase marcado al proyecto.
        g = Expense(organization_id=org, user_id=user.id, project_id=project.id, expense_date=date.today(),
                    category="fuel", amount=Decimal("61.25"), description="Gasolina prueba sandbox",
                    payment_method="own_money", status="approved")
        t = Expense(organization_id=org, user_id=user.id, project_id=project.id, expense_date=date.today(),
                    category="small_materials", amount=Decimal("38.40"), description="Cinta y tornillos",
                    payment_method="company_card", status="approved")
        db.add_all([g, t])
        await db.commit()
        kw = await service._api_kwargs(db, c)
        for gasto, cuenta_pago, cuenta_gasto, tipo in ((g, "35", "55", "Cash"), (t, "41", "80", "CreditCard")):
            log = await service.sync_expense_to_qbo(db, organization_id=org, expense_id=gasto.id)
            chk(f"gasto {gasto.amount} sube a QuickBooks", log.status == "succeeded", log.error_message)
            remoto = (await client.api_request("GET", f"/purchase/{log.qbo_id}", **kw))["Purchase"]
            linea = remoto["Line"][0]["AccountBasedExpenseLineDetail"]
            chk(f"  sale de la cuenta {cuenta_pago} ({tipo})",
                remoto["AccountRef"]["value"] == cuenta_pago and remoto["PaymentType"] == tipo)
            chk(f"  a la cuenta {cuenta_gasto}", linea["AccountRef"]["value"] == cuenta_gasto, linea)
            chk("  marcado al proyecto", linea.get("CustomerRef", {}).get("value") == link.qbo_id, linea)

        # 2. Lina registra la factura del proveedor de los aires y la del contratista.
        vendor = (await service._query(db, c, "Vendor", "Active = true"))[0]
        def linea(monto, cuenta):
            return {"Amount": monto, "DetailType": "AccountBasedExpenseLineDetail",
                    "AccountBasedExpenseLineDetail": {"AccountRef": {"value": cuenta},
                                                      "CustomerRef": {"value": link.qbo_id},
                                                      "BillableStatus": "NotBillable"}}
        bill = (await client.api_request("POST", "/bill", json={
            "VendorRef": {"value": vendor["Id"]}, "TxnDate": date.today().isoformat(),
            "Line": [linea(3200.0, "80"), linea(900.0, "59")]}, request_id=str(uuid.uuid4()), **kw))["Bill"]
        chk("Lina registra la factura del proveedor marcada al proyecto", bool(bill.get("Id")))

        # 3. El CRM lee los cambios de QuickBooks (lo mismo que hace cada 15 min).
        c.cdc_cursor_at = datetime.now(timezone.utc) - timedelta(minutes=10)
        await db.commit()
        encolados = await service.poll_connection_cdc(db, c)
        await _process_queue()
        chk("el CRM lee los cambios de QuickBooks", encolados > 0, encolados)
        llegada = (await db.execute(select(QuickBooksRemoteRecord).where(
            QuickBooksRemoteRecord.organization_id == org, QuickBooksRemoteRecord.entity_type == "Bill",
            QuickBooksRemoteRecord.qbo_id == str(bill["Id"])))).scalar_one_or_none()
        chk("la factura del proveedor llegó al CRM", llegada is not None)

        despues = (await quickbooks_costs(db, org, {project.id}))[project.id]
        dif = {k: despues.get(k, 0) - antes.get(k, 0) for k in set(despues) | set(antes)}
        dif = {k: v for k, v in dif.items() if v}
        chk("suma 3200 a materiales y 900 a contratistas, y no cuenta los gastos del CRM",
            dif == {"materials": Decimal("3200.00"), "contractor": Decimal("900.00")}, dif)
        reales = (await project_actual_costs(db, org, {project.id}))[project.id]
        chk("el costo de la obra trae la gasolina del CRM una sola vez",
            reales["field_expenses"] >= Decimal("61.25"), reales)
        print(f"\n{ok} OK, {fallas} fallas · obra {project.title} · QuickBooks {link.qbo_id}")

asyncio.run(main())
