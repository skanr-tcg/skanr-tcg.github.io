/* SkanR — quelle carte de la base montrer pour une ligne scannée ou importée (image, nom).
   Partagé par l'appli (app.js) et le site sur ordinateur (pc/store.js) : la même règle partout.

   La base est reconstruite chaque nuit et ses numéros de carte peuvent bouger : le numéro gardé au scan
   n'est cru que si la carte porte encore le même nom. Ordre :
     0. la carte de l'identifiant Cardmarket de la ligne (produit exact, comme l'extension BetterCardMarket), si elle porte ce nom ;
     1. la version de ce code dont le numéro et le nom sont ceux gardés ;
     2. une version de ce code au même nom et à la même rareté, puis au même nom ;
     3. le numéro gardé, si la carte a toujours ce nom (code absent de la base : jetons, promos…) ;
     4. une carte de la base au même nom (anglais, puis français) ;
     5. la première version de ce code qui a une image (le code fait foi quand le nom est inconnu ou différent).
   D : base du jeu (cards, prints) ; it : { key, card, cm, nameEN, nameFR, name, rarity }. Renvoie le numéro de carte ou null. */
const low = (s) => String(s || "").trim().toLowerCase();
const NAMES = new WeakMap();
function byName(D, n) {
  let m = NAMES.get(D);
  if (!m) { m = new Map(); D.cards.forEach((c, i) => { for (const x of [c[0], c[1]]) if (x && !m.has(low(x))) m.set(low(x), i); }); NAMES.set(D, m); }
  return m.get(low(n));
}
const CMS = new WeakMap();
function byCm(D, id) {
  let m = CMS.get(D);
  if (!m) { m = new Map(); for (const v of Object.values(D.prints || {})) for (const x of v) for (const c of [].concat(x[3] || [])) if (c) { const e = m.get(c); if (e == null) m.set(c, x[0]); else if (e !== x[0]) m.set(c, -1); } CMS.set(D, m); }
  const k = m.get(id); return k == null || k < 0 ? null : k;   // -1 : identifiant donné à plusieurs cartes dans la base, on ne s'y fie pas
}
export function pickCard(D, it) {
  if (!D?.cards) return null;
  const names = [it.nameEN, it.nameFR, it.name].filter(Boolean).map(low);
  const named = (k) => { const c = D.cards[k]; return !!c && names.length > 0 && (names.includes(low(c[0])) || (c[1] && names.includes(low(c[1])))); };
  const hasImg = (k) => !!D.cards[k]?.[2];
  const cm = Array.isArray(it.cm) ? (it.cm.length === 1 ? it.cm[0] : null) : it.cm;
  if (cm) { const k = byCm(D, +cm); if (k != null && (!names.length || named(k))) return k; }
  const list = (D.prints?.[it.key] || []).map((x) => ({ k: x[0], r: x[2] }));
  const hit = list.find((x) => x.k === it.card && named(x.k))
    || list.find((x) => named(x.k) && x.r === it.rarity && hasImg(x.k))
    || list.find((x) => named(x.k) && hasImg(x.k));
  if (hit) return hit.k;
  if (it.card != null && it.card >= 0 && named(it.card)) return it.card;
  for (const n of [it.nameEN, it.nameFR, it.name]) { if (!n) continue; const k = byName(D, n); if (k != null) return k; }
  const first = list.find((x) => hasImg(x.k)) || list[0];
  return first ? first.k : null;
}
