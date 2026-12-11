import { useState } from "react";
import { useTranslation } from "react-i18next";
import { FileDrop, HEIC_ACCEPT } from "@/components/FileDrop";
import { formatDateTime } from "@/lib/format";

import type { Evaluation, EvaluatedField } from "@/types/programs";

type Answers = Record<string, unknown>;

/**
 * Dibuja cualquier paso del formulario de un programa a partir de lo que
 * devuelve el motor (`engine.evaluate`): solo los campos visibles, con su
 * error y lo que falta. Una sola pantalla para los 18 tipos de campo, sin
 * programar un formulario por paso (módulo 1 vista previa, módulo 2 vendedor).
 *
 * `mediaPlaceholder`: en la vista previa, fotos, documentos, videos y firma se
 * muestran como el control que verá el vendedor, sin subir nada.
 */
export interface MediaSupport {
  /** Sube el archivo del campo y devuelve su id (lo que se guarda como respuesta). */
  upload: (fieldKey: string, file: File) => Promise<string>;
  /** Nombre visible de un archivo ya subido. */
  fileName: (fileId: string) => string | undefined;
  /** Abre el archivo (para revisarlo antes de enviar). */
  open?: (fileId: string) => void;
  /** Archivos ya importados desde CompanyCam que se pueden reutilizar. */
  importedFiles?: { id: string; kind: "photo" | "document"; original_filename: string | null; label: string | null; mime_type: string | null }[];
  attachImported?: (fileId: string, fieldKey: string) => Promise<string>;
  /** Borra un archivo ya subido (campos con varias fotos). */
  remove?: (fileId: string, fieldKey: string) => Promise<void>;
}

export function FormRenderer({ evaluation, answers, onChange, stepCode, mediaPlaceholder = false, media,
  showMissing = false, disabled = false }: {
  evaluation: Evaluation;
  answers: Answers;
  onChange: (key: string, value: unknown) => void;
  stepCode?: string;
  mediaPlaceholder?: boolean;
  media?: MediaSupport;
  showMissing?: boolean;
  disabled?: boolean;
}) {
  const { t } = useTranslation("programs");
  const pasos = stepCode ? evaluation.steps.filter((s) => s.code === stepCode) : evaluation.steps;
  return (
    <div className="form-renderer">
      {pasos.map((paso) => (
        paso.fields.length === 0 && (paso as { hideIfEmpty?: boolean }).hideIfEmpty ? null :
        <fieldset key={paso.code} className="form-step">
          <legend>{paso.title}</legend>
          {paso.fields.length === 0 && <p className="acta-empty">{t("renderer.nothingHere")}</p>}
          {paso.fields.map((f) => (
            <FieldControl key={f.key} field={f} value={answers[f.key]} onChange={(v) => onChange(f.key, v)}
              mediaPlaceholder={mediaPlaceholder} showMissing={showMissing} media={media} disabled={disabled} />
          ))}
        </fieldset>
      ))}
    </div>
  );
}

// Texto del botón de cada adjunto: `programs:renderer.media.<tipo>`.

