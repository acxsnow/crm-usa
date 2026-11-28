import { useEffect, useState, type ReactNode } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";

import "../billing/billing.css";
import "./programs.css";
import { useAuth } from "@/features/auth/AuthContext";
import { apiErrorMessage } from "@/features/field-ops/module5Api";
import { listUsers } from "@/features/users/api";
import { shortDay } from "@/features/billing/billingApi";
import type { Program } from "@/types/programs";
import {
  versionStatusLabel,
  createProgram,
  createTerms,
  createVersion,
  createZone,
  installDefaults,
  listPrograms,
  listTerms,
  listVersions,
  listZones,
  programKeys,
  publishTerms,
  setZoneSalespeople,
  updateProgram,
  updateZone,
  useStates,
} from "./api";
import { FieldsCatalog } from "./FieldsCatalog";
import { CitySuggestions } from "@/components/CitySuggestions";

/**
 * Configuración de programas (módulo 1). Pestaña Programas: a la izquierda la
 * lista, a la derecha la hoja del elegido (identidad, versiones del
 * formulario, términos y zonas de venta). Pestaña Catálogo de campos: las
 * preguntas que los programas reutilizan.
 */
export function ProgramsPage() {
  const { t } = useTranslation("programs");
  const [params, setParams] = useSearchParams();
  const tab = params.get("tab") === "fields" ? "fields" : "programs";
  return (
    <div className="billing-page">
      <header className="billing-head">
        <h1>{t("page.title")}</h1>
        <p>{t("page.lead")}</p>
      </header>
      <nav className="billing-tabs" role="tablist" aria-label={t("page.sections")}>
        {[["programs", t("page.tabPrograms")], ["fields", t("page.tabFields")]].map(([k, l]) => (
          <button key={k} type="button" role="tab" aria-selected={tab === k}
            className={`billing-tab${tab === k ? " is-active" : ""}`}
            onClick={() => setParams(k === "programs" ? {} : { tab: k })}>{l}</button>
        ))}
      </nav>
      {tab === "programs" ? <ProgramsTab /> : <FieldsCatalog />}
    </div>
  );
}

function ProgramsTab() {
  const { t } = useTranslation("programs");
  const qc = useQueryClient();
  const { hasPermission } = useAuth();
  const puede = hasPermission("programs.manage");
  const { data: programas, isLoading } = useQuery({ queryKey: programKeys.list, queryFn: listPrograms });
  // El programa elegido va en la dirección (?program=…): así «Volver a programas»
  // desde el editor de una versión, atrás del navegador y recargar vuelven a él.
  const [params, setParams] = useSearchParams();
  const setElegido = (id: string) => setParams({ program: id }, { replace: true });
  const [nuevo, setNuevo] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const instalar = useMutation({
    mutationFn: installDefaults,
    onSuccess: () => qc.invalidateQueries({ queryKey: programKeys.list }),
    onError: (e) => setError(apiErrorMessage(e)),
  });

  if (isLoading) return <p className="acta-empty">{t("page.loading")}</p>;
  if (!programas?.length) {
    return (
      <section className="acta billing-list">
        <h2 className="acta-title">{t("page.noPrograms")}</h2>
        <p className="acta-lead">{t("page.noProgramsLead")}</p>
        {error && <p className="form-error">{error}</p>}
        {puede && <button type="button" className="acta-btn is-primary" onClick={() => instalar.mutate()}
          disabled={instalar.isPending}>{instalar.isPending ? t("page.loading") : t("page.loadTemplates")}</button>}
      </section>
    );
  }
  const elegido = programas.some((p) => p.id === params.get("program")) ? params.get("program")! : programas[0].id;
  const actual = programas.find((p) => p.id === elegido);
  return (
    <div className="program-layout">
      <nav className="program-nav" aria-label={t("page.programs")}>
        {programas.map((p) => (
          <button key={p.id} type="button" aria-current={p.id === elegido ? "true" : undefined}
            className={`program-nav-item${p.id === elegido ? " is-on" : ""}`} onClick={() => { setElegido(p.id); setNuevo(false); }}>
            <strong>{p.name}</strong>
            <span className={p.published_version ? undefined : "is-missing"}>
              {p.code} · {p.published_version ? t("page.formVersion", { version: p.published_version }) : t("page.noPublished")}
            </span>
          </button>
        ))}
        {puede && !nuevo && <button type="button" className="acta-btn is-line" onClick={() => setNuevo(true)}>{t("page.newProgram")}</button>}
      </nav>
      {nuevo ? <NewProgram onDone={(id) => { setNuevo(false); setElegido(id); }} onCancel={() => setNuevo(false)} />
        : actual && <ProgramSheet key={actual.id} program={actual} />}
    </div>
  );
}

