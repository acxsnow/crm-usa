/**
 * Visor de archivos dentro de la página (foto, video o PDF). Antes «Ver» abría
 * una pestaña nueva después de descargar el archivo: el celular la bloqueaba
 * por no salir directo del toque y, abierta desde el ícono (modo app), la
 * pestaña con el archivo local quedaba en blanco. Ahora se muestra encima de la
 * pantalla, con «Cerrar» y «Descargar».
 */
import i18n from "@/i18n";

export function showFile(blob: Blob, name = i18n.t("file.defaultName")) {
  const url = URL.createObjectURL(blob);
  const tipo = blob.type || "";
  const capa = document.createElement("div");
  capa.className = "file-viewer";
  capa.setAttribute("role", "dialog");
  capa.setAttribute("aria-modal", "true");
  capa.setAttribute("aria-label", i18n.t("file.view"));

  const barra = document.createElement("div");
  barra.className = "file-viewer-bar";
  const bajar = document.createElement("a");
  bajar.href = url;
  bajar.download = name;
  bajar.textContent = i18n.t("actions.download");
  bajar.className = "file-viewer-btn";
  const cerrar = document.createElement("button");
  cerrar.type = "button";
  cerrar.textContent = i18n.t("actions.close");
  cerrar.className = "file-viewer-btn is-primary";
  barra.append(bajar, cerrar);

  let cuerpo: HTMLElement;
  let soltarZoom = () => {};
  if (tipo.startsWith("image/")) {
    const img = document.createElement("img");
    img.src = url;
    img.alt = name;
    const zoom = zoomable(img);
    barra.prepend(zoom.controles);
    soltarZoom = zoom.soltar;
    cuerpo = zoom.escenario;
  } else if (tipo.startsWith("video/")) {
    const v = document.createElement("video");
    v.src = url;
    v.controls = true;
    v.playsInline = true;
    cuerpo = v;
  } else if (tipo === "application/pdf") {
    const f = document.createElement("iframe");
    f.src = url;
    f.title = name;
    cuerpo = f;
  } else {
    const p = document.createElement("p");
    p.textContent = i18n.t("file.cannotDisplay");
    cuerpo = p;
  }
  cuerpo.classList.add("file-viewer-body");
  capa.append(barra, cuerpo);

  const salir = () => {
    soltarZoom();
    capa.remove();
    document.removeEventListener("keydown", tecla);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const tecla = (e: KeyboardEvent) => { if (e.key === "Escape") salir(); };
  cerrar.addEventListener("click", salir);
  capa.addEventListener("click", (e) => { if (e.target === capa) salir(); });
  document.addEventListener("keydown", tecla);
  document.body.append(capa);
  cerrar.focus();
}

const ZOOM_MIN = 1;
const ZOOM_MAX = 5;

/**
 * Ampliar la foto (pedido del cliente, 17 dic 2026: «las fotos no dejan
 * ampliar»). La app bloquea el zoom del navegador (`maximum-scale=1`, para que
 * el iPhone no se acerque al tocar un campo), así que el visor trae el suyo:
 * pellizco con dos dedos, doble toque o doble clic, rueda del ratón y botones
 * − / + / «Ajustar». La foto crece de tamaño de verdad (no con `transform`) para
 * que se pueda recorrer arrastrando o con las barras.
 */
export function zoomable(img: HTMLImageElement) {
  const escenario = document.createElement("div");
  escenario.className = "file-viewer-stage";
  escenario.append(img);
  img.draggable = false;

  const controles = document.createElement("div");
  controles.className = "file-viewer-zoom";
  const boton = (texto: string, etiqueta: string) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "file-viewer-btn is-icon";
    b.textContent = texto;
    b.setAttribute("aria-label", etiqueta);
    b.title = etiqueta;
    controles.append(b);
    return b;
  };
  const menos = boton("−", i18n.t("file.zoomOut"));
  const nivel = document.createElement("span");
  nivel.className = "file-viewer-zoom-level";
  nivel.setAttribute("aria-live", "polite");
  controles.append(nivel);
  const mas = boton("+", i18n.t("file.zoomIn"));
  const ajustar = boton("⤢", i18n.t("file.zoomFit"));

  let zoom = 1;
  let base = { w: 0, h: 0 }; // tamaño de la foto ajustada a la pantalla

  const medirBase = () => {
    const anterior = zoom;
    img.style.width = "";
    img.style.height = "";
    img.classList.remove("is-zoomed");
    const r = img.getBoundingClientRect();
    base = { w: r.width, h: r.height };
    if (anterior > 1) aplicar(anterior);
  };

  /** Cambia el zoom manteniendo quieto el punto (x, y) de la pantalla. */
  function aplicar(nuevo: number, x?: number, y?: number) {
    nuevo = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, nuevo));
    const caja = escenario.getBoundingClientRect();
    const px = (x ?? caja.left + caja.width / 2) - caja.left;
    const py = (y ?? caja.top + caja.height / 2) - caja.top;
    const fx = (escenario.scrollLeft + px) / Math.max(1, escenario.scrollWidth);
    const fy = (escenario.scrollTop + py) / Math.max(1, escenario.scrollHeight);
    zoom = nuevo;
    if (zoom === 1) {
      img.classList.remove("is-zoomed");
      img.style.width = "";
      img.style.height = "";
    } else {
      img.classList.add("is-zoomed");
      img.style.width = `${base.w * zoom}px`;
      img.style.height = `${base.h * zoom}px`;
      escenario.scrollLeft = fx * escenario.scrollWidth - px;
      escenario.scrollTop = fy * escenario.scrollHeight - py;
    }
    nivel.textContent = `${Math.round(zoom * 100)}%`;
    menos.disabled = zoom <= ZOOM_MIN;
    mas.disabled = zoom >= ZOOM_MAX;
    ajustar.disabled = zoom === 1;
  }

  img.addEventListener("load", () => { medirBase(); aplicar(1); });
  const alCambiarTamano = () => { if (base.w) medirBase(); };
  window.addEventListener("resize", alCambiarTamano);

  menos.addEventListener("click", () => aplicar(zoom / 1.5));
  mas.addEventListener("click", () => aplicar(zoom * 1.5));
  ajustar.addEventListener("click", () => aplicar(1));
  let ultimoTipo = "mouse";
  escenario.addEventListener("dblclick", (e) => {
    if (ultimoTipo === "touch") return; // en el celular lo maneja el doble toque de abajo
    aplicar(zoom > 1 ? 1 : 2.5, e.clientX, e.clientY);
  });
  escenario.addEventListener("wheel", (e) => {
    e.preventDefault();
    aplicar(zoom * Math.exp(-e.deltaY * 0.0015), e.clientX, e.clientY);
  }, { passive: false });

  // Dedos y ratón: con uno se arrastra la foto ampliada, con dos se pellizca.
  const punteros = new Map<number, { x: number; y: number }>();
  let pellizco: { dist: number; zoom: number } | null = null;
  let ultimoToque = 0;
  const distancia = () => {
    const [a, b] = [...punteros.values()];
    return Math.hypot(a.x - b.x, a.y - b.y);
  };
  escenario.addEventListener("pointerdown", (e) => {
    ultimoTipo = e.pointerType;
    try { escenario.setPointerCapture(e.pointerId); } catch { /* puntero ya suelto: se sigue sin captura */ }
    punteros.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (punteros.size === 2) pellizco = { dist: distancia(), zoom };
    if (e.pointerType === "touch" && punteros.size === 1) {
      // Doble toque (el celular no siempre manda dblclick).
      const ahora = Date.now();
      if (ahora - ultimoToque < 300) aplicar(zoom > 1 ? 1 : 2.5, e.clientX, e.clientY);
      ultimoToque = ahora;
    }
  });
  escenario.addEventListener("pointermove", (e) => {
    const antes = punteros.get(e.pointerId);
    if (!antes) return;
    punteros.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (punteros.size === 2 && pellizco) {
      const [a, b] = [...punteros.values()];
      if (pellizco.dist > 0) aplicar(pellizco.zoom * (distancia() / pellizco.dist), (a.x + b.x) / 2, (a.y + b.y) / 2);
    } else if (punteros.size === 1 && zoom > 1) {
      escenario.scrollLeft -= e.clientX - antes.x;
      escenario.scrollTop -= e.clientY - antes.y;
    }
  });
  const soltarPuntero = (e: PointerEvent) => {
    punteros.delete(e.pointerId);
    if (punteros.size < 2) pellizco = null;
  };
  escenario.addEventListener("pointerup", soltarPuntero);
  escenario.addEventListener("pointercancel", soltarPuntero);

  aplicar(1);
  return { escenario, controles, soltar: () => window.removeEventListener("resize", alCambiarTamano) };
}
