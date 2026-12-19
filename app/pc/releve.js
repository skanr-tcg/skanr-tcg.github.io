import { _t, LOCALE, LANG } from "../i18n/i18n.js?v=1";
/* SkanR sur ordinateur — relève des commandes Cardmarket, faite par l'extension BetterCardMarket (releve.js) et gardée
   par son programme local (127.0.0.1:8790, /api/releve). Le site la lit, montre les commandes payées à expédier, et note
   tout seul les cartes vendues dans la collection.
   Une ligne de commande = « numéro de commande # produit # rang » (extra.cm_order) : traitée une seule fois, même si la
   relève est relue cent fois. Seules les correspondances sûres (produit, langue, état) sont notées sans demander. */
import { esc, S, SALE, patch, insertRows, changed, toast, isLoading, sb } from "./store.js";
import { cmIdOf } from "../core/csv.js";
import { lines } from "../core/releve.js";   // lecture de l'export : partagée avec l'appli
export { lines };

const PORT = localStorage.getItem("pc-releve-port") || 8790;   // autre port : tests
export const PAID_URL = "https://www.cardmarket.com/fr/YuGiOh/Orders/Sales/Paid/Articles?presale=0";

let REL = null, RELt = 0, ERR = "";
/** dernière relève du programme local (gardée 30 s) ; null si le programme local ne répond pas */
export async function fetchReleve(force) {
  if (!force && Date.now() - RELt < 30000) return REL;
  try {
    const r = await fetch(`http://127.0.0.1:${PORT}/api/releve`, { headers: { "X-SkanR": "1" }, cache: "no-store", signal: AbortSignal.timeout(2500) });
    if (!r.ok) throw new Error("refus " + r.status);
    REL = await r.json(); ERR = "";
    pushReleve(REL);
  } catch (e) { REL = null; ERR = /refus 403/.test(e.message) ? _t("pc.leProgrammeLocalRefuseLe") : _t("pc.programmeLocalSkanrInjoignableExtension"); }
  RELt = Date.now(); return REL;
}
export const releveError = () => ERR;
/* adresse et mode d'envoi des commandes payées (lus par l'extension), servis par le programme local : en mémoire
   seulement, jamais copiés sur le compte (pushReleve n'envoie que la relève). null si le programme ne répond pas. */
let ADR = null;
export async function fetchAdresses() {
  try {
    const r = await fetch(`http://127.0.0.1:${PORT}/api/adresses`, { headers: { "X-SkanR": "1" }, cache: "no-store", signal: AbortSignal.timeout(2500) });
    ADR = r.ok ? (await r.json()).commandes || {} : null;
  } catch { ADR = null; }
  return ADR;
}
export const adresses = () => ADR || {};
/* Numéros de suivi scannés sur le téléphone (table suivis du compte) : affichés ici et donnés à l'extension, qui les
   saisit sur leur commande Cardmarket (champ « Numéro de suivi » + « Fournir numéro de suivi », jamais « marquer comme
   envoyée ») ; ceux qu'elle a saisis sont notés sent_at (le téléphone affiche alors ✓). */
