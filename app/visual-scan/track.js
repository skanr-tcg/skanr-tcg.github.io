/* Corner tracking between two runs of the corner model (embed-worker.js).
   The card's corners are followed from one frame to the next: a grid of 35 points inside the card is tracked
   (pyramidal Lucas-Kanade on a 320 px gray copy, checked forwards and backwards) and an affine move is fitted to
   the points that agree. Measured on 10 recorded phone sessions (card-scanner-train/track_eval.py): tracked
   corners stay 2–7 px from a fresh detection where the old corners were 35–40 px off, for ~10 ms a frame.
   Same algorithm and settings as track_eval.py: change both together. */

const TRACK_W = 320, LEVELS = 3, HALF = 4, ITERS = 8;
const WIN = (2 * HALF + 1) ** 2;
const GRID = [];
for (let j = 0; j < 7; j++) for (let i = 0; i < 5; i++) GRID.push([0.08 + 0.84 * i / 4, 0.06 + 0.88 * j / 6]);

/** Gray pyramid of an RGBA frame W × H: levels 320 px wide, 160, 80; k = 320 / W. */
function grayPyramid(px, W, H) {
  const k = TRACK_W / W, w = TRACK_W, h = Math.max(8, Math.round(H * k));
  const g = new Float32Array(w * h);
  // each gray pixel: mean of the frame pixels it covers (the frame is 2–3 times bigger)
  for (let y = 0; y < h; y++) {
    const y0 = Math.floor(y / k), y1 = Math.max(y0 + 1, Math.min(H, Math.floor((y + 1) / k)));
    for (let x = 0; x < w; x++) {
      const x0 = Math.floor(x / k), x1 = Math.max(x0 + 1, Math.min(W, Math.floor((x + 1) / k)));
      let s = 0, n = 0;
      for (let yy = y0; yy < y1; yy++) for (let xx = x0; xx < x1; xx++) {
        const i = (yy * W + xx) * 4; s += 0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2]; n++;
      }
      g[y * w + x] = s / n;
    }
  }
  const pyr = [{ d: g, w, h }];
  for (let l = 1; l < LEVELS; l++) {
    const p = pyr[l - 1], ww = p.w >> 1, hh = p.h >> 1, d = new Float32Array(ww * hh);
    for (let y = 0; y < hh; y++) for (let x = 0; x < ww; x++) {
      const i = 2 * y * p.w + 2 * x;
      d[y * ww + x] = 0.25 * (p.d[i] + p.d[i + 1] + p.d[i + p.w] + p.d[i + p.w + 1]);
    }
    pyr.push({ d, w: ww, h: hh });
  }
  return { pyr, k, W, H };
}

function at(img, x, y) {
  x = Math.min(img.w - 1.001, Math.max(0, x)); y = Math.min(img.h - 1.001, Math.max(0, y));
  const x0 = x | 0, y0 = y | 0, fx = x - x0, fy = y - y0, i = y0 * img.w + x0, d = img.d;
  const a = d[i] + (d[i + 1] - d[i]) * fx, b = d[i + img.w] + (d[i + img.w + 1] - d[i + img.w]) * fx;
  return a + (b - a) * fy;
}

const T = new Float32Array(WIN), GX = new Float32Array(WIN), GY = new Float32Array(WIN);
/** One point from pyramid A to pyramid B: [x, y, mean abs error, gradient determinant] (level-0 coords). */
function lkPoint(A, B, x, y) {
  let dx = 0, dy = 0, det = 0;
  for (let L = LEVELS - 1; L >= 0; L--) {
    const s = 2 ** L, I0 = A[L], I1 = B[L], px = x / s, py = y / s;
    let a = 0, b = 0, c = 0, n = 0;
    for (let oy = -HALF; oy <= HALF; oy++) for (let ox = -HALF; ox <= HALF; ox++, n++) {
      const X = px + ox, Y = py + oy;
      T[n] = at(I0, X, Y);
      const gx = (at(I0, X + 1, Y) - at(I0, X - 1, Y)) / 2, gy = (at(I0, X, Y + 1) - at(I0, X, Y - 1)) / 2;
      GX[n] = gx; GY[n] = gy; a += gx * gx; b += gx * gy; c += gy * gy;
    }
    det = a * c - b * b;
    let ux = dx / s, uy = dy / s;
    for (let it = 0; it < ITERS && det; it++) {
      let bx = 0, by = 0; n = 0;
      for (let oy = -HALF; oy <= HALF; oy++) for (let ox = -HALF; ox <= HALF; ox++, n++) {
        const e = at(I1, px + ox + ux, py + oy + uy) - T[n]; bx += GX[n] * e; by += GY[n] * e;
      }
      const sx = -(c * bx - b * by) / det, sy = -(a * by - b * bx) / det;
      ux += sx; uy += sy;
      if (Math.abs(sx) < 0.03 && Math.abs(sy) < 0.03) break;
    }
    dx = ux * s; dy = uy * s;
  }
  let err = 0, n = 0;
  for (let oy = -HALF; oy <= HALF; oy++) for (let ox = -HALF; ox <= HALF; ox++, n++) err += Math.abs(at(B[0], x + dx + ox, y + dy + oy) - at(A[0], x + ox, y + oy));
  return [x + dx, y + dy, err / WIN, det];
}

