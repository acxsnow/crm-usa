# Términos de los módulos de José que no están en el glosario

Preparado el 28 de noviembre de 2026 por José Javier Miranda. Es un adelanto de la F2, la F3 y la F5 de
`docs/plan-ingles-espanol.md`. Cubre `sales`, `cases`, `crm`, `programs`, `users`, `roles`, `auth`, `warehouse`,
`map`, `search`, `audit`, `review` e `imports` (CompanyCam). La propuesta en inglés sigue el criterio del glosario:
el vocabulario de CompanyCam y Housecall Pro.

**Para revisar con Mateo:** una vez acordados, estos términos se suman a la tabla del glosario del plan.

## 1. Choque que hay que decidir primero

| Problema | Propuesta |
|---|---|
| El glosario dice Expediente = **Project** y Obra = **Job**, pero el menú y el backend llaman «Proyectos» a las obras (`/projects`, `projects.read_all`, `field_ops`). Si se traduce tal cual, «Projects» saldría dos veces con dos sentidos. | El menú «Proyectos» de Operación de campo pasa a **Jobs**. Los códigos internos (`projects.*`, `/projects`) no cambian: solo cambia la etiqueta. Como `field-ops` es de Mateo, lo acordamos antes de la F2. |
| «Permiso» se usa para dos cosas: el permiso municipal y el permiso de un rol. | Permiso municipal = **Permit**. Permiso de un rol = **Permission**. |
| «Cerrado» se usa como etapa del expediente y como estado del permiso. | Etapa = **Closed**. Permiso cerrado = **Finaled** (ya está en el glosario). |

## 2. Expediente y ventas (`cases`, `sales`, `review`)

| Español | Inglés |
|---|---|
| Listo para instalar | Ready to install |
| Instalado | Installed |
| Inspección pendiente / Inspección aprobada | Inspection pending / Inspection passed |
| En proceso de cobro | Billing in progress |
| Permiso en trámite (etapa) | Permit in process |
| En revisión | In review |
| Devuelto al vendedor | Sent back to sales rep |
| Listo para el programa | Ready to submit |
| Sometido al programa / En revisión del programa | Submitted to program / Under program review |
| Instalación agendada | Install scheduled |
| Factura pendiente | Invoice pending |
| Radicado al programa (cobro) | Claim submitted |
| Rechazado por el programa | Rejected by program |
| Tablero (de expedientes) | Pipeline (board) |
| Mi día | My day |
| Tocar una puerta / ¿Qué pasó en la puerta? | Knock a door / What happened at the door? |
| Abrió y sigue / No abrió / No le interesa | Answered – continue / No answer / Not interested |
| Orden sugerido del día | Suggested route for today |
| Por revisar / Por terminar | To review / To finish |
| Devueltos por Administración | Sent back by office |
| Guardar y seguir | Save and continue |
| Lo que respondió el cliente | Customer's answers |
| Términos y firma | Terms & signature |
| Programa principal / Programa adicional | Primary program / Additional program |
| Días hábiles esperando aprobación / Vencido | Business days waiting for approval / Overdue |
| Cerrar expediente / Cierre anticipado | Close project / Early close |
| Número de solicitud (`application_number`) | Application number |
| Motivo (rechazo, devolución) | Reason |
| Historial (de etapas) | Stage history |
| Decisión | Decision |
| Origen (filtro: CompanyCam / App) | Source |

## 3. Formulario de los programas (`programs`, F5)

Son los textos de fábrica de `programs/templates.py`. Se muestran traducidos por `key`/`value` mientras nadie los
personalice.

