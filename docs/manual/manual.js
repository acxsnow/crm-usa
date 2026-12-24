// Manual de usuario de PAP.CRM (Delta HVAC): genera docs/Manual_Usuario_CRM_Delta_HVAC.docx.
// Las capturas anotadas y sus leyendas salen de img/ (las hace pantallas.py).
// Uso, desde docs/manual:  docker run --rm -v "<repo>/docs:/d" -w /d/manual node:20-slim \
//                            sh -c "npm install && node manual.js"
const fs = require("fs");
const path = require("path");
const {
  Document, Packer, Paragraph, TextRun, HeadingLevel, Table, TableRow, TableCell, WidthType,
  ShadingType, AlignmentType, LevelFormat, BorderStyle, Footer, PageNumber, PageBreak,
  TableOfContents, ImageRun,
} = require("docx");

const IMG = path.join(__dirname, "img");
const CAPTURAS = JSON.parse(fs.readFileSync(path.join(IMG, "capturas.json"), "utf8"));
let figura = 0;

// Ancho y alto en píxeles de un PNG (cabecera IHDR).
function medidas(buf) {
  return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) };
}

// Captura con su título y la lista de lo que señala cada número.
function fig(clave) {
  const dato = CAPTURAS[clave];
  const archivo = path.join(IMG, `${clave}.png`);
  if (!dato || !fs.existsSync(archivo)) return [];
  const buf = fs.readFileSync(archivo);
  const { w, h } = medidas(buf);
  const celular = w < 1000;                       // capturas de 390 px de ancho (×2)
  let ancho = celular ? 290 : 624;                // en puntos de 1/96": 624 = 6,5"
  let alto = Math.round(ancho * h / w);
  const maximo = 790;                             // que quepa en una hoja
  if (alto > maximo) { ancho = Math.round(ancho * maximo / alto); alto = maximo; }
  figura += 1;
  const titulo = new Paragraph({ spacing: { after: 100 }, keepNext: true,
    children: [new TextRun({ text: `Figura ${figura}. ${dato.titulo}`, font: FONT, size: 18, italics: true, color: GRIS })] });
  const leyenda = dato.leyenda.map((texto, i) => new Paragraph({ spacing: { after: 70, line: 270 },
    indent: { left: 360, hanging: 360 },
    children: [new TextRun({ text: `${i + 1}  `, font: FONT, size: 20, bold: true, color: ROJO }),
      new TextRun({ text: texto, font: FONT, size: 20 })] }));
  if (celular) {
    // Celular: imagen a la izquierda y la leyenda al lado; cabe en una hoja.
    const tope = 600;
    let a = 250, b = Math.round(250 * h / w);
    if (b > tope) { a = Math.round(a * tope / b); b = tope; }
    const sinBorde = { style: BorderStyle.NONE, size: 0, color: "FFFFFF" };
    const bordesNo = { top: sinBorde, bottom: sinBorde, left: sinBorde, right: sinBorde };
    return [
      new Table({ width: { size: W, type: WidthType.DXA }, columnWidths: [4000, 5360], rows: [new TableRow({ cantSplit: true, children: [
        new TableCell({ borders: bordesNo, width: { size: 4000, type: WidthType.DXA },
          children: [new Paragraph({ alignment: AlignmentType.CENTER, children: [new ImageRun({ type: "png", data: buf,
            transformation: { width: a, height: b }, altText: { title: dato.titulo, description: dato.titulo, name: clave } })] })] }),
        new TableCell({ borders: bordesNo, width: { size: 5360, type: WidthType.DXA }, margins: { left: 200, top: 300 },
          children: [titulo, ...leyenda] }),
      ] })] }),
      new Paragraph({ spacing: { after: 120 }, children: [] }),
    ];
  }
  return [
    new Paragraph({ alignment: AlignmentType.CENTER, spacing: { before: 160, after: 60 }, keepNext: true,
      children: [new ImageRun({ type: "png", data: buf, transformation: { width: ancho, height: alto },
        altText: { title: dato.titulo, description: dato.titulo, name: clave } })] }),
    new Paragraph({ alignment: AlignmentType.CENTER, spacing: { after: 100 }, keepNext: true,
      children: [new TextRun({ text: `Figura ${figura}. ${dato.titulo}`, font: FONT, size: 18, italics: true, color: GRIS })] }),
    ...dato.leyenda.map((texto, i) => new Paragraph({ spacing: { after: 50, line: 270 }, indent: { left: 360, hanging: 360 },
      keepNext: i < dato.leyenda.length - 1,
      children: [new TextRun({ text: `${i + 1}  `, font: FONT, size: 20, bold: true, color: ROJO }),
        new TextRun({ text: texto, font: FONT, size: 20 })] })),
    new Paragraph({ spacing: { after: 120 }, children: [] }),
  ];
}

const FONT = "Arial";
const ROJO = "B5222D";
const GRIS = "5A5A5A";
const W = 9360;

// **negrita** dentro del texto.
function runs(texto, base = {}) {
  return texto.split(/(\*\*[^*]+\*\*)/).filter(Boolean).map((x) =>
    x.startsWith("**") ? new TextRun({ text: x.slice(2, -2), font: FONT, size: 21, bold: true, ...base })
      : new TextRun({ text: x, font: FONT, size: 21, ...base }));
}
const p = (t, after = 110) => new Paragraph({ spacing: { after, line: 285 }, children: runs(t) });
const h1 = (t) => new Paragraph({ heading: HeadingLevel.HEADING_1, spacing: { before: 300, after: 140 }, keepNext: true,
  children: [new TextRun({ text: t, font: FONT, size: 30, bold: true, color: ROJO })] });
const h2 = (t) => new Paragraph({ heading: HeadingLevel.HEADING_2, spacing: { before: 200, after: 90 }, keepNext: true,
  children: [new TextRun({ text: t, font: FONT, size: 24, bold: true })] });
const h3 = (t) => new Paragraph({ heading: HeadingLevel.HEADING_3, spacing: { before: 140, after: 60 }, keepNext: true,
  children: [new TextRun({ text: t, font: FONT, size: 22, bold: true, color: "333333" })] });
const li = (t, level = 0) => new Paragraph({ numbering: { reference: "v", level }, spacing: { after: 60, line: 275 }, children: runs(t) });
const n = (t, ref) => new Paragraph({ numbering: { reference: ref, level: 0 }, spacing: { after: 60, line: 275 }, children: runs(t) });
const nota = (t) => new Paragraph({ spacing: { before: 100, after: 140 },
  shading: { type: ShadingType.CLEAR, color: "auto", fill: "F7F3EC" },
  border: { left: { style: BorderStyle.SINGLE, size: 18, color: ROJO, space: 8 } }, children: runs(t, { size: 20 }) });

const borde = { style: BorderStyle.SINGLE, size: 4, color: "D5D0C8" };
const bordes = { top: borde, bottom: borde, left: borde, right: borde };
function tabla(cab, filas, anchos) {
  const celda = (texto, w, esCab) => new TableCell({
    borders: bordes, width: { size: w, type: WidthType.DXA },
    shading: esCab ? { type: ShadingType.CLEAR, color: "auto", fill: "F2EEE8" } : undefined,
    margins: { top: 70, bottom: 70, left: 110, right: 110 },
    children: [new Paragraph({ children: esCab ? [new TextRun({ text: texto, font: FONT, size: 19, bold: true })] : runs(texto, { size: 19 }) })],
  });
  return new Table({ width: { size: W, type: WidthType.DXA }, columnWidths: anchos, rows: [
    new TableRow({ tableHeader: true, children: cab.map((c, i) => celda(c, anchos[i], true)) }),
    ...filas.map((f) => new TableRow({ children: f.map((c, i) => celda(c, anchos[i], false)) })),
  ] });
}
const esp = () => new Paragraph({ spacing: { after: 80 }, children: [] });

// Listas numeradas independientes (cada una reinicia en 1).
const LISTAS = ["l1", "l2", "l3", "l4", "l5", "l6", "l7", "l8", "l9", "l10", "l11", "l12", "l13", "l14", "l15"];

const c = [];
const add = (...xs) => c.push(...xs);

// --- Portada --------------------------------------------------------------------
add(
  new Paragraph({ spacing: { before: 1800, after: 120 }, children: [new TextRun({ text: "PAP.CRM · Delta HVAC", font: FONT, size: 28, color: ROJO, bold: true })] }),
  new Paragraph({ spacing: { after: 120 }, children: [new TextRun({ text: "Manual de usuario", font: FONT, size: 56, bold: true })] }),
  new Paragraph({ spacing: { after: 400 }, children: [new TextRun({ text: "Venta puerta a puerta, revisión, instalación, cobro y finanzas", font: FONT, size: 26, color: GRIS })] }),
  p("**Versión:** 24 de octubre de 2026 · ambiente de pruebas"),
  p("Este manual describe la aplicación tal como funciona hoy. Si una pantalla no se ve como aquí se describe, repórtelo (sección 15)."),
  p("Las capturas son de la aplicación real con datos de demostración. Los números rojos señalan cada parte de la pantalla; debajo de cada imagen dice qué es cada número."),
  new Paragraph({ children: [new PageBreak()] }),
  new TableOfContents("Contenido", { hyperlink: true, headingStyleRange: "1-2" }),
  new Paragraph({ children: [new PageBreak()] }),
);

// --- 1 ---------------------------------------------------------------------------
add(
  h1("1. Cómo usar este manual"),
  p("La plataforma lleva cada venta desde que el vendedor toca la puerta hasta que el programa paga la instalación. Todo gira alrededor del **expediente**: nace en la puerta y pasa de rol en rol (vendedor, Administración, técnico, Contabilidad) hasta quedar pagado y cerrado."),
  p("Las secciones 2 a 4 son para todos. Después hay una sección por rol: lea la suya. La sección 12 explica la bodega y la 13 es una guía para probar la plataforma de punta a punta."),
);

