import { useState } from "react";
import { DataTable, RowAction, RowActions } from "@/components/DataTable";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import i18n from "@/i18n";
import { currentLocale, formatMoney } from "@/lib/format";

import { PaginationControls } from "@/components/PaginationControls";
import { useAuth } from "@/features/auth/AuthContext";
import { apiErrorMessage, localISODate, useInstallers } from "@/features/field-ops/module5Api";
import { usePaginatedQuery } from "@/lib/usePaginatedQuery";
import { ItemPicker, useWarehouseItems } from "./ItemPicker";
import {
  listDayLogHelpers,
  saveDayLog,
  warehouseKeys,
  type DayLog,
  type DayLogMaterial,
  type WarehouseItem,
} from "./api";

const POR_PAGINA = 10;

function dinero(valor: string | null | undefined): string {
  if (!valor) return "—";
  return formatMoney(valor);
}

/** «2026-10-21» → «Wednesday, October 21» o «miércoles, 21 de octubre». */
function diaLargo(iso: string | null): string {
  if (!iso) return i18n.t("warehouse:daylog.noDate");
  return new Date(`${iso}T12:00:00`).toLocaleDateString(currentLocale(), {
    weekday: "long", day: "numeric", month: "long",
  });
}

/**
 * Diario de obra (punto 4 del cuestionario del 19 de octubre).
 *
 * «Los trabajos fuera de rebate duran varios días, con técnicos distintos cada
 * día». Aquí queda, día por día, quién trabajó, qué se hizo, hasta dónde se
 * avanzó, qué material salió y qué llevar al día siguiente. Más de una jornada
 * es una obra de varios días, y eso es lo que marca la Agenda.
 *
 * Los gastos del día no se digitan aquí: se leen de los gastos de la obra, que
 * es donde ya están cargados. El material que sale de una camioneta descuenta la
 * existencia y cuenta como costo de la obra.
 */
export function ProjectDayLogPanel({ projectId, soloLectura = false, equipo = [] }: {
  projectId: string; soloLectura?: boolean;
  /** El equipo asignado a la obra: la jornada nueva los trae marcados como ayudantes. */
  equipo?: string[];
}) {
  const { t } = useTranslation("warehouse");
  const { hasPermission, user } = useAuth();
  const qc = useQueryClient();
  // Quien ve la obra en solo lectura (fue el responsable antes o va de ayudante)
  // no registra; cada jornada la corrige su autor o la oficina.
  const puedeRegistrar = hasPermission("daylogs.manage") && !soloLectura;
  const oficina = hasPermission("projects.read_all");
  // Elegir a otro técnico exige el listado de despacho (`dispatch.manage`); sin
  // él, la jornada se registra a nombre de quien la escribe.
  const puedeElegirTecnico = hasPermission("dispatch.manage");
  const [editando, setEditando] = useState<DayLog | "nuevo" | null>(null);

  const lista = usePaginatedQuery<DayLog>({
    key: warehouseKeys.dayLogs(projectId),
    path: `/warehouse/projects/${projectId}/day-logs`,
    pageSize: POR_PAGINA,
  });

  /** Guardar la jornada mueve existencia y cambia el costo real de la obra. */
  function refrescar() {
    qc.invalidateQueries({ queryKey: warehouseKeys.dayLogs(projectId) });
    qc.invalidateQueries({ queryKey: warehouseKeys.budgetVsActual(projectId) });
    qc.invalidateQueries({ queryKey: warehouseKeys.projectBudget(projectId) });
    qc.invalidateQueries({ queryKey: warehouseKeys.stock });
    qc.invalidateQueries({ queryKey: warehouseKeys.movements });
    qc.invalidateQueries({ queryKey: warehouseKeys.items });
    // La Agenda marca las obras de varios días con el número de jornadas.
    qc.invalidateQueries({ queryKey: ["dispatch-agenda"] });
  }

  return (
    <section className="annex-section" aria-labelledby="anexo-diario">
      <div className="annex-section-head">
        <h3 id="anexo-diario">{t("daylog.title")}</h3>
        <span className="annex-count">
          {t("daylog.count", { count: lista.total })}
        </span>
      </div>
      <p className="acta-lead">
        {t("daylog.lead")}
      </p>

      {editando ? (
        <DayLogForm
          projectId={projectId}
          initial={editando === "nuevo" ? null : editando}
          ayudantesSugeridos={equipo}
          puedeElegirTecnico={puedeElegirTecnico}
          usuarioId={user?.id ?? ""}
          usuarioNombre={user?.full_name ?? null}
          onClose={() => setEditando(null)}
          onSaved={refrescar}
        />
      ) : (
        <>
          {puedeRegistrar && (
            <div className="acta-actions">
              <button type="button" className="acta-btn is-primary" onClick={() => setEditando("nuevo")}>
                {t("daylog.register")}
              </button>
            </div>
          )}

          {lista.isLoading ? (
            <p className="acta-empty">{t("daylog.loading")}</p>
          ) : lista.items.length === 0 ? (
            <p className="acta-empty">{t("daylog.empty")}</p>
          ) : (
            <ul className="plain-list">
              {lista.items.map((jornada) => (
                <Jornada key={jornada.id} jornada={jornada}
                  onCorregir={puedeRegistrar && (oficina || jornada.created_by_user_id === user?.id)
                    ? () => setEditando(jornada) : undefined} />
              ))}
            </ul>
          )}
          <PaginationControls {...lista.controls} />
        </>
      )}
    </section>
  );
}

