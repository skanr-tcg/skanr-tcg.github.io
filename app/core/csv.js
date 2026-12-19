import { _t } from "../i18n/i18n.js?v=1";
/* SkanR — CSV Cardmarket (même format que l'export de l'appli et que l'export de stock de Cardmarket).
   Lecture : export de stock Cardmarket, CSV de l'appli SkanR, CSV PowerTools au même format.
   Écriture : fichier accepté par « Lister en masse » et par BetterCardMarket. Règles reprises d'app.js (export / import). */
import { GAMES, dataFor, candidatesFor, cmPrice, priceRow, shownPrice } from "./games.js";

export const LANGS = ["French", "English", "German", "Italian", "Spanish", "Portuguese", "Japanese"];   // Japanese : Pokémon JP
export const CONDS = ["MT", "NM", "EX", "GD", "LP", "PL", "PO"];
export const REGION_OF = { French: "FR", English: "EN", German: "DE", Italian: "IT", Spanish: "SP", Portuguese: "PT", Japanese: "JP" };
const HEAD = ["cardmarketId", "quantity", "name", "set", "setCode", "cn", "condition", "language", "isFirstEd", "isSigned", "price", "comment", "nameDE", "nameES", "nameFR", "nameIT", "rarity", "listedAt", "idExpansion"];
const q = (v) => '"' + String(v ?? "").replace(/"/g, '""') + '"';

/** Lecteur CSV tolérant (virgules ou points-virgules, guillemets, retours à la ligne dans une cellule). */
export function parseCsv(text) {
  text = String(text).replace(/^﻿/, "");
  const rows = []; let row = [], cell = "", inQ = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQ) { if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else inQ = false; } else cell += c; }
    else if (c === '"') inQ = true;
    else if (c === "," || c === ";") { row.push(cell); cell = ""; }
    else if (c === "\n" || c === "\r") { if (c === "\r" && text[i + 1] === "\n") i++; row.push(cell); rows.push(row); row = []; cell = ""; }
    else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some((x) => x !== ""));
}

const splitKey = (k) => { const i = String(k).lastIndexOf("-"); return i < 0 ? [k, ""] : [k.slice(0, i), k.slice(i + 1)]; };
const cleanCmName = (n) => String(n || "").replace(/\s*\(V\.\d+[^)]*\)\s*$/, "").replace(/^"+|"+$/g, "").trim();

/** Produit Cardmarket exact d'une carte de la collection, ou "" si on ne sait pas trancher entre plusieurs versions. */
export function cmIdOf(it) {
  if (it.cm_id) return it.cm_id;
  const a = it.extra?.cm; if (Array.isArray(a) && a.length === 1) return a[0];
  if (!it.rarity) return "";
  const rows = dataFor(it.game)?.prints?.[it.card_key] || [];
  const same = rows.filter((r) => r[2] === it.rarity);
  const row = rows.find((r) => r[0] === it.extra?.card && r[2] === it.rarity) || (same.length === 1 ? same[0] : undefined);
  if (row && typeof row[3] === "number" && row[3]) return row[3];
  if (row && Array.isArray(row[3]) && row[3].length === 1) return row[3][0];
  if (row && Array.isArray(row[3]) && row[3].length > 1 && Array.isArray(row[5]) && row[5][0] === "normale") return row[3][0];   // Pokémon JP : la carte normale, pas un motif
  if (row && Array.isArray(row[3]) && row[3].length > 1) return Math.max(...row[3]);   // version non choisie : la plus récente, comme l'appli par défaut
  return "";
}

/* ---------- règle de prix de l'export ---------- */
/** Règle de prix : keep = garder « mon prix » quand il existe ; src = cote du jour (trend) ou « à partir de » (low) ;
    ou none = prix laissé vide (l'Auto-Pricing de Cardmarket / BetterCardMarket s'en charge) ;
    pct = pourcentage appliqué ; round = cent | x9 | 49 ; min = prix minimum par rareté. */
