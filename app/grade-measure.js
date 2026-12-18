/* Pré-grading : mesure du centrage d'une carte sur une photo HD, entièrement sur le téléphone.
   1. repère la carte à basse résolution (couleur du fond, plus grande tache, quadrilatère d'aire maximale) ;
   2. affine les 4 bords sur la photo pleine résolution (gradient sous-pixel + droite robuste) ;
   3. redresse la carte (homographie) à une échelle fixe en pixels par mm ;
   4. mesure la largeur des 4 bordures imprimées (première rupture de couleur après la bordure, droite robuste).
   Pas de dépendance : fonctions pures sur des tableaux RGBA. */

export const CARD_W = 63, CARD_H = 88; // mm (format standard Pokémon / Magic)
const MAX_PIX = 12e6; // au-delà, la photo est réduite (limite des canvas sur iPhone ≈ 16,7 Mpx)

/* ---------- chargement ---------- */
export async function loadPhoto(file) {
  let src, w, h;
  try { src = await createImageBitmap(file); w = src.width; h = src.height; }
  catch { // HEIC très lourd ou vieux navigateur : passe par une balise <img>
    const url = URL.createObjectURL(file); src = new Image(); src.src = url;
    await src.decode(); URL.revokeObjectURL(url); w = src.naturalWidth; h = src.naturalHeight;
  }
  const k = w * h > MAX_PIX ? Math.sqrt(MAX_PIX / (w * h)) : 1;
  const W = Math.round(w * k), H = Math.round(h * k);
  const c = document.createElement("canvas"); c.width = W; c.height = H;
  const ctx = c.getContext("2d", { willReadFrequently: true });
  ctx.imageSmoothingQuality = "high"; ctx.drawImage(src, 0, 0, W, H); src.close?.();
  return { w: W, h: H, d: ctx.getImageData(0, 0, W, H).data, srcW: w, srcH: h, canvas: c };
}

function downscale(img, maxSide) {
  const k = Math.min(1, maxSide / Math.max(img.w, img.h)), w = Math.round(img.w * k), h = Math.round(img.h * k);
  const c = document.createElement("canvas"); c.width = w; c.height = h;
  const ctx = c.getContext("2d", { willReadFrequently: true }); ctx.imageSmoothingQuality = "high";
  ctx.drawImage(img.canvas, 0, 0, w, h);
  return { w, h, d: ctx.getImageData(0, 0, w, h).data, k };
}

/* ---------- outils ---------- */
const median = (a) => { if (!a.length) return NaN; const s = Float64Array.from(a).sort(); const m = s.length >> 1; return s.length & 1 ? s[m] : (s[m - 1] + s[m]) / 2; };
const cdist = (r, g, b, c) => Math.sqrt((r - c[0]) ** 2 + (g - c[1]) ** 2 + (b - c[2]) ** 2);
// échantillon bilinéaire RGB
function sample(img, x, y, out) {
  const { w, h, d } = img;
  if (x < 0) x = 0; else if (x > w - 1.001) x = w - 1.001;
  if (y < 0) y = 0; else if (y > h - 1.001) y = h - 1.001;
  const x0 = x | 0, y0 = y | 0, fx = x - x0, fy = y - y0, i = (y0 * w + x0) * 4, j = i + w * 4;
  for (let c = 0; c < 3; c++) {
    const a = d[i + c] + (d[i + 4 + c] - d[i + c]) * fx, b = d[j + c] + (d[j + 4 + c] - d[j + c]) * fx;
    out[c] = a + (b - a) * fy;
  }
  return out;
}

/* Droite robuste (moindres carrés totaux, on retire les points à plus de 2,5 MAD, 4 passes).
   Renvoie {p:[x,y] point, u:[ux,uy] direction, rms, n} */
