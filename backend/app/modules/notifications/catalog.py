"""Qué avisa el sistema, a quién y con qué texto por defecto (módulo 7).

Cada aviso tiene un código propio (`case.returned`, no `case.substatus_changed`):
el mismo evento de dominio produce avisos distintos según lo que cambió, y la
organización edita la plantilla de cada uno por separado.

Los textos usan variables `{{nombre}}`; una variable sin valor queda vacía.
"""
from app.shared.i18n import N_, t

# código → (descripción para la pantalla de plantillas, permiso de quien lo
# recibe o "salesperson"/"technician" si va a una persona concreta)
NOTICES: dict[str, dict] = {
    "case.submitted": {
        "label": N_("Expediente enviado a revisión"), "audience": N_("Administración (cases.review)"),
        "title": N_("Expediente por revisar: {{expediente}}"),
        "body": N_("{{vendedor}} envió el expediente {{expediente}} de {{cliente}} ({{programa}})."),
    },
    "case.returned": {
        "label": N_("Expediente devuelto al vendedor"), "audience": N_("Vendedor del expediente"),
        "title": N_("Expediente devuelto: {{expediente}}"),
        "body": N_("Administración devolvió el expediente de {{cliente}}: {{motivo}}. Corrígelo y vuelve a enviarlo."),
    },
    "case.approved": {
        "label": N_("Expediente aprobado"), "audience": N_("Vendedor del expediente"),
        "title": N_("Expediente aprobado: {{expediente}}"),
        "body": N_("El expediente de {{cliente}} fue aprobado. {{motivo}}"),
    },
    "case.rejected": {
        "label": N_("Expediente rechazado"), "audience": N_("Vendedor del expediente"),
        "title": N_("Expediente rechazado: {{expediente}}"),
        "body": N_("El expediente de {{cliente}} fue rechazado: {{motivo}}"),
    },
    "case.on_hold": {
        "label": N_("Expediente en espera del programa"), "audience": N_("Vendedor del expediente"),
        "title": N_("Expediente en espera: {{expediente}}"),
        "body": N_("El expediente de {{cliente}} quedó en espera del programa: {{motivo}}"),
    },
    "case.reassigned": {
        "label": N_("Expediente asignado al vendedor"), "audience": N_("Vendedor del expediente"),
        "title": N_("Te asignaron un expediente: {{direccion}}"),
        "body": N_("{{quien}} te asignó el expediente {{expediente}} de {{cliente}} ({{direccion}}). Ya lo ves en tu tablero."),
    },
    "installation.scheduled": {
        "label": N_("Instalación agendada"), "audience": N_("Técnico asignado"),
        "title": N_("Instalación agendada: {{fecha}}"),
        "body": N_("Tienes una instalación el {{fecha}}: {{cliente}}, {{direccion}}."),
    },
    "installation.closed": {
        "label": N_("Instalación cerrada: acta por confirmar"), "audience": N_("Administración (checklists.approve)"),
        "title": N_("Instalación cerrada: {{expediente}}"),
        "body": N_("{{tecnico}} cerró la instalación de {{cliente}} ({{direccion}}). Revisa y confirma el acta."),
    },
    "installation.visit_failed": {
        "label": N_("Visita de instalación fallida"), "audience": N_("Agenda (dispatch.manage)"),
        "title": N_("Visita fallida: {{proyecto}}"),
        "body": N_("{{tecnico}} no pudo instalar en {{direccion}} ({{fecha}}): {{motivo}}. Visitas fallidas: "
                "{{intentos}} de {{limite}}. {{siguiente}}"),
    },
    "project.cancelled": {
        "label": N_("Obra cancelada"), "audience": N_("Técnico del proyecto"),
        "title": N_("Obra cancelada: {{proyecto}}"),
        "body": N_("Administración canceló la obra {{proyecto}}: {{motivo}}"),
    },
    "project.returned_to_technician": {
        "label": N_("Acta devuelta al técnico"), "audience": N_("Técnico del proyecto"),
        "title": N_("Acta devuelta: {{proyecto}}"),
        "body": N_("Administración devolvió el acta de {{proyecto}}: {{motivo}}"),
    },
    "claim.rejected": {
        "label": N_("Cobro rechazado por el programa"), "audience": N_("Cobro (billing.submit)"),
        "title": N_("Cobro rechazado: {{proyecto}}"),
        "body": N_("El programa rechazó el cobro de {{proyecto}}. Revísalo y vuelve a radicarlo."),
    },
    "claim.paid": {
        "label": N_("Cobro pagado"), "audience": N_("Cobro (billing.submit)"),
        "title": N_("Cobro pagado: {{proyecto}}"),
        "body": N_("El programa pagó {{monto}} por {{proyecto}}."),
    },
    "case.approval_overdue": {
        "label": N_("Alerta: expediente sin aprobar"), "audience": N_("Administración (cases.review)"),
        "title": N_("Lleva {{dias}} días hábiles sin aprobar: {{expediente}}"),
        "body": N_("El expediente {{expediente}} de {{cliente}} lleva {{dias}} días hábiles en «Pendiente de aprobación»."),
    },
    "permit.expiring": {
        "label": N_("Alerta: permiso por vencer"), "audience": N_("Permisos (permits.manage)"),
        "title": N_("Permiso por vencer: {{proyecto}}"),
        "body": N_("El permiso {{permiso}} de {{proyecto}} vence el {{fecha}}."),
    },
    "expense.submitted": {
        "label": N_("Gasto de campo por revisar"), "audience": N_("Quien aprueba gastos (expenses.approve)"),
        "title": N_("Gasto por revisar: {{monto}}"),
        "body": N_("{{persona}} registró un gasto de {{monto}} ({{categoria}}): {{descripcion}}."),
    },
    "expense.approved": {
        "label": N_("Gasto de campo aprobado"), "audience": N_("Quien registró el gasto"),
        "title": N_("Gasto aprobado: {{monto}}"),
        "body": N_("Tu gasto de {{monto}} ({{categoria}}) fue aprobado."),
    },
    "expense.rejected": {
        "label": N_("Gasto de campo rechazado"), "audience": N_("Quien registró el gasto"),
        "title": N_("Gasto rechazado: {{monto}}"),
        "body": N_("Tu gasto de {{monto}} ({{categoria}}) fue rechazado: {{motivo}}"),
    },
    "payable.pending_approval": {
        "label": N_("Factura de proveedor por aprobar"), "audience": N_("Quien aprueba pagos (payables.approve)"),
        "title": N_("Factura por aprobar: {{proveedor}} {{factura}}"),
        "body": N_("{{proveedor}} · factura {{factura}} por {{monto}}, vence el {{fecha}}."),
    },
    "payable.paid_now": {
        "label": N_("Factura de proveedor pagada al momento"), "audience": N_("Quien aprueba pagos (payables.approve)"),
        "title": N_("Pagada al momento: {{proveedor}} {{factura}}"),
        "body": N_("{{persona}} registró la factura {{factura}} de {{proveedor}} por {{monto}} como pagada al momento."),
    },
    "supplier.bank_changed": {
        "label": N_("Cambiaron los datos bancarios de un proveedor"), "audience": N_("Quien aprueba pagos (payables.approve)"),
        "title": N_("Datos bancarios cambiados: {{proveedor}}"),
        "body": N_("{{persona}} cambió los datos bancarios de {{proveedor}}. Confírmalo con el proveedor antes del próximo pago."),
    },
    "payable.due_soon": {
        "label": N_("Alerta: factura de proveedor por vencer"), "audience": N_("Cuentas por pagar"),
        "title": N_("Vence el {{fecha}}: {{proveedor}} {{factura}}"),
        "body": N_("A la factura {{factura}} de {{proveedor}} le quedan {{monto}} por pagar y vence el {{fecha}}."),
    },
    "supplier.document_expiring": {
        "label": N_("Alerta: licencia o seguro de proveedor por vencer"), "audience": N_("Proveedores (suppliers.manage)"),
        "title": N_("{{documento}} de {{proveedor}} vence el {{fecha}}"),
        "body": N_("Pide a {{proveedor}} la renovación de su {{documento}} (vence el {{fecha}})."),
    },
    "warehouse.release_pending": {
        "label": N_("Salida de bodega por autorizar"),
        "audience": N_("Quien autoriza salidas (warehouse.approve_release)"),
        "title": N_("Salida por autorizar: {{orden}}"),
        "body": N_("{{solicitante}} pidió material de bodega para {{obra}} ({{lineas}} renglones). "
                "Apruébala o recházala."),
    },
    "warehouse.release_delivered": {
        "label": N_("Salida de bodega entregada"), "audience": N_("Quien pidió la salida"),
        "title": N_("Salida entregada: {{orden}}"),
        "body": N_("Bodega entregó la orden {{orden}}. {{faltantes}}"),
    },
    "warehouse.stock_low": {
        "label": N_("Alerta: artículo en su mínimo"), "audience": N_("Bodega (warehouse.manage)"),
        "title": N_("Por reponer: {{articulo}}"),
        "body": N_("{{articulo}} quedó en {{existencia}} (mínimo {{minimo}}). Hay que reponerlo."),
    },
    "warehouse.count_due": {
        "label": N_("Alerta: toca el conteo mensual de bodega"), "audience": N_("Bodega (warehouse.manage)"),
        "title": N_("Toca contar la bodega"),
        "body": N_("El último conteo físico fue el {{fecha}} (hace {{dias}} días). Toca el conteo mensual."),
    },
    # Cotización por enlace (billing/quote_links.py, spec 2026-10-31)
    "quote.customer_accepted": {
        "label": N_("El cliente aceptó una cotización"), "audience": N_("Quien maneja cotizaciones (quotes.manage)"),
        "title": N_("Cotización aceptada: {{cotizacion}} · {{monto}}"),
        "body": N_("{{cliente}} aceptó y firmó la cotización {{cotizacion}} por {{monto}}. Ya nacieron la factura en borrador y la obra por agendar."),
    },
    "quote.customer_rejected": {
        "label": N_("El cliente rechazó una cotización"), "audience": N_("Quien maneja cotizaciones (quotes.manage)"),
        "title": N_("Cotización rechazada: {{cotizacion}}"),
        "body": N_("{{cliente}} no aceptó la cotización {{cotizacion}}. Motivo: {{motivo}}."),
    },
    # Pagos en línea (payments/, spec 2026-10-25-pagos-tarjeta)
    "payment.received": {
        "label": N_("Pago en línea recibido"), "audience": N_("Quien registra pagos (invoices.record_payment)"),
        "title": N_("Pago recibido: {{factura}} · {{monto}}"),
        "body": N_("{{cliente}} pagó {{monto}} de la factura {{factura}} con {{metodo}}. Saldo: {{saldo}}."),
    },
    "payment.failed": {
        "label": N_("Pago en línea fallido"), "audience": N_("Quien registra pagos (invoices.record_payment)"),
        "title": N_("Pago fallido: {{factura}}"),
        "body": N_("El pago de {{cliente}} por {{monto}} de la factura {{factura}} no se completó ({{metodo}}). Contacta al cliente."),
    },
    "payment.disputed": {
        "label": N_("Disputa de un pago con tarjeta"), "audience": N_("Quien registra pagos (invoices.record_payment)"),
        "title": N_("Disputa abierta: {{factura}} · {{monto}}"),
        "body": N_("{{cliente}} abrió una disputa por {{monto}} en la factura {{factura}}. Responde en Stripe antes de la fecha límite."),
    },
}