// --- 2 ---------------------------------------------------------------------------
add(
  h1("2. Entrar a la plataforma"),
  h2("2.1 Ingreso"),
  n("Abra el navegador en la dirección de la plataforma (en pruebas: http://localhost:5173, o la IP del computador desde un celular en la misma red).", "l1"),
  n("Escriba su correo y su contraseña. El **ojo** al lado de la contraseña la muestra u oculta.", "l1"),
  ...fig("login"),
  n("Toque **Entrar**. Desde el 25 de octubre el ingreso, la invitación y el cambio de contraseña también están en español.", "l1"),
  h2("2.2 Olvidé mi contraseña"),
  p("En el ingreso, **¿Olvidaste tu contraseña?** envía un enlace al correo. Sirve una sola vez y vence en 60 minutos. Se pueden pedir hasta 3 por hora."),
  h2("2.3 Invitación"),
  p("Los usuarios nuevos los invita el Administrador desde **Equipo**. Llega un correo con un enlace para crear la contraseña, válido por 72 horas."),
  h2("2.4 Sesión y seguridad"),
  li("La sesión dura hasta 14 días en el mismo navegador. Al salir con **Salir** se cierra."),
  li("Después de varios intentos fallidos el ingreso se bloquea por 15 minutos, aunque la contraseña esté bien. La pantalla lo dice («Demasiados intentos de ingreso. Espera 15 minutos…»): no sirve seguir probando claves; se espera o se usa **¿Olvidaste tu contraseña?**. Los intentos fallidos y los bloqueos quedan en la auditoría."),
  li("Si se pierde la señal, la aplicación no lo saca: espera a que vuelva."),
  li("**Mi perfil** (en el menú, junto a **Salir**): cada uno corrige su propio nombre y elige el idioma (sección 4.3). El correo y el rol los cambia el Administrador en **Equipo**."),
  h2("2.5 Usuarios de prueba"),
  p("Todos con la contraseña **ChangeMe123!** (cambiarla antes de usar datos reales):"),
  tabla(["Rol", "Usuario"], [
    ["Administrador", "admin@demo-org.com"], ["Vendedor", "vendedor@demo-org.com"],
    ["Administración", "administracion@demo-org.com"], ["Técnico", "tecnico@demo-org.com"],
    ["Contabilidad", "contabilidad@demo-org.com"], ["Gerencia", "gerencia@demo-org.com"],
  ], [3000, 6360]),
  esp(),
  p("Para tener dos roles abiertos a la vez use una ventana de incógnito: en la misma ventana, entrar con otro usuario cierra la sesión anterior."),
);

// --- 3 ---------------------------------------------------------------------------
add(
  h1("3. Roles y menú"),
  p("Cada persona ve **solo lo que su rol le permite**. Si alguien no ve una opción del menú, es porque su rol no la incluye, no es un error. Si escribe a mano la dirección de una pantalla sin permiso (o una que no existe), la aplicación lo lleva al Inicio."),
  tabla(["Rol", "Qué hace"], [
    ["Vendedor", "Toca puertas, llena el formulario del programa con el cliente, toma la firma y envía el expediente a revisión. Ve solo sus expedientes."],
    ["Administración", "Revisa documentos y decide los expedientes; sube los documentos del permiso, asigna técnico y fecha, confirma el acta, agenda la inspección y crea los cobros. Trabaja desde «Por revisar». Lleva la bodega: catálogo, conteos, autoriza y entrega las salidas, y arma el presupuesto de la obra."],
    ["Técnico", "Ve su agenda y las órdenes asignadas a él; llena el acta de instalación, registra equipos, toma las firmas y cierra la instalación. Registra sus gastos de campo, pide material a la bodega y llena el diario de la obra."],
    ["Contabilidad", "Configura tarifas y zonas de cobro, radica cobros, registra pagos del programa, factura el trabajo particular, revisa gastos, lleva proveedores y pagos, concilia y ve la rentabilidad."],
    ["Gerencia", "Consulta la operación, aprueba facturas de proveedor y ajustes, ve reportes, rentabilidad y el monitor de técnicos."],
    ["Administrador", "Todo lo anterior, más equipo, roles y permisos, auditoría y configuración de programas."],
  ], [2000, 7360]),
  esp(),
  h2("3.1 El menú"),
  tabla(["Sección", "Entrada", "Para qué"], [
    ["—", "Inicio", "Resumen del día y actividad reciente"],
    ["Operación comercial", "Clientes", "Directorio de clientes y su ficha"],
    ["", "Mi día", "Vendedor: programas, zonas y pendientes; botón «+ Tocar una puerta»"],
    ["", "Campañas", "Campañas de SMS y correo a clientes con permiso"],
    ["", "Expedientes", "Tablero de expedientes por fase"],
    ["", "Por revisar", "Bandeja de Administración: Documentos, Actas por confirmar, Inspección municipal y Cobros por crear"],
    ["Operación de campo", "Proyectos", "Una instalación por expediente aprobado"],
    ["", "Monitor de técnicos", "Si cada técnico está conectado y cuántas órdenes tiene"],
    ["", "Agenda", "Instalaciones pendientes e historial"],
    ["", "Calendario de obras", "Quién estuvo en cada obra y qué se hizo cada día"],
    ["", "Checklists de instalación", "Plantillas del checklist por programa"],
    ["", "Permisos e inspecciones", "Vista general de permisos municipales e inspecciones"],
    ["Turnos y asistencia", "Mi turno", "Iniciar y finalizar el turno, pausas, en camino, llegué y novedades"],
    ["", "Malla de turnos", "Programar turnos por persona y día; reglas, motivos y borrado de ubicaciones"],
    ["", "Panel de asistencia · Novedades y horas", "Indicadores del día; aprobar novedades, correcciones y horas"],
    ["", "Nómina · Mapa operativo", "Reporte por período en Excel o PDF; personal y obras en el mapa"],
    ["Bodega", "Existencias", "Qué hay en la bodega y en las camionetas; importar el catálogo"],
    ["", "Artículos · Listas", "El catálogo de materiales y las listas predefinidas por tipo de trabajo"],
    ["", "Salidas", "Órdenes de salida: se piden, se autorizan y se entregan"],
    ["", "Movimientos · Compras sugeridas", "Libro de entradas y salidas; lo que hay que comprar según los presupuestos"],
    ["", "Plantillas de costo", "Cómo se reparte el precio de cada tipo de trabajo para el estimado"],
    ["Finanzas", "Facturación y cobros", "Cobros a los programas, facturas, cotizaciones y configuración de cobro"],
    ["", "Gastos de campo", "Gastos con recibo, revisión y reembolso"],
    ["", "Proveedores y pagos", "Proveedores, facturas de proveedor, aprobaciones y pagos"],
    ["", "Conciliación y rentabilidad", "Conciliación bancaria y margen por proyecto"],
    ["", "Banca", "Movimientos de las tarjetas y cuentas de la empresa, para asignarlos a cada obra"],
    ["Administración", "Reportes", "Comercial, operación y finanzas"],
    ["", "Configuración de programas", "Programas, formularios, términos y zonas de venta"],
    ["", "Equipo · Roles y permisos · Auditoría", "Usuarios, permisos por rol e historial de acciones"],
    ["", "Notificaciones", "Mis avisos, preferencias, plantillas y alertas"],
  ], [2100, 2600, 4660]),
);

