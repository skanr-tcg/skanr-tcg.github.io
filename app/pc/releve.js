/* SkanR sur ordinateur — relève des commandes Cardmarket, faite par l'extension BetterCardMarket (releve.js) et gardée
   par son programme local (127.0.0.1:8790, /api/releve). Le site la lit, montre les commandes payées à expédier, et note
   tout seul les cartes vendues dans la collection.
   Une ligne de commande = « numéro de commande # produit # rang » (extra.cm_order) : traitée une seule fois, même si la
   relève est relue cent fois. Seules les correspondances sûres (produit, langue, état) sont notées sans demander. */
import { esc, S, SALE, patch, insertRows, changed, toast, isLoading, sb } from "./store.js";
import { cmIdOf } from "../core/csv.js";

const PORT = localStorage.getItem("pc-releve-port") || 8790;   // autre port : tests
const LANG = { Français: "French", French: "French", Anglais: "English", English: "English", Allemand: "German", German: "German", Italien: "Italian", Italian: "Italian",
  Espagnol: "Spanish", Spanish: "Spanish", Portugais: "Portuguese", Portuguese: "Portuguese", Japonais: "Japanese", Japanese: "Japanese", Coréen: "Korean", Korean: "Korean" };
export const PAID_URL = "https://www.cardmarket.com/fr/YuGiOh/Orders/Sales/Paid/Articles?presale=0";

/* section de l'export → jeu (null : accessoires, tapis… jamais dans la collection) */
const sectionGame = (h) => /yu-?gi/i.test(h) ? "ygo" : /pok/i.test(h) ? "pk" : /one ?piece/i.test(h) ? "op" : /riftbound/i.test(h) ? "rb" : /magic/i.test(h) ? "mg" : /naruto/i.test(h) ? "nm" : null;
function readCsv(text) {   // « ; », guillemets doublés (format de l'export Cardmarket)
  const rows = []; let row = [], cell = "", q = false;
  for (let i = 0; i < text.length; i++) { const c = text[i];
    if (q) { if (c !== '"') cell += c; else if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; }
    else if (c === '"' && cell === "") q = true; else if (c === ";") { row.push(cell); cell = ""; }
    else if (c === "\n") { row.push(cell.replace(/\r$/, "")); rows.push(row); row = []; cell = ""; } else cell += c; }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows;
}
/** lignes de commande de la relève : { key, orderId, game, pid, qty, name, set, price, comment, cond, lang, first } */
export function lines(rel) {
  const out = [];
  // l'export Cardmarket couvre tous les jeux, une section par famille (« Yugioh Cartes », « Tapis de jeu »…) : le jeu vient
  // de l'en-tête de la section ; un même export relevé plusieurs fois n'est lu qu'une fois
  for (const text of new Set(Object.values(rel?.jeux || {}).map((t) => t.replace(/^﻿/, "").trim()))) {
    let ok = false, game = null; const seen = {};
    for (const r of readCsv(text)) {
      if (r[1] === "Product ID") { ok = r[12] === "Order ID"; game = sectionGame(r[0]); continue; }
      if (!ok || r.length < 13 || !(+r[2] > 0)) continue;
      const [pos, pid, qty, name, loc, set, price, comment, cond, rarity, cn, lang, orderId] = r;   // pos : place de la commande dans l'onglet « Payées »
      const k = `${orderId}#${pid}`; seen[k] = (seen[k] || 0) + 1;
      const clean = (x) => String(x || "").replace(/\s*\(V\.\d+[^)]*\)\s*$/, "").trim();
      out.push({ key: `${k}#${seen[k]}`, orderId, pos: +pos || 0, game, pid: +pid, qty: +qty, name: clean(name) || clean(loc), nameOther: clean(loc), version: (String(name).match(/\((V\.\d+)[^)]*\)/) || [])[1] || "", cn: cn === "-" ? "" : cn, set, price: parseFloat(String(price).replace(",", ".")) || null,
        comment: (comment || "").trim(), cond: cond === "Sealed" ? null : cond, lang: LANG[lang] || lang, rarity, first: r[14] === "true" });
    }
  }
  return out;
}

