"""Revisión de la lógica de finanzas, contabilidad, cobro y rentabilidad
(29 nov 2026, antes del uso fuerte de producción). Cada prueba repite el caso
que la revisión encontró roto.
"""
import json
from datetime import date, datetime, timezone
from decimal import Decimal

import pytest
from sqlalchemy import select

from app.modules.accounting import posting
from app.modules.billing.models import Invoice, InvoiceKind
from app.modules.finance.models import Expense, SupplierInvoice, SupplierInvoiceLine
from app.modules.warehouse.costing import project_revenue
from tests.field_helpers import headers_for, refreshed_case
from tests.test_billing_claims import _crear, _radicar
from tests.test_multiprogram import _con_adicional, _efectos_de_campo  # noqa: F401
from tests.test_payments import _conectar, _factura, _token, plaid, stripe  # noqa: F401
from tests.test_warehouse_receipts import _item, _proveedor, _saldos

API = "/api/v1"
HOY = datetime.now(timezone.utc).date()


@pytest.fixture
async def admin(app_client, active_admin_user):
    return await headers_for(app_client, active_admin_user.email)


async def test_factura_de_proveedor_con_cantidad_invalida_es_400(app_client, active_accounting_user):
    admin = await headers_for(app_client, active_accounting_user.email)
    r = await app_client.post(f"{API}/payables/suppliers", json={"name": "Ferguson", "kinds": ["equipment"],
                                                                 "payment_terms_days": 30}, headers=admin)
    assert r.status_code == 201, r.text
    prov = r.json()
    for cantidad in ("1,5", "abc", "NaN", "1e30"):
        datos = {"supplier_id": prov["id"], "number": f"F-{cantidad}", "invoice_date": HOY.isoformat(),
                 "lines": [{"description": "Cobre", "category": "materials", "quantity": cantidad, "unit_cost": "10"}]}
        r = await app_client.post(f"{API}/payables/invoices", data={"data": json.dumps(datos)}, headers=admin)
        assert (r.status_code, r.json()["code"]) == (400, "invalid_number"), (cantidad, r.text)


async def test_factura_ligada_a_recepcion_lleva_el_contratista_a_su_costo(app_client, db, seeded_org, admin):
    org = seeded_org["org"].id
    prov = await _proveedor(db, org)
    cap = await _item(app_client, admin)
    rec = (await app_client.post(f"{API}/warehouse/receipts", headers=admin, json={
        "supplier_id": str(prov.id), "document_number": "F-91",
        "lines": [{"item_id": cap["id"], "ordered_quantity": "10", "unit_cost": "80", "received": "10"}]})).json()
    assert rec["received_value"] == "800.00"
    f = SupplierInvoice(organization_id=org, supplier_id=prov.id, number="F-91", invoice_date=HOY, due_date=HOY,
                        subtotal=Decimal("1000"), tax=Decimal("0"), shipping=Decimal("0"), total=Decimal("1000"),
                        status="approved")
    db.add(f)
    await db.flush()
    db.add_all([
        SupplierInvoiceLine(invoice_id=f.id, sort_order=0, description="Capacitores",
                            category="materials", quantity=Decimal("10"), unit_cost=Decimal("80"),
                            amount=Decimal("800")),
        SupplierInvoiceLine(invoice_id=f.id, sort_order=1, description="Instalador",
                            category="contractor", quantity=Decimal("1"), unit_cost=Decimal("200"),
                            amount=Decimal("200")),
    ])
    await db.commit()
    r = await app_client.put(f"{API}/warehouse/receipts/{rec['id']}/invoice", headers=admin,
                             json={"supplier_invoice_id": str(f.id)})
    assert r.status_code == 200, r.text
    await posting.sync(db, org)
    s = await _saldos(db, org)
    # Antes: los 200 del contratista subían el inventario a 1.000.
    assert s["inventory"] == Decimal("800.00")
    assert s["cogs_contractor"] == Decimal("200.00")
    assert s["grni"] == Decimal("0.00")
    assert s["ap"] == Decimal("1000.00")