function NewProgram({ onDone, onCancel }: { onDone: (id: string) => void; onCancel: () => void }) {
  const { t } = useTranslation("programs");
  const qc = useQueryClient();
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const crear = useMutation({
    mutationFn: () => createProgram({ code, name }),
    onSuccess: async (p) => { await qc.invalidateQueries({ queryKey: programKeys.list }); onDone(p.id); },
    onError: (e) => setError(apiErrorMessage(e)),
  });
  return (
    <article className="acta program-sheet">
      <header className="acta-header"><h2 className="acta-title">{t("page.newProgramTitle")}</h2></header>
      {error && <p className="form-error">{error}</p>}
      <form className="program-inline-form" onSubmit={(e) => { e.preventDefault(); crear.mutate(); }}>
        <div className="field"><label htmlFor="np-name">{t("page.name")}</label>
          <input id="np-name" required value={name} onChange={(e) => setName(e.target.value)} placeholder="GoZero" autoFocus /></div>
        <div className="field"><label htmlFor="np-code">{t("page.code")}</label>
          <input id="np-code" required value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} placeholder="GOZERO" /></div>
        <div className="acta-actions">
          <button type="button" className="acta-btn is-quiet" onClick={onCancel}>{t("page.cancel")}</button>
          <button type="submit" className="acta-btn is-primary" disabled={crear.isPending}>{t("page.createProgram")}</button>
        </div>
      </form>
    </article>
  );
}

function Section({ title, lead, action, children }: { title: string; lead: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="program-section">
      <div className="program-section-head"><div><h3>{title}</h3><p>{lead}</p></div>{action}</div>
      {children}
    </section>
  );
}

function ProgramSheet({ program }: { program: Program }) {
  const { t } = useTranslation("programs");
  const [error, setError] = useState<string | null>(null);
  return (
    <article className="acta program-sheet" aria-label={program.name}>
      <header className="acta-header">
        <div className="acta-title-row">
          <h2 className="acta-title">{program.name}</h2>
          <span className={`billing-chip ${program.active ? "is-paid" : "is-void"}`}>{program.active ? t("page.active") : t("page.inactive")}</span>
        </div>
        <dl className="acta-meta">
          <div><dt>{t("page.codeLabel")}</dt><dd className="acta-data">{program.code}</dd></div>
          <div><dt>{t("page.customerSees")}</dt><dd>{program.customer_facing_name ?? program.name}</dd></div>
          <div><dt>{t("page.funder")}</dt><dd>{program.funder_name ?? "—"}</dd></div>
          <div><dt>{t("page.currentForm")}</dt><dd>{program.published_version ? t("page.versionN", { version: program.published_version }) : t("page.nonePublished")}</dd></div>
        </dl>
      </header>
      {error && <p className="form-error" role="alert">{error}</p>}
      <Versions program={program} onError={setError} />
      <Terms program={program} onError={setError} />
      <Zones program={program} onError={setError} />
      <Identity program={program} onError={setError} />
    </article>
  );
}

type P = { program: Program; onError: (m: string | null) => void };

function Versions({ program, onError }: P) {
  const { t } = useTranslation("programs");
  const qc = useQueryClient();
  const { hasPermission } = useAuth();
  const { data } = useQuery({ queryKey: programKeys.part(program.id, "versions"), queryFn: () => listVersions(program.id) });
  const crear = useMutation({
    mutationFn: () => createVersion(program.id),
    onSuccess: () => { onError(null); return qc.invalidateQueries({ queryKey: programKeys.part(program.id, "versions") }); },
    onError: (e) => onError(apiErrorMessage(e)),
  });
  const versiones = [...(data ?? [])].reverse();
  const hayBorrador = versiones.some((v) => v.status === "draft");
  return (
    <Section title={t("page.formTitle")} lead={t("page.formLead")}
      action={hasPermission("workflows.manage") && !hayBorrador
        ? <button type="button" className="acta-btn is-line" onClick={() => crear.mutate()} disabled={crear.isPending}>{t("page.newVersion")}</button> : undefined}>
      {versiones.length === 0 && <p className="acta-empty">{t("page.noForm")}</p>}
      <ul className="version-list">
        {versiones.map((v) => (
          <li key={v.id} className={`is-${v.status}`}>
            <Link to={`/programs/versions/${v.id}`}>
              <strong>{t("page.versionN", { version: v.version })}</strong>
              <span className={`billing-chip ${v.status === "published" ? "is-paid" : v.status === "draft" ? "is-draft" : "is-void"}`}>{versionStatusLabel(v.status)}</span>
              <span className="version-when">{v.published_at ? t("page.publishedOn", { date: shortDay(v.published_at) }) : t("page.createdOn", { date: shortDay(v.created_at) })}</span>
              <span className="version-go">{v.status === "draft" ? t("page.edit") : t("page.view")}</span>
            </Link>
          </li>
        ))}
      </ul>
    </Section>
  );
}

