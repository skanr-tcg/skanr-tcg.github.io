/* Yu-Gi-Oh visual engine (Web Worker): finds the card's 4 corners, straightens its artwork,
   computes a 256-number fingerprint and returns the closest cards of the index.
   Models: card-pose.onnx (corner detector, MIT, dhvazquez/mtg_card_pose_estimation) and
   card-embed-ygo.onnx (artwork fingerprints, trained for this app). */
// ?gpu=1: the WebGPU build, models on the graphics chip (iPhone 16e: corners 63 ms instead of 608 ms, but about
// 7 s to prepare the first time). The scanner starts on the ordinary build and moves to this one once it is ready.
const GPU = new URLSearchParams(self.location.search).has("gpu");
// the engine's WebAssembly memory (it only grows), reported with each answer: what this worker really holds
const wasmMems = [];
for (const k of ["instantiate", "instantiateStreaming"]) {
  const f = WebAssembly[k]; if (!f) continue;
  WebAssembly[k] = (...a) => f.apply(WebAssembly, a).then((r) => {
    for (const v of Object.values((r.instance || r).exports || {})) if (v instanceof WebAssembly.Memory) wasmMems.push(v);
    return r;
  });
}
{ // memory created by the engine itself (then handed to WebAssembly) is caught here
  const M = WebAssembly.Memory;
  const Hooked = function (d) { const m = new M(d); wasmMems.push(m); return m; };
  Hooked.prototype = M.prototype; WebAssembly.Memory = Hooked;
}
// graphics chip memory reserved by WebGPU (buffers made minus buffers destroyed)
let gpuBytes = 0;
if (self.GPUDevice) {
  const cb = GPUDevice.prototype.createBuffer;
  GPUDevice.prototype.createBuffer = function (d) {
    const b = cb.call(this, d), size = d.size || 0; gpuBytes += size;
    const ds = b.destroy.bind(b); let gone = false;
    b.destroy = () => { if (!gone) { gone = true; gpuBytes -= size; } return ds(); };
    return b;
  };
}
const gpuMB = () => Math.round(gpuBytes / 1048576);
const memMB = () => Math.round(wasmMems.reduce((s, m) => s + m.buffer.byteLength, 0) / 1048576);
// WebGPU build: the JSPI one where the browser has it (iPhone Safari 27, Chrome). Measured on the iPhone: the
// "asyncify" build (27 MB of WebAssembly) made Safari's page memory jump by ~1.7 GB while compiling it, and iOS
// closed the page at 2 GB; the JSPI build (17 MB) adds ~230 MB and runs faster (65 ms a passage instead of 74).
// ?opt=asyncify forces the old one (comparisons).
const JSPI = GPU && typeof WebAssembly.Suspending === "function" && !new URLSearchParams(self.location.search).get("opt")?.includes("asyncify");
importScripts(!GPU ? "../vendor/ort-1.31/ort.wasm.min.js" : JSPI ? "../vendor/ort-1.31/ort.jspi.min.js" : "../vendor/ort-1.31/ort.webgpu.min.js");
importScripts("track.js");   // corner tracking between two runs of the corner model (self.cardTrack)
ort.env.wasm.wasmPaths = new URL("../vendor/ort-1.31/", self.location.href).href;
ort.env.wasm.numThreads = self.crossOriginIsolated ? Math.min(4, navigator.hardwareConcurrency || 1) : 1;
const EP = GPU ? ["webgpu"] : ["wasm"];
// Memory settings tried on the iPhone (Safari's WebGPU made the page peak near its 2 GB limit), chosen by
// ?opt=… in the worker's address (test page only for now):
//   gpuio   input and outputs kept on the graphics chip (no copy back and forth at each frame)
//   capture gpuio + "graph capture": the run is recorded once and replayed without new allocations
//   basic   lighter model optimisation when the session is created
//   noarena no pre-reserved memory pool
//   posecpu the corner model on the processor, only the fingerprint model on the graphics chip
//   embedcpu the fingerprint model on the processor, only the corner model on the graphics chip
//   nosuivi  no corner tracking: the corners of the last model run kept in between (scanner before 2026-12-06)
const OPT = new Set((new URLSearchParams(self.location.search).get("opt") || "").split(",").filter(Boolean));
const SPLIT = OPT.has("posecpu") || OPT.has("embedcpu");
const CAPTURE = GPU && !SPLIT && OPT.has("capture"), GPU_IO = GPU && !SPLIT && (CAPTURE || OPT.has("gpuio"));
/** Engine of one model: the processor for the one moved off the graphics chip by posecpu / embedcpu. */
const epOf = (f) => (OPT.has("posecpu") && f.startsWith("card-pose")) || (OPT.has("embedcpu") && f.startsWith("card-embed")) ? ["wasm"] : EP;
const SESSION = {
  executionProviders: EP,
  ...(OPT.has("basic") ? { graphOptimizationLevel: "basic" } : {}),
  ...(OPT.has("noarena") ? { enableCpuMemArena: false, enableMemPattern: false } : {}),
  ...(GPU_IO ? { preferredOutputLocation: "gpu-buffer" } : {}),
  ...(CAPTURE ? { enableGraphCapture: true } : {}),
};
let device = null, gpuIO = null;
/** One run of a model on a float input: its outputs as plain arrays (from the graphics chip when gpuio). */
async function runModel(sess, which, buf, dims) {
  if (!gpuIO) {
    const out = await sess.run({ image: new ort.Tensor("float32", buf, dims) });
    return Object.fromEntries(Object.entries(out).map(([k, t]) => [k, t.data]));
  }
  const io = gpuIO[which];
  device.queue.writeBuffer(io.buf, 0, buf);
  const out = await sess.run({ image: io.tensor });
  const res = {};
  for (const [k, t] of Object.entries(out)) { res[k] = await t.getData(); if (!CAPTURE) t.dispose(); }
  return res;
}

