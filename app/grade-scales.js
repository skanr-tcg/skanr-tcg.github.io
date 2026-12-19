import { _t, LOCALE } from "./i18n/i18n.js?v=1";
/* Barèmes de centrage : part maximale du côté le plus large (en %), recto puis verso.
   PSA : page officielle (psacard.com/gradingstandards, lue le 2026-12-18).
   CGC : page officielle (cgccards.com/card-grading/grading-scale) ; verso non précisé → 90 par défaut.
   BGS : site Beckett illisible par robot, chiffres des guides concordants (à reconfirmer).
   PCA : pas de barème de centrage publié ; « même base que les échelles américaines » (FAQ PCA) → calqué sur
   CGC, et sa règle de note finale (fiche « subgrades ») ne fait guère baisser la note pour un centrage ≥ 9. */
export const SCALES = [
  { id: "psa", name: "PSA", official: true, rows: [
    [10, "Gem Mint 10", 55, 75], [9, "Mint 9", 60, 90], [8, "NM-MT 8", 65, 90], [7, "NM 7", 70, 90],
    [6, "EX-MT 6", 80, 90], [5, "EX 5", 85, 90], [4, "VG-EX 4", 85, 90], [3, "VG 3", 90, 90]] },
  { id: "bgs", name: "BGS", official: false, sub: true, rows: [
    [10, "Pristine 10", 51, 55], [9.5, "Gem Mint 9.5", 55, 60], [9, "Mint 9", 60, 80], [8.5, "NM-MT+ 8.5", 60, 90],
    [8, "NM-MT 8", 65, 95], [7, "NM 7", 70, 95], [6, "EX-MT 6", 75, 95], [5, "EX 5", 80, 95]] },
  { id: "cgc", name: "CGC", official: true, rows: [
    [10.5, "Pristine 10", 51, 60], [10, "Gem Mint 10", 55, 75], [9, "Mint 9", 60, 90], [8, "NM/Mint 8", 65, 90],
    [7, "NM 7", 70, 90], [6, "Ex/NM 6", 75, 90], [4.5, "VG/Ex+ 4.5", 85, 90], [3.5, "VG+ 3.5", 90, 90]] },
  { id: "pca", name: "PCA", official: false, sub: true, rows: [
    [10.5, "10+ Collector", 51, 60], [10, "10 Gem Mint", 55, 75], [9.5, "9,5 Neuf", 58, 80], [9, "9 Mint", 60, 90],
    [8, "8 Excellent - Near mint", 65, 90], [7, "7", 70, 90], [6, "6", 75, 90], [5, "5", 85, 90]] },
];

/* Note maximale permise par le centrage. front / back = part du côté le plus large, pire des deux axes.
   Renvoie { row, borderline } : borderline = la mesure est à moins de son incertitude du seuil. */
export function capFor(scale, front, back, err = 0) {
  const fits = (r, f, b) => f <= r[2] && (b == null || b <= r[3]);
  const i = scale.rows.findIndex((r) => fits(r, front, back));
  const row = i < 0 ? null : scale.rows[i];
  // la note juste au-dessus serait-elle atteinte avec une erreur de mesure défavorable ? et la note obtenue tient-elle ?
  const up = i > 0 ? scale.rows[i - 1] : i < 0 ? scale.rows[scale.rows.length - 1] : null;
  const better = up && fits(up, front - err, back == null ? null : back - err);
  const worse = row && !fits(row, front + err, back == null ? null : back + err);
  return { row, borderline: !!(better || worse), up: better ? up : null };
}

/* ---------- V2 : coins, bords, surface et note finale (estimations, aucune société ne publie de formule) ----------
   Verdicts : 0 net, 1 léger, 2 marqué (null = pas jugé, compté net). Repères des guides PSA / BGS : un coin ou un bord
   à peine blanchi ≈ 9 ; plusieurs ≈ 8-8,5 ; usure nette ≈ 7 ; plusieurs ≈ 6 ; davantage ≈ 5. */