function Terms({ program, onError }: P) {
  const { t } = useTranslation("programs");
  const qc = useQueryClient();
  const { hasPermission } = useAuth();
  const puede = hasPermission("programs.manage");
  const key = programKeys.part(program.id, "terms");
  const { data } = useQuery({ queryKey: key, queryFn: () => listTerms(program.id) });
  const [nuevo, setNuevo] = useState(false);
  const [form, setForm] = useState({ version: "", language: "es", title: "", body: "" });
  const [abierto, setAbierto] = useState<string | null>(null);
  const after = { onSuccess: () => { onError(null); setNuevo(false); return qc.invalidateQueries({ queryKey: key }); },
                  onError: (e: unknown) => onError(apiErrorMessage(e)) };
  const crear = useMutation({ mutationFn: () => createTerms(program.id, form), ...after });
  const publicar = useMutation({ mutationFn: (id: string) => publishTerms(id), ...after });
  return (
    <Section title={t("page.termsTitle")} lead={t("page.termsLead")}
      action={puede && !nuevo ? <button type="button" className="acta-btn is-line" onClick={() => setNuevo(true)}>{t("page.newTerms")}</button> : undefined}>
      {(data ?? []).length === 0 && !nuevo && <p className="acta-empty">{t("page.noTerms")}</p>}
      <ul className="version-list">
        {(data ?? []).map((term) => (
          <li key={term.id}>
            <button type="button" className="version-row" onClick={() => setAbierto(abierto === term.id ? null : term.id)}>
              <strong>{term.version} · {term.language === "es" ? t("page.spanish") : t("page.english")}</strong>
              <span className={`billing-chip ${term.published_at ? "is-paid" : "is-draft"}`}>{term.published_at ? t("page.published") : t("page.draft")}</span>
              <span className="version-when">{term.title}</span>
              <span className="version-go">{abierto === term.id ? t("page.close") : t("page.read")}</span>
            </button>
            {abierto === term.id && (
              <div className="terms-body">
                <p>{term.body}</p>
                {puede && !term.published_at && <button type="button" className="acta-btn is-primary" onClick={() => publicar.mutate(term.id)}>{t("page.publish")}</button>}
              </div>
            )}
          </li>
        ))}
      </ul>
      {nuevo && (
        <form className="program-inline-form" onSubmit={(e) => { e.preventDefault(); crear.mutate(); }}>
          <div className="field"><label htmlFor="t-ver">{t("page.version")}</label>
            <input id="t-ver" required value={form.version} onChange={(e) => setForm({ ...form, version: e.target.value })} placeholder="2026.2" /></div>
          <div className="field"><label htmlFor="t-lang">{t("page.language")}</label>
            <select id="t-lang" value={form.language} onChange={(e) => setForm({ ...form, language: e.target.value })}>
              <option value="es">{t("page.spanish")}</option><option value="en">{t("page.english")}</option></select></div>
          <div className="field program-span"><label htmlFor="t-title">{t("page.titleLabel")}</label>
            <input id="t-title" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} /></div>
          <div className="field program-span"><label htmlFor="t-body">{t("page.fullText")}</label>
            <textarea id="t-body" required value={form.body} onChange={(e) => setForm({ ...form, body: e.target.value })} /></div>
          <div className="acta-actions">
            <button type="button" className="acta-btn is-quiet" onClick={() => setNuevo(false)}>{t("page.cancel")}</button>
            <button type="submit" className="acta-btn is-primary" disabled={crear.isPending}>{t("page.saveDraft")}</button>
          </div>
        </form>
      )}
    </Section>
  );
}

