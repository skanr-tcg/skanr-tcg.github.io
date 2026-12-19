import { _t, LOCALE } from "./i18n/i18n.js?v=1";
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
  return { w: W, h: H, d: ctx.getImageData(0, 0, W, H).data, srcW: w, srcH: h, canvas: c, file, k };
}

/* Pleine résolution : la photo a été réduite (12 Mpx au plus) pour repérer la carte ; on relit la photo d'origine
   mais seulement la zone de la carte (+ marge), qui tient dans la limite d'un canvas sur iPhone (16,7 Mpx) presque
   sans réduction (photo 48 Mpx : ≈ 2 fois plus de pixels par mm). Contour recollé aux bords sur cette image. */
const MAX_CROP = 15.5e6;
export async function sharpen(det) {
  const lo = det.img; if (!lo?.file || lo.crop || !det.quad || lo.k >= 1) return det;
  const k = lo.k, qs = det.quad.map((p) => [p[0] / k, p[1] / k]);
  const xs = qs.map((p) => p[0]), ys = qs.map((p) => p[1]), m = 0.05 * Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
  const sx = Math.max(0, Math.floor(Math.min(...xs) - m)), sy = Math.max(0, Math.floor(Math.min(...ys) - m));
  const sw = Math.min(lo.srcW, Math.ceil(Math.max(...xs) + m)) - sx, sh = Math.min(lo.srcH, Math.ceil(Math.max(...ys) + m)) - sy;
  const k2 = Math.min(1, Math.sqrt(MAX_CROP / (sw * sh)));
  if (k2 < k * 1.15) return det; // presque pas de gain
  let bmp;
  try { bmp = await createImageBitmap(lo.file); } catch { return det; }
  if (bmp.width !== lo.srcW || bmp.height !== lo.srcH) { bmp.close(); return det; } // orientation différente : on n'y touche pas
  const w = Math.round(sw * k2), h = Math.round(sh * k2), c = document.createElement("canvas"); c.width = w; c.height = h;
  const ctx = c.getContext("2d", { willReadFrequently: true }); ctx.imageSmoothingQuality = "high";
  ctx.drawImage(bmp, sx, sy, sw, sh, 0, 0, w, h); bmp.close();
  const img = { w, h, d: ctx.getImageData(0, 0, w, h).data, srcW: lo.srcW, srcH: lo.srcH, canvas: c, crop: [sx, sy, k2] };
  const f = k2 / k, q2 = det.quad.map((p) => [(p[0] / k - sx) * k2, (p[1] / k - sy) * k2]);
  const r = refine2(img, q2, det.s * f, Math.max(8, 4 * f));
  if (!r || !q2.every((p, i) => Math.hypot(p[0] - r.quad[i][0], p[1] - r.quad[i][1]) < 4 * f)) return det; // le contour fin ne colle pas : on garde l'ancien
  const bg = det.bgAt;
  return { ...det, img, quad: orderQuad(r.quad), lines: r.lines, s: det.s * f, sharp: true,
    bgAt: bg ? (x, y) => bg((x / k2 + sx) * k, (y / k2 + sy) * k) : null };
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
  // deux seuils : Otsu (sépare le gros de la carte du fond) et un seuil bas réglé sur le bruit du fond lui-même
  // (garde les bordures pâles, jaune clair ou argent sur fond blanc, qu'Otsu range souvent avec le fond)
  let sum = 0; for (let i = 0; i < 256; i++) sum += i * hist[i];
  let wB = 0, sB = 0, best = -1, t = 40;
  for (let i = 0; i < 256; i++) { wB += hist[i]; if (!wB) continue; const wF = n - wB; if (!wF) break; sB += i * hist[i];
    const mB = sB / wB, mF = (sum - sB) / wF, v = wB * wF * (mB - mF) ** 2; if (v > best) { best = v; t = i; } }
  const otsu = Math.max(18, (t + 0.5) / 0.577), bd = [];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if ((x < band || x >= w - band || y < band || y >= h - band) && !((x + y) % 3)) bd.push(dist[y * w + x]);
  const bm = median(bd), low = Math.min(otsu, Math.max(15, 2.5 * bm + 10)); // fond typique ×2,5 (pas sa dispersion : une ombre la gonfle)
  const morph = (src, dil) => { const o = new Uint8Array(n);
    for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) { const i = y * w + x; let v = dil ? 0 : 1;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const s = src[i + dy * w + dx]; if (dil ? s : !s) { v = dil ? 1 : 0; dy = 2; break; } }
      o[i] = v; } return o; };
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const quads = [];
  for (const thr of low < otsu - 4 ? [low, otsu] : [otsu]) {
    let m = new Uint8Array(n); for (let i = 0; i < n; i++) m[i] = dist[i] > thr ? 1 : 0;
    m = morph(morph(morph(morph(m, true), true), false), false); // fermeture : bouche les trous de l'illustration
    const lab = new Int32Array(n), stack = new Int32Array(n), sizes = [0]; let cur = 0;
    for (let s0 = 0; s0 < n; s0++) {
      if (!m[s0] || lab[s0]) continue; cur++; let top = 0, cnt = 0; stack[top++] = s0; lab[s0] = cur;
      while (top) { const i = stack[--top]; cnt++; const x = i % w;
        if (x > 0 && m[i - 1] && !lab[i - 1]) { lab[i - 1] = cur; stack[top++] = i - 1; }
        if (x < w - 1 && m[i + 1] && !lab[i + 1]) { lab[i + 1] = cur; stack[top++] = i + 1; }
        if (i >= w && m[i - w] && !lab[i - w]) { lab[i - w] = cur; stack[top++] = i - w; }
        if (i < n - w && m[i + w] && !lab[i + w]) { lab[i + w] = cur; stack[top++] = i + w; } }
      sizes.push(cnt);
    }
    const big = sizes.map((c, l) => [c, l]).filter(([c, l]) => l && c >= n * 0.04).sort((a, b) => b[0] - a[0]).slice(0, 4);
    for (const [cnt, L] of big) {
      const pts = []; let touch = 0;
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = y * w + x; if (lab[i] !== L) continue;
        if (x === 0 || y === 0 || x === w - 1 || y === h - 1) { touch++; pts.push([x, y]); continue; }
        if (lab[i - 1] !== L || lab[i + 1] !== L || lab[i - w] !== L || lab[i + w] !== L) pts.push([x, y]); }
      if (touch > (w + h) * 0.15) continue;
      pts.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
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
      if (!quad || bestA < n * 0.04) continue;
      // sommets approximatifs : droite ajustée sur les points du contour proches de chaque côté, puis intersections
      const sideLines = [];
      for (let k = 0; k < 4; k++) {
        const a = quad[k], b = quad[(k + 1) % 4], Ls = Math.hypot(b[0] - a[0], b[1] - a[1]), u = [(b[0] - a[0]) / Ls, (b[1] - a[1]) / Ls];
        const near = pts.filter((p) => { const dx = p[0] - a[0], dy = p[1] - a[1], tt = (dx * u[0] + dy * u[1]) / Ls;
          return tt > 0.15 && tt < 0.85 && Math.abs(dx * -u[1] + dy * u[0]) < Math.max(4, Ls * 0.03); });
        sideLines.push(near.length >= 8 ? fitLine(near) : { p: a, u });
      }
      const q2 = []; for (let k = 0; k < 4; k++) q2.push(intersect(sideLines[(k + 3) % 4], sideLines[k]));
      if (q2.every((p) => p && p[0] > -w * 0.1 && p[0] < w * 1.1 && p[1] > -h * 0.1 && p[1] < h * 1.1)) quad = q2;
      // une carte remplit son quadrilatère (une ombre ou un objet quelconque non)
      quads.push({ quad, area: bestA, fill: cnt / bestA, thr });
    }
  }
  const rect = quads.filter((q) => q.fill > 0.85).sort((a, b) => b.area - a.area);
  if (!rect.length) return { plane, bg, err: _t("grade.carteIntrouvablePoseLaSur") };
  return { quad: rect[0].quad, quads: rect, bg, plane };
}

