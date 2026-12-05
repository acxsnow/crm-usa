"""Adjuntos de oficina con foto HEIC del celular (5 dic 2026): se guardan como
JPEG (sin marca GPS) para que el navegador no los muestre en negro."""
import io
import json
import uuid
from datetime import datetime, timezone

import pytest
from PIL import Image
from sqlalchemy import select

from app.modules.billing.models import InvoiceAttachment
from app.modules.finance.models import Expense, SupplierDocument, SupplierInvoice, SupplierPayment
from app.modules.warehouse import service as wh
from app.shared.files import storage
from tests.field_helpers import headers_for, jpeg_bytes, pdf_bytes

API = "/api/v1"
HOY = datetime.now(timezone.utc).date()


def heic_bytes() -> bytes:
    import pillow_heif

    pillow_heif.register_heif_opener()
    buf = io.BytesIO()
    Image.new("RGB", (160, 120), color=(200, 30, 30)).save(buf, format="HEIF")
    return buf.getvalue()


def _es_imagen(path: str):
    datos = storage.read_bytes(path)
    assert len(datos) > 0
    Image.open(io.BytesIO(datos)).verify()
    return datos


@pytest.fixture(autouse=True)
def _sin_cola(monkeypatch):
    monkeypatch.setattr(wh, "enqueue_item_image_fetch", lambda org, item_id, force=False: None)


@pytest.fixture
async def h(app_client, active_admin_user):
    return await headers_for(app_client, active_admin_user.email)


# --- cobro (adjunto de factura de venta) ------------------------------------

async def _factura_venta(app_client, db, seeded_org, h) -> str:
    from app.modules.crm.models import Customer
    from app.modules.field_ops.models import Project

    c = Customer(organization_id=seeded_org["org"].id, legal_name="Test Household")
    db.add(c)
    await db.flush()
    p = Project(organization_id=seeded_org["org"].id, customer_id=c.id, title="Install")
    db.add(p)
    await db.commit()
    r = await app_client.post(f"{API}/invoices", json={"project_id": str(p.id), "amount": 500}, headers=h)
    assert r.status_code == 201, r.text
    return r.json()["id"]


async def test_adjunto_de_cobro_heic_jpeg_y_pdf(app_client, db, seeded_org, h):
    inv = await _factura_venta(app_client, db, seeded_org, h)
    url = f"{API}/invoices/{inv}/attachments"

    r = await app_client.post(url, headers=h, files={"file": ("IMG_1.HEIC", heic_bytes(), "image/heic")})
    assert r.status_code == 201, r.text
    a = (await db.execute(select(InvoiceAttachment).where(InvoiceAttachment.id == uuid.UUID(r.json()["id"])))).scalar_one()
    assert a.mime_type == "image/jpeg" and a.file_path.endswith(".jpg") and a.size_bytes > 0
    assert len(_es_imagen(a.file_path)) == a.size_bytes

    original = jpeg_bytes()
    r = await app_client.post(url, headers=h, files={"file": ("f.jpg", original, "image/jpeg")})
    assert r.status_code == 201, r.text
    assert r.json()["mime_type"] == "image/jpeg"
    a = (await db.execute(select(InvoiceAttachment).where(InvoiceAttachment.id == uuid.UUID(r.json()["id"])))).scalar_one()
    assert storage.read_bytes(a.file_path) == original

    r = await app_client.post(url, headers=h, files={"file": ("f.pdf", pdf_bytes(), "application/pdf")})
    assert r.status_code == 201, r.text
    assert r.json()["mime_type"] == "application/pdf"


# --- gasto -------------------------------------------------------------------

async def _gasto(app_client, h, nombre, contenido, mime):
    datos = {"expense_date": HOY.isoformat(), "category": "fuel", "amount": "45.50",
             "description": "Gasolina", "payment_method": "own_money"}
    return await app_client.post(f"{API}/expenses", data={"data": json.dumps(datos)},
                                 files={"receipt": (nombre, contenido, mime)}, headers=h)