function fitLine(pts) {
  let use = pts.slice(), line = null;
  for (let it = 0; it < 4 && use.length >= 3; it++) {
    let mx = 0, my = 0; for (const p of use) { mx += p[0]; my += p[1]; } mx /= use.length; my /= use.length;
    let sxx = 0, sxy = 0, syy = 0; for (const p of use) { const dx = p[0] - mx, dy = p[1] - my; sxx += dx * dx; sxy += dx * dy; syy += dy * dy; }
    const th = 0.5 * Math.atan2(2 * sxy, sxx - syy), u = [Math.cos(th), Math.sin(th)];
    const res = (p) => (p[0] - mx) * -u[1] + (p[1] - my) * u[0];
    const r = pts.map((p) => Math.abs(res(p))), mad = median(use.map((p) => Math.abs(res(p)))) || 0.3;
    line = { p: [mx, my], u, n: use.length };
    use = pts.filter((p, i) => r[i] <= Math.max(2.5 * 1.4826 * mad, 0.4));
    line.rms = Math.sqrt(use.reduce((s, p) => s + res(p) ** 2, 0) / Math.max(1, use.length));
    line.inliers = use.length / pts.length;
  }
  return line;
}
const intersect = (a, b) => {
  const det = a.u[0] * b.u[1] - a.u[1] * b.u[0]; if (Math.abs(det) < 1e-9) return null;
  const dx = b.p[0] - a.p[0], dy = b.p[1] - a.p[1], t = (dx * b.u[1] - dy * b.u[0]) / det;
  return [a.p[0] + a.u[0] * t, a.p[1] + a.u[1] * t];
};

function solve3(M, r) {
  const A = M.map((row, i) => [...row, r[i]]);
  for (let c = 0; c < 3; c++) { let p = c; for (let k = c + 1; k < 3; k++) if (Math.abs(A[k][c]) > Math.abs(A[p][c])) p = k;
    if (Math.abs(A[p][c]) < 1e-9) return null; [A[c], A[p]] = [A[p], A[c]];
    for (let k = 0; k < 3; k++) if (k !== c) { const f = A[k][c] / A[c][c]; for (let j = c; j < 4; j++) A[k][j] -= f * A[c][j]; } }
  return [A[0][3] / A[0][0], A[1][3] / A[1][1], A[2][3] / A[2][2]];
}