/** Una jornada, como se lee en el diario: el día, quién, qué y con qué. */
function Jornada({ jornada, onCorregir }: { jornada: DayLog; onCorregir?: () => void }) {
  const { t } = useTranslation("warehouse");
  const gastos = jornada.expenses;
  return (
    <li className="fin-box">
      <div className="fin-card-head">
        <strong>{diaLargo(jornada.log_date)}</strong>
        {onCorregir && (
          <button type="button" className="acta-link" onClick={onCorregir}>{t("daylog.fix")}</button>
        )}
      </div>
      <p className="acta-lead">
        {jornada.technician_name ?? t("daylog.noTech")}
        {jornada.helpers.length > 0 ? t("daylog.with", { list: jornada.helpers.map((h) => h.name ?? t("daylog.techFallback")).join(", ") }) : ""}
        {jornada.crew ? t("daylog.crew", { crew: jornada.crew }) : ""}
        {jornada.hours ? t("daylog.hoursVal", { hours: jornada.hours }) : ""}
        {jornada.progress_note ? t("daylog.progress", { note: jornada.progress_note }) : ""}
        {gastos.count > 0
          ? t("daylog.expenses", { amount: dinero(gastos.amount), count: gastos.count })
          : t("daylog.noExpenses")}
      </p>

      <div className="fin-row">
        {etiquetado(t("daylog.workDone"), jornada.work_done)}
        {etiquetado(t("daylog.missingMat"), jornada.missing_materials)}
        {etiquetado(t("daylog.nextDay"), jornada.next_day_plan)}
        {etiquetado(t("daylog.incidents"), jornada.incidents)}
      </div>

      {jornada.materials.length === 0 ? (
        <p className="acta-empty">{t("daylog.noMaterial")}</p>
      ) : (
        <DataTable rows={jornada.materials} isLoading={false} getRowKey={(m) => m.id}
          columns={[
            { key: "material", header: t("daylog.dayMaterial"), render: (m) => <><strong>{m.description}</strong>{m.sku && <small>{t("daylog.ref", { sku: m.sku })}</small>}</> },
            { key: "cantidad", header: t("daylog.quantity"), className: "is-num", render: (m) => `${m.quantity} ${m.unit_label ?? ""}` },
            { key: "origen", header: t("daylog.fromWhere"), render: (m) => m.location_name ?? t("daylog.boughtOnSite") },
            { key: "bodega", header: t("daylog.warehouse"), render: (m) => (
              <span className={`status-pill ${m.descontada ? "status-completed" : "status-pending"}`}>
                {m.descontada ? t("daylog.deducted") : t("daylog.onlyNoted")}
              </span>
            ) },
          ]} />
      )}
    </li>
  );
}

/** Un dato del día, solo si se escribió. */
function etiquetado(titulo: string, texto: string | null) {
  if (!texto) return null;
  return (
    <div className="form-field">
      <span className="form-label">{titulo}</span>
      <span className="acta-lead">{texto}</span>
    </div>
  );
}