/** Homography from the unit square to the quad TL, TR, BR, BL (as squareToQuad in the worker). */
function uvToQuad(q, u, v) {
  const [[x0, y0], [x1, y1], [x2, y2], [x3, y3]] = q;
  const dx1 = x1 - x2, dx2 = x3 - x2, dy1 = y1 - y2, dy2 = y3 - y2, sx = x0 - x1 + x2 - x3, sy = y0 - y1 + y2 - y3;
  let g = 0, h = 0;
  if (sx || sy) { const d = dx1 * dy2 - dx2 * dy1; g = (sx * dy2 - dx2 * sy) / d; h = (dx1 * sy - sx * dy1) / d; }
  const w = g * u + h * v + 1;
  return [((x1 - x0 + g * x1) * u + (x3 - x0 + h * x3) * v + x0) / w, ((y1 - y0 + g * y1) * u + (y3 - y0 + h * y3) * v + y0) / w];
}

/** Least squares affine move P -> Q (arrays of [x, y]): [a, b, c, d, e, f] with x' = a x + b y + c, y' = d x + e y + f. */
function affine(P, Q) {
  let sxx = 0, sxy = 0, syy = 0, sx = 0, sy = 0, n = P.length;
  const r = [[0, 0, 0], [0, 0, 0]];
  for (let i = 0; i < n; i++) {
    const [x, y] = P[i]; sxx += x * x; sxy += x * y; syy += y * y; sx += x; sy += y;
    for (let k = 0; k < 2; k++) { const t = Q[i][k]; r[k][0] += x * t; r[k][1] += y * t; r[k][2] += t; }
  }
  const M = [[sxx, sxy, sx], [sxy, syy, sy], [sx, sy, n]];
  const det3 = (m) => m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]);
  const D = det3(M); if (Math.abs(D) < 1e-9) return null;
  const out = [];
  for (let k = 0; k < 2; k++) for (let col = 0; col < 3; col++) {          // Cramer's rule
    const m = M.map((row, i) => row.map((v, j) => (j === col ? r[k][i] : v)));
    out.push(det3(m) / D);
  }
  return out;
}

/** quad (frame pixels, TL TR BR BL) followed from frame a to frame b (grayPyramid results): the new quad, or null
    when the card cannot be followed (the worker then runs the corner model again). */
function trackQuad(a, b, quad) {
  if (!a || !b || a.W !== b.W || a.H !== b.H) return null;
  const k = a.k, P = [], Q = [];
  for (const [u, v] of GRID) {
    const [x, y] = uvToQuad(quad, u, v), X = x * k, Y = y * k;
    const [x1, y1, err, det] = lkPoint(a.pyr, b.pyr, X, Y);
    if (!(det > 1e3) || err >= 18) continue;
    const [xb, yb] = lkPoint(b.pyr, a.pyr, x1, y1);                 // tracked back, it must come home
    if (Math.hypot(xb - X, yb - Y) >= 1) continue;
    P.push([X, Y]); Q.push([x1, y1]);
  }
  if (P.length < 8) return null;
  let A = P, B = Q, m = null;
  for (let pass = 0; pass < 2; pass++) {                             // fit, then drop the worst points once
    m = affine(A, B); if (!m) return null;
    const res = A.map(([x, y], i) => Math.hypot(m[0] * x + m[1] * y + m[2] - B[i][0], m[3] * x + m[4] * y + m[5] - B[i][1]));
    const med = [...res].sort((p, q) => p - q)[res.length >> 1], lim = Math.max(1, 3 * med);
    const keep = res.map((r) => r < lim);
    if (keep.every(Boolean)) break;
    A = A.filter((_, i) => keep[i]); B = B.filter((_, i) => keep[i]);
    if (A.length < 8) return null;
  }
  return quad.map(([x, y]) => { const X = x * k, Y = y * k; return [(m[0] * X + m[1] * Y + m[2]) / k, (m[3] * X + m[4] * Y + m[5]) / k]; });
}

// classic script (importScripts in the worker; a plain <script> for tests): one global
self.cardTrack = { grayPyramid, trackQuad };