| Español | Inglés |
|---|---|
| Configuración de programas | Program setup |
| Versión / Publicar versión / Borrador | Version / Publish version / Draft |
| Catálogo de campos | Field library |
| Fase / Paso / Campo | Phase / Step / Field |
| Obligatorio / Opcional / Condicional | Required / Optional / Conditional |
| Vista previa | Preview |
| Mis programas y zonas | My programs and territories |
| Entidad que factura / Financiador | Billing entity / Funding source |
| Nombre frente al cliente | Customer-facing name |
| Vivienda / Hogar (secciones) | Home / Household |
| Tipo de vivienda: Casa / Casa móvil / Multifamiliar / Dúplex | Single-family home / Mobile home / Multifamily / Duplex |
| Número de unidad o espacio | Unit or space number |
| ¿Es propietario de la vivienda? | Do you own the home? |
| Miembros del hogar | Household members |
| Nivel de educación (opciones) | Education level: Elementary/Middle school · High school · Technical/Associate degree · Bachelor's degree · Graduate degree · Prefer not to answer |
| Discapacidad o condición médica crónica | Disability or chronic medical condition |
| Gas natural / Gas LP o propano / No tienen gas | Natural gas / LP gas or propane / No gas |
| Elegibilidad / Programas de beneficio del hogar | Eligibility / Household assistance programs |
| Documento que demuestra el beneficio | Proof of benefit |
| Declaración de impuestos / Talones de cheque | Tax return / Pay stubs |
| Auditoría técnica | Technical survey |
| Amperaje del panel eléctrico | Electrical panel amperage |
| Climatización existente: Ninguna / Mini split / Central / Ventana o portátil | Existing HVAC: None / Mini split / Central / Window or portable |
| Calefacción: Furnace de gas / eléctrico / Calentador de pared o portátil | Heating: Gas furnace / Electric furnace / Wall or space heater |
| Viabilidad eléctrica: Adecuada / Requiere adecuación / No viable | Electrical viability: Adequate / Needs upgrade / Not viable |
| Triturador de basura / Ventiladores / Extractores / Lavaplatos | Garbage disposal / Fans / Exhaust fans / Dishwasher |
| Acceso, mascotas, estacionamiento… | Access, pets, parking, and special conditions |
| Factura reciente de electricidad | Recent electric bill |
| Título o decal de la casa móvil | Mobile home title or decal |
| Uso interno / Resultado preliminar: Completo / Pendiente de algo | Internal use / Preliminary result: Complete / Something pending |
| Observaciones internas | Internal notes |

## 4. Clientes (`crm`)

| Español | Inglés |
|---|---|
| Directorio de clientes | Customer list |
| Contactos del cliente | Customer contacts |
| Actividades | Activities |
| Teléfono principal / Nombre legal | Main phone / Legal name |
| Hora conveniente: Mañana / Tarde / Cualquier hora | Best time to call: Morning / Afternoon / Anytime |
| Constancia de la autorización | Consent record |

## 5. Usuarios, roles y acceso (`users`, `roles`, `auth`)

| Español | Inglés |
|---|---|
| Equipo (menú) / Usuarios | Team / Users |
| Invitar / Enlace de invitación / Generar enlace nuevo | Invite / Invitation link / Generate new link |
| Activa tu cuenta | Activate your account |
| Iniciar sesión / Cerrar sesión | Sign in / Sign out |
| ¿Olvidaste tu contraseña? / Nueva contraseña | Forgot your password? / New password |
| Mi perfil | My profile |
| Activo / Inactivo / Desactivar | Active / Inactive / Deactivate |
| Roles y permisos | Roles & permissions |
| Rol del sistema / Rol personalizado | Built-in role / Custom role |
| Supervisor (bodega) | Warehouse supervisor |
| Ver los propios / Ver todos | View own / View all |

## 6. Bodega (`warehouse`)