// --- 4 ---------------------------------------------------------------------------
add(
  h1("4. Lo que es igual en toda la plataforma"),
  ...fig("inicio"),
  li("**Actividad reciente** del Inicio: cada fila empieza por la **dirección** de la casa y la etapa a la que pasó (por ejemplo «18206 Napa St, Spc 10, Van Nuys · Instalado»); debajo, el cliente, el número del expediente y quién hizo el cambio. Al tocarla abre el expediente."),
  li("**Avisos de guardado:** cada vez que algo se guarda aparece abajo un aviso corto (por ejemplo «Cambios guardados.» o «Equipos instalados guardados.»). Se cierra solo o al tocarlo. Los errores, en cambio, se muestran en rojo dentro del mismo formulario."),
  li("**La campana:** arriba a la derecha, con el número de avisos sin leer. Al tocar un aviso lo lleva directo a lo que tiene que hacer. Todos los avisos están en **Notificaciones**."),
  ...fig("campana"),
  li("**Listas por páginas:** las listas largas se muestran de a 20 o 30, con botones de página abajo. Los botones solo aparecen cuando hay más de una página."),
  li("**En el celular:** el menú se abre con **Menú**, y las tablas se muestran como una tarjeta por fila para leerlas sin desplazarse de lado."),
  li("**Fotos:** cada foto que se sube queda marcada con la fecha, la hora y la ubicación GPS. Si el navegador no tiene permiso de ubicación, la foto queda marcada «sin GPS». Solo se aceptan fotos, videos y PDF reales, hasta 10 MB."),
  li("**Fechas y días:** los contadores de días usan la fecha y la zona horaria de la empresa."),
  h2("4.1 Buscador"),
  p("La caja de la barra superior busca en toda la plataforma con una sola palabra o parte de ella: nombre del cliente, dirección, número de expediente (CASE-…), de factura (FAC-…), de cotización o de salida de bodega (SAL-…), código de AC Pro, número del fabricante o marca de un artículo, proveedor, persona del equipo o inspección eléctrica (por cliente, dirección, teléfono o técnico). Se necesitan al menos 2 letras. **No importan las tildes ni las mayúsculas** («lopez» encuentra «López») y **el teléfono va como se quiera**: «8184033776», «818-403-3776» o «(818) 403 3776» encuentran al mismo cliente, y también sus expedientes, obras, facturas e inspecciones."),
  li("**Solo lo que su rol puede ver:** los resultados vienen por grupo (Clientes, Expedientes, Obras, Facturas, Cotizaciones, Artículos de bodega, Salidas de bodega, Inspecciones eléctricas, Proveedores, Usuarios) y cada grupo aparece solo si su rol abre esa pantalla. El vendedor encuentra solo sus expedientes y el técnico solo sus obras (las de hoy, las que tuvo antes y en las que fue ayudante), sus salidas y sus inspecciones eléctricas. Al tocar una inspección eléctrica se abre su pantalla con esa inspección ya buscada."),
  li("**Abrir un resultado:** tóquelo, o con el teclado use las flechas y Enter. Se muestran hasta 5 por grupo; **Ver todos** abre la lista completa de ese grupo ya filtrada con el mismo texto. Si de una factura buscada sale una sola, se abre su detalle de una vez."),
  li("**Atajos:** la tecla **/** o **Ctrl+K** llevan al buscador desde cualquier pantalla; **Escape** lo cierra."),
  li("**En el celular:** la lupa junto a la campana abre el buscador a pantalla completa; **Cerrar** vuelve a donde estaba. Con señal lenta muestra «Buscando…» y no abre un resultado viejo mientras llega la respuesta."),
  ...fig("buscador"),
  ...fig("buscador_celular"),
  h2("4.2 Autorización de datos del cliente"),
  p("Los datos personales del cliente (nombre, teléfono, correo y dirección) solo se guardan con su **autorización de tratamiento**, como piden las normas de California (CCPA/CPRA), Nevada y Arizona. La plataforma la pide en cuatro momentos:"),
  li("**Al crear un cliente** (Clientes): debajo del formulario aparece el aviso y la casilla de autorización; sin marcarla no se puede agregar."),
  li("**Al corregir un dato personal** en la ficha del cliente: si cambia el nombre, el teléfono, el correo o la dirección, vuelve a pedir la autorización. Las notas y las etiquetas no la piden."),
  p("**Varios correos y teléfonos por cliente:** en la ficha del cliente, **Editar** trae, además del teléfono y el correo principales, **Teléfono 2** y **Teléfono 3** y **Correo 2** a **Correo 4** (hasta 3 teléfonos y 4 correos). Las casillas vacías no se guardan y un mismo correo o teléfono no se repite. Agregar o cambiar uno de estos datos también pide la autorización del cliente. En el resumen de la ficha se ven todos, y el buscador y la lista de clientes lo encuentran por cualquiera de ellos. Los avisos, los términos por enlace y QuickBooks siguen usando el teléfono y el correo principales."),
  p("**Borrar un cliente** (solo el Administrador, permiso «Eliminar clientes»): en la ficha, **Borrar cliente**. Sirve para el que se creó por error: si tiene expedientes, obras, facturas o cotizaciones, el sistema no lo deja y lo dice; ahí se marca como inactivo. Las autorizaciones de datos que firmó se conservan."),
  li("**En el expediente:** el paso de términos y firma muestra el aviso completo junto a los términos (sección 7.4)."),
  li("**En la firma del acta por enlace:** el cliente lee el aviso antes de firmar."),
  p("Cada autorización queda guardada con el texto exacto que vio el cliente, su versión, la fecha, la IP y, en el celular, la ubicación. El aviso dice qué datos se guardan, para qué, con quién se comparten, cuánto tiempo se conservan y qué derechos tiene el cliente."),
  ...fig("cliente_autorizacion"),
  h2("4.3 Idioma: English o Español"),
  p("La plataforma está en inglés por defecto y cada persona puede verla en español. El idioma es de cada usuario, no de la empresa: lo que uno elige no cambia lo que ven los demás."),
  li("**Dónde se cambia:** con los botones **English** y **Español** en la barra superior, en el menú (junto a **Mi perfil** y **Salir**) o en **Mi perfil**. En la pantalla de ingreso también están, antes de entrar."),
  li("**Queda guardado en su cuenta:** lo que elige con la sesión abierta vale en el celular y en el computador. En la pantalla de ingreso, sin sesión, solo queda en ese navegador."),
  li("**Qué cambia:** menús, botones, mensajes de error, estados y etiquetas, y los formularios de los programas. Lo que alguien escribió (notas, nombres, motivos, textos propios de un programa) se muestra tal como se escribió."),
  li("**Idioma del cliente:** en la ficha del cliente, **Editar**, campo **Idioma del cliente** (English o Español; los clientes nuevos quedan en English). Con ese idioma salen los términos y condiciones que el cliente lee y firma en el expediente (sección 7.4)."),
  h2("4.4 Nombre de los archivos y la vista «Archivos» de la obra"),
  p("A cada foto o documento subido se le puede cambiar el nombre dentro de la plataforma, como en CompanyCam: junto al nombre está el **lápiz**; al tocarlo se escribe el nombre nuevo y se guarda con **✓** (o Enter). **✕** (o Escape) cancela. Si se deja vacío, vuelve al nombre original del archivo."),
  li("**Solo cambia el nombre que se ve.** El archivo, su sección (por ejemplo «Permiso radicado (sin firma del inspector)») y todo lo que depende de ella siguen igual: lo que falta del permiso, los requisitos del cobro y los documentos obligatorios del formulario. Los títulos de las secciones no se renombran porque son los mismos para todas las obras y programas."),
  li("**Qué nombre se ve:** el que se le puso; si no tiene, en un documento se ve el nombre del archivo como se subió (por ejemplo HCD_MH_527_10801_Langdon_Ave.pdf) y en una foto, la sección a la que pertenece."),
  li("**Dónde se renombra:** en las tarjetas de los pasos de la obra (evidencias, checklist, permiso, acta), en el visor al abrir un archivo, en los documentos del expediente (revisión y fotos traídas de CompanyCam) y en los adjuntos de **Inspecciones eléctricas**."),
  li("**Quién puede:** quien puede subir archivos en ese lugar: la oficina en cualquier obra y el técnico en las obras que trabaja; en el expediente, el vendedor en los suyos y Administración. Cada cambio queda en la auditoría con el nombre de antes y el de después."),
  p("**Vista «Archivos».** En la obra, debajo del mapa, **Ver archivos** abre todos los archivos en un solo lugar: **Documentos**, **Fotos y videos** y **Del expediente** (lo que subió el vendedor y lo traído de CompanyCam), cada pestaña con su total. Tiene buscador por nombre, y en cada archivo **Ver**, **Descargar** (baja con el nombre que se le puso) y el lápiz para renombrar. Va cerrada y solo carga al abrirla; las listas van por páginas. Para subir archivos se sigue usando cada paso de la obra, que es donde se clasifican."),
  p("**Ampliar una foto.** En el visor (al tocar **Ver**), los botones **−** y **+** la reducen o la amplían hasta 5 veces, **⤢** la vuelve a ajustar a la pantalla; también se amplía con doble clic o doble toque, con la rueda del ratón y con dos dedos (pellizco). La foto ampliada se recorre arrastrándola con el dedo o el ratón."),
  h2("4.5 Datos de la empresa: nombre, logo y licencia en los documentos"),
  p("En el menú, **Administración → Datos de la empresa** (solo el Administrador, con el permiso «Administrar la organización»). Lo que se guarda ahí sale en el **acta de instalación** que firma el cliente y en la **factura**."),
  li("**Datos:** nombre de la empresa (obligatorio), número de licencia, dirección, teléfono y correo. Lo que se deje vacío no sale en los documentos."),
  li("**Logo:** **Subir logo** (PNG o JPG de hasta 5 MB, mejor con fondo blanco o transparente). La plataforma lo deja en un tamaño liviano. **Cambiar logo** lo reemplaza y **Quitar logo** deja los documentos nuevos sin logo."),
  li("**En el acta**, arriba: el logo, el título del acta, el nombre de la empresa, la dirección, el teléfono y el correo, y la licencia. Sigue cabiendo en una hoja."),
  li("**En la factura**, arriba a la izquierda: el logo, el nombre, los datos y la licencia. Si el programa tiene configurada otra entidad que factura (Configuración de cobro), la factura sale con los datos de esa entidad y sin el logo de la empresa."),
  li("**Las actas ya firmadas** guardan el PDF de cuando se firmaron. Para que salgan con los datos nuevos, el equipo técnico las vuelve a generar (mismas firmas y fechas; el PDF anterior se conserva). Cada cambio de datos o de logo queda en la auditoría."),
);

// --- 5 ---------------------------------------------------------------------------
add(
  h1("5. El recorrido de un expediente"),
  tabla(["Etapa", "Quién lo mueve", "Cómo"], [
    ["Sin contacto · No interesado · No califica", "Vendedor", "Resultado de la visita en la puerta"],
    ["Nuevo prospecto", "Vendedor", "El cliente abrió; se llena el formulario"],
    ["Pendiente de aprobación", "Vendedor", "«Enviar a revisión»; corre el contador de días hábiles"],
    ["Aprobado", "Administración", "«Aprobar» con el código del programa; nace el proyecto de instalación"],
    ["Permiso en trámite", "Administración", "Sube el permiso radicado"],
    ["Listo para instalar", "Automático", "Enseguida, con el permiso radicado subido"],
    ["Instalado", "Técnico", "«Cerrar instalación» en el acta"],
    ["Inspección pendiente", "Administración", "Agenda y registra la inspección municipal"],
    ["En cobro", "Administración o Contabilidad", "«Crear cobro» al programa"],
    ["Pagado", "Contabilidad", "«Registrar pago» del programa"],
    ["Cerrado", "Administración", "«Cerrar expediente…» con motivo"],
  ], [2900, 2300, 4160]),
  esp(),
  p("El expediente avanza solo con lo que se registra en cada paso: nadie lo «mueve» a mano. Cada cambio de etapa queda en su **Historial** con fecha y quién lo hizo."),
);

