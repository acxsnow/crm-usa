import { useState } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CancelProjectStep } from "./components/VisitsPanel";
import { listProjectsPage } from "./api";
import { listUsers } from "@/features/users/api";
import { useAuth } from "@/features/auth/AuthContext";
import { FilterBar, type FilterFieldDef } from "@/components/FilterBar";
import { PaginatedTable, type Column } from "@/components/DataTable";
import { useTableFilters } from "@/lib/useTableFilters";
import type { Project, ProjectStatus } from "@/types/fieldOps";

const PAGE_SIZE = 20;
const PROJECT_STATUSES: ProjectStatus[] = ["planning", "scheduled", "in_progress", "completed", "cancelled"];

export function ProjectsPage() {
  const { t } = useTranslation("fieldOps");
  const { filters, page, setFilters, clearFilters, setPage, extraParams } = useTableFilters();
  const { data, isLoading } = useQuery({
    queryKey: ["projects", page, extraParams],
    queryFn: () => listProjectsPage(page, PAGE_SIZE, extraParams),
  });
  const projects = data?.items;
  // Solo quien puede ver la lista de usuarios (`users.read` o `users.manage`)
  // la pide; el técnico, que ve solo sus proyectos, se queda sin este filtro en
  // vez de recibir un 403 en cada visita.
  const { hasPermission } = useAuth();
  const qc = useQueryClient();
  // «Eliminar» (pedido del cliente, 1 dic 2026) es «Cancelar obra»: con motivo,
  // borrado lógico; si viene de un expediente, este queda cerrado con ese motivo.
  const puedeEliminar = hasPermission("projects.close");
  const [eliminando, setEliminando] = useState<Project | null>(null);
  const canListUsers = hasPermission("users.read") || hasPermission("users.manage");
  const { data: allUsers } = useQuery({ queryKey: ["users"], queryFn: listUsers, enabled: canListUsers,
                                        retry: false, throwOnError: false });

  const filterFields: FilterFieldDef[] = [
    { key: "q", label: t("projects.search"), type: "text", placeholder: t("projects.searchPlaceholder") },
    {
      key: "status",
      label: t("projects.status"),
      type: "select",
      // Los mismos nombres que la etiqueta de la tabla.
      options: PROJECT_STATUSES.map((value) => ({ value, label: t(`status.${value}`) })),
    },
    ...(allUsers && allUsers.items.length > 0
      ? [
          {
            key: "technician_id",
            label: t("projects.technician"),
            type: "select" as const,
            options: allUsers.items.map((u) => ({ value: u.id, label: u.full_name })),
          },
        ]
      : []),
  ];

  const columns: Column<Project>[] = [
    { key: "title", header: t("projects.colJob"), render: (p) => (
      // El nombre del cliente encabeza la fila, no el número (pedido de Administración, 3 dic 2026).
      <>{p.customer_name || p.title}{(p.case_number ?? p.quote_number) && <small className="project-ref"> · {p.case_number ?? p.quote_number}</small>}{p.my_access === "read_only" && <span className="billing-chip read-only-chip">{t("projects.readOnly")}</span>}</>
    ) },
    { key: "address", header: t("projects.colAddress"), render: (p) => [p.address_street, p.address_unit].filter(Boolean).join(", ") || "—" },
    { key: "status", header: t("projects.colStatus"), render: (p) => <span className={`status-pill status-${p.status}`}>{t(`status.${p.status}`)}</span> },
    { key: "scheduled_date", header: t("projects.colScheduled"), render: (p) => p.scheduled_date ?? "—" },
    {
      key: "actions",
      header: "",
      render: (p) => (
        <span className="row-actions">
          <Link className="link-button" to={`/projects/${p.id}`} state={{ backTo: "/projects", backLabel: t("projects.backLabel") }}>
            {t("projects.view")}
          </Link>
          {puedeEliminar && p.status !== "completed" && p.status !== "cancelled" && (
            <button type="button" className="link-button is-danger" onClick={() => setEliminando(p)}>
              {t("projects.delete")}
            </button>
          )}
        </span>
      ),
    },
  ];

  return (
    <div>
      <h1>{t("projects.title")}</h1>
      {/* Sin «Crear proyecto»: el proyecto nace solo cuando el expediente pasa a
          «Aprobado» (field_ops/case_hooks.py). Uno creado a mano quedaba sin
          expediente, programa ni etapas (revisión del 19 oct). */}
      <p className="page-subtitle">{t("projects.subtitle")}</p>

      {eliminando && (
        <div className="dispatch-dialog" role="dialog" aria-modal="true" aria-labelledby="eliminar-obra-titulo">
          <div className="dispatch-dialog-card">
            <h2 id="eliminar-obra-titulo">{t("projects.deleteTitle", { title: eliminando.title })}</h2>
            <p className="acta-item-note">{eliminando.case_id ? t("projects.deleteHintCase") : t("projects.deleteHint")}</p>
            <CancelProjectStep project={eliminando} canCancel startOpen onBack={() => setEliminando(null)}
              onDone={() => { setEliminando(null); return qc.invalidateQueries({ queryKey: ["projects"] }); }} />
          </div>
        </div>
      )}

      <FilterBar fields={filterFields} values={filters} onApply={setFilters} onClear={clearFilters} />
      <PaginatedTable columns={columns} getRowKey={(p) => p.id} emptyMessage={t("projects.empty")}
        list={{ items: projects ?? [], isLoading, controls: { page, pageSize: PAGE_SIZE, total: data?.total ?? 0, onPageChange: setPage } }} />
    </div>
  );
}
