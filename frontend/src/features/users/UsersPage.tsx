import { useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { formatDateTime } from "@/lib/format";
import { activateUser, deactivateUser, inviteUser, listRoles, listUsersPage, regenerateInvitationLink } from "./api";
import { FilterBar, type FilterFieldDef } from "@/components/FilterBar";
import { PaginatedTable, type Column } from "@/components/DataTable";
import { useTableFilters } from "@/lib/useTableFilters";
import { UserEditPanel, rolesAsignables } from "./components/UserEditPanel";
import { UserProfilePanel } from "./components/UserProfilePanel";
import { UserPasswordPanel } from "./components/UserPasswordPanel";
import { useAuth } from "@/features/auth/AuthContext";
import type { OrgUser } from "@/types/users";
import { Avatar } from "@/components/ui/Avatar";
import { StatusBadge } from "@/components/ui/StatusBadge";

const PAGE_SIZE = 20;

const emptyForm = { email: "", full_name: "", role_codes: [] as string[] };

export function UsersPage() {
  const { t } = useTranslation("users");
  const queryClient = useQueryClient();
  const { filters, page, setFilters, clearFilters, setPage, extraParams } = useTableFilters();
  const { data, isLoading } = useQuery({
    queryKey: ["users", page, extraParams],
    queryFn: () => listUsersPage(page, PAGE_SIZE, extraParams),
  });
  const { user, hasPermission } = useAuth();
  const puedeCambiarClave = hasPermission("users.set_password");
  // Administración entra a Usuarios solo por el cambio de contraseña: sin
  // `users.manage` no ve invitar, editar, activar ni desactivar.
  const puedeAdministrar = hasPermission("users.manage");
  const { data: roles } = useQuery({ queryKey: ["roles"], queryFn: listRoles, enabled: puedeAdministrar });

  const [form, setForm] = useState(emptyForm);
  const [error, setError] = useState<string | null>(null);
  const [editando, setEditando] = useState<OrgUser | null>(null);
  const [viendo, setViendo] = useState<OrgUser | null>(null);
  const [cambiandoClave, setCambiandoClave] = useState<OrgUser | null>(null);

  // El enlace de la invitación, para copiarlo y mandarlo por WhatsApp si el
  // correo no llega (14 nov 2026).
  const [enlace, setEnlace] = useState<{ nombre: string; link: string } | null>(null);
  const [copiado, setCopiado] = useState(false);
  const mostrarEnlace = (nombre: string, link: string) => { setEnlace({ nombre, link }); setCopiado(false); };

  const inviteMutation = useMutation({
    mutationFn: inviteUser,
    onSuccess: (nuevo) => {
      queryClient.invalidateQueries({ queryKey: ["users"] });
      setForm(emptyForm);
      setError(null);
      mostrarEnlace(nuevo.full_name, nuevo.invite_link);
    },
    onError: (err: unknown) => {
      const detail = (err as { response?: { data?: { detail?: string } } })?.response?.data?.detail;
      setError(detail ?? t("page.inviteFailed"));
    },
  });

  const activateMutation = useMutation({
    mutationFn: activateUser,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["users"] }),
  });

  const deactivateMutation = useMutation({
    mutationFn: deactivateUser,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["users"] }),
  });

  const linkMutation = useMutation({
    mutationFn: (u: OrgUser) => regenerateInvitationLink(u.id),
    onSuccess: (link, u) => { setError(null); mostrarEnlace(u.full_name, link); },
    onError: (err: unknown) => {
      const detail = (err as { response?: { data?: { detail?: string } } })?.response?.data?.detail;
      setError(detail ?? t("page.linkFailed"));
    },
  });

  async function copiarEnlace() {
    if (!enlace) return;
    try {
      await navigator.clipboard.writeText(enlace.link);
      setCopiado(true);
    } catch {
      setCopiado(false);  // sin permiso del portapapeles: el campo queda seleccionado para copiarlo a mano
    }
  }

  /** Una persona tiene un rol y solo uno: elegir reemplaza, no suma. */
  function elegirRol(code: string) {
    setForm((f) => ({ ...f, role_codes: [code] }));
  }

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (!form.email.trim() || !form.full_name.trim() || form.role_codes.length === 0) {
      setError(t("page.required"));
      return;
    }
    inviteMutation.mutate(form);
  }

  const atLimit = data ? data.active_user_count >= data.max_active_users : false;

  const filterFields: FilterFieldDef[] = [
    { key: "q", label: t("page.search"), type: "text", placeholder: t("page.searchPlaceholder") },
    {
      key: "status",
      label: t("page.statusLabel"),
      type: "select",
      options: [
        { value: "invited", label: t("status.invited") },
        { value: "active", label: t("status.active") },
        { value: "inactive", label: t("status.inactive") },
        { value: "locked", label: t("status.locked") },
      ],
    },
    ...(roles && roles.length > 0
      ? [
          {
            key: "role",
            label: t("page.role"),
            type: "select" as const,
            options: roles.map((r) => ({ value: r.code, label: r.name })),
          },
        ]
      : []),
  ];

  const columns: Column<OrgUser>[] = [
    {
      key: "full_name", header: t("page.name"), render: (u) => (
        <span className="ui-person">
          <Avatar name={u.full_name} />
          <span className="ui-person-text">
            <span className="ui-person-name">{u.full_name}</span>
            <small className="ui-only-mobile">{u.email}</small>
          </span>
        </span>
      ),
    },
    { key: "email", header: t("page.email"), className: "is-hide-mobile" },
    {
      key: "roles",
      header: t("page.roles"),
      // Se muestra la etiqueta ("Vendedor"), no el código ("salesperson").
      render: (u) =>
        u.roles.map((code) => roles?.find((r) => r.code === code)?.name ?? code).join(", "),
    },
    {
      key: "status",
      header: t("page.statusLabel"),
      className: "is-corner",
      render: (u) => (
        <StatusBadge tone={u.status === "active" ? "ok" : u.status === "invited" ? "info" : "neutral"}>{u.status === "active" ? t("status.active") : u.status === "invited" ? t("status.invited") : t("status.inactive")}</StatusBadge>
      ),
    },
    { key: "last_login_at", header: t("page.lastLogin"), render: (u) => (u.last_login_at ? formatDateTime(u.last_login_at) : "—") },
    {
      key: "actions",
      header: "",
      render: (u) => (
        <span className="row-actions">
          <button className="link-button" onClick={() => { setEditando(null); setViendo(u); }}>
            {t("page.viewProfile")}
          </button>
          {puedeAdministrar && (
            <button className="link-button" onClick={() => { setViendo(null); setEditando(u); }}>
              {t("page.edit")}
            </button>
          )}
          {puedeCambiarClave && u.status === "active"
            && (!u.roles.includes("organization_admin") || (user?.can_grant_admin ?? false)) && (
            <button className="link-button" onClick={() => { setEditando(null); setViendo(null); setCambiandoClave(u); }}>
              {t("page.changePassword")}
            </button>
          )}
          {puedeAdministrar && u.status === "invited" && (
            <button className="link-button" disabled={linkMutation.isPending} onClick={() => linkMutation.mutate(u)}>
              {t("page.newLink")}
            </button>
          )}
          {!puedeAdministrar ? null : u.status === "active" ? (
            <button className="link-button" disabled={deactivateMutation.isPending} onClick={() => deactivateMutation.mutate(u.id)}>
              {t("page.deactivate")}
            </button>
          ) : (
            <button className="link-button" disabled={activateMutation.isPending} onClick={() => activateMutation.mutate(u.id)}>
              {t("page.activate")}
            </button>
          )}
        </span>
      ),
    },
  ];

  return (
    <div>
      <div className="page-heading"><div><p className="eyebrow">{t("page.eyebrow")}</p><h1>{t("page.title")}</h1>
        <p className="page-subtitle">{t("page.subtitle")}</p></div></div>

      {data && (
        <p className="page-subtitle">
          {t("page.activeCount", { active: data.active_user_count, max: data.max_active_users })}
          {atLimit && <span className="warning-banner" style={{ marginLeft: "0.5rem" }}>{t("page.limitReached")}</span>}
        </p>
      )}

      {puedeAdministrar && (
      <form className="inline-form ui-invite" onSubmit={handleSubmit} style={{ flexWrap: "wrap", alignItems: "flex-start" }}>
        <input
          placeholder={t("page.email")}
          type="email"
          value={form.email}
          onChange={(e) => setForm({ ...form, email: e.target.value })}
          required
        />
        <input
          placeholder={t("page.fullName")}
          value={form.full_name}
          onChange={(e) => setForm({ ...form, full_name: e.target.value })}
          required
        />
        <div style={{ display: "flex", flexWrap: "wrap", gap: "0.5rem" }}>
          {rolesAsignables(roles ?? [], user?.can_grant_admin ?? false, []).map((role) => (
            <label key={role.code} style={{ display: "flex", alignItems: "center", gap: "0.25rem", fontSize: "0.85rem" }}>
              <input
                type="radio"
                name="rol-de-la-invitacion"
                value={role.code}
                checked={form.role_codes[0] === role.code}
                onChange={() => elegirRol(role.code)}
              />
              {role.name}
            </label>
          ))}
        </div>
        <button type="submit" disabled={inviteMutation.isPending || atLimit}>
          {inviteMutation.isPending ? t("page.inviting") : t("page.invite")}
        </button>
      </form>
      )}
      {error && <p className="warning-banner">{error}</p>}
      {enlace && (
        <div className="invite-link-box" role="status">
          <p>
            <strong>{t("page.linkTitle", { name: enlace.nombre })}</strong> {t("page.linkHelp")}
          </p>
          <div className="invite-link-row">
            <input readOnly aria-label={t("page.linkLabel")} value={enlace.link} onFocus={(e) => e.target.select()} />
            <button type="button" className="acta-btn is-primary" onClick={copiarEnlace}>{copiado ? t("page.copied") : t("page.copy")}</button>
            <button type="button" className="link-button" onClick={() => setEnlace(null)}>{t("page.close")}</button>
          </div>
        </div>
      )}

      {editando && (
        <UserEditPanel
          // La clave fuerza un montaje nuevo al cambiar de persona: el estado
          // del panel se toma de `user` al montar, así que sin esto abrir otra
          // fila conservaría el nombre y los roles de la anterior.
          key={editando.id}
          user={editando}
          roles={roles ?? []}
          onClose={() => setEditando(null)}
        />
      )}

      {cambiandoClave && (
        <UserPasswordPanel key={cambiandoClave.id} user={cambiandoClave} onClose={() => setCambiandoClave(null)} />
      )}

      {viendo && <UserProfilePanel key={viendo.id} user={viendo} onClose={() => setViendo(null)} />}

      <FilterBar fields={filterFields} values={filters} onApply={setFilters} onClear={clearFilters} />
      <PaginatedTable columns={columns} getRowKey={(u) => u.id} emptyMessage={t("page.empty")}
        list={{ items: data?.items ?? [], isLoading, controls: { page, pageSize: PAGE_SIZE, total: data?.total ?? 0, onPageChange: setPage } }} />
    </div>
  );
}
