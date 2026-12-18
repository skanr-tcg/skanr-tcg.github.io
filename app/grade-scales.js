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
