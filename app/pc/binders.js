/* SkanR sur ordinateur — quels commentaires sont des classeurs.
   Chaque commentaire est lu comme « classeur » + page éventuelle :
     « CM1-040 », « CM1-40 », « CM1 40 » → classeur CM1, page 40 ;  « CMB-15 AMERICAN » → CMB, page 15 ;
     « Dark », « Dark - AMERICAN » → classeur Dark, sans page ;  « M.A - vert » → M.A ;  « Classeur Y » → Classeur Y.
   L'utilisateur choisit lesquels sont des classeurs (vue Classeur de la collection) ; par défaut, ceux qui ont
   au moins deux numéros de page, et ceux dont le code est celui d'un emplacement du compte. Choix gardé sur le compte. */
import { S, sb } from "./store.js";
// même lecture des commentaires que l'appli (core/locations.js) : emplacements définis (code d'un emplacement du compte),
// emplacements possibles (code revenant avec au moins deux pages) ; choix de l'utilisateur gardés sur le compte (user_metadata.loc_choices)
import { parseComment as parseLoc, locIndex, cleanChoices, nat as natLoc } from "../core/locations.js";

export const nat = natLoc;
/** { key (majuscules), label (écrit comme dans le commentaire), page (nombre ou null) } ou null */
export const parseComment = (c) => parseLoc(c, choices().fmt);   // dans le format choisi (Réglages › Emplacements de l'appli)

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

/* choix « classeur / pas classeur » : sur le compte (comme l'appli) ; les anciens choix de ce navigateur (localStorage pc-binders)
   y sont repris une fois, tant que le compte n'en a pas */
const local = () => { try { const o = JSON.parse(localStorage.getItem("pc-binders") || "{}"); return cleanChoices(o); } catch { return cleanChoices({}); } };
function choices() {
  const acc = S.user?.user_metadata?.loc_choices;
  if (acc) return cleanChoices(acc);
  const l = local(); if (S.user && (l.on.length || l.off.length)) store(l);
  return l;
}
let saveT;
function store(ch) {
  ch = cleanChoices(ch);
  if (S.user) S.user = { ...S.user, user_metadata: { ...(S.user.user_metadata || {}), loc_choices: ch } };
  localStorage.setItem("pc-binders", JSON.stringify(ch));
  clearTimeout(saveT); saveT = setTimeout(() => { if (S.user) sb.auth.updateUser({ data: { loc_choices: ch } }).then(({ error }) => { if (error) console.warn(error); }); }, 400);
}
let IDX = null, IDXv = null;
const defined = (key) => { if (IDXv !== S.locations) { IDX = locIndex(S.locations); IDXv = S.locations; } return IDX.has(key); };
export const isDefaultBinder = (key) => defined(key) || (binderStats().get(key)?.pages.size || 0) >= 2;
export const isBinder = (key) => { if (defined(key)) return true; const c = choices(); return c.on.includes(key) ? true : c.off.includes(key) ? false : isDefaultBinder(key); };
export function setBinder(key, on) {
  const c = choices(), d = isDefaultBinder(key);
  c.on = c.on.filter((k) => k !== key); c.off = c.off.filter((k) => k !== key);
  if (on !== d) (on ? c.on : c.off).push(key);
  store(c);
}
export function setAllBinders(on) { for (const k of binderStats().keys()) setBinder(k, on); }
export function resetBinders() { store({ on: [], off: [] }); }
export const chosenBinders = () => [...binderStats().values()].filter((e) => isBinder(e.key)).sort((a, b) => nat.compare(a.label, b.label));

/** classeur et page d'un commentaire, seulement si ce commentaire est choisi comme classeur */
export function binderPage(comment) { const p = parseComment(comment); return p && isBinder(p.key) ? { binder: p.key, label: binderStats().get(p.key)?.label || p.label, page: p.page } : null; }
