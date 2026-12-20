import { _t, LOCALE } from "../i18n/i18n.js?v=1";
/* SkanR sur ordinateur — compte et données (Supabase), partagés par toutes les pages du site.
   Tables : collection_items et locations (supabase/schema-site.sql) ; scan_sessions de l'appli en lecture seule. */
import { pickCard } from "../core/cardpick.js";
import * as CI from "../core/collection.js";   // lectures / écritures de collection_items, communes avec l'appli
import { creerJournal } from "../core/historique.js";   // historique des actions, annulable (page Historique)
import { GAMES, loadGame, dataFor, candidatesFor, cmPrice, cardImage, cardImageAlt } from "../core/games.js";

const SUPA_URL = "https://rolyrskjpqlbsiirskko.supabase.co";
const SUPA_KEY = "sb_publishable_k30We2l_8JEPLvNjlxihgg_8lt2vdAd";   // clé publique : la sécurité vient des règles de chaque table
export const sb = window.supabase.createClient(SUPA_URL, SUPA_KEY, {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, flowType: "implicit", storageKey: "cs-auth" },   // même session que l'appli
});
export const journal = creerJournal(sb, "site");

/* ---------- petits outils communs ---------- */
export const $ = (id) => document.getElementById(id);
export const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
export const eur = (v) => v == null || isNaN(v) ? "—" : Number(v).toLocaleString(LOCALE, { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + " €";
export const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
let tt; export const toast = (h, ms) => { const t = $("toast"); t.innerHTML = h; t.classList.add("show"); clearTimeout(tt); tt = setTimeout(() => t.classList.remove("show"), ms || (/<a |<button/.test(h) ? 8000 : 2800)); };   // plus long quand il y a un lien
/* fenêtre de confirmation au style du site (remplace confirm / prompt du navigateur).
   ask(texte) → true / false ; ask(texte, { input: "valeur" }) → le texte saisi, ou null si annulé. */
export const ask = (msg, { ok = _t("pc.confirmer"), cancel = _t("pc.annuler"), danger = false, input = null } = {}) => new Promise((resolve) => {
  let m = $("mAsk"); if (!m) { m = document.createElement("div"); m.className = "modal"; m.id = "mAsk"; document.body.append(m); }
  m.innerHTML = `<div class="mbox askbox" role="dialog" aria-modal="true"><p class="askmsg">${esc(msg)}</p>${input !== null ? `<input class="in2" id="askIn" value="${esc(input)}" style="width:100%;margin:0 0 14px">` : ""}
    <div class="mfoot"><button class="btn ghost sm" data-ask="0">${esc(cancel)}</button><button class="btn ${danger ? "danger" : "primary"} sm" data-ask="1">${esc(ok)}</button></div></div>`;
  const prev = document.activeElement, field = $("askIn");
  const done = (yes) => { m.classList.remove("show"); m.onclick = null; document.removeEventListener("keydown", key, true); prev?.focus?.();
    resolve(input !== null ? (yes ? field.value : null) : yes); };
  const key = (e) => { if (e.key === "Escape") { e.preventDefault(); done(false); } else if (e.key === "Enter") { e.preventDefault(); done(true); } };
  m.onclick = (e) => { if (e.target === m) return done(false); const b = e.target.closest("[data-ask]"); if (b) done(b.dataset.ask === "1"); };
  document.addEventListener("keydown", key, true);
  m.classList.add("show"); (field || m.querySelector('[data-ask="1"]')).focus(); field?.select();
});
export const ST = { collection: _t("pc.collection"), avendre: _t("pc.vendre"), cm: "Cardmarket", ebay: "eBay", vinted: "Vinted", vendu: _t("pc.vendue") };
export const SALE = ["cm", "ebay", "vinted"];
export const COND_N = { MT: "Mint", NM: "Near Mint", EX: "Excellent", GD: "Good", LP: "Light Played", PL: "Played", PO: "Poor" };
export const condBadge = (k) => k ? `<span class="cmc cmc-${k}" title="${COND_N[k] || k}">${k}</span>` : '<span class="nocond" title="' + _t("pc.etatPasEncoreChoisi") + '">—</span>';

/* badges de rareté : code partagé avec l'appli téléphone (core/rarity.js) */
export { rarIcon } from "../core/rarity.js";

/* badge foil : une grande et une petite étoile qui scintillent (dégradé holo défini une fois dans la page) */
if (typeof document !== "undefined" && !document.getElementById("foilG")) document.documentElement.insertAdjacentHTML("beforeend",
  '<svg width="0" height="0" style="position:absolute" aria-hidden="true"><defs><linearGradient id="foilG" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#7ff0ff"/><stop offset=".45" stop-color="#b9a2ff"/><stop offset="1" stop-color="#ff9ad5"/></linearGradient></defs></svg>');
const SPARK = "M12 0C12.9 7.4 16.6 11.1 24 12C16.6 12.9 12.9 16.6 12 24C11.1 16.6 7.4 12.9 0 12C7.4 11.1 11.1 7.4 12 0Z";
export const foilIcon = (it) => it?.foil ? `<span class="foilb" title="Foil"><svg class="foil-ico" viewBox="0 0 24 24"><g transform="translate(0.5 5) scale(.78)"><path class="s1" fill="url(#foilG)" d="${SPARK}"/></g><g transform="translate(14 0.5) scale(.4)"><path class="s2" fill="#fff" d="${SPARK}"/></g></svg></span>` : "";

/* ---------- état partagé ---------- */
export const S = { user: null, items: [], locations: [], sessions: [] };
const subs = new Set();
export const onChange = (f) => subs.add(f);
export const changed = () => subs.forEach((f) => f());
const setSync = (t) => { const e = $("syncTxt"); if (e) e.textContent = t; };

/* copie locale de la collection (IndexedDB, ce navigateur) : le site s'affiche tout de suite,
   puis ne relit que les lignes modifiées depuis (updated_at, suppressions douces comprises) */
let idb;
const db = () => idb || (idb = new Promise((res, rej) => { const r = indexedDB.open("skanr-pc", 1); r.onupgradeneeded = () => r.result.createObjectStore("kv"); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); }));
const kv = async (mode, k, v) => { try { const d = await db(); return await new Promise((res, rej) => { const t = d.transaction("kv", mode), st = t.objectStore("kv"), q = v === undefined ? st.get(k) : st.put(v, k); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); }); } catch { return null; } };
let loadingP = null;
/** vrai pendant un chargement (les lignes affichées peuvent encore être celles de la copie locale) */
export const isLoading = () => !!loadingP;
/** full : tout relire (bouton ↻) ; sinon copie locale + changements depuis la dernière lecture. */
/* Relecture régulière de la collection (comme la page Sessions) : toutes les 45 s tant que l'onglet est visible, seulement
   les lignes modifiées depuis la dernière lecture (le téléphone a pu changer une carte). La page n'est redessinée que si
   quelque chose a vraiment changé, et jamais pendant que tu tapes dans un champ. */