/* ---------- 1. repérage grossier ---------- */
function coarseQuad(sm) {
  const { w, h, d } = sm, n = w * h;
  const band = Math.max(2, Math.round(Math.min(w, h) * 0.03)), R = [], G = [], B = [], XY = [];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (x >= band && x < w - band && y >= band && y < h - band) continue;
    if ((x + y) % 3) continue; const i = (y * w + x) * 4; R.push(d[i]); G.push(d[i + 1]); B.push(d[i + 2]); XY.push([x / w, y / h]);
  }
  const bg = [median(R), median(G), median(B)];
  // fond = plan a + b·x + c·y par canal (dégradé de lumière, ombre) ajusté sur la bande du bord, sans les valeurs aberrantes
  const plane = [R, G, B].map((V, c) => {
    let keep = V.map((v, i) => i).filter((i) => Math.abs(V[i] - bg[c]) < 60), co = [bg[c], 0, 0];
    for (let it = 0; it < 2 && keep.length > 20; it++) {
      const M = [[0, 0, 0], [0, 0, 0], [0, 0, 0]], r = [0, 0, 0];
      for (const i of keep) { const f = [1, XY[i][0], XY[i][1]]; for (let a = 0; a < 3; a++) { r[a] += f[a] * V[i]; for (let b = 0; b < 3; b++) M[a][b] += f[a] * f[b]; } }
      const sol = solve3(M, r); if (!sol) break; co = sol;
      const res = keep.map((i) => Math.abs(V[i] - (co[0] + co[1] * XY[i][0] + co[2] * XY[i][1]))), md = median(res) * 1.4826 + 2;
      keep = keep.filter((i, k) => res[k] < 3 * md);
    }
    return co;
  });
  const dist = new Float32Array(n), hist = new Float64Array(256), lb = [0, 0, 0];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x, u = x / w, v = y / h;
    for (let c = 0; c < 3; c++) lb[c] = plane[c][0] + plane[c][1] * u + plane[c][2] * v;
    const dv = cdist(d[i * 4], d[i * 4 + 1], d[i * 4 + 2], lb); dist[i] = dv; hist[Math.min(255, dv * 0.577) | 0]++;
  }
  // seuil d'Otsu
  let sum = 0; for (let i = 0; i < 256; i++) sum += i * hist[i];
  let wB = 0, sB = 0, best = -1, t = 40;
  for (let i = 0; i < 256; i++) { wB += hist[i]; if (!wB) continue; const wF = n - wB; if (!wF) break; sB += i * hist[i];
    const mB = sB / wB, mF = (sum - sB) / wF, v = wB * wF * (mB - mF) ** 2; if (v > best) { best = v; t = i; } }
  const thr = Math.max(18, (t + 0.5) / 0.577);
  let m = new Uint8Array(n); for (let i = 0; i < n; i++) m[i] = dist[i] > thr ? 1 : 0;
  // fermeture (dilatation puis érosion 3×3, deux fois) : bouche les trous de l'illustration
  const morph = (src, dil) => { const o = new Uint8Array(n);
    for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) { const i = y * w + x; let v = dil ? 0 : 1;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const s = src[i + dy * w + dx]; if (dil ? s : !s) { v = dil ? 1 : 0; dy = 2; break; } }
      o[i] = v; } return o; };
  m = morph(morph(morph(morph(m, true), true), false), false);
  // plus grande composante connexe
  const lab = new Int32Array(n), stack = new Int32Array(n); let bestLab = 0, bestN = 0, cur = 0;
  for (let s = 0; s < n; s++) {
    if (!m[s] || lab[s]) continue; cur++; let top = 0, cnt = 0; stack[top++] = s; lab[s] = cur;
    while (top) { const i = stack[--top]; cnt++; const x = i % w;
      if (x > 0 && m[i - 1] && !lab[i - 1]) { lab[i - 1] = cur; stack[top++] = i - 1; }
      if (x < w - 1 && m[i + 1] && !lab[i + 1]) { lab[i + 1] = cur; stack[top++] = i + 1; }
      if (i >= w && m[i - w] && !lab[i - w]) { lab[i - w] = cur; stack[top++] = i - w; }
      if (i < n - w && m[i + w] && !lab[i + w]) { lab[i + w] = cur; stack[top++] = i + w; } }
    if (cnt > bestN) { bestN = cnt; bestLab = cur; }
  }
  if (bestN < n * 0.04) return { err: "Carte introuvable : pose-la sur un fond uni bien contrasté et prends-la en entier." };
  // contour → enveloppe convexe
  const pts = []; let touch = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = y * w + x; if (lab[i] !== bestLab) continue;
    if (x === 0 || y === 0 || x === w - 1 || y === h - 1) { touch++; pts.push([x, y]); continue; }
    if (lab[i - 1] !== bestLab || lab[i + 1] !== bestLab || lab[i - w] !== bestLab || lab[i + w] !== bestLab) pts.push([x, y]); }
  if (touch > (w + h) * 0.15) return { err: "La carte touche le bord de la photo : recule un peu pour laisser une marge autour." };
  pts.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lo = [], hi = [];
  for (const p of pts) { while (lo.length >= 2 && cross(lo[lo.length - 2], lo[lo.length - 1], p) <= 0) lo.pop(); lo.push(p); }
  for (let i = pts.length - 1; i >= 0; i--) { const p = pts[i]; while (hi.length >= 2 && cross(hi[hi.length - 2], hi[hi.length - 1], p) <= 0) hi.pop(); hi.push(p); }
  let hull = lo.slice(0, -1).concat(hi.slice(0, -1));
  if (hull.length > 90) { const st = hull.length / 90; hull = Array.from({ length: 90 }, (_, i) => hull[Math.floor(i * st)]); }
  // quadrilatère d'aire maximale inscrit dans l'enveloppe
  const H = hull.length, tri = (a, b, c) => Math.abs(cross(hull[a], hull[b], hull[c])) / 2;
  let bestA = -1, quad = null;
  for (let i = 0; i < H; i++) for (let j = i + 2; j < H; j++) {
    let a1 = -1, k1 = -1, a2 = -1, k2 = -1;
    for (let k = i + 1; k < j; k++) { const a = tri(i, j, k); if (a > a1) { a1 = a; k1 = k; } }
    for (let k = j + 1; k < i + H; k++) { const kk = k % H; if (kk === i) continue; const a = tri(i, j, kk); if (a > a2) { a2 = a; k2 = kk; } }
    if (k1 >= 0 && k2 >= 0 && a1 + a2 > bestA) { bestA = a1 + a2; quad = [hull[i], hull[k1], hull[j], hull[k2]]; }
  }
  if (!quad || bestA < n * 0.04) return { err: "Carte introuvable : pose-la sur un fond uni bien contrasté." };
  // les sommets de l'enveloppe échantillonnée sont approximatifs : droite ajustée sur les points du contour
  // proches de chaque côté (hors coins arrondis), puis intersections
  const sideLines = [];
  for (let s = 0; s < 4; s++) {
    const a = quad[s], b = quad[(s + 1) % 4], L = Math.hypot(b[0] - a[0], b[1] - a[1]), u = [(b[0] - a[0]) / L, (b[1] - a[1]) / L];
    const near = pts.filter((p) => { const dx = p[0] - a[0], dy = p[1] - a[1], t = (dx * u[0] + dy * u[1]) / L;
      return t > 0.15 && t < 0.85 && Math.abs(dx * -u[1] + dy * u[0]) < Math.max(4, L * 0.03); });
    sideLines.push(near.length >= 8 ? fitLine(near) : { p: a, u });
  }
  const q2 = []; for (let s = 0; s < 4; s++) q2.push(intersect(sideLines[(s + 3) % 4], sideLines[s]));
  if (q2.every((p) => p && p[0] > -w * 0.1 && p[0] < w * 1.1 && p[1] > -h * 0.1 && p[1] < h * 1.1)) quad = q2;
  return { quad, bg };
}

