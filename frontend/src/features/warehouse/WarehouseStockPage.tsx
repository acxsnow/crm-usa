import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { DropLabel, FileDrop, HEIC_ACCEPT, useFileDrop } from "@/components/FileDrop";
import { shrinkImage } from "@/lib/shrinkImage";
import { formatMoney } from "@/lib/format";

import "../billing/billing.css";
import "../programs/programs.css";
import "../notifications/notifications.css";
import "../finance/finance.css";
import { PaginatedTable, RowAction, RowActions } from "@/components/DataTable";
import { Link } from "react-router-dom";
import { StockMoveForm } from "./StockMoveForm";
import { FilterBar, type FilterFieldDef } from "@/components/FilterBar";
import { useAuth } from "@/features/auth/AuthContext";
import { apiErrorMessage } from "@/features/field-ops/module5Api";
import { usePaginatedQuery } from "@/lib/usePaginatedQuery";
import {
  backfillItemImages,
  fetchItemImageBlobUrl,
  importCatalog,
  removeItemImage,
  searchItemImage,
  stockSummary,
  uploadItemImage,
  warehouseCatalogs,
  warehouseKeys,
  type ImportResult,
  type WarehouseItem,
} from "./api";

const PAGE_SIZE = 25;
const FOTO_ACCEPT = `image/jpeg,image/png,image/webp,${HEIC_ACCEPT}`;

/**
 * Existencias de la bodega (Fase 0 del plan control-bodega).
 *
 * Es la pantalla del conteo del fin de semana: qué hay hoy, dónde está (bodega
 * o camioneta) y qué está en o por debajo del mínimo. El saldo no se escribe a
 * mano: cambia por la carga del Excel, las compras recibidas, los conteos, las
 * órdenes de salida autorizadas y, desde aquí, los traslados a una camioneta y
 * los ajustes con motivo (26 nov 2026). Todo queda en el libro de movimientos.
 */