let SUIVIS = {}, SUIVIS_ERR = {};
export const suivis = () => SUIVIS;
export const suivisErreurs = () => SUIVIS_ERR;
export async function fetchSuivis() {
  if (!S.user) { SUIVIS = {}; return SUIVIS; }
  const { data, error } = await sb.from("suivis").select("order_id,tracking,carrier,sent_at");
  if (!error) SUIVIS = Object.fromEntries((data || []).map((r) => [r.order_id, r]));
  return SUIVIS;
}
const extMsg = (m) => new Promise((res) => {
  if (!presId || !window.chrome?.runtime?.sendMessage) return res(null);
  try { chrome.runtime.sendMessage(presId, m, (x) => res(chrome.runtime.lastError ? null : x)); } catch { res(null); }
});
/** Note les suivis saisis par l'extension, puis lui donne ceux qui restent à saisir (commandes encore payées). Renvoie leur nombre. */
let A_FAIRE = [];
export async function syncSuivis(payees) {
  if (!S.user) return 0;
  if (!presId) await present();   // l'extension n'est cherchée que toutes les 30 s : on ne l'attend pas
  if (!presId) { A_FAIRE = Object.values(SUIVIS).filter((s) => !s.sent_at && payees.has(s.order_id)).map((s) => ({ id: s.order_id, num: s.tracking })); return A_FAIRE.length; }
  const etat = await extMsg({ type: "suivis-etat" }) || {};
  const faits = Object.keys(etat.faits || {}).filter((id) => SUIVIS[id] && !SUIVIS[id].sent_at);
  const notes = [];
  for (const id of faits) {
    const at = new Date(etat.faits[id]).toISOString();
    const { error } = await sb.from("suivis").update({ sent_at: at }).eq("user_id", S.user.id).eq("order_id", id);
    if (!error) { SUIVIS[id].sent_at = at; notes.push(id); }
  }
  if (notes.length) await extMsg({ type: "suivis-acquittes", ids: notes });
  SUIVIS_ERR = etat.erreurs || {};
  A_FAIRE = Object.values(SUIVIS).filter((s) => !s.sent_at && payees.has(s.order_id)).map((s) => ({ id: s.order_id, num: s.tracking }));
  await extMsg({ type: "suivis-a-saisir", liste: A_FAIRE });
  return A_FAIRE.length;
}
/** État de la veille de l'extension (dernier passage, session Cardmarket tombée après combien de temps d'inactivité). */
export async function veilleEtat() { if (!presId) await present(); return presId ? await extMsg({ type: "veille-etat" }) : null; }
/** Bouton « Saisir les suivis » : redonne la liste à l'extension (au moment où Cardmarket s'ouvre). false si l'extension ne répond pas. */
export async function donnerSuivis() {
  if (!presId) await present();
  if (!presId) return false;
  return !!(await extMsg({ type: "suivis-a-saisir", liste: A_FAIRE }))?.ok;
}
/** Étiquette d'une commande, imprimée par l'extension (adresse qu'elle a relevée, rouleau déjà choisi) via le programme local. */
export function askEtiquette(id) {
  if (!presId || !window.chrome?.runtime?.sendMessage) return Promise.resolve({ ok: false, message: _t("pc.extensionSkanrIntrouvable") });
  return new Promise((res) => {
    try { chrome.runtime.sendMessage(presId, { type: "etiquette-commande", id: String(id) }, (x) => res(chrome.runtime.lastError ? { ok: false, message: _t("pc.extensionIndisponible") } : x || { ok: false, message: _t("pc.pasDeReponse") })); }
    catch { res({ ok: false, message: _t("pc.extensionIndisponible") }); }
  });
}
/* Relève demandée depuis le téléphone (bouton « Relever sur le PC » de la page Commandes) : la demande est notée sur le
   compte (données du compte Supabase, user_metadata.releve_req). Le site, ouvert sur l'ordinateur, la regarde toutes les
   30 s, la passe à l'extension (« veille-maintenant » : relève dans la minute, dans l'onglet Cardmarket déjà ouvert),
   répond sur le compte (releve_ack, que le téléphone affiche), puis recopie la nouvelle relève sur le compte. */
const REQ_KEY = "pc-releve-req";
async function demandeDistante() {
  if (!S.user) return;
  const { data } = await sb.auth.getUser().catch(() => ({ data: null }));
  const req = +data?.user?.user_metadata?.releve_req || 0;
  if (!req || req <= (+localStorage.getItem(REQ_KEY) || 0) || Date.now() - req > 15 * 60000) return;   // déjà faite, ou trop ancienne
  localStorage.setItem(REQ_KEY, String(req));
  if (!presId) await present();
  const r = presId ? await extMsg({ type: "veille-maintenant" }) : null;
  const ack = { req, at: Date.now(), ok: !!r?.ok, message: r?.message || _t("pc.extensionSkanrInjoignableSurOrdinateur") };
  await sb.auth.updateUser({ data: { releve_ack: ack } }).catch((e) => console.warn(e));
  if (!ack.ok) return;
  // la relève arrive au programme local en une minute environ : on la relit, ce qui la recopie sur le compte
  const t0 = (await fetchReleve(true))?.at;
  for (let i = 0; i < 16; i++) {
    await new Promise((x) => setTimeout(x, 15000));
    const rel = await fetchReleve(true);
    if (rel?.at && rel.at !== t0) break;
  }
}
let demandeT = 0;
export function startDemandePoll() { if (demandeT) return; demandeDistante(); demandeT = setInterval(demandeDistante, 30000); }