/* ---------- 2. affinage des bords sur la photo pleine résolution ---------- */
function refineQuad(img, quad, radius, minG = 30) {
  const c = [0, 0]; for (const p of quad) { c[0] += p[0] / 4; c[1] += p[1] / 4; }
  const lines = [], tmp = [0, 0, 0];
  for (let s = 0; s < 4; s++) {
    const a = quad[s], b = quad[(s + 1) % 4], L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const u = [(b[0] - a[0]) / L, (b[1] - a[1]) / L]; let nr = [-u[1], u[0]];
    const mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    if ((mid[0] - c[0]) * nr[0] + (mid[1] - c[1]) * nr[1] < 0) nr = [-nr[0], -nr[1]]; // normale vers l'extérieur
    const pts = [], N = 90, step = 0.5, K = Math.ceil(radius / step);
    const prof = new Float32Array(2 * K + 1), col = new Float32Array((2 * K + 1) * 3);
    for (let q = 0; q < N; q++) {
      const t = 0.14 + 0.72 * q / (N - 1), bx = a[0] + (b[0] - a[0]) * t, by = a[1] + (b[1] - a[1]) * t;
      for (let k = -K; k <= K; k++) { // moyenne sur 3 points le long du bord
        let r = 0, g = 0, bl = 0; for (const o of [-1.5, 0, 1.5]) { sample(img, bx + nr[0] * k * step + u[0] * o, by + nr[1] * k * step + u[1] * o, tmp); r += tmp[0]; g += tmp[1]; bl += tmp[2]; }
        const j = (k + K) * 3; col[j] = r / 3; col[j + 1] = g / 3; col[j + 2] = bl / 3;
      }
      // fond local : moyenne des 4 échantillons les plus à l'extérieur
      const lb = [0, 0, 0]; for (let k = 2 * K - 3; k <= 2 * K; k++) for (let c = 0; c < 3; c++) lb[c] += col[k * 3 + c] / 4;
      for (let k = 0; k <= 2 * K; k++) prof[k] = cdist(col[k * 3], col[k * 3 + 1], col[k * 3 + 2], lb);
      // la carte vers le fond : chute la plus forte (pas la plus à l'extérieur : l'ombre portée en fait une aussi)
      const g = (k) => (prof[k - 2] + 2 * prof[k - 1]) - (2 * prof[k + 1] + prof[k + 2]);
      let bi = -1, bv = 0;
      for (let k = 2; k < 2 * K - 1; k++) { const v = g(k); if (v > bv) { bv = v; bi = k; } }
      if (bi < 0 || bv < minG) continue;
      let off = 0; if (bi > 2 && bi < 2 * K - 2) { const gl = g(bi - 1), gr = g(bi + 1), den = gl - 2 * bv + gr; if (den < 0) off = 0.5 * (gl - gr) / den; }
      const sOff = (bi - K + off) * step;
      pts.push([bx + nr[0] * sOff, by + nr[1] * sOff, bv]);
    }
    if (pts.length < 12) return null;
    const ln = fitLine(pts); ln.found = pts.length / N; ln.strength = median(pts.map((p) => p[2])); lines.push(ln);
  }
  const q = []; for (let s = 0; s < 4; s++) { const p = intersect(lines[(s + 3) % 4], lines[s]); if (!p) return null; q.push(p); }
  // note du contour : bords trouvés tout du long, droits, et proportions d'une carte (88/63, à la perspective près)
  const L = (i) => Math.hypot(q[(i + 1) % 4][0] - q[i][0], q[(i + 1) % 4][1] - q[i][1]);
  const r = (L(0) + L(2)) / (L(1) + L(3)), asp = Math.max(r, 1 / r) / (CARD_H / CARD_W);
  const score = lines.reduce((s, l) => s + l.found * l.inliers, 0) / 4 - Math.max(0, Math.abs(asp - 1) - 0.06) * 4
    - lines.reduce((s, l) => s + Math.min(1, l.rms / 3), 0) / 8;
  return { quad: q, lines, score, asp };
}