export function wearGrade(list) {
  const n1 = list.filter((v) => v === 1).length, n2 = list.filter((v) => v === 2).length;
  return n2 >= 3 ? 5 : n2 === 2 ? 6 : n2 === 1 ? 7 : n1 >= 4 ? 8 : n1 >= 2 ? 8.5 : n1 === 1 ? 9 : 10;
}
// note maximale selon le défaut de surface : [léger, marqué]
export const SURFACE = [
  { id: "scratch", label: _t("grade.rayuresHoloRayeOuTerni"), caps: [9, 7] },
  { id: "print", label: _t("grade.defautImpressionPointLigneEncre"), caps: [9, 8] },
  { id: "stain", label: _t("grade.tachesTracesMarquesEncreOu"), caps: [8.5, 6] },
  { id: "dent", label: _t("grade.enfoncementBosseTraceOngle"), caps: [7, 5] },
  { id: "crease", label: _t("grade.pliOuCarteCornee"), caps: [5, 3] },
];
export function surfaceGrade(sel) {
  let g = 10, n = 0;
  for (const it of SURFACE) { const v = sel[it.id]; if (v) { g = Math.min(g, it.caps[v - 1]); n++; } }
  return n >= 2 ? Math.max(1, g - 0.5 * (n - 1)) : g; // plusieurs défauts : un demi-point de moins par défaut en plus
}
const NAMES = {
  psa: { 10: "Gem Mint 10", 9: "Mint 9", 8.5: "NM-MT+ 8,5", 8: "NM-MT 8", 7.5: "NM+ 7,5", 7: "NM 7", 6.5: "EX-MT+ 6,5", 6: "EX-MT 6", 5.5: "EX+ 5,5", 5: "EX 5", 4.5: "VG-EX+ 4,5", 4: "VG-EX 4", 3.5: "VG+ 3,5", 3: "VG 3", 2.5: "Good+ 2,5", 2: "Good 2", 1.5: "Fair 1,5", 1: "Poor 1" },
  bgs: { 10: "Pristine 10", 9.5: "Gem Mint 9,5", 9: "Mint 9", 8.5: "NM-MT+ 8,5", 8: "NM-MT 8", 7.5: "NM+ 7,5", 7: "NM 7", 6.5: "EX-MT+ 6,5", 6: "EX-MT 6", 5.5: "EX+ 5,5", 5: "EX 5" },
  cgc: { 10: "Gem Mint 10", 9.5: "Mint+ 9,5", 9: "Mint 9", 8.5: "NM/Mint+ 8,5", 8: "NM/Mint 8", 7.5: "NM+ 7,5", 7: "NM 7", 6.5: "Ex/NM+ 6,5", 6: "Ex/NM 6", 5.5: "Ex+ 5,5", 5: "Ex 5" },
  pca: { 10.5: "10+ Collector", 10: "10 Gem Mint", 9.5: "9,5 Neuf", 9: "9 Mint", 8: "8 Excellent - Near mint" },
};
const half = (v) => Math.floor(v * 2 + 1e-9) / 2;
/* Note finale. sub = { center (numéro de la ligne du barème de centrage), corners, edges, surface }.
   PSA, CGC : la plus basse décide. BGS : moyenne, au plus 1 point au-dessus de la sous-note la plus basse (FAQ
   Beckett : « la plus basse pèse le plus »). PCA : organigramme de la fiche « sous-notes ». */
export function finalGrade(scale, sub) {
  const ecs = Math.min(sub.corners, sub.edges, sub.surface), c = sub.center;
  let v;
  if (scale.id === "psa") { v = Math.min(c, ecs); v = v >= 9 ? Math.floor(v) : half(v); }
  else if (scale.id === "cgc") v = half(Math.min(Math.min(c, 10), ecs));
  else if (scale.id === "bgs") { const all = [Math.min(c, 10), sub.corners, sub.edges, sub.surface]; v = Math.min(half(all.reduce((a, b) => a + b) / 4), Math.min(...all) + 1); }
  else { // PCA
    const subs = [Math.min(c, 10), sub.corners, sub.edges, sub.surface], tens = subs.filter((x) => x >= 10).length;
    v = c >= 10.5 && ecs >= 10 ? 10.5 : tens === 4 || (tens === 3 && Math.min(...subs) >= 9.5) ? 10 : ecs >= 10 ? (c >= 9 ? 10 : 9.5) : Math.min(ecs, c + 1);
    v = v > 9.5 ? v : v >= 9 ? half(v) : Math.floor(v);
  }
  const lim = [["center", c], ["corners", sub.corners], ["edges", sub.edges], ["surface", sub.surface]].filter(([, x]) => x <= v + 0.25 && x < 10).map(([k]) => k);
  return { v, label: NAMES[scale.id][v] || String(v).replace(".", ","), lim };
}
/* numéro de la ligne de centrage (sous-barème) ; sous la dernière ligne : un cran plus bas */
export const centerSub = (scale, cap) => (cap.row ? cap.row[0] : Math.max(1, scale.rows[scale.rows.length - 1][0] - 1));
