# Plan: integración con QuickBooks Online

Preparado el 30 de noviembre de 2026 por Mateo Mazo. Estado: **plan, sin ejecutar**. Para José Javier Miranda y Mateo Mazo.

## Decisión del cliente (30 nov 2026)

- El jefe **sigue usando QuickBooks Online**: ahí entran las tarjetas, los bancos y todos los movimientos. Ya no se reemplaza QuickBooks; el CRM se integra con él, como lo hacía Housecall Pro (trabajos y facturación relacionados en QuickBooks).
- Se sincroniza **todo lo de QuickBooks**: lo que nace en el CRM va a QuickBooks y lo que nace en QuickBooks se ve en el CRM.
- Se **apaga la contabilidad propia del CRM** (`app/modules/accounting/`) y la **Banca con Plaid** (`payments/bankfeed.py`): QuickBooks es la única fuente de la contabilidad, los bancos y las tarjetas.

Esto cambia la premisa vigente de «reemplazar QuickBooks»: actualizar `CLAUDE.md` y el apartado «Housecall Pro: qué ya cubrimos y qué no» del artefacto.

## Quién manda en cada dato

| Dato | Nace en | Va hacia | Entidad de QuickBooks |
|---|---|---|---|
| Cliente | CRM | QuickBooks | `Customer` |
| Expediente / obra | CRM | QuickBooks | `Customer` hijo (sub-customer o Project de QBO) para relacionar facturas y costos con el trabajo |
| Artículo / catálogo de precios | CRM (bodega) | QuickBooks | `Item` |
| Cotización | CRM | QuickBooks | `Estimate` |
| Factura de trabajo particular y cobro al programa | CRM | QuickBooks | `Invoice` |
| Pago recibido en el CRM (Stripe, enlace de pago, manual) | CRM | QuickBooks | `Payment` |
| Pago registrado directo en QuickBooks | QuickBooks | CRM | `Payment` (marca la factura como pagada en el CRM) |
| Proveedor | QuickBooks | CRM | `Vendor` |
| Factura de proveedor | QuickBooks | CRM | `Bill`, `BillPayment` |
| Gastos con tarjeta y movimientos de banco | QuickBooks | CRM (solo lectura) | `Purchase`, `Deposit`, `Transfer` |
| Plan de cuentas | QuickBooks | CRM (solo lectura) | `Account` |

Regla: cada dato tiene un solo dueño. El CRM no edita en QuickBooks lo que nace en QuickBooks ni al revés; lo que llega del otro lado es de solo lectura.

Los costos de una obra que vienen de QuickBooks (gastos y facturas de proveedor con el cliente/obra asignado) alimentan la rentabilidad de la obra en el CRM (`finance/profitability.py`, `warehouse/costing.py`).

## Cómo se conecta

- **API oficial de Intuit (QuickBooks Online Accounting API)** con OAuth 2.0. Administrador del CRM toca «Conectar QuickBooks», entra con su usuario de Intuit y autoriza. El CRM guarda el `realmId` y los tokens cifrados (como `PAYMENTS_ENCRYPTION_KEY`), nunca la clave.
- Token de acceso de 1 hora y de renovación rotativo (~100 días): renovación automática; si se vence, aviso a Administración para reconectar.
- **Del CRM a QuickBooks**: cola de Celery por documento (crear/actualizar al guardar), con reintentos y `requestid` para no duplicar, y `SyncToken` para actualizar.
- **De QuickBooks al CRM**: webhooks de Intuit (aviso de cambio) más consulta periódica de cambios (Change Data Capture) cada 15 minutos como respaldo.
- Límite de Intuit: unos 500 pedidos por minuto por empresa; la cola los dosifica.
- Desarrollo contra una **empresa de prueba (sandbox)** de Intuit; para producción, Intuit exige registrar la app y pasar su revisión (cuestionario de seguridad): **tarda días o semanas, empezar el trámite al inicio**.

## Fases

**Q0. Trámites (en paralelo, empieza ya).** Crear la cuenta de desarrollador de Intuit y la app; sandbox; iniciar la revisión de producción; el jefe confirma que es QuickBooks Online y quién tiene usuario administrador.

**Q1. Conexión y base.** Módulo nuevo `app/modules/quickbooks/` (cliente HTTP, OAuth, cifrado de tokens, tabla `qbo_connections`, tabla `qbo_links` que une cada registro del CRM con su id en QuickBooks, registro de sincronización con errores y reintentos). Pantalla «QuickBooks» en Configuración: conectar, estado, última sincronización, errores y «reintentar». Permiso nuevo `quickbooks.manage`.

**Q2. Del CRM a QuickBooks.** Clientes y expedientes (sub-customer/Project), artículos, cotizaciones, facturas (particular y cobros a programas, con el impuesto según QuickBooks) y pagos. Mapeo de cuentas de ingreso, impuesto y depósito elegido una vez en la pantalla de conexión. Carga inicial de lo que ya existe en el CRM (incluidos los 1008 expedientes de CompanyCam, solo los que tengan factura o cliente activo, a decidir).

**Q3. De QuickBooks al CRM.** Proveedores, facturas de proveedor y sus pagos, gastos con tarjeta, movimientos de banco y plan de cuentas, en solo lectura; pagos hechos en QuickBooks marcan la factura del CRM como pagada; costos con obra asignada entran a la rentabilidad.

**Q4. Apagar lo propio.** Ocultar del menú y desactivar contabilidad (`accounting/`) y Banca con Plaid (`payments/bankfeed.py`); dejar el código detrás de una configuración por si se vuelve a necesitar; Proveedores y Cuentas por pagar del CRM pasan a ser vista de lo que viene de QuickBooks. Migración que no borra datos.

**Q5. Pruebas y salida.** Pruebas con respuestas simuladas de la API (como `test_companycam_client.py`), prueba de punta a punta contra el sandbox, piloto con el jefe en producción con pocos registros, y luego activar.

## Preguntas abiertas para el cliente

1. ¿En QuickBooks usan **Projects** o sub-customers para los trabajos? Así quedaban relacionados con Housecall Pro.
2. ¿Qué cuentas de ingreso usan para trabajo particular y para incentivos de programas, y cómo manejan el impuesto de venta?
3. ¿La carga inicial lleva todo el historial del CRM o solo desde una fecha?
4. ¿Siguen cobrando con Stripe desde el CRM, o con QuickBooks Payments?

## Riesgos

- Revisión de Intuit para producción: puede demorar la salida; empezar Q0 ya.
- Duplicados con lo que Housecall Pro ya dejó en QuickBooks (clientes y artículos con el mismo nombre): cruzar por nombre/correo/teléfono antes de crear, con informe de dudosos, como en CompanyCam.
- Dos sistemas: si alguien edita en QuickBooks un documento que nace en el CRM, el CRM no lo pisa pero queda distinto; el registro de sincronización lo muestra.
- Datos personales y financieros: tokens cifrados, permisos por rol y auditoría de cada sincronización.
