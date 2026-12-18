/* SkanR sur ordinateur — « Mettre à jour mon stock Cardmarket » : un export de stock Cardmarket devient la référence
   pour les cartes « en vente · Cardmarket » de ce jeu.
     · même exemplaire des deux côtés (produit, langue, état, 1re édition, commentaire) : quantité et prix du CSV ;
     · dans le CSV seulement : ajouté, « en vente · Cardmarket » ;
     · en vente Cardmarket dans la collection mais plus dans le CSV : « Vendue » ou « Collection » (au choix), ou rien.
   Aperçu avant d'écrire ; la dernière mise à jour peut être annulée (valeurs d'avant gardées dans ce navigateur). */
import { S, patch, insertRows, softDelete, uid, changed } from "./store.js";
import { cmIdOf } from "../core/csv.js";
import { GAMES } from "../core/games.js";

const keyOf = (x, comment = true) => [x.game, +(x.cm_id || 0) || cmIdOf(x) || x.card_key, x.lang, x.condition || "", !!x.first_ed, comment ? (x.comment || "").trim() : ""].join("|");
const UNDO = "pc-stocksync-undo";

/** plan de mise à jour : { same, changed: [{ items, csv, qty, price, moved }], added: [rows], missing: [items], cards } */
export function planSync(imp) {
  const g = imp.game, pk = (x) => (x == null ? "" : Number(x).toFixed(2));
  // fichier regroupé par exemplaire ET par prix : sur Cardmarket, un même exemplaire peut être en vente à plusieurs prix
  const csv = new Map();
  for (const r of imp.rows) { const k = keyOf(r.row), kp = k + "@" + pk(r.row.price); const c = csv.get(kp) || { k, row: r.row, qty: 0, price: r.row.price ?? null }; c.qty += r.row.qty; csv.set(kp, c); }
  // même jeu Cardmarket : un export Pokémon couvre « Pokémon » et « Pokémon JP » (cartes japonaises)
  const mine = S.items.filter((i) => (i.game === g || (GAMES[i.game] && GAMES[i.game].cm === GAMES[g]?.cm)) && i.status !== "vendu"), cm = mine.filter((i) => i.status === "cm");
  const group = (list, f) => { const m = new Map(); for (const i of list) { const k = f(i); if (!m.has(k)) m.set(k, []); m.get(k).push(i); } return m; };
  const exact = group(cm, (i) => keyOf(i) + "@" + pk(i.price)), strict = group(cm, (i) => keyOf(i)), loose = group(cm, (i) => keyOf(i, false)), other = group(mine.filter((i) => i.status !== "cm"), (i) => keyOf(i));
  const used = new Set(), plan = { game: g, same: 0, changed: [], added: [], missing: [] }, left = [];
  const take = (l) => (l || []).filter((i) => !used.has(i.id));
  const add = (c, items, extra) => { items.forEach((i) => used.add(i.id)); const have = items.reduce((s, i) => s + i.qty, 0), priceChanged = c.price != null && items.some((i) => i.price !== c.price);
    if (have === c.qty && !priceChanged && !extra.moved && !extra.recomment) plan.same++; else plan.changed.push({ items, row: c.row, qty: c.qty, have, price: c.price, priceChanged, ...extra }); };
  // 1. même exemplaire au même prix
  //    (seulement les exemplaires nécessaires : ceux en trop restent pour un autre prix ou un autre commentaire)
  const enough = (l, q) => { const out = []; let n = 0; for (const i of l) { if (n >= q) break; out.push(i); n += i.qty; } return out; };
  for (const [kp, c] of csv) { const items = enough(take(exact.get(kp)), c.qty); if (items.length) add(c, items, { moved: false, recomment: false }); else left.push(c); }
  // 2. le reste : prix changé, commentaire changé, pas encore « en vente », ou nouveau
  for (const c of left) {
    let items = take(strict.get(c.k)), moved = false, recomment = false;
    if (!items.length) { const l = take(loose.get(keyOf(c.row, false))); if (l.length === 1) { items = l; recomment = true; } }
    if (!items.length) { items = take(other.get(c.k)); moved = items.length > 0; }
    if (!items.length) { plan.added.push({ ...c.row, qty: c.qty, price: c.price }); continue; }
    add(c, items, { moved, recomment });
  }
  // sans identifiant Cardmarket, une carte ne peut pas être comparée au fichier : jamais traitée comme « absente »
  plan.missing = mine.filter((i) => i.status === "cm" && !used.has(i.id) && cmIdOf(i));
  plan.noid = mine.filter((i) => i.status === "cm" && !used.has(i.id) && !cmIdOf(i));
  plan.cards = [...csv.values()].reduce((s, c) => s + c.qty, 0);
  return plan;
}

/** applique le plan ; missing : "vendu" | "collection" | "" (ne rien faire). Renvoie un résumé. */
export async function applySync(plan, missing, file) {
  const undo = { at: new Date().toISOString(), file, prev: {}, added: [] }, keep = (i) => { if (!undo.prev[i.id]) undo.prev[i.id] = { qty: i.qty, price: i.price, status: i.status, comment: i.comment }; };
  for (const c of plan.changed) {
    let rest = c.qty;
    c.items.forEach((i, n) => {
      keep(i);
      const q = n === c.items.length - 1 ? rest : Math.min(i.qty, rest); rest -= q;   // le dernier exemplaire prend le reste
      const ch = { qty: Math.max(0, q), status: "cm" };
      if (c.price != null) ch.price = c.price;
      if (c.recomment) ch.comment = c.row.comment || "";
      if (ch.qty === 0) ch.status = missing || i.status;                                // plus en stock du tout
      patch(i, ch);
    });
  }
  if (missing) for (const i of plan.missing) { keep(i); patch(i, missing === "vendu" ? { status: "vendu", sold_at: new Date().toISOString(), extra: { ...(i.extra || {}), sold_on: "cm" } } : { status: "collection" }); }
  const id = "stock:" + uid();
  if (plan.added.length) {
    const rows = await insertRows(plan.added.map((r) => ({ ...r, id: uid(), status: "cm", source: id, extra: { ...(r.extra || {}), file } })));
    undo.added = rows.map((r) => r.id); S.items.unshift(...rows);
  }
  localStorage.setItem(UNDO, JSON.stringify(undo));
  changed();
  return { changed: plan.changed.length, added: plan.added.length, missing: missing ? plan.missing.length : 0 };
}

export const lastSync = () => { try { return JSON.parse(localStorage.getItem(UNDO) || "null"); } catch { return null; } };
/** remet les quantités, prix, statuts et commentaires d'avant, et retire les cartes ajoutées */
export async function undoSync() {
  const u = lastSync(); if (!u) return 0;
  for (const [id, v] of Object.entries(u.prev)) { const i = S.items.find((x) => x.id === id); if (i) patch(i, v); }
  if (u.added.length) { await softDelete(u.added); S.items = S.items.filter((i) => !u.added.includes(i.id)); }
  localStorage.removeItem(UNDO); changed();
  return Object.keys(u.prev).length + u.added.length;
}
