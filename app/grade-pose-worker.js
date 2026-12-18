/* Pré-grading : coins de la carte par le modèle du scanner (card-pose.onnx), sur le processeur.
   Reçoit une image RGBA 640×640 (photo étirée), renvoie les 4 coins en fractions de l'image. */
importScripts("vendor/ort-1.31/ort.wasm.min.js");
ort.env.wasm.wasmPaths = new URL("vendor/ort-1.31/", self.location.href).href;
ort.env.wasm.numThreads = self.crossOriginIsolated ? Math.min(4, navigator.hardwareConcurrency || 1) : 1;
const N = 640;
let sess = null;
self.onmessage = async (e) => {
  try {
    sess ||= await ort.InferenceSession.create("models/card-pose.onnx?v=1", { executionProviders: ["wasm"] }); // même adresse que le scanner : même cache
    const px = new Uint8ClampedArray(e.data.px), n = N * N, f = new Float32Array(3 * n);
    for (let i = 0; i < n; i++) { f[i] = px[i * 4] / 255; f[n + i] = px[i * 4 + 1] / 255; f[2 * n + i] = px[i * 4 + 2] / 255; }
    const out = await sess.run({ image: new ort.Tensor("float32", f, [1, 3, N, N]) });
    const sc = out.scores.data, kp = out.keypoints.data;
    let best = 0; for (let q = 1; q < sc.length; q++) if (sc[q] > sc[best]) best = q;
    const pts = [];
    for (let c = 0; c < 4; c++) {
      let x = kp[best * 8 + c * 2], y = kp[best * 8 + c * 2 + 1];
      if (x > 1.5 || y > 1.5) { x /= N; y /= N; }
      pts.push([x, y]);
    }
    self.postMessage({ pts, score: sc[best] });
  } catch (err) { self.postMessage({ err: String(err?.message || err) }); }
};
