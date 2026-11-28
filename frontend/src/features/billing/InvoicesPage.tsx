import { useTranslation } from "react-i18next";
import { useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";

import "./billing.css";
import { useAuth } from "@/features/auth/AuthContext";
import { billingKeys, getBillingDashboard } from "./billingApi";
import { ClaimsInbox } from "./ClaimsInbox";
import { InvoicesTab } from "./InvoicesTab";
import { ProgramsConfigTab } from "./ProgramsConfigTab";
import { QuotesTab } from "./QuotesTab";

const TABS = [
  { key: "claims" },
  { key: "invoices" },
  { key: "quotes", permission: "quotes.manage" },
  { key: "programs" },
] as const;

/**
 * Facturación y cobro (módulo 6). Entrada del menú: la bandeja de cobros a
 * los programas; al lado, todas las facturas, las cotizaciones de trabajo
 * particular y la configuración de cada programa.
 */
export function InvoicesPage() {
  const { t } = useTranslation("billing");
  const [params, setParams] = useSearchParams();
  const { hasPermission } = useAuth();
  const tabs = TABS.filter((x) => !("permission" in x) || hasPermission(x.permission));
  const tab = tabs.find((x) => x.key === params.get("tab"))?.key ?? "claims";
  const { data: tablero } = useQuery({ queryKey: billingKeys.dashboard, queryFn: getBillingDashboard });
  const pendientes = tablero
    ? tablero.to_create.length + tablero.to_submit.length + tablero.rejected.length
    : 0;

  return (
    <div className="billing-page">
      <header className="billing-head">
        <h1>{t("page.title")}</h1>
        <p>{t("page.lead")}</p>
      </header>
      <nav className="billing-tabs" role="tablist" aria-label={t("page.tabsLabel")}>
        {tabs.map((x) => (
          <button key={x.key} type="button" role="tab" aria-selected={tab === x.key}
            className={`billing-tab${tab === x.key ? " is-active" : ""}`}
            onClick={() => setParams(x.key === "claims" ? {} : { tab: x.key })}>
            {t(`page.tab.${x.key}`)}
            {x.key === "claims" && pendientes > 0 && <span className="billing-count">{pendientes}</span>}
          </button>
        ))}
      </nav>
      {tab === "claims" && <ClaimsInbox />}
      {tab === "invoices" && <InvoicesTab />}
      {tab === "quotes" && <QuotesTab />}
      {tab === "programs" && <ProgramsConfigTab />}
    </div>
  );
}
