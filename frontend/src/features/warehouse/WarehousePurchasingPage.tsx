import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { formatMoney } from "@/lib/format";

import "../billing/billing.css";
import "../programs/programs.css";
import "../notifications/notifications.css";
import "../finance/finance.css";
import { PaginatedTable } from "@/components/DataTable";
import { useClientPagination } from "@/lib/useClientPagination";
import { getPurchasing, warehouseKeys } from "./api";


function dinero(valor: string | null | undefined): string {
  if (valor === null || valor === undefined) return "—";
  return formatMoney(valor);
}

/**
 * Compras por adelantado (punto 3 del cuestionario del 19 de octubre).
 *
 * «El inventario lo hacen el fin de semana»: con el presupuesto de las obras que
 * todavía no terminan se sabe qué material va a hacer falta y cuánto hay en
 * bodega, así que la compra del fin de semana sale de aquí y no de la memoria.
 */
export function WarehousePurchasingPage() {
  const { t } = useTranslation("warehouse");
  const { data, isLoading } = useQuery({ queryKey: warehouseKeys.purchasing, queryFn: getPurchasing });
  // Es un reporte calculado completo: se pagina aquí y los totales suman todo.
  const lista = useClientPagination(data?.rows, isLoading);

  return (
    <div className="billing-page notices-page fin-page">
      <header className="billing-head">
        <div>
          <h1>{t("purchasing.title")}</h1>
          <p>
            {t("purchasing.lead")}
          </p>
        </div>
      </header>

      <article className="acta">
        <PaginatedTable list={lista} getRowKey={(f) => f.item_id}
          emptyMessage={t("purchasing.empty")}
          columns={[
            { key: "articulo", header: t("purchasing.item"), render: (f) => <><strong>{f.item_name}</strong>{f.sku && <small>{f.sku}</small>}</> },
            { key: "presupuestado", header: t("purchasing.budgeted"), render: (f) => `${f.budgeted} ${f.unit}` },
            { key: "entregado", header: t("purchasing.delivered"), render: (f) => `${f.delivered} ${f.unit}` },
            { key: "falta", header: t("purchasing.pending"), render: (f) => `${f.pending} ${f.unit}` },
            { key: "bodega", header: t("purchasing.inStock"), render: (f) => `${f.in_stock} ${f.unit}` },
            { key: "comprar", header: t("purchasing.toBuy"), render: (f) => <strong>{f.to_buy} {f.unit}</strong> },
            { key: "unitario", header: t("purchasing.unitCost"), className: "mono", render: (f) => dinero(f.unit_cost) },
            { key: "estimado", header: t("purchasing.estimated"), className: "mono", render: (f) => dinero(f.estimated_cost) },
            { key: "existencia", header: t("purchasing.stock"), render: (f) => (f.below_minimum ? t("purchasing.belowMin") : t("purchasing.enough")) },
          ]}
          footer={[t("purchasing.total"), data?.totals.budgeted, null, null, null, data?.totals.to_buy, null, null, t("purchasing.items", { count: data?.totals.items ?? 0 })]} />
      </article>
    </div>
  );
}
