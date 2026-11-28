import { useEffect, useState } from "react";
import { PermissionPicker } from "./components/PermissionPicker";
import {
  useCreateRole,
  useDeleteRole,
  usePermissionCatalog,
  useRoles,
  useUpdateRole,
} from "./queries";
import type { Role } from "@/types/users";
import { confirmAction } from "@/components/ui/ConfirmDialog";
import { useTranslation } from "react-i18next";

/** Mensaje del backend, que ya viene en español y explica la regla concreta. */
function mensajeDeError(err: unknown, porDefecto: string): string {
  const detail = (err as { response?: { data?: { detail?: string } } })?.response?.data?.detail;
  return detail ?? porDefecto;
}

const CODIGO_VALIDO = /^[a-z][a-z0-9_]{2,49}$/;

export function RolesPage() {
  const { t } = useTranslation("roles");
  const { data: roles, isLoading: cargandoRoles, isError: errorRoles } = useRoles();
  const { data: catalog, isLoading: cargandoCatalogo } = usePermissionCatalog();
  const crear = useCreateRole();
  const actualizar = useUpdateRole();
  const borrar = useDeleteRole();

  const [seleccionado, setSeleccionado] = useState<string | null>(null);
  const [nombre, setNombre] = useState("");
  const [permisos, setPermisos] = useState<string[]>([]);
  const [creando, setCreando] = useState(false);
  const [codigoNuevo, setCodigoNuevo] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);

  const rolActual: Role | undefined = roles?.find((r) => r.code === seleccionado);

  // Al cambiar de rol se carga su estado en el formulario.
  useEffect(() => {
    if (rolActual) {
      setNombre(rolActual.name);
      setPermisos(rolActual.permissions);
      setCreando(false);
      setError(null);
    }
  }, [rolActual?.code]); // eslint-disable-line react-hooks/exhaustive-deps

  function empezarCreacion() {
    setCreando(true);
    setSeleccionado(null);
    setCodigoNuevo("");
    setNombre("");
    setPermisos([]);
    setError(null);
    setAviso(null);
  }

  async function guardar() {
    setError(null);
    setAviso(null);
    try {
      if (creando) {
        if (!CODIGO_VALIDO.test(codigoNuevo)) {
          setError(
            t("codeInvalid")
          );
          return;
        }
        if (!nombre.trim()) {
          setError(t("nameRequired"));
          return;
        }
        const creado = await crear.mutateAsync({
          code: codigoNuevo,
          name: nombre.trim(),
          permissions: permisos,
        });
        setCreando(false);
        setSeleccionado(creado.code);
      } else if (rolActual) {
        await actualizar.mutateAsync({
          code: rolActual.code,
          name: nombre.trim(),
          permissions: permisos,
        });
      }
    } catch (err) {
      setError(mensajeDeError(err, t("saveFailed")));
    }
  }

  async function eliminar(role: Role) {
    setError(null);
    setAviso(null);
    if (!(await confirmAction({ title: t("deleteTitle", { name: role.name }), message: t("deleteMessage"), confirmLabel: t("delete"), danger: true }))) {
      return;
    }
    try {
      await borrar.mutateAsync(role.code);
      if (seleccionado === role.code) setSeleccionado(null);
    } catch (err) {
      setError(mensajeDeError(err, t("deleteFailed")));
    }
  }

  if (cargandoRoles || cargandoCatalogo) {
    return <p className="loading-state">{t("loading")}</p>;
  }
  if (errorRoles || !roles || !catalog) {
    return <p className="form-error">{t("loadFailed")}</p>;
  }

  const bloqueado = Boolean(rolActual?.is_locked);

  return (
    <div className="roles-page">
      <div className="page-heading">
        <div>
          <h1>{t("title")}</h1>
          <p className="page-subtitle">
            {t("subtitle")}
          </p>
        </div>
        <button className="primary-button" onClick={empezarCreacion}>
          {t("create")}
        </button>
      </div>

      {aviso && <p className="form-success">{aviso}</p>}

      <div className="roles-layout">
        <aside className="roles-list">
          {roles.map((role) => (
            <button
              key={role.code}
              type="button"
              className={role.code === seleccionado ? "role-item selected" : "role-item"}
              onClick={() => setSeleccionado(role.code)}
            >
              <span className="role-item-name">{role.name}</span>
              <span className="role-item-meta">
                {role.is_system ? t("builtIn") : t("custom")} · {t("permissionsCount", { count: role.permissions.length })} ·{" "}
                {t("usersCount", { count: role.user_count })}
              </span>
            </button>
          ))}
          {roles.length === 0 && <p className="empty-state">{t("noRoles")}</p>}
        </aside>

        <section className="role-detail">
          {!creando && !rolActual && (
            <p className="empty-state">{t("pickOne")}</p>
          )}

          {(creando || rolActual) && (
            <>
              <div className="role-detail-header">
                <h2>{creando ? t("newRole") : rolActual?.name}</h2>
                {rolActual && !rolActual.is_system && (
                  <button className="ghost-button danger" onClick={() => eliminar(rolActual)}>
                    {t("delete")}
                  </button>
                )}
              </div>

              {bloqueado && (
                <p className="info-banner">
                  {t("adminLocked")}
                </p>
              )}

              {creando && (
                <label className="field">
                  <span>{t("code")}</span>
                  <input
                    value={codigoNuevo}
                    onChange={(e) => setCodigoNuevo(e.target.value.toLowerCase())}
                    placeholder={t("codePlaceholder")}
                  />
                  <small>{t("codeHelp")}</small>
                </label>
              )}

              <label className="field">
                <span>{t("name")}</span>
                <input
                  value={nombre}
                  onChange={(e) => setNombre(e.target.value)}
                  disabled={bloqueado}
                  placeholder={t("namePlaceholder")}
                />
              </label>

              {error && <p className="form-error">{error}</p>}

              <PermissionPicker
                catalog={catalog}
                selected={bloqueado ? catalog.permissions.map((p) => p.code) : permisos}
                onChange={setPermisos}
                disabled={bloqueado}
              />

              {!bloqueado && (
                <div className="role-actions">
                  <button
                    className="primary-button"
                    onClick={guardar}
                    disabled={crear.isPending || actualizar.isPending}
                  >
                    {crear.isPending || actualizar.isPending ? t("saving") : t("save")}
                  </button>
                  <span className="role-actions-hint">
                    {t("selected", { count: permisos.length })}
                  </span>
                </div>
              )}
            </>
          )}
        </section>
      </div>
    </div>
  );
}
