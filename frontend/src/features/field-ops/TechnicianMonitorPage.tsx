import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { listTechnicianMonitor, updateTechnicianAvailability, type TechnicianMonitorRow } from "./api";
import { PaginatedTable, type Column } from "@/components/DataTable";
import { useClientPagination } from "@/lib/useClientPagination";
import { FilterBar, type FilterFieldDef } from "@/components/FilterBar";

const filterFields = (t: TFunction<"fieldOps">): FilterFieldDef[] => [
  { key: "q", label: t("monitor.search"), type: "text", placeholder: t("monitor.searchPlaceholder") },
  {
    key: "logueado",
    label: t("monitor.loggedIn"),
    type: "select",
    options: [
      { value: "true", label: t("monitor.yes") },
      { value: "false", label: t("monitor.no") },
    ],
  },
  {
    key: "en_cola",
    label: t("monitor.inQueue"),
    type: "select",
    options: [
      { value: "true", label: t("monitor.available") },
      { value: "false", label: t("monitor.unavailable") },
    ],
  },
];

export function TechnicianMonitorPage() {
  const { t } = useTranslation("fieldOps");
  const queryClient = useQueryClient();
  const { data, isLoading } = useQuery({
    queryKey: ["technician-monitor"],
    queryFn: listTechnicianMonitor,
    refetchInterval: 30_000,
  });

  const [filters, setFilters] = useState<Record<string, string>>({});

  const toggleMutation = useMutation({
    mutationFn: ({ userId, isAvailable }: { userId: string; isAvailable: boolean }) =>
      updateTechnicianAvailability(userId, isAvailable),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["technician-monitor"] }),
  });

  // Client-side filtering: the monitor already fetches every active field
  // technician in one call (no pagination), so there's no server round-trip
  // to save by pushing this down to the backend.
  const rows = (data ?? []).filter((r) => {
    if (filters.q && !r.full_name.toLowerCase().includes(filters.q.toLowerCase())) return false;
    if (filters.logueado && String(r.logueado) !== filters.logueado) return false;
    if (filters.en_cola && String(r.en_cola) !== filters.en_cola) return false;
    return true;
  });
  // Filtrada aquí, se pagina aquí también (con muchos técnicos la tabla no tenía fin).
  const tecnicos = useClientPagination(rows, isLoading);

  const columns: Column<TechnicianMonitorRow>[] = [
    { key: "full_name", header: t("monitor.technician") },
    {
      key: "logueado",
      header: t("monitor.loggedIn"),
      render: (r) => <span className={`status-pill ${r.logueado ? "status-active" : "status-inactive"}`}>{r.logueado ? t("monitor.yes") : t("monitor.no")}</span>,
    },
    {
      key: "en_cola",
      header: t("monitor.inQueue"),
      render: (r) => (
        <button
          className="link-button"
          disabled={toggleMutation.isPending}
          onClick={() => toggleMutation.mutate({ userId: r.user_id, isAvailable: !r.en_cola })}
        >
          {r.en_cola ? t("monitor.available") : t("monitor.unavailable")}
        </button>
      ),
    },
    { key: "casos_asignados", header: t("monitor.assigned") },
    { key: "casos_gestionados_hoy", header: t("monitor.handledToday") },
    {
      key: "tiempo_gestion_hoy_dias",
      header: t("monitor.handlingTime"),
      render: (r) => (r.tiempo_gestion_hoy_dias === null ? "—" : t("monitor.days", { value: r.tiempo_gestion_hoy_dias.toFixed(1) })),
    },
  ];

  return (
    <div>
      <h1>{t("monitor.title")}</h1>
      <p className="page-subtitle">{t("monitor.subtitle")}</p>
      <FilterBar fields={filterFields(t)} values={filters} onApply={setFilters} onClear={() => setFilters({})} />
      <PaginatedTable columns={columns} list={tecnicos} getRowKey={(r) => r.user_id} emptyMessage={t("monitor.empty")} />
    </div>
  );
}