/* ---------- 3. homographie et redressement ---------- */
function homography(src, dst) { // dst → src (pour échantillonner la photo)
  const A = [], bv = [];
  for (let i = 0; i < 4; i++) { const [x, y] = dst[i], [X, Y] = src[i];
    A.push([x, y, 1, 0, 0, 0, -x * X, -y * X]); bv.push(X);
    A.push([0, 0, 0, x, y, 1, -x * Y, -y * Y]); bv.push(Y); }
  for (let c = 0; c < 8; c++) { let p = c; for (let r = c + 1; r < 8; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
    [A[c], A[p]] = [A[p], A[c]]; [bv[c], bv[p]] = [bv[p], bv[c]];
    for (let r = 0; r < 8; r++) { if (r === c) continue; const f = A[r][c] / A[c][c]; for (let k = c; k < 8; k++) A[r][k] -= f * A[c][k]; bv[r] -= f * bv[c]; } }
  const h = bv.map((v, i) => v / A[i][i]); h.push(1); return h;
}
function warp(img, quad, P) {
  const W = Math.round(CARD_W * P), H = Math.round(CARD_H * P);
  const h = homography(quad, [[0, 0], [W, 0], [W, H], [0, H]]);
  const out = new ImageData(W, H), o = out.data, tmp = [0, 0, 0];
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const X = x + 0.5, Y = y + 0.5, z = h[6] * X + h[7] * Y + 1;
    sample(img, (h[0] * X + h[1] * Y + h[2]) / z - 0.5, (h[3] * X + h[4] * Y + h[5]) / z - 0.5, tmp);
    const i = (y * W + x) * 4; o[i] = tmp[0]; o[i + 1] = tmp[1]; o[i + 2] = tmp[2]; o[i + 3] = 255;
  }
  return { w: W, h: H, d: o, image: out, P };
}