| Español | Inglés |
|---|---|
| Artículos de bodega / SKU / Con serial | Items / SKU / Serialized |
| Existencias de bodega / Disponible | Stock on hand / Available |
| Camioneta (ubicación) | Truck |
| Listas predefinidas | Material kits |
| Salidas de bodega | Material releases |
| Borrador / Por autorizar / Autorizada / Rechazada / Entregada / Anulada | Draft / Pending approval / Approved / Rejected / Delivered / Voided |
| Lista predefinida / A mano (origen de la línea) | From kit / Manual |
| Movimientos: Entrada / Salida / Devolución / Traslado / Ajuste | Stock movements: Receipt / Issue / Return / Transfer / Adjustment |
| Seriales: En bodega / Entregado a la obra / Instalado | Serial numbers: In stock / Delivered to job / Installed |
| Recepción: Pendiente por llegar / Recibida completa / Cerrada con faltante | Receiving: Awaiting delivery / Fully received / Closed short |
| Faltante | Shortage |
| Costo promedio ponderado | Weighted average cost |
| Conteo inicial / Planilla de conteo / Diferencia | Opening count / Count sheet / Variance |
| Motivos del ajuste: Conteo físico / Dañado o vencido / Pérdida o robo / Sobrante encontrado / Entrada sin factura / Corrección de un error / Otro | Adjustment reasons: Physical count / Damaged or expired / Lost or stolen / Found / Received without invoice / Error correction / Other (explain in the note) |
| Compras sugeridas / Punto de reorden | Suggested purchases / Reorder point |
| Plantillas de costo / Porcentaje del precio / Monto fijo / Ganancia objetivo | Cost templates / Percent of price / Fixed amount / Target profit |
| Categorías del presupuesto: Material / Equipo / Mano de obra / Contratista / Permiso / Servicios / Representante / Consumibles | Material / Equipment / Labor / Subcontractor / Permit / Services / Sales commission / Consumables |
| Rebate / Particular / Ambos | Rebate / Private job / Both |
| Material menor / Herramienta | Small materials / Tools |
| Unidades: unidades, pies, metros, rollos, cajas, galones, libras, juegos, paquetes | each, ft, m, rolls, boxes, gal, lb, sets, packs |
| Categorías de artículo: Tubería y cobre, Eléctrico, Refrigerante, Ductos, Soportes y fijación, Consumibles, Equipos, Herramienta, Termostatos, Filtros, Ventilación (B-Vent), PVC y drenaje, Hierro negro y gas, Repuestos, Químicos y limpieza, Cintas y sellantes, Otro | Copper & line sets, Electrical, Refrigerant, Ductwork, Supports & fasteners, Consumables, Equipment, Tools, Thermostats, Filters, Venting (B-Vent), PVC & drain, Black iron & gas, Parts (motors, capacitors, igniters), Chemicals & cleaning, Tapes & sealants, Other |

## 7. Mapa, búsqueda, auditoría y CompanyCam (`map`, `search`, `audit`, `imports`)

| Español | Inglés |
|---|---|
| Mapa operativo / Obras sin ubicar | Operations map / Unmapped jobs |
| Ubicaciones guardadas | Saved locations |
| Buscar (global) / Sin resultados | Search / No results |
| Registro de auditoría / Antes / Después | Audit log / Before / After |
| Acción / Quién / Cuándo | Action / User / When |
| Importado de CompanyCam | Imported from CompanyCam |
| Fotos y documentos de CompanyCam / Notas de CompanyCam | CompanyCam photos & documents / CompanyCam notes |
| Etiquetas en CompanyCam (nota) | CompanyCam labels |
| Por asignar (programa o vendedor) | Unassigned |
| Descarga pendiente / con error | Download pending / failed |

## 8. Lo que no se traduce

- **Nombres de programas** y siglas de beneficios: TECH Clean California, LADWP, GoZero, HEERA, CARE, FERA, Medi-Cal,
  CalFresh, WIC, CalWORKS, SSI, LIHEAP, AHCCCS, SNAP, W-2, 1040.
- **Números de documento**: CC-…, SAL-…, REC-…
- **Códigos internos**: etapas, permisos y `code` de errores. Solo cambia la etiqueta.