/* ---------- 2. affinage des bords sur la photo pleine résolution ----------
   Pour chaque côté : le long de 90 profils perpendiculaires, tous les sauts de couleur nets (maxima locaux du
   gradient) ; puis les droites presque parallèles au côté qui passent par beaucoup de ces sauts (tirage au sort
   de paires, comme RANSAC). Parmi les droites bien soutenues, la plus à l'extérieur est le bord de la carte
   (plus à l'intérieur : le cadre imprimé ; dehors, une ombre douce ne fait pas de saut net). */
function refineQuad(img, quad, radius, minG = 30) {
  const c = [0, 0]; for (const p of quad) { c[0] += p[0] / 4; c[1] += p[1] / 4; }
  const lines = [], tmp = [0, 0, 0];
  for (let sd = 0; sd < 4; sd++) {
    const a = quad[sd], b = quad[(sd + 1) % 4], L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const u = [(b[0] - a[0]) / L, (b[1] - a[1]) / L]; let nr = [-u[1], u[0]];
    const mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    if ((mid[0] - c[0]) * nr[0] + (mid[1] - c[1]) * nr[1] < 0) nr = [-nr[0], -nr[1]]; // normale vers l'extérieur
    const N = 90, step = 0.5, K = Math.ceil(radius / step), M = 2 * K + 1;
    const col = new Float32Array(M * 3), gr = new Float32Array(M), cands = []; // cands : [t, décalage, force, indice du profil]
    for (let q = 0; q < N; q++) {
      const t = 0.14 + 0.72 * q / (N - 1), bx = a[0] + (b[0] - a[0]) * t, by = a[1] + (b[1] - a[1]) * t;
      for (let k = -K; k <= K; k++) { // moyenne sur 3 points le long du bord
        let r = 0, g = 0, bl = 0; for (const o of [-1.5, 0, 1.5]) { sample(img, bx + nr[0] * k * step + u[0] * o, by + nr[1] * k * step + u[1] * o, tmp); r += tmp[0]; g += tmp[1]; bl += tmp[2]; }
        const j = (k + K) * 3; col[j] = r / 3; col[j + 1] = g / 3; col[j + 2] = bl / 3;
      }
      for (let k = 2; k < M - 2; k++) { const i = (k - 2) * 3, j = (k + 2) * 3; gr[k] = cdist(col[i], col[i + 1], col[i + 2], [col[j], col[j + 1], col[j + 2]]); }
      for (let k = 3; k < M - 3; k++) {
        if (gr[k] < minG || gr[k] < gr[k - 1] || gr[k] < gr[k + 1]) continue;
        const den = gr[k - 1] - 2 * gr[k] + gr[k + 1], off = den < 0 ? 0.5 * (gr[k - 1] - gr[k + 1]) / den : 0;
        cands.push([t * L, (k - K + off) * step, gr[k], q]);
      }
    }
    // droites de soutien : paires de sauts pris sur deux profils éloignés
    const byQ = Array.from({ length: N }, () => []); for (const cd of cands) byQ[cd[3]].push(cd);
    const filled = byQ.map((l, q) => q).filter((q) => byQ[q].length);
    if (filled.length < 12) return null;
    let found = [], seed = 12345;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x80000000); // tirage reproductible
    const tol = 1.4, maxSlope = 0.09; // le contour de départ peut être penché de quelques degrés (coins du modèle)
    for (let it = 0; it < 600; it++) {
      const q1 = filled[(rnd() * filled.length) | 0], q2 = filled[(rnd() * filled.length) | 0];
      if (Math.abs(q1 - q2) < N / 4) continue;
      const p1 = byQ[q1][(rnd() * byQ[q1].length) | 0], p2 = byQ[q2][(rnd() * byQ[q2].length) | 0];
      const slope = (p2[1] - p1[1]) / (p2[0] - p1[0]); if (Math.abs(slope) > maxSlope) continue;
      const off0 = p1[1] - slope * p1[0];
      let sup = 0; const inl = [];
      for (let q = 0; q < N; q++) { let bestd = tol, bc = null; for (const cd of byQ[q]) { const dd = Math.abs(cd[1] - (off0 + slope * cd[0])); if (dd < bestd) { bestd = dd; bc = cd; } } if (bc) { sup++; inl.push(bc); } }
      found.push({ sup, inl, mean: off0 + slope * (L / 2) });
    }
    if (!found.length) return null;
    const bestSup = Math.max(...found.map((f) => f.sup));
    if (bestSup < N * 0.3) return null;
    // la plus à l'extérieur parmi celles soutenues par au moins 40 % de la meilleure (et 25 % des profils)
    const good = found.filter((f) => f.sup >= Math.max(N * 0.25, bestSup * 0.4)).sort((x, y) => y.mean - x.mean);
    const pick = good[0];
    const pts = pick.inl.map((cd) => [a[0] + u[0] * cd[0] + nr[0] * cd[1], a[1] + u[1] * cd[0] + nr[1] * cd[1], cd[2]]);
    const ln = fitLine(pts); ln.found = pick.sup / N; ln.strength = median(pts.map((p) => p[2])); lines.push(ln);
  }
  const q = []; for (let k = 0; k < 4; k++) { const p = intersect(lines[(k + 3) % 4], lines[k]); if (!p) return null; q.push(p); }
  // note du contour : bords trouvés tout du long, droits, et proportions d'une carte (88/63, à la perspective près)
  const Ls = (i) => Math.hypot(q[(i + 1) % 4][0] - q[i][0], q[(i + 1) % 4][1] - q[i][1]);
  const r = (Ls(0) + Ls(2)) / (Ls(1) + Ls(3)), asp = Math.max(r, 1 / r) / (CARD_H / CARD_W);
  const score = lines.reduce((sum, l) => sum + l.found * l.inliers, 0) / 4 - Math.max(0, Math.abs(asp - 1) - 0.06) * 4
    - lines.reduce((sum, l) => sum + Math.min(1, l.rms / 3), 0) / 8;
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
    sample(img, (h[0] * X + h[1] * Y + h[2]) / z, (h[3] * X + h[4] * Y + h[5]) / z, tmp); // coins en coordonnées d'échantillonnage : pas de décalage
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

