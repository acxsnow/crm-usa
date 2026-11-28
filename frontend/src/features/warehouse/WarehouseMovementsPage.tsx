import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { formatDate, formatMoney } from "@/lib/format";

import "../billing/billing.css";
import "../programs/programs.css";
import "../notifications/notifications.css";
import "../finance/finance.css";
import { PaginatedTable } from "@/components/DataTable";
import { FilterBar, type FilterFieldDef } from "@/components/FilterBar";
import { usePaginatedQuery } from "@/lib/usePaginatedQuery";
import { warehouseCatalogs, warehouseKeys, type WarehouseMovement } from "./api";

const PAGE_SIZE = 25;

/**
 * El libro de movimientos de la bodega: de dónde salió y a dónde fue cada cosa.
 *
 * Es la trazabilidad que pide el cuestionario del 19 de octubre: cada entrega
 * queda con el número de la orden de salida como referencia, así que desde aquí
 * se ve quién sacó qué y para qué obra.
 */
export function WarehouseMovementsPage() {
  const { t } = useTranslation("warehouse");
  const { data: cat } = useQuery({ queryKey: warehouseKeys.catalogs, queryFn: warehouseCatalogs, staleTime: Infinity });
  const [filtros, setFiltros] = useState<Record<string, string>>({});

  const params = {
    movement_type: filtros.movement_type || undefined,
    date_from: filtros.date_from || undefined,
    date_to: filtros.date_to || undefined,
  };
  const lista = usePaginatedQuery<WarehouseMovement>({
    key: warehouseKeys.movements, path: "/warehouse/movements", pageSize: PAGE_SIZE, params,
  });

  const campos: FilterFieldDef[] = [
    {
      key: "movement_type", label: t("movements.type"), type: "select",
      options: Object.entries(cat?.movement_types ?? {}).map(([value, label]) => ({ value, label })),
    },
    { key: "date_from", label: t("movements.from"), type: "text", placeholder: t("movements.datePlaceholder") },
    { key: "date_to", label: t("movements.to"), type: "text", placeholder: t("movements.datePlaceholder") },
  ];

  return (
    <div className="billing-page notices-page fin-page">
      <header className="billing-head">
        <div>
          <h1>{t("movements.title")}</h1>
          <p>{t("movements.lead")}</p>
        </div>
      </header>

      <article className="acta">
        <FilterBar fields={campos} values={filtros} onApply={setFiltros} onClear={() => setFiltros({})} />
        <PaginatedTable list={lista} getRowKey={(m) => m.id} emptyMessage={t("movements.empty")}
          rowClassName={(m) => (m.movement_type === "salida" ? "fin-overdue" : undefined)}
          columns={[
            { key: "fecha", header: t("movements.date"), render: (m) => (m.movement_date ? formatDate(m.movement_date) : "—") },
            { key: "articulo", header: t("movements.item"), render: (m) => (
              <><strong>{m.item_name ?? t("movements.item")}</strong>{m.note && <small>{m.note}</small>}</>
            ) },
            { key: "tipo", header: t("movements.type"), render: (m) => <>{m.movement_type_label}{m.reason_label && <small>{m.reason_label}</small>}</> },
            { key: "cantidad", header: t("movements.quantity"), className: "mono", render: (m) => <>{m.quantity} <small>{m.unit_label ?? ""}</small></> },
            { key: "donde", header: t("movements.where"), render: (m) => (
              <>{m.location_name ?? "—"}{m.vendor_location_id && <small>{t("movements.toTruck")}</small>}</>
            ) },
            { key: "referencia", header: t("movements.reference"), render: (m) => m.reference ?? (m.project_id ? t("movements.job") : "—") },
            { key: "valor", header: t("movements.value"), className: "mono", render: (m) => (m.amount ? formatMoney(m.amount) : "—") },
          ]} />
      </article>
    </div>
  );
}