function Zones({ program, onError }: P) {
  const { t } = useTranslation("programs");
  const qc = useQueryClient();
  const { hasPermission } = useAuth();
  const puede = hasPermission("zones.manage");
  const key = programKeys.part(program.id, "zones");
  const { data } = useQuery({ queryKey: key, queryFn: () => listZones(program.id) });
  // Basta con ver la lista (`users.read`): asignar vendedores no es administrar usuarios.
  const { data: usuarios } = useQuery({ queryKey: ["users-all"], queryFn: listUsers,
                                        enabled: hasPermission("users.read") || hasPermission("users.manage") });
  const vendedores = (usuarios?.items ?? []).filter((u) => u.roles.includes("salesperson") && u.status === "active");
  const nombre = (id: string) => usuarios?.items.find((u) => u.id === id)?.full_name ?? t("page.salesRep");
  const [nueva, setNueva] = useState(false);
  const [form, setForm] = useState({ name: "", state: "AZ", city: "" });
  const estados = useStates();
  const [asignando, setAsignando] = useState<string | null>(null);
  const after = { onSuccess: () => { onError(null); return qc.invalidateQueries({ queryKey: key }); },
                  onError: (e: unknown) => onError(apiErrorMessage(e)) };
  const crear = useMutation({ mutationFn: () => createZone(program.id, form), ...after,
    onSuccess: () => { setNueva(false); setForm({ name: "", state: "AZ", city: "" }); onError(null); return qc.invalidateQueries({ queryKey: key }); } });
  const asignar = useMutation({ mutationFn: ({ id, ids }: { id: string; ids: string[] }) => setZoneSalespeople(id, ids), ...after });
  const alternar = useMutation({ mutationFn: ({ id, active }: { id: string; active: boolean }) => updateZone(id, { active }), ...after });

  return (
    <Section title={t("page.zonesTitle")} lead={t("page.zonesLead")}
      action={puede && !nueva ? <button type="button" className="acta-btn is-line" onClick={() => setNueva(true)}>{t("page.addZone")}</button> : undefined}>
      {(data ?? []).length === 0 && !nueva && <p className="acta-empty">{t("page.noZones")}</p>}
      <ul className="zone-list">
        {(data ?? []).map((z) => (
          <li key={z.id} className={z.active ? undefined : "is-off"}>
            <div className="zone-head">
              <div><strong>{z.name}</strong><span>{[z.city, z.state].filter(Boolean).join(", ") || t("page.noLocation")}</span></div>
              {puede && (
                <div className="acta-actions">
                  <button type="button" className="acta-btn is-quiet" onClick={() => setAsignando(asignando === z.id ? null : z.id)}>
                    {asignando === z.id ? t("page.done") : t("page.salesReps")}
                  </button>
                  <button type="button" role="switch" aria-checked={z.active} aria-label={z.active ? t("page.deactivateZone", { name: z.name }) : t("page.activateZone", { name: z.name })}
                    className={`req-switch${z.active ? " is-on" : ""}`} onClick={() => alternar.mutate({ id: z.id, active: !z.active })}><i /></button>
                </div>
              )}
            </div>
            <div className="zone-people">
              {z.salesperson_ids.length === 0 ? <span className="acta-empty">{t("page.noSalesReps")}</span>
                : z.salesperson_ids.map((id) => <span key={id} className="billing-file">{nombre(id)}</span>)}
            </div>
            {asignando === z.id && (
              <div className="zone-assign">
                {vendedores.length === 0 && <span className="acta-empty">{t("page.noActiveReps")}</span>}
                {vendedores.map((u) => {
                  const on = z.salesperson_ids.includes(u.id);
                  return (
                    <label key={u.id} className={`form-choice${on ? " is-on" : ""}`}>
                      <input type="checkbox" checked={on} onChange={() => asignar.mutate({ id: z.id,
                        ids: on ? z.salesperson_ids.filter((x) => x !== u.id) : [...z.salesperson_ids, u.id] })} />
                      {u.full_name}
                    </label>
                  );
                })}
              </div>
            )}
          </li>
        ))}
      </ul>
      {nueva && (
        <form className="program-inline-form" onSubmit={(e) => { e.preventDefault(); crear.mutate(); }}>
          {/* Estado → ciudad → parque: las ciudades sugeridas dependen del estado. */}
          <div className="field"><label htmlFor="z-state">{t("page.state")}</label>
            <select id="z-state" value={form.state} onChange={(e) => setForm({ ...form, state: e.target.value })} autoFocus>
              {estados.map(([code, name]) => <option key={code} value={code}>{name}</option>)}</select></div>
          <div className="field"><label htmlFor="z-city">{t("page.city")}</label>
            <input id="z-city" list="z-city-options" value={form.city} onChange={(e) => setForm({ ...form, city: e.target.value })} placeholder="Phoenix" />
            <CitySuggestions id="z-city-options" state={form.state} value={form.city} /></div>
          <div className="field"><label htmlFor="z-name">{t("page.park")}</label>
            <input id="z-name" required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Sunrise Mobile Park" /></div>
          <div className="acta-actions">
            <button type="button" className="acta-btn is-quiet" onClick={() => setNueva(false)}>{t("page.cancel")}</button>
            <button type="submit" className="acta-btn is-primary" disabled={crear.isPending}>{t("page.saveZone")}</button>
          </div>
        </form>
      )}
    </Section>
  );
}