// --- 6 ---------------------------------------------------------------------------
add(
  h1("6. Configurar un programa (Administrador o Administración, y Contabilidad)"),
  p("Se hace una vez por programa (Eficiencia de Arizona y TECH Clean California ya vienen cargados)."),
  h2("6.1 El programa y su formulario"),
  p("Menú **Configuración de programas**:"),
  ...fig("programas"),
  n("**+ Nuevo programa:** código y nombre. El código no se puede cambiar después; lo demás sí. En «Identidad frente al cliente» van el nombre que ve el cliente, quién financia y quién factura.", "l2"),
  n("**Términos y condiciones:** «+ Nuevos términos», texto e idioma, y **Publicar**. Publicados no se editan: se crea una versión nueva.", "l2"),
  n("**Formulario:** «+ Nueva versión», luego los pasos (Cliente, Vivienda, Auditoría técnica, Documentos, Autorización…) y en cada paso los campos del catálogo, como obligatorios, opcionales o condicionales (por ejemplo, «Título de la casa móvil» solo si la vivienda es casa móvil). La vista previa de la derecha muestra el formulario como lo verá el vendedor. **Publicar versión** la congela.", "l2"),
  n("**Zonas de venta:** «+ Agregar zona» y asignar vendedores. Sin zona, el vendedor ve todos los programas publicados.", "l2"),
  h2("6.2 La configuración de cobro (Contabilidad)"),
  p("Menú **Facturación y cobros** → pestaña **Programas**: la **tarifa** por instalación con su vigencia, las **zonas de cobro** (ciudad o código postal), los **requisitos** del checklist para radicar (por ejemplo, si exige inspección) y el **emisor** de la factura."),
  nota("Sin tarifa vigente el día de la instalación no se puede crear el cobro. Configúrela antes de vender en ese programa."),
  h2("6.3 Checklist de instalación"),
  p("Menú **Checklists de instalación**: la lista de lo que el técnico debe confirmar en cada instalación, por programa (fachada, pedestal, equipos viejos, panel, gas, etiquetas, prueba de funcionamiento…). Los cambios aplican a las instalaciones siguientes."),
);

// --- 7 ---------------------------------------------------------------------------
add(
  h1("7. Vendedor"),
  h2("7.1 Mi día"),
  p("Primera pantalla del vendedor: sus programas y zonas, los expedientes devueltos para corregir y lo pendiente."),
  ...fig("midia"),
  h2("7.2 Tocar una puerta"),
  ...fig("visita"),
  n("**+ Tocar una puerta:** dirección, unidad (por ejemplo «Spc 14»), programa y resultado de la visita.", "l3"),
  n("Si no abrió, no está interesado o no califica, el expediente se cierra ahí sin pedir datos del cliente.", "l3"),
  n("Si la misma casa ya tiene expediente (aunque la dirección se escriba distinto), se reabre ese mismo; no se crea otro.", "l3"),
  h2("7.3 El formulario con el cliente"),
  li("Se llena paso por paso con **Guardar y seguir**. Lo que no se guarda no cuenta."),
  li("Los campos aparecen o desaparecen según las respuestas (por ejemplo, **Título o decal de la casa móvil** solo para casa móvil: basta uno de los dos). Los números no aceptan letras ni valores por encima del máximo."),
  li("El correo del cliente es opcional, y en TECH Clean California también la foto del documento de identidad. El diagnóstico de viabilidad eléctrica no lo hace el vendedor: lo hace el técnico en la **inspección eléctrica** (ver 8.4). En **Uso interno**, el resultado preliminar es «Completo» o «Pendiente de algo»."),
  li("En **Elegibilidad** de los programas de California, además de los programas de beneficio (CARE, FERA, Medi-Cal…), los ingresos se prueban con **Taxes (1040)**, **W-2**, **Talones de cheque** o **1099**; con cualquiera de ellos se pide subir el **documento que demuestra el beneficio**."),
  li("Las fotos (identificación, panel o subpanel, título o decal…) se toman con la cámara o se suben del celular, con GPS y fecha."),
  h2("7.4 Términos y firma"),
  ...fig("formulario"),
  p("En el último paso el cliente lee los términos y el **aviso de tratamiento de datos**, marca la autorización, escribe su nombre y firma con el dedo. La firma queda guardada con la fecha, la ubicación y la versión de los términos, y la autorización con el texto exacto del aviso. Antes de enviar se puede repetir. Los términos salen en el **idioma del cliente** que tenga su ficha (sección 4.3), aunque el vendedor use la app en español."),
  h2("7.5 Enviar a revisión"),
  p("**Enviar a revisión** pasa el expediente a «Pendiente de aprobación» y ya no se puede editar. Si falta algo obligatorio, no deja enviar y dice qué falta."),
  p("Si Administración lo **devuelve**, llega un aviso con el motivo; el expediente aparece en Mi día para corregir y volver a enviar. Un expediente rechazado también se puede corregir y reenviar."),
);

