"""Contabilidad con números conocidos (29 nov 2026, antes del uso fuerte en producción).

Una obra particular de punta a punta con montos que se calculan a mano, y lo que
cada paso debe mover en cada cuenta. Como la base local ya tiene otros
movimientos, se mide la DIFERENCIA de cada cuenta antes y después.

Cuenta esperada (a mano):
  1. Cotización de 1.000 aceptada y emitida; el cliente paga 400 con cheque.
     Cuentas por cobrar +1.000 −400 · Banco +400 · Ingresos particular +1.000
  2. Recepción de compras: 10 unidades a 50 + 20 de impuesto = 520 (costo 52 c/u).
     Inventario +520 · Compras recibidas por facturar +520
     Factura del proveedor: 10 × 52 + 20 de impuesto = 540, aprobada y asociada.
     Por facturar −520 (queda en 0) · Cuentas por pagar +540 · Inventario +20
  3. Salida de 2 unidades a la obra, entregada, a 52: Inventario −104 · Materiales +104
  4. Gasolina de 30 con dinero propio, aprobada y reembolsada:
     Gasolina +30 · Reembolsos por pagar +30 −30 · Banco −30
  5. Pago al proveedor de 540 por cheque: Cuentas por pagar −540 · Banco −540
Neto: Banco −170 · CxC +600 · Inventario +436 · CxP 0 · Por facturar 0 ·
Reembolsos 0 · Ingresos +1.000 · Materiales +104 · Gasolina +30 · Utilidad +866.
Rentabilidad de la obra: facturado 1.000, cobrado 400, costos 134 (104 + 30).

PYTHONPATH=/app:/tmp python /tmp/qa_contabilidad_numeros.py → /tmp/qa_contabilidad_numeros.json
"""
import json
import random
from datetime import timedelta
from decimal import Decimal

from qa_comun import chk, cliente, e, esc, guardar

c = {k: cliente(k) for k in ("admin", "adm", "tecnico", "conta", "gerencia")}
admin, adm, tec, conta, ger = (c[k] for k in ("admin", "adm", "tecnico", "conta", "gerencia"))
HOY = e.HOY
RUN = f"{e.RUN}-{random.randint(100, 999)}"
CODIGOS = {"bank": "1000", "ar": "1100", "inventory": "1200", "ap": "2000", "grni": "2050",
           "reimb": "2200", "income": "4000", "materials": "5000", "fuel": "6100"}


def D(x):
    return Decimal(str(x))


def saldos() -> dict:
    """Saldo neto (débito − crédito) por código de cuenta, según el balance de comprobación."""
    tb = conta.get("/accounting/reports/trial-balance").json()
    return {f["code"]: D(f["debit"]) - D(f["credit"]) for f in tb["rows"]}


def delta(antes, despues, clave) -> Decimal:
    cod = CODIGOS[clave]
    return despues.get(cod, D(0)) - antes.get(cod, D(0))


def revisar(nombre, antes, despues, esperado: dict):
    for clave, valor in esperado.items():
        d = delta(antes, despues, clave)
        chk(f"{nombre}: {clave} {'+' if valor >= 0 else ''}{valor} (dio {d})", d == D(valor), d)


def cuadre(nombre):
    tb = conta.get("/accounting/reports/trial-balance").json()
    chk(f"{nombre}: balance de comprobación cuadrado ({tb['total_debit']} = {tb['total_credit']})", tb["balanced"])
    bs = conta.get("/accounting/reports/balance-sheet").json()
    chk(f"{nombre}: activos = pasivos + patrimonio ({bs['total_assets']} = {bs['total_liabilities_equity']})",
        bs["balanced"])


inicio = saldos()
desde = HOY.replace(day=1).isoformat()
er0 = D(conta.get("/accounting/reports/income-statement", params={"date_from": desde,
                                                                  "date_to": HOY.isoformat()}).json()["net_income"])

# ===========================================================================
esc("CON-01 Venta particular: factura de 1.000 y pago de 400")
# ===========================================================================
cli = adm.post("/customers", json={"legal_name": f"QA Números {RUN}", "main_phone": "6025550177",
                                   "data_consent_accepted": True}).json()