function Identity({ program, onError }: P) {
  const { t } = useTranslation("programs");
  const qc = useQueryClient();
  const { hasPermission } = useAuth();
  const [editando, setEditando] = useState(false);
  const [form, setForm] = useState<Partial<Program>>(program);
  useEffect(() => setForm(program), [program]);
  const guardar = useMutation({
    mutationFn: () => updateProgram(program.id, {
      name: form.name, active: form.active, customer_facing_name: form.customer_facing_name,
      funder_name: form.funder_name, invoice_entity: form.invoice_entity, logo_url: form.logo_url,
      authorization_text: form.authorization_text, description: form.description,
    }),
    onSuccess: () => { onError(null); setEditando(false); return qc.invalidateQueries({ queryKey: programKeys.list }); },
    onError: (e) => onError(apiErrorMessage(e)),
  });
  const campo = (k: keyof Program, label: string) => (
    <div className="field"><label htmlFor={`pi-${k}`}>{label}</label>
      <input id={`pi-${k}`} value={(form[k] as string | null) ?? ""} onChange={(e) => setForm({ ...form, [k]: e.target.value })} /></div>
  );
  return (
    <Section title={t("page.identityTitle")} lead={t("page.identityLead")}
      action={hasPermission("programs.manage") && !editando ? <button type="button" className="acta-btn is-line" onClick={() => setEditando(true)}>{t("page.editBtn")}</button> : undefined}>
      {!editando ? (
        <dl className="profile-view">
          <div><dt>{t("page.nameCustomer")}</dt><dd>{program.customer_facing_name ?? program.name}</dd></div>
          <div><dt>{t("page.funder")}</dt><dd>{program.funder_name ?? "—"}</dd></div>
          <div><dt>{t("page.invoice")}</dt><dd>{program.invoice_entity ?? "—"}</dd></div>
          <div><dt>{t("page.status")}</dt><dd>{program.active ? t("page.active") : t("page.inactiveHidden")}</dd></div>
          <div className="program-span"><dt>{t("page.authText")}</dt><dd className="profile-legal">{program.authorization_text ?? t("page.noText")}</dd></div>
        </dl>
      ) : (
        <form className="program-inline-form" onSubmit={(e) => { e.preventDefault(); guardar.mutate(); }}>
          {campo("name", t("page.internalName"))}
          {campo("customer_facing_name", t("page.nameCustomer"))}
          {campo("funder_name", t("page.funder"))}
          {campo("invoice_entity", t("page.invoice"))}
          {campo("logo_url", t("page.logo"))}
          <label className="billing-check"><input type="checkbox" checked={Boolean(form.active)}
            onChange={(e) => setForm({ ...form, active: e.target.checked })} /> {t("page.active")}</label>
          <div className="field program-span"><label htmlFor="pi-auth">{t("page.authText")}</label>
            <textarea id="pi-auth" value={form.authorization_text ?? ""} onChange={(e) => setForm({ ...form, authorization_text: e.target.value })} /></div>
          <div className="acta-actions program-span">
            <button type="button" className="acta-btn is-quiet" onClick={() => { setForm(program); setEditando(false); }}>{t("page.cancel")}</button>
            <button type="submit" className="acta-btn is-primary" disabled={guardar.isPending}>{t("page.save")}</button>
          </div>
        </form>
      )}
    </Section>
  );
}