/* coins dans l'ordre haut-gauche, haut-droit, bas-droit, bas-gauche, petit côté en haut */
function orderQuad(q) {
  const c = [0, 0]; for (const p of q) { c[0] += p[0] / 4; c[1] += p[1] / 4; }
  const s = q.slice().sort((a, b) => Math.atan2(a[1] - c[1], a[0] - c[0]) - Math.atan2(b[1] - c[1], b[0] - c[0])); // sens horaire (y vers le bas)
  const len = (i) => Math.hypot(s[(i + 1) % 4][0] - s[i][0], s[(i + 1) % 4][1] - s[i][1]);
  let st = len(0) + len(2) > len(1) + len(3) ? 1 : 0; // le côté st → st+1 doit être un petit côté
  const midY = (i) => (s[i % 4][1] + s[(i + 1) % 4][1]) / 2;
  if (midY(st + 2) < midY(st)) st += 2; // le petit côté le plus haut sur la photo devient le haut
  return [0, 1, 2, 3].map((i) => s[(st + i) % 4]);
}

/* ---------- 4. largeur des bordures ---------- */
// côté → (position le long du côté t, profondeur dep) en pixels redressés
const AT = {
  left: (c, t, dep) => [dep, t], right: (c, t, dep) => [c.w - 1 - dep, t],
  top: (c, t, dep) => [t, dep], bottom: (c, t, dep) => [t, c.h - 1 - dep],
};
export function measureBorder(card, side) {
  const P = card.P, along = side === "left" || side === "right" ? card.h : card.w;
  const d0 = Math.round(0.35 * P), d1 = Math.round(11 * P), r0 = Math.round(0.55 * P), r1 = Math.round(1.05 * P);
  const at = AT[side], px = (x, y, o) => { const i = (Math.round(y) * card.w + Math.round(x)) * 4; o[0] = card.d[i]; o[1] = card.d[i + 1]; o[2] = card.d[i + 2]; return o; };
  const tmp = [0, 0, 0], step = Math.max(1, Math.round(P / 5)), rows = [];
  for (let t = Math.round(along * 0.18); t <= along * 0.82; t += step) rows.push(t);
  // couleur de la bordure : médiane près du bord
  const R = [], G = [], B = [];
  for (const t of rows) for (let dp = r0; dp <= r1; dp += 2) { px(...at(card, t, dp), tmp); R.push(tmp[0]); G.push(tmp[1]); B.push(tmp[2]); }
  const ref = [median(R), median(G), median(B)];
  const noise = []; for (const t of rows) for (let dp = r0; dp <= r1; dp += 3) { px(...at(card, t, dp), tmp); noise.push(cdist(tmp[0], tmp[1], tmp[2], ref)); }
  const nm = median(noise), nmad = median(noise.map((v) => Math.abs(v - nm)));
  const thr = Math.max(26, nm + 5 * 1.4826 * nmad), keep = Math.max(2, Math.round(0.3 * P));
  const pts = [], prof = new Float32Array(d1 + 1);
  for (const t of rows) {
    for (let dp = d0; dp <= d1; dp++) { // moyenne sur 3 lignes
      let v = 0; for (const o of [-1, 0, 1]) { px(...at(card, Math.min(along - 1, Math.max(0, t + o)), dp), tmp); v += cdist(tmp[0], tmp[1], tmp[2], ref); }
      prof[dp] = v / 3;
    }
    let hit = -1;
    for (let dp = d0; dp <= d1 - keep; dp++) { if (prof[dp] <= thr) continue; let ok = true; for (let k = 1; k <= keep; k++) if (prof[dp + k] <= thr) { ok = false; break; } if (ok) { hit = dp; break; } }
    if (hit < 0) continue;
    const a = prof[hit - 1], b = prof[hit], x = hit - 1 + (thr - a) / Math.max(1e-6, b - a);
    pts.push([t, x]);
  }
  if (pts.length < rows.length * 0.25) return { side, ok: false, ref };
  const line = fitLine(pts);
  // largeur au milieu du côté (la droite est presque parallèle au bord : on la lit à t = milieu)
  const mid = along / 2, u = line.u, depthAt = (t) => Math.abs(u[0]) < 1e-6 ? line.p[1] : line.p[1] + (t - line.p[0]) * u[1] / u[0];
  const wMid = depthAt(mid) + 0.5;
  const tilt = Math.atan2(u[1], u[0]) * 180 / Math.PI; // inclinaison du cadre imprimé par rapport à la découpe
  return { side, ok: true, mm: wMid / P, tiltDeg: tilt > 90 ? tilt - 180 : tilt < -90 ? tilt + 180 : tilt,
    rmsMm: line.rms / P, n: Math.round(line.n), cover: pts.length / rows.length, inliers: line.inliers, depthAt, ref };
}

