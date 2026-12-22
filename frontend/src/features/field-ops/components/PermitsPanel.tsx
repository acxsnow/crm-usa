import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { FileDrop, HEIC_ACCEPT } from "@/components/FileDrop";

import { DOCUMENT_ACCEPT, listProjectEvidence, uploadPermitDocument } from "@/features/field-ops/api";
import { EvidenceCard, EvidenceViewer } from "@/features/field-ops/components/ProjectEvidencePanel";
import type { Evidence } from "@/types/fieldOps";

import {
  apiErrorMessage,
  fieldKeys,
  getPermitState,
  listPermits,
  localISODate,
  permitStateKey,
  setPermitExpiry,
  updatePermit,
  useFieldCatalogs,
  useRefreshProject,
  type PermitInput,
} from "@/features/field-ops/module5Api";
import { formatDate } from "@/lib/format";
import type { Permit, PermitState } from "@/types/fieldOps";

const hoy = () => localISODate();

/**
 * Permiso municipal con documentos (respuestas de Mariana del 20 dic 2026).
 * Ya no se registra a mano: se suben el permiso radicado, el formulario de
 * radicación y el permiso firmado por el inspector, varios en cada casilla si
 * la obra tiene más de un permiso. Subir el radicado pasa el expediente a
 * «Permiso en trámite» (y deja agendar la inspección); el firmado lo da por
 * aprobado y deja cerrar el expediente. «Vence el» es opcional y solo avisa.
 * Si la ciudad lo rechaza, se deja en una nota de la obra. Los permisos que ya
 * se habían registrado se ven abajo, sin acciones, y siguen valiendo.
 */
export function PermitsPanel({ projectId, canManage }: { projectId: string; canManage: boolean }) {
  const { t } = useTranslation("fieldOps");
  const { data: permits } = useQuery({ queryKey: fieldKeys.permits(projectId), queryFn: () => listPermits(projectId) });
  const { data: estado } = useQuery({ queryKey: permitStateKey(projectId), queryFn: () => getPermitState(projectId) });
  const refresh = useRefreshProject(projectId);
  const [error, setError] = useState<string | null>(null);

  return (
    <div className="acta-body">
      {error && <p className="form-error" role="alert">{error}</p>}
      {estado && <SiguientePaso estado={estado} />}
      <PermitDocs projectId={projectId} canUpload={canManage} estado={estado} />
      <p className="acta-item-note permit-reject-hint">{t("permits.rejectedHint")}</p>
      {permits && permits.length > 0 && (
        <section className="permit-legacy">
          <h4 className="permit-new-title">{t("permits.legacy.title")}</h4>
          <p className="acta-item-note">{t("permits.legacy.lead")}</p>
          <div className="permit-list">
            {permits.map((p) => (
              <PermitCard key={p.id} permit={p} canManage={false} onError={setError} onChanged={refresh} />
            ))}
          </div>
        </section>
      )}
    </div>
  );
}

/** «15 oct 2026» a partir de una fecha ISO sin hora (sin correrse por la zona horaria). */
function fechaCorta(iso: string | null): string {
  return iso ? formatDate(iso) : "";
}

/** Qué falta, en una sola frase arriba de las casillas. */
function SiguientePaso({ estado }: { estado: PermitState }) {
  const { t } = useTranslation("fieldOps");
  if (estado.approved) return <p className="permit-next is-done">{t("permits.state.approved")}</p>;
  if (estado.filed) return <p className="permit-next">{t("permits.state.filed")}</p>;
  return <p className="permit-next">{t("permits.state.none")}</p>;
}

/** Las tres casillas del permiso; el orden es el del trámite. */
const PERMIT_DOC_CATEGORIES = ["permit_filed", "permit_application", "permit_signed"] as const;