export function WarehouseStockPage() {
  const { t } = useTranslation("warehouse");
  const { hasPermission } = useAuth();
  const { data: cat } = useQuery({ queryKey: warehouseKeys.catalogs, queryFn: warehouseCatalogs, staleTime: Infinity });
  const [filtros, setFiltros] = useState<Record<string, string>>({});
  const [importar, setImportar] = useState(false);
  // Traslado o ajuste del artículo elegido (26 nov 2026).
  const [mover, setMover] = useState<{ item: WarehouseItem; mode: "traslado" | "ajuste" } | null>(null);
  const puedeMover = hasPermission("warehouse.manage");
  const qc = useQueryClient();
  const [aviso, setAviso] = useState<{ ok: boolean; text: string } | null>(null);
  const refrescar = () => qc.invalidateQueries({ queryKey: warehouseKeys.stock });
  const fallo = (e: unknown) => setAviso({ ok: false, text: apiErrorMessage(e) });
  const barrido = useMutation({
    mutationFn: backfillItemImages,
    onSuccess: (r) => setAviso(r.queued ? { ok: true, text: t("stock.photoBackfillQueued") } : { ok: false, text: t("stock.photoBackfillFailed") }),
    onError: fallo,
  });
  // Artículo con foto en curso (buscar o subir): bloquea sus acciones de foto.
  const [fotoEnCurso, setFotoEnCurso] = useState<string | null>(null);
  const buscar = useMutation({
    mutationFn: searchItemImage,
    onMutate: (id: string) => setFotoEnCurso(id),
    onSettled: () => setFotoEnCurso(null),
    onSuccess: () => {
      setAviso({ ok: true, text: t("stock.photoSearching") });
      // La búsqueda corre en Celery; refresca al terminar, sin recargar la página.
      [3000, 7000, 12000].forEach((ms) => setTimeout(refrescar, ms));
    },
    onError: fallo,
  });
  const subirFoto = useMutation({
    mutationFn: ({ id, file }: { id: string; file: File }) => uploadItemImage(id, file),
    onMutate: ({ id }) => setFotoEnCurso(id),
    onSettled: () => setFotoEnCurso(null),
    onSuccess: () => { setAviso(null); refrescar(); },
    onError: fallo,
  });
  const quitarFoto = useMutation({
    mutationFn: removeItemImage,
    onSuccess: () => { setAviso(null); refrescar(); },
    onError: fallo,
  });

  const params = {
    q: filtros.q || undefined,
    category: filtros.category || undefined,
    low_only: filtros.low_only ? true : undefined,
  };
  const lista = usePaginatedQuery<WarehouseItem>({
    key: warehouseKeys.stock, path: "/warehouse/stock", pageSize: PAGE_SIZE, params,
  });
  const { data: resumen } = useQuery({ queryKey: warehouseKeys.summary, queryFn: stockSummary });

  const campos: FilterFieldDef[] = [
    { key: "q", label: t("stock.search"), type: "text", placeholder: t("stock.searchPlaceholder") },
    {
      key: "category", label: t("stock.category"), type: "select",
      options: Object.entries(cat?.categories ?? {}).map(([value, label]) => ({ value, label })),
    },
    { key: "low_only", label: t("stock.stockLabel"), type: "select", options: [{ value: "1", label: t("stock.atOrBelowMin") }] },
  ];

  return (
    <div className="billing-page notices-page fin-page">
      <header className="billing-head">
        <div>
          <h1>{t("stock.title")}</h1>
          <p>{t("stock.lead")}</p>
        </div>
        {hasPermission("warehouse.manage") && (
          <div className="acta-actions">
            <Link className="acta-btn" to="/warehouse/receipts">{t("stock.receive")}</Link>
            {hasPermission("warehouse.count") && <Link className="acta-btn" to="/warehouse/counts">{t("stock.count")}</Link>}
            <button type="button" className="acta-btn" disabled={barrido.isPending} onClick={() => barrido.mutate()}>
              {t("stock.photoBackfill")}
            </button>
            <button type="button" className="acta-btn is-primary" onClick={() => setImportar((v) => !v)}>
              {importar ? t("stock.close") : t("stock.import")}
            </button>
          </div>
        )}
      </header>

      {aviso && <p className={aviso.ok ? "info-banner" : "form-error"} role={aviso.ok ? "status" : "alert"}>{aviso.text}</p>}
      {importar && <ImportCatalog onClose={() => setImportar(false)} />}
      {mover && (
        <StockMoveForm key={`${mover.item.id}-${mover.mode}`} mode={mover.mode} onClose={() => setMover(null)}
          item={lista.items.find((i) => i.id === mover.item.id) ?? mover.item} />
      )}

      <div className="fin-kpis">
        <div className="fin-kpi"><small>{t("stock.activeItems")}</small><strong>{lista.total}</strong></div>
        <button type="button" aria-pressed={!!filtros.low_only}
          className={`fin-kpi stock-kpi-btn${(resumen?.low_count ?? 0) > 0 ? " is-alert" : ""}${filtros.low_only ? " is-active" : ""}`}
          onClick={() => setFiltros((f) => ({ ...f, low_only: f.low_only ? "" : "1" }))}>
          <small>{t("stock.atOrBelowMin")}</small><strong>{resumen?.low_count ?? 0}</strong>
        </button>
      </div>

      <article className="acta">
        <FilterBar fields={campos} values={filtros} onApply={setFiltros} onClear={() => setFiltros({})} />
        <PaginatedTable list={lista} getRowKey={(i) => i.id}
          emptyMessage={t("stock.empty")}
          rowClassName={(i) => (i.below_minimum ? "fin-overdue" : undefined)}
          columns={[
            { key: "articulo", header: t("stock.item"), render: (i) => (
              <ItemCell item={i} canUpload={puedeMover} accept={FOTO_ACCEPT}
                onFile={async (file) => subirFoto.mutate({ id: i.id, file: await shrinkImage(file) })}
                onReject={() => setAviso({ ok: false, text: t("stock.photoBadType") })} />
            ) },
            { key: "categoria", header: t("stock.category"), render: (i) => i.category_label },
            { key: "existencia", header: t("stock.stockLabel"), className: "mono", render: (i) => (
              <>
                {i.total_quantity} <small>{i.unit_label}</small>
                {i.below_minimum && <span className="billing-chip is-rejected">{t("stock.belowMin")}</span>}
              </>
            ) },
            { key: "minimo", header: t("stock.minimum"), className: "mono", render: (i) => i.min_quantity ?? "—" },
            { key: "donde", header: t("stock.where"), render: (i) => (i.by_location.length === 0 ? "—" : i.by_location.map((l) => (
              <small key={l.location_id}>{l.name}: {l.quantity}</small>
            ))) },
            { key: "valor", header: t("stock.value"), className: "mono", render: (i) => formatMoney(i.value) },
            ...(puedeMover ? [{ key: "acciones", header: "", render: (i: WarehouseItem) => (
              <RowActions>
                <RowAction onClick={() => { setMover({ item: i, mode: "traslado" }); window.scrollTo({ top: 0, behavior: "smooth" }); }}
                  disabled={Number(i.total_quantity) <= 0}>{t("stock.transfer")}</RowAction>
                <RowAction onClick={() => { setMover({ item: i, mode: "ajuste" }); window.scrollTo({ top: 0, behavior: "smooth" }); }}>{t("stock.adjust")}</RowAction>
                <RowAction onClick={() => buscar.mutate(i.id)} disabled={fotoEnCurso === i.id}>{t("stock.photoSearch")}</RowAction>
                <FileDrop className="acta-link" accept={FOTO_ACCEPT} disabled={fotoEnCurso === i.id}
                  onFile={(file) => subirFoto.mutate({ id: i.id, file })}>{t("stock.photoUpload")}</FileDrop>
                {i.has_image && <RowAction onClick={() => quitarFoto.mutate(i.id)}>{t("stock.photoRemove")}</RowAction>}
              </RowActions>
            ) }] : []),
          ]} />
      </article>
    </div>
  );
}

