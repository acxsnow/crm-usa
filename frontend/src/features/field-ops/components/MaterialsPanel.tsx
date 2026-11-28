import { useState } from "react";
import { useTranslation } from "react-i18next";
import { DataTable, RowAction, RowActions } from "@/components/DataTable";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { hasAnyPermission } from "@/config/navigation";
import { useAuth } from "@/features/auth/AuthContext";
import {
  addMaterial,
  apiErrorMessage,
  deleteMaterial,
  fieldKeys,
  listMaterials,
  useRefreshProject,
} from "@/features/field-ops/module5Api";
import { approveRelease, listProjectReleases, submitRelease } from "@/features/warehouse/api";
import { formatNumber } from "@/lib/format";

const ESTADOS_SALIDA = ["borrador", "por_autorizar", "autorizada", "rechazada", "entregada", "anulada"] as const;
type EstadoSalida = (typeof ESTADOS_SALIDA)[number];
const esEstadoSalida = (s: string): s is EstadoSalida => (ESTADOS_SALIDA as readonly string[]).includes(s);

/** Unidades de uso común; se puede escribir otra. */
const UNIDADES = ["units", "feet", "meters", "rolls", "boxes", "gallons", "pounds", "sets"] as const;

/** «1.00» → «1», «2.50» → «2,5». */
function cantidadLegible(valor: number | string): string {
  return formatNumber(valor, { maximumFractionDigits: 2 });
}

/**
 * Lo que la orden necesita (PDF §5.1, spec D5.8). Lo arma Administración; el
 * técnico lo ve en su orden.
 *
 * Desde bodega (plan bodega-cierre, 24 oct): el material sale de bodega con una
 * orden de salida. Aquí se ven las salidas de esta obra con su estado, se pide
 * una nueva («Pedir material a bodega», a nombre del técnico responsable) y lo
 * que bodega entrega entra solo a la lista. Lo que se escribe a mano es lo que
 * no sale de bodega (lo comprado directo para la obra).
 */