// --- 8 ---------------------------------------------------------------------------
add(
  h1("8. Administración"),
  h2("8.1 La bandeja «Por revisar»"),
  p("Es el punto de partida del día. Tiene cuatro pestañas, cada una con el número de pendientes; cada fila abre el expediente o el proyecto **directo en el paso que toca**:"),
  tabla(["Pestaña", "Qué muestra"], [
    ["Documentos", "Expedientes enviados con documentos por revisar o rechazados, los que más llevan esperando primero, con el contador de días hábiles"],
    ["Actas por confirmar", "Instalaciones cerradas por el técnico que esperan su confirmación, la más vieja primero, con los días esperando"],
    ["Inspección municipal", "Instalaciones cerradas sin inspección aprobada: «Sin agendar», «Agendada» (con fecha) o «Falló: reagendar»"],
    ["Cobros por crear", "Actas confirmadas que todavía no tienen cobro al programa"],
  ], [2600, 6760]),
  ...fig("porrevisar"),
  h2("8.2 Revisar y decidir el expediente"),
  ...fig("tablero"),
  li("**Expedientes** muestra el tablero en **siete columnas por fase**, siempre las mismas aunque estén vacías. Cada tarjeta dice su etapa exacta (por ejemplo «Permiso en trámite» o «En proceso de cobro»). El vendedor ve los suyos; Administración y Gerencia, todos. En el celular se ve una fase a la vez y se cambia con los botones de arriba."),
  tabla(["Fase", "Qué etapas reúne"], [
    ["Prospecto", "Nuevo prospecto"],
    ["En aprobación", "Pendiente de aprobación, En espera y Rechazado"],
    ["Por instalar", "Aprobado, Permiso en trámite y Listo para instalar"],
    ["Instalado", "Instalado e Inspección pendiente"],
    ["Inspeccionado", "Inspección aprobada y En proceso de cobro (un programa sin inspección, como TECH, pasa de Instalado a cobro y también sale aquí)"],
    ["Cobrado", "Pagado"],
    ["Cerrado", "Cerrado; con «Mostrar puertas cerradas», también Sin contacto, No interesado y No califica"],
  ], [2600, 6760]),
  li("En «En aprobación» cada tarjeta lleva **⏱ N días hábiles** desde el envío: gris a tiempo, rojo desde el límite. Devolver no reinicia la cuenta."),
  li("**Vendedor · Cambiar:** en la revisión y en el formulario, Administrador y Administración pasan el expediente a otro vendedor (o lo devuelven). Sirve cuando la oficina abre en la app los expedientes que le pasan los vendedores: quedan a nombre de quien los abrió y el vendedor no los ve hasta que se le asignan. Al asignar, el vendedor lo ve en su tablero y en «Mi día» y le llegan sus avisos; la etapa y el historial no cambian y el cambio queda en la auditoría. La lista trae los usuarios activos que pueden abrir expedientes."),
  li("En la revisión: **✓ Aceptar** cada documento o rechazarlo con una nota; **+ Agregar documento** si falta uno."),
  ...fig("revision"),
  li("**Devolver al vendedor** con un motivo, si hay que corregir."),
  li("Avance con el programa: «Listo para el programa» → «Sometido al programa» → «En revisión del programa»."),
  li("**Aprobar** con el código de aprobación del programa. Al aprobar **nace el proyecto de instalación** («Instalación · CASE-…»). También: poner en espera del programa, rechazar con motivo o **Cerrar expediente…** con motivo."),
  nota("El proyecto no se crea a mano: siempre nace al aprobar el expediente."),
  h2("8.3 Permiso municipal"),
  ...fig("acta_permiso"),
  p("Desde el 20 de diciembre de 2026 el permiso **ya no se registra a mano**: se suben sus documentos. En el proyecto, paso **Permiso municipal**, hay tres casillas, cada una con **Subir foto o PDF** (se pueden elegir varios archivos a la vez si la obra tiene más de un permiso):"),
  li("**Permiso radicado (sin firma del inspector):** al subirlo el expediente pasa a «Permiso en trámite» y enseguida a «Listo para instalar», y ya se puede agendar la inspección municipal."),
  li("**Formulario de radicación del permiso:** opcional, para tenerlo a mano."),
  li("**Permiso cerrado (firmado por el inspector):** al subirlo el permiso queda **aprobado** y se puede cerrar el expediente. Debajo está **Vence el** (opcional): con la fecha llega un aviso antes de que venza."),
  p("Arriba de las casillas una frase dice qué sigue. Si la ciudad **rechaza** el permiso, se deja en una **nota de la obra** con lo que pidió corregir y se sube el nuevo cuando se vuelva a radicar. Si un archivo se sube por error, se abre y se quita: si era el único permiso firmado, el permiso deja de estar aprobado. Los permisos que se registraron a mano antes del 20 de diciembre se ven abajo, en **Permisos registrados antes**, sin cambios, y siguen valiendo."),
  p("El permiso **no frena la instalación**: con el permiso radicado o incluso sin subirlo se puede liberar la orden, instalar y cobrar. Mientras falte el permiso firmado, arriba en la obra sale el aviso «Falta el permiso firmado por el inspector» con **Ver el permiso**. Lo que no se puede es **cerrar el expediente** sin el permiso firmado."),
  h2("8.4 Inspección eléctrica"),
  p("Antes de instalar, el técnico visita la casa para ver si es viable para el programa y a qué beneficios aplica. En **Por revisar**, al abrir el expediente, la tarjeta **Inspección eléctrica** pide el técnico, la fecha y notas opcionales: **Agendar inspección eléctrica**. Se puede agendar desde que el expediente es «Nuevo prospecto» hasta «Permiso en trámite», y solo una a la vez (**Cancelar** pide el motivo)."),
  p("El técnico la ve en el menú **Inspecciones eléctricas** y toca **Registrar resultado**: si la casa es viable (Adecuada, Requiere adecuación o No viable, y si no es viable, por qué), el amperaje del panel, las toneladas del aire y si califica para calentador de agua y cocina de inducción. El resultado aparece en la tarjeta del expediente; «No viable» sale en rojo. La inspección no cambia la etapa del expediente."),
  p("**Buscar una inspección.** Arriba de la lista está el buscador: encuentra por el nombre o la dirección (también solo el número de la casa, por ejemplo «7103»), el cliente, **el teléfono del cliente** (escrito como sea: con o sin paréntesis, guiones o espacios), el número del expediente, las notas o el técnico. Debajo de la caja lo dice la misma pantalla. No importan las tildes ni las mayúsculas. Con varias palabras, cada una debe aparecer en algún dato, en cualquier orden. La búsqueda respeta el estado elegido al lado («Por hacer», «Hechas»…); si no aparece, elija **Todas** o busque por otro dato. La tarjeta muestra el teléfono del cliente: tocarlo en el celular lo llama. La lista va de 10 en 10 con **Anterior** y **Siguiente**. Las inspecciones también salen en el buscador de la barra superior."),
  p("**Corregir el nombre o la dirección.** Si una inspección **independiente** (sin expediente) quedó con el nombre o la dirección mal escritos, quien la creó o Administración tocan **Editar** en la tarjeta, corrigen y **Guardar cambios**. Se puede en cualquier estado: agendada, hecha o cancelada. El cambio queda en **Auditoría** con lo que había antes y lo nuevo (acción «electrical_inspections.edited», **Ver cambios**). Las inspecciones de un expediente no tienen **Editar**: su nombre y su dirección salen del cliente y del expediente, y se corrigen allá."),
  p("**Archivar.** Para limpiar la lista, Administración toca **Archivar** en la tarjeta de cualquier inspección, en cualquier estado (por ejemplo, las que salieron **No viable**). Deja de salir en la lista, en **Todas** y en el buscador de arriba, y queda en el filtro **Archivadas**, donde **Desarchivar** la devuelve. Archivar no cambia el estado de la inspección ni el expediente, y queda en **Auditoría**. Si todavía está **Agendada**, la app pide confirmar, porque el técnico deja de verla en su lista hasta que se desarchive. El técnico y el vendedor no ven **Archivar** ni el filtro."),
  h2("8.5 Liberar la orden"),
  ...fig("orden"),
  p("Paso **Orden liberada**: elegir el técnico y la fecha. La orden aparece en la Agenda del técnico y le llega un aviso. En **Materiales de la orden** están las **salidas de bodega** de la obra con su estado y el botón **Pedir material a bodega**, que abre la salida con la obra puesta y a nombre del técnico responsable (él marca «Lo llevo» al cargar la camioneta). Al terminar de elegir el material se toca **Guardar y enviar a autorizar** (o **Guardar el borrador** para seguir después). Cada salida de la obra dice qué le falta: enviarla a autorizar, que la autorice otra persona (nunca quien la pidió), que bodega la entregue o que el técnico la cargue; y si le toca a quien la está viendo, aparece el botón para avanzarla (**Enviar a autorizar**, **Autorizar** o **Entregar en Salidas**). Lo que bodega entrega entra solo a la lista y no se puede quitar. No se pide ni se envía material para una obra cerrada, ni para una que ya pasó a otro técnico. Abajo se anota a mano solo lo que no sale de bodega, por ejemplo lo comprado directo para la obra."),
  p("**Visitas fallidas.** Si el técnico llega y no puede instalar (el cliente no estaba, no lo dejaron entrar, faltó material…), lo registra en la obra y la orden queda **sin fecha**, con el mismo técnico y el material donde está. Llega un aviso y en este mismo paso aparece la sección **Visitas fallidas** con el contador («1 de 2 permitidas») y lo que escribió el técnico. Para reagendarla basta con poner la fecha nueva y **Liberar orden**. El expediente no cambia de etapa: queda en «Listo para instalar · Visita fallida»."),
  p("**Límite de reagendamientos.** Cada empresa fija cuántas visitas fallidas se reagendan sin pedir permiso (por defecto 2, de 1 a 10) en **Límite de visitas fallidas (todas las obras)**, dentro de «Cancelar la obra…». Al llegar al límite ya no deja liberar la orden: hay que **Autorizar otro intento**, con el motivo (por ejemplo «El cliente llamó y confirmó que estará»), o cancelar la obra."),
  p("**Cancelar la obra.** **Cancelar la obra…** muestra lo que hay que resolver antes: las salidas de bodega por autorizar o por entregar (se rechazan o se entregan en Bodega › Salidas) y el material entregado que no ha vuelto. Ese material se registra como **Devolución** en Bodega › Movimientos, con la obra; si algo no vuelve (por ejemplo, cobre ya cortado), se explica qué pasó con él. Con el motivo escrito, **Cancelar la obra** deja la obra en solo lectura, cierra el expediente y le avisa al técnico. No se puede deshacer, y una instalación ya cerrada no se cancela."),
  p("**Despacho** (menú Operación de campo) muestra los técnicos por día. Una obra de «Sin agendar» se arrastra a su celda; tocar una obra abre su técnico y su fecha; tocar una **celda vacía** abre la lista de obras sin agendar para elegir cuál va ahí."),
  h2("8.6 Confirmar el acta"),
  ...fig("confirmacion"),
  p("Cuando el técnico cierra la instalación llega un aviso a la campana y el acta aparece en **Por revisar › Actas por confirmar**. En el paso **Confirmación de Administración** se revisa lo registrado (checklist, fotos, equipos, firmas) y se toca **Confirmar información técnica**, o **Devolver** con el motivo para que el técnico corrija. Sin esta confirmación no se puede cobrar."),
  h2("8.7 Inspección municipal"),
  ...fig("porrevisar_inspeccion"),
  p("Desde **Por revisar › Inspección municipal**, paso **Inspección** del proyecto: **Agendar inspección** (pide el permiso radicado) y registrar el resultado. Si falla, con observaciones: el expediente vuelve a «Listo para instalar» para el re-trabajo y se reagenda. Para aprobarla hay que subir el permiso firmado por el inspector. Si el programa no exige inspección, del acta confirmada se pasa directo a cobro."),
  h2("8.8 Crear el cobro"),
  ...fig("cobro"),
  p("Desde **Por revisar › Cobros por crear**, paso **Cobro al programa** del proyecto: aparece **solo el programa del expediente**, con la tarifa vigente el día de la instalación. **Crear cobro** pasa el expediente a «En cobro». Una instalación se cobra a un solo programa. El resto (radicar, rechazos, pago) se sigue en Facturación y cobros (sección 10)."),
  p("En el mismo paso está el **permiso cerrado**: si falta sale «Falta subir el permiso cerrado» y el botón **Subir el permiso cerrado** (una foto). No frena el cobro, pero se sube siempre antes de radicarlo; al subirlo queda «✓ Permiso cerrado subido». Si un programa lo exige, se agrega el requisito «Permiso cerrado subido» en su configuración de cobro."),
  h2("8.9 Alertas y campañas"),
  li("**Notificaciones › Alertas:** los días hábiles en «Pendiente de aprobación» antes de avisar (por defecto 3) y los días antes de que venza un permiso. Las alertas salen una vez al día o con **Revisar ahora**, sin repetirse."),
  li("**Campañas:** mensajes por SMS o correo a clientes que dieron permiso de mercadeo, solo de 8 a. m. a 9 p. m. en la hora del cliente; quien responde STOP deja de recibir."),
);

// --- 9 ---------------------------------------------------------------------------
add(
  h1("9. Técnico"),
  p("El técnico trabaja desde el celular y ve **solo las órdenes asignadas a él**."),
  h2("9.1 Agenda"),
  ...fig("agenda"),
  li("**Pendientes:** arriba las **Atrasadas** (en rojo, con los días de atraso), luego **Hoy** y los días siguientes hasta la fecha de «Ver hasta»."),
  li("**Historial:** lo cerrado o cancelado, por fechas y por páginas."),
  li("Tocar el nombre de la orden abre su acta."),
  h2("9.2 El acta de instalación, paso a paso"),
  p("El acta abre el paso en curso y, al completarlo, abre el siguiente. Cada paso muestra su estado: Pendiente, En curso, Completado o Bloqueado."),
  n("**Permiso municipal** y **Orden liberada:** los registra Administración; el técnico los consulta. Si llega y no puede instalar, en **Orden liberada** toca **No se pudo hacer la visita**, elige qué pasó, lo cuenta y toca **Registrar visita fallida** (se guarda con su ubicación). La orden sale de su agenda hasta que Administración la reagende; el material se queda en la camioneta.", "l4"),
  n("**Checklist técnico:** primero las condiciones de la casa (por ejemplo, «se retira furnace a gas»), que agregan o quitan requisitos. Luego cada línea con su foto; las que no aplican se marcan «No aplica» con motivo. Cada confirmación se puede deshacer. Un trabajo particular (que nace de una cotización) no tiene checklist: el paso dice «Este trabajo no tiene checklist».", "l4"),
  ...fig("checklist"),
  n("**Equipos instalados:** tipo, marca, modelo, serial, cantidad y unidad o espacio de cada equipo, con **Agregar equipo**. Si el equipo salió de bodega para esta obra, se elige en **Equipo que salió de bodega**: marca, modelo y serial se llenan solos y el serial queda como **Instalado** en Bodega › Seriales (en la lista aparece «De bodega»). Si se escribe a mano un serial que salió para esta obra, se cruza solo. El sistema no deja instalar un serial que sigue en bodega, que salió para otra obra o que ya está instalado. Un equipo que no pasó por bodega se registra escribiendo su serial. Cuando estén todos, **Guardar equipos instalados**: recién ahí el paso queda completo. Si después se agrega o quita uno, hay que guardar la lista de nuevo; quitar un equipo de bodega devuelve su serial a «Entregado a la obra».", "l4"),
  ...fig("equipos"),
  n("**Evidencias de la instalación:** aquí van todas las fotos de la obra que no son de una línea del checklist: el equipo que se retiró, el nuevo, la **papelería firmada a mano de las utilidades** y lo que haga falta. Se elige la categoría y se toca **Subir evidencia**; cada foto queda con GPS, fecha y hora.", "l4"),
  n("**Firmas del acta:** al guardar los equipos la pantalla baja sola a este paso. El técnico firma en el recuadro. El cliente firma de una de dos formas: **Enviar enlace por correo** (le llega un enlace que vence en 72 horas; con **Consultar si ya firmó** se ve si ya lo hizo, sin recargar) o, si no tiene correo ni internet, **Que firme aquí, en este celular**: escribe su nombre y firma en el teléfono del técnico. Una firma no se puede repetir. Con las dos firmas se puede **Descargar acta firmada (PDF)**.", "l4"),
  ...fig("firmas"),
  ...fig("firma_cliente"),
  n("**Cierre de la instalación:** muestra lo que falta (líneas del checklist, la lista de equipos guardada). Cuando todo está, **Cerrar instalación**: el acta queda congelada, el expediente pasa a «Instalado» y Administración recibe el aviso.", "l4"),
  ...fig("cierre"),
  nota("Las firmas todavía no son obligatorias para cerrar (decisión pendiente). Si Administración devuelve el acta, llega un aviso con el motivo y el acta se reabre para corregir."),
  h2("9.3 Anexos"),
  p("Debajo del acta: el mapa de la obra y **Tareas internas** (pendientes del equipo para esa orden). Las evidencias están en su paso del acta. Al abrir una foto, quien tenga el permiso «Eliminar evidencias» (el Administrador) puede **Quitar evidencia**, solo con la instalación abierta; si era la única foto de un renglón del checklist que la exige, el renglón vuelve a pendiente."),
  p("**Cobrar al cliente:** si la obra tiene facturas del trabajo particular con saldo, aparecen aquí con su **Cobrar**. El técnico puede cobrar el saldo, un anticipo del 50 % u otro monto, y mostrarle al cliente el **código QR** en su celular o mandarle el enlace por correo o SMS. El cliente paga con tarjeta, Apple Pay, Google Pay o desde su banco, y el pago entra solo a la factura (ver 10.2)."),
  h2("9.4 Gastos de campo"),
  ...fig("gastos"),
  p("Menú **Gastos de campo**: categoría, monto, fecha, forma de pago, **foto del recibo** (obligatoria) y, si aplica, la instalación. Queda «por revisar» y Contabilidad recibe el aviso. Mientras está pendiente se puede editar o borrar."),
);