/* ---------- tout le traitement d'une photo ---------- */
// coins par le modèle du scanner (worker, chargé une fois) ; null s'il n'est pas disponible
let poseW = null;
function poseCorners(img) {
  return new Promise((resolve) => {
    try {
      poseW ||= new Worker("grade-pose-worker.js");
      const c = document.createElement("canvas"); c.width = c.height = 640;
      const ctx = c.getContext("2d", { willReadFrequently: true }); ctx.drawImage(img.canvas, 0, 0, 640, 640);
      const px = ctx.getImageData(0, 0, 640, 640).data.buffer;
      const t = setTimeout(() => resolve(null), 20000);
      poseW.onmessage = (e) => { clearTimeout(t); resolve(e.data.err ? null : e.data.pts.map(([x, y]) => [x * img.w, y * img.h])); };
      poseW.onerror = () => { clearTimeout(t); resolve(null); };
      poseW.postMessage({ px }, [px]);
    } catch { resolve(null); }
  });
}
const refine2 = (img, quad, s, r0 = Math.max(14, 4 * s), minG = 30) => { const a = refineQuad(img, quad, r0, minG); if (!a) return null; const b = refineQuad(img, a.quad, Math.max(5, 1.2 * s), minG); return b && b.score >= a.score - 0.05 ? b : a; };

/* Repère la carte : contour par la couleur et contour du modèle, chacun affiné, le mieux noté gagne. */
export async function detect(file, onStep = () => {}) {
  onStep("Lecture de la photo…");
  const img = await loadPhoto(file);
  onStep("Recherche de la carte…");
  const sm = downscale(img, 640), s = 1 / sm.k, cands = [];
  const cq = coarseQuad(sm), guesses = [];
  const bgLum = cq.bg ? 0.3 * cq.bg[0] + 0.59 * cq.bg[1] + 0.11 * cq.bg[2] : null;
  if (!cq.err) { const g = cq.quad.map((p) => [(p[0] + 0.5) / sm.k - 0.5, (p[1] + 0.5) / sm.k - 0.5]); guesses.push(g); const r = refine2(img, g, s); if (r) cands.push({ ...r, from: "couleur" }); }
  if (!cands.length || cands[0].score < 0.85) {
    onStep("Recherche des coins…");
    const pq = await poseCorners(img);
    if (pq) { guesses.push(pq); const r = refine2(img, pq, s); if (r) cands.push({ ...r, from: "modèle" }); }
  }
  cands.sort((a, b) => b.score - a.score);
  const best = cands[0];
  // rien de fiable : point de départ pour placer les coins à la main
  if (!best) return { img, s, bgLum, err: cq.err || "Carte introuvable automatiquement.", quad: null, guess: guesses[0] ? orderQuad(guesses[0]) : null };
  return { img, s, bgLum, quad: orderQuad(best.quad), lines: best.lines, score: best.score, from: best.from, sure: best.score > 0.7 && Math.abs(best.asp - 1) < 0.08 };
}

/* Contour corrigé à la main : on part des coins donnés et on recolle aux bords réels (rayon plus petit). */
export function snapQuad(det, quad) {
  const r = refine2(det.img, quad, det.s, Math.max(40, 9 * det.s)); // coins posés au doigt : à ±1-2 mm près
  if (r && r.score > 0.5 && quad.every((p, i) => Math.hypot(p[0] - r.quad[i][0], p[1] - r.quad[i][1]) < 30 * det.s))
    return { ...det, quad: orderQuad(r.quad), lines: r.lines, score: r.score, sure: true, manual: true };
  return { ...det, quad: orderQuad(quad), lines: null, score: 0, sure: true, manual: true };
}