/** Celda del artículo: miniatura + datos, y zona para soltar una foto sobre la fila. */
function ItemCell({ item, canUpload, accept, onFile, onReject }: {
  item: WarehouseItem; canUpload: boolean; accept: string;
  onFile: (f: File) => void; onReject: () => void;
}) {
  const { t } = useTranslation("warehouse");
  const { dragging, dropProps } = useFileDrop({
    accept, disabled: !canUpload, onFiles: (fs) => (fs[0] ? onFile(fs[0]) : onReject()),
  });
  return (
    <div className={"stock-item-cell" + (dragging && canUpload ? " is-over" : "")} {...(canUpload ? dropProps : {})}>
      <ItemThumb item={item} />
      <div className="stock-item-text">
        <strong>{item.name}</strong>
        <small>{[item.sku ? t("stock.ref", { sku: item.sku }) : null, item.supplier_name].filter(Boolean).join(" · ") || "—"}</small>
        {item.has_serial && <small>{t("stock.serialized")}</small>}
        {canUpload && dragging && <small className="stock-drop-hint">{t("stock.photoDragHint")}</small>}
      </div>
    </div>
  );
}

/** Miniatura de referencia: baja la foto con la sesión (blob) y revoca el URL al salir. */
function ItemThumb({ item }: { item: WarehouseItem }) {
  const { t } = useTranslation("warehouse");
  const [url, setUrl] = useState<string | null>(null);
  const [zoom, setZoom] = useState(false);
  useEffect(() => {
    if (!item.has_image) { setUrl(null); return; }
    let vivo = true;
    let obj: string | null = null;
    fetchItemImageBlobUrl(item.id, item.image_version).then((u) => { obj = u; if (vivo) setUrl(u); else URL.revokeObjectURL(u); }).catch(() => undefined);
    return () => { vivo = false; if (obj) URL.revokeObjectURL(obj); };
  }, [item.id, item.has_image, item.image_version]);
  useEffect(() => {
    if (!zoom) return;
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setZoom(false); };
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [zoom]);
  const caja = { width: 72, height: 72, flex: "0 0 72px", borderRadius: 8, objectFit: "cover" as const };
  if (!url) {
    return <span role="img" aria-label={t("stock.noPhoto")} title={t("stock.noPhoto")}
        style={{ ...caja, display: "inline-flex", alignItems: "center", justifyContent: "center", background: "#eef0f3", color: "#8a93a0" }}>
        <svg width="34" height="34" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
          <rect x="3" y="5" width="18" height="14" rx="2" /><circle cx="9" cy="11" r="2" /><path d="m21 16-5-5-9 8" />
        </svg>
      </span>;
  }
  return (
    <>
      <button type="button" onClick={() => setZoom(true)} title={t("stock.photoZoom")}
        style={{ padding: 0, border: 0, background: "transparent", cursor: "zoom-in", lineHeight: 0, borderRadius: 8 }}>
        <img src={url} alt={t("stock.photo")} loading="lazy" style={caja}
          title={item.image_license ? t("stock.photoLicense", { license: item.image_license }) : undefined} />
      </button>
      {zoom && (
        <div role="dialog" aria-modal="true" aria-label={t("stock.photoZoom")} onClick={() => setZoom(false)}
          style={{ position: "fixed", inset: 0, zIndex: 1000, background: "rgba(0,0,0,.8)", display: "flex",
            alignItems: "center", justifyContent: "center", padding: 24, cursor: "zoom-out" }}>
          <img src={url} alt={t("stock.photo")}
            style={{ maxWidth: "90vw", maxHeight: "90vh", borderRadius: 8, boxShadow: "0 8px 40px rgba(0,0,0,.5)" }} />
        </div>
      )}
    </>
  );
}

