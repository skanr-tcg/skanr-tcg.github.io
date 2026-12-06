/* SkanR sur ordinateur — quels commentaires sont des classeurs.
   Chaque commentaire est lu comme « classeur » + page éventuelle :
     « CM1-040 », « CM1-40 », « CM1 40 » → classeur CM1, page 40 ;  « CMB-15 AMERICAN » → CMB, page 15 ;
     « Dark », « Dark - AMERICAN » → classeur Dark, sans page ;  « M.A - vert » → M.A ;  « Classeur Y » → Classeur Y.
   L'utilisateur choisit lesquels sont des classeurs (vue Classeur de la collection) ; par défaut, ceux qui ont
   au moins deux numéros de page. Choix gardé dans ce navigateur (localStorage pc-binders). */
import { S } from "./store.js";

const RE = /^\s*(classeur\s+[a-z0-9]+|[a-z]+(?:\.[a-z]+)*\d*)(?:\s*[-_./ ]\s*0*(\d{1,4})\b(?!\s*%))?/i;
export const nat = new Intl.Collator("fr", { numeric: true, sensitivity: "base" });

/** { key (majuscules), label (écrit comme dans le commentaire), page (nombre ou null) } ou null */
export function parseComment(c) {
  const m = RE.exec(c || ""); if (!m) return null;
  const label = m[1].replace(/\s+/g, " ");
  return { key: label.toUpperCase(), label, page: m[2] ? +m[2] : null };
}

let ST = null, STn = -1;
/** classeurs possibles d'après toute la collection : key → { label, n (cartes), pages (Set), loose (cartes sans page) } */
export function binderStats() {
  if (ST && STn === S.items.length && ST._v === S.items) return ST;
  const m = new Map(), labels = new Map();
  for (const it of S.items) {
    const p = parseComment(it.comment); if (!p) continue;
    let e = m.get(p.key); if (!e) m.set(p.key, e = { key: p.key, label: p.label, n: 0, pages: new Set(), loose: 0 });
    const lc = labels.get(p.key) || new Map(); lc.set(p.label, (lc.get(p.label) || 0) + 1); labels.set(p.key, lc);
    e.n += it.qty; if (p.page != null) e.pages.add(p.page); else e.loose += it.qty;
  }
  for (const [k, lc] of labels) m.get(k).label = [...lc].sort((a, b) => b[1] - a[1])[0][0];   // l'écriture la plus fréquente
  ST = m; ST._v = S.items; STn = S.items.length; return m;
}
export const refreshBinders = () => { ST = null; };

const load = () => { try { const o = JSON.parse(localStorage.getItem("pc-binders") || "{}"); return { on: new Set(o.on || []), off: new Set(o.off || []) }; } catch { return { on: new Set(), off: new Set() }; } };
let CH = load();
const save = () => localStorage.setItem("pc-binders", JSON.stringify({ on: [...CH.on], off: [...CH.off] }));
export const isDefaultBinder = (key) => (binderStats().get(key)?.pages.size || 0) >= 2;
export const isBinder = (key) => CH.on.has(key) ? true : CH.off.has(key) ? false : isDefaultBinder(key);
export function setBinder(key, on) { CH.on.delete(key); CH.off.delete(key); if (on !== isDefaultBinder(key)) (on ? CH.on : CH.off).add(key); save(); }
export function setAllBinders(on) { for (const k of binderStats().keys()) setBinder(k, on); }
export function resetBinders() { CH = { on: new Set(), off: new Set() }; save(); }
export const chosenBinders = () => [...binderStats().values()].filter((e) => isBinder(e.key)).sort((a, b) => nat.compare(a.label, b.label));

/** classeur et page d'un commentaire, seulement si ce commentaire est choisi comme classeur */
export function binderPage(comment) { const p = parseComment(comment); return p && isBinder(p.key) ? { binder: p.key, label: binderStats().get(p.key)?.label || p.label, page: p.page } : null; }
