import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";

import { DOCUMENT_ACCEPT, listProjectEvidence, uploadPermitDocument } from "@/features/field-ops/api";
import { EvidenceCard, EvidenceViewer } from "@/features/field-ops/components/ProjectEvidencePanel";
import type { Evidence } from "@/types/fieldOps";

import {
  apiErrorMessage,
  fieldKeys,
  listPermits,
  localISODate,
  recordPermit,
  updatePermit,
  useFieldCatalogs,
  useRefreshProject,
  type PermitInput,
} from "@/features/field-ops/module5Api";
import { formatDate } from "@/lib/format";
import type { Permit, PermitStatus } from "@/types/fieldOps";

const hoy = () => localISODate();

/**
 * Permisos municipales (spec D5.5). Registrar el primero pasa el expediente a
 * «Permiso en trámite»; cuando todos quedan despejados, a «Listo para
 * instalar». Vencido no es un estado: lo calcula el backend.
 */
export function PermitsPanel({ projectId, canManage }: { projectId: string; canManage: boolean }) {
  const { t } = useTranslation("fieldOps");
  const { data: catalogs } = useFieldCatalogs();
  const { data: permits } = useQuery({ queryKey: fieldKeys.permits(projectId), queryFn: () => listPermits(projectId) });
  const refresh = useRefreshProject(projectId);
  const [error, setError] = useState<string | null>(null);

  const [form, setForm] = useState<PermitInput>({ jurisdiction: "", status: "submitted", filed_on: hoy() });
  // Con un permiso ya registrado, el formulario de otro queda cerrado detrás de
  // «Registrar otro permiso»: si no, al guardar el primero parecía pedir otro.
  const [otro, setOtro] = useState(false);
  const hayPermisos = Boolean(permits?.length);
  const record = useMutation({
    mutationFn: () => recordPermit(projectId, limpiar(form)),
    onSuccess: () => {
      setError(null);
      setForm({ jurisdiction: "", status: "submitted", filed_on: hoy() });
      setOtro(false);
      return refresh();
    },
    onError: (err) => setError(apiErrorMessage(err)),
  });

  return (
    <div className="acta-body">
      {error && <p className="form-error" role="alert">{error}</p>}
      {permits && <SiguientePaso permits={permits} />}
      {permits && permits.length > 0 && (
        <div className="permit-list">
          {permits.map((p) => (
            <PermitCard key={p.id} permit={p} canManage={canManage} onError={setError} onChanged={refresh} />
          ))}
        </div>
      )}
      {/* Fase 1, radicación: el permiso como se radicó y el formulario. La fase 2
          (el permiso firmado por el inspector) va en la inspección municipal. */}
      {permits?.some((p) => p.status !== "in_process" && p.status !== "not_required") && (
        <PermitFilingDocs projectId={projectId} canUpload={canManage} />
      )}

      {canManage && hayPermisos && !otro && (
        <div className="acta-actions" style={{ justifyContent: "flex-start" }}>
          <button type="button" className="acta-btn is-quiet" onClick={() => setOtro(true)}>{t("permits.registerAnother")}</button>
        </div>
      )}
      {canManage && (!hayPermisos || otro) && <h4 className="permit-new-title">{hayPermisos ? t("permits.registerAnotherTitle") : t("permits.registerTitle")}</h4>}
      {canManage && (!hayPermisos || otro) && (
        <form
          className="panel-form"
          onSubmit={(e) => {
            e.preventDefault();
            record.mutate();
          }}
        >
          <div className="field">
            <label htmlFor="permit-jurisdiction">{t("permits.jurisdiction")}</label>
            <input id="permit-jurisdiction" required value={form.jurisdiction ?? ""}
              onChange={(e) => setForm({ ...form, jurisdiction: e.target.value })} />
          </div>
          <div className="field">
            <label htmlFor="permit-number">{t("permits.number")}</label>
            <input id="permit-number" value={form.permit_number ?? ""}
              onChange={(e) => setForm({ ...form, permit_number: e.target.value })} />
          </div>
          <div className="field">
            <label htmlFor="permit-type">{t("permits.type")}</label>
            <input id="permit-type" placeholder={t("permits.typePlaceholder")} value={form.permit_type ?? ""}
              onChange={(e) => setForm({ ...form, permit_type: e.target.value })} />
          </div>
          <div className="field">
            <label htmlFor="permit-status">{t("permits.status")}</label>
            <select id="permit-status" value={form.status}
              onChange={(e) => setForm({ ...form, status: e.target.value as PermitStatus })}>
              {/* «No requerido» ya no se ofrece: lo reemplazó «En trámite» (pedido
                  del cliente, 4 nov 2026). Los que ya existen se siguen mostrando. */}
              {Object.entries(catalogs?.permit_statuses ?? {}).filter(([code]) => code !== "not_required").map(([code, label]) => (
                <option key={code} value={code}>{label}</option>
              ))}
            </select>
          </div>
          {form.status !== "in_process" && (
            <div className="field">
              <label htmlFor="permit-filed">{t("permits.filedOn")}</label>
              <input id="permit-filed" type="date" max={hoy()} value={form.filed_on ?? ""}
                onChange={(e) => setForm({ ...form, filed_on: e.target.value })} />
            </div>
          )}
          {form.status === "approved" && (
            <>
              <div className="field">
                <label htmlFor="permit-approved">{t("permits.approvedOn")}</label>
                <input id="permit-approved" type="date" required value={form.approved_on ?? ""}
                  onChange={(e) => setForm({ ...form, approved_on: e.target.value })} />
              </div>
              <div className="field">
                <label htmlFor="permit-expires">{t("permits.expiresOn")}</label>
                <input id="permit-expires" type="date" value={form.expires_on ?? ""}
                  onChange={(e) => setForm({ ...form, expires_on: e.target.value })} />
              </div>
            </>
          )}
          {form.status === "not_required" && (
            <div className="field">
              <label htmlFor="permit-reason">{t("permits.notRequiredReason")}</label>
              <input id="permit-reason" required value={form.not_required_reason ?? ""}
                onChange={(e) => setForm({ ...form, not_required_reason: e.target.value })} />
            </div>
          )}
          <div className="acta-actions" style={{ justifyContent: "flex-start" }}>
            <button type="submit" className="acta-btn is-primary" disabled={record.isPending}>
              {record.isPending ? t("permits.saving") : t("permits.register")}
            </button>
            {hayPermisos && (
              <button type="button" className="acta-btn is-quiet" onClick={() => setOtro(false)}>{t("permits.cancel")}</button>
            )}
          </div>
        </form>
      )}
    </div>
  );
}