export const DEFAULT_RULE = { v: 2, keep: true, src: "none", pct: 100, round: "cent", min: { "Common": 0.1, "Rare": 0.2, "Super Rare": 0.3, "Ultra Rare": 0.5, "Secret Rare": 1 } };
/** Règle enregistrée (localStorage « pc-rule ») ; les anciennes règles (sans v: 2) repassent en « prix vide » par défaut. */
export function savedRule(json) {
  let s = {}; try { s = JSON.parse(json || "{}") || {}; } catch {}
  if (s.v !== 2) { delete s.src; s.v = 2; }
  delete s._t;
  return Object.assign(structuredClone(DEFAULT_RULE), s);
}
const roundPrice = (v, m) => m === "x9" ? Math.max(0.09, Math.floor(v * 10) / 10 + 0.09) : m === "49" ? (v - Math.floor(v) <= 0.49 ? Math.floor(v) + 0.49 : Math.floor(v) + 0.99) : Math.round(v * 100) / 100;
const minFor = (rule, r) => +(rule.min?.[r] ?? (/Secret|Ultimate|Starlight|Quarter|Platinum|Prismatic/.test(r) ? rule.min?.["Secret Rare"] : 0) ?? 0) || 0;
/** Prix exporté d'une carte : {price, src} — « mon prix » si la règle le garde, sinon la cote × %, arrondie, au moins le minimum de sa rareté. */
export function priceFor(it, rule = DEFAULT_RULE) {
  if (it.price != null && rule.keep) return { price: Number(it.price), src: _t("core.monPrix") };
  if (rule.src === "none") return { price: null, src: _t("core.videAutoPricing") };
  const id = cmIdOf(it), row = id ? priceRow(id) : null;
  const b = rule.src === "low" ? row?.[1] : shownPrice(row) ?? cmPrice(it.extra?.cm)?.lo;
  if (b == null) return { price: null, src: _t("core.sansCote") };
  let p = roundPrice(b * rule.pct / 100, rule.round), src = rule.src === "low" ? _t("core.partirDe") : _t("core.cote");
  const mn = minFor(rule, it.rarity);
  if (mn && p < mn) { p = mn; src = "minimum"; }
  return { price: p, src };
}

/** CSV Cardmarket d'une liste de cartes (un seul jeu par fichier). Lignes identiques regroupées (quantités additionnées). */
export function buildCardmarketCsv(list, rule = DEFAULT_RULE) {
  const groups = new Map(); let missing = 0, noPrice = 0;
  for (const it of list) {
    const id = cmIdOf(it), { price } = priceFor(it, rule);
    if (!id) missing += it.qty; if (price == null && rule.src !== "none") noPrice += it.qty;
    const k = [id || it.card_key, it.rarity, it.lang, it.first_ed, it.foil, it.condition, price, it.comment].join("|");
    const g = groups.get(k); if (g) g.qty += it.qty; else groups.set(k, { it, id, price, qty: it.qty });
  }
  // mêmes colonnes que l'export Cardmarket de chaque jeu : « isFoil » (Riftbound, Magic), aucune (One Piece), sinon « isFirstEd »
  const g0 = list[0]?.game || "ygo", one = list.every((it) => it.game === g0);
  const flag = !one ? "isFirstEd" : ["rb", "mg"].includes(g0) ? "isFoil" : g0 === "op" ? "" : "isFirstEd";
  const head = flag ? HEAD.map((h) => (h === "isFirstEd" ? flag : h)) : HEAD.filter((h) => h !== "isFirstEd");
  const lines = [head.map(q).join(",")];
  for (const { it, id, price, qty } of groups.values()) {
    const [prefix, cn] = splitKey(it.card_key);
    const cells = [id, qty, it.extra?.nameEN || it.name, it.set_name, prefix, cn, it.condition || "NM", it.lang, (flag === "isFoil" ? it.foil : it.first_ed) ? "true" : "", it.signed ? "true" : "",
      price != null ? price.toFixed(2) : "", it.comment, "", "", it.extra?.nameFR || "", "", it.extra?.sealed ? "" : it.rarity, "", (id && dataFor(it.game)?.exp?.[id]) || ""];
    if (!flag) cells.splice(HEAD.indexOf("isFirstEd"), 1);
    lines.push(cells.map(q).join(","));
  }
  return { csv: "﻿" + lines.join("\r\n") + "\r\n", lines: groups.size, missing, noPrice };
}

/** Code de la base d'un produit Cardmarket (« DON-OP01 »), ou "" ; table faite une fois par base chargée. */
const cmKeys = new WeakMap();
function keyOfCm(game, cmId) {
  const D = dataFor(game); if (!D) return "";
  let m = cmKeys.get(D);
  if (!m) { m = new Map(); for (const [k, rows] of Object.entries(D.prints)) for (const r of rows) for (const id of Array.isArray(r[3]) ? r[3] : [r[3]]) if (id && !m.has(id)) m.set(id, k); cmKeys.set(D, m); }
  return m.get(cmId) || "";
}