async def test_con_varios_programas_no_queda_pagado_sin_el_cobro_del_adicional(
        app_client, db, seeded_org, active_admin_staff_user, active_admin_user, active_accounting_user):
    org = seeded_org["org"].id
    progs, case, project = await _con_adicional(db, org)
    project_id = project.id
    ha = await headers_for(app_client, active_admin_user.email)
    r = await app_client.post(f"{API}/cases/{case.id}/programs/{progs['LADWP'].id}/decision",
                              json={"decision": "approved", "approval_code": "LA-1"}, headers=ha)
    assert r.status_code == 200, r.text
    h = await headers_for(app_client, active_admin_staff_user.email)
    conta = await headers_for(app_client, active_accounting_user.email)
    ladwp_id = progs["LADWP"].id
    tech = await _radicar(app_client, h, (await _crear(app_client, h, project_id, progs["TECH"].id)).json())
    await app_client.post(f"{API}/claims/{tech['id']}/payment", json={"amount": 4000, "paid_on": HOY.isoformat()},
                          headers=conta)
    # Falta el cobro de LADWP (aprobado): el expediente sigue en cobro.
    assert (await refreshed_case(db, case)).stage_code == "billing_in_progress"
    ladwp = await _radicar(app_client, h, (await _crear(app_client, h, project_id, ladwp_id)).json())
    await app_client.post(f"{API}/claims/{ladwp['id']}/payment", json={"amount": 7500, "paid_on": HOY.isoformat()},
                          headers=conta)
    assert (await refreshed_case(db, case)).stage_code == "paid"


async def test_enlace_de_pago_de_una_factura_anulada_no_sirve(app_client, stripe, admin):
    inv = await _factura(app_client, admin)
    link = (await app_client.post(f"{API}/invoices/{inv['id']}/payment-links", json={}, headers=admin)).json()
    token = _token(link["url"])
    assert (await app_client.get(f"{API}/public/pay/{token}")).status_code == 200
    r = await app_client.post(f"{API}/invoices/{inv['id']}/void", json={"reason": "Monto equivocado"}, headers=admin)
    assert r.status_code == 200, r.text
    assert (await app_client.get(f"{API}/public/pay/{token}")).status_code == 404
    assert (await app_client.post(f"{API}/public/pay/{token}/checkout")).status_code == 404


async def test_deshacer_la_coincidencia_devuelve_el_gasto_a_dinero_propio(
        app_client, db, plaid, seeded_org, active_accounting_user, active_technician_user):
    h = await headers_for(app_client, active_accounting_user.email)
    db.add(Expense(organization_id=seeded_org["org"].id, user_id=active_technician_user.id,
                   expense_date=date(2026, 10, 21), category="fuel", amount=Decimal("54.10"),
                   description="Gasolina camioneta", payment_method="own_money", status="submitted"))
    await db.commit()
    await _conectar(app_client, h)
    filas = (await app_client.get(f"{API}/bank-feeds/transactions", headers=h)).json()
    shell = next(t for t in filas if t["merchant_name"] == "Shell")
    cands = (await app_client.get(f"{API}/bank-feeds/transactions/{shell['id']}/candidates", headers=h)).json()
    r = await app_client.post(f"{API}/bank-feeds/transactions/{shell['id']}/match",
                              json={"matched_type": "expense", "matched_id": cands[0]["id"]}, headers=h)
    assert r.status_code == 200, r.text
    r = await app_client.post(f"{API}/bank-feeds/transactions/{shell['id']}/undo", headers=h)
    assert r.status_code == 200, r.text
    gasto = (await db.execute(select(Expense).where(Expense.id == cands[0]["id"]))).scalar_one()
    await db.refresh(gasto)
    assert gasto.payment_method == "own_money"


async def test_alargar_una_tarifa_no_la_monta_sobre_la_siguiente(app_client, db, seeded_org, active_accounting_user):
    from tests.test_billing_program_config import _program

    tech = await _program(db, seeded_org["org"].id, "TECH", "TECH Clean California")
    h = await headers_for(app_client, active_accounting_user.email)
    a = (await app_client.post(f"{API}/billing/programs/{tech.id}/rates",
                               json={"amount": 3000, "valid_from": "2026-01-01", "valid_to": "2026-06-30"},
                               headers=h)).json()
    r = await app_client.post(f"{API}/billing/programs/{tech.id}/rates",
                              json={"amount": 3500, "valid_from": "2026-07-01"}, headers=h)
    assert r.status_code == 201, r.text
    r = await app_client.patch(f"{API}/billing/programs/rates/{a['id']}/close", json={"valid_to": "2026-12-31"},
                               headers=h)
    assert (r.status_code, r.json()["code"]) == (409, "rate_period_overlaps")
    r = await app_client.patch(f"{API}/billing/programs/rates/{a['id']}/close", json={"valid_to": "2026-05-31"},
                               headers=h)
    assert r.status_code == 200, r.text


