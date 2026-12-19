import { nombreArchivo } from "@/lib/fileNames";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";

import "../billing/billing.css";
import "../programs/programs.css";
import "./sales.css";
import { useAuth } from "@/features/auth/AuthContext";
import { DataConsentNotice, type ConsentNotice } from "@/components/DataConsentNotice";
import { apiErrorMessage } from "@/features/field-ops/module5Api";
import { SignaturePad } from "@/features/field-ops/SignaturePad";
import { previewVersion } from "@/features/programs/api";
import { FormRenderer, type MediaSupport } from "@/features/programs/FormRenderer";
import { apiClient } from "@/lib/apiClient";
import { toast } from "@/lib/toast";
import { formatDateTime } from "@/lib/format";
import { useGeolocation } from "@/lib/useGeolocation";
import { CasePrograms } from "./CasePrograms";
import { CloseCase } from "./CloseCase";
import { CaseSalesperson } from "./CaseSalesperson";
import type { Evaluation } from "@/types/programs";
import {
  acceptTerms,
  getCaseForm,
  getCase,
  getCasePrograms,
  getImportedFiles,
  attachImportedFile,
  programOptions,
  openCaseFile,
  saveStep,
  salesKeys,
  setCaseProgram,
  submitCase,
  uploadCaseFile,
  deleteCaseFile,
} from "./api";

const REVIEW = "__review__";

/**
 * El expediente del vendedor, paso a paso (módulo 2): el formulario del
 * programa con el mismo motor de la vista previa, fotos con cámara y GPS,
 * términos con firma del cliente, resumen y envío a revisión. Cada paso se
 * guarda al avanzar: si se cae la señal, lo guardado no se pierde.
 */