/* copie de la relève sur le compte (table releves, une ligne par compte, remplacée) : la page Commandes de l'appli
   téléphone la lit. Envoyée seulement quand elle a changé (date de la relève ou erreur) : quelques Ko. */
async function pushReleve(rel) {
  if (!S.user || !rel) return;
  // le programme local date la relève en texte (ISO) : la colonne « at » du compte est en millisecondes
  const ms = (x) => (typeof x === "number" ? x : Date.parse(x || "") || 0);
  // mode d'envoi de chaque commande (relevé par l'extension) : SEULEMENT le nom du mode et « suivi » ou non, jamais
  // l'adresse ni le nom de l'acheteur — pour que le téléphone sache quelles commandes ont un suivi
  const adr = await fetchAdresses() || {}, modes = {};
  for (const [id, c] of Object.entries(adr)) modes[id] = { methode: String(c.methode || "").slice(0, 80), suivi: !!c.suivi };
  const sig = `${S.user.id}|${rel.at || 0}|${rel.erreur_at || 0}|${Object.keys(modes).length}`, KEY = "pc-releve-pushed";
  if (localStorage.getItem(KEY) === sig) return;
  try {
    const { error } = await sb.from("releves").upsert({ user_id: S.user.id, at: ms(rel.at), data: { ...rel, modes }, updated_at: new Date().toISOString() });
    if (error) throw error;
    localStorage.setItem(KEY, sig);
  } catch (e) { console.warn("relève non copiée sur le compte (table releves créée ?)", e); }
}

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
  try { const n = await applySales(a.sure); if (n) toast(`${_t("pc.releveCardmarketVenteNoteeToute", n, n > 1 ? "s" : "", n > 1 ? "s" : "", n > 1 ? "s" : "", n > 1 ? "s" : "")} <a class="lnk" href="#ventes" data-vt="bilan">${_t("pc.voir2")}</a>`); }
  catch (e) { toast(_t("pc.ventesNonNotees") + esc(e.message || e)); }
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
  // l'identifiant déjà trouvé dans ce navigateur d'abord (extension chargée depuis son dossier : identifiant à elle)
  const ids = presId ? [presId] : [...new Set([localStorage.getItem("pc-releve-ext"), REL?.ext, ...KNOWN_EXT].filter(Boolean))];
  for (const id of ids) {
    const ok = await new Promise((res) => { try { chrome.runtime.sendMessage(id, { type: "skanr-present", lang: LANG }, (x) => res(!chrome.runtime.lastError && !!x)); } catch { res(false); } });
    if (ok) { presId = id; localStorage.setItem("pc-releve-ext", id); return; }   // retenu aussi pour la page extension.html
  }
  presId = null;   // extension rechargée ou absente : on recherche au prochain tour
}
/** Encart de prix (fiche carte) : l'extension lit la fiche Cardmarket filtrée, dans un onglet Cardmarket déjà ouvert. */
export async function ficheOffres(q) {
  if (!presId) await present();
  if (!presId) return { ok: false, raison: "extension", message: _t("pc.extensionSkanrIntrouvableDansCe") };
  return (await extMsg({ type: "fiche-offres", ...q })) || { ok: false, message: _t("pc.extensionNeRepondPasRecharge") };
}
/** Pont site → extension : un CSV Cardmarket pour « Lister en masse » (l'extension ouvre la page, CSV déjà chargé). */
export async function envoyerCsvExtension(q) {
  if (!presId) await present();
  if (!presId) return { ok: false, raison: "extension" };
  return (await extMsg({ type: "csv-lister", ...q })) || { ok: false, message: "pas de réponse" };
}
/** Dernier export de stock fait par l'extension (sans fichier) : { ok, jeux: { YuGiOh: { at, nom, lignes, texte } } }. */
export async function stockExtension() {
  if (!presId) await present();
  if (!presId) return { ok: false, raison: "extension" };
  return (await extMsg({ type: "stock-dernier" })) || { ok: false };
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