/* Morceau de la photo (zone x0,y0 → x1,y1) réduit à maxSide pixels au plus. */
function cropDown(img, R, maxSide, poly = null) {
  const W = R[2] - R[0], H = R[3] - R[1], k = Math.min(1, maxSide / Math.max(W, H)), w = Math.round(W * k), h = Math.round(H * k);
  const c = document.createElement("canvas"); c.width = w; c.height = h;
  const ctx = c.getContext("2d", { willReadFrequently: true }); ctx.imageSmoothingQuality = "high";
  if (poly) { // seulement l'intérieur du polygone ; dehors, la couleur de son bord intérieur (le nouveau fond)
    const tmp = [0, 0, 0], Rr = [], Gg = [], Bb = [];
    for (let i = 0; i < 4; i++) for (let t = 0.05; t < 0.96; t += 0.03) { const a = poly[i], b = poly[(i + 1) % 4];
      sample(img, a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, tmp); Rr.push(tmp[0]); Gg.push(tmp[1]); Bb.push(tmp[2]); }
    ctx.fillStyle = `rgb(${median(Rr)},${median(Gg)},${median(Bb)})`; ctx.fillRect(0, 0, w, h);
    ctx.beginPath(); poly.forEach((p, i) => ctx[i ? "lineTo" : "moveTo"]((p[0] - R[0]) * k, (p[1] - R[1]) * k)); ctx.closePath(); ctx.clip();
  }
  ctx.drawImage(img.canvas, R[0], R[1], W, H, 0, 0, w, h);
  return { w, h, d: ctx.getImageData(0, 0, w, h).data, k };
}
const quadOk = (det) => { const res = measure(det); return { res, ok: det.sure && plausible(res) }; };

