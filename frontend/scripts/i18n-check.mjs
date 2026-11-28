// Chequeo de i18n que corre con `npm run build` (plan docs/plan-ingles-espanol.md).
//  1. src/locales/en y src/locales/es tienen los mismos archivos y las mismas
//     claves, sin valores vacíos y con las mismas variables {{x}}.
//  2. En las carpetas que NO están en scripts/i18n-pending.json no queda texto
//     en español (tilde, ñ, ¿, ¡) fuera de comentarios: todo va con t().
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const src = path.join(root, "src");
const errors = [];

// ---- 1. Catálogos -------------------------------------------------------
function flatten(obj, prefix = "", out = {}) {
  for (const [k, v] of Object.entries(obj)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === "object") flatten(v, key, out);
    else out[key] = v;
  }
  return out;
}
const vars = (s) => [...String(s).matchAll(/\{\{\s*([\w.]+)\s*(?:,[^}]*)?\}\}/g)].map((m) => m[1]).sort().join(",");
const dir = (lang) => path.join(src, "locales", lang);
const filesOf = (lang) => (fs.existsSync(dir(lang)) ? fs.readdirSync(dir(lang)).filter((f) => f.endsWith(".json")).sort() : []);
const enFiles = filesOf("en");
const esFiles = filesOf("es");
for (const f of new Set([...enFiles, ...esFiles])) {
  if (!enFiles.includes(f)) { errors.push(`locales/en/${f} no existe (sí en es)`); continue; }
  if (!esFiles.includes(f)) { errors.push(`locales/es/${f} no existe (sí en en)`); continue; }
  const en = flatten(JSON.parse(fs.readFileSync(path.join(dir("en"), f), "utf8")));
  const es = flatten(JSON.parse(fs.readFileSync(path.join(dir("es"), f), "utf8")));
  for (const k of Object.keys(en)) if (!(k in es)) errors.push(`${f}: falta en es la clave ${k}`);
  for (const k of Object.keys(es)) if (!(k in en)) errors.push(`${f}: falta en en la clave ${k}`);
  for (const [lang, map] of [["en", en], ["es", es]]) {
    for (const [k, v] of Object.entries(map)) {
      if (typeof v !== "string" || v.trim() === "") errors.push(`${lang}/${f}: valor vacío en ${k}`);
    }
  }
  for (const k of Object.keys(en)) {
    if (k in es && vars(en[k]) !== vars(es[k])) errors.push(`${f}: variables distintas en ${k} ({{${vars(en[k])}}} vs {{${vars(es[k])}}})`);
  }
}

// ---- 2. Español fuera de t() en carpetas ya pasadas ---------------------
const pending = JSON.parse(fs.readFileSync(path.join(root, "scripts", "i18n-pending.json"), "utf8"));
const isPending = (rel) => pending.some((p) => rel === p || rel.startsWith(`${p}/`));
const SPANISH = /[áéíóúñÁÉÍÓÚÑ¿¡]/;

function stripComments(text) {
  // Sin \r: en Windows git deja los archivos con CRLF y `.*$` no pasaba del \r.
  return text.replace(/\r\n/g, "\n")
    .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " "))
    .split("\n")
    .map((line) => line.replace(/(^|[\s;,{}()])\/\/.*$/, "$1"))
    .join("\n");
}

function walk(d, out = []) {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) { if (e.name !== "locales") walk(p, out); }
    else if (/\.(ts|tsx)$/.test(e.name) && !e.name.endsWith(".d.ts")) out.push(p);
  }
  return out;
}

for (const file of walk(src)) {
  const rel = path.relative(src, file).split(path.sep).join("/");
  if (isPending(rel)) continue;
  stripComments(fs.readFileSync(file, "utf8")).split("\n").forEach((line, i) => {
    if (SPANISH.test(line)) errors.push(`src/${rel}:${i + 1}: texto en español fuera de t(): ${line.trim().slice(0, 90)}`);
  });
}

if (errors.length) {
  console.error(`\ni18n-check: ${errors.length} problema(s)\n` + errors.map((e) => `  - ${e}`).join("\n") + "\n");
  process.exit(1);
}
console.log(`i18n-check: OK (${enFiles.length} catálogos, ${pending.length} carpetas pendientes)`);