/** Lit un CSV Cardmarket / SkanR / PowerTools : lignes prêtes pour la collection (sans id ni source), et les lignes illisibles. */
export function readCardmarketCsv(text, game0 = "ygo") {
  const rows = parseCsv(text), head = (rows.shift() || []).map((h) => h.trim());
  if (!head.includes("cardmarketId") || !head.includes("quantity")) throw new Error("Ce fichier n'est pas un CSV Cardmarket (colonnes cardmarketId et quantity absentes).");
  const out = [], bad = [];
  rows.forEach((cells, n) => {
    const r = Object.fromEntries(head.map((h, i) => [h, cells[i] ?? ""]));
    // un export Pokémon de Cardmarket mélange les langues : les cartes japonaises vont dans « Pokémon JP » (sa base), les autres dans « Pokémon »
    const game = (game0 === "pk" || game0 === "pj") && dataFor("pk") && dataFor("pj") ? (r.language === "Japanese" ? "pj" : "pk") : game0;
    const setCode = String(r.setCode || "").toUpperCase().replace(/-[A-Z]$/, ""), cn = String(r.cn || "").trim(), cmId = parseInt(r.cardmarketId, 10) || 0;
    const qty = parseInt(r.quantity, 10) || 0;
    if (!qty || (!setCode && !cmId)) { bad.push({ line: n + 2, why: !qty ? _t("core.quantiteVide") : _t("core.niCodeDeSetNi"), raw: cells.join(" · ").slice(0, 80) }); return; }
    // code + numéro ; sinon (One Piece DON!! : pas de numéro) le code de la base d'après l'identifiant Cardmarket
    let key = setCode && cn ? `${setCode}-${cn}` : `CM${cmId}`;
    if (cmId && !dataFor(game)?.prints?.[key]) key = keyOfCm(game, cmId) || key;
    const cands = candidatesFor(key, game);
    const c = (cmId && cands.find((x) => (Array.isArray(x.cm) ? x.cm.includes(cmId) : x.cm === cmId))) || cands.find((x) => x.rarity === r.rarity) || (cands.length === 1 ? cands[0] : null);
    const D = dataFor(game), lang = LANGS.includes(r.language) ? r.language : "French";
    const nameEN = c ? D.cards[c.card][0] : cleanCmName(r.name), nameFR = (c && D.cards[c.card][1]) || cleanCmName(r.nameFR) || nameEN;
    out.push({
      line: n + 2, known: !!c, ambiguous: !c && cands.length > 1, cands,
      row: { game, card_key: key, code: setCode ? (game === "pj" ? `${setCode} ${cn}` : `${setCode}-${REGION_OF[lang] || "EN"}${cn}`) : "", cm_id: cmId || null,
        name: lang === "French" ? nameFR : nameEN, set_name: c?.set || r.set || setCode, rarity: r.rarity || c?.rarity || "",
        lang, condition: CONDS.includes(r.condition) ? r.condition : null, first_ed: !["rb", "mg", "op"].includes(game) && String(r.isFirstEd).toLowerCase() === "true",
        foil: (game === "rb" || game === "mg") && String(r.isFoil ?? (game === "rb" ? r.isFirstEd : "")).toLowerCase() === "true", signed: String(r.isSigned).toLowerCase() === "true",
        qty, price: parseFloat(String(r.price || "").replace(",", ".")) || null, comment: r.comment || "",
        extra: { card: c ? c.card : null, nameEN, nameFR } },
    });
  });
  return { rows: out, bad, head };
}

/** Le jeu d'un CSV, deviné d'après ses codes de set (le plus de cartes reconnues). */
export function guessGame(text, loaded) {
  const rows = parseCsv(text).slice(1, 200), head = parseCsv(text)[0] || [];
  const iS = head.indexOf("setCode"), iC = head.indexOf("cn"), iId = head.indexOf("cardmarketId");
  if ((iS < 0 || iC < 0) && iId < 0) return "ygo";
  let best = "ygo", n = -1;
  for (const g of loaded) { const D = dataFor(g); if (!D) continue;
    const k = rows.filter((r) => (iS >= 0 && iC >= 0 && D.prints[`${String(r[iS]).toUpperCase().replace(/-[A-Z]$/, "")}-${r[iC]}`])
      || (iId >= 0 && keyOfCm(g, parseInt(r[iId], 10) || 0))).length;
    if (k > n) { n = k; best = g; } }
  return best;
}
export { GAMES };