let pollT = null;
const POLL = 45000;
async function pollItems() {
  clearTimeout(pollT); pollT = setTimeout(pollItems, POLL);
  if (document.hidden || !S.user || loadingP || !S.items.length) return;
  const at = CI.newest(S.items); if (!at) return;
  try {
    const before = new Map(S.items.map((i) => [i.id, i.updated_at]));
    const next = await CI.loadItems(sb, S.items, at);
    if (loadingP) return;   // un chargement complet est parti entre-temps : il fait foi
    const moved = next.length !== before.size || next.some((i) => before.get(i.id) !== i.updated_at);
    if (!moved) return;
    const a = document.activeElement;
    if (a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)) return;   // rien n'est perdu : relu au prochain tour
    S.items = next;
    await Promise.all([...new Set(S.items.map((i) => i.game))].map((g) => loadGame(g).catch(() => null)));
    kv("readwrite", "items:" + S.user.id, { items: S.items, at: CI.newest(S.items) || at });
    setSync(_t("pc.synchronise", new Date().toLocaleTimeString(LOCALE, { hour: "2-digit", minute: "2-digit" })));
    changed();
  } catch { /* réseau : on réessaie au prochain tour */ }
}
export function startCollectionPoll() {
  clearTimeout(pollT); pollT = setTimeout(pollItems, POLL);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) pollItems(); });   // onglet revenu : tout de suite
}
/* base d'un jeu qui n'a pas pu se charger (réseau) : sans elle, ni images ni cotes → nouvel essai toutes les 20 s, puis réaffichage */
let retryT = null;
function retryMissingBases() {
  const miss = [...new Set(S.items.map((i) => i.game))].filter((g) => GAMES[g] && !dataFor(g));
  if (!miss.length || retryT) return;
  retryT = setTimeout(async () => {
    retryT = null;
    const got = await Promise.all(miss.map((g) => loadGame(g).then(() => 1, () => 0)));
    if (got.some(Boolean)) { VER.clear(); changed(); }
    retryMissingBases();
  }, 20000);
}
export function loadAll({ full = false } = {}) { return loadingP || (loadingP = doLoad(full).finally(() => { loadingP = null; })); }
async function doLoad(full) {
  setSync(_t("pc.chargement")); $("loadbar").hidden = false;
  const key = "items:" + S.user.id, cached = full ? null : await kv("readonly", key);
  const side = Promise.all([
    sb.from("locations").select("*").eq("deleted", false).order("position"),
    sb.from("scan_sessions").select("id,name,created_at,updated_at,deleted").eq("deleted", false).not("id", "like", "sale-%").order("updated_at", { ascending: false }),
  ]);
  try {
    if (cached?.items?.length && !S.items.length) {   // affichage immédiat depuis la copie locale
      S.items = cached.items;
      await Promise.all([...new Set(S.items.map((i) => i.game))].map((g) => loadGame(g).catch(() => null)));
      changed();
    }
    S.items = await CI.loadItems(sb, cached?.at ? S.items : null, cached?.at);
    kv("readwrite", key, { items: S.items, at: CI.newest(S.items) || cached?.at || new Date().toISOString() });
  } catch (e) { toast(_t("pc.collectionIndisponible") + esc(e.message || e)); }
  const [{ data: locs }, { data: ss }] = await side;
  S.locations = locs || []; S.sessions = ss || [];
  await Promise.all([...new Set(S.items.map((i) => i.game))].map((g) => loadGame(g).catch(() => null)));
  retryMissingBases();
  $("loadbar").hidden = true; setSync(_t("pc.synchronise", new Date().toLocaleTimeString(LOCALE, { hour: "2-digit", minute: "2-digit" })));
  changed();
}