// artwork box inside the card (fractions): Yu-Gi-Oh by default, other games give theirs in their index file
let ART = [0.12, 0.185, 0.76, 0.52];
const MEAN = [0.485, 0.456, 0.406], STD = [0.229, 0.224, 0.225];
const POSE = 640, EMB = 224, TOP = 10;
let rot = null;   // big indexes (Pokémon, Magic): stored turned, see search()
let pose, embed, index, ids, dim, quad = null, lastTop = 0, sinceDetect = 0, prevGray = null;

function half(u) {                                // float16 -> float32
  const e = (u >> 10) & 31, m = u & 1023, s = u & 32768 ? -1 : 1;
  if (e === 0) return s * m * 2 ** -24;
  if (e === 31) return m ? NaN : s * Infinity;
  return s * (1 + m / 1024) * 2 ** (e - 15);
}

// Bump when a model or the index is rebuilt (the service worker keeps them by URL).
const V = "?v=1";
async function init(base, game = "ygo") {
  // the index is completed each night with the new cards: its small description (ids + hash) is always asked
  // to the server, the 7 MB index itself is kept by the phone until its hash changes
  // one index per game (index-ygo, index-rb…), same embedding model
  const metaP = fetch(base + `models/index-${game}.json`, { cache: "no-cache" }).then((r) => { if (!r.ok) throw new Error(`index-${game}.json`); return r.json(); });
  const create = (f) => ort.InferenceSession.create(base + "models/" + f + V, { ...SESSION, executionProviders: epOf(f) });
  // WebGPU creates one session at a time ("another WebGPU EP inference session is being created");
  // each step is told to the page: if the page is closed, the diagnostic says during which one
  const step = (s) => { if (GPU) self.postMessage({ type: "step", step: s }); };
  step("modèle des coins");
  const models = GPU ? create("card-pose.onnx").then(async (p) => { step("modèle des empreintes"); return [p, await create("card-embed-ygo.onnx")]; })
    : Promise.all([create("card-pose.onnx"), create("card-embed-ygo.onnx")]);
  const [[p, e], meta, bin] = await Promise.all([
    models,
    metaP,
    metaP.then((m) => fetch(base + `models/index-${game}.bin?h=` + (m.hash || V.slice(3)))).then((r) => { if (!r.ok) throw new Error(`index-${game}.bin`); return r.arrayBuffer(); }),
  ]);
  pose = p; embed = e; ids = meta.ids; dim = meta.dim;
  rot = null;
  if (meta.rot) { const b = atob(meta.rot), u = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i); rot = new Float32Array(u.buffer); }
  if (Array.isArray(meta.art) && meta.art.length === 4) ART = meta.art;
  step("index des cartes");
  const raw = new Uint16Array(bin), table = new Float32Array(65536);
  for (let i = 0; i < 65536; i++) table[i] = half(i);
  index = new Float32Array(raw.length);
  for (let i = 0; i < raw.length; i++) index[i] = table[raw[i]];
  if (GPU_IO) {
    // input buffers on the graphics chip, made once; each frame only writes into them
    device = await ort.env.webgpu.device;
    const mk = (n, dims) => {
      const buf = device.createBuffer({ size: n * 4, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST });
      return { buf, tensor: ort.Tensor.fromGpuBuffer(buf, { dataType: "float32", dims }) };
    };
    gpuIO = { pose: mk(poseBuf.length, [1, 3, POSE, POSE]), embed: mk(embBuf.length, [1, 3, EMB, EMB]) };
  }
  if (GPU) {
    // the first run on the graphics chip prepares everything (seconds): done here, before any real frame
    step("premier passage des coins");
    await runModel(pose, "pose", poseBuf, [1, 3, POSE, POSE]);
    step("premier passage des empreintes");
    await runModel(embed, "embed", embBuf, [1, 3, EMB, EMB]);
  }
}

