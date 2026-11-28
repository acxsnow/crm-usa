import { useEffect, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { useAuth } from "@/features/auth/AuthContext";
import { apiErrorMessage } from "@/features/field-ops/module5Api";
import type { ProgramProfile, ProgramRate, ProgramRequirement } from "@/types/billing";
import {
  addJurisdiction,
  addRate,
  addRequirement,
  billingKeys,
  closeRate,
  deleteJurisdiction,
  getAutoRules,
  getProfile,
  listBillingPrograms,
  listJurisdictions,
  listRates,
  listRequirements,
  money,
  shortDay,
  updateProfile,
  updateRequirement,
} from "./billingApi";

const hoyISO = () => new Date().toISOString().slice(0, 10);
const vigente = (r: { valid_from: string; valid_to: string | null }, d = hoyISO()) =>
  r.valid_from <= d && (!r.valid_to || r.valid_to >= d);

/**
 * Configuración de cobro por programa (spec D6.2). A la izquierda los
 * programas; a la derecha la hoja del elegido: lo que decide cada cobro hoy
 * arriba, y debajo tarifas, zonas, checklist y datos de la factura. Cambiar
 * exige `billing.configure`; los demás la ven en solo lectura.
 */
export function ProgramsConfigTab() {
  const { t } = useTranslation("billing");
  const { data: programas } = useQuery({ queryKey: billingKeys.programs, queryFn: listBillingPrograms });
  const [elegido, setElegido] = useState<string>("");
  useEffect(() => { if (!elegido && programas?.length) setElegido(programas[0].id); }, [programas, elegido]);
  const { hasPermission } = useAuth();
  const editable = hasPermission("billing.configure");

  if (programas && programas.length === 0) {
    return (
      <section className="acta billing-list">
        <p className="acta-empty">{t("programs.none")}</p>
      </section>
    );
  }
  const actual = (programas ?? []).find((p) => p.id === elegido);
  return (
    <div className="program-layout">
      <nav className="program-nav" aria-label={t("programs.nav")}>
        {(programas ?? []).map((p) => (
          <ProgramNavItem key={p.id} id={p.id} name={p.name} active={p.id === elegido} onSelect={() => setElegido(p.id)} />
        ))}
      </nav>
      {actual && <ProgramSheet key={actual.id} programId={actual.id} name={actual.name} editable={editable} />}
    </div>
  );
}

function ProgramNavItem({ id, name, active, onSelect }: { id: string; name: string; active: boolean; onSelect: () => void }) {
  const { t } = useTranslation("billing");
  const { data: rates } = useQuery({ queryKey: billingKeys.program(id, "rates"), queryFn: () => listRates(id) });
  const tarifa = (rates ?? []).find((r) => vigente(r));
  return (
    <button type="button" aria-current={active ? "true" : undefined} className={`program-nav-item${active ? " is-on" : ""}`} onClick={onSelect}>
      <strong>{name}</strong>
      <span className={tarifa ? "money" : "is-missing"}>{tarifa ? money(tarifa.amount) : t("programs.noCurrentRate")}</span>
    </button>
  );
}

type Props = { programId: string; editable: boolean; onError: (m: string | null) => void };

/** Manejo común de las mutaciones: limpiar o mostrar el error y refrescar esa parte. */
function useAct(programId: string, part: string, onError: Props["onError"]) {
  const qc = useQueryClient();
  return (after?: () => void) => ({
    onSuccess: () => { onError(null); after?.(); return qc.invalidateQueries({ queryKey: billingKeys.program(programId, part) }); },
    onError: (e: unknown) => onError(apiErrorMessage(e)),
  });
}

function ProgramSheet({ programId, name, editable }: { programId: string; name: string; editable: boolean }) {
  const { t } = useTranslation("billing");
  const [error, setError] = useState<string | null>(null);
  const common = { programId, editable, onError: setError };
  const { data: rates } = useQuery({ queryKey: billingKeys.program(programId, "rates"), queryFn: () => listRates(programId) });
  const { data: zonas } = useQuery({ queryKey: billingKeys.program(programId, "jurisdictions"), queryFn: () => listJurisdictions(programId) });
  const { data: reqs } = useQuery({ queryKey: billingKeys.program(programId, "requirements"), queryFn: () => listRequirements(programId) });
  const { data: perfil } = useQuery({ queryKey: billingKeys.program(programId, "profile"), queryFn: () => getProfile(programId) });
  const tarifa = (rates ?? []).find((r) => vigente(r));
  const zonasHoy = (zonas ?? []).filter((z) => vigente(z));
  return (
    <article className="acta program-sheet" aria-label={t("programs.settingsOf", { name })}>
      <header className="acta-header">
        <div className="acta-title-row">
          <h2 className="acta-title">{name}</h2>
          <span className="acta-amount money">{tarifa ? money(tarifa.amount) : t("programs.noRate")}</span>
        </div>
        <dl className="acta-meta">
          <div><dt>{t("programs.currentRate")}</dt><dd>{tarifa ? t("programs.until", { date: tarifa.valid_to ? shortDay(tarifa.valid_to) : t("programs.untilFurtherNotice") }) : t("programs.loadToBill")}</dd></div>
          <div><dt>{t("programs.appliesIn")}</dt><dd>{zonasHoy.length ? zonasHoy.map((z) => z.label).join(", ") : t("programs.noCurrentZone")}</dd></div>
          <div><dt>{t("programs.toFileNeeds")}</dt><dd>{t("programs.requirementsCount", { count: (reqs ?? []).filter((r) => r.active).length })}</dd></div>
          <div><dt>{t("programs.usuallyPays")}</dt><dd>{perfil ? t("inbox.days", { count: perfil.expected_payment_days }) : "—"}</dd></div>
        </dl>
      </header>
      {error && <p className="form-error" role="alert">{error}</p>}
      <Rates {...common} rates={rates ?? []} />
      <Zones {...common} />
      <Requirements {...common} reqs={reqs ?? []} />
      <Profile {...common} perfil={perfil} />
    </article>
  );
}

function Section({ title, lead, action, children }: { title: string; lead: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="program-section">
      <div className="program-section-head">
        <div><h3>{title}</h3><p>{lead}</p></div>
        {action}
      </div>
      {children}
    </section>
  );
}

// --- Tarifas -----------------------------------------------------------------

function Rates({ programId, editable, onError, rates }: Props & { rates: ProgramRate[] }) {
  const { t } = useTranslation("billing");
  const act = useAct(programId, "rates", onError);
  const [nueva, setNueva] = useState(false);
  const [monto, setMonto] = useState("");
  const [desde, setDesde] = useState("");
  const [hasta, setHasta] = useState("");
  const [cerrando, setCerrando] = useState<string | null>(null);
  const [cierre, setCierre] = useState("");
  const agregar = useMutation({
    mutationFn: () => addRate(programId, { amount: Number(monto), valid_from: desde, valid_to: hasta || undefined }),
    ...act(() => { setMonto(""); setDesde(""); setHasta(""); setNueva(false); }),
  });
  const cerrar = useMutation({ mutationFn: () => closeRate(cerrando!, cierre), ...act(() => { setCerrando(null); setCierre(""); }) });
  const hoy = hoyISO();
  const orden = [...rates].sort((a, b) => b.valid_from.localeCompare(a.valid_from));

  return (
    <Section title={t("rates.title")} lead={t("rates.lead")}
      action={editable && !nueva ? <button type="button" className="acta-btn is-line" onClick={() => setNueva(true)}>{t("rates.new")}</button> : undefined}>
      {orden.length === 0 && !nueva && <p className="acta-empty">{t("rates.none")}</p>}
      <div className="rate-cards">
        {orden.map((r) => {
          const estado = vigente(r, hoy) ? "is-current" : r.valid_from > hoy ? "is-future" : "is-past";
          return (
            <div key={r.id} className={`rate-card ${estado}`}>
              <span className="rate-year">{r.valid_from.slice(0, 4)}</span>
              <strong className="money">{money(r.amount)}</strong>
              <span className="rate-period">{shortDay(r.valid_from)} – {r.valid_to ? shortDay(r.valid_to) : t("rates.noEnd")}</span>
              <span className="rate-tag">{estado === "is-current" ? t("rates.current") : estado === "is-future" ? t("rates.upcoming") : t("rates.previous")}</span>
              {editable && !r.valid_to && cerrando !== r.id && (
                <button type="button" className="rate-close" onClick={() => setCerrando(r.id)}>{t("rates.closePeriod")}</button>
              )}
              {cerrando === r.id && (
                <form className="rate-close-form" onSubmit={(e) => { e.preventDefault(); cerrar.mutate(); }}>
                  <input type="date" aria-label={t("rates.lastDay")} required value={cierre} onChange={(e) => setCierre(e.target.value)} />
                  <div className="acta-actions">
                    <button type="submit" className="acta-btn is-primary">{t("rates.close")}</button>
                    <button type="button" className="acta-btn is-quiet" onClick={() => setCerrando(null)}>{t("common.cancel")}</button>
                  </div>
                </form>
              )}
            </div>
          );
        })}
      </div>
      {nueva && (
        <form className="program-inline-form" onSubmit={(e) => { e.preventDefault(); agregar.mutate(); }}>
          <div className="field"><label htmlFor="t-monto">{t("rates.amountLabel")}</label>
            <input id="t-monto" type="number" step="0.01" min="0.01" required value={monto} onChange={(e) => setMonto(e.target.value)} placeholder="4000" autoFocus /></div>
          <div className="field"><label htmlFor="t-desde">{t("rates.from")}</label>
            <input id="t-desde" type="date" required value={desde} onChange={(e) => setDesde(e.target.value)} /></div>
          <div className="field"><label htmlFor="t-hasta">{t("rates.until")}</label>
            <input id="t-hasta" type="date" value={hasta} onChange={(e) => setHasta(e.target.value)} /></div>
          <div className="acta-actions">
            <button type="button" className="acta-btn is-quiet" onClick={() => setNueva(false)}>{t("common.cancel")}</button>
            <button type="submit" className="acta-btn is-primary" disabled={agregar.isPending}>{t("rates.save")}</button>
          </div>
        </form>
      )}
    </Section>
  );
}

// --- Zonas -------------------------------------------------------------------

function Zones({ programId, editable, onError }: Props) {
  const { t } = useTranslation("billing");
  const { data } = useQuery({ queryKey: billingKeys.program(programId, "jurisdictions"), queryFn: () => listJurisdictions(programId) });
  const act = useAct(programId, "jurisdictions", onError);
  const [nueva, setNueva] = useState(false);
  const [tipo, setTipo] = useState("city");
  const [valor, setValor] = useState("");
  const [desde, setDesde] = useState("");
  const [hasta, setHasta] = useState("");
  const agregar = useMutation({
    mutationFn: () => addJurisdiction(programId, { kind: tipo, value: valor, valid_from: desde, valid_to: hasta || undefined }),
    ...act(() => { setValor(""); setNueva(false); }),
  });
  const quitar = useMutation({ mutationFn: (id: string) => deleteJurisdiction(id), ...act() });
  const hoy = hoyISO();

  return (
    <Section title={t("zones.title")} lead={t("zones.lead")}
      action={editable && !nueva ? <button type="button" className="acta-btn is-line" onClick={() => setNueva(true)}>{t("zones.add")}</button> : undefined}>
      {(data ?? []).length === 0 && !nueva && <p className="acta-empty">{t("zones.none")}</p>}
      <ul className="zone-chips">
        {(data ?? []).map((z) => (
          <li key={z.id} className={vigente(z, hoy) ? "is-current" : "is-past"}>
            <strong>{z.label}</strong>
            <span>{z.kind === "city" ? t("zones.city") : t("zones.zip")} · {shortDay(z.valid_from)} – {z.valid_to ? shortDay(z.valid_to) : t("rates.noEnd")}</span>
            {editable && (
              <button type="button" aria-label={t("zones.remove", { label: z.label })} onClick={() => quitar.mutate(z.id)}>×</button>
            )}
          </li>
        ))}
      </ul>
      {nueva && (
        <form className="program-inline-form" onSubmit={(e) => { e.preventDefault(); agregar.mutate(); }}>
          <div className="field"><label htmlFor="j-tipo">{t("zones.by")}</label>
            <select id="j-tipo" value={tipo} onChange={(e) => setTipo(e.target.value)}>
              <option value="city">{t("zones.city")}</option><option value="zip">{t("zones.zip")}</option>
            </select></div>
          <div className="field"><label htmlFor="j-valor">{tipo === "city" ? t("zones.city") : t("zones.zip")}</label>
            <input id="j-valor" required value={valor} onChange={(e) => setValor(e.target.value)} autoFocus
              placeholder={tipo === "city" ? t("zones.cityPlaceholder") : "91340"} /></div>
          <div className="field"><label htmlFor="j-desde">{t("rates.from")}</label>
            <input id="j-desde" type="date" required value={desde} onChange={(e) => setDesde(e.target.value)} /></div>
          <div className="field"><label htmlFor="j-hasta">{t("rates.until")}</label>
            <input id="j-hasta" type="date" value={hasta} onChange={(e) => setHasta(e.target.value)} /></div>
          <div className="acta-actions">
            <button type="button" className="acta-btn is-quiet" onClick={() => setNueva(false)}>{t("common.cancel")}</button>
            <button type="submit" className="acta-btn is-primary" disabled={agregar.isPending}>{t("zones.save")}</button>
          </div>
        </form>
      )}
    </Section>
  );
}

// --- Checklist ------------------------------------------------------------------

function Requirements({ programId, editable, onError, reqs }: Props & { reqs: ProgramRequirement[] }) {
  const { t } = useTranslation("billing");
  const { data: reglas } = useQuery({ queryKey: ["billing-auto-rules"], queryFn: getAutoRules, staleTime: Infinity });
  const act = useAct(programId, "requirements", onError);
  const [nuevo, setNuevo] = useState(false);
  const [texto, setTexto] = useState("");
  const [regla, setRegla] = useState("");
  const alternar = useMutation({
    mutationFn: ({ id, active }: { id: string; active: boolean }) => updateRequirement(id, { active }), ...act(),
  });
  const agregar = useMutation({
    mutationFn: () => addRequirement(programId, regla ? { auto_code: regla } : { label: texto }),
    ...act(() => { setTexto(""); setRegla(""); setNuevo(false); }),
  });
  const usadas = new Set(reqs.map((r) => r.code));
  const grupo = (kind: "manual" | "auto", titulo: string) => {
    const lista = reqs.filter((r) => r.kind === kind);
    if (!lista.length) return null;
    return (
      <div className="req-group">
        <h4>{titulo}</h4>
        <ul>
          {lista.map((r) => (
            <li key={r.id} className={r.active ? undefined : "is-off"}>
              <span>{r.label}</span>
              <button type="button" role="switch" aria-checked={r.active} disabled={!editable}
                aria-label={t(r.active ? "reqs.deactivate" : "reqs.activate", { label: r.label })}
                className={`req-switch${r.active ? " is-on" : ""}`} onClick={() => alternar.mutate({ id: r.id, active: !r.active })}>
                <i />
              </button>
            </li>
          ))}
        </ul>
      </div>
    );
  };

  return (
    <Section title={t("reqs.title")} lead={t("reqs.lead")}
      action={editable && !nuevo ? <button type="button" className="acta-btn is-line" onClick={() => setNuevo(true)}>{t("reqs.add")}</button> : undefined}>
      <div className="req-groups">
        {grupo("manual", t("reqs.manualGroup"))}
        {grupo("auto", t("reqs.autoGroup"))}
      </div>
      {nuevo && (
        <form className="program-inline-form" onSubmit={(e) => { e.preventDefault(); agregar.mutate(); }}>
          <div className="field"><label htmlFor="r-regla">{t("reqs.type")}</label>
            <select id="r-regla" value={regla} onChange={(e) => setRegla(e.target.value)}>
              <option value="">{t("reqs.byPerson")}</option>
              {Object.entries(reglas ?? {}).filter(([k]) => !usadas.has(k)).map(([k, v]) => <option key={k} value={k}>{t("reqs.system", { rule: v })}</option>)}
            </select></div>
          {!regla && (
            <div className="field program-span"><label htmlFor="r-nuevo">{t("reqs.whatToConfirm")}</label>
              <input id="r-nuevo" required value={texto} onChange={(e) => setTexto(e.target.value)} autoFocus
                placeholder={t("reqs.placeholder")} /></div>
          )}
          <div className="acta-actions">
            <button type="button" className="acta-btn is-quiet" onClick={() => setNuevo(false)}>{t("common.cancel")}</button>
            <button type="submit" className="acta-btn is-primary" disabled={agregar.isPending}>{t("reqs.addButton")}</button>
          </div>
        </form>
      )}
    </Section>
  );
}

// --- Datos de la factura -----------------------------------------------------------

function Profile({ programId, editable, onError, perfil }: Props & { perfil: ProgramProfile | undefined }) {
  const { t } = useTranslation("billing");
  const act = useAct(programId, "profile", onError);
  const [editando, setEditando] = useState(false);
  const [form, setForm] = useState<Partial<ProgramProfile>>({});
  useEffect(() => { if (perfil) setForm(perfil); }, [perfil]);
  const guardar = useMutation({
    mutationFn: () => updateProfile(programId, {
      issuer_name: form.issuer_name, issuer_address: form.issuer_address, issuer_phone: form.issuer_phone,
      issuer_email: form.issuer_email, legal_text: form.legal_text, expected_payment_days: Number(form.expected_payment_days),
    }),
    ...act(() => setEditando(false)),
  });
  const campo = (k: keyof ProgramProfile, label: string, placeholder = "") => (
    <div className="field"><label htmlFor={`pf-${k}`}>{label}</label>
      <input id={`pf-${k}`} value={(form[k] as string | number | null) ?? ""} placeholder={placeholder}
        onChange={(e) => setForm({ ...form, [k]: e.target.value })} /></div>
  );

  return (
    <Section title={t("profile.title")} lead={t("profile.lead")}
      action={editable && !editando ? <button type="button" className="acta-btn is-line" onClick={() => setEditando(true)}>{t("profile.edit")}</button> : undefined}>
      {!editando ? (
        <dl className="profile-view">
          <div><dt>{t("profile.invoice")}</dt><dd>{perfil?.issuer_name ?? t("profile.organization")}</dd></div>
          <div><dt>{t("claim.address")}</dt><dd>{perfil?.issuer_address ?? "—"}</dd></div>
          <div><dt>{t("profile.contact")}</dt><dd>{[perfil?.issuer_phone, perfil?.issuer_email].filter(Boolean).join(" · ") || "—"}</dd></div>
          <div><dt>{t("profile.paymentAlert")}</dt><dd>{t("profile.paymentAlertValue", { days: perfil?.expected_payment_days ?? 45 })}</dd></div>
          <div className="program-span"><dt>{t("profile.legalText")}</dt><dd className="profile-legal">{perfil?.legal_text || t("profile.noLegalText")}</dd></div>
        </dl>
      ) : (
        <form className="program-inline-form" onSubmit={(e) => { e.preventDefault(); guardar.mutate(); }}>
          {campo("issuer_name", t("profile.issuer"), "Delta HVAC Service Inc.")}
          {campo("issuer_address", t("claim.address"))}
          {campo("issuer_phone", t("profile.phone"))}
          {campo("issuer_email", t("profile.email"))}
          <div className="field"><label htmlFor="pf-dias">{t("profile.alertDays")}</label>
            <input id="pf-dias" type="number" min={1} max={365} value={form.expected_payment_days ?? 45}
              onChange={(e) => setForm({ ...form, expected_payment_days: Number(e.target.value) })} /></div>
          <div className="field program-span"><label htmlFor="pf-legal">{t("profile.legalLabel")}</label>
            <textarea id="pf-legal" value={form.legal_text ?? ""} onChange={(e) => setForm({ ...form, legal_text: e.target.value })} /></div>
          <div className="acta-actions program-span">
            <button type="button" className="acta-btn is-quiet" onClick={() => { setForm(perfil ?? {}); setEditando(false); }}>{t("common.cancel")}</button>
            <button type="submit" className="acta-btn is-primary" disabled={guardar.isPending}>{t("common.save")}</button>
          </div>
        </form>
      )}
    </Section>
  );
}
