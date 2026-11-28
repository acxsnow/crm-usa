# Plan: toda la app en inglés con opción de español

Preparado el 28 de noviembre de 2026 por Mateo Mazo (plan del líder técnico, aprobado por Mateo). Para José Javier Miranda y Mateo Mazo.

## Decisiones aprobadas

- **Todo en inglés por defecto**: pantallas, mensajes de error, correos, SMS, PDF, páginas públicas y formularios de los programas.
- **Selector de idioma English / Español** en el menú de usuario, en la barra del celular y en el login. La preferencia se guarda en la cuenta (`users.language`, por defecto `en`) y vale en celular y computador. José, Mariana y Mateo eligen español; el resto de usuarios queda en inglés.
- **Usuarios existentes**: todos pasan a inglés (la migración pone `en`). Quien quiera español lo cambia en el selector.
- **Cliente final** (correos, SMS, acta de instalación, firma, cotización, pago, aviso de privacidad, baja de correos): **siempre en inglés por defecto**. Queda el campo opcional `customers.preferred_language` por si se necesita, pero no es obligatorio usarlo.
- **T&C de los 7 programas y aviso de privacidad**: validar si cada programa tiene texto oficial en inglés y usarlo; si no, traducción cuidada (no automática sin revisar) con el glosario. El cliente firma el texto que ve, así que se guarda el idioma firmado (`terms_language` y `data_consents.document_language` ya existen).
- **Terminología**: la que usa el equipo, que viene de CompanyCam y Housecall Pro (ver glosario).
- **Trabajo en paralelo**: se reparten los módulos entre José y Mateo; no se congela el repositorio (salvo F1, unas horas).

## Alcance medido (28 nov 2026)

| Parte | Textos en español | Archivos |
|---|---|---|
| Frontend (`frontend/src`) | ~1.730 únicos (2.035 apariciones), 298 `aria-label`/`title`/`placeholder`/`alt`, 68 `toast` | 122 |
| Backend (`backend/app`) | ~1.260 únicos; 776 `raise` de error de dominio (133 con f-string) y 20 diccionarios de etiquetas | 115 |
| Correos y avisos | 5 plantillas (`notifications/email.py:94`) y 105 textos en `notifications/catalog.py` | — |
| PDF | Acta en español (`field_ops/pdf.py`); factura ya en inglés (`billing/pdf.py`); nómina en español (`attendance/reports.py`) | — |
| Programas | 54 campos, 77 opciones, 8 secciones, 7 T&C (`programs/templates.py`) | — |
| Pruebas que comparan texto en español | 95 | 98 |

Además: 54 archivos fijan el formato a mano (`es-CO`, `es-US`, `en-US`); `vite.config.ts` e `index.html` dicen `lang="es"`.

## Decisiones técnicas

1. **Frontend con `i18next` + `react-i18next`.** Un JSON por módulo y por idioma en `src/locales/{en,es}/<modulo>.json`; `en` es la fuente. Claves tipadas (`src/types/i18next.d.ts`) para que una clave que no existe rompa `tsc -b`. Las traducciones van dentro del JS (sin cargarlas por red: señal débil en los parques).
2. **El backend traduce lo suyo.** Módulo `app/shared/i18n.py` con `t(msgid, **params)`, `N_()` y `use_locale(lang)`; catálogo `app/locales/en.json` {español: inglés}. El español sigue siendo el msgid, así que los `raise` casi no cambian; los 133 f-strings pasan a plantilla con `params=`. `DomainError` guarda `message` (español, para logs y pruebas) y el manejador (`shared/error_handlers.py:126`) devuelve `t(...)` en el idioma de la petición. El `code` no cambia. El código solo no sirve de clave porque un mismo código tiene varios textos.
3. **De dónde sale el idioma:** tarea en segundo plano o correo → `use_locale(destinatario.language)`; petición web → `Accept-Language` (axios lo manda siempre con el idioma activo); si no hay → `DEFAULT_LANGUAGE="en"`.
4. **Migración `0057_idioma.py`**: `users.language` (`en` por defecto), `customers.preferred_language` (`en`), `notification_templates.language` con la restricción única (org, event, channel, language). Si alguien sube antes otra 0057, quien integre segundo renumera.
5. **`PATCH /auth/me`** acepta `language`; `CurrentUserResponse` lo devuelve. Administración también lo puede cambiar desde Usuarios.
6. **Datos ya guardados**: no se reescriben ni se tocan versiones publicadas. Si el texto guardado es igual al de fábrica (por `key`, `code` o `value`), se muestra traducido; si alguien lo personalizó, se muestra tal cual. Para personalizados, columna `translations` (F5).
7. **Formatos**: un solo `src/lib/format.ts` (dinero, fecha, fecha y hora, número) según el idioma: `en-US` o `es-US`, siempre USD, fechas con mes en letras («Nov 28, 2026»).
8. **Cantidades**: hoy `Number(v.replace(",", "."))` lee «1,000» como 1 (`WarehouseReceiptsPage.tsx:42`, `WarehouseCountsPage.tsx:18`, `StockMoveForm.tsx:10`). Corregir: leer según el idioma o rechazar la coma.
9. **PWA**: `vite.config.ts` e `index.html` con `lang="en"` y descripción en inglés.