async def test_gasto_heic_jpeg_y_pdf(app_client, db, h):
    r = await _gasto(app_client, h, "recibo.heic", heic_bytes(), "image/heif")
    assert r.status_code == 201, r.text
    e = (await db.execute(select(Expense).where(Expense.id == uuid.UUID(r.json()["id"])))).scalar_one()
    assert e.receipt_mime == "image/jpeg" and e.receipt_path.endswith(".jpg")
    _es_imagen(e.receipt_path)

    original = jpeg_bytes()
    r = await _gasto(app_client, h, "r.jpg", original, "image/jpeg")
    e = (await db.execute(select(Expense).where(Expense.id == uuid.UUID(r.json()["id"])))).scalar_one()
    assert e.receipt_mime == "image/jpeg" and storage.read_bytes(e.receipt_path) == original

    r = await _gasto(app_client, h, "r.pdf", pdf_bytes(), "application/pdf")
    e = (await db.execute(select(Expense).where(Expense.id == uuid.UUID(r.json()["id"])))).scalar_one()
    assert e.receipt_mime == "application/pdf"


# --- proveedores: documento, factura y pago ---------------------------------

async def _proveedor(app_client, h) -> dict:
    r = await app_client.post(f"{API}/payables/suppliers", headers=h, json={
        "name": "Ferguson HVAC Supply", "kinds": ["equipment"], "payment_terms_days": 30, "states": ["AZ"]})
    assert r.status_code == 201, r.text
    return r.json()


async def test_documento_de_proveedor_heic_jpeg_y_pdf(app_client, db, h):
    s = await _proveedor(app_client, h)
    url = f"{API}/payables/suppliers/{s['id']}/documents"

    r = await app_client.post(url, headers=h, data={"kind": "w9"}, files={"file": ("w9.heic", heic_bytes(), "image/heic")})
    assert r.status_code == 201, r.text
    d = (await db.execute(select(SupplierDocument).where(SupplierDocument.id == uuid.UUID(r.json()["id"])))).scalar_one()
    assert d.mime_type == "image/jpeg" and d.file_path.endswith(".jpg") and d.original_filename.endswith(".jpg")
    _es_imagen(d.file_path)

    original = jpeg_bytes()
    r = await app_client.post(url, headers=h, data={"kind": "w9"}, files={"file": ("w9.jpg", original, "image/jpeg")})
    d = (await db.execute(select(SupplierDocument).where(SupplierDocument.id == uuid.UUID(r.json()["id"])))).scalar_one()
    assert d.mime_type == "image/jpeg" and storage.read_bytes(d.file_path) == original

    r = await app_client.post(url, headers=h, data={"kind": "w9"}, files={"file": ("w9.pdf", pdf_bytes(), "application/pdf")})
    d = (await db.execute(select(SupplierDocument).where(SupplierDocument.id == uuid.UUID(r.json()["id"])))).scalar_one()
    assert d.mime_type == "application/pdf"


async def _factura(app_client, h, sid, numero, nombre, contenido, mime):
    datos = {"supplier_id": sid, "number": numero, "invoice_date": HOY.isoformat(), "total": "100.00"}
    return await app_client.post(f"{API}/payables/invoices", headers=h, data={"data": json.dumps(datos)},
                                 files={"file": (nombre, contenido, mime)})