/** Bilinear sample of an RGBA image at (x, y). */
function sample(px, W, H, x, y, out, o) {
  x = Math.min(W - 1.001, Math.max(0, x)); y = Math.min(H - 1.001, Math.max(0, y));
  const x0 = x | 0, y0 = y | 0, fx = x - x0, fy = y - y0, i = (y0 * W + x0) * 4, j = i + W * 4;
  for (let c = 0; c < 3; c++) {
    const a = px[i + c] + (px[i + 4 + c] - px[i + c]) * fx, b = px[j + c] + (px[j + 4 + c] - px[j + c]) * fx;
    out[o + c] = a + (b - a) * fy;
  }
}

/** Homography from the unit square (u, v) to the quad TL, TR, BR, BL (Heckbert). */
function squareToQuad(q) {
  const [[x0, y0], [x1, y1], [x2, y2], [x3, y3]] = q;
  const dx1 = x1 - x2, dx2 = x3 - x2, dy1 = y1 - y2, dy2 = y3 - y2, sx = x0 - x1 + x2 - x3, sy = y0 - y1 + y2 - y3;
  let g = 0, h = 0;
  if (sx || sy) { const d = dx1 * dy2 - dx2 * dy1; g = (sx * dy2 - dx2 * sy) / d; h = (dx1 * sy - sx * dy1) / d; }
  return [x1 - x0 + g * x1, x3 - x0 + h * x3, x0, y1 - y0 + g * y1, y3 - y0 + h * y3, y0, g, h];
}
function mapUV(H, u, v) {
  const w = H[6] * u + H[7] * v + 1;
  return [(H[0] * u + H[1] * v + H[2]) / w, (H[3] * u + H[4] * v + H[5]) / w];
}

/** Corners in pixel order TL, TR, BR, BL, short side on top (portrait card). */
function order(pts) {
  const cx = pts.reduce((s, p) => s + p[0], 0) / 4, cy = pts.reduce((s, p) => s + p[1], 0) / 4;
  let p = [...pts].sort((a, b) => Math.atan2(a[1] - cy, a[0] - cx) - Math.atan2(b[1] - cy, b[0] - cx));
  let k = 0; for (let i = 1; i < 4; i++) if (p[i][0] + p[i][1] < p[k][0] + p[k][1]) k = i;
  p = [...p.slice(k), ...p.slice(0, k)];
  const d = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  if (d(p[0], p[1]) > d(p[0], p[3])) p = [...p.slice(1), p[0]];
  return p;
}

// input buffers made once and reused: a new 5 MB array per frame filled the iPhone's memory faster than it was
// freed once frames came 5 times faster (WebGPU), and iOS closed the page
const poseBuf = new Float32Array(3 * POSE * POSE), embBuf = new Float32Array(3 * EMB * EMB), tmp = new Float32Array(3);

async function detect(px, W, H) {
  const n = POSE * POSE, f = poseBuf;
  for (let y = 0; y < POSE; y++) for (let x = 0; x < POSE; x++) {   // stretched to 640 x 640, values 0..1
    sample(px, W, H, (x + 0.5) * W / POSE - 0.5, (y + 0.5) * H / POSE - 0.5, tmp, 0);
    const i = y * POSE + x; f[i] = tmp[0] / 255; f[n + i] = tmp[1] / 255; f[2 * n + i] = tmp[2] / 255;
  }
  const out = await runModel(pose, "pose", f, [1, 3, POSE, POSE]);
  const sc = out.scores, kp = out.keypoints;
  let best = 0; for (let q = 1; q < sc.length; q++) if (sc[q] > sc[best]) best = q;
  const pts = [];
  for (let c = 0; c < 4; c++) {
    let x = kp[best * 8 + c * 2], y = kp[best * 8 + c * 2 + 1];
    if (x <= 1.5 && y <= 1.5) { x *= W; y *= H; } else { x *= W / POSE; y *= H / POSE; }
    pts.push([x, y]);
  }
  return order(pts);
}