## Glosario (inglés de EE. UU.)

Elegido con el vocabulario de CompanyCam (API v2: *projects*, *photos*, *documents*, *checklists*, *labels*) y Housecall Pro (*customers*, *jobs*, *estimates*, *invoices*, *dispatch*, *price book*), que es lo que el equipo ya usa.

| Español | Inglés |
|---|---|
| Expediente | Project |
| Obra | Job |
| Etapa | Stage |
| Nuevo prospecto | New lead |
| Sin contacto / No interesado / No califica | No contact / Not interested / Not eligible |
| Pendiente de aprobación / Aprobado / Rechazado | Pending approval / Approved / Rejected |
| En espera | On hold |
| Devolver al vendedor | Send back for corrections |
| Someter al programa | Submit to program |
| Código de aprobación | Approval code |
| Programa de incentivos | Incentive program |
| Incentivo | Rebate |
| Cobro al programa | Rebate claim |
| Cobro en línea | Online payment |
| Cotización | Estimate |
| Factura | Invoice |
| Pagado / Cerrado | Paid / Closed |
| Permiso / radicado / en trámite / aprobado / cerrado | Permit / Filed / In process / Approved / Finaled |
| Inspección / inspección eléctrica | Inspection / Electrical inspection |
| Acta de instalación | Completion certificate |
| Evidencias | Job photos |
| Visita / visita fallida | Site visit / Failed visit |
| Vendedor | Sales rep |
| Técnico | Technician |
| Administración (rol) | Office staff |
| Administrador / Contabilidad / Gerencia | Administrator / Accounting / Management |
| Cliente / Propietario | Customer / Homeowner |
| Casa móvil / parque | Mobile home / mobile home park |
| Despacho / Agenda | Dispatch / Schedule |
| Bodega / Existencias / Artículo | Warehouse / Stock on hand / Item |
| Lista de materiales | Material kit |
| Catálogo de precios | Price book |
| Salida de bodega | Material release |
| Recepción de compras | Purchase receiving |
| Conteo / Traslado / Ajuste | Stock count / Transfer / Adjustment |
| Costo de la obra / Rentabilidad | Job costing / Profitability |
| Proveedor | Vendor |
| Cuentas por pagar | Bills (accounts payable) |
| Gasto | Expense |
| Banca / Conciliación | Banking / Reconciliation |
| Asiento / Plan de cuentas | Journal entry / Chart of accounts |
| Turno / Iniciar turno / Terminar turno | Shift / Clock in / Clock out |
| Malla de turnos | Shift schedule |
| Novedad | Attendance exception |
| Horas extras / Nómina | Overtime / Payroll |
| Zona | Territory |
| Campaña / Darse de baja | Campaign / Unsubscribe |
| Firma / T&C | Signature / Terms & Conditions |
| Autorización de datos | Data consent |
| Etiqueta (CompanyCam) | Label |
| Bomba de calor / Manejadora | Heat pump / Air handler |
| Calentador de agua / Cocina de inducción | Water heater / Induction range |
| Subpanel / pedestal | Subpanel / meter pedestal |
| Organización | Company |

## Reparto de módulos

Cada uno pasa sus módulos completos: pantallas (F2), errores y catálogos del backend (F3) y pruebas. Antes de empezar un módulo, su dueño integra a `main` lo pendiente de ese módulo y avisa al otro; lo termina e integra el mismo día.

| José Javier Miranda | Mateo Mazo |
|---|---|
| `sales` y `cases` (expediente, formulario, revisión, tablero) | **F1 completa (base, selector, menú, formatos, migración 0057)** |
| `crm` (clientes) | `field-ops` (obras, despacho, permisos, acta, inspecciones) |
| `programs` (editor de versiones) y **F5** (formularios y T&C de los programas) | `attendance` (turnos, malla, novedades, nómina) |
| `users`, `roles`, `auth` (incluye login y recuperar clave) | `billing` (cotizaciones, facturas, cobros) y `payments` |
| `warehouse` (bodega, salidas, recepción, conteos) | `finance` y `accounting` |
| `map`, `search`, `audit`, `review` | `notifications` (campañas, plantillas) y **F4** (correos, SMS, acta en PDF, aviso de privacidad, páginas públicas) |
| CompanyCam (`imports`) | Despliegue en Render |

## Fases