/** «15 oct 2026» a partir de una fecha ISO sin hora (sin correrse por la zona horaria). */
function fechaCorta(iso: string | null): string {
  return iso ? formatDate(iso) : "";
}

/** Qué falta, mirando todos los permisos del proyecto: una sola frase arriba de las tarjetas. */
function SiguientePaso({ permits }: { permits: Permit[] }) {
  const { t } = useTranslation("fieldOps");
  if (permits.length === 0) {
    return <p className="permit-next">{t("permits.next.none")}</p>;
  }
  if (permits.every((p) => p.is_cleared)) {
    return <p className="permit-next is-done">{t("permits.next.cleared")}</p>;
  }
  // Con PERMIT_FILED_ALLOWS_INSTALL el radicado basta para instalar; el servidor lo dice en `allows_install`.
  if (permits.every((p) => p.allows_install)) {
    return <p className="permit-next is-done">{t("permits.next.canInstall")}</p>;
  }
  return <p className="permit-next">{t("permits.next.waiting", { count: permits.filter((p) => !p.allows_install).length })}</p>;
}

/**
 * Un permiso como tarjeta con sus pasos (Radicado → Aprobado por la ciudad), una
 * frase con lo que falta y botones con la acción exacta. Antes era una fila de
 * tabla con dos fechas sin título y un botón «Aprobado» que no se entendía
 * (revisión manual del 16 de octubre).
 */
const FILING_CATEGORIES = ["permit_filed", "permit_application"] as const;