/* Mesure à partir d'un contour : redressement, bordures, qualité. */
export function measure(det, onStep = () => {}) {
  const img = det.img, quad = det.quad;
  const side = (i) => Math.hypot(quad[(i + 1) % 4][0] - quad[i][0], quad[(i + 1) % 4][1] - quad[i][1]);
  const pxmm = (side(0) + side(2)) / 2 / CARD_W, pxmmH = (side(1) + side(3)) / 2 / CARD_H;
  const native = (pxmm + pxmmH) / 2;
  const persp = Math.max(side(0) / side(2), side(2) / side(0), side(1) / side(3), side(3) / side(1));
  const aspect = pxmmH / pxmm; // ≈ 1 si la carte est bien de format 63×88 et vue de face
  const edgeRms = det.lines ? Math.max(...det.lines.map((l) => l.rms)) : 0.4 * native; // coins posés au doigt sans recollage : ≈ 0,4 mm
  onStep("Redressement de la carte…");
  const P = Math.max(12, Math.min(24, Math.round(native)));
  const card = warp(img, quad, P);
  onStep("Mesure des bordures…");
  const borders = {}; for (const sd of ["left", "right", "top", "bottom"]) borders[sd] = measureBorder(card, sd);
  return { card, borders, quality: { native, persp, aspect, edgeRms, srcW: img.srcW, srcH: img.srcH, usedW: img.w, usedH: img.h, sure: det.sure, from: det.from, bgLum: det.bgLum, raw: !det.lines }, quad };
}

export async function analyse(file, onStep = () => {}) {
  const det = await detect(file, onStep);
  if (det.err) return { err: det.err };
  return { det, ...measure(det, onStep) };
}

/* Les bordures mesurées ressemblent-elles à celles d'une carte Pokémon ? (sinon le contour est sans doute faux)
   Bordures absentes (full art) : pas de verdict sur ce côté. */
export function plausible(res, manual = {}) {
  const b = res.borders, w = (s) => manual[s] ?? (b[s].ok ? b[s].mm : null);
  for (const s of ["left", "right", "top", "bottom"]) { const v = w(s); if (v != null && (v < 0.25 || v > 7.5)) return false;
    if (manual[s] == null && b[s].ok && Math.abs(b[s].tiltDeg) > 2) return false; } // cadre très penché : contour faux
  const r = ratios(res, manual); if ((r.lr && r.lr.err > 4) || (r.tb && r.tb.err > 4)) return false;
  const sum = (a, c) => (w(a) == null || w(c) == null ? null : w(a) + w(c));
  const lr = sum("left", "right"), tb = sum("top", "bottom");
  if (lr != null && (lr < 3.5 || lr > 10.5)) return false;
  if (tb != null && (tb < 3.5 || tb > 11.5)) return false;
  return true;
}

/* ---------- ratios et incertitude ---------- */
export function ratios(res, manual = {}) {
  const b = res.borders, P = res.card.P, nat = res.quality.native;
  const w = (s) => manual[s] ?? (b[s].ok ? b[s].mm : null);
  const sig = (s) => { // incertitude d'une largeur (mm)
    const outer = Math.max(0.6, res.quality.edgeRms) / nat;
    if (manual[s] != null) return Math.hypot(outer, 0.04);
    const inner = b[s].rmsMm / Math.sqrt(Math.max(1, b[s].n / 6)) + 0.5 / P;
    return Math.hypot(outer, inner);
  };
  const axis = (a, c) => { const A = w(a), C = w(c); if (A == null || C == null) return null;
    const tot = A + C, big = Math.max(A, C) / tot * 100; return { a: A, c: C, big, pctA: A / tot * 100, err: 100 * Math.hypot(sig(a), sig(c)) / tot }; };
  return { lr: axis("left", "right"), tb: axis("top", "bottom") };
}
