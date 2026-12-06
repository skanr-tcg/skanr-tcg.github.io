/* SkanR sur ordinateur — compte et données (Supabase), partagés par toutes les pages du site.
   Tables : collection_items et locations (supabase/schema-site.sql) ; scan_sessions de l'appli en lecture seule. */
import { pickCard } from "../core/cardpick.js";
import { GAMES, loadGame, dataFor, candidatesFor, cmPrice, cardImage, cardImageAlt } from "../core/games.js";

const SUPA_URL = "https://rolyrskjpqlbsiirskko.supabase.co";
const SUPA_KEY = "sb_publishable_k30We2l_8JEPLvNjlxihgg_8lt2vdAd";   // clé publique : la sécurité vient des règles de chaque table
export const sb = window.supabase.createClient(SUPA_URL, SUPA_KEY, {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, flowType: "implicit", storageKey: "cs-auth" },   // même session que l'appli
});

/* ---------- petits outils communs ---------- */
export const $ = (id) => document.getElementById(id);
export const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
export const eur = (v) => v == null || isNaN(v) ? "—" : Number(v).toLocaleString("fr-FR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + " €";
export const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
let tt; export const toast = (h, ms) => { const t = $("toast"); t.innerHTML = h; t.classList.add("show"); clearTimeout(tt); tt = setTimeout(() => t.classList.remove("show"), ms || (/<a |<button/.test(h) ? 8000 : 2800)); };   // plus long quand il y a un lien
export const ST = { collection: "Collection", avendre: "À vendre", cm: "Cardmarket", ebay: "eBay", vinted: "Vinted", vendu: "Vendue" };
export const SALE = ["cm", "ebay", "vinted"];
export const COND_N = { MT: "Mint", NM: "Near Mint", EX: "Excellent", GD: "Good", LP: "Light Played", PL: "Played", PO: "Poor" };
export const condBadge = (k) => k ? `<span class="cmc cmc-${k}" title="${COND_N[k] || k}">${k}</span>` : '<span class="nocond" title="État pas encore choisi">—</span>';

/* icônes de rareté : celles des maquettes (dépôt privé, présent seulement en local), sinon le nom en texte */
const RAR_KEY = { "Common": "C", "Short Print": "C", "Reprint": "C", "Rare": "R", "Super Rare": "SR", "Ultra Rare": "UR", "Secret Rare": "SE", "Prismatic Secret Rare": "SE", "Gold Rare": "GR", "Mosaic Rare": "MR", "Collector's Rare": "Collectors Rare" };
/* Magic : icônes à part (« mg: »), noms anglais ou français de la base */
const MG_KEY = { Common: "Common", Commune: "Common", Uncommon: "Uncommon", "Peu commune": "Uncommon", Rare: "Rare", Mythic: "Mythic", Mythique: "Mythic",
  Special: "Special", "Spéciale": "Special", Land: "Land", Terrain: "Land", "Basic Land": "Land", Token: "Token", Jeton: "Token",
  "Time Shifted": "Time Shifted", Timeshifted: "Time Shifted", Masterpiece: "Masterpiece" };
const MG_ONLY = new Set(["Commune", "Peu commune", "Mythique", "Mythic", "Spéciale", "Uncommon", "Land", "Terrain", "Token", "Jeton", "Time Shifted", "Timeshifted", "Masterpiece"]);
export const rarIcon = (r, g) => { if (!r) return ""; const mg = (g === "mg" || (!g && MG_ONLY.has(r))) && MG_KEY[r];
  const k = mg ? "mg:" + mg : /Parallel Rare/.test(r) ? "Parallel Rare" : (RAR_KEY[r] || r), d = (window.RARETES || {})[k];
  return d ? `<svg class="rari" viewBox="0 0 16 16" role="img" aria-label="${esc(r)}"><title>${esc(r)}</title>${d.map(([f, p]) => `<path fill="${f}" d="${p}"/>`).join("")}</svg>` : `<small class="rartxt" title="${esc(r)}">${esc(rarShort(r))}</small>`; };
/* rareté sans icône Cardmarket (Magic, Pokémon, One Piece…) : initiales, le nom complet au survol */
const rarShort = (r) => /^[A-Z0-9]{1,4}$/.test(r) ? r : r.split(/[\s-]+/).filter(Boolean).map((w) => w[0].toUpperCase()).join("").slice(0, 3);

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
const PAGE = 1000;
async function fetchAll(where) {   // toutes les lignes de collection_items qui passent le filtre, par paquets de 1000 lus en parallèle
  const q = (cols, opt) => where(sb.from("collection_items").select(cols, opt));
  const { count, error } = await q("id", { count: "exact", head: true });
  if (error) throw error;
  const n = Math.ceil((count || 0) / PAGE), out = [];
  for (let i = 0; i < n; i += 4) {
    const part = await Promise.all(Array.from({ length: Math.min(4, n - i) }, (_, j) => q("*").order("id").range((i + j) * PAGE, (i + j) * PAGE + PAGE - 1)));
    for (const r of part) { if (r.error) throw r.error; out.push(...r.data); }
  }
  return out;
}
const newest = (l) => l.reduce((m, i) => (i.updated_at > m ? i.updated_at : m), "");
let loadingP = null;
/** vrai pendant un chargement (les lignes affichées peuvent encore être celles de la copie locale) */
export const isLoading = () => !!loadingP;
/** full : tout relire (bouton ↻) ; sinon copie locale + changements depuis la dernière lecture. */
export function loadAll({ full = false } = {}) { return loadingP || (loadingP = doLoad(full).finally(() => { loadingP = null; })); }
async function doLoad(full) {
  setSync("Chargement…"); $("loadbar").hidden = false;
  const key = "items:" + S.user.id, cached = full ? null : await kv("readonly", key);
  const side = Promise.all([
    sb.from("locations").select("*").eq("deleted", false).order("position"),
    sb.from("scan_sessions").select("id,name,created_at,updated_at,deleted").eq("deleted", false).order("updated_at", { ascending: false }),
  ]);
  try {
    if (cached?.items?.length && !S.items.length) {   // affichage immédiat depuis la copie locale
      S.items = cached.items;
      await Promise.all([...new Set(S.items.map((i) => i.game))].map((g) => loadGame(g).catch(() => null)));
      changed();
    }
    if (cached?.at) {
      const since = new Date(new Date(cached.at).getTime() - 5 * 60 * 1000).toISOString();   // marge : horloges des appareils
      const delta = await fetchAll((q) => q.gte("updated_at", since));
      const m = new Map(S.items.map((i) => [i.id, i]));
      for (const r of delta) { if (r.deleted) m.delete(r.id); else m.set(r.id, r); }
      S.items = [...m.values()].sort((a, b) => b.created_at.localeCompare(a.created_at));
    } else {
      S.items = (await fetchAll((q) => q.eq("deleted", false))).sort((a, b) => b.created_at.localeCompare(a.created_at));
    }
    kv("readwrite", key, { items: S.items, at: newest(S.items) || cached?.at || new Date().toISOString() });
  } catch (e) { toast("Collection indisponible : " + esc(e.message || e)); }
  const [{ data: locs }, { data: ss }] = await side;
  S.locations = locs || []; S.sessions = ss || [];
  await Promise.all([...new Set(S.items.map((i) => i.game))].map((g) => loadGame(g).catch(() => null)));
  $("loadbar").hidden = true; setSync(`Synchronisé · ${new Date().toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })}`);
  changed();
}

/* ---------- écriture : modifications regroupées, envoyées une demi-seconde après la dernière ---------- */
const pending = new Map(); let saveT;
export function patch(it, ch) {
  const now = new Date().toISOString();
  Object.assign(it, ch, { updated_at: now });
  pending.set(it.id, { ...(pending.get(it.id) || {}), ...ch, updated_at: now });
  clearTimeout(saveT); saveT = setTimeout(flush, 500); setSync("Enregistrement…");
}
export function patchMany(list, ch) { list.forEach((it) => patch(it, ch)); }
async function flush() {
  const todo = [...pending]; pending.clear();
  // mêmes changements groupés en une requête (actions sur une sélection)
  const byCh = new Map();
  for (const [id, ch] of todo) { const k = JSON.stringify(ch); if (!byCh.has(k)) byCh.set(k, { ch, ids: [] }); byCh.get(k).ids.push(id); }
  for (const { ch, ids } of byCh.values())
    for (let i = 0; i < ids.length; i += 200) {
      const { error } = await sb.from("collection_items").update(ch).in("id", ids.slice(i, i + 200));
      if (error) { toast("Non enregistré : " + esc(error.message)); setSync("Erreur d'enregistrement"); return; }
    }
  setSync("Enregistré · synchronisé");
}
/** Ajoute des lignes (id créé ici si absent). ignoreDuplicates : une ligne déjà là n'est pas écrasée. */
export async function insertRows(rows, { ignoreDuplicates = true } = {}) {
  const now = new Date().toISOString();
  rows = rows.map((r) => ({ id: r.id || uid(), status: "collection", deleted: false, created_at: now, updated_at: now, ...r }));
  for (let k = 0; k < rows.length; k += 500) {
    const { error } = await sb.from("collection_items").upsert(rows.slice(k, k + 500), { onConflict: "id", ignoreDuplicates });
    if (error) throw error;
  }
  return rows;
}
/** Suppression douce (comme l'appli : la ligne reste, marquée supprimée, pour se propager et pouvoir être annulée). */
export async function softDelete(ids, on = true) {
  for (let i = 0; i < ids.length; i += 200) {
    const { error } = await sb.from("collection_items").update({ deleted: on, updated_at: new Date().toISOString() }).in("id", ids.slice(i, i + 200));
    if (error) throw error;
  }
}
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
export const img = (it) => { const c = cardOf(it); return c != null ? cardImage(it.game, c) : ""; };
/** image en grand (aperçu au survol, fiche) : pleine définition pour Yu-Gi-Oh, la même ailleurs */
export const imgHd = (it) => { const c = cardOf(it); return c != null ? cardImage(it.game, c, true) : ""; };
export const imgTag = (it, cls = "thumb", hd = false) => { const c = cardOf(it), u = c != null ? cardImage(it.game, c, hd) : "", a = c != null ? (hd && it.game === "ygo" ? cardImage(it.game, c) : cardImageAlt(it.game, c)) : "";
  return u ? `<img class="${cls}" src="${esc(u)}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer"${a ? ` data-alt="${esc(a)}"` : ""} onerror="if(this.dataset.alt){this.src=this.dataset.alt;this.dataset.alt=''}else this.style.visibility='hidden'">` : `<span class="${cls}"></span>`; };
export const locName = (id) => S.locations.find((l) => l.id === id)?.name || "";
export { GAMES };