/**
 * Carga del Excel del cliente. El mismo archivo se sube el fin de semana del
 * conteo: los artículos nuevos entran con su cantidad como conteo inicial y a
 * los que ya existen se les actualizan los datos por su referencia (SKU).
 */
function ImportCatalog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation("warehouse");
  const qc = useQueryClient();
  const [archivo, setArchivo] = useState<File | null>(null);
  const [reemplazar, setReemplazar] = useState(false);
  const [resultado, setResultado] = useState<ImportResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const subir = useMutation({
    mutationFn: () => importCatalog(archivo as File, reemplazar),
    onSuccess: (r) => {
      setError(null);
      setResultado(r);
      [warehouseKeys.stock, warehouseKeys.items, warehouseKeys.summary, warehouseKeys.catalogs, warehouseKeys.categories].forEach((key) =>
        qc.invalidateQueries({ queryKey: key }));
    },
    onError: (e) => { setResultado(null); setError(apiErrorMessage(e)); },
  });
  return (
    <article className="acta fin-form fin-box">
      <h3 className="acta-section-title">{t("stock.importTitle")}</h3>
      <p className="acta-lead">{t("stock.importLead")}</p>
      <div className="form-field">
        <label className="form-label" htmlFor="wh-file">{t("stock.file")}</label>
        <FileDrop id="wh-file" accept=".xlsx" shrink={false} className={"file-drop" + (archivo ? " has-file" : "")}
          onFile={(f) => setArchivo(f)}><DropLabel file={archivo} /></FileDrop>
      </div>
      <label className="billing-check">
        <input type="checkbox" checked={reemplazar} onChange={(e) => setReemplazar(e.target.checked)} />
        {t("stock.replace")}
      </label>
      {error && <p className="form-error" role="alert">{error}</p>}
      {resultado && (
        <div className="info-banner" role="status">
          {t("stock.result", { sheet: resultado.sheet, read: resultado.rows_read, created: resultado.creados, updated: resultado.actualizados, initial: resultado.conteo_inicial })}
          {resultado.categorias_nuevas?.length > 0 && (
            <p>{t("stock.newCategories", { list: resultado.categorias_nuevas.join(", ") })}</p>
          )}
          {resultado.errores.length > 0 && (
            <ul>{resultado.errores.slice(0, 10).map((e) => <li key={e.fila}>{t("stock.row", { row: e.fila, error: e.error })}</li>)}</ul>
          )}
          {resultado.errores.length > 10 && <p>{t("stock.moreRows", { count: resultado.errores.length - 10 })}</p>}
        </div>
      )}
      <div className="acta-actions">
        <button type="button" className="acta-btn is-primary" disabled={!archivo || subir.isPending} onClick={() => subir.mutate()}>
          {subir.isPending ? t("stock.loading") : t("stock.upload")}
        </button>
        <button type="button" className="acta-btn is-quiet" onClick={onClose}>{t("stock.close")}</button>
      </div>
    </article>
  );
}