DEFAULT_PERMISSION = {
    "case.submitted": "cases.review",
    "case.approval_overdue": "cases.review",
    "installation.closed": "checklists.approve",
    "installation.visit_failed": "dispatch.manage",
    "claim.rejected": "billing.submit",
    "claim.paid": "billing.submit",
    "permit.expiring": "permits.manage",
    "expense.submitted": "expenses.approve",
    "payable.pending_approval": "payables.approve",
    "payable.paid_now": "payables.approve",
    "supplier.bank_changed": "payables.approve",
    "supplier.document_expiring": "suppliers.manage",
    "warehouse.release_pending": "warehouse.approve_release",
    "warehouse.stock_low": "warehouse.manage",
    "warehouse.count_due": "warehouse.manage",
    "quote.customer_accepted": "quotes.manage",
    "quote.customer_rejected": "quotes.manage",
    "payment.received": "invoices.record_payment",
    "payment.failed": "invoices.record_payment",
    "payment.disputed": "invoices.record_payment",
}


def default_text(code: str, channel: str) -> tuple[str, str]:
    """(asunto o título, cuerpo) de fábrica en el idioma activo (`use_locale`).
    El SMS va corto: solo el título."""
    n = NOTICES[code]
    if channel == "sms":
        return "", t(n["title"])
    return t(n["title"]), t(n["body"])