function PermitDocs({ projectId, canUpload, estado }: { projectId: string; canUpload: boolean; estado?: PermitState }) {
  const { t } = useTranslation("fieldOps");
  const { data: catalogs } = useFieldCatalogs();
  const queryClient = useQueryClient();
  const refresh = useRefreshProject(projectId);
  const [viendo, setViendo] = useState<Evidence | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [subiendo, setSubiendo] = useState<string | null>(null);
  const { data: evidencias = [] } = useQuery({
    queryKey: ["project-evidence", projectId, "all"], queryFn: () => listProjectEvidence(projectId),
  });
  // Varios archivos a la vez, uno tras otro: el radicado puede mover el
  // expediente y cada subida ve lo que dejó la anterior.
  const subir = useMutation({
    mutationFn: async ({ files, category }: { files: File[]; category: string }) => {
      for (const f of files) await uploadPermitDocument(projectId, f, category);
    },
    meta: { successMessage: t("permits.docs.uploaded") },
    onMutate: ({ category }) => { setSubiendo(category); setError(null); },
    onSettled: () => setSubiendo(null),
    // El botón se libera al subir; lo demás de la obra se refresca detrás.
    onSuccess: () => { void refresh(); },
    onError: (err) => { setError(apiErrorMessage(err)); return refresh(); },
  });

  return (
    <section className="permit-docs">
      <h4 className="permit-new-title">{t("permits.docs.title")}</h4>
      <p className="acta-item-note">{t("permits.docs.lead")}</p>
      {error && <p className="form-error" role="alert">{error}</p>}
      {PERMIT_DOC_CATEGORIES.map((cat) => {
        const lista = evidencias.filter((e) => e.category === cat);
        return (
          <div key={cat} className="permit-doc-row">
            <div>
              <strong>{catalogs?.evidence_categories[cat] ?? t(`permits.docs.label.${cat}`)}</strong>
              <small>{lista.length ? t("permits.docs.count", { count: lista.length }) : t(`permits.docs.hint.${cat}`)}</small>
            </div>
            {lista.length > 0 && (
              <div className="annex-thumbs">{lista.map((ev) => <EvidenceCard key={ev.id} evidence={ev} onOpen={setViendo} />)}</div>
            )}
            {canUpload && (
              <FileDrop className="acta-btn" accept={`${DOCUMENT_ACCEPT},${HEIC_ACCEPT}`} multiple disabled={subir.isPending}
                onFiles={(files) => subir.mutate({ files, category: cat })}>
                {subiendo === cat ? t("permits.docs.uploading") : t("permits.docs.upload")}
              </FileDrop>
            )}
            {cat === "permit_signed" && <PermitExpiry projectId={projectId} canEdit={canUpload} estado={estado} />}
          </div>
        );
      })}
      {viendo && <EvidenceViewer evidence={viendo} onClose={() => setViendo(null)}
        onDeleted={() => { setViendo(null); void queryClient.invalidateQueries({ queryKey: ["project-evidence", projectId], exact: false }); return refresh(); }} />}
    </section>
  );
}

/** «Vence el» del permiso (respuesta 1 de Mariana): opcional, solo para el aviso de vencimiento. */
function PermitExpiry({ projectId, canEdit, estado }: { projectId: string; canEdit: boolean; estado?: PermitState }) {
  const { t } = useTranslation("fieldOps");
  const queryClient = useQueryClient();
  const actual = estado?.expires_on ?? "";
  const [valor, setValor] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const fecha = valor ?? actual;
  const guardar = useMutation({
    mutationFn: (v: string | null) => setPermitExpiry(projectId, v),
    meta: { successMessage: t("permits.expiry.saved") },
    onSuccess: (nuevo) => { setValor(null); setError(null); queryClient.setQueryData(permitStateKey(projectId), nuevo); },
    onError: (err) => setError(apiErrorMessage(err)),
  });
  if (!canEdit) {
    return actual ? (
      <p className={`permit-expiry-read${estado?.is_expired ? " is-bad" : ""}`}>
        {t(estado?.is_expired ? "permits.expiry.expiredOn" : "permits.expiry.validUntil", { date: fechaCorta(actual) })}
      </p>
    ) : null;
  }
  return (
    <form className="permit-expiry" onSubmit={(e) => { e.preventDefault(); guardar.mutate(fecha || null); }}>
      <label htmlFor={`vence-permiso-${projectId}`}>
        {t("permits.expiry.label")} <span className="optional">{t("permits.form.optional")}</span>
      </label>
      <div className="permit-expiry-row">
        <input id={`vence-permiso-${projectId}`} type="date" value={fecha} onChange={(e) => setValor(e.target.value)} />
        <button type="submit" className="acta-btn is-quiet" disabled={guardar.isPending || fecha === actual}>
          {guardar.isPending ? t("permits.saving") : t("permits.expiry.save")}
        </button>
        {actual && (
          <button type="button" className="acta-btn is-quiet" disabled={guardar.isPending}
            onClick={() => guardar.mutate(null)}>{t("permits.expiry.clear")}</button>
        )}
      </div>
      <small className={estado?.is_expired ? "is-bad" : undefined}>{estado?.is_expired ? t("permits.expiry.expiredOn", { date: fechaCorta(actual) }) : t("permits.expiry.hint")}</small>
      {error && <p className="form-error" role="alert">{error}</p>}
    </form>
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
