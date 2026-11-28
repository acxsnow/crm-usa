import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useQuery } from "@tanstack/react-query";

import "../billing/billing.css";
import "../notifications/notifications.css";
import "./finance.css";
import { PaginatedTable } from "@/components/DataTable";
import { useAuth } from "@/features/auth/AuthContext";
import { formatMoney } from "@/lib/format";
import { useClientPagination } from "@/lib/useClientPagination";
import { downloadFile, getReport } from "./api";
import { Tabs, fecha } from "./common";

type Kind = "commercial" | "operations" | "finance";
/** El permiso de cada reporte (D-014): el comercial es del tablero comercial; los otros, de «Generar reportes». */
const REPORTES: [Kind, string][] = [
  ["commercial", "dashboards.commercial"],
  ["operations", "reports.generate"],
  ["finance", "reports.generate"],
];
const hace = (dias: number) => new Date(Date.now() - dias * 86400000).toLocaleDateString("en-CA");

/** Reportes de gestión: comercial, operación y finanzas, con exportación a CSV. */
export function ReportsPage() {
  const { t, i18n } = useTranslation("finance");
  const { hasPermission } = useAuth();
  const visibles = REPORTES.filter(([, permiso]) => hasPermission(permiso));
  const [elegido, setKind] = useState<Kind | null>(null);
  const kind: Kind | null = elegido ?? visibles[0]?.[0] ?? null;
  const [desde, setDesde] = useState(hace(30));
  const [hasta, setHasta] = useState(new Date().toLocaleDateString("en-CA"));
  const { data, isLoading } = useQuery({
    queryKey: ["report", kind, desde, hasta, i18n.language], enabled: kind !== null,
    queryFn: () => getReport(kind as Kind, { date_from: desde, date_to: hasta }),
  });
  const rapido = (dias: number) => { setDesde(hace(dias)); setHasta(new Date().toLocaleDateString("en-CA")); };
  return (
    <div className="billing-page notices-page fin-page">
      <header className="billing-head">
        <div>
          <h1>{t("reports.title")}</h1>
          <p>{t("reports.lead")}</p>
        </div>
        {hasPermission("reports.export") && kind && (
          <div className="acta-actions"><button type="button" className="acta-btn is-quiet"
            onClick={() => downloadFile(`/reports/${kind}/csv`, `reporte-${kind}-${desde}-${hasta}.csv`, { date_from: desde, date_to: hasta })}>{t("reports.exportCsv")}</button></div>
        )}
      </header>
      {kind === null ? (
        <p className="acta-empty">{t("reports.none")}</p>
      ) : (
        <Tabs tabs={visibles.map(([k]) => [k, t(`reports.kind.${k}`)] as [Kind, string])} value={kind} onChange={setKind} />
      )}
      {kind !== null && (
      <article className="acta">
        <div className="notices-toolbar fin-filters">
          <label className="notices-hint">{t("reports.from")} <input type="date" value={desde} onChange={(e) => setDesde(e.target.value)} /></label>
          <label className="notices-hint">{t("close.to")} <input type="date" value={hasta} onChange={(e) => setHasta(e.target.value)} /></label>
          <div className="acta-actions">
            {([7, 30, 90, 365] as const).map((d) => (
              <button key={d} type="button" className="acta-link" onClick={() => rapido(d)}>{t(`reports.quick.${d}`)}</button>))}
          </div>
        </div>
        {isLoading || !data ? <p className="acta-empty">{t("common.loading")}</p> : (
          <>
            <p className="notices-hint">{t("reports.range", { from: fecha(data.range[0]), to: fecha(data.range[1]) })}</p>
            <div className="fin-kpis">
              {data.kpis.map((k) => <div key={k.label} className="fin-kpi"><small>{k.label}</small>
                <strong>{k.value === null || k.value === undefined ? "—" : /^-?\d+\.\d{2}$/.test(String(k.value)) ? formatMoney(Number(k.value)) : k.value}</strong></div>)}
            </div>
            {data.sections.map((s) => <ReportSection key={s.title} section={s} />)}
          </>
        )}
      </article>
      )}
    </div>
  );
}

type Section = { title: string; columns: string[]; rows: (string | number | null)[][] };

/** Una sección del reporte: tabla común paginada (el reporte llega calculado completo). */
function ReportSection({ section }: { section: Section }) {
  const { t } = useTranslation("finance");
  const lista = useClientPagination(section.rows.map((celdas, n) => ({ celdas, n })), false);
  return (
    <section className="fin-section">
      <h2 className="fin-h2">{section.title}</h2>
      <PaginatedTable list={lista} getRowKey={(f) => String(f.n)} emptyMessage={t("reports.noData")}
        columns={section.columns.map((c, j) => ({
          key: String(j), header: c, className: j > 0 ? "mono" : undefined,
          render: (f: { celdas: (string | number | null)[] }) => f.celdas[j] ?? "—",
        }))} />
    </section>
  );
}