async def test_factura_de_proveedor_heic_jpeg_y_pdf(app_client, db, h):
    s = await _proveedor(app_client, h)
    r = await _factura(app_client, h, s["id"], "H-1", "f.heic", heic_bytes(), "image/heic")
    assert r.status_code == 201, r.text
    i = (await db.execute(select(SupplierInvoice).where(SupplierInvoice.id == uuid.UUID(r.json()["id"])))).scalar_one()
    assert i.file_mime == "image/jpeg" and i.file_path.endswith(".jpg")
    _es_imagen(i.file_path)

    original = jpeg_bytes()
    r = await _factura(app_client, h, s["id"], "J-1", "f.jpg", original, "image/jpeg")
    i = (await db.execute(select(SupplierInvoice).where(SupplierInvoice.id == uuid.UUID(r.json()["id"])))).scalar_one()
    assert i.file_mime == "image/jpeg" and storage.read_bytes(i.file_path) == original

    r = await _factura(app_client, h, s["id"], "P-1", "f.pdf", pdf_bytes(), "application/pdf")
    i = (await db.execute(select(SupplierInvoice).where(SupplierInvoice.id == uuid.UUID(r.json()["id"])))).scalar_one()
    assert i.file_mime == "application/pdf"


async def test_pago_a_proveedor_heic_jpeg_y_pdf(app_client, db, h):
    s = await _proveedor(app_client, h)
    f = await app_client.post(f"{API}/payables/invoices", headers=h, data={"data": json.dumps({
        "supplier_id": s["id"], "number": "A1", "invoice_date": HOY.isoformat(), "total": "300.00"})})
    assert f.status_code == 201, f.text
    fid = f.json()["id"]
    ap = await app_client.post(f"{API}/payables/invoices/{fid}/approve", json={}, headers=h)
    assert ap.status_code == 200, ap.text

    async def pagar(nombre, contenido, mime):
        return await app_client.post(f"{API}/payables/payments", headers=h, files={"file": (nombre, contenido, mime)},
                                     data={"data": json.dumps({
                                         "supplier_id": s["id"], "paid_on": HOY.isoformat(), "amount": "100",
                                         "method": "ach", "reference": "R1",
                                         "allocations": [{"invoice_id": fid, "amount": "100"}]})})

    r = await pagar("p.heic", heic_bytes(), "image/heic")
    assert r.status_code == 201, r.text
    p = (await db.execute(select(SupplierPayment).where(SupplierPayment.id == uuid.UUID(r.json()["id"])))).scalar_one()
    assert p.file_mime == "image/jpeg" and p.file_path.endswith(".jpg")
    _es_imagen(p.file_path)

    original = jpeg_bytes()
    r = await pagar("p.jpg", original, "image/jpeg")
    assert r.status_code == 201, r.text
    p = (await db.execute(select(SupplierPayment).where(SupplierPayment.id == uuid.UUID(r.json()["id"])))).scalar_one()
    assert p.file_mime == "image/jpeg" and storage.read_bytes(p.file_path) == original

    r = await pagar("p.pdf", pdf_bytes(), "application/pdf")
    assert r.status_code == 201, r.text
    p = (await db.execute(select(SupplierPayment).where(SupplierPayment.id == uuid.UUID(r.json()["id"])))).scalar_one()
    assert p.file_mime == "application/pdf"


# --- bodega -----------------------------------------------------------------

async def test_foto_de_bodega_acepta_heic_y_jpeg(app_client, db, h):
    from app.modules.warehouse.models import WarehouseItem

    r = await app_client.post(f"{API}/warehouse/items", headers=h, json={
        "name": "Termostato", "sku": "TH-1", "category": "parts", "unit": "unit", "unit_cost": "10.00"})
    assert r.status_code == 201, r.text
    iid = r.json()["id"]
    url = f"{API}/warehouse/items/{iid}/image"

    r = await app_client.post(url, headers=h, files={"file": ("IMG.HEIC", heic_bytes(), "image/heic")})
    assert r.status_code == 200, r.text
    item = (await db.execute(select(WarehouseItem).where(WarehouseItem.id == uuid.UUID(iid)))).scalar_one()
    await db.refresh(item)
    assert item.image_path.endswith(".jpg")
    _es_imagen(item.image_path)

    r = await app_client.post(url, headers=h, files={"file": ("f.jpg", jpeg_bytes(), "image/jpeg")})
    assert r.status_code == 200, r.text

    r = await app_client.post(url, headers=h, files={"file": ("x.pdf", pdf_bytes(), "application/pdf")})
    assert r.status_code == 400
