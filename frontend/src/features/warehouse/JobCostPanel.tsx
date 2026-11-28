import { useState } from "react";
import { DataTable } from "@/components/DataTable";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import i18n from "@/i18n";
import { formatDate, formatMoney } from "@/lib/format";

import { PaginationControls } from "@/components/PaginationControls";
import { useAuth } from "@/features/auth/AuthContext";
import { apiErrorMessage, localISODate, useInstallers } from "@/features/field-ops/module5Api";
import { usePaginatedQuery } from "@/lib/usePaginatedQuery";
import "@/features/finance/finance.css";
import "./jobcost.css";
import { CONCEPT_COLORS, CostBar, DONUT_COLORS, RevenueDonut } from "./JobCostCharts";
import { ExtraChargeForm } from "./ExtraChargeForm";
import { ProjectBudgetPanel } from "./ProjectBudgetPanel";
import {
  applyTemplateToProject,
  deleteCostEntry,
  deliverExtraCharge,
  getJobCosting,
  getLaborHours,
  getPlantRate,
  getProjectBudget,
  listCostTemplatesPage,
  saveCostEntry,
  setLaborRate,
  setPlantRate,
  warehouseKeys,
  type CostEntry,
  type ExtraCharge,
  type JobCosting,
  type LaborRateRow,
} from "./api";
import { confirmAction } from "@/components/ui/ConfirmDialog";

const dinero = (v: string | null | undefined) => (v === null || v === undefined ? "—" : formatMoney(v));
const pct = (v: number | null | undefined) => (v === null || v === undefined ? "—" : `${v.toFixed(1)}%`);

// Conceptos que se anotan a mano: `warehouse:jobcost.costCategories.*`.
const COST_CATEGORIES = ["labor", "contractor", "sales_rep", "permit", "consumables", "other"] as const;

/**
 * Costo del trabajo (spec 2026-10-22): lo que Aldo miraba en Housecall Pro al
 * cerrar un trabajo, con estimado contra real por concepto. Lo real sale solo
 * de lo que ya registra el sistema; aquí se anota lo que no existía: la mano de
 * obra, el pago del representante y el efectivo que el cliente pagó aparte.
 */
export function JobCostPanel({ projectId }: { projectId: string }) {
  const { t } = useTranslation("warehouse");
  const { hasPermission } = useAuth();
  const qc = useQueryClient();
  const puedeArmar = hasPermission("budgets.manage");
  const [error, setError] = useState<string | null>(null);

  const { data: resumen, isLoading } = useQuery({
    queryKey: warehouseKeys.jobCosting(projectId),
    queryFn: () => getJobCosting(projectId),
  });

  function refrescar() {
    for (const key of [warehouseKeys.jobCosting(projectId), warehouseKeys.projectBudget(projectId),
      warehouseKeys.budgetVsActual(projectId), warehouseKeys.costEntries(projectId),
      warehouseKeys.extraCharges(projectId), warehouseKeys.pendingExtras, warehouseKeys.laborHours(projectId)]) {
      qc.invalidateQueries({ queryKey: key });
    }
  }

  const recibir = useMutation({
    mutationFn: (id: string) => deliverExtraCharge(id),
    onSuccess: () => { setError(null); refrescar(); },
    onError: (e) => setError(apiErrorMessage(e)),
  });

  return (
    <section className="annex-section jobcost" aria-labelledby="anexo-costo">
      <div className="annex-section-head">
        <h3 id="anexo-costo">{t("jobcost.title")}</h3>
        {resumen && <span className="annex-count">{resumen.kind === "rebate" ? t("jobcost.rebate") : t("jobcost.private")}</span>}
      </div>
      <p className="acta-lead">
        {t("jobcost.lead")}
      </p>
      {error && <p className="form-error" role="alert">{error}</p>}

      {isLoading || !resumen ? <p className="acta-empty">{t("jobcost.loading")}</p> : <Resumen r={resumen} />}

      {resumen && resumen.extras_pending.length > 0 && (
        <div className="fin-box">
          <h4 className="acta-section-title">{t("jobcost.cashToHandOff")}</h4>
          <ul className="fin-cards">
            {resumen.extras_pending.map((c: ExtraCharge) => (
              <li key={c.id}>
                <div className="fin-card-head">
                  <strong>{dinero(c.amount)} · {c.description}</strong>
                  {puedeArmar && (
                    <button type="button" className="acta-btn is-primary" disabled={recibir.isPending}
                      onClick={() => recibir.mutate(c.id)}>{t("jobcost.received")}</button>
                  )}
                </div>
                <small>{t("jobcost.collectedBy", { date: formatDate(c.charge_date), name: c.received_by_name ?? "—", method: c.payment_method_label })}</small>
              </li>
            ))}
          </ul>
        </div>
      )}

      {puedeArmar && <ArmarEstimado projectId={projectId} onDone={refrescar} onError={setError} />}
      <HorasEnObra projectId={projectId} />
      {puedeArmar && <TarifasPorHora onChange={refrescar} />}
      {puedeArmar && <CostosAnotados projectId={projectId} onChange={refrescar} />}
      {puedeArmar && (
        <details className="fin-box">
          <summary>{t("jobcost.logExtra")}</summary>
          <ExtraChargeForm projectId={projectId} onSaved={refrescar} />
        </details>
      )}

      <ProjectBudgetPanel projectId={projectId} embedded />
    </section>
  );
}

