/* SkanR — historique des actions sur la collection, avec annulation (table historique, supabase/schema-historique.sql).
   Partagé par l'appli (app.js › accPatch) et le site (pc/store.js › patch, insertRows, softDelete) : une action faite
   sur le téléphone s'annule depuis l'ordinateur, et l'inverse.
   - Modifications : la valeur d'avant de chaque champ est notée au premier changement ; les changements qui se suivent
     de près (moins de 2,5 s, ex. une sélection, ou une fiche qu'on remplit) forment une seule action.
   - Ajouts et suppressions : une action par appel.
   Annuler = remettre les valeurs d'avant (ajout → suppression douce, suppression → restauration). Rien n'est effacé :
   l'annulation est elle-même notée et peut être annulée. */
import { _t } from "../i18n/i18n.js?v=1";

const CHAMPS = { price: "core.histPrix", condition: "core.histEtat", status: "core.histStatut", lang: "core.histLangue", qty: "core.histQuantite",
  location_id: "core.histEmplacement", comment: "core.histCommentaire", sold_price: "core.histPrixVente", sold_at: "core.histDateVente",
  buy_price: "core.histPrixAchat", rarity: "core.histRarete", first_ed: "core.histEdition", foil: "core.histFoil", signed: "core.histSignee",
  card_key: "core.histCarte", cm_id: "core.histCarte", extra: "core.histDetails", deleted: "core.histSuppression" };
const id = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const egal = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const montrer = (k, v) => v == null || v === "" ? "—" : k === "price" || k === "sold_price" || k === "buy_price" ? `${Number(v).toFixed(2).replace(".", ",")} €` : typeof v === "boolean" ? (v ? "✓" : "✗") : typeof v === "object" ? "…" : String(v).slice(0, 24);

/** Journal d'un appareil. source : "appli" ou "site". */
export function creerJournal(sb, source) {
  let cur = null, t = null, nom = null;
  async function ecrire(e) {
    const { error } = await sb.from("historique").insert(e);
    if (error) console.warn("historique :", error.message);
  }
  /** À appeler AVANT d'appliquer ch à la ligne. */
  function avant(row, ch) {
    if (!row?.id) return;
    if (!cur) cur = { maj: new Map() };
    let e = cur.maj.get(row.id); if (!e) { e = { avant: {}, apres: {} }; cur.maj.set(row.id, e); }
    for (const k of Object.keys(ch)) { if (k === "updated_at") continue; if (!(k in e.avant)) e.avant[k] = row[k] ?? null; e.apres[k] = ch[k] ?? null; }
    clearTimeout(t); t = setTimeout(fermer, 2500);
  }
  /** Nom de l'action en cours (« Prix des 24 cartes de la sélection »…), sinon un nom automatique. */
  const nommer = (l) => { nom = l; };
  async function fermer() {
    clearTimeout(t); const c = cur; cur = null; const l = nom; nom = null;
    if (!c) return;
    const groupes = new Map();
    for (const [rid, e] of c.maj) {
      const k = Object.keys(e.avant).filter((x) => !egal(e.avant[x], e.apres[x]));
      if (!k.length) continue;
      const av = Object.fromEntries(k.map((x) => [x, e.avant[x]])), ap = Object.fromEntries(k.map((x) => [x, e.apres[x]]));
      const g = JSON.stringify([av, ap]); if (!groupes.has(g)) groupes.set(g, { t: "maj", ids: [], avant: av, apres: ap }); groupes.get(g).ids.push(rid);
    }
    const ops = [...groupes.values()]; if (!ops.length) return;
    const n = ops.reduce((s, o) => s + o.ids.length, 0), champs = [...new Set(ops.flatMap((o) => Object.keys(o.apres)))];
    const auto = champs.length === 1 && ops.length === 1
      ? _t("core.histChangeUn", _t(CHAMPS[champs[0]] || "core.histDetails"), montrer(champs[0], ops[0].avant[champs[0]]), montrer(champs[0], ops[0].apres[champs[0]]), n, n > 1 ? "s" : "")
      : _t("core.histChangePlusieurs", champs.map((x) => _t(CHAMPS[x] || "core.histDetails")).filter((x, i, a) => a.indexOf(x) === i).join(", "), n, n > 1 ? "s" : "");
    await ecrire({ id: id(), at: new Date().toISOString(), source, label: l || auto, ops });
  }
  async function ajout(rows, label) {
    const ids = rows.map((r) => r.id).filter(Boolean); if (!ids.length) return;
    const n = rows.reduce((s, r) => s + (r.qty || 1), 0);
    await ecrire({ id: id(), at: new Date().toISOString(), source, label: label || _t("core.histAjout", n, n > 1 ? "s" : ""), ops: [{ t: "ajout", ids }] });
  }
  async function suppression(ids, on, label) {
    if (!ids.length) return;
    await ecrire({ id: id(), at: new Date().toISOString(), source, label: label || _t(on ? "core.histSuppr" : "core.histRestaure", ids.length, ids.length > 1 ? "s" : ""), ops: [{ t: "suppr", ids, on }] });
  }
  return { avant, nommer, fermer, ajout, suppression };
}

/** Les dernières actions du compte (tous appareils). */
export async function lister(sb, n = 80) {
  const { data, error } = await sb.from("historique").select("id,at,source,label,ops,annule_at").order("at", { ascending: false }).limit(n);
  if (error) throw error;
  return data || [];
}
export const nbCartes = (e) => (e.ops || []).reduce((s, o) => s + (o.ids?.length || 0), 0);

/** Annule une action : valeurs d'avant remises, ajout supprimé, suppression restaurée. Renvoie le nombre de lignes. */
export async function annuler(sb, e, journal) {
  const now = new Date().toISOString(); let n = 0;
  const maj = async (ch, ids) => { for (let i = 0; i < ids.length; i += 200) { const { error } = await sb.from("collection_items").update({ ...ch, updated_at: now }).in("id", ids.slice(i, i + 200)); if (error) throw error; } n += ids.length; };
  for (const o of [...(e.ops || [])].reverse()) {
    if (o.t === "maj") await maj(o.avant, o.ids);
    else if (o.t === "ajout") await maj({ deleted: true }, o.ids);
    else if (o.t === "suppr") await maj({ deleted: !o.on }, o.ids);
  }
  await sb.from("historique").update({ annule_at: now }).eq("id", e.id);
  // l'annulation est notée comme une action (on peut l'annuler à son tour)
  const inv = (e.ops || []).map((o) => o.t === "maj" ? { t: "maj", ids: o.ids, avant: o.apres, apres: o.avant } : o.t === "ajout" ? { t: "suppr", ids: o.ids, on: true } : { t: "suppr", ids: o.ids, on: !o.on });
  if (journal) await sb.from("historique").insert({ id: id(), at: now, source: journal, label: _t("core.histAnnulation", e.label), ops: inv }).then(() => {}, () => {});
  return n;
}