async function fingerprint(px, W, H, q) {
  const Hm = squareToQuad(q), n = EMB * EMB, f = embBuf;
  for (let y = 0; y < EMB; y++) for (let x = 0; x < EMB; x++) {
    const [sx, sy] = mapUV(Hm, ART[0] + ART[2] * (x + 0.5) / EMB, ART[1] + ART[3] * (y + 0.5) / EMB);
    sample(px, W, H, sx, sy, tmp, 0);
    const i = y * EMB + x;
    for (let c = 0; c < 3; c++) f[c * n + i] = (tmp[c] / 255 - MEAN[c]) / STD[c];
  }
  const out = await runModel(embed, "embed", f, [1, 3, EMB, EMB]);
  const v = Object.values(out)[0];
  let s = 0; for (let j = 0; j < dim; j++) s += v[j] * v[j];
  s = Math.sqrt(s) || 1;
  const vn = new Float32Array(dim); for (let j = 0; j < dim; j++) vn[j] = v[j] / s;
  return vn;
}

/* Big indexes (Pokémon, Magic) are stored turned by an orthonormal matrix (index-<game>.json "rot", made by
   tools/build_art_index.py): scores are unchanged and the first numbers of each card carry the most. Every card is
   sorted on its first COARSE numbers, then the best CANDS are scored in full: ~4 times less work (Magic, 51 305 cards:
   ~130 ms a frame on the iPhone in full). Measured on 600 fake photos: same first card as the full search for every
   one above the thresholds (card-scanner-train/two_stage.py). */
const COARSE = 64, CANDS = 300;
let coarse = null, coarseSel = null;
function search(v) {
  const N = ids.length, top = [];
  const keep = (k, s) => {
    if (top.length < TOP || s > top[top.length - 1].score) {
      top.push({ id: ids[k], score: s }); top.sort((a, b) => b.score - a.score); if (top.length > TOP) top.pop();
    }
  };
  if (!rot || N <= CANDS * 4) {
    for (let k = 0; k < N; k++) {
      let s = 0; const o = k * dim;
      for (let j = 0; j < dim; j++) s += v[j] * index[o + j];
      keep(k, s);
    }
    return top;
  }
  const q = new Float32Array(dim);
  for (let i = 0; i < dim; i++) { let s = 0; const o = i * dim; for (let j = 0; j < dim; j++) s += rot[o + j] * v[j]; q[i] = s; }
  if (!coarse || coarse.length !== N) { coarse = new Float32Array(N); coarseSel = new Float32Array(N); }
  for (let k = 0; k < N; k++) {
    let s = 0; const o = k * dim;
    for (let j = 0; j < COARSE; j++) s += q[j] * index[o + j];
    coarse[k] = s;
  }
  // the CANDS-th best coarse score (quickselect on a copy), then the full score of every card at or above it
  coarseSel.set(coarse);
  const a = coarseSel, want = CANDS - 1;
  let lo = 0, hi = N - 1;
  while (lo < hi) {
    const p = a[(lo + hi) >> 1]; let i = lo, j = hi;
    while (i <= j) { while (a[i] > p) i++; while (a[j] < p) j--; if (i <= j) { const t = a[i]; a[i] = a[j]; a[j] = t; i++; j--; } }
    if (want <= j) hi = j; else if (want >= i) lo = i; else break;
  }
  const thr = a[want];
  for (let k = 0; k < N; k++) {
    if (coarse[k] < thr) continue;
    let s = 0; const o = k * dim;
    for (let j = 0; j < dim; j++) s += q[j] * index[o + j];
    keep(k, s);
  }
  return top;
}

/* The app's code reader through this engine (WebGPU build only): no second ONNX Runtime in the page. Measured on
   the iPhone: the text finder (det) 76 ms on the graphics chip against 115 ms on the processor, the line reader
   (rec) 39 ms on the processor against 54 on the graphics chip; so det on WebGPU, rec on the processor (wasm).
   Sessions made at the first use. */