/** Documentos de la radicación del permiso (cliente, 1 dic 2026). */
function PermitFilingDocs({ projectId, canUpload }: { projectId: string; canUpload: boolean }) {
  const { t } = useTranslation("fieldOps");
  const { data: catalogs } = useFieldCatalogs();
  const queryClient = useQueryClient();
  const [viendo, setViendo] = useState<Evidence | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { data: evidencias = [] } = useQuery({
    queryKey: ["project-evidence", projectId, "all"], queryFn: () => listProjectEvidence(projectId),
  });
  const subir = useMutation({
    mutationFn: ({ file, category }: { file: File; category: string }) => uploadPermitDocument(projectId, file, category),
    meta: { successMessage: t("permits.docs.uploaded") },
    onSuccess: () => { setError(null); return queryClient.invalidateQueries({ queryKey: ["project-evidence", projectId], exact: false }); },
    onError: (err) => setError(apiErrorMessage(err)),
  });

  return (
    <section className="permit-docs">
      <h4 className="permit-new-title">{t("permits.docs.title")}</h4>
      <p className="acta-item-note">{t("permits.docs.lead")}</p>
      {error && <p className="form-error" role="alert">{error}</p>}
      {FILING_CATEGORIES.map((cat) => {
        const lista = evidencias.filter((e) => e.category === cat);
        return (
          <div key={cat} className="permit-doc-row">
            <div>
              <strong>{catalogs?.evidence_categories[cat] ?? cat}</strong>
              <small>{lista.length ? t("permits.docs.count", { count: lista.length }) : t("permits.docs.missing")}</small>
            </div>
            {lista.length > 0 && (
              <div className="annex-thumbs">{lista.map((ev) => <EvidenceCard key={ev.id} evidence={ev} onOpen={setViendo} />)}</div>
            )}
            {canUpload && (
              <label className="acta-btn">
                {subir.isPending && subir.variables?.category === cat ? t("permits.docs.uploading") : t("permits.docs.upload")}
                <input type="file" hidden accept={DOCUMENT_ACCEPT} disabled={subir.isPending}
                  onChange={(e) => { const f = e.target.files?.[0]; if (f) subir.mutate({ file: f, category: cat }); e.target.value = ""; }} />
              </label>
            )}
          </div>
        );
      })}
      {viendo && <EvidenceViewer evidence={viendo} onClose={() => setViendo(null)}
        onDeleted={() => { setViendo(null); return queryClient.invalidateQueries({ queryKey: ["project-evidence", projectId], exact: false }); }} />}
    </section>
  );
}

