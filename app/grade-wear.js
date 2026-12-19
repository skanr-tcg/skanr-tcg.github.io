import { _t, LOCALE } from "./i18n/i18n.js?v=1";
/* Pré-grading V2 : coins et bords. Lus directement sur la photo (pleine résolution si possible), en millimètres de
   la carte, autour de la découpe trouvée pour le centrage.
   - blanchiment : pixels nettement plus clairs que la bordure, collés à la découpe (le carton blanc qui apparaît
     quand l'encre s'use) ;
   - manques : la couleur du fond qui entre dans la carte (bord ébréché, coin arrondi par l'usure).
   Le fond doit être sombre : sur un fond clair, le blanchiment se confond avec lui (signalé). */
import { photoSampler, median, cdist, CARD_W, CARD_H } from "./grade-measure.js";

export const CORNERS = ["tl", "tr", "br", "bl"];
export const CORNER_LBL = { tl: _t("grade.hautGauche"), tr: _t("grade.hautDroit"), br: _t("grade.basDroit"), bl: _t("grade.basGauche") };
const lum = (r, g, b) => 0.299 * r + 0.587 * g + 0.114 * b;
const BOX = 5, OUT = 1; // coin : carré de 5 mm, dont 1 mm hors de la carte
// masque : 0 carte, 1 manque (couleur du fond dans la carte), 2 blanchiment, 3 hors de la carte
export const M_MISS = 1, M_WHITE = 2, M_OUT = 3;

function stats(px, ref) { // seuil de bruit autour de la couleur de référence
  const d = px.map((p) => cdist(p[0], p[1], p[2], ref)), m = median(d), mad = median(d.map((v) => Math.abs(v - m)));
  return m + 5 * 1.4826 * mad;
}
const med3 = (px) => [median(px.map((p) => p[0])), median(px.map((p) => p[1])), median(px.map((p) => p[2]))];

/* ---------- un coin ---------- */
function corner(smp, id, P) {
  const N = Math.round(BOX * P), X0 = id === "tl" || id === "bl" ? -OUT : CARD_W - BOX + OUT, Y0 = id === "tl" || id === "tr" ? -OUT : CARD_H - BOX + OUT;
  const fx = id === "tr" || id === "br", fy = id === "br" || id === "bl"; // u, v = profondeur depuis chaque bord
  const image = new ImageData(N, N), d = image.data, U = new Float32Array(N), V = new Float32Array(N), tmp = [0, 0, 0];
  for (let i = 0; i < N; i++) { const X = X0 + (i + 0.5) / P, Y = Y0 + (i + 0.5) / P; U[i] = fx ? CARD_W - X : X; V[i] = fy ? CARD_H - Y : Y; }
  const refPx = [], bgPx = [];
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    smp(X0 + (x + 0.5) / P, Y0 + (y + 0.5) / P, tmp); const k = (y * N + x) * 4;
    d[k] = tmp[0]; d[k + 1] = tmp[1]; d[k + 2] = tmp[2]; d[k + 3] = 255;
    const u = U[x], v = V[y];
    if ((u > 0.7 && u < 1.2 && v > 2.6 && v < 3.9) || (v > 0.7 && v < 1.2 && u > 2.6 && u < 3.9)) refPx.push([tmp[0], tmp[1], tmp[2]]);
    else if ((u < -0.4 || v < -0.4) && u > -0.95 && v > -0.95) bgPx.push([tmp[0], tmp[1], tmp[2]]);
  }
  const ref = med3(refPx), bg = med3(bgPx), dBR = cdist(...bg, ref), thrRef = Math.max(45, stats(refPx, ref)), Lref = lum(...ref);
  const mask = new Uint8Array(N * N);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const j = y * N + x, k = j * 4, u = U[x], v = V[y];
    if (u < 0 || v < 0) { mask[j] = M_OUT; continue; }
    const r = d[k], g = d[k + 1], b = d[k + 2], dbg = cdist(r, g, b, bg), dref = cdist(r, g, b, ref);
    if (dBR > 40 && dbg < Math.min(0.5 * dBR, dref)) mask[j] = M_MISS;
    else if (lum(r, g, b) - Lref > 30 && dref > thrRef && dbg > 30) mask[j] = M_WHITE;
  }
  // le blanchiment ne compte que collé à la découpe (à moins de 0,6 mm d'un manque ou de l'extérieur) : pas l'illustration
  const sx = fx ? 1 : -1, sy = fy ? 1 : -1, R = Math.round(0.6 * P), Rd = Math.round(0.42 * P);
  const at = (x, y) => (x < 0 || y < 0 || x >= N || y >= N ? M_OUT : mask[y * N + x]);
  const gone = (m) => m === M_OUT || m === M_MISS;
  let white = 0, miss = 0;
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const j = y * N + x, u = U[x], v = V[y];
    if (mask[j] === M_MISS && u <= 4 && v <= 4) miss++;
    if (mask[j] !== M_WHITE) continue;
    if (gone(at(x + sx * R, y)) || gone(at(x, y + sy * R)) || gone(at(x + sx * Rd, y + sy * Rd))) white++;
    else mask[j] = 0;
  }
  const area = miss / (P * P); // mm² de « manque » dans le carré de 4 mm : l'arrondi du coin + l'usure
  return { id, image, mask, N, P, X0, Y0, ref, bg, reliable: dBR > 40 && lum(...bg) < 110, whitePx: white, whiteMm2: white / (P * P), radius: Math.sqrt(area / (1 - Math.PI / 4)) };
}

