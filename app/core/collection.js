/* SkanR — la collection du compte (table collection_items, supabase/schema-site.sql), partagée par
   l'appli téléphone (app.js) et le site sur ordinateur (pc/store.js, pc/collection.js) : mêmes lectures,
   mêmes écritures et même règle pour « Ranger » les sessions de scan.

   Synchronisation (comme scan_sessions) : identifiants créés par l'appareil, dates fixées par l'appareil,
   suppression « douce » (deleted = true) pour qu'elle se propage entre appareils.
   Les sessions de scan sont le sas d'arrivée : « Ranger » copie leurs cartes dans la collection, une ligne
   par carte scannée, avec le même identifiant (une carte déjà rangée ne l'est jamais deux fois) et la source « session:<id> ». */
import { GAMES } from "./games.js";
import { CONDS } from "./csv.js";

const PAGE = 1000;
const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

/** Toutes les lignes de collection_items qui passent le filtre (where reçoit la requête), par paquets de 1000 lus 4 par 4. */
export async function fetchAll(sb, where) {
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
/** Date de la ligne modifiée le plus récemment (point de départ de la prochaine lecture des changements). */
export const newest = (l) => l.reduce((m, i) => (i.updated_at > m ? i.updated_at : m), "");
/** Lignes de la copie locale + changements lus depuis `at` (5 min de marge : horloges des appareils).
    Sans `at` : tout relire. Renvoie les lignes non supprimées, les plus récentes d'abord. */
export async function loadItems(sb, cached, at) {
  if (at && cached) {
    const since = new Date(new Date(at).getTime() - 5 * 60 * 1000).toISOString();
    const delta = await fetchAll(sb, (q) => q.gte("updated_at", since));
    const m = new Map(cached.map((i) => [i.id, i]));
    for (const r of delta) { if (r.deleted) m.delete(r.id); else m.set(r.id, r); }
    return [...m.values()].sort((a, b) => b.created_at.localeCompare(a.created_at));
  }
  return (await fetchAll(sb, (q) => q.eq("deleted", false))).sort((a, b) => b.created_at.localeCompare(a.created_at));
}

/** Ajoute des lignes (id créé ici si absent). ignoreDuplicates : une ligne déjà là n'est pas écrasée. */
export async function insertRows(sb, rows, { ignoreDuplicates = true, uid = newId } = {}) {
  const now = new Date().toISOString();
  rows = rows.map((r) => ({ id: r.id || uid(), status: "collection", deleted: false, created_at: now, updated_at: now, ...r }));
  for (let k = 0; k < rows.length; k += 500) {
    const { error } = await sb.from("collection_items").upsert(rows.slice(k, k + 500), { onConflict: "id", ignoreDuplicates });
    if (error) throw error;
  }
  return rows;
}
/** Même changement sur plusieurs lignes (par paquets de 200). */
export async function updateRows(sb, ch, ids) {
  for (let i = 0; i < ids.length; i += 200) {
    const { error } = await sb.from("collection_items").update(ch).in("id", ids.slice(i, i + 200));
    if (error) throw error;
  }
}
/** Suppression douce : la ligne reste, marquée supprimée, pour se propager et pouvoir être annulée. */
export const softDelete = (sb, ids, on = true) => updateRows(sb, { deleted: on, updated_at: new Date().toISOString() }, ids);

/* ---------- ranger les sessions de scan ---------- */
/** Sessions déjà rangées : au moins une ligne de la collection vient d'elles. */
export const doneSessions = (items) => new Set(items.map((i) => i.source || "").filter((s) => s.startsWith("session:")).map((s) => s.slice(8)));
/** Sessions pas encore rangées (sessions : lignes de scan_sessions, ou sessions de l'appli : { id }). */
export const sessionsLeft = (sessions, items) => { const d = doneSessions(items); return sessions.filter((s) => !d.has(s.id)); };
/** Carte scannée (élément de scan_sessions.items) → ligne de collection_items. */
export const fromSession = (it, sid) => ({
  id: it.id, game: GAMES[it.game] ? it.game : "ygo", card_key: it.key || it.code || "?", code: it.code || "",
  cm_id: typeof it.cm === "number" && it.cm ? it.cm : null,
  name: (it.lang === "French" ? it.nameFR || it.nameEN : it.nameEN || it.nameFR) || "", set_name: it.set || "", rarity: it.rarity || "",
  lang: it.lang || "French", condition: CONDS.includes(it.condition) ? it.condition : null,
  first_ed: !!it.firstEd, signed: !!it.signed, foil: !!it.foil, qty: Math.max(0, +it.qty || 1),
  price: parseFloat(String(it.price || "").replace(",", ".")) || null, comment: it.comment || "", status: "collection",
  source: "session:" + sid, extra: { card: it.card ?? null, nameEN: it.nameEN || "", nameFR: it.nameFR || "", cm: Array.isArray(it.cm) ? it.cm : undefined, sealed: it.sealed || undefined },
  created_at: new Date(it.createdAt || Date.now()).toISOString(),
});
/** Cartes rangeables d'une session (lignes valides : un identifiant et un code). */
export const sessionRows = (s) => (s.items || []).filter((it) => it && it.id && (it.key || it.code)).map((it) => fromSession(it, s.id));
/** Copie les cartes des sessions (identifiants) dans la collection, telles qu'elles sont sur le compte (scan_sessions).
    Une carte déjà copiée ne l'est pas deux fois (même identifiant). Renvoie le nombre de lignes envoyées. */
export async function storeSessions(sb, ids, insert = (rows) => insertRows(sb, rows)) {
  let n = 0;
  for (let i = 0; i < ids.length; i += 10) {
    const { data, error } = await sb.from("scan_sessions").select("id,items").in("id", ids.slice(i, i + 10));
    if (error) throw error;
    const rows = data.flatMap(sessionRows);
    await insert(rows); n += rows.length;
  }
  return n;
}
