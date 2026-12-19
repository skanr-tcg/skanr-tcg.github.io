import { _t } from "../i18n/i18n.js?v=1";
/* SkanR — encart de prix : calculs partagés par le site (fiche carte) et l'appli mobile.
   Les offres viennent de l'extension (lecteur-fiche.js : une fiche Cardmarket filtrée par langue, édition, signée)
   ou du relevé partagé (table prix_releves). Prix en centimes.
   - autoPricing() : même règle que l'Auto-Pricing de l'extension (content.js, calculer()) : offres triées par prix,
     les N premières, moyenne / moyenne sans extrêmes / la moins chère, × coefficient, arrondi, plancher, plafond,
     minimum d'offres ; tes propres offres exclues ; filtre « pays du vendeur » si réglé. En plus, ici : état minimum
     (sur la fiche, l'Auto-Pricing le filtre par minCondition), vendeurs pros seulement, « sous le 1er pro ».
   - grilleEtats() : prix juste par état, façon CardNexus (enquête du 2026-12-04) : offre la moins chère de l'état × 1,05,
     arrondie au 0,05 € inférieur, jamais au-dessus de l'état meilleur. */
export const ETATS = ["MT", "NM", "EX", "GD", "LP", "PL", "PO"];
export const RANG = Object.fromEntries(ETATS.map((e, i) => [e, i]));
export const REGLES_DEFAUT = { calcul: "moy", n: 10, coef: 1.05, arrondi: 0.01, plancher: 0.02, plafond: "", minOffres: 3, pays: false, paysId: "12", paysNom: "France" };
/** Identifiants de langue du filtre « language » de Cardmarket. */
export const CM_LANG_ID = { English: 1, French: 2, German: 3, Spanish: 4, Italian: 5, Japanese: 7, Portuguese: 8, Korean: 10 };
const norm = (s) => String(s || "").trim().toLowerCase();

export function descRegle(r) {
  if (r.calcul === "souspro") return _t("core.1erVendeurPro", String(r.coef).replace(".", ","));
  const c = r.calcul === "bas" ? _t("core.offreLaMoinsChere") : r.calcul === "moyx" ? _t("core.moyenneDesPremieresOffresSans", r.n) : _t("core.moyenneDesPremieresOffres", r.n);
  return `${c} × ${String(r.coef).replace(".", ",")}`;
}

/** opts : { etatMin: "NM", proSeul: false, sousPro: false } → { prix, base, n, utilises: Set d'index } ou { raison } */
export function autoPricing(offres, regles, opts = {}) {
  const r = { ...REGLES_DEFAUT, ...(regles || {}) };
  const rangMax = RANG[opts.etatMin] ?? 99;
  const candidats = offres.map((o, i) => ({ ...o, i })).filter((o) => !o.moi && (RANG[o.etat] ?? 99) <= rangMax
    && (!r.pays || norm(o.pays) === norm(r.paysNom)) && (!opts.proSeul || o.pro)).sort((a, b) => a.prix - b.prix);
  const pas = Math.max(1, Math.round(r.arrondi * 100)), plancher = Math.max(Math.round(r.plancher * 100), 2);
  if (opts.sousPro || r.calcul === "souspro") {   // règle « Sous le 1er vendeur pro » de l'Auto-Pricing (coefficient), ou bouton de l'encart (−1 %)
    const p1 = candidats.find((o) => o.pro);
    if (!p1) return { raison: _t("core.aucunVendeurProSurLa"), utilises: new Set() };
    const c = Math.max(Math.floor(p1.prix * (r.calcul === "souspro" ? r.coef : 0.99) / pas) * pas, plancher);
    return { prix: c, base: p1.prix, n: 1, utilises: new Set([p1.i]) };
  }
  const top = candidats.slice(0, r.n);
  if (top.length < r.minOffres) return { raison: _t("core.offreTrouveeMinimum", top.length, top.length > 1 ? "s" : "", top.length > 1 ? "s" : "", r.minOffres), utilises: new Set(top.map((o) => o.i)) };
  const px = top.map((o) => o.prix);
  let base;
  if (r.calcul === "bas") base = px[0];
  else { const p = r.calcul === "moyx" && px.length >= 3 ? px.slice(1, -1) : px; base = p.reduce((s, x) => s + x, 0) / p.length; }
  const c = Math.max(Math.round(base * r.coef / pas) * pas, plancher);
  if (r.plafond !== "" && r.plafond != null && c > r.plafond * 100) return { raison: _t("core.prixCalculeAuDessusDu", r.plafond), utilises: new Set(top.map((o) => o.i)) };
  return { prix: c, base: Math.round(base), n: top.length, utilises: new Set(top.map((o) => o.i)) };
}

/** { MT: { bas, n, juste }, … } sur les offres d'une langue (tes propres offres exclues). */
export function grilleEtats(offres) {
  const g = {};
  for (const e of ETATS) {
    const l = offres.filter((o) => !o.moi && o.etat === e).map((o) => o.prix);
    g[e] = l.length ? { bas: Math.min(...l), n: l.length, juste: Math.floor(Math.min(...l) * 1.05 / 5) * 5 } : { n: 0 };
  }
  let plafond = Infinity;   // un état ne vaut jamais plus qu'un meilleur état
  for (const e of ETATS) { if (g[e].juste != null) { g[e].juste = Math.min(g[e].juste, plafond); plafond = g[e].juste; } }
  return g;
}

/** Ce qui part dans le relevé partagé : chiffres seulement, aucun pseudo de vendeur. */
export const offresPartagees = (offres) => offres.filter((o) => !o.moi).slice(0, 30)
  .map((o) => ({ p: o.prix, e: o.etat, l: o.langue, q: o.qte, c: o.pays, pro: o.pro || "", fe: !!o.premiere }));
export const offresDepuisReleve = (l) => (l || []).map((o) => ({ prix: o.p, etat: o.e, langue: o.l, qte: o.q, pays: o.c, pro: o.pro, premiere: o.fe }));

export const ageTexte = (at) => {
  const m = Math.max(0, Math.round((Date.now() - new Date(at).getTime()) / 60000));
  return m < 1 ? _t("core.instant") : m < 60 ? _t("core.ilMin", m) : m < 48 * 60 ? _t("core.il2", Math.round(m / 60)) : _t("core.il", Math.round(m / 1440));
};
/** Au-delà, l'appli n'affiche plus le prix relevé (rien plutôt que faux). */
export const RELEVE_MAX_JOURS = 7;