**F1. Base técnica (Mateo, primero y sola; unas horas sin cambios en paralelo en los archivos compartidos).**
1. Instalar `i18next` y `react-i18next`; `src/i18n.ts` (detección: usuario → `localStorage` → navegador → `en`); `src/locales/{en,es}/common.json`; tipos; `<html lang>` al día.
2. `lib/apiClient.ts`: interceptor que manda `Accept-Language`.
3. `components/LanguageSwitcher.tsx` en `DashboardLayout.tsx` (menú de usuario y barra del celular; solo líneas nuevas), `LoginPage.tsx` y páginas públicas.
4. `AuthContext.tsx` aplica `user.language` al recibir `/auth/me`.
5. `config/navigation.ts` con `labelKey`; `MobileTabBar.tsx`, `DashboardHome.tsx` y `components/*`.
6. `lib/format.ts`.
7. `vite.config.ts` e `index.html` en inglés.
8. Backend: migración 0057, `users.language`, `customers.preferred_language`, `PATCH /auth/me` y Usuarios aceptan `language`.
9. Backend: `app/shared/i18n.py`, ContextVar en `shared/request_context.py`, middleware en `app/main.py`, `app/locales/en.json`, `DEFAULT_LANGUAGE` en `core/config.py`.
10. `scripts/i18n-check.mjs` dentro de `npm run build`, con `i18n-pending.json` (carpetas aún sin pasar).

**F2. Pantallas por módulo (cada uno los suyos).** En cada carpeta: textos JSX, atributos, `toast` y mensajes de formulario a `t()`; `toLocale*` a `lib/format`; texto de respaldo de errores a `t("common:errors.saveFailed")`; inglés con el glosario y español revisado; sacar la carpeta de `i18n-pending.json`. Orden sugerido: campo primero (field-ops y attendance de Mateo; sales y cases de José).

**F3. Errores y catálogos del backend (cada uno los suyos).** f-strings a plantilla con `params=`; `N_()` en etiquetas (`cases/stages.py:43,98`, `shared/permissions.py:46,365`, `warehouse/catalogs.py`, `field_ops/catalogs.py`, `attendance/review.py`, `finance/profitability.py`…); traducir al armar la respuesta; quitar la copia de etapas en `features/cases/api.ts`; actualizar `docs/ERRORES.md`.

**F4. Lo que ve el cliente final (Mateo).** Correos y avisos bilingües con plantillas por idioma; SMS; línea y página de baja; acta en PDF; aviso de privacidad `notice(lang)` con `document_language` correcto; páginas públicas de firma, cotización y pago con selector EN | ES; Plaid según el usuario.

**F5. Programas y datos guardados (José).** Traducción al mostrar por `key`, `value` y `code` (54 campos, 77 opciones, pasos y fases); roles, permisos, módulos de permisos y plan de cuentas por código; T&C en inglés por programa (`ProgramTerms(language='en')`, búsqueda por idioma en `cases/intake.py:343`); migración 0058 con `translations` y su campo en `VersionEditorPage.tsx`.

## Pruebas

- **Build**: `i18n-check.mjs` exige las mismas claves en `en` y `es`, sin vacías y con las mismas variables; cero textos visibles fuera de `t()` y cero literales con tilde, ñ, ¿ o ¡ en las carpetas ya pasadas. Al final `i18n-pending.json` queda en `[]`.
- **Backend**: `tests/test_i18n_catalog.py` falla si un `raise` usa f-string, si un mensaje o `N_()` no está en `locales/en.json` o si cambian las variables; verifica `detail` en inglés con `Accept-Language: en`, en español con `es` y en inglés sin encabezado; correo, acta y aviso de privacidad en los dos idiomas.
- **Pruebas existentes** que comparan español: un fixture fija `DEFAULT_LANGUAGE="es"` en `tests/conftest.py` (solo líneas nuevas).
- **Pantalla**: `docs/pruebas QA JJ/ejecucion/tablas_comunes.py` corre en inglés y falla si encuentra español, en computador y a 390 px.

## Riesgos

- Conflictos de merge: se mitigan con el reparto por módulo e integrando el mismo día.
- Cantidades con coma («1,000» leído como 1): corregir en F1/F2 de bodega.
- Textos legales (T&C y aviso de privacidad): el cliente firma lo que ve; usar textos oficiales o traducción revisada.
- Lo ya guardado (avisos ya enviados, textos escritos por usuarios) se queda en el idioma en que se escribió.
- Celular: revisar el largo de los textos a 390 px y que el service worker no muestre una versión vieja tras cada fase.

## Regla nueva para el código

Todo texto visible nuevo va con `t()` (frontend) o `N_()`/`t()` (backend) y tiene su traducción en `en` y en `es`. El chequeo del build lo hace cumplir en las carpetas ya pasadas.