// --- 10 ---------------------------------------------------------------------------
add(
  h1("10. Contabilidad"),
  h2("10.1 Cobros a los programas"),
  ...fig("facturacion"),
  li("**Por revisar › Cobros por crear** muestra las actas listas para cobrar."),
  li("**Facturación y cobros › Cobros de programas** sigue el ciclo completo: Por cobrar, Por radicar, Radicados, Rechazados y Pagados, con la antigüedad."),
  li("En el cobro: marcar los requisitos del checklist, **Radicar ante el programa** y **Ver PDF** de la factura. No deja radicar con requisitos pendientes."),
  li("Si el programa lo rechaza: **Registrar rechazo** con el motivo, **Refacturar** y radicar de nuevo."),
  li("**Registrar pago** con monto, fecha y referencia; si el monto es distinto, muestra la diferencia. El expediente pasa a «Pagado». Solo Contabilidad registra el pago."),
  h2("10.2 Trabajo particular"),
  p("**Facturación y cobros › Cotizaciones:** cotización con versiones → se envía → el cliente acepta → factura en borrador → se emite → pagos parciales hasta saldarla. Un pago no puede pasar del saldo: el sistema dice cuánto queda. No mueve ningún expediente."),
  p("**Cobrar en línea** (desde el 25 de octubre): en **Facturación y cobros › Facturas**, al abrir una factura con saldo aparece **Cobrar**. Lo usan el Administrador, Administración, Contabilidad y el técnico (este, desde la obra)."),
  n("**¿Cuánto?** El saldo completo, un **anticipo del 50 %** u otro monto.", "l10"),
  n("**¿Cómo?** **Enviar enlace de pago** por correo, SMS o los dos, o **Cobrar aquí con QR** para que el cliente lo escanee en la obra. También se puede **Copiar** el enlace.", "l10"),
  n("El cliente paga en la página segura del procesador de pagos con tarjeta, Apple Pay, Google Pay o transferencia desde su banco (ACH). La plataforma nunca ve ni guarda el número de la tarjeta.", "l10"),
  n("El pago entra solo a la factura con su método, referencia y comisión, y la factura pasa a «Pago parcial» o «Pagada». Debajo se ve cada enlace con su estado («Enviado», «Pago del banco en camino», «Pagado», «Falló») y si el cliente ya lo abrió. Un enlace sin pagar se puede **Anular**. Los reembolsos quedan como pago negativo con su motivo.", "l10"),
  nota("Mientras no esté configurada la cuenta de Stripe de la empresa, en lugar del botón aparece «El cobro en línea se activa cuando se configure la cuenta de Stripe de la empresa» y los pagos se siguen registrando a mano. El cliente aún debe abrir esa cuenta."),
  h2("10.3 Gastos de campo"),
  p("Aprobar o rechazar con motivo los gastos de técnicos y vendedores, y **marcar reembolsado** cuando se pague. Nadie aprueba sus propios gastos. Los gastos aprobados con instalación suman a su costo."),
  h2("10.4 Proveedores y pagos"),
  ...fig("proveedores"),
  li("**Proveedores:** datos, condiciones de pago y documentos (W-9, licencia, seguro, contrato) con vencimiento; importación por CSV."),
  li("**Facturas:** número, fechas, líneas (cada línea se puede asignar a una instalación), impuestos, envío y archivo. Queda «por aprobar»."),
  li("**Aprobación:** Gerencia aprueba y programa el pago. Desde 10.000 USD hacen falta dos aprobaciones de personas distintas."),
  li("**Pagos:** se registra el pago hecho por fuera (la plataforma no paga) y se reparte entre facturas aprobadas; admite pagos parciales."),
  li("**Antigüedad** y **exportar CSV** para el contador."),
  h2("10.5 Conciliación y rentabilidad"),
  ...fig("rentabilidad"),
  li("**Conciliación:** importar el extracto del banco en CSV; lo que tiene un solo candidato se concilia solo; lo demás se concilia a mano o se marca como «otro». Si el extracto ya se había importado en esa cuenta, solo entran los movimientos nuevos; si no trae ninguno nuevo, el sistema lo dice y no importa nada."),
  li("**Rentabilidad:** por instalación, lo esperado, lo cobrado, los costos (facturas de proveedor asignadas y gastos aprobados) y el margen. Los gastos de **material menor** y **herramienta** suman como materiales; gasolina, comida y hotel siguen como gastos de campo. La comisión del vendedor todavía no entra."),
  h2("10.6 Banca"),
  p("Menú **Banca** (Administrador y Contabilidad), como «Banking» de QuickBooks: las compras de las tarjetas y los movimientos de las cuentas de la empresa llegan solos, y cada uno se revisa para que quede en su obra."),
  n("**Conectar cuenta:** abre la ventana del banco (Chase, Amex, Bank of America…) donde la persona entra con su usuario. La plataforma nunca ve la clave del banco. Arriba quedan las cuentas y tarjetas con su saldo y cuándo se actualizaron; **Elegir cuentas** oculta las que no se quieren seguir (préstamos, hipoteca y ahorro para retiro llegan ocultas).", "l11"),
  n("**Por revisar:** cada movimiento nuevo con su fecha, descripción, cuenta y monto. Al abrirlo: **Agregar** como gasto con categoría y obra (lo de una obra entra solo a su costo del trabajo y a la rentabilidad), **Coincidir** con algo ya registrado (un gasto con recibo que subió el técnico, una factura de proveedor pagada) para no contarlo dos veces, o **Excluir** lo que no es de la operación. **Deshacer** lo devuelve a revisar.", "l11"),
  n("**Categorizados** y **Excluidos** guardan lo ya revisado; el buscador filtra por descripción o comercio y tocar una cuenta muestra solo sus movimientos.", "l11"),
  n("**Reglas:** si la descripción contiene un texto (por ejemplo, «HOME DEPOT»), se propone la categoría y la obra. Con **Agregar sola**, el gasto entra sin pasar por revisión. Los propuestos por reglas se pueden aceptar todos juntos.", "l11"),
  nota("Mientras no esté configurada la cuenta de Plaid de la empresa, aparece «La banca conectada se activa cuando se configure la cuenta de Plaid de la empresa». Desconectar un banco deja de traer movimientos y conserva lo ya revisado."),
  ...fig("banca"),
);

// --- 11 ---------------------------------------------------------------------------
add(
  h1("11. Gerencia y Administrador"),
  h2("11.1 Gerencia"),
  ...fig("reportes"),
  li("Consulta expedientes, proyectos, facturación, el **Monitor de técnicos** y los **Reportes** (comercial, operación y finanzas, con rango de fechas y exportación a CSV)."),
  li("**Qué reporte ve cada uno:** el comercial pide «Ver el tablero comercial» (Administrador, Administración y Gerencia); los de operación y finanzas, «Generar reportes» (Administrador, Contabilidad y Gerencia). La página muestra solo las pestañas que el rol puede ver."),
  li("Aprueba y programa el pago de facturas de proveedor y los ajustes de finanzas (umbral de doble aprobación, días de aviso, tope de gastos)."),
  li("Los datos sensibles (programa de beneficio, foto de identificación, datos bancarios) se le muestran ocultos."),
  h2("11.2 Administrador"),
  ...fig("equipo"),
  li("**Equipo:** invitar usuarios con su rol, editar nombre y rol, activar y desactivar (no se borran)."),
  li("**Roles y permisos:** qué puede hacer cada rol; se pueden crear roles nuevos."),
  li("**Auditoría:** quién hizo qué y cuándo (ingresos, cambios de etapa, firmas, aprobaciones…). Solo lectura."),
  li("Además ve y hace todo lo de los demás roles."),
);

