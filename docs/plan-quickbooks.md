# Plan: integración con QuickBooks Online

Preparado el 30 de noviembre de 2026 por Mateo Mazo. Estado: **ejecución iniciada (Q1, Q2 y recepción Q3)**. Q0 sigue pendiente de la cuenta/app de Intuit y sus credenciales; no se ha conectado ninguna empresa real. Para José Javier Miranda y Mateo Mazo.

El procedimiento para Mariana está en [`docs/manual-quickbooks-mariana.md`](manual-quickbooks-mariana.md). La URL pública del CRM para OAuth es `https://crm-usa-frontend-acxsnow.onrender.com/api/v1/quickbooks/callback`.

## Avance de ejecución (30 nov 2026)

- **Q0 — pendiente externo:** falta crear la app de Intuit, registrar la URL de retorno, obtener credenciales y comenzar la revisión de producción. Esto requiere acceso administrativo del cliente/Intuit y no se puede completar desde el repositorio.
- **Q1 — implementado en código:** módulo `app/modules/quickbooks/`, migraciones `0059`–`0066`, OAuth con estado de un solo uso, tokens cifrados, conexión por organización, enlaces CRM↔QBO, bitácora, permiso `quickbooks.manage`, estado/desconexión, webhook firmado, paginación y outbox persistente. La pantalla frontend de Configuración ya está en `/quickbooks`. La migración `0066` registra el permiso y lo concede a los roles existentes de Administrador, Administración y Contabilidad; la base de desarrollo está en `0066 (head)`. Falta configurar la app de Intuit.
- **Q2 — flujo CRM → QuickBooks implementado:** clientes, artículos, expedientes, cotizaciones, facturas y pagos se encolan automáticamente y usan `Customer`, `Item`, `Customer` hijo, `Estimate`, `Invoice` y `Payment`, con `SyncToken`, `Request-Id`, enlaces, bitácora, Celery y reintentos. El mapeo de cuentas de ingreso/gasto, impuesto, depósito y artículo de venta predeterminado se guarda por conexión y se aplica a los payloads; las líneas sin artículo usan `DescriptionOnly`. La carga inicial ya tiene vista previa y ejecución explícita mediante `/quickbooks/backfill`, incluyendo pagos; no se ejecuta sin que Administración elija entidades y rango.
- **Q3 — recepción y proyección implementadas en modo lectura:** los webhooks válidos de Intuit y el CDC periódico cada 15 minutos se convierten en trabajos `qbo_to_crm` deduplicados; un consumidor idempotente guarda proveedores, facturas de proveedor, pagos, gastos, depósitos, transferencias y cuentas en `qbo_remote_records`, visibles desde `/quickbooks` junto con la vista de cuentas por pagar. Los pagos QBO enlazados a una factura local ya la marcan como pagada y los `Bill`/`Purchase` con una obra QBO enlazada alimentan sus costos. Quedan los casos de costos sin `CustomerRef` y la validación punta a punta.
- **Q4 — contabilidad interna desactivada, banca conservada:** `ACCOUNTING_MODULE_ENABLED=false` oculta el menú de contabilidad y bloquea sus rutas API con 503, sin borrar datos ni código. `BANKFEEDS_MODULE_ENABLED=true` mantiene Plaid disponible hasta una decisión posterior.
- **Q5 — pruebas locales listas, salida externa pendiente:** las respuestas de la API están simuladas en `tests/test_quickbooks.py`; la suite completa pasa. Falta la prueba punta a punta contra Sandbox, el piloto con pocos registros en producción y la activación posterior.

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