/* ---------- un bord (sans les coins) ---------- */
const T0 = 4, D0 = -0.8, D1 = 1.4; // les 4 premiers mm sont ceux du coin
function edge(smp, side, P, native) {
  const len = side === "left" || side === "right" ? CARD_H : CARD_W, NT = Math.round((len - 2 * T0) * P), ND = Math.round((D1 - D0) * P);
  const toMm = side === "left" ? (t, dp) => [dp, t] : side === "right" ? (t, dp) => [CARD_W - dp, t] : side === "top" ? (t, dp) => [t, dp] : (t, dp) => [t, CARD_H - dp];
  const image = new ImageData(NT, ND), d = image.data, tmp = [0, 0, 0], refPx = [], bgPx = [];
  for (let y = 0; y < ND; y++) { const dp = D0 + (y + 0.5) / P;
    for (let x = 0; x < NT; x++) { const [X, Y] = toMm(T0 + (x + 0.5) / P, dp); smp(X, Y, tmp); const k = (y * NT + x) * 4;
      d[k] = tmp[0]; d[k + 1] = tmp[1]; d[k + 2] = tmp[2]; d[k + 3] = 255;
      if (x % 3 === 0) { if (dp > 0.8 && dp < 1.3) refPx.push([tmp[0], tmp[1], tmp[2]]); else if (dp > -0.75 && dp < -0.35) bgPx.push([tmp[0], tmp[1], tmp[2]]); } } }
  const ref = med3(refPx), bg = med3(bgPx), dBR = cdist(...bg, ref), thrRef = Math.max(45, stats(refPx, ref)), Lref = lum(...ref);
  const mask = new Uint8Array(NT * ND), y0 = Math.round(-D0 * P), dMin = Math.max(0.06, 1.5 / native);
  const yW0 = Math.round((dMin - D0) * P), yW1 = Math.round((0.7 - D0) * P), yChip = Math.round((0.25 - D0) * P);
  const need = Math.max(1, Math.round(0.06 * P)), colW = new Uint8Array(NT), colC = new Uint8Array(NT);
  for (let y = 0; y < ND; y++) for (let x = 0; x < NT; x++) {
    const j = y * NT + x, k = j * 4;
    if (y < y0) { mask[j] = M_OUT; continue; }
    const r = d[k], g = d[k + 1], b = d[k + 2], dbg = cdist(r, g, b, bg), dref = cdist(r, g, b, ref);
    if (dBR > 40 && dbg < Math.min(0.5 * dBR, dref)) mask[j] = M_MISS;
    else if (y >= yW0 && y <= yW1 && lum(r, g, b) - Lref > 30 && dref > thrRef && dbg > 30) mask[j] = M_WHITE;
  }
  for (let x = 0; x < NT; x++) {
    let n = 0; for (let y = yW0; y <= yW1; y++) if (mask[y * NT + x] === M_WHITE) n++;
    colW[x] = n >= need ? 1 : 0;
    colC[x] = mask[yChip * NT + x] === M_MISS ? 1 : 0; // le fond entre à plus de 0,25 mm : bord ébréché
  }
  // les mesures du contour ne sont pas parfaites : on ne garde un manque que s'il est court (une encoche), pas tout le long
  if (colC.reduce((a, v) => a + v, 0) > NT * 0.3) colC.fill(0);
  const runs = (col) => { // suites de colonnes touchées, trous de moins de 0,3 mm fusionnés, 0,12 mm au moins
    const out = [], G = Math.round(0.3 * P); let s = -1, last = -1;
    const push = () => { if (last - s + 1 >= 0.12 * P) out.push([T0 + s / P, T0 + (last + 1) / P]); };
    for (let x = 0; x < NT; x++) { if (col[x]) { if (s < 0) s = x; last = x; } else if (s >= 0 && x - last > G) { push(); s = -1; } }
    if (s >= 0) push(); return out; };
  const spots = runs(colW).map((r) => ({ t0: r[0], t1: r[1], kind: "white" }))
    .concat(runs(colC).filter((r) => r[1] - r[0] <= 3).map((r) => ({ t0: r[0], t1: r[1], kind: "chip" }))); // manque de plus de 3 mm : contour mal recollé
  spots.sort((a, b) => (b.t1 - b.t0) - (a.t1 - a.t0));
  const total = spots.reduce((a, s) => a + s.t1 - s.t0, 0);
  return { side, image, mask, NT, ND, P, len, ref, bg, reliable: dBR > 40 && lum(...bg) < 110, spots, total, d0: D0, t0: T0 };
}

