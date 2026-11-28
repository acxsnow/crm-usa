import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { formatDateTime } from "@/lib/format";
import { listAuditEventsPage } from "./api";
import { listUsers } from "@/features/users/api";
import { useAuth } from "@/features/auth/AuthContext";
import { FilterBar, type FilterFieldDef } from "@/components/FilterBar";
import { PaginatedTable, type Column } from "@/components/DataTable";
import { useTableFilters } from "@/lib/useTableFilters";
import type { AuditEvent } from "@/types/audit";

const PAGE_SIZE = 50;

const texto = (v: unknown) => (v === null || v === undefined || v === "" ? "—" : typeof v === "object" ? JSON.stringify(v) : String(v));

/** Antes → después de cada campo (D-020). Sin datos, nada. */
function Cambios({ evento }: { evento: AuditEvent }) {
  const { t } = useTranslation("audit");
  const antes = evento.before_data ?? {};
  const despues = evento.after_data ?? {};
  // Los campos que cambiaron son los del «después»; el «antes» a veces guarda
  // más de lo que cambió (nombre, zona y moneda de la organización) y mostrarlo
  // como «valor → —» hacía creer que se había borrado. Sin «después» (un
  // borrado), se muestra lo que había.
  const conDespues = Object.keys(despues).length > 0;
  const campos = conDespues ? Object.keys(despues) : Object.keys(antes);
  if (campos.length === 0) return <span>—</span>;
  return (
    <details>
      <summary>{t("viewChanges", { count: campos.length })}</summary>
      <ul className="audit-changes">
        {campos.map((c) => (
          <li key={c}>
            <strong>{c}:</strong>{" "}
            {conDespues ? (
              <>{c in antes ? <><span>{texto(antes[c])}</span> → </> : null}<span>{texto(despues[c])}</span></>
            ) : (
              <span>{texto(antes[c])} {t("before")}</span>
            )}
          </li>
        ))}
      </ul>
      {evento.ip_address && <small>{t("from", { ip: evento.ip_address })}</small>}
    </details>
  );
}

export function AuditLogPage() {
  const { t } = useTranslation("audit");
  const { filters, page, setFilters, clearFilters, setPage, extraParams } = useTableFilters();
  const { data, isLoading } = useQuery({
    queryKey: ["audit-events", page, extraParams],
    queryFn: () => listAuditEventsPage(page, PAGE_SIZE, extraParams),
  });
  // Nombre y filtro por persona: con `users.read` (Administración, Contabilidad,
  // Gerencia) o `users.manage`. Sin ninguno se muestra el identificador.
  const { hasPermission } = useAuth();
  const canListUsers = hasPermission("users.read") || hasPermission("users.manage");
  const { data: users } = useQuery({ queryKey: ["users"], queryFn: listUsers, enabled: canListUsers,
                                     retry: false, throwOnError: false });

  const actorName = (actorUserId: string | null) => {
    if (!actorUserId) return t("system");
    const match = users?.items.find((u) => u.id === actorUserId);
    return match ? match.full_name : actorUserId;
  };

  const filterFields: FilterFieldDef[] = [
    { key: "action", label: t("action"), type: "text", placeholder: t("actionPlaceholder") },
    ...(users && users.items.length > 0
      ? [
          {
            key: "actor_user_id",
            label: t("actor"),
            type: "select" as const,
            options: users.items.map((u) => ({ value: u.id, label: u.full_name })),
          },
        ]
      : []),
  ];

  const columns: Column<AuditEvent>[] = [
    { key: "created_at", header: t("date"), render: (e) => formatDateTime(e.created_at) },
    { key: "actor", header: t("actor"), render: (e) => actorName(e.actor_user_id) },
    { key: "action", header: t("action") },
    {
      key: "entity",
      header: t("entity"),
      render: (e) => `${e.entity_type ?? "—"}${e.entity_id ? ` (${e.entity_id.slice(0, 8)}…)` : ""}`,
    },
    { key: "changes", header: t("changes"), render: (e) => <Cambios evento={e} /> },
  ];

  return (
    <div>
      <h1>{t("title")}</h1>
      <p className="page-subtitle">{t("subtitle")}</p>

      <FilterBar fields={filterFields} values={filters} onApply={setFilters} onClear={clearFilters} />
      <PaginatedTable columns={columns} getRowKey={(e) => e.id} emptyMessage={t("empty")}
        list={{ items: data?.items ?? [], isLoading, controls: { page, pageSize: PAGE_SIZE, total: data?.total ?? 0, onPageChange: setPage } }} />
    </div>
  );
}