export function MaterialsPanel({ projectId, canManage, closed, hasTechnician = true }: {
  projectId: string; canManage: boolean; closed: boolean;
  /** Sin técnico y fecha la salida no sabe para quién es: primero «Orden liberada». */
  hasTechnician?: boolean;
}) {
  const { t } = useTranslation("fieldOps");
  const { user } = useAuth();
  const veSalidas = hasAnyPermission(
    ["warehouse.read", "warehouse.manage", "warehouse.request_release", "warehouse.approve_release", "warehouse.deliver"], user);
  const puedePedir = hasAnyPermission(["warehouse.request_release", "warehouse.manage"], user);
  const { data: salidas } = useQuery({
    queryKey: ["warehouse-releases", "obra", projectId],
    queryFn: () => listProjectReleases(projectId),
    enabled: veSalidas,
  });
  const puedeAutorizar = hasAnyPermission(["warehouse.approve_release"], user);
  const puedeEntregar = hasAnyPermission(["warehouse.deliver", "warehouse.manage"], user);
  const puedeGestionar = hasAnyPermission(["warehouse.manage"], user);
  const qc = useQueryClient();
  const avanzar = useMutation({
    mutationFn: ({ id, paso }: { id: string; paso: "enviar" | "autorizar" }) =>
      paso === "enviar" ? submitRelease(id) : approveRelease(id),
    onSuccess: () => { setError(null); qc.invalidateQueries({ queryKey: ["warehouse-releases"] }); },
    onError: (err) => setError(apiErrorMessage(err)),
  });
  const { data: materiales } = useQuery({ queryKey: fieldKeys.materials(projectId), queryFn: () => listMaterials(projectId) });
  const refresh = useRefreshProject(projectId);
  const [descripcion, setDescripcion] = useState("");
  const [referencia, setReferencia] = useState("");
  const [cantidad, setCantidad] = useState("1");
  const [unidad, setUnidad] = useState(t("materials.units.units"));
  const [error, setError] = useState<string | null>(null);
  const editable = canManage && !closed;
  const lista = materiales ?? [];

  const add = useMutation({
    mutationFn: () => addMaterial(projectId, {
      description: descripcion.trim(), quantity: Number(cantidad), unit: unidad.trim() || null,
      sku: referencia.trim() || null, notes: null,
    }),
    onSuccess: () => {
      setError(null);
      setDescripcion("");
      setReferencia("");
      setCantidad("1");
      return refresh();
    },
    onError: (err) => setError(apiErrorMessage(err)),
  });
  const remove = useMutation({ mutationFn: deleteMaterial, onSuccess: refresh, onError: (err) => setError(apiErrorMessage(err)) });

  if (!editable && lista.length === 0 && (salidas ?? []).length === 0) return null;
  return (
    <div className="acta-body materials">
      <p className="materials-help">
        {t("materials.help")}
      </p>
      {error && <p className="form-error" role="alert">{error}</p>}

      {veSalidas && (
        <div className="materials-releases">
          <div className="materials-releases-head">
            <h5>{t("materials.releasesTitle")}</h5>
            {puedePedir && !closed && hasTechnician && (
              <Link className="acta-btn is-primary" to={`/warehouse/releases?nueva=1&obra=${projectId}`}>
                {t("materials.requestMaterial")}
              </Link>
            )}
          </div>
          {puedePedir && !closed && !hasTechnician && (
            <p className="acta-note" role="status">
              {t("materials.assignFirst")}
            </p>
          )}
          {(salidas ?? []).length === 0 ? (
            <p className="acta-empty">{t("materials.noReleases")}</p>
          ) : (
            <ul>
              {(salidas ?? []).map((s) => {
                const mia = s.requested_by_user_id === user?.id;
                return (
                  <li key={s.id}>
                    <div className="materials-release-main">
                      <Link to="/warehouse/releases"><strong>{s.number ?? t("materials.unnumbered")}</strong></Link>
                      <span className={`billing-chip release-status is-${s.status}`}>{esEstadoSalida(s.status) ? t(`materials.status.${s.status}`) : s.status}</span>
                      <span className="materials-releases-meta">
                        {t("materials.lines", { count: s.lines.length })}
                        {s.loading && s.loading.loadable > 0 ? t("materials.loaded", { loaded: s.loading.loaded, loadable: s.loading.loadable }) : ""}
                      </span>
                    </div>
                    {/* Qué le falta a la salida y, si te toca a ti, el botón para avanzarla. */}
                    <div className="materials-release-next">
                      <small>{esEstadoSalida(s.status) ? t(`materials.next.${s.status}`) : null}</small>
                      {s.status === "borrador" && (mia || puedeGestionar) && (
                        <button type="button" className="acta-btn" disabled={avanzar.isPending}
                          onClick={() => avanzar.mutate({ id: s.id, paso: "enviar" })}>{t("materials.submit")}</button>
                      )}
                      {s.status === "por_autorizar" && puedeAutorizar && !mia && (
                        <button type="button" className="acta-btn" disabled={avanzar.isPending}
                          onClick={() => avanzar.mutate({ id: s.id, paso: "autorizar" })}>{t("materials.authorize")}</button>
                      )}
                      {s.status === "autorizada" && puedeEntregar && (
                        <Link className="acta-btn" to="/warehouse/releases">{t("materials.deliver")}</Link>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}

      <DataTable rows={lista} isLoading={false} getRowKey={(m) => m.id} className="materials-table"
        emptyMessage={t("materials.empty")}
        columns={[
          { key: "material", header: t("materials.colMaterial"), render: (m) => (
            <>
              <strong>{m.description}</strong>
              {m.sku && <small>{t("materials.ref", { sku: m.sku })}</small>}
              {/* Lo que entregó la bodega: se ve de qué orden de salida vino. */}
              {m.warehouse_release_line_id ? m.notes && <small>{m.notes}</small> : <small>{t("materials.notFromWarehouse")}</small>}
            </>
          ) },
          { key: "cantidad", header: t("materials.colQty"), className: "is-num", render: (m) => `${cantidadLegible(m.quantity)} ${m.unit ?? ""}` },
          ...(editable ? [{ key: "acciones", header: "", render: (m: (typeof lista)[number]) => !m.warehouse_release_line_id && (
            // Lo que entregó bodega no se quita: es el rastro de la salida.
            <RowActions>
              <RowAction variant="danger" disabled={remove.isPending} aria-label={t("materials.removeAria", { name: m.description })}
                onClick={() => remove.mutate(m.id)}>{t("materials.remove")}</RowAction>
            </RowActions>
          ) }] : []),
        ]} />

      {editable && (
        <form className="materials-form" onSubmit={(e) => { e.preventDefault(); add.mutate(); }}>
          <h5>{t("materials.addTitle")}</h5>
          <p className="materials-help">{t("materials.addHelp")}</p>
          <div className="materials-fields">
            <div className="field is-wide">
              <label htmlFor="mat-desc">{t("materials.material")}</label>
              <input id="mat-desc" placeholder={t("materials.materialPlaceholder")} required maxLength={255}
                value={descripcion} onChange={(e) => setDescripcion(e.target.value)} />
            </div>
            <div className="field">
              <label htmlFor="mat-ref">{t("materials.reference")} <span className="optional">{t("materials.optional")}</span></label>
              <input id="mat-ref" placeholder={t("materials.skuPlaceholder")} maxLength={100}
                value={referencia} onChange={(e) => setReferencia(e.target.value)} />
            </div>
            <div className="field">
              <label htmlFor="mat-qty">{t("materials.quantity")}</label>
              <input id="mat-qty" type="number" inputMode="decimal" min={0.01} step={0.01} required
                value={cantidad} onChange={(e) => setCantidad(e.target.value)} />
            </div>
            <div className="field">
              <label htmlFor="mat-unit">{t("materials.unit")}</label>
              <input id="mat-unit" list="mat-units" maxLength={30} placeholder={t("materials.units.units")} pattern="[^0-9].*"
                title={t("materials.unitTitle")}
                value={unidad} onChange={(e) => setUnidad(e.target.value)} />
              <datalist id="mat-units">{UNIDADES.map((u) => <option key={u} value={t(`materials.units.${u}`)} />)}</datalist>
            </div>
          </div>
          <button type="submit" className="acta-btn is-primary" disabled={add.isPending}>
            {add.isPending ? t("materials.adding") : t("materials.add")}
          </button>
        </form>
      )}
    </div>
  );
}