/* ---------- verdicts proposés (0 net, 1 léger, 2 marqué ; null = à juger à l'œil : fond trop clair) ---------- */
function cornerSev(c, rRef) {
  const ex = rRef ? c.radius - rRef : 0;
  const w = c.whitePx >= 6 ? c.whiteMm2 : 0; // quelques pixels isolés : bruit
  return w >= 0.25 || ex > 0.9 ? 2 : w >= 0.03 || ex > 0.45 ? 1 : 0;
}
const edgeSev = (e) => (e.total < 0.25 ? 0 : e.total < 2.5 && e.spots.length <= 4 ? 1 : 2);

export function analyseWear(det, quality) {
  const smp = photoSampler(det), native = quality.native;
  const Pc = Math.max(12, Math.min(40, Math.round(native))), Pe = Math.max(10, Math.min(24, Math.round(native)));
  const corners = {}, edges = {};
  for (const id of CORNERS) corners[id] = corner(smp, id, Pc);
  for (const s of ["left", "right", "top", "bottom"]) edges[s] = edge(smp, s, Pe, native);
  // arrondi « normal » : celui de la majorité des coins de la carte ; un coin nettement plus arrondi est usé
  const rs = CORNERS.map((id) => corners[id]).filter((c) => c.reliable).map((c) => c.radius);
  const rRef = rs.length >= 3 ? median(rs) : null;
  for (const id of CORNERS) { const c = corners[id]; c.extra = rRef ? c.radius - rRef : 0; c.auto = c.reliable ? cornerSev(c, rRef) : null; c.sev = c.auto; }
  for (const s in edges) { const e = edges[s]; e.auto = e.reliable ? edgeSev(e) : null; e.sev = e.auto; }
  const reliable = CORNERS.every((id) => corners[id].reliable) && Object.values(edges).every((e) => e.reliable);
  return { corners, edges, reliable, rRef };
}
