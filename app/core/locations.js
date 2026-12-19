import { _t } from "../i18n/i18n.js?v=1";
/* SkanR — quels commentaires sont des emplacements. Partagé par l'appli (app.js) et le site sur ordinateur (pc/binders.js).

   Les commentaires restent libres : rien n'est réécrit. On lit seulement leur début comme « code » + page (+ case) :
     « CM1-040 », « CM1-40 », « CM1 40 » → code CM1, page 40 ;  « A-12-3 abîmé » → A, page 12, case 3 ;  « Classeur Y » → Classeur Y.
   Un commentaire est :
     - un emplacement DÉFINI s'il commence par le code (ou le nom) d'un emplacement du compte (table locations, colonne comment) ;
     - un emplacement POSSIBLE si son code revient avec au moins deux pages différentes dans la collection, ou si l'utilisateur
       l'a marqué « emplacement » ; jamais s'il l'a marqué « pas un emplacement » ;
     - sinon une simple note.
   Choix de l'utilisateur : { on: [codes], off: [codes], fmt: { sep, slot } }, gardés sur le compte (user_metadata.loc_choices).
   fmt : comment il écrit ses emplacements, pour les lire et pour écrire ceux des prochains ajouts :
     sep « - » → A-12 ; « » (collé) → A12 (le code est alors fait de lettres seulement) ; slot : une case après la page (A-12-3). */
const RE = /^\s*(classeur\s+[a-z0-9]+|[a-z]+(?:\.[a-z]+)*\d*)(?:\s*[-_./ ]\s*0*(\d{1,4})\b(?!\s*%)(?:\s*[-_./ ]\s*0*(\d{1,3})\b)?)?/i;
const RE_GLUED = /^\s*([a-z]+(?:\.[a-z]+)*)0*(\d{1,4})\b(?:\s*[-_./ ]\s*0*(\d{1,3})\b)?/i;
export const nat = new Intl.Collator("fr", { numeric: true, sensitivity: "base" });

export const FORMATS = [
  { id: "dash", sep: "-", slot: false, ex: "A-12", txt: _t("core.codeTiretPage") },
  { id: "space", sep: " ", slot: false, ex: "A 12", txt: _t("core.codeEspacePage") },
  { id: "glued", sep: "", slot: false, ex: "A12", txt: _t("core.lettresDuCodeColleesLa") },
  { id: "slot", sep: "-", slot: true, ex: "A-12-3", txt: _t("core.codePageCase") }];
const SEPS = ["-", " ", ".", "/", "_", ""];
export const cleanFmt = (f) => ({ sep: SEPS.includes(f?.sep) ? f.sep : "-", slot: !!f?.slot });
export const fmtId = (f) => { f = cleanFmt(f); return FORMATS.find((x) => x.sep === f.sep && x.slot === f.slot)?.id || "custom"; };

/** format déduit d'un exemple tapé par l'utilisateur (« B 7 », « CM3.040.2 », « K12 ») ; null s'il n'y a pas de numéro de page */
export function fmtFromExample(ex) {
  const m = /^\s*([a-z]+(?:\.[a-z]+)*\d*?)(\s*[-_./ ]\s*|)0*(\d{1,4})(?:\s*[-_./ ]\s*0*(\d{1,3}))?\s*$/i.exec(ex || "");
  if (!m) return null;
  const sep = m[2] ? (m[2].trim() || " ") : "";
  return { sep, slot: m[4] != null };
}
/** emplacement écrit dans le format de l'utilisateur : (« A », 12, 3) → « A-12-3 » */
export function formatLoc(code, page, slot, fmt) {
  const f = cleanFmt(fmt); let s = String(code || "").trim();
  const has = (v) => v != null && v !== "";
  if (has(page)) { s += f.sep + page; if (f.slot && has(slot)) s += (f.sep || "-") + slot; }
  return s;
}

/** { key (majuscules), label (écrit comme dans le commentaire), page, slot (nombres ou null) } ou null */
export function parseComment(c, fmt) {
  if (fmt && fmt.sep === "") { const g = RE_GLUED.exec(c || ""); if (g) return { key: g[1].toUpperCase(), label: g[1], page: +g[2], slot: g[3] ? +g[3] : null }; }
  const m = RE.exec(c || ""); if (!m) return null;
  const label = m[1].replace(/\s+/g, " ");
  return { key: label.toUpperCase(), label, page: m[2] ? +m[2] : null, slot: m[3] ? +m[3] : null };
}

/** codes possibles d'après toutes les lignes : key → { key, label (écriture la plus fréquente), n (cartes), pages (Set), loose } */
export function commentStats(rows, fmt) {
  const m = new Map(), labels = new Map();
  for (const it of rows || []) {
    const p = parseComment(it.comment, fmt); if (!p) continue;
    let e = m.get(p.key); if (!e) m.set(p.key, e = { key: p.key, label: p.label, n: 0, pages: new Set(), loose: 0 });
    const lc = labels.get(p.key) || new Map(); lc.set(p.label, (lc.get(p.label) || 0) + 1); labels.set(p.key, lc);
    const q = +it.qty || 1; e.n += q; if (p.page != null) e.pages.add(p.page); else e.loose += q;
  }
  for (const [k, lc] of labels) m.get(k).label = [...lc].sort((a, b) => b[1] - a[1])[0][0];
  return m;
}

/** emplacements du compte par code et par nom (majuscules) */
export function locIndex(locs) {
  const m = new Map();
  for (const l of locs || []) {
    if (l.deleted) continue;
    const code = String(l.comment || "").trim().toUpperCase(), name = String(l.name || "").trim().toUpperCase();
    if (code && !m.has(code)) m.set(code, l);
    if (name && !m.has(name)) m.set(name, l);
  }
  return m;
}

export const cleanChoices = (c) => ({ on: [...new Set((c?.on || []).map((x) => String(x).toUpperCase()))], off: [...new Set((c?.off || []).map((x) => String(x).toUpperCase()))], fmt: cleanFmt(c?.fmt) });
const DEFAULT_PAGES = 2;
/** ce code est-il un emplacement possible (sans compter les emplacements définis) ? */
export function isPotential(key, stats, choices) {
  if (choices?.off?.includes(key)) return false;
  if (choices?.on?.includes(key)) return true;
  return (stats?.get(key)?.pages.size || 0) >= DEFAULT_PAGES;
}
/** lecture d'un commentaire : { type: "defined", loc, key, page, slot } | { type: "potential", key, label, page, slot } | null (note) */
export function readLocation(comment, { index, stats, choices } = {}) {
  const p = parseComment(comment, choices?.fmt); if (!p) return null;
  const loc = index?.get(p.key);
  if (loc) return { type: "defined", loc, key: p.key, page: p.page, slot: p.slot };
  if (isPotential(p.key, stats, choices)) return { type: "potential", key: p.key, label: stats?.get(p.key)?.label || p.label, page: p.page, slot: p.slot };
  return null;
}
/** emplacements possibles pas encore définis, du plus rempli au moins rempli ; off : ceux marqués « pas un emplacement » */
export function potentialList(stats, index, choices) {
  const all = [...stats.values()].filter((e) => !index.has(e.key));
  return {
    on: all.filter((e) => isPotential(e.key, stats, choices)).sort((a, b) => b.n - a.n || nat.compare(a.label, b.label)),
    off: all.filter((e) => choices?.off?.includes(e.key)).sort((a, b) => nat.compare(a.label, b.label)),
  };
}