let REL = null, RELt = 0, ERR = "";
/** dernière relève du programme local (gardée 30 s) ; null si le programme local ne répond pas */
export async function fetchReleve(force) {
  if (!force && Date.now() - RELt < 30000) return REL;
  try {
    const r = await fetch(`http://127.0.0.1:${PORT}/api/releve`, { headers: { "X-SkanR": "1" }, cache: "no-store", signal: AbortSignal.timeout(2500) });
    if (!r.ok) throw new Error("refus " + r.status);
    REL = await r.json(); ERR = "";
  } catch (e) { REL = null; ERR = /refus 403/.test(e.message) ? "Le programme local refuse le site (mets à jour BetterCardMarket)." : "Programme local SkanR injoignable : extension SkanR pas installée, ou programme éteint (ouvre une page Cardmarket)."; }
  RELt = Date.now(); return REL;
}
export const releveError = () => ERR;

/* une ligne vendue → l'exemplaire de la collection : même produit Cardmarket, puis langue, état, commentaire */
function candidates(l) {
  return S.items.filter((i) => i.game === l.game && i.status !== "vendu" && i.qty > 0 && +cmIdOf(i) === l.pid)
    .map((i) => ({ i, s: (i.lang === l.lang ? 4 : 0) + (i.condition === l.cond ? 2 : 0) + (l.comment && i.comment === l.comment ? 1 : 0) + (i.status === "cm" ? 0.5 : SALE.includes(i.status) ? 0.2 : 0) }))
    .sort((a, b) => b.s - a.s);
}
/** état de la relève : commandes à expédier, lignes déjà notées, sûres (à noter), à vérifier, introuvables */
export function analyse(rel = REL) {
  const ls = lines(rel), done = new Set(S.items.flatMap((i) => i.extra?.cm_order ? [].concat(i.extra.cm_order) : []));
  const res = { at: rel?.at, orders: new Map(), done: [], sure: [], doubt: [], none: [] }, used = new Map();   // exemplaires déjà pris par une autre ligne
  for (const l of ls) {
    if (!res.orders.has(l.orderId)) res.orders.set(l.orderId, []); res.orders.get(l.orderId).push(l);
    if (done.has(l.key)) { res.done.push(l); continue; }
    const c = candidates(l).filter(({ i }) => i.qty - (used.get(i.id) || 0) >= 1);
    if (!c.length) res.none.push(l);
    else if (c[0].s >= 6 && c[0].i.qty - (used.get(c[0].i.id) || 0) >= l.qty) { res.sure.push([l, c[0].i]); used.set(c[0].i.id, (used.get(c[0].i.id) || 0) + l.qty); }
    else res.doubt.push([l, c]);
  }
  return res;
}
/** note les ventes sûres (ou celle choisie à la main) : statut vendue, prix, date, commande ; une partie seulement : la ligne est coupée */
export async function applySales(pairs) {
  let n = 0;
  for (const [l, it0] of pairs) {
    // revérifié juste avant d'écrire : ligne pas déjà notée, exemplaire tel qu'il est maintenant dans la collection
    if (S.items.some((i) => [].concat(i.extra?.cm_order || []).includes(l.key))) continue;
    const it = S.items.find((i) => i.id === it0?.id);
    if (!it || it.status === "vendu" || it.qty < 1) continue;
    const ch = { status: "vendu", sold_price: l.price, sold_at: new Date().toISOString(), extra: { ...(it.extra || {}), sold_on: "cm", cm_order: l.key, cm_order_id: l.orderId } };
    if (l.qty < it.qty) {
      // identifiant tiré de la ligne de commande : si un autre appareil l'a déjà notée, on ne recommence pas
      const nid = "cm-" + l.key.replace(/[^0-9A-Za-z]+/g, "-");
      const { data: there } = await sb.from("collection_items").select("id").eq("id", nid);
      if (there?.length) continue;
      const { id, created_at, updated_at, ...rest } = it;
      const [row] = await insertRows([{ ...rest, ...ch, id: nid, qty: l.qty }], { ignoreDuplicates: true });
      S.items.unshift(row); patch(it, { qty: it.qty - l.qty });
    } else patch(it, ch);
    n++;
  }
  if (n) changed();
  return n;
}
/** à l'ouverture de la page Ventes : note tout seul ce qui est sûr, une fois par relève */
let applying = null;
export function autoApply(force) {   // une seule à la fois, et jamais pendant un chargement (données pas encore à jour)
  if (applying) return applying;
  return (applying = doAutoApply(force).finally(() => { applying = null; }));
}
async function doAutoApply(force) {
  if (isLoading() || !S.items.length) return;
  const rel = await fetchReleve(force); if (!rel?.at) return;
  const a = analyse(rel); recordHors(a); if (!a.sure.length) return;
  try { const n = await applySales(a.sure); if (n) toast(`Relève Cardmarket : ${n} vente${n > 1 ? "s" : ""} notée${n > 1 ? "s" : ""} toute${n > 1 ? "s" : ""} seule${n > 1 ? "s" : ""} · <a class="lnk" href="#ventes" data-vt="bilan">Voir</a>`); }
  catch (e) { toast("Ventes non notées : " + esc(e.message || e)); }
}