q = e.expect("Cotización de 1.000", adm.post("/billing/quotes", json={
    "customer_id": cli["id"], "title": f"QA números {RUN}",
    "lines": [{"kind": "labor", "description": "Instalación", "quantity": 1, "unit_price": 1000}]}), 201) or {}
e.expect("Enviar", adm.post(f"/billing/quotes/{q.get('id')}/send"), 200)
a = saldos()
acep = e.expect("Aceptar", adm.post(f"/billing/quotes/{q.get('id')}/accept", json={}), 200) or {}
inv = acep.get("invoice") or {}
pid = adm.get(f"/billing/quotes/{q.get('id')}").json().get("project_id")
b = saldos()
revisar("Borrador sin efecto", a, b, {"ar": 0, "income": 0})
fila = ger.get("/finance/profitability", params={"project_id": pid}).json().get("rows", [{}])[0]
chk(f"Rentabilidad: el borrador no cuenta como facturado ({fila.get('invoiced', fila.get('expected'))})",
    D(fila.get("invoiced") or 0) == 0, {k: fila.get(k) for k in ("invoiced", "expected", "collected")})
e.expect("Emitir", conta.post(f"/invoices/{inv.get('id')}/issue", json={}), 200)
e.expect("Pago de 400 con cheque", conta.post(f"/invoices/{inv.get('id')}/payments", json={
    "amount": "400", "paid_at": HOY.isoformat(), "method": "check"}), 201)
d1 = saldos()
revisar("Venta", b, d1, {"ar": 600, "bank": 400, "income": -1000})
cuadre("Tras la venta")

# ===========================================================================
esc("CON-02 Recepción de compras y factura del proveedor")
# ===========================================================================
prov = e.expect("Proveedor", conta.post("/payables/suppliers", json={
    "name": f"QA Proveedor {RUN}", "kinds": ["equipment"], "payment_terms_days": 30}), 201) or {}
item = e.expect("Artículo nuevo sin existencia", adm.post("/warehouse/items", json={
    "name": f"QA números {RUN}", "sku": f"QAN-{RUN}", "category": "parts", "unit": "unit", "unit_cost": "50"}),
    201) or {}
rec = e.expect("Recepción: 10 a 50 + 20 de impuesto", adm.post("/warehouse/receipts", json={
    "supplier_id": prov.get("id"), "document_number": f"QA-{RUN}", "tax": "20",
    "lines": [{"item_id": item.get("id"), "ordered_quantity": "10", "unit_cost": "50", "received": "10"}]}),
    201) or {}
chk(f"Valor recibido 520 ({rec.get('received_value')})", D(rec.get("received_value") or 0) == D("520.00"))
it = adm.get(f"/warehouse/items/{item.get('id')}").json()
chk(f"Costo del artículo 52 con su parte del impuesto ({it.get('unit_cost')})", D(it.get("unit_cost")) == D("52.00"))
d2 = saldos()
revisar("Recepción", d1, d2, {"inventory": 520, "grni": -520})
datos = {"supplier_id": prov.get("id"), "number": f"QA-{RUN}", "invoice_date": HOY.isoformat(), "tax": "20",
         "lines": [{"description": "Artículo", "category": "materials", "quantity": "10", "unit_cost": "52"}]}
fp = e.expect("Factura del proveedor de 540", conta.post("/payables/invoices", data={"data": json.dumps(datos)},
                                                         files={"file": ("f.pdf", e.pdf_doc("QA"), "application/pdf")}),
              201) or {}
chk(f"Total 540 ({fp.get('total')})", D(fp.get("total") or 0) == D("540.00"))
e.expect("Se aprueba", admin.post(f"/payables/invoices/{fp.get('id')}/approve", json={}), 200)
e.expect("Se asocia a la recepción", adm.put(f"/warehouse/receipts/{rec.get('id')}/invoice",
                                             json={"supplier_invoice_id": fp.get("id")}), 200)
d3 = saldos()
revisar("Factura asociada", d2, d3, {"grni": 520, "ap": -540, "inventory": 20})
cuadre("Tras la compra")

