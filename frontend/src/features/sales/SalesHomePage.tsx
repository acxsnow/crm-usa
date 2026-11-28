import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";

import "../billing/billing.css";
import "../programs/programs.css";
import "./sales.css";
import { useAuth } from "@/features/auth/AuthContext";
import { getBoard, myPrograms, salesKeys } from "./api";
import { Icon } from "@/components/ui/Icon";
import { Avatar } from "@/components/ui/Avatar";

/**
 * Inicio del vendedor (módulo 2, D5): sus programas y zonas, el botón para
 * tocar una puerta y lo que tiene pendiente (sin enviar o devuelto).
 */
export function SalesHomePage() {
  const { t } = useTranslation("sales");
  const { user } = useAuth();
  const { data: mios } = useQuery({ queryKey: salesKeys.mine, queryFn: myPrograms });
  const { data: tablero } = useQuery({ queryKey: salesKeys.board(false, true), queryFn: () => getBoard(false, true) });
  const prospectos = tablero?.find((c) => c.code === "new_prospect")?.cases ?? [];
  const devueltos = (tablero?.find((c) => c.code === "pending_approval")?.cases ?? []).filter((c) => c.substatus_code === "returned");
  const enviados = tablero?.find((c) => c.code === "pending_approval")?.count ?? 0;

  return (
    <div className="sales-page">
      <header className="sales-hello">
        <p>{t("home.hello", { name: user?.full_name?.split(" ")[0] ?? t("home.helloFallback") })}</p>
        <h1>{t("common.myDay")}</h1>
      </header>

      <Link to="/sales/visit" className="sales-knock">
        <span className="sales-knock-icon" aria-hidden="true"><Icon name="door" size={26} /></span>
        <span><strong>{t("home.knock")}</strong><small>{t("home.knockHint")}</small></span>
      </Link>

      {devueltos.length > 0 && (
        <section className="acta sales-block is-alert">
          <h2>{t("home.returnedTitle")}</h2>
          <p className="acta-lead">{t("home.returnedLead")}</p>
          <CaseList items={devueltos} />
        </section>
      )}

      <section className="acta sales-block">
        <div className="sales-block-head"><h2>{t("home.toFinish")}</h2><span className="billing-count">{prospectos.length}</span></div>
        {prospectos.length === 0 ? <p className="acta-empty">{t("home.nothingPending")}</p>
          : <CaseList items={prospectos} />}
        {enviados > 0 && <p className="acta-empty">{t("home.sentWaiting", { count: enviados })} · <Link to="/cases">{t("home.seeAll")}</Link></p>}
      </section>

      <section className="acta sales-block">
        <h2>{t("home.myPrograms")}</h2>
        {mios && mios.length === 0 && <p className="acta-empty">{t("home.noZone")}</p>}
        <ul className="sales-programs">
          {(mios ?? []).map((m) => (
            <li key={m.program.id}>
              <strong>{m.program.name}</strong>
              <span>{m.zones.map((z) => z.name).join(" · ")}</span>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}

function CaseList({ items }: { items: { id: string; case_number: string; customer_name: string | null; address: string; program_name: string | null }[] }) {
  const { t } = useTranslation("sales");
  return (
    <ul className="sales-cases">
      {items.map((c) => (
        <li key={c.id}>
          <Link to={`/cases/${c.id}/form`}>
            {c.customer_name ? <Avatar name={c.customer_name} size="sm" /> : <span className="ui-avatar is-sm is-door" aria-hidden="true"><Icon name="door" size={16} /></span>}
            <span className="sales-case-text"><strong>{c.customer_name ?? c.address}</strong><small>{c.case_number}{c.program_name ? ` · ${c.program_name}` : ` · ${t("common.noProgram")}`}</small></span>
            <span className="sales-case-go" aria-hidden="true"><Icon name="chevronRight" size={16} /></span>
          </Link>
        </li>
      ))}
    </ul>
  );
}