/* Repère la carte. Par la couleur, du plus grand au plus petit : si le rectangle trouvé n'a pas des bordures de
   carte (une enveloppe, un classeur, un tapis sous la carte), on cherche à l'intérieur, son contenu devenant le
   fond. Puis, si rien n'est sûr, le modèle des coins du scanner. Le premier contour vraisemblable gagne. */
export async function detect(file, onStep = () => {}) {
  onStep(_t("grade.lectureDeLaPhoto"));
  const img = await loadPhoto(file);
  onStep(_t("grade.rechercheDeLaCarte"));
  const cands = [], guesses = [];
  let R = [0, 0, img.w, img.h], poly = null, bgAt = null, bgLum = null, s = 1;
  const pack = (r, from, ctx) => ({ img, s: ctx.s, bgLum: ctx.bgLum, bgAt: ctx.bgAt, quad: orderQuad(r.quad), lines: r.lines, score: r.score, from,
    sure: r.score > 0.5 && Math.abs(r.asp - 1) < 0.08 }); // le vrai tri : plausible() sur les bordures mesurées
  for (let level = 0; level < 3; level++) {
    const sm = cropDown(img, R, 640, poly), cq = coarseQuad(sm), ks = 1 / sm.k;
    if (cq.plane) { const pl = cq.plane, r0 = R.slice(), W = R[2] - R[0], H = R[3] - R[1];
      bgAt = (x, y) => { const u = (x - r0[0]) / W, v = (y - r0[1]) / H; return pl.map((c) => c[0] + c[1] * u + c[2] * v); };
      bgLum = 0.3 * cq.bg[0] + 0.59 * cq.bg[1] + 0.11 * cq.bg[2]; s = ks; }
    if (cq.err) break;
    const toFull = (q) => q.map((p) => [R[0] + (p[0] + 0.5) * ks - 0.5, R[1] + (p[1] + 0.5) * ks - 0.5]);
    const g = toFull(cq.quad); guesses.push(g);
    for (const cand of cq.quads.slice(0, 4)) {
      const r = refine2(img, toFull(cand.quad), ks, undefined, 30, bgAt);
      if (r) { const det = pack(r, "couleur", { s: ks, bgLum, bgAt }), q = quadOk(det); cands.push(det); if (q.ok) return det; }
    }
    // on cherche à l'intérieur de ce rectangle (rétréci de 4 % vers son centre)
    const cx = g.reduce((a, p) => a + p[0] / 4, 0), cy = g.reduce((a, p) => a + p[1] / 4, 0);
    poly = g.map((p) => [cx + (p[0] - cx) * 0.96, cy + (p[1] - cy) * 0.96]);
    const xs = poly.map((p) => p[0]), ys = poly.map((p) => p[1]);
    const nR = [Math.max(0, Math.min(...xs)), Math.max(0, Math.min(...ys)), Math.min(img.w, Math.max(...xs)), Math.min(img.h, Math.max(...ys))];
    if ((nR[2] - nR[0]) * (nR[3] - nR[1]) < img.w * img.h * 0.06) break;
    R = nR.map(Math.round);
  }
  onStep(_t("grade.rechercheDesCoins"));
  const pq = await poseCorners(img);
  if (pq) { guesses.push(pq);
    // le fond autour de la carte : celui du niveau le plus intérieur où la carte est encore entière
    for (const ctx of [{ s, bgLum, bgAt }, { s, bgLum, bgAt: null }]) {
      const r = refine2(img, pq, ctx.s, Math.max(14, 4 * ctx.s, 0.03 * Math.max(img.w, img.h)), 30, ctx.bgAt);
      if (r) { const det = pack(r, _t("grade.modele"), ctx), q = quadOk(det); cands.push(det); if (q.ok) return det; }
    } }
  // rien de sûr : le mieux noté, à vérifier à la main
  cands.sort((a, b) => b.score - a.score);
  if (cands[0]) return { ...cands[0], sure: false };
  return { img, s, bgLum, bgAt, err: _t("grade.carteIntrouvableAutomatiquement"), quad: null, guess: guesses.length ? orderQuad(guesses[guesses.length - 1]) : null };
}

