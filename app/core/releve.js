/* SkanR — lignes de commande d'une relève Cardmarket (export CSV des commandes payées, lu par l'extension
   BetterCardMarket). Partagé par le site (pc/releve.js) et l'appli téléphone (page Commandes). */
const LANG = { Français: "French", French: "French", Anglais: "English", English: "English", Allemand: "German", German: "German", Italien: "Italian", Italian: "Italian",
  Espagnol: "Spanish", Spanish: "Spanish", Portugais: "Portuguese", Portuguese: "Portuguese", Japonais: "Japanese", Japanese: "Japanese", Coréen: "Korean", Korean: "Korean" };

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