/* ---------- écriture : modifications regroupées, envoyées une demi-seconde après la dernière ---------- */
const pending = new Map(); let saveT;
export function patch(it, ch) {
  const now = new Date().toISOString();
  journal?.avant(it, ch);
  Object.assign(it, ch, { updated_at: now });
  pending.set(it.id, { ...(pending.get(it.id) || {}), ...ch, updated_at: now });
  clearTimeout(saveT); saveT = setTimeout(flush, 500); setSync(_t("pc.enregistrement"));
}
/** label : nom de l'action dans l'historique (sinon un nom automatique, ex. « État : NM → EX (24 cartes) »). */
export function patchMany(list, ch, label) { if (label && journal) journal.nommer(label); list.forEach((it) => patch(it, ch)); }
async function flush() {
  const todo = [...pending]; pending.clear();
  // mêmes changements groupés en une requête (actions sur une sélection)
  const byCh = new Map();
  for (const [id, ch] of todo) { const k = JSON.stringify(ch); if (!byCh.has(k)) byCh.set(k, { ch, ids: [] }); byCh.get(k).ids.push(id); }
  for (const { ch, ids } of byCh.values())
    for (let i = 0; i < ids.length; i += 200) {
      const { error } = await sb.from("collection_items").update(ch).in("id", ids.slice(i, i + 200));
      if (error) { toast(_t("pc.nonEnregistre") + esc(error.message)); setSync(_t("pc.erreurEnregistrement")); return; }
    }
  setSync(_t("pc.enregistreSynchronise"));
}
/** Ajoute des lignes (id créé ici si absent). ignoreDuplicates : une ligne déjà là n'est pas écrasée. */
export const insertRows = (rows, { ignoreDuplicates = true, label } = {}) => CI.insertRows(sb, rows, { ignoreDuplicates, uid }).then((r) => { journal?.ajout(r, label); return r; });
/** Suppression douce (comme l'appli : la ligne reste, marquée supprimée, pour se propager et pouvoir être annulée). */
export const softDelete = (ids, on = true, label) => CI.softDelete(sb, ids, on).then((r) => { journal?.suppression(ids, on, label); return r; });
export async function saveLocation(loc) {
  const now = new Date().toISOString(), row = { id: loc.id || uid(), name: loc.name, kind: loc.kind || "boite", comment: loc.comment || "", position: loc.position ?? S.locations.length, updated_at: now, deleted: !!loc.deleted };
  const { error } = await sb.from("locations").upsert(row);
  if (error) throw error;
  const i = S.locations.findIndex((l) => l.id === row.id);
  if (row.deleted) S.locations = S.locations.filter((l) => l.id !== row.id); else if (i >= 0) S.locations[i] = { ...S.locations[i], ...row }; else S.locations.push(row);
  return row;
}