/* « Relever maintenant » : demandé directement à l'extension (en arrière-plan, sans ouvrir Cardmarket).
   Son identifiant vient de la dernière relève ; celui de la version distribuée aux amis est connu d'avance. */
const KNOWN_EXT = ["jhnednophfgilmjcnbndbaakagdcdlol"];
export async function askExtension(rel = REL) {
  if (!window.chrome?.runtime?.sendMessage) return null;
  for (const id of [...new Set([rel?.ext, ...KNOWN_EXT].filter(Boolean))]) {
    const r = await new Promise((res) => { try { chrome.runtime.sendMessage(id, { type: "releve-demande" }, (x) => res(chrome.runtime.lastError ? null : x)); } catch { res(null); } });
    if (r) return r;
  }
  return null;
}

/* « Site ouvert » : tant qu'une page du site est ouverte (même en arrière-plan), elle le signale à l'extension toutes
   les 30 s. L'extension ne fait ses relèves automatiques que si ce signal a moins de 3 minutes : site fermé, plus de relève. */
let presId = null;
async function present() {
  if (!window.chrome?.runtime?.sendMessage) return;
  const ids = presId ? [presId] : [...new Set([REL?.ext, ...KNOWN_EXT].filter(Boolean))];
  for (const id of ids) {
    const ok = await new Promise((res) => { try { chrome.runtime.sendMessage(id, { type: "skanr-present" }, (x) => res(!chrome.runtime.lastError && !!x)); } catch { res(false); } });
    if (ok) { presId = id; localStorage.setItem("pc-releve-ext", id); return; }   // retenu aussi pour la page extension.html
  }
  presId = null;   // extension rechargée ou absente : on recherche au prochain tour
}
export const extensionFound = () => !!presId;   // l'extension SkanR répond (bandeau de l'Accueil)
export function startPresence() { present(); setInterval(present, 30000); }

/* ventes de la relève absentes de la collection (autre version, tapis, accessoires…) : comptées dans le bilan,
   « hors collection », sans créer de carte. Gardées dans ce navigateur : la relève ne montre que les commandes payées
   pas encore expédiées, elles en sortiraient sinon. */
const HORS = "pc-hors-collection";
export function horsCollection() { try { return Object.values(JSON.parse(localStorage.getItem(HORS) || "{}")); } catch { return []; } }
export function recordHors(a) {
  if (!a?.at) return;
  let m; try { m = JSON.parse(localStorage.getItem(HORS) || "{}"); } catch { m = {}; }
  let n = 0;
  for (const l of a.none) if (!m[l.key]) { m[l.key] = { key: l.key, orderId: l.orderId, game: l.game, name: l.name, set: l.set, qty: l.qty, price: l.price, cond: l.cond, lang: l.lang, at: a.at }; n++; }
  // une ligne finalement notée dans la collection (carte ajoutée depuis) ne compte plus en double
  for (const l of a.done) if (m[l.key]) { delete m[l.key]; n++; }
  if (n) localStorage.setItem(HORS, JSON.stringify(m));
}