function Resumen({ r }: { r: JobCosting }) {
  const { t } = useTranslation("warehouse");
  const ingreso = Number(r.revenue.total);
  // Mientras no hay ingreso real, todo el tablero muestra el estimado (spec §6):
  // mezclar el precio esperado con el costo real daría cifras que no cuadran.
  const costos = Number(r.revenue.is_estimate ? r.costs.estimated_total : r.costs.total);
  const etiquetaEstimado = r.revenue.is_estimate ? t("jobcost.estimateTag") : "";
  const conceptos = Object.entries(r.costs.by_concept);
  const ganancia = r.profit.actual ?? r.profit.estimated;
  return (
    <>
      <div className="fin-kpis">
        <div className={`fin-kpi${r.profit.below_target ? " is-alert" : ""}`}>
          <small>{t("jobcost.margin")}{r.profit.margin_pct === null ? t("jobcost.marginEstimated") : t("jobcost.marginActual")}</small>
          <strong>{pct(r.profit.margin_pct ?? r.profit.estimated_margin_pct)}</strong>
          <small>
            {t("jobcost.estimatedVal", { value: pct(r.profit.estimated_margin_pct) })}
            {r.profit.target_pct !== null ? t("jobcost.target", { value: pct(r.profit.target_pct) }) : ""}
          </small>
        </div>
        <div className="fin-kpi">
          <small>{t("jobcost.revenue")}{etiquetaEstimado}</small>
          <strong>{dinero(r.revenue.total)}</strong>
          {!r.revenue.is_estimate && (
            <small>
              {r.kind === "rebate" ? t("jobcost.program", { value: dinero(r.revenue.program) }) : t("jobcost.customer", { value: dinero(r.revenue.customer) })}
              {Number(r.revenue.extras) > 0 ? t("jobcost.extras", { value: dinero(r.revenue.extras) }) : ""}
            </small>
          )}
        </div>
        <div className="fin-kpi">
          <small><span className="jobcost-dot" style={{ background: DONUT_COLORS.cost }} /> {t("jobcost.jobCosts")}{etiquetaEstimado}</small>
          <strong>{dinero(r.revenue.is_estimate ? r.costs.estimated_total : r.costs.total)}</strong>
          <small>{r.revenue.is_estimate ? t("jobcost.actualToDate", { value: dinero(r.costs.total) }) : t("jobcost.estimatedVal", { value: dinero(r.costs.estimated_total) })}</small>
        </div>
        <div className="fin-kpi">
          <small><span className="jobcost-dot" style={{ background: DONUT_COLORS.profit }} /> {t("jobcost.profit")}{r.profit.actual === null ? t("jobcost.profitEstimated") : ""}</small>
          <strong>{dinero(ganancia)}</strong>
          {r.profit.actual !== null && <small>{t("jobcost.estimatedVal", { value: dinero(r.profit.estimated) })}</small>}
        </div>
      </div>

      {r.profit.below_target && (
        <p className="fin-note is-bad" role="status">{t("jobcost.belowTarget")}</p>
      )}
      {r.warnings.includes("possible_duplicate") && (
        <p className="fin-note is-bad" role="status">
          {t("jobcost.duplicate")}
        </p>
      )}

      <div className="jobcost-charts">
        <div className="jobcost-donut-wrap">
          <RevenueDonut revenue={ingreso} costs={costos} />
          <div>
            <b>{t("jobcost.ofRevenue")}</b>
            <p><span className="jobcost-dot" style={{ background: DONUT_COLORS.profit }} /> {t("jobcost.profitPct", { value: ingreso > 0 ? pct(((ingreso - costos) / ingreso) * 100) : "—" })}</p>
            <p><span className="jobcost-dot" style={{ background: DONUT_COLORS.cost }} /> {t("jobcost.costsPct", { value: ingreso > 0 ? pct((costos / ingreso) * 100) : "—" })}</p>
          </div>
        </div>
        <div>
          <b>{t("jobcost.whereCost")}</b>
          <CostBar parts={conceptos.map(([key, c]) => ({ key, label: c.label, value: Number(c.actual) }))} />
          <p className="jobcost-legend">
            {conceptos.filter(([, c]) => Number(c.actual) > 0).map(([key, c]) => (
              <span key={key}><span className="jobcost-dot" style={{ background: CONCEPT_COLORS[key] }} /> {c.label} {dinero(c.actual)}</span>
            ))}
          </p>
        </div>
      </div>

      <DataTable rows={conceptos.map(([key, c]) => ({ key, ...c }))} isLoading={false} getRowKey={(c) => c.key}
        className="jobcost-table"
        columns={[
          { key: "concepto", header: t("jobcost.concept"), render: (c) => c.label },
          { key: "estimado", header: t("jobcost.estimated"), render: (c) => dinero(c.estimated) },
          { key: "pct", header: t("jobcost.pctOfPrice"), render: (c) => {
            const precio = Number(r.revenue.expected ?? 0);
            return precio > 0 ? pct((Number(c.estimated) / precio) * 100) : "—";
          } },
          { key: "real", header: t("jobcost.actual"), render: (c) => (
            <span className={Number(c.deviation) > 0 ? "fin-danger" : undefined}>{dinero(c.actual)}</span>
          ) },
          { key: "diferencia", header: t("jobcost.difference"), render: (c) => {
            const sube = Number(c.deviation) > 0;
            return <span className={sube ? "fin-danger" : undefined}>
              {Number(c.deviation) === 0 ? "—" : `${sube ? "+" : ""}${dinero(c.deviation)}`}</span>;
          } },
          { key: "fuente", header: t("jobcost.source"), render: (c) => <small>{c.source}</small> },
        ]}
        footer={[
          t("jobcost.netProfit"), dinero(r.profit.estimated), pct(r.profit.estimated_margin_pct), dinero(r.profit.actual),
          r.profit.actual !== null && r.profit.estimated !== null
            ? dinero(String(Number(r.profit.actual) - Number(r.profit.estimated))) : "—",
          null,
        ]} />
    </>
  );
}