/* ---------- carte : version dans la base du jour, cote, images ---------- */
const VER = new Map();
/** Version de la carte dans la base du jour, par son code et sa rareté (le numéro gardé au scan peut manquer ou avoir changé). */
export function version(it) {
  const k = it.game + "|" + it.card_key + "|" + it.rarity + "|" + (it.extra?.card ?? "");
  if (VER.has(k)) return VER.get(k);
  if (!dataFor(it.game)) return null;
  const cs = candidatesFor(it.card_key, it.game);
  const c = cs.find((x) => x.rarity === it.rarity) || cs.find((x) => x.card === it.extra?.card) || cs[0] || null;
  VER.set(k, c); return c;
}
export const cote = (it) => cmPrice(it.cm_id || it.extra?.cm || version(it)?.cm)?.lo ?? null;
/* carte à montrer (image, nom) : même règle que l'appli, partagée dans core/cardpick.js */
export const cardOf = (it) => pickCard(dataFor(it.game), { key: it.card_key, card: it.extra?.card, cm: it.cm_id || it.extra?.cm, nameEN: it.extra?.nameEN, nameFR: it.extra?.nameFR, name: it.name, rarity: it.rarity });
/** nom de la carte dans une langue (annonces eBay, Vinted) : en français pour une carte française quand on le connaît
    (fiche de l'exemplaire, sinon la base de cartes du jeu), sinon en anglais. */
export function nameIn(it, fr = it.lang === "French") {
  const c = cardOf(it), row = c != null ? dataFor(it.game)?.cards?.[c] : null;
  const en = it.extra?.nameEN || row?.[0] || "", frn = it.extra?.nameFR || row?.[1] || "";
  return (fr ? frn || en : en || frn) || it.name || "";
}
export const img = (it) => { const c = cardOf(it); return c != null ? cardImage(it.game, c, false, it.lang) : ""; };
/** image en grand (aperçu au survol, fiche) : pleine définition pour Yu-Gi-Oh, la même ailleurs */
export const imgHd = (it) => { const c = cardOf(it); return c != null ? cardImage(it.game, c, true, it.lang) : ""; };
export const imgTag = (it, cls = "thumb", hd = false) => { const c = cardOf(it), u = c != null ? cardImage(it.game, c, hd, it.lang) : "", a = c != null ? (hd && it.game === "ygo" ? cardImage(it.game, c) : cardImageAlt(it.game, c, it.lang)) : "", a2 = c != null && it.game === "pk" ? cardImageAlt(it.game, c) : "";
  return u ? `<img class="${cls}" src="${esc(u)}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer"${a ? ` data-alt="${esc(a)}"` : ""}${a2 && a2 !== a ? ` data-alt2="${esc(a2)}"` : ""} onerror="if(this.dataset.alt){this.src=this.dataset.alt;this.dataset.alt=this.dataset.alt2||'';this.dataset.alt2=''}else this.style.visibility='hidden'">` : `<span class="${cls}"></span>`; };
export const locName = (id) => S.locations.find((l) => l.id === id)?.name || "";
export { GAMES };
