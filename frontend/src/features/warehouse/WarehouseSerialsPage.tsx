import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { formatDate } from "@/lib/format";

import "../billing/billing.css";
import "../programs/programs.css";
import "../notifications/notifications.css";
import "../finance/finance.css";
import { PaginatedTable } from "@/components/DataTable";
import { FilterBar, type FilterFieldDef } from "@/components/FilterBar";
import { usePaginatedQuery } from "@/lib/usePaginatedQuery";
import { serialKeys, warehouseCatalogs, warehouseKeys, type WarehouseSerial } from "./api";

const PAGE_SIZE = 25;

function dia(iso: string | null): string {
  return iso ? formatDate(iso) : "";
}

/**
 * Dónde está cada equipo con serial (D-007): en bodega, entregado a una obra
 * con su orden de salida, o instalado. Se busca por el serial o por el nombre
 * del artículo; es la respuesta a «¿dónde quedó la unidad con este serial?».
 */
export function WarehouseSerialsPage() {
  const { t } = useTranslation("warehouse");
  const { data: cat } = useQuery({ queryKey: warehouseKeys.catalogs, queryFn: warehouseCatalogs, staleTime: Infinity });
  const [filtros, setFiltros] = useState<Record<string, string>>({});

  const lista = usePaginatedQuery<WarehouseSerial>({
    key: serialKeys.all, path: "/warehouse/serials", pageSize: PAGE_SIZE,
    params: { q: filtros.q || undefined, status: filtros.status || undefined },
  });

  const campos: FilterFieldDef[] = [
    { key: "q", label: t("serials.search"), type: "text", placeholder: t("serials.searchPlaceholder") },
    {
      key: "status", label: t("serials.status"), type: "select",
      options: Object.entries(cat?.serial_statuses ?? {}).map(([value, label]) => ({ value, label })),
    },
  ];

  return (
    <div className="billing-page notices-page fin-page">
      <header className="billing-head">
        <div>
          <h1>{t("serials.title")}</h1>
          <p>
            {t("serials.lead")}
          </p>
        </div>
      </header>

      <article className="acta">
        <FilterBar fields={campos} values={filtros} onApply={setFiltros} onClear={() => setFiltros({})} />
        <PaginatedTable list={lista} getRowKey={(s) => s.id}
          emptyMessage={filtros.q || filtros.status ? t("serials.emptyFilter") : t("serials.empty")}
          columns={[
            { key: "serial", header: t("serials.serial"), className: "mono", render: (s) => <strong>{s.serial}</strong> },
            { key: "articulo", header: t("serials.item"), render: (s) => (
              <>{s.item_name ?? t("serials.item")}<small>{[s.brand, s.manufacturer_part, s.sku].filter(Boolean).join(" · ")}</small></>
            ) },
            { key: "estado", header: t("serials.status"), render: (s) => (
              <>
                {s.status_label}
                {s.status === "installed" && s.installed_at && <small>{dia(s.installed_at)}</small>}
                {s.status === "delivered" && s.delivered_at && <small>{dia(s.delivered_at)}</small>}
              </>
            ) },
            { key: "obra", header: t("serials.job"), render: (s) => s.project_title ?? "—" },
            { key: "orden", header: t("serials.release"), render: (s) => s.release_number ?? "—" },
          ]} />
      </article>
    </div>
  );
}