let baseUrl = "", ocrSessions = null;
async function ocrSession(model) {
  if (!ocrSessions) {
    const mk = (f, ep) => ort.InferenceSession.create(baseUrl + "vendor/paddle/" + f, { executionProviders: ep, graphOptimizationLevel: "all" });
    ocrSessions = (async () => { const det = await mk("det.onnx", EP); return { det, rec: await mk("rec.onnx", ["wasm"]) }; })();
    ocrSessions.catch(() => { ocrSessions = null; });
  }
  return (await ocrSessions)[model];
}

self.onmessage = async ({ data }) => {
  if (data.type === "ocr") {
    // own answer type: an error here sends the app back to its own code reader, it does not stop the scanner
    try {
      const s = await ocrSession(data.model);
      const out = await s.run({ [s.inputNames[0]]: new ort.Tensor("float32", data.data, data.dims) });
      const t = out[s.outputNames[0]], res = new Float32Array(t.data);
      self.postMessage({ type: "ocr", data: res, dims: t.dims }, [res.buffer]);
    } catch (error) {
      self.postMessage({ type: "ocr-error", message: String(error && error.message || error) });
    }
    return;
  }
  try {
    if (data.type === "init") {
      baseUrl = data.base;
      await init(data.base, data.game);
      self.postMessage({ type: "ready", memMB: memMB(), gpuMB: gpuMB(), opt: [...OPT].join(","), build: GPU ? (JSPI ? "jspi" : "asyncify") : "wasm" });
      return;
    }
    const { pixels, width: W, height: H } = data;
    const t0 = performance.now();
    // Corner model again when there is no card yet (score < 0.45), every 6 frames, when the card cannot be followed,
    // and (graphics chip only: on the processor a run costs ~0.6 s) every other frame while the card is not well
    // recognised (0.45–0.75: a run's corners can be off, a new one often fixes them). In between, the corners follow
    // the card (track.js) instead of staying where the last run put them. On the recorded phone sessions
    // (card-scanner-train/track_eval.py, and __cs.replayVisualSession with opt "nosuivi" for the old way):
    // Riftbound 15 "sure" frames instead of 7 and cards sure up to 4 frames sooner, One Piece 6 instead of 2,
    // Naruto 10 instead of 8, Yu-Gi-Oh the same codes; the model runs on ~64 % of the frames instead of 45 %
    // (processor: ~52 %).
    // gray copy for the tracking: only when there is a card to follow (no card: ~15 ms saved on the iPhone)
    let gray = null, posed = false, tracked = false;
    const old = OPT.has("nosuivi");
    // alt: the corner model runs again on a card not well recognised; the tracked corners then compete with its
    // new ones and the better fingerprint wins (a new run is not always better: a Yu-Gi-Oh card fell from 0.52 to 0.45)
    const alt = GPU && !old && !!quad && lastTop >= 0.45 && lastTop < 0.75 && sinceDetect % 2 === 1;
    const again = !quad || lastTop < 0.45 || sinceDetect + 1 >= 6 || alt;
    let rival = null;
    if (!again && old) tracked = true;   // old corners kept
    else if (!again || alt) {
      if (prevGray) gray = self.cardTrack.grayPyramid(pixels, W, H);
      const q = gray && self.cardTrack.trackQuad(prevGray, gray, quad);
      if (q && alt) rival = q;
      else if (q) { quad = q; tracked = true; }
    }
    if (again || !tracked) { quad = await detect(pixels, W, H); posed = true; sinceDetect = 0; }
    else sinceDetect++;
    const t1 = performance.now();
    let top = search(await fingerprint(pixels, W, H, quad));
    if (rival) {
      const t = search(await fingerprint(pixels, W, H, rival));
      if (t[0].score > top[0].score) { quad = rival; top = t; tracked = true; }
    }
    if (!posed && top[0].score < 0.45) {              // the card moved: find it again on this frame
      quad = await detect(pixels, W, H); posed = true; sinceDetect = 0;
      top = search(await fingerprint(pixels, W, H, quad));
    }
    lastTop = top[0].score;
    // kept for the next frame only if it may follow this card (below 0.45 the corner model runs again anyway)
    prevGray = !old && lastTop >= 0.45 ? gray || self.cardTrack.grayPyramid(pixels, W, H) : null;
    const t2 = performance.now();
    self.postMessage({ type: "result", quad: quad.map(([x, y]) => [x / W, y / H]), top, posed, tracked,
      poseMs: Math.round(t1 - t0), embedMs: Math.round(t2 - t1), memMB: memMB(), gpuMB: gpuMB() });
  } catch (error) {
    self.postMessage({ type: "error", message: String(error && error.message || error) });
  }
};