/** Elegir una plantilla y un precio para llenar el estimado en borrador. */
function ArmarEstimado({ projectId, onDone, onError }: {
  projectId: string; onDone: () => void; onError: (m: string | null) => void;
}) {
  const { t } = useTranslation("warehouse");
  const [templateId, setTemplateId] = useState("");
  const [precio, setPrecio] = useState("");
  const { data: plantillas } = useQuery({
    queryKey: [...warehouseKeys.costTemplates, "activas"],
    queryFn: () => listCostTemplatesPage(1, 100, { active: true }).then((p) => p.items),
  });
  const { data: presupuesto } = useQuery({
    queryKey: warehouseKeys.projectBudget(projectId),
    queryFn: () => getProjectBudget(projectId),
  });
  const editable = !presupuesto || presupuesto.status === "borrador";

  const aplicar = useMutation({
    mutationFn: () => applyTemplateToProject(projectId, templateId, precio.trim() || null),
    onSuccess: () => { onError(null); setTemplateId(""); onDone(); },
    onError: (e) => onError(apiErrorMessage(e)),
  });

  return (
    <div className="fin-box">
      <h4 className="acta-section-title">{t("jobcost.buildEstimate")}</h4>
      {!editable && (
        <p className="acta-lead">{t("jobcost.approvedNote")}</p>
      )}
      <div className="fin-row">
        <div className="form-field">
          <label className="form-label" htmlFor="jc-plantilla">{t("jobcost.template")}</label>
          <select id="jc-plantilla" value={templateId} onChange={(e) => setTemplateId(e.target.value)}>
            <option value="">{t("jobcost.pickTemplate")}</option>
            {(plantillas ?? []).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </div>
        <div className="form-field">
          <label className="form-label" htmlFor="jc-precio">{t("jobcost.expectedPrice")}</label>
          <input id="jc-precio" inputMode="decimal" value={precio} onChange={(e) => setPrecio(e.target.value)}
            placeholder={t("jobcost.pricePlaceholder")} />
        </div>
      </div>
      <div className="acta-actions">
        <button type="button" className="acta-btn is-primary" disabled={!editable || !templateId || aplicar.isPending}
          onClick={async () => {
            const manuales = (presupuesto?.lines ?? []).filter((l) => !l.item_id).length;
            if (manuales > 0 && !(await confirmAction({
              title: t("jobcost.applyTitle"),
              message: t("jobcost.applyMessage", { count: manuales }),
              confirmLabel: t("jobcost.apply"),
            }))) return;
            aplicar.mutate();
          }}>
          {aplicar.isPending ? t("jobcost.applying") : t("jobcost.apply")}
        </button>
      </div>
    </div>
  );
}

/** Mano de obra, subcontratista y representante: lo que en Housecall Pro es «Labor». */
const horas = (minutos: number) => i18n.t("warehouse:jobcost.hoursFmt", { h: Math.floor(minutos / 60), m: String(minutos % 60).padStart(2, "0") });

/** Mano de obra que suma sola: horas aprobadas en la obra × tarifa de cada técnico. */
function HorasEnObra({ projectId }: { projectId: string }) {
  const { t } = useTranslation("warehouse");
  const { data } = useQuery({ queryKey: warehouseKeys.laborHours(projectId), queryFn: () => getLaborHours(projectId) });
  if (!data || data.rows.length === 0) return null;
  return (
    <div className="fin-box">
      <h4 className="acta-section-title">{t("jobcost.hoursTitle", { total: dinero(data.total) })}</h4>
      <p className="acta-lead">{t("jobcost.hoursLead")}</p>
      {data.missing_rate.length > 0 && (
        <p className="form-error">{t("jobcost.missingRate", { list: data.missing_rate.join(", ") })}</p>
      )}
      <DataTable rows={data.rows} isLoading={false} getRowKey={(r) => r.user_id} className="billing-table"
        columns={[
          { key: "tecnico", header: t("jobcost.technician"), render: (r) => r.name },
          { key: "horas", header: t("jobcost.hours"), className: "num", render: (r) => horas(r.minutes) },
          { key: "tarifa", header: t("jobcost.rate"), className: "num", render: (r) => r.pay_type === "job" ? t("jobcost.perJob") : dinero(r.hourly_rate) },
          { key: "costo", header: t("jobcost.cost"), className: "num", render: (r) => r.pay_type === "job" ? t("jobcost.loggedPerJob") : dinero(r.cost) },
        ]} />
    </div>
  );
}

function TarifasPorHora({ onChange }: { onChange: () => void }) {
  const { t } = useTranslation("warehouse");
  const qc = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const lista = usePaginatedQuery<LaborRateRow>({ key: warehouseKeys.laborRates, path: "/jobcost/labor-rates", pageSize: 10 });
  const { data: planta } = useQuery({ queryKey: ["plant-rate"], queryFn: getPlantRate });
  const guardarPlanta = useMutation({
    mutationFn: (v: { tarifa: string; horas: string }) => setPlantRate(v.tarifa, v.horas),
    onSuccess: () => { setError(null); qc.invalidateQueries({ queryKey: ["plant-rate"] }); qc.invalidateQueries({ queryKey: warehouseKeys.laborRates }); onChange(); },
    onError: (e) => setError(apiErrorMessage(e)),
  });
  const guardar = useMutation({
    mutationFn: (v: { userId: string; rate: string | null }) => setLaborRate(v.userId, v.rate),
    onSuccess: () => { setError(null); qc.invalidateQueries({ queryKey: warehouseKeys.laborRates }); onChange(); },
    onError: (e) => setError(apiErrorMessage(e)),
  });
  return (
    <details className="fin-box">
      <summary>{t("jobcost.ratesTitle")}</summary>
      <p className="acta-lead">{t("jobcost.ratesLead")}</p>
      {error && <p className="form-error" role="alert">{error}</p>}
      <form className="fin-row" key={planta?.plant_hourly_rate ?? "cargando"} onSubmit={(e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        guardarPlanta.mutate({ tarifa: String(f.get("tarifa")), horas: String(f.get("horas")) });
      }}>
        <div className="form-field">
          <label className="form-label" htmlFor="jc-planta">{t("jobcost.plantRate")}</label>
          <input id="jc-planta" name="tarifa" required inputMode="decimal" defaultValue={planta?.plant_hourly_rate ?? ""} />
        </div>
        <div className="form-field">
          <label className="form-label" htmlFor="jc-planta-horas">{t("jobcost.hoursPerDay")}{planta ? t("jobcost.dayValue", { value: dinero(planta.plant_daily_value) }) : ""}</label>
          <input id="jc-planta-horas" name="horas" required inputMode="decimal" defaultValue={planta?.plant_daily_hours ?? ""} />
        </div>
        <button type="submit" className="acta-btn" disabled={guardarPlanta.isPending}>{t("jobcost.savePlant")}</button>
      </form>
      <DataTable rows={lista.items} isLoading={lista.isLoading} getRowKey={(r) => r.user_id} className="billing-table"
        columns={[
          { key: "tecnico", header: t("jobcost.technician"), render: (r) => r.name },
          { key: "aplica", header: t("jobcost.appliesTo"), render: (r) => r.pay_type === "job" ? t("jobcost.perJob") : r.effective_rate ? t("jobcost.perHour", { value: dinero(r.effective_rate) }) : t("jobcost.undefined") },
          { key: "tarifa", header: t("jobcost.ownRate"), render: (r) => (
            <input key={r.hourly_rate ?? "vacia"} inputMode="decimal" aria-label={t("jobcost.rateOf", { name: r.name })} defaultValue={r.hourly_rate ?? ""}
              onBlur={(e) => {
                const valor = e.target.value.trim();
                if (valor !== (r.hourly_rate ?? "")) guardar.mutate({ userId: r.user_id, rate: valor || null });
              }} />
          ) },
        ]} />
      <PaginationControls {...lista.controls} />
    </details>
  );
}

function CostosAnotados({ projectId, onChange }: { projectId: string; onChange: () => void }) {
  const { t } = useTranslation("warehouse");
  const qc = useQueryClient();
  const [categoria, setCategoria] = useState("labor");
  const [monto, setMonto] = useState("");
  const [fecha, setFecha] = useState(localISODate());
  const [personaId, setPersonaId] = useState("");
  const [personaNombre, setPersonaNombre] = useState("");
  const [descripcion, setDescripcion] = useState("");
  const [error, setError] = useState<string | null>(null);
  const { data: tecnicos } = useInstallers(true);
  const lista = usePaginatedQuery<CostEntry>({
    key: warehouseKeys.costEntries(projectId),
    path: `/warehouse/projects/${projectId}/cost-entries`,
    pageSize: 10,
  });

  function listo() {
    setError(null);
    qc.invalidateQueries({ queryKey: warehouseKeys.costEntries(projectId) });
    onChange();
  }

  const guardar = useMutation({
    mutationFn: () => saveCostEntry(projectId, null, {
      entry_date: fecha, category: categoria, amount: monto, description: descripcion.trim() || null,
      person_user_id: personaId || null, person_name: personaId ? null : personaNombre.trim() || null,
    }),
    onSuccess: () => { setMonto(""); setDescripcion(""); listo(); },
    onError: (e) => setError(apiErrorMessage(e)),
  });
  const borrar = useMutation({
    mutationFn: (id: string) => deleteCostEntry(projectId, id),
    onSuccess: listo,
    onError: (e) => setError(apiErrorMessage(e)),
  });

  return (
    <div className="fin-box">
      <h4 className="acta-section-title">{t("jobcost.laborTitle")}</h4>
      <p className="acta-lead">{t("jobcost.laborLead")}</p>
      {error && <p className="form-error" role="alert">{error}</p>}
      <div className="fin-row">
        <div className="form-field">
          <label className="form-label" htmlFor="jc-cat">{t("jobcost.concept")}</label>
          <select id="jc-cat" value={categoria} onChange={(e) => setCategoria(e.target.value)}>
            {COST_CATEGORIES.map((k) => <option key={k} value={k}>{t(`jobcost.costCategories.${k}`)}</option>)}
          </select>
        </div>
        <div className="form-field">
          <label className="form-label" htmlFor="jc-monto">{t("jobcost.amount")}</label>
          <input id="jc-monto" inputMode="decimal" value={monto} onChange={(e) => setMonto(e.target.value)} />
        </div>
      </div>
      <div className="fin-row">
        <div className="form-field">
          <label className="form-label" htmlFor="jc-tecnico">{t("jobcost.technician")}</label>
          <select id="jc-tecnico" value={personaId} onChange={(e) => setPersonaId(e.target.value)}>
            <option value="">{t("jobcost.otherPerson")}</option>
            {(tecnicos ?? []).map((u) => <option key={u.id} value={u.id}>{u.full_name}</option>)}
          </select>
        </div>
        <div className="form-field">
          <label className="form-label" htmlFor="jc-nombre">{t("jobcost.nameIfNot")}</label>
          <input id="jc-nombre" value={personaNombre} disabled={!!personaId} maxLength={255}
            onChange={(e) => setPersonaNombre(e.target.value)} placeholder={t("jobcost.namePlaceholder")} />
        </div>
      </div>
      <div className="fin-row">
        <div className="form-field">
          <label className="form-label" htmlFor="jc-fecha">{t("jobcost.date")}</label>
          <input id="jc-fecha" type="date" value={fecha} onChange={(e) => setFecha(e.target.value)} />
        </div>
        <div className="form-field">
          <label className="form-label" htmlFor="jc-desc">{t("jobcost.detail")}</label>
          <input id="jc-desc" value={descripcion} maxLength={255} onChange={(e) => setDescripcion(e.target.value)} />
        </div>
      </div>
      <div className="acta-actions">
        <button type="button" className="acta-btn is-primary" disabled={!monto || guardar.isPending}
          onClick={() => guardar.mutate()}>{guardar.isPending ? t("jobcost.saving") : t("jobcost.log")}</button>
      </div>

      {lista.items.length > 0 && (
        <ul className="fin-cards">
          {lista.items.map((e) => (
            <li key={e.id}>
              <div className="fin-card-head">
                <strong>{e.category_label} · {dinero(e.amount)}</strong>
                <button type="button" className="acta-btn is-quiet" disabled={borrar.isPending}
                  onClick={async () => { if (await confirmAction({ title: t("jobcost.deleteTitle"), confirmLabel: t("jobcost.delete"), danger: true })) borrar.mutate(e.id); }}>{t("jobcost.delete")}</button>
              </div>
              <small>{formatDate(e.entry_date)} · {e.person_name ?? "—"} · {e.description}</small>
            </li>
          ))}
        </ul>
      )}
      <PaginationControls {...lista.controls} />
    </div>
  );
}