/** Un renglón de material del formulario. */
interface FilaMaterial {
  id: string | null;
  /** Ya descontó la camioneta: el movimiento está en el libro y no se edita. */
  bloqueada: boolean;
  item_id: string;
  description: string;
  quantity: string;
  unit: string;
  location_id: string;
  /** Datos congelados, para mostrar la línea bloqueada tal como quedó. */
  location_name: string | null;
  unit_label: string | null;
}

function filaDe(m: DayLogMaterial): FilaMaterial {
  return {
    id: m.id, bloqueada: m.descontada, item_id: m.item_id ?? "", description: m.description,
    quantity: m.quantity, unit: m.unit ?? "", location_id: m.location_id ?? "",
    location_name: m.location_name, unit_label: m.unit_label,
  };
}

const FILA_VACIA: FilaMaterial = {
  id: null, bloqueada: false, item_id: "", description: "", quantity: "1", unit: "",
  location_id: "", location_name: null, unit_label: null,
};

/**
 * Registrar o corregir una jornada.
 *
 * El material que ya salió de la camioneta se muestra congelado: el libro de
 * movimientos no se toca, y para corregirlo se registra la devolución a bodega.
 * Lo que no movió existencia (la anotación del día) sí se edita.
 */
function DayLogForm({ projectId, initial, ayudantesSugeridos = [], puedeElegirTecnico, usuarioId, usuarioNombre, onClose, onSaved }: {
  projectId: string;
  initial: DayLog | null;
  ayudantesSugeridos?: string[];
  puedeElegirTecnico: boolean;
  usuarioId: string;
  usuarioNombre: string | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { t } = useTranslation("warehouse");
  const { data: tecnicos } = useInstallers(puedeElegirTecnico);
  const [fecha, setFecha] = useState(initial?.log_date ?? localISODate());
  const [tecnicoId, setTecnicoId] = useState(initial?.technician_user_id ?? (puedeElegirTecnico ? "" : usuarioId));
  const [cuadrilla, setCuadrilla] = useState(initial?.crew ?? "");
  const [horas, setHoras] = useState(initial?.hours ?? "");
  const [trabajo, setTrabajo] = useState(initial?.work_done ?? "");
  const [avance, setAvance] = useState(initial?.progress_note ?? "");
  const [faltante, setFaltante] = useState(initial?.missing_materials ?? "");
  const [siguiente, setSiguiente] = useState(initial?.next_day_plan ?? "");
  const [novedades, setNovedades] = useState(initial?.incidents ?? "");
  // Los técnicos que fueron con el responsable ese día: ven la obra, no la llenan.
  const [ayudantes, setAyudantes] = useState<string[]>(
    initial?.helpers.map((h) => h.user_id) ?? ayudantesSugeridos.filter((id) => id !== usuarioId));
  const { data: posiblesAyudantes } = useQuery({ queryKey: ["day-log-helpers"], queryFn: listDayLogHelpers,
    staleTime: 5 * 60_000 });
  const [filas, setFilas] = useState<FilaMaterial[]>(
    initial?.materials.length ? initial.materials.map(filaDe) : [{ ...FILA_VACIA }],
  );
  const [error, setError] = useState<string | null>(null);
  // Existencias de los artículos ya elegidos, para ofrecer de qué camioneta sale.
  const articulos = useWarehouseItems(filas.map((f) => f.item_id));

  const guardar = useMutation({
    mutationFn: () => saveDayLog(projectId, initial?.id ?? null, {
      log_date: fecha,
      technician_user_id: tecnicoId || null,
      crew: cuadrilla.trim() || null,
      hours: horas.trim() || null,
      work_done: trabajo.trim() || null,
      progress_note: avance.trim() || null,
      missing_materials: faltante.trim() || null,
      next_day_plan: siguiente.trim() || null,
      incidents: novedades.trim() || null,
      helper_user_ids: ayudantes.filter((a) => a !== tecnicoId),
      // Un renglón sin artículo y sin descripción es una línea que quedó en blanco.
      materials: filas
        .filter((f) => f.item_id || f.description.trim())
        .map((f) => ({
          id: f.id, item_id: f.item_id || null, description: f.description.trim() || null,
          quantity: f.quantity || "1", unit: f.unit || null, location_id: f.location_id || null,
        })),
    }),
    onSuccess: () => { onSaved(); onClose(); },
    onError: (e) => setError(apiErrorMessage(e)),
  });

  function cambiar(i: number, campos: Partial<FilaMaterial>) {
    setFilas((actuales) => actuales.map((f, j) => (j === i ? { ...f, ...campos } : f)));
  }

  /** Al elegir el artículo se traen su nombre y su unidad del catálogo. */
  function elegirArticulo(i: number, articulo: WarehouseItem | null) {
    cambiar(i, {
      item_id: articulo?.id ?? "",
      description: articulo ? articulo.name : "",
      unit: articulo ? articulo.unit : "",
      // La ubicación se vuelve a elegir: la del artículo anterior no aplica.
      location_id: "",
    });
  }

  /** Dónde hay existencia del artículo elegido: la bodega o una camioneta. */
  function existencias(fila: FilaMaterial): WarehouseItem["by_location"] {
    return articulos[fila.item_id]?.by_location ?? [];
  }

  const hayBloqueadas = filas.some((f) => f.bloqueada);

  return (
    <div className="fin-form fin-box">
      <h3 className="acta-section-title">{initial ? t("daylog.fixTitle") : t("daylog.registerTitle")}</h3>
      <p className="acta-lead">
        {t("daylog.formLead")}
      </p>

      <div className="fin-row">
        <div className="form-field">
          <label className="form-label" htmlFor="diario-fecha">{t("daylog.day")}</label>
          <input id="diario-fecha" type="date" value={fecha} onChange={(e) => setFecha(e.target.value)} required />
        </div>
        {puedeElegirTecnico ? (
          <div className="form-field">
            <label className="form-label" htmlFor="diario-tecnico">{t("daylog.techOfDay")}</label>
            <select id="diario-tecnico" value={tecnicoId} onChange={(e) => setTecnicoId(e.target.value)}>
              <option value="">{t("daylog.unassigned")}</option>
              {(tecnicos ?? []).map((u) => <option key={u.id} value={u.id}>{u.full_name}</option>)}
            </select>
          </div>
        ) : (
          <div className="form-field">
            <span className="form-label">{t("daylog.techOfDay")}</span>
            <span className="acta-lead">{t("daylog.inYourName", { name: usuarioNombre ?? t("daylog.you") })}</span>
          </div>
        )}
        {(posiblesAyudantes ?? []).length > 0 && (
          <fieldset className="form-field helpers-field">
            <legend className="form-label">{t("daylog.helpers")} <span className="optional">{t("daylog.helpersHint")}</span></legend>
            <div className="helpers-options">
              {(posiblesAyudantes ?? []).filter((u) => u.id !== tecnicoId).map((u) => (
                <label key={u.id} className="billing-check">
                  <input type="checkbox" checked={ayudantes.includes(u.id)}
                    onChange={(e) => setAyudantes((a) => e.target.checked ? [...a, u.id] : a.filter((x) => x !== u.id))} />
                  {u.full_name}
                </label>
              ))}
            </div>
          </fieldset>
        )}
        <div className="form-field">
          <label className="form-label" htmlFor="diario-cuadrilla">{t("daylog.crewLabel")} <span className="optional">{t("daylog.optional")}</span></label>
          <input id="diario-cuadrilla" value={cuadrilla} maxLength={255} placeholder={t("daylog.crewPlaceholder")}
            onChange={(e) => setCuadrilla(e.target.value)} />
        </div>
        <div className="form-field">
          <label className="form-label" htmlFor="diario-horas">{t("daylog.hours")} <span className="optional">{t("daylog.optional")}</span></label>
          <input id="diario-horas" inputMode="decimal" value={horas} placeholder="8"
            onChange={(e) => setHoras(e.target.value)} />
        </div>
      </div>

      <div className="form-field">
        <label className="form-label" htmlFor="diario-trabajo">{t("daylog.workLabel")}</label>
        <textarea id="diario-trabajo" value={trabajo} maxLength={4000}
          onChange={(e) => setTrabajo(e.target.value)} />
      </div>
      <div className="form-field">
        <label className="form-label" htmlFor="diario-avance">{t("daylog.progressLabel")} <span className="optional">{t("daylog.optional")}</span></label>
        <input id="diario-avance" value={avance} maxLength={255} placeholder={t("daylog.progressPlaceholder")}
          onChange={(e) => setAvance(e.target.value)} />
      </div>
      <div className="fin-row">
        <div className="form-field">
          <label className="form-label" htmlFor="diario-faltante">{t("daylog.missingLabel")} <span className="optional">{t("daylog.optional")}</span></label>
          <textarea id="diario-faltante" value={faltante} maxLength={4000}
            onChange={(e) => setFaltante(e.target.value)} />
        </div>
        <div className="form-field">
          <label className="form-label" htmlFor="diario-siguiente">{t("daylog.nextLabel")} <span className="optional">{t("daylog.optional")}</span></label>
          <textarea id="diario-siguiente" value={siguiente} maxLength={4000}
            onChange={(e) => setSiguiente(e.target.value)} />
        </div>
      </div>
      <div className="form-field">
        <label className="form-label" htmlFor="diario-novedades">{t("daylog.incidentsLabel")} <span className="optional">{t("daylog.optional")}</span></label>
        <textarea id="diario-novedades" value={novedades} maxLength={4000}
          onChange={(e) => setNovedades(e.target.value)} />
      </div>

      <h4 className="acta-section-title">{t("daylog.materialTitle")}</h4>
      {hayBloqueadas && (
        <p className="acta-lead">
          {t("daylog.lockedNote")}
        </p>
      )}
      <DataTable rows={filas.map((f, i) => ({ ...f, i }))} isLoading={false} getRowKey={(f) => String(f.i)}
        columns={[
          { key: "articulo", header: t("daylog.item"), render: (f) => f.bloqueada
            ? <><strong>{f.description}</strong><small>{t("daylog.alreadyDeducted")}</small></>
            : <ItemPicker label={t("daylog.itemOf", { n: f.i + 1 })} itemId={f.item_id}
                clearLabel={t("daylog.clearItem", { n: f.i + 1 })} onChange={(a) => elegirArticulo(f.i, a)} /> },
          { key: "cantidad", header: t("daylog.quantity"), render: (f) => f.bloqueada
            ? `${f.quantity} ${f.unit_label ?? ""}`
            : <input aria-label={t("daylog.qtyOf", { n: f.i + 1 })} inputMode="decimal" value={f.quantity}
                onChange={(e) => cambiar(f.i, { quantity: e.target.value })} /> },
          { key: "origen", header: t("daylog.fromWhereOut"), render: (f) => f.bloqueada ? (f.location_name ?? "—") : (
            <select aria-label={t("daylog.fromOf", { n: f.i + 1 })} value={f.location_id}
              disabled={!f.item_id} onChange={(e) => cambiar(f.i, { location_id: e.target.value })}>
              <option value="">{t("daylog.onlyNote")}</option>
              {existencias(f).map((l) => (
                <option key={l.location_id} value={l.location_id}>{l.name}: {l.quantity}</option>
              ))}
            </select>
          ) },
          { key: "descripcion", header: t("daylog.description"), render: (f) => f.bloqueada ? "—" : (
            <input aria-label={t("daylog.descOf", { n: f.i + 1 })} value={f.description} maxLength={255}
              placeholder={f.item_id ? t("daylog.fromCatalog") : t("daylog.descPlaceholder")}
              onChange={(e) => cambiar(f.i, { description: e.target.value })} />
          ) },
          { key: "acciones", header: "", render: (f) => !f.bloqueada && (
            <RowActions><RowAction variant="danger" onClick={() => setFilas((a) => a.filter((_, j) => j !== f.i))}>{t("daylog.remove")}</RowAction></RowActions>
          ) },
        ]} />

      <div className="acta-actions">
        <button type="button" className="acta-btn is-quiet"
          onClick={() => setFilas((a) => [...a, { ...FILA_VACIA }])}>{t("daylog.addMaterial")}</button>
      </div>

      {error && <p className="form-error" role="alert">{error}</p>}
      <div className="acta-actions">
        <button type="button" className="acta-btn is-primary" disabled={guardar.isPending || !fecha}
          onClick={() => guardar.mutate()}>
          {guardar.isPending ? t("daylog.saving") : t("daylog.save")}
        </button>
        <button type="button" className="acta-btn is-quiet" onClick={onClose}>{t("daylog.close")}</button>
      </div>
    </div>
  );
}