function PermitCard({ permit, canManage, onError, onChanged }: {
  permit: Permit; canManage: boolean; onError: (m: string) => void; onChanged: () => Promise<unknown>;
}) {
  const { t } = useTranslation("fieldOps");
  const [accion, setAccion] = useState<"aprobar" | "rechazar" | null>(null);
  const [aprobadoEl, setAprobadoEl] = useState(hoy());
  const [venceEl, setVenceEl] = useState("");
  const [motivo, setMotivo] = useState("");
  const guardar = useMutation({
    mutationFn: (cambios: Partial<PermitInput>) => updatePermit(permit.id, cambios),
    onSuccess: async () => { setAccion(null); await onChanged(); },
    onError: (err) => onError(apiErrorMessage(err)),
  });

  const titulo = [permit.permit_type ? t("permits.card.titleTyped", { type: permit.permit_type.toLowerCase() }) : t("permits.card.title"), permit.jurisdiction,
    permit.permit_number ? t("permits.card.number", { number: permit.permit_number }) : null].filter(Boolean).join(" · ");
  const enTramite = permit.status === "in_process";
  const radicado = permit.status !== "not_required";
  const aprobado = permit.status === "approved";

  let estado: { tono: "ok" | "wait" | "bad"; texto: string };
  if (permit.status === "not_required") estado = { tono: "ok", texto: t("permits.card.notRequired", { reason: permit.not_required_reason ?? "" }) };
  else if (enTramite) estado = { tono: "ok", texto: t("permits.card.inProcess") };
  else if (permit.status === "rejected") estado = { tono: "bad", texto: permit.notes ? t("permits.card.rejectedNotes", { notes: permit.notes }) : t("permits.card.rejected") };
  else if (aprobado && permit.is_expired) estado = { tono: "bad", texto: t("permits.card.expired", { date: fechaCorta(permit.expires_on) }) };
  else if (aprobado) estado = { tono: "ok", texto: permit.expires_on ? t("permits.card.approvedUntil", { date: fechaCorta(permit.expires_on) }) : t("permits.card.approvedNoExpiry") };
  else if (permit.allows_install) estado = { tono: "ok", texto: t("permits.card.filedCanInstall") };
  else estado = { tono: "wait", texto: t("permits.card.waiting") };

  return (
    <article className={`permit-card is-${estado.tono}`}>
      <h4>{titulo}</h4>
      {radicado && (
        <ol className="permit-steps">
          <li className={enTramite ? "" : "is-done"}><span aria-hidden="true">{enTramite ? "" : "✓"}</span> {t("permits.step.filed")}
            <small>{enTramite ? t("permits.step.inProcess") : permit.filed_on ? fechaCorta(permit.filed_on) : t("permits.step.noDate")}</small></li>
          <li className={aprobado ? "is-done" : permit.status === "rejected" ? "is-bad" : ""}>
            <span aria-hidden="true">{aprobado ? "✓" : permit.status === "rejected" ? "✕" : ""}</span> {t("permits.step.approvedByCity")}
            <small>{aprobado ? fechaCorta(permit.approved_on) : permit.status === "rejected" ? t("permits.step.rejected") : t("permits.step.pending")}</small>
          </li>
        </ol>
      )}
      <p className="permit-status" role="status">{estado.texto}</p>

      {canManage && accion === null && (
        <div className="permit-actions">
          {enTramite && (<>
            <button type="button" className="acta-btn is-primary" disabled={guardar.isPending}
              onClick={() => guardar.mutate({ status: "submitted", filed_on: hoy() })}>{t("permits.action.filedToday")}</button>
            <button type="button" className="acta-btn is-quiet" onClick={() => setAccion("aprobar")}>{t("permits.action.cityApproved")}</button>
          </>)}
          {permit.status === "submitted" && (<>
            <button type="button" className="acta-btn is-primary" onClick={() => setAccion("aprobar")}>{t("permits.action.cityApproved")}</button>
            <button type="button" className="acta-btn is-quiet" onClick={() => setAccion("rechazar")}>{t("permits.action.cityRejected")}</button>
          </>)}
          {aprobado && (
            <button type="button" className={`acta-btn ${permit.is_expired ? "is-primary" : "is-quiet"}`} onClick={() => {
              setAprobadoEl(hoy()); setVenceEl(permit.expires_on ?? ""); setAccion("aprobar");
            }}>{permit.is_expired ? t("permits.action.renewal") : permit.expires_on ? t("permits.action.changeDates") : t("permits.action.addExpiry")}</button>
          )}
          {permit.status === "rejected" && (
            <button type="button" className="acta-btn is-primary" disabled={guardar.isPending}
              onClick={() => guardar.mutate({ status: "submitted", filed_on: hoy() })}>{t("permits.action.refile")}</button>
          )}
        </div>
      )}

      {accion === "aprobar" && (
        <form className="permit-form" onSubmit={(e) => {
          e.preventDefault();
          guardar.mutate({ status: "approved", approved_on: aprobadoEl, expires_on: venceEl || null });
        }}>
          <div className="field">
            <label htmlFor={`aprobado-${permit.id}`}>{t("permits.form.whenApproved")}</label>
            <input id={`aprobado-${permit.id}`} type="date" required max={hoy()} value={aprobadoEl}
              onChange={(e) => setAprobadoEl(e.target.value)} />
          </div>
          <div className="field">
            <label htmlFor={`vence-${permit.id}`}>{t("permits.form.validUntil")} <span className="optional">{t("permits.form.optional")}</span></label>
            <input id={`vence-${permit.id}`} type="date" min={aprobadoEl || undefined} value={venceEl}
              onChange={(e) => setVenceEl(e.target.value)} />
            <small>{t("permits.form.validHint")}</small>
          </div>
          <div className="permit-actions">
            <button type="button" className="acta-btn is-quiet" onClick={() => setAccion(null)}>{t("permits.cancel")}</button>
            <button type="submit" className="acta-btn is-primary" disabled={guardar.isPending}>
              {guardar.isPending ? t("permits.saving") : t("permits.form.saveApproval")}</button>
          </div>
        </form>
      )}

      {accion === "rechazar" && (
        <form className="permit-form" onSubmit={(e) => { e.preventDefault(); guardar.mutate({ status: "rejected", notes: motivo.trim() }); }}>
          <div className="field">
            <label htmlFor={`motivo-${permit.id}`}>{t("permits.form.whyRejected")}</label>
            <textarea id={`motivo-${permit.id}`} required minLength={3} rows={2} value={motivo}
              onChange={(e) => setMotivo(e.target.value)} />
            <small>{t("permits.form.rejectHint")}</small>
          </div>
          <div className="permit-actions">
            <button type="button" className="acta-btn is-quiet" onClick={() => setAccion(null)}>{t("permits.cancel")}</button>
            <button type="submit" className="acta-btn is-primary" disabled={guardar.isPending}>
              {guardar.isPending ? t("permits.saving") : t("permits.form.saveRejection")}</button>
          </div>
        </form>
      )}
    </article>
  );
}

/** Los campos vacíos del formulario viajan como ausentes, no como "". */
function limpiar(input: PermitInput): PermitInput {
  // En trámite todavía no tiene fecha de radicado.
  const datos = input.status === "in_process" ? { ...input, filed_on: undefined } : input;
  return Object.fromEntries(Object.entries(datos).filter(([, v]) => v !== "" && v != null)) as PermitInput;
}