function FieldControl({ field: f, value, onChange, mediaPlaceholder, showMissing, media, disabled }: {
  field: EvaluatedField; value: unknown; onChange: (v: unknown) => void; mediaPlaceholder: boolean; showMissing: boolean;
  media?: MediaSupport; disabled: boolean;
}) {
  const { t } = useTranslation("programs");
  const id = `f-${f.key}`;
  const obligatorio = f.requirement !== "optional";
  const etiqueta = (
    <label htmlFor={id} className="form-label">
      {f.label}
      {obligatorio && <span className="form-req" aria-label={t("renderer.required")}> *</span>}
      {f.internal && <span className="form-tag">{t("renderer.internal")}</span>}
      {f.sensitive && <span className="form-tag is-sensitive">{t("renderer.sensitive")}</span>}
    </label>
  );
  const ayuda = f.help && <small className="form-help">{f.help}</small>;
  const error = f.error && <small className="form-error-text" role="alert">{f.error}</small>;
  const opciones = f.options ?? [];
  const texto = (value as string | number | undefined) ?? "";

  let control: JSX.Element;
  switch (f.type) {
    case "textarea":
      control = <textarea id={id} value={String(texto)} onChange={(e) => onChange(e.target.value)} />;
      break;
    case "integer":
    case "decimal": {
      // Texto con teclado numérico y no `type="number"`: ese deja escribir «e»,
      // «+» y «-» (notación científica) y cualquier tamaño. Aquí solo entran
      // dígitos (y un punto en decimales, un «-» si el mínimo es negativo) y no
      // se puede pasar del máximo configurado; el mínimo lo avisa la validación.
      const reglas = f.validation ?? {};
      const max = typeof reglas.max === "number" ? reglas.max : null;
      const negativo = typeof reglas.min === "number" && reglas.min < 0;
      const patron = f.type === "integer" ? (negativo ? /^-?\d*$/ : /^\d*$/) : (negativo ? /^-?\d*\.?\d*$/ : /^\d*\.?\d*$/);
      control = <input id={id} type="text" inputMode={f.type === "integer" ? "numeric" : "decimal"} value={String(texto)}
        onChange={(e) => {
          const v = e.target.value.trim();
          if (!patron.test(v)) return;
          if (v === "" || v === "-" || v.endsWith(".")) { onChange(v === "" ? "" : v); return; }
          const n = Number(v);
          if (max !== null && n > max) return;
          onChange(n);
        }} />;
      break;
    }
    case "phone":
      control = <input id={id} type="tel" inputMode="tel" autoComplete="tel" value={String(texto)} onChange={(e) => onChange(e.target.value)} />;
      break;
    case "email":
      control = <input id={id} type="email" inputMode="email" autoComplete="email" value={String(texto)} onChange={(e) => onChange(e.target.value)} />;
      break;
    case "date":
    case "time":
      control = <input id={id} type={f.type} value={String(texto)} onChange={(e) => onChange(e.target.value)} />;
      break;
    case "yes_no":
    case "single_select": {
      const lista = f.type === "yes_no" ? [{ value: "yes", label: t("renderer.yes") }, { value: "no", label: t("renderer.no") }] : opciones;
      control = lista.length <= 4 ? (
        <div className="form-choices" role="radiogroup" aria-labelledby={id}>
          {lista.map((o) => (
            <label key={o.value} className={`form-choice${value === o.value ? " is-on" : ""}`}>
              <input type="radio" name={id} checked={value === o.value} onChange={() => onChange(o.value)} />
              {o.label}
            </label>
          ))}
        </div>
      ) : (
        <select id={id} value={String(texto)} onChange={(e) => onChange(e.target.value)}>
          <option value="">{t("renderer.choose")}</option>
          {lista.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
      );
      break;
    }
    case "multi_select": {
      const elegidos = Array.isArray(value) ? (value as string[]) : [];
      control = (
        <div className="form-choices is-multi" id={id}>
          {opciones.map((o) => {
            const on = elegidos.includes(o.value);
            return (
              <label key={o.value} className={`form-choice${on ? " is-on" : ""}`}>
                <input type="checkbox" checked={on}
                  onChange={() => onChange(on ? elegidos.filter((v) => v !== o.value) : [...elegidos, o.value])} />
                {o.label}
              </label>
            );
          })}
        </div>
      );
      break;
    }
    case "terms_checkbox":
      control = (
        <label className={`form-choice is-terms${value === true ? " is-on" : ""}`}>
          <input id={id} type="checkbox" checked={value === true} onChange={(e) => onChange(e.target.checked)} />
          {t("renderer.accept")}
        </label>
      );
      break;
    case "signature":
      control = !mediaPlaceholder ? (
        <p className="form-system">{value ? t("renderer.signed") : t("renderer.signHint")}</p>
      ) : (
        <button type="button" id={id} className={`form-media${value ? " is-on" : ""}`} onClick={() => onChange(value ? "" : "(simulado)")}>
          {value ? t("renderer.ready") : t("renderer.media.signature")}<small>{value ? t("renderer.tapToRemove") : t("renderer.previewOnly")}</small>
        </button>
      );
      break;
    case "photo":
    case "document":
    case "video":
      if (media && !mediaPlaceholder) {
        control = <MediaInput id={id} type={f.type} value={value as string | string[] | undefined} media={media}
          fieldKey={f.key} multiple={Boolean(f.multiple)} maxFiles={f.max_files ?? 10}
          disabled={disabled} onChange={onChange} />;
        break;
      }
      control = (
        <button type="button" id={id} className={`form-media${value ? " is-on" : ""}`}
          onClick={() => mediaPlaceholder && onChange(value ? "" : "(simulado)")}>
          {value ? t("renderer.ready") : t(`renderer.media.${f.type}`)}
          {mediaPlaceholder && <small>{value ? t("renderer.tapToRemove") : t("renderer.previewOnly")}</small>}
        </button>
      );
      break;
    case "system_datetime":
    case "system_user":
    case "info":
      control = <p className="form-system">{f.type === "system_datetime" && value
        ? formatDateTime(String(value))
        : f.type === "system_user" ? t("renderer.fillUser") : f.type === "system_datetime" ? t("renderer.fillOnSign") : f.help}</p>;
      break;
    default:
      control = <input id={id} type="text" value={String(texto)} onChange={(e) => onChange(e.target.value)} />;
  }

  return (
    <div className={`form-field${f.error ? " has-error" : ""}${showMissing && f.missing ? " is-missing" : ""}`}
      aria-disabled={disabled || undefined}>
      {etiqueta}
      {control}
      {ayuda}
      {error}
    </div>
  );
}


const ACCEPT = { photo: `image/*,${HEIC_ACCEPT}`, document: `image/*,${HEIC_ACCEPT},application/pdf`, video: "video/*" } as const;

/** Foto, documento o video: abre la cámara del teléfono (o el selector) y
 * sube el archivo en el momento; la respuesta guarda su id. */
function MediaInput({ id, type, value, media, fieldKey, multiple = false, maxFiles = 10, disabled, onChange }: {
  id: string; type: "photo" | "document" | "video"; value: string | string[] | undefined; media: MediaSupport;
  fieldKey: string; multiple?: boolean; maxFiles?: number; disabled: boolean; onChange: (v: unknown) => void;
}) {
  const { t } = useTranslation("programs");
  const [subiendo, setSubiendo] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const lista = multiple ? (Array.isArray(value) ? value : value ? [value] : []) : [];
  const unico = multiple ? undefined : (value as string | undefined);
  const nombre = unico ? media.fileName(unico) : undefined;
  // Con varias fotos la respuesta es la lista completa: se concatena el id nuevo.
  const guardarId = (nuevo: string) => onChange(multiple ? [...lista, nuevo] : nuevo);
  const quitar = async (fileId: string) => {
    setError(null);
    try {
      await media.remove?.(fileId, fieldKey);
      onChange(lista.filter((x) => x !== fileId));
    } catch (e) {
      setError((e as { response?: { data?: { detail?: string } } })?.response?.data?.detail ?? t("renderer.uploadFailed"));
    }
  };
  const elegir = async (file: File | undefined) => {
    if (!file) return;
    setSubiendo(true);
    setError(null);
    try {
      guardarId(await media.upload(fieldKey, file));
    } catch (e) {
      const detail = (e as { response?: { data?: { detail?: string } } })?.response?.data?.detail;
      setError(detail ?? t("renderer.uploadFailed"));
    } finally {
      setSubiendo(false);
    }
  };
  const importados = (media.importedFiles ?? []).filter((f) =>
    type === "photo" ? f.kind === "photo" && (f.mime_type ?? "").startsWith("image/")
      : type === "document" && (f.kind === "document" || (f.mime_type ?? "").startsWith("image/")));
  const usarImportado = async (fileId: string) => {
    if (!fileId || !media.attachImported) return;
    setSubiendo(true);
    setError(null);
    try { guardarId(await media.attachImported(fileId, fieldKey)); }
    catch (e) { setError((e as { response?: { data?: { detail?: string } } })?.response?.data?.detail ?? t("renderer.importFailed")); }
    finally { setSubiendo(false); }
  };
  if (multiple) {
    const lleno = lista.length >= maxFiles;
    return (
      <div className="form-media-wrap">
        {lista.length > 0 && <small>{t("renderer.media.photoCount", { n: lista.length })}</small>}
        {lista.map((fileId) => (
          <div key={fileId} className="form-media is-on">
            <span>✓ {media.fileName(fileId) ?? t("renderer.fileReady")}</span>
            {media.open && <button type="button" className="acta-btn is-quiet" onClick={() => media.open!(fileId)}>{t("renderer.view")}</button>}
            {media.remove && !disabled && <button type="button" className="acta-btn is-quiet" onClick={() => quitar(fileId)}>{t("renderer.media.remove")}</button>}
          </div>
        ))}
        {!lleno && (
          <FileDrop id={id} className={`form-media${disabled ? " is-disabled" : ""}`} draggingClassName="is-dragging"
            accept={ACCEPT[type]} disabled={disabled || subiendo} capture={type === "photo" ? "environment" : undefined}
            onFile={elegir}>
            {subiendo ? t("renderer.uploading") : lista.length > 0 ? t("renderer.media.addAnother") : t(`renderer.media.${type}`)}
            <small>{t("renderer.dropHere")}</small>
          </FileDrop>
        )}
        {!lleno && importados.length > 0 && media.attachImported && (
          <select className="form-imported-file" disabled={disabled || subiendo}
            aria-label={t("renderer.importFromCompanycam")} defaultValue=""
            onChange={(e) => { usarImportado(e.target.value); e.target.value = ""; }}>
            <option value="">{t("renderer.importFromCompanycam")}</option>
            {importados.map((f) => <option key={f.id} value={f.id}>{f.label ?? f.original_filename ?? t("renderer.fileReady")}</option>)}
          </select>
        )}
        {error && <small className="form-error-text" role="alert">{error}</small>}
      </div>
    );
  }
  return (
    <div className="form-media-wrap">
      <FileDrop id={id} className={`form-media${unico ? " is-on" : ""}${disabled ? " is-disabled" : ""}`}
        draggingClassName="is-dragging" accept={ACCEPT[type]} disabled={disabled || subiendo}
        capture={type === "photo" ? "environment" : undefined} onFile={elegir}>
        {subiendo ? t("renderer.uploading") : unico ? `✓ ${nombre ?? t("renderer.fileReady")}` : t(`renderer.media.${type}`)}
        <small>{unico ? t("renderer.tapToReplace") : t("renderer.dropHere")}</small>
      </FileDrop>
      {!unico && importados.length > 0 && media.attachImported && (
        <select className="form-imported-file" disabled={disabled || subiendo}
          aria-label={t("renderer.importFromCompanycam")} defaultValue=""
          onChange={(e) => { usarImportado(e.target.value); e.target.value = ""; }}>
          <option value="">{t("renderer.importFromCompanycam")}</option>
          {importados.map((f) => <option key={f.id} value={f.id}>{f.label ?? f.original_filename ?? t("renderer.fileReady")}</option>)}
        </select>
      )}
      {unico && media.open && <button type="button" className="acta-btn is-quiet" onClick={() => media.open!(unico)}>{t("renderer.view")}</button>}
      {error && <small className="form-error-text" role="alert">{error}</small>}
    </div>
  );
}