# ===========================================================================
esc("CON-03 Salida de bodega a la obra")
# ===========================================================================
e.expect("Agendar la obra con el técnico", adm.patch(f"/projects/{pid}/schedule", json={
    "technician_user_id": tec.me["id"], "scheduled_date": (HOY + timedelta(days=1)).isoformat()}), 200)
o = e.expect("El técnico pide 2", tec.post("/warehouse/releases", json={
    "project_id": pid, "lines": [{"item_id": item.get("id"), "quantity": "2"}]}), 201) or {}
tec.post(f"/warehouse/releases/{o.get('id')}/submit")
adm.post(f"/warehouse/releases/{o.get('id')}/approve")
e.expect("Bodega entrega", adm.post(f"/warehouse/releases/{o.get('id')}/deliver", json={}), 200)
d4 = saldos()
revisar("Salida", d3, d4, {"inventory": -104, "materials": 104})

# ===========================================================================
esc("CON-04 Gasto de campo con dinero propio")
# ===========================================================================
g = e.expect("Gasolina de 30", tec.post("/expenses", data={"data": json.dumps({
    "expense_date": HOY.isoformat(), "category": "fuel", "amount": "30.00", "payment_method": "own_money",
    "description": f"QA {RUN}", "project_id": pid})}, files={"receipt": ("r.jpg", e.jpeg("r"), "image/jpeg")}),
    201) or {}
e.expect("Aprobar", conta.post(f"/expenses/{g.get('id')}/review", json={"approve": True}), 200)
d5 = saldos()
revisar("Gasto aprobado", d4, d5, {"fuel": 30, "reimb": -30})
e.expect("Reembolsar", conta.post(f"/expenses/{g.get('id')}/reimburse", json={"paid_on": HOY.isoformat(),
                                                                             "reference": f"QA-{RUN}"}), 200)
d6 = saldos()
revisar("Reembolso", d5, d6, {"reimb": 30, "bank": -30})

# ===========================================================================
esc("CON-05 Pago al proveedor")
# ===========================================================================
e.expect("Pago de 540", conta.post("/payables/payments", data={"data": json.dumps({
    "supplier_id": prov.get("id"), "paid_on": HOY.isoformat(), "amount": "540", "method": "check",
    "reference": f"QA-{RUN}", "allocations": [{"invoice_id": fp.get("id"), "amount": "540"}]})}), 201)
d7 = saldos()
revisar("Pago al proveedor", d6, d7, {"ap": 540, "bank": -540})

# ===========================================================================
esc("CON-06 Neto de toda la obra y reportes")
# ===========================================================================
revisar("Neto", inicio, d7, {"bank": -170, "ar": 600, "inventory": 436, "ap": 0, "grni": 0, "reimb": 0,
                             "income": -1000, "materials": 104, "fuel": 30})
cuadre("Al final")
er1 = D(conta.get("/accounting/reports/income-statement", params={"date_from": desde,
                                                                  "date_to": HOY.isoformat()}).json()["net_income"])
chk(f"Estado de resultados del mes: utilidad +866 (dio {er1 - er0})", er1 - er0 == D("866.00"))
fila = ger.get("/finance/profitability", params={"project_id": pid}).json().get("rows", [{}])[0]
cb = fila.get("cost_breakdown") or {}
chk(f"Rentabilidad: cobrado 400 ({fila.get('collected')})", D(fila.get("collected") or 0) == D("400.00"), fila)
chk(f"Rentabilidad: materiales 104 ({cb.get('materials')})", D(cb.get("materials") or 0) == D("104.00"), cb)
chk(f"Rentabilidad: gastos de campo 30 ({cb.get('field_expenses')})", D(cb.get("field_expenses") or 0) == D("30.00"),
    cb)
chk(f"Rentabilidad: costos 134 ({fila.get('costs')})", D(fila.get("costs") or 0) == D("134.00"), fila)
it = adm.get(f"/warehouse/items/{item.get('id')}").json()
chk(f"Bodega: quedan 8 a 52 ({it.get('total_quantity')} a {it.get('unit_cost')})",
    D(it.get("total_quantity")) == D("8") and D(it.get("unit_cost")) == D("52.00"))

guardar("/tmp/qa_contabilidad_numeros.json")