export function CaseFormPage() {
  const { t } = useTranslation("sales");
  const { caseId } = useParams<{ caseId: string }>();
  const qc = useQueryClient();
  // La evaluación en vivo exige `programs.read`. Contabilidad y Gerencia solo
  // consultan el formulario: les basta la evaluación que trae el servidor, y
  // pedirla en vivo les daba 403 (QA-REG-10).
  const { hasPermission: puede } = useAuth();
  const evaluaEnVivo = puede("programs.read");
  // Quien revisa ve y cambia el vendedor también aquí: los «Nuevo prospecto»
  // que abre Mariana se abren en el formulario (18 dic 2026).
  const reasigna = puede("cases.review");
  const geo = useGeolocation();
  useEffect(() => { geo.request(); }, [geo.request]);
  // Sin recargar al volver a la ventana: abrir la cámara o el selector de
  // archivos le quita el foco, y la recarga pisaba lo escrito sin guardar.
  const { data: form, isLoading, error: errCarga } = useQuery({
    queryKey: salesKeys.form(caseId!), queryFn: () => getCaseForm(caseId!), retry: false,
    refetchOnWindowFocus: false,
  });
  const { data: importedFiles = [] } = useQuery({
    queryKey: ["imported-files-form", caseId], queryFn: () => getImportedFiles(caseId!),
    enabled: Boolean(form?.case.source === "companycam" && form.manual_editable), staleTime: 60_000,
  });
  const [answers, setAnswers] = useState<Record<string, unknown>>({});
  const [paso, setPaso] = useState<string | null>(null);
  const [evaluacion, setEvaluacion] = useState<Evaluation | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  // Nombres de lo subido en esta sesión, para mostrarlos antes de guardar el paso.
  const [subidos, setSubidos] = useState<Record<string, string>>({});

  // Lo guardado en el servidor es la base; lo que se está escribiendo en esta
  // pantalla manda encima, para que una recarga nunca borre lo no guardado.
  const [sucio, setSucio] = useState<Set<string>>(new Set());
  useEffect(() => {
    if (!form) return;
    setAnswers((local) => ({ ...form.answers, ...Object.fromEntries([...sucio].filter((k) => k in local).map((k) => [k, local[k]])) }));
    setEvaluacion((e) => e ?? form.evaluation);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [form]);
  const cambiar = (k: string, v: unknown) => {
    setAnswers((a) => ({ ...a, [k]: v }));
    setSucio((s) => new Set(s).add(k));
  };
  const versionId = (form?.definition as { version_id?: string } | undefined)?.version_id;
  const firma = useMemo(() => JSON.stringify(answers), [answers]);
  // Evaluación en vivo con el mismo motor: una condición aparece al marcarla.
  useEffect(() => {
    if (!versionId || !evaluaEnVivo) return;
    let vivo = true;
    const timer = setTimeout(() => previewVersion(versionId, answers).then((r) => vivo && setEvaluacion(r)).catch(() => undefined), 300);
    return () => { vivo = false; clearTimeout(timer); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [versionId, firma]);

  const refrescar = () => qc.invalidateQueries({ queryKey: salesKeys.form(caseId!) });
  const pasos = form?.definition.steps ?? [];
  // El paso se fija al abrir el expediente —el primero incompleto según lo
  // GUARDADO— y solo cambia cuando el vendedor navega. Antes se recalculaba con
  // la evaluación en vivo: al llenar el último campo de un paso, la pantalla
  // saltaba sola al siguiente sin guardar, y lo escrito se perdía (12 oct 2026).
  const inicial = pasos.find((s) => !form?.evaluation.steps.find((e) => e.code === s.code)?.complete)?.code ?? pasos[0]?.code;
  useEffect(() => { if (!paso && inicial) setPaso(inicial); }, [paso, inicial]);
  const actual = paso ?? inicial;
  // Pasos con algo escrito sin guardar: no se marcan completos ni dejan enviar,
  // porque el servidor revisa lo guardado y no lo que hay en pantalla.
  const sinGuardar = new Set(pasos.filter((s) => s.fields.some((f) => sucio.has(f.key))).map((s) => s.code));

  // La dirección ya se escribió al tocar la puerta (cliente, 11 nov 2026): si
  // llega completa, el paso la muestra en una línea con «Cambiar» en vez de
  // volver a pedir calle, ciudad, estado y ZIP.
  const [editarDireccion, setEditarDireccion] = useState(false);
  const camposDireccion = (pasos.find((s) => s.code === actual)?.fields ?? [])
    .filter((f) => (f.binding ?? "").startsWith("case.address")).map((f) => f.key);
  const obligatoriosDireccion = (pasos.find((s) => s.code === actual)?.fields ?? [])
    .filter((f) => camposDireccion.includes(f.key) && f.requirement === "required").map((f) => f.key);
  const direccionLista = !editarDireccion && obligatoriosDireccion.length > 0
    && obligatoriosDireccion.every((k) => answers[k] !== undefined && answers[k] !== null && answers[k] !== "");
  const direccionTexto = camposDireccion.map((k) => answers[k]).filter((v) => v !== undefined && v !== null && v !== "")
    .join(", ");

  // La firma dibujada en el paso de autorización se guarda junto con el paso.
  const firmaPendiente = useRef<(() => Promise<unknown>) | null>(null);
  const registrarFirma = useCallback((f: (() => Promise<unknown>) | null) => { firmaPendiente.current = f; }, []);

  // Obligatorios que faltan en el paso abierto, según la evaluación en vivo. La
  // firma y la casilla de términos se manejan aparte (TermsAndSignature).
  const tipoDe = (key: string) => evaluacion?.steps.flatMap((s) => s.fields).find((f) => f.key === key)?.type;
  const faltanAqui = (evaluacion?.missing ?? []).filter((m) => m.step === actual && !["signature", "terms_checkbox"].includes(tipoDe(m.key) ?? ""));
  // «Guardar y seguir» con obligatorios vacíos no avanza: muestra cuáles faltan
  // y deja seguir solo si el vendedor lo pide (p. ej. la foto, para después).
  const [avisoFaltan, setAvisoFaltan] = useState<string | null>(null);

  // El aviso verde solo sale si de verdad se guardó algo en el servidor: antes
  // salía «Cambios guardados» aunque el paso estuviera vacío y no se enviara nada.
  const guardar = useMutation({
    meta: { silent: true },
    mutationFn: async (siguiente: string | null) => {
      let guardo = false;
      if (firmaPendiente.current) {
        await firmaPendiente.current();
        firmaPendiente.current = null;
        guardo = true;
      }
      const def = pasos.find((s) => s.code === actual);
      if (!def) return { siguiente, guardo };
      const delPaso = Object.fromEntries(def.fields.filter((f) => f.key in answers && sucio.has(f.key) && !["signature", "system_datetime", "system_user", "terms_checkbox", "info"].includes(f.type))
        .map((f) => [f.key, answers[f.key]]));
      if (Object.keys(delPaso).length) {
        await saveStep(caseId!, def.code, delPaso, geo.coords);
        guardo = true;
      }
      return { siguiente, guardo };
    },
    onSuccess: async ({ siguiente, guardo }) => {
      setError(null);
      const def = pasos.find((st) => st.code === actual);
      if (def) setSucio((s) => { const n = new Set(s); def.fields.forEach((f) => n.delete(f.key)); return n; });
      if (guardo) toast(t("form.stepSaved"));
      await refrescar();
      if (siguiente) { setAvisoFaltan(null); setPaso(siguiente); window.scrollTo({ top: 0 }); }
    },
    onError: (e) => setError(apiErrorMessage(e)),
  });
  const guardarYSeguir = () => {
    if (faltanAqui.length > 0) {
      setAvisoFaltan(actual);
      guardar.mutate(null);
      return;
    }
    guardar.mutate(siguiente);
  };

  if (isLoading) return <p>{t("common.loading")}</p>;
  if (errCarga) {
    const sinPrograma = (errCarga as { response?: { data?: { code?: string } } })?.response?.data?.code === "program_required";
    return sinPrograma ? <ChooseProgram caseId={caseId!} onDone={refrescar} /> : <p className="form-error">{apiErrorMessage(errCarga)}</p>;
  }
  if (!form || !evaluacion) return null;

  const c = form.case;
  const puedeCompletarManual = form.editable || Boolean(form.manual_editable);
  const media: MediaSupport = {
    upload: async (key, file) => {
      const id = await uploadCaseFile(caseId!, key, file, geo.coords);
      setSubidos((m) => ({ ...m, [id]: file.name }));
      // El adjunto queda guardado en su paso en el momento: no depende de
      // tocar "Guardar y seguir" ni de no cambiar de paso.
      const paso = pasos.find((st) => st.fields.some((f) => f.key === key));
      const multiple = paso?.fields.find((f) => f.key === key)?.multiple;
      const previa = answers[key];
      const valor = multiple ? [...(Array.isArray(previa) ? previa : previa ? [previa] : []), id] : id;
      if (paso) await saveStep(caseId!, paso.code, { [key]: valor }, geo.coords);
      return id;
    },
    remove: async (fileId, key) => {
      await deleteCaseFile(caseId!, fileId);
      const paso = pasos.find((st) => st.fields.some((f) => f.key === key));
      const previa = answers[key];
      const resto = (Array.isArray(previa) ? previa : previa ? [previa] : []).filter((x) => x !== fileId);
      if (paso) await saveStep(caseId!, paso.code, { [key]: resto }, geo.coords);
    },
    fileName: (id) => subidos[id] ?? nombreArchivo(form.files.find((f) => f.id === id)),
    open: openCaseFile,
    importedFiles,
    attachImported: (fileId, fieldKey) => attachImportedFile(caseId!, fileId, fieldKey),
  };
  const idx = pasos.findIndex((s) => s.code === actual);
  const siguiente = actual === REVIEW ? null : idx >= 0 && idx < pasos.length - 1 ? pasos[idx + 1].code : REVIEW;
  const esAutorizacion = pasos.find((s) => s.code === actual)?.fields.some((f) => f.type === "terms_checkbox");
  const devuelto = c.stage_code === "pending_approval" && c.substatus_code === "returned";
  const rechazado = c.stage_code === "rejected";
  // Lo que Administración rechazó y sigue vigente: el vendedor lo reemplaza
  // en su paso y el nuevo archivo entra como pendiente (módulo 3).
  const vigentes = new Set(Object.values(answers).flatMap((v) => (Array.isArray(v) ? v : [v])).filter((v): v is string => typeof v === "string"));
  const rechazados = form.files.filter((f) => f.review_status === "rejected" && vigentes.has(f.id)).map((f) => {
    const st = pasos.find((x) => x.fields.some((fl) => fl.key === f.field_key));
    return { id: f.id, notes: f.review_notes, paso: st?.code ?? actual,
      label: st?.fields.find((fl) => fl.key === f.field_key)?.label ?? f.field_key };
  });

  return (
    <div className="sales-page sales-form">
      <Link to="/sales" className="acta-back"><span aria-hidden="true">‹</span> {t("common.myDay")}</Link>
      <article className="acta">
        <header className="acta-header">
          <div className="acta-title-row">
            <h1 className="acta-title">{(answers["customer.full_name"] as string) || c.address_street || t("form.projectFallback")}</h1>
            <span className={`billing-chip ${puedeCompletarManual ? "is-draft" : "is-paid"}`}>{c.stage_label}</span>
          </div>
          <dl className="acta-meta">
            <div><dt>{t("common.project")}</dt><dd className="acta-data">{c.case_number}</dd></div>
            <div><dt>{t("common.address")}</dt><dd>{[c.address_street, c.address_unit, c.address_city].filter(Boolean).join(", ")}</dd></div>
            {reasigna && <div><dt>{t("caseReview.salesperson")}</dt><dd><CaseSalesperson caseId={caseId!} canEdit onDone={() => qc.invalidateQueries({ queryKey: ["case-board"] })} /></dd></div>}
            <div><dt>{t("common.form")}</dt><dd>{t("common.formVersion", { version: form.definition.version })}</dd></div>
            <div><dt>{t("form.progress")}</dt><dd>{t("form.progressValue", { done: evaluacion.steps.filter((s) => s.complete).length, total: evaluacion.steps.length })}</dd></div>
          </dl>
          {devuelto && <p className="acta-note">{t("form.returned", { reason: c.stage_reason ?? t("form.returnedFallback") })}</p>}
          {rechazado && <p className="acta-note">{t("form.rejected", { reason: c.stage_reason ?? t("form.rejectedFallback") })}</p>}
          {rechazados.length > 0 && (
            <div className="sales-rejected" role="alert">
              <strong>{t("form.rejectedDocs")}</strong>
              <ul>{rechazados.map((r) => (
                <li key={r.id}><button type="button" className="acta-link" onClick={() => setPaso(r.paso)}>{r.label}</button>: {r.notes}</li>
              ))}</ul>
            </div>
          )}
          {!form.editable && !form.manual_editable && <p className="acta-note">{t("form.alreadySent")}</p>}
          {form.manual_editable && <p className="acta-note">{t("form.manualImported")}</p>}
        </header>

        {/* La puerta se abrió por error o no siguió: el vendedor (el suyo) o
            Administración lo cierran con motivo sin salir del formulario. */}
        {c.stage_code === "new_prospect" && <CloseProspect caseId={caseId!} />}

        <ol className="preview-steps sales-steps">
          {evaluacion.steps.map((s, n) => { const listo = s.complete && !sinGuardar.has(s.code); return (
            <li key={s.code}>
              <button type="button" className={`${s.code === actual ? "is-on" : ""}${listo ? " is-complete" : ""}`}
                title={sinGuardar.has(s.code) ? t("form.unsavedChanges") : undefined}
                onClick={() => puedeCompletarManual ? guardar.mutate(s.code) : setPaso(s.code)}>
                {listo ? "✓" : n + 1}<span>{s.title}</span>
              </button>
            </li>
          ); })}
          <li><button type="button" className={actual === REVIEW ? "is-on" : ""} onClick={() => puedeCompletarManual ? guardar.mutate(REVIEW) : setPaso(REVIEW)}>
            {evaluacion.can_submit && sinGuardar.size === 0 ? "✓" : "→"}<span>{t("form.send")}</span></button></li>
        </ol>

        {error && <p className="form-error" role="alert">{error}</p>}
        {aviso && <p className="info-banner" role="status">{aviso}</p>}

        {actual === REVIEW ? (
          <>
          {/* Los programas del expediente: el vendedor agrega adicionales mientras es «Nuevo prospecto». */}
          <CasePrograms caseId={caseId!} stage={c.stage_code} canEdit={c.stage_code === "new_prospect"} canDecide={false}
            onDone={refrescar} />
          <Review caseId={caseId!} evaluation={evaluacion} unsaved={sinGuardar} editable={form.editable} resubmit={devuelto || rechazado}
            onGo={(code) => setPaso(code)} onSent={async () => { setAviso(t("form.sentNotice")); await refrescar(); }}
            onError={setError} />
          </>
        ) : (
          <>
            {esAutorizacion && form.terms && (
              <TermsAndSignature caseId={caseId!} terms={form.terms} consent={form.consent} acceptance={form.acceptance}
                editable={puedeCompletarManual} defaultName={(answers["customer.full_name"] as string) ?? ""} coords={geo.coords}
                onSigned={refrescar} onError={setError} registerPending={registrarFirma} />
            )}
            {direccionLista && (
              <div className="sales-address-known" role="status">
                <span><strong>{t("form.visitAddress")}</strong> {direccionTexto}</span>
                {puedeCompletarManual && (
                  <button type="button" className="acta-btn is-quiet" onClick={() => setEditarDireccion(true)}>{t("form.change")}</button>
                )}
              </div>
            )}
            <FormRenderer evaluation={{ ...evaluacion, steps: evaluacion.steps.map((st) => {
              if (st.code !== actual) return st;
              let fields = st.fields;
              if (esAutorizacion && form.terms) fields = fields.filter((f) => !isAuthField(f));
              // La dirección de la visita se muestra arriba en una línea, no campo por campo.
              if (direccionLista) fields = fields.filter((f) => !camposDireccion.includes(f.key));
              return { ...st, fields, ...(esAutorizacion && form.terms ? { title: t("form.otherData"), hideIfEmpty: true } : {}) };
            }) }}
              answers={answers} stepCode={actual} media={media} disabled={!puedeCompletarManual}
              onChange={cambiar} />
            {puedeCompletarManual && avisoFaltan === actual && faltanAqui.length > 0 && (
              <div className="sales-missing" role="alert">
                <strong>{t("form.missing", { count: faltanAqui.length })}</strong>
                <span>{faltanAqui.map((m) => m.label).join(", ")}.</span>
                <span>{t("form.missingHint")}</span>
                <button type="button" className="acta-btn is-quiet" disabled={guardar.isPending} onClick={() => guardar.mutate(siguiente)}>
                  {t("form.continueAnyway")}
                </button>
              </div>
            )}
            {puedeCompletarManual && (
              <div className="sales-nav">
                <button type="button" className="acta-btn is-quiet" disabled={idx <= 0} onClick={() => guardar.mutate(pasos[idx - 1]?.code ?? null)}>{t("form.previous")}</button>
                <button type="button" className="acta-btn is-primary" disabled={guardar.isPending} onClick={guardarYSeguir}>
                  {guardar.isPending ? t("common.saving") : siguiente === REVIEW ? t("form.saveAndReview") : t("form.saveAndContinue")}
                </button>
              </div>
            )}
          </>
        )}
      </article>
    </div>
  );
}

/**
 * Cerrar un «Nuevo prospecto» con motivo sin salir de la pantalla (1 dic 2026):
 * la puerta se registró por error o el cliente no siguió. Lo ve el vendedor
 * (el suyo) y Administración, con o sin programa elegido.
 */
function CloseProspect({ caseId }: { caseId: string }) {
  const { t } = useTranslation("sales");
  const { hasPermission } = useAuth();
  const navigate = useNavigate();
  if (!hasPermission("cases.close_admin") && !hasPermission("cases.create")) return null;
  return (
    <CloseCase caseId={caseId} hint={t("form.closeHint")}
      onDone={() => { toast(t("form.closed")); navigate(hasPermission("cases.read_all") ? "/cases" : "/sales"); }} />
  );
}

function ChooseProgram({ caseId, onDone }: { caseId: string; onDone: () => void }) {
  const { t } = useTranslation("sales");
  const { hasPermission } = useAuth();
  const puedeElegir = hasPermission("cases.create");
  const { data: c } = useQuery({ queryKey: ["case", caseId], queryFn: () => getCase(caseId) });
  const { data: opciones } = useQuery({ queryKey: ["program-options"], queryFn: programOptions, enabled: puedeElegir });
  const [error, setError] = useState<string | null>(null);
  const elegir = useMutation({
    mutationFn: ({ p, z }: { p: string; z?: string }) => setCaseProgram(caseId, p, z),
    onSuccess: onDone, onError: (e) => setError(apiErrorMessage(e)),
  });
  const atras = <Link to={puedeElegir ? "/sales" : "/cases"} className="acta-back"><span aria-hidden="true">‹</span> {puedeElegir ? t("common.myDay") : t("common.projects")}</Link>;
  if (!c) return <p>{t("common.loading")}</p>;
  // Un expediente que ya avanzó sin programa (creado antes del formulario por
  // programa o por otra vía) no tiene formulario que llenar.
  if (c.stage_code !== "new_prospect") {
    return (
      <div className="sales-page">{atras}
        <article className="acta">
          <h1 className="acta-title">{c.address_street ?? c.case_number}</h1>
          <p className="acta-lead">{c.case_number} · {c.stage_label}</p>
          <p className="acta-note">{t("choose.noProgramForm")}</p>
          {(hasPermission("cases.review") || hasPermission("cases.approve")) && (
            <Link to={`/cases/${caseId}/review`} className="acta-btn is-line">{t("choose.seeReview")}</Link>
          )}
        </article>
      </div>
    );
  }
  if (!puedeElegir) {
    return (
      <div className="sales-page">{atras}
        <article className="acta">
          <h1 className="acta-title">{c.address_street ?? c.case_number}</h1>
          <p className="acta-lead">{c.case_number} · {t("choose.newLead")}</p>
          <p className="acta-empty">{t("choose.notChosen")}</p>
          <CloseProspect caseId={caseId} />
        </article>
      </div>
    );
  }
  const lista = opciones?.options ?? [];
  return (
    <div className="sales-page">{atras}
      <article className="acta">
        <h1 className="acta-title">{t("choose.title")}</h1>
        <p className="acta-lead">{t("choose.lead")}</p>
        {opciones && !opciones.assigned && lista.length > 0 && (
          <p className="acta-note">{t("choose.noZone")}</p>
        )}
        {error && <p className="form-error">{error}</p>}
        {opciones && lista.length === 0 && <p className="acta-empty">{t("choose.noPrograms")}</p>}
        <div className="sales-results">
          {lista.map((m) => (
            <button key={m.program.id} type="button" className="sales-result is-opened" disabled={elegir.isPending}
              onClick={() => elegir.mutate({ p: m.program.id, z: m.zones.length === 1 ? m.zones[0].id : undefined })}>
              <strong>{m.program.name}</strong><small>{m.zones.map((z) => z.name).join(" · ") || t("choose.noZones")}</small>
            </button>
          ))}
        </div>
        <CloseProspect caseId={caseId} />
      </article>
    </div>
  );
}

/** Campos que maneja la tarjeta de términos y firma, no el formulario. */
const AUTH_TYPES = new Set(["terms_checkbox", "signature", "system_datetime"]);
const isAuthField = (f: { key: string; type: string }) => AUTH_TYPES.has(f.type) || f.key === "authorization.customer_name";

export function SignatureImage({ caseId, version }: { caseId: string; version: string }) {
  const { t } = useTranslation("sales");
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let vivo = true;
    let obj: string | null = null;
    apiClient.get(`/cases/${caseId}/terms-acceptance/signature`, { responseType: "blob" })
      .then((r) => { obj = URL.createObjectURL(r.data); if (vivo) setUrl(obj); }).catch(() => undefined);
    return () => { vivo = false; if (obj) URL.revokeObjectURL(obj); };
  }, [caseId, version]);
  return url ? <img src={url} alt={t("common.customerSignature")} className="sales-signed-img" /> : <div className="sales-signed-img is-loading" />;
}

/**
 * Términos y firma. La firma dibujada se guarda con «Guardar y seguir» del
 * formulario (no hay un botón «Firmar» aparte: dibujar y pasar al siguiente
 * paso sin tocarlo dejaba el paso sin firma). `registerPending` le entrega al
 * formulario la acción de firmar mientras haya una firma dibujada sin guardar.
 */
function TermsAndSignature({ caseId, terms, consent, acceptance, editable, defaultName, coords, onSigned, onError, registerPending }: {
  caseId: string; terms: { title: string; body: string; version: string; language: string };
  consent: ConsentNotice | null;
  acceptance: { customer_name: string; accepted_at: string } | null; editable: boolean; defaultName: string;
  coords: { latitude: number; longitude: number } | null; onSigned: () => void; onError: (m: string | null) => void;
  registerPending: (firmar: (() => Promise<unknown>) | null) => void;
}) {
  const { t } = useTranslation("sales");
  const [nombre, setNombre] = useState(acceptance?.customer_name ?? defaultName);
  const [leido, setLeido] = useState(false);
  const [repitiendo, setRepitiendo] = useState(false);
  const firmar = useMutation({
    mutationFn: (signature: string) => acceptTerms(caseId, { customer_name: nombre, signature, ...(coords ?? {}) }),
    onSuccess: () => { onError(null); setRepitiendo(false); setLeido(false); onSigned(); },
    onError: (e) => onError(apiErrorMessage(e)),
  });
  const firmado = Boolean(acceptance) && !repitiendo;
  const listo = leido && nombre.trim().length >= 3;
  const { data: cubre = [] } = useQuery({ queryKey: ["case-programs", caseId], queryFn: () => getCasePrograms(caseId) });
  const [dibujo, setDibujo] = useState<string | null>(null);
  useEffect(() => {
    registerPending(listo && dibujo && !firmado ? () => firmar.mutateAsync(dibujo) : null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [listo, dibujo, firmado, nombre]);
  useEffect(() => () => registerPending(null), [registerPending]);
  return (
    <section className={`sales-terms${firmado ? " is-signed" : ""}`}>
      <h2>{terms.title}</h2>
      <div className="sales-terms-body"><p>{terms.body}</p><small>{t("terms.version", { version: terms.version, language: terms.language === "es" ? t("terms.spanish") : t("terms.english") })}</small></div>
      {cubre.length > 1 && (
        <p className="info-banner" role="note">{t("terms.coversAll", { list: cubre.map((p) => p.name).join(", ") })}</p>
      )}
      {consent && <DataConsentNotice notice={consent} />}
      {firmado && acceptance ? (
        <div className="sales-signed">
          <SignatureImage caseId={caseId} version={acceptance.accepted_at} />
          <div>
            <strong>{t("common.signedBy", { name: acceptance.customer_name })}</strong>
            <span>{formatDateTime(acceptance.accepted_at)}</span>
            <span>{t("terms.termsVersion", { version: terms.version })}</span>
            {editable && <button type="button" className="acta-btn is-quiet" onClick={() => setRepitiendo(true)}>{t("terms.redo")}</button>}
          </div>
        </div>
      ) : editable ? (
        <>
          <label className={`form-choice is-terms${leido ? " is-on" : ""}`}>
            <input type="checkbox" checked={leido} onChange={(e) => setLeido(e.target.checked)} /> {t("terms.customerAccepts")}
          </label>
          <div className="form-field"><label className="form-label" htmlFor="firma-nombre">{t("terms.signerName")}</label>
            <input id="firma-nombre" value={nombre} onChange={(e) => setNombre(e.target.value)} /></div>
          {listo ? (
            <div className="sales-sign"><p className="form-label">{t("common.customerSignature")}</p>
              <SignaturePad onCapture={(png) => firmar.mutate(png)} onDraw={setDibujo} hideCapture disabled={firmar.isPending} />
              <small className="form-help">{t("terms.savedOnContinue")}</small></div>
          ) : <p className="acta-empty">{t("terms.enableHint")}</p>}
          {repitiendo && <button type="button" className="acta-btn is-quiet" onClick={() => setRepitiendo(false)}>{t("terms.keepPrevious")}</button>}
        </>
      ) : <p className="acta-empty">{t("terms.notSigned")}</p>}
    </section>
  );
}

function Review({ caseId, evaluation: evaluada, unsaved, editable, resubmit, onGo, onSent, onError }: {
  caseId: string; evaluation: Evaluation; unsaved: Set<string>; editable: boolean; resubmit: boolean;
  onGo: (step: string) => void; onSent: () => void; onError: (m: string | null) => void;
}) {
  const { t } = useTranslation("sales");
  const { hasPermission } = useAuth();
  const enviar = useMutation({ mutationFn: () => submitCase(caseId), onSuccess: () => { onError(null); onSent(); },
    onError: (e) => onError(apiErrorMessage(e)) });
  // Un paso con cambios sin guardar no cuenta como completo: el envío lo valida
  // el servidor con lo guardado.
  const evaluation = { ...evaluada, can_submit: evaluada.can_submit && unsaved.size === 0,
    steps: evaluada.steps.map((s) => ({ ...s, complete: s.complete && !unsaved.has(s.code) })) };
  const porPaso = evaluation.steps.map((s) => ({ ...s, faltan: evaluation.missing.filter((m) => m.step === s.code) }));
  return (
    <section className="sales-review">
      <h2>{!editable ? t("review.sent") : evaluation.can_submit ? t("review.ready") : evaluation.missing.length ? t("review.missing", { count: evaluation.missing.length }) : t("review.unsaved")}</h2>
      {!editable && <p className="acta-lead">{t("review.sentLead")}</p>}
      <ul className="billing-req">
        {porPaso.map((s) => (
          <li key={s.code} className={s.complete ? "is-met" : undefined}>
            <span className="acta-tick" aria-hidden="true">{s.complete ? "✓" : ""}</span>
            <span className="billing-req-label">{s.title}
              {unsaved.has(s.code) && <small>{t("review.unsavedStep")}</small>}
              {s.faltan.length > 0 && <small>{t("review.missingList", { list: s.faltan.map((m) => m.label).join(", ") })}</small>}
              {Object.keys(evaluation.errors).some((k) => s.fields.some((f) => f.key === k)) && <small>{t("review.toFix")}</small>}
            </span>
            {!s.complete && <button type="button" className="acta-btn is-line" onClick={() => onGo(s.code)}>{t("review.complete")}</button>}
          </li>
        ))}
      </ul>
      {editable && hasPermission("cases.submit") && (
        <button type="button" className="acta-btn is-primary sales-submit" disabled={!evaluation.can_submit || enviar.isPending}
          onClick={() => enviar.mutate()}>{enviar.isPending ? t("review.sending") : resubmit ? t("review.resend") : t("review.sendForReview")}</button>
      )}
    </section>
  );
}