/* Contour corrigé à la main : on part des coins donnés et on recolle aux bords réels (rayon plus petit). */
export function snapQuad(det, quad) {
  const r = refine2(det.img, quad, det.s, Math.max(40, 9 * det.s), 30, det.bgAt); // coins posés au doigt : à ±1-2 mm près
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
  onStep(_t("grade.redressementDeLaCarte"));
  const P = Math.max(12, Math.min(32, Math.round(native))); // pixels par mm de la carte redressée
  const card = warp(img, quad, P);
  onStep(_t("grade.mesureDesBordures"));
  const borders = {}; for (const sd of ["left", "right", "top", "bottom"]) borders[sd] = measureBorder(card, sd);
  return { card, borders, quality: { native, persp, aspect, edgeRms, srcW: img.srcW, srcH: img.srcH, usedW: img.w, usedH: img.h, sharp: !!det.sharp, sure: det.sure, from: det.from, bgLum: det.bgLum, raw: !det.lines }, quad };
}

export async function analyse(file, onStep = () => {}) {
  const det = await detect(file, onStep);
  if (det.err) return { err: det.err };
  return { det, ...measure(det, onStep) };
}

/* Les bordures mesurées ressemblent-elles à celles d'une carte Pokémon ? (sinon le contour est sans doute faux)
   Au moins 3 bordures trouvées (toute carte Pokémon en a une) ; une bordure absente (full art) : pas de verdict sur ce côté. */