// --- 12 ---------------------------------------------------------------------------
add(
  h1("12. Bodega"),
  p("La bodega lleva el material desde que entra hasta que se usa en una obra. Hay **una bodega** y **una camioneta por técnico**: el material que sobra de una obra larga se puede quedar en la camioneta. La administra **Administración** (el supervisor); el **técnico** pide material y llena el diario; **Contabilidad** y **Gerencia** consultan existencias."),
  h2("12.1 Existencias y catálogo"),
  ...fig("bodega_existencias"),
  li("**Importar catálogo:** se sube el Excel con la hoja «Catálogo». Los artículos nuevos entran con la cantidad de hoy como conteo inicial; los que ya existen se reconocen por su código (o, si se cargaron sin código, por el nombre) y solo se actualizan sus datos. Dos productos con el mismo nombre y distinto código de AC Pro quedan como dos artículos. Subir el mismo archivo dos veces no suma la existencia dos veces. Además de las columnas del cuestionario, reconoce **Código AC Pro**, **Número del fabricante** y **Marca**. Si una fila trae una categoría que no existe, se crea y el resultado de la carga lo avisa."),
  li("**Artículos:** nombre, código AC Pro (o la referencia del proveedor), número del fabricante, marca, categoría, unidad, costo, **precio de venta**, proveedor, mínimo y si lleva serial. Con el precio de venta, la lista muestra el **margen** de cada artículo (el formulario lo calcula mientras se escribe): es el price book para cotizar rápido. Sin precio de venta el artículo no entra al price book. Un artículo no se borra: se desactiva y deja de ofrecerse para pedir."),
  ...fig("bodega_articulo"),
  li("**Categorías:** en **Artículos › Categorías** se agregan, se renombran y se desactivan. Renombrar cambia el nombre en todos sus artículos. Desactivar la saca de las opciones para artículos nuevos; los que ya la tienen la conservan. No se borran, y «Otro» queda siempre activa. Arrancan con las del cuestionario más las del catálogo de AC Pro: termostatos, filtros, ventilación (B-Vent), PVC y drenaje, hierro negro y gas, repuestos, químicos y limpieza, y cintas y sellantes."),
  ...fig("bodega_categorias"),
  li("**Mínimo:** cuando la existencia llega al mínimo, el artículo sale «Bajo mínimo» y quien administra la bodega recibe un aviso."),
  li("**Movimientos:** entradas (compras), traslados de la bodega a una camioneta, devoluciones y ajustes de conteo. El libro no se edita: un error se corrige con el movimiento contrario. El material solo sale de la bodega con una orden de salida. La devolución de un artículo con obra no puede pasar de lo que salió para ella y no ha vuelto; si el artículo lleva serial, se devuelve con el serial de cada unidad, y solo vuelven los que salieron para esa obra y no están instalados."),
  li("**Seriales:** dónde está cada equipo con serial: **En bodega**, **Entregado a la obra** (con la obra y la orden de salida) o **Instalado**. Se busca por el serial o por el nombre del artículo. Un serial está en un solo lugar: no se entrega dos veces ni se instala en otra obra."),
  li("**Conteo físico:** se registra lo contado y la diferencia queda como ajuste en el libro. La bodega se cuenta cada mes: si pasan 30 días desde el último conteo (o desde la carga del catálogo), quien administra la bodega recibe el aviso «Toca contar la bodega», una vez por mes."),
  h2("12.2 Listas predefinidas"),
  p("Menú **Listas**: lo que siempre lleva un tipo de trabajo (por ejemplo, la instalación de un aire), con cantidad sugerida, medida o calibre, sección y si es obligatorio. Al aplicarla a una salida o a un presupuesto, cada uno recibe **su propia copia**: cambiar la lista después no cambia lo ya pedido."),
  h2("12.3 Órdenes de salida"),
  ...fig("bodega_salida"),
  n("**Armar:** el técnico (o Administración) toca **Nueva salida**, aplica una lista si quiere, ajusta cantidades y calibres, agrega lo que haga falta con **Agregar renglón** y elige la obra. Queda como borrador. Lo que trae la lista llega **agrupado por sección** y con **Obligatorio** en lo que sí o sí hay que llevar. Si se quita un obligatorio, la aplicación pide el motivo (por ejemplo, «ya hay en la camioneta»); el motivo queda en la orden, lo ve quien autoriza y se puede deshacer con **Volver a agregarlo**.", "l12"),
  n("**Buscar un artículo:** en el renglón se escribe parte del nombre, el código de AC Pro, el número del fabricante o la marca, y se toca el artículo en la lista. Se muestran los primeros 20 que coinciden; si no aparece, escriba más. Lo mismo sirve para buscar la obra.", "l12"),
  n("**Mandar a autorizar:** la orden recibe su número (SAL-2026-0001) y quien autoriza recibe un aviso.", "l12"),
  n("**Autorizar o rechazar:** lo hace otra persona, nunca quien la pidió. Para rechazar hay que escribir el motivo.", "l12"),
  n("**Entregar:** Bodega toca **Entregar** y confirma cuánto sale de cada renglón (de 0 a lo pedido). Si no hay existencia suficiente, entrega lo que hay. Lo que no sale queda en la orden como faltante con su motivo («Bodega entregó 6 de 9», «No había existencia en bodega»). Lo entregado se descuenta de la bodega y se carga como material de la obra. Si un artículo **lleva serial**, sale por unidades enteras y aparece un campo por unidad para anotar su serial; sin todos los seriales, o con uno repetido, no se entrega. Un serial que ya salió no se puede entregar otra vez. Si el serial no estaba registrado (el equipo que ya había en bodega), se registra al entregarlo.", "l12"),
  n("**Cargar la camioneta:** el técnico abre su orden entregada en el celular y marca **Lo llevo** en cada cosa que sube. La orden dice cuánto va cargado y cuántos obligatorios faltan, para que no se quede nada. La marca se puede quitar si se equivocó.", "l12"),
  ...fig("bodega_checklist"),
  ...fig("bodega_carga"),
  h2("12.4 Presupuesto de la obra y compras sugeridas"),
  li("En la ficha del proyecto, **Costo del trabajo**: el supervisor arma el presupuesto (a mano, desde una lista o desde una plantilla de costo) y lo aprueba. Al final se compara lo presupuestado con lo real: lo que salió de bodega, las compras cargadas a la obra, lo agregado desde **Banca** y los gastos de campo. Los gastos de material menor y de herramienta cuentan como materiales."),
  li("**Compras sugeridas** suma el material de los presupuestos aprobados de las obras abiertas, le resta lo que **ya salió para cada obra** (salidas de bodega y material del diario) y después lo que hay en bodega: lo que queda es lo que conviene comprar por adelantado. Una obra a medio surtir solo pide lo que le falta."),
  ...fig("bodega_compras"),
  h2("12.5 Diario de obra"),
  ...fig("bodega_diario"),
  p("Para trabajos de varios días: en la ficha del proyecto, **Registrar la jornada** guarda el día del técnico responsable, con sus **ayudantes** (los técnicos que fueron con él), horas, qué se hizo, hasta dónde se avanzó, qué material faltó, qué llevar al día siguiente y novedades. Cada jornada queda a nombre de quien la registró: solo él (o la oficina) la corrige. El material del día se busca en el catálogo igual que en la salida: si se elige de qué camioneta salió, se descuenta de ella; si se deja sin ubicación, solo queda anotado. Los gastos de campo aprobados de ese día aparecen solos en la jornada."),
  h2("12.6 Cambio de técnico, ayudantes y calendario de obras"),
  p("El personal rota. Cada obra tiene **un técnico responsable**, y es el único técnico que la llena: evidencias, checklist, equipos, firmas, diario y pedidos de material."),
  n("**Cambiar el técnico:** en el paso **Orden liberada**, Administración elige el otro técnico, la fecha desde la que sigue (por defecto, hoy) y toca **Cambiar técnico**. El nuevo continúa donde el otro terminó. Ahí mismo queda el historial: quién estuvo, desde y hasta cuándo. Mover la fecha es del permiso de despacho (`dispatch.manage`); poner o cambiar el técnico pide además «Asignar personas a proyectos» (`projects.assign`). Hoy los dos los tienen el Administrador y Administración; para dárselos a otro rol, se agregan en **Roles y permisos**.", "l13"),
  n("**El técnico anterior** sigue viendo la obra en **solo lectura**: lo que hizo él y lo que va haciendo el nuevo. No sube fotos, no marca el checklist, no registra jornadas ni pide material. En Proyectos la obra le aparece con «Solo lectura».", "l13"),
  n("**Lo que hizo cada uno es suyo:** una línea del checklist que marcó un técnico no la desmarca otro, y una jornada solo la corrige quien la registró. La oficina sí puede corregir.", "l13"),
  n("**Ayudantes:** al registrar la jornada, el responsable marca qué técnicos fueron con él. Los ayudantes ven la obra en solo lectura para saber a dónde ir y qué se está haciendo; no la llenan.", "l13"),
  ...fig("rotacion_solo_lectura"),
  p("**Calendario de obras** (menú Operación de campo): por mes o por semana, cada jornada registrada con la obra, el técnico, sus ayudantes y hasta dónde se avanzó; punteado, el día en que un técnico toma una obra. Al tocar una entrada se abre la obra. La oficina ve todo y puede filtrar por técnico; el técnico ve lo suyo. En el celular se ve como lista por día."),
  ...fig("calendario_obras"),
);