async def test_la_factura_en_borrador_no_cuenta_como_facturado(app_client, db, seeded_org, admin):
    inv = await _factura(app_client, admin, monto=4000)
    obra = (await db.execute(select(Invoice.project_id).where(Invoice.id == inv["id"]))).scalar_one()
    org = seeded_org["org"].id
    db.add(Invoice(organization_id=org, kind=InvoiceKind.particular, customer_id=(await db.get(Invoice, inv["id"])).customer_id,
                   project_id=obra, invoice_number="BORRADOR-1", amount=Decimal("999"), document_status="draft"))
    await db.commit()
    facturado = (await project_revenue(db, org, {obra}))[obra]["invoiced"]
    estado = (await db.get(Invoice, inv["id"])).document_status
    assert facturado == (Decimal("4000.00") if estado == "issued" else Decimal("0.00"))


async def test_rechazar_el_adicional_que_faltaba_deja_el_expediente_pagado(
        app_client, db, seeded_org, active_admin_staff_user, active_admin_user, active_accounting_user):
    org = seeded_org["org"].id
    progs, case, project = await _con_adicional(db, org)
    project_id, ladwp_id, case_id = project.id, progs["LADWP"].id, case.id
    ha = await headers_for(app_client, active_admin_user.email)
    url = f"{API}/cases/{case_id}/programs/{ladwp_id}/decision"
    assert (await app_client.post(url, json={"decision": "approved", "approval_code": "LA-1"},
                                  headers=ha)).status_code == 200
    h = await headers_for(app_client, active_admin_staff_user.email)
    conta = await headers_for(app_client, active_accounting_user.email)
    tech = await _radicar(app_client, h, (await _crear(app_client, h, project_id, progs["TECH"].id)).json())
    await app_client.post(f"{API}/claims/{tech['id']}/payment", json={"amount": 4000, "paid_on": HOY.isoformat()},
                          headers=conta)
    assert (await refreshed_case(db, case)).stage_code == "billing_in_progress"
    # LADWP al final no paga: al rechazarlo, lo cobrable ya está pagado.
    r = await app_client.post(url, json={"decision": "rejected", "reason": "El programa no aplica"}, headers=ha)
    assert r.status_code == 200, r.text
    assert (await refreshed_case(db, case)).stage_code == "paid"
    # Con el expediente terminado, sus programas ya no se deciden.
    r = await app_client.post(url, json={"decision": "approved", "approval_code": "LA-2"}, headers=ha)
    assert (r.status_code, r.json()["code"]) == (409, "case_finished")


async def test_obra_a_mano_no_toma_datos_ajenos_ni_un_expediente_con_obra(
        app_client, db, seeded_org, second_org, active_admin_user):
    from app.modules.crm.models import Customer
    from tests.field_helpers import approved_case_with_project

    org = seeded_org["org"].id
    case, _ = await approved_case_with_project(db, org)
    ajeno = Customer(organization_id=second_org["org"].id, legal_name="De otra empresa")
    propio = Customer(organization_id=org, legal_name="Propio")
    db.add_all([ajeno, propio])
    await db.commit()
    h = await headers_for(app_client, active_admin_user.email)
    r = await app_client.post(f"{API}/projects", json={"customer_id": str(ajeno.id), "title": "X"}, headers=h)
    assert (r.status_code, r.json()["code"]) == (404, "customer_not_found")
    r = await app_client.post(f"{API}/projects", json={"customer_id": str(propio.id), "case_id": str(case.id),
                                                       "title": "Otra obra"}, headers=h)
    assert (r.status_code, r.json()["code"]) == (409, "case_has_project")
    r = await app_client.post(f"{API}/projects", json={"customer_id": str(propio.id), "title": "Obra suelta"},
                              headers=h)
    assert r.status_code == 201, r.text
