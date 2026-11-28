import { useTranslation } from "react-i18next";
import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/features/auth/AuthContext";
import { CollectPayment } from "./CollectPayment";
import { listProjectOpenInvoices, usd } from "./api";

/**
 * Cobrar en la obra (como el técnico en Housecall Pro): las facturas del
 * trabajo particular de esta obra que tienen saldo, cada una con su «Cobrar».
 */
export function ProjectCollect({ projectId }: { projectId: string }) {
  const { t } = useTranslation("payments");
  const { hasPermission } = useAuth();
  const puede = hasPermission("payments.collect");
  const { data, refetch } = useQuery({ queryKey: ["project-open-invoices", projectId],
    queryFn: () => listProjectOpenInvoices(projectId), enabled: puede });
  if (!puede || !data?.length) return null;
  return (
    <section className="annex-section" aria-labelledby="anexo-cobro">
      <div className="annex-section-head"><h3 id="anexo-cobro">{t("project.title")}</h3></div>
      <p className="acta-lead">{t("project.lead")}</p>
      {data.map((f) => (
        <div key={f.id} className="pay-project-invoice">
          <p><strong>{t("project.invoice", { number: f.invoice_number })}</strong> · {t("project.totalBalance", { total: usd(f.total), balance: usd(f.balance) })}</p>
          <CollectPayment invoiceId={f.id} balance={Number(f.balance)} onPaid={() => { void refetch(); }} />
        </div>
      ))}
    </section>
  );
}