// --- 13 ---------------------------------------------------------------------------
add(
  h1("13. Turnos, asistencia y mapa"),
  p("Menú **Turnos y asistencia**. Las horas se marcan con un botón; la ubicación se guarda solo en esas marcas (no hay rastreo continuo) y ninguna marca depende de tener señal en ese momento. Las reglas (tolerancias, extras, retención) son valores por defecto que Don Aldo todavía debe confirmar y se cambian sin programar."),
  h2("13.1 Mi turno (todos los roles)"),
  li("**Al entrar a la app**, si tiene un turno hoy y no ha marcado, aparece una ventana que no se puede cerrar: su turno, la obra, si va tarde y qué ubicación se guarda. Debajo: **INICIAR TURNO**, **No puedo iniciar: registrar novedad** y **Cerrar sesión**."),
  li("**Iniciar:** el navegador pide permiso de ubicación. Si lo niega o no hay GPS, el turno inicia igual y queda «sin ubicación»; nunca se marca ausente por eso."),
  li("**Durante el turno**, en **Mi turno**: **En camino**, **Llegué** y **Salida de obra**; **Pausa** y **Reanudar** con motivo; **Registrar novedad**. Sin señal, las marcas esperan en el teléfono y una franja dice cuántas faltan por enviar; se envían solas al volver la señal, sin duplicarse."),
  li("**FINALIZAR TURNO** muestra antes un resumen: entrada y salida, pausas, horas efectivas y diferencia con la malla, con campo de observaciones. Salir de la app con el turno abierto pide finalizarlo; lo que quede abierto se regulariza con una novedad."),
  ...fig("mi_turno"),
  h2("13.2 Malla de turnos (Administrador y Administración)"),
  li("Programa turnos por persona y día, con hora de entrada y salida (puede cruzar medianoche), descanso y obra. **Copiar a la semana siguiente** repite la semana y salta los que choquen."),
  li("**Reglas de asistencia:** tolerancia de entrada y de salida (10 min), extras desde 8 h al día y 40 h a la semana (0 apaga), ubicación cada N minutos con la app abierta (0 = solo en las marcas), días para borrar coordenadas (90), si las pausas se pagan y si se bloquea el trabajo de campo hasta iniciar el turno (apagado)."),
  li("**Motivos de novedad:** la lista que se elige al registrar una novedad; uno que ya no se usa se desactiva."),
  li("**Borrar ubicaciones de una persona:** borra ya las coordenadas de todas sus marcas, sin esperar la retención. Las horas quedan y el borrado queda en la auditoría."),
  ...fig("malla_turnos"),
  h2("13.3 Panel de asistencia, novedades y nómina"),
  li("**Panel de asistencia** (Administrador, Administración, Contabilidad y Gerencia): personal programado, turnos iniciados y pendientes, llegadas tarde, salidas anticipadas, turnos incompletos, horas programadas, registradas y aprobadas, novedades pendientes y cumplimiento de la malla, con gráficas por persona y por día. Separa tres cosas: si el turno está activo, si hay ubicación reciente y si está verificado; quien no tiene señal no aparece como ausente."),
  li("**Novedades y horas:** Administración aprueba o rechaza novedades y correcciones y aprueba las horas. Nadie aprueba las suyas. Cada corrección guarda el valor original."),
  li("**Nómina:** por período, una fila por persona con horas programadas, registradas, pausas, extras diarias y semanales, aprobadas, ausencias, tardanzas y correcciones; en Excel o PDF. Cerrar el período (Administrador y Contabilidad) bloquea los cambios de esas fechas; reabrirlo pide motivo. El sistema no calcula pagos."),
  ...fig("panel_asistencia"),
  ...fig("nomina"),
  h2("13.4 Mapa operativo"),
  p("**Mapa operativo** (menú Turnos y asistencia) muestra las obras como pines por estado y al personal en su última ubicación conocida, con cuánto hace que se tomó. Se actualiza cada 30 segundos. Filtros: obras abiertas o un día del calendario, persona, cliente y estado. **Orden sugerido del día** ordena las obras de una persona por distancia en línea recta y abre la ruta en Google Maps."),
  h2("13.5 De dónde sale el punto de la obra"),
  li("**El GPS de la visita:** cuando el vendedor registra la visita con el celular y da permiso de ubicación, ese punto pasa a la obra al aprobarse el expediente. Es el más exacto."),
  li("**Obras sin ubicar:** si la visita no tomó GPS (no se dio permiso, la obra se creó a mano o son datos de prueba), la obra aparece abajo del mapa en **Obras sin ubicar** con el aviso «No tienen el GPS de la visita del vendedor». Es normal y se arregla así:"),
  li("**Ubicar por dirección:** pone en el mapa, de una vez, las obras sin ubicar usando su dirección (hasta 25 por vez). La busca el geocodificador del Censo de EE. UU.: solo se le envía la calle, la ciudad, el estado y el ZIP, nunca el nombre del cliente. El punto queda en la calle del parque, no en el espacio exacto.", 1),
  li("**Fijar en el mapa:** para la que no se encuentre por dirección, o para corregir un punto: tóquelo y luego toque el lugar en el mapa.", 1),
  li("Las dos acciones las hace quien puede editar obras (Administrador y Administración). Una obra que ya tiene punto no se cambia al ubicar por dirección. Cada cambio queda en la auditoría."),
  li("En la ficha de la obra, **Ubicación de la obra** muestra el mismo punto, el técnico responsable y la distancia en línea recta, con **Cómo llegar** (Google Maps) y los mismos botones."),
  ...fig("mapa_operativo"),
);

// --- 14 ---------------------------------------------------------------------------
add(
  h1("14. Guía de pruebas sugerida"),
  h2("Prueba 1 — Un expediente de punta a punta"),
  n("Vendedor: tocar una puerta con el código postal de una zona de cobro, llenar el formulario con fotos, firmar y enviar a revisión.", "l5"),
  n("Administración: en Por revisar › Documentos, aceptar los documentos y aprobar con un código. Verificar que nació el proyecto.", "l5"),
  n("Administración: subir el permiso radicado y luego el firmado por el inspector; asignar técnico y fecha.", "l5"),
  n("Técnico (en el celular): desde la Agenda, llenar el checklist con fotos, agregar y guardar los equipos, firmar el técnico y el cliente (probar las dos formas) y cerrar.", "l5"),
  n("Administración: confirmar el acta desde Por revisar › Actas por confirmar; agendar y aprobar la inspección; crear el cobro desde Cobros por crear.", "l5"),
  n("Contabilidad: radicar, registrar un rechazo y refacturar, radicar otra vez y registrar el pago. Administración: cerrar el expediente y revisar su Historial.", "l5"),
  h2("Prueba 2 — Lo que no se debe poder hacer"),
  li("El vendedor no ve expedientes de otros ni puede aprobar los suyos."),
  li("El técnico solo ve sus órdenes; no ve expedientes ni la bandeja Por revisar; no firma ni descarga el acta de otra orden."),
  li("No se puede cerrar la instalación sin las fotos obligatorias ni sin guardar los equipos."),
  li("No se puede crear el cobro sin el acta confirmada, ni a un programa distinto al del expediente."),
  li("Gerencia no puede guardar cambios fuera de sus aprobaciones."),
  h2("Prueba 3 — Celular y señal"),
  li("Recorrer el acta en un teléfono con una mano: menús, tablas como tarjetas, cámara y firma."),
  li("Quitar la señal a mitad de un paso: debe avisar y no perder lo escrito."),
);

// --- 15 ---------------------------------------------------------------------------
add(
  h1("15. Cómo reportar un problema"),
  li("Usuario y rol con el que pasó."),
  li("Qué esperaba y qué pasó, y si bloquea el trabajo o es solo visual."),
  li("Los pasos exactos para repetirlo: pantalla, expediente o proyecto y datos usados."),
  li("Captura o video corto, navegador, dispositivo y fecha y hora."),
);

// --- 16 ---------------------------------------------------------------------------
add(
  h1("16. Lo que todavía no hace"),
  li("Órdenes de compra a proveedores y precios por proveedor. Planear de antemano qué técnico va cada día a una obra (hoy se ve lo que pasó y quién es el responsable)."),
  li("Pagar a proveedores desde la plataforma (solo registra los pagos hechos por fuera) y los 1099. La contabilidad completa para dejar QuickBooks (plan de cuentas, estados de resultados y balance) está en diseño; no se sincroniza con QuickBooks."),
  li("El cobro en línea y la banca conectada funcionan en modo de prueba hasta que la empresa abra sus cuentas de Stripe y de Plaid."),
  li("Llenar automáticamente los formularios municipales y sincronizar con Microsoft Forms."),
  li("Trabajar sin conexión; la comisión del vendedor en la rentabilidad."),
  li("SMS reales hasta activar el proveedor (hoy en modo de prueba). Las fotos y documentos se guardan en el servidor de pruebas."),
);

const doc = new Document({
  features: { updateFields: true },
  styles: { default: { document: { run: { font: FONT, size: 21 } } } },
  numbering: { config: [
    { reference: "v", levels: [
      { level: 0, format: LevelFormat.BULLET, text: "•", alignment: AlignmentType.LEFT, style: { paragraph: { indent: { left: 500, hanging: 260 } } } },
      { level: 1, format: LevelFormat.BULLET, text: "–", alignment: AlignmentType.LEFT, style: { paragraph: { indent: { left: 1000, hanging: 260 } } } },
    ] },
    ...LISTAS.map((ref) => ({ reference: ref, levels: [
      { level: 0, format: LevelFormat.DECIMAL, text: "%1.", alignment: AlignmentType.LEFT, style: { paragraph: { indent: { left: 500, hanging: 320 } } } },
    ] })),
  ] },
  sections: [{
    properties: { page: { size: { width: 12240, height: 15840 }, margin: { top: 1300, bottom: 1300, left: 1440, right: 1440 } } },
    footers: { default: new Footer({ children: [new Paragraph({ alignment: AlignmentType.RIGHT, children: [
      new TextRun({ text: "Manual de usuario · PAP.CRM Delta HVAC · página ", font: FONT, size: 16, color: GRIS }),
      new TextRun({ children: [PageNumber.CURRENT], font: FONT, size: 16, color: GRIS }),
    ] })] }) },
    children: c,
  }],
});

Packer.toBuffer(doc).then((buf) => {
  const salida = process.env.SALIDA || path.join(__dirname, "..", "Manual_Usuario_CRM_Delta_HVAC.docx");
  fs.writeFileSync(salida, buf);
  console.log("ok", salida, figura, "figuras");
});