export function plausible(res, manual = {}) {
  const b = res.borders, w = (s) => manual[s] ?? (b[s].ok ? b[s].mm : null);
  if (["left", "right", "top", "bottom"].filter((s) => w(s) != null).length < 3) return false; // toute carte Pokémon a une bordure
  for (const s of ["left", "right", "top", "bottom"]) { const v = w(s); if (v != null && (v < 0.25 || v > 7.5)) return false;
    if (manual[s] == null && b[s].ok && Math.abs(b[s].tiltDeg) > 2) return false; } // cadre très penché : contour faux
  const r = ratios(res, manual); if ((r.lr && r.lr.err > 4) || (r.tb && r.tb.err > 4)) return false;
  // la bordure a la même couleur sur les 4 côtés (jaune, argent, bleu au verso…) : un côté d'une autre couleur = contour rogné
  const refs = ["left", "right", "top", "bottom"].filter((s) => b[s].ok && manual[s] == null).map((s) => b[s].ref);
  for (let i = 0; i < refs.length; i++) for (let j = i + 1; j < refs.length; j++) if (cdist(...refs[i], refs[j]) > 70) return false;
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
export const __dbg = { coarseQuad, downscale, refineQuad, orderQuad }; // tests (console)

/* ---------- loupe : un morceau de la carte redressée, pris directement sur la photo ----------
   (permet de voir au-delà du bord de la carte, pour placer la ligne de la découpe).
   side : côté mesuré ; depth d (mm depuis le bord, vers l'intérieur) de d0 à d1 sur un axe, position le long du
   côté t (mm) centrée sur tc sur l'autre. Gauche / droite : profondeur à l'horizontale ; haut / bas : à la verticale.
   Le bord de la carte est à gauche (côté gauche), à droite (côté droit), en haut (haut), en bas (bas). */
export function loupeGeom(side, W, H, d0, d1, tc) {
  const vert = side === "top" || side === "bottom", k = (vert ? H : W) / (d1 - d0); // pixels par mm
  const toScreen = (d) => (side === "left" ? (d - d0) * k : side === "right" ? W - (d - d0) * k : side === "top" ? (d - d0) * k : H - (d - d0) * k);
  const toDepth = (px) => (side === "left" || side === "top" ? px / k + d0 : (((vert ? H : W) - px) / k) + d0);
  const toMm = (x, y) => { // pixel de la loupe → millimètres sur la carte (repère 63 × 88)
    const d = vert ? toDepth(y) : toDepth(x), t = tc + ((vert ? x - W / 2 : y - H / 2) / k);
    return side === "left" ? [d, t] : side === "right" ? [CARD_W - d, t] : side === "top" ? [t, d] : [t, CARD_H - d];
  };
  return { k, vert, toScreen, toDepth, toMm };
}
export function renderLoupe(det, side, W, H, d0, d1, tc) {
  const g = loupeGeom(side, W, H, d0, d1, tc), h = homography(det.quad, [[0, 0], [CARD_W, 0], [CARD_W, CARD_H], [0, CARD_H]]);
  const out = new ImageData(W, H), o = out.data, tmp = [0, 0, 0];
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const [X, Y] = g.toMm(x + 0.5, y + 0.5), z = h[6] * X + h[7] * Y + 1;
    sample(det.img, (h[0] * X + h[1] * Y + h[2]) / z, (h[3] * X + h[4] * Y + h[5]) / z, tmp);
    const i = (y * W + x) * 4; o[i] = tmp[0]; o[i + 1] = tmp[1]; o[i + 2] = tmp[2]; o[i + 3] = 255;
  }
  return out;
}

/* échantillonneur de la photo en millimètres de la carte (repère 63 × 88, hors carte possible) : coins et bords */
export function photoSampler(det) {
  const h = homography(det.quad, [[0, 0], [CARD_W, 0], [CARD_W, CARD_H], [0, CARD_H]]), img = det.img;
  return (X, Y, out) => { const z = h[6] * X + h[7] * Y + 1; return sample(img, (h[0] * X + h[1] * Y + h[2]) / z, (h[3] * X + h[4] * Y + h[5]) / z, out); };
}
export { median, cdist };
