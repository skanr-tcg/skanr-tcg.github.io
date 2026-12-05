/* Jeux hors connexion (like CardNexus): each game's card database and artwork index are downloaded when the
   user chooses, and kept by the phone across app updates; the scan engine (models + ONNX Runtime) is shared by
   all games and comes with the first one. Files go into the same caches the service worker serves them from:
   data/*.json and models/*.json in card-scanner-data, the models, index and engine in card-scanner-models.
   Without a download nothing changes: a game's files are still fetched when it is first used. */
const DATA_CACHE = "card-scanner-data", MODEL_CACHE = "card-scanner-models";
const MODEL_V = "?v=1"; // same as V in visual-scan/embed-worker.js
const abs = (p) => new URL(p, location.href).href;
const mo = (b) => (b >= 1e6 ? (b / 1e6).toLocaleString("fr-FR", { maximumFractionDigits: b >= 1e7 ? 0 : 1 }) + " Mo" : Math.max(1, Math.round(b / 1e3)) + " Ko");

/** Files of the scan engine this phone uses (same choice as visual-scan/embed-worker.js: the plain build, plus
 *  the WebGPU one — JSPI where the browser has it — when the graphics chip is allowed). */
function engineFiles(gpuOk) {
  const o = "vendor/ort-1.31/";
  const f = ["models/card-pose.onnx" + MODEL_V, "models/card-embed-ygo.onnx" + MODEL_V, o + "ort.wasm.min.js", o + "ort-wasm-simd-threaded.mjs", o + "ort-wasm-simd-threaded.wasm"];
  if (navigator.gpu && gpuOk) f.push(...(typeof WebAssembly.Suspending === "function"
    ? [o + "ort.jspi.min.js", o + "ort-wasm-simd-threaded.jspi.mjs", o + "ort-wasm-simd-threaded.jspi.wasm"]
    : [o + "ort.webgpu.min.js", o + "ort-wasm-simd-threaded.asyncify.mjs", o + "ort-wasm-simd-threaded.asyncify.wasm"]));
  return f;
}
const cacheOf = (p) => (p.startsWith("data/") || p.endsWith(".json") ? DATA_CACHE : MODEL_CACHE);

/** games: { key: { name, file } } (key "ygo" uses cards.json); icon(g): HTML of the game's icon. */
export function createOfflineGames({ games, icon, gpuOk, toast, onChange }) {
  const keys = Object.keys(games);
  const dataFiles = (g) => ["data/" + (g === "ygo" ? "cards.json" : games[g].file), ...(g === "op" || g === "pk" ? [`data/sealed_${g}.json`] : [])];
  const metaFile = (g) => `models/index-${g}.json`;
  const binFile = (g, hash) => `models/index-${g}.bin?h=${hash || "1"}`;
  const state = {}; // game -> { have, size, update, busy, pct }
  let engine = { have: false, size: 0 }, sheet = null;

  const has = async (p) => !!(await caches.match(abs(p)));
  const head = async (p) => { try { const r = await fetch(abs(p), { method: "HEAD", cache: "no-store" }); return +r.headers.get("content-length") || 0; } catch { return 0; } };
  const cachedMeta = async (g) => { const r = await caches.match(abs(metaFile(g))); return r ? r.json().catch(() => null) : null; };
  const onlineMeta = async (g) => { try { const r = await fetch(abs(metaFile(g)), { cache: "no-cache" }); return r.ok ? r : null; } catch { return null; } };

  /** Downloads `files` into their caches, `done(fraction)` as it goes (weighted by each file's size). */
  async function fetchAll(files, sizes, done) {
    const total = sizes.reduce((a, b) => a + b, 0) || 1; let before = 0;
    for (let i = 0; i < files.length; i++) {
      const p = files[i], res = await fetch(abs(p), { cache: "no-cache" });
      if (!res.ok) throw new Error(p + " : " + res.status);
      const reader = res.clone().body?.getReader(); let read = 0;
      if (reader) for (;;) { const { done: end, value } = await reader.read(); if (end) break; read += value.length; done((before + Math.min(read, sizes[i])) / total); }
      await (await caches.open(cacheOf(p))).put(abs(p), res);
      before += sizes[i]; done(before / total);
    }
  }
  // only the current index of each game is kept (a new one comes when cards are added)
  async function dropOldIndexes(g, hash) {
    const c = await caches.open(MODEL_CACHE);
    for (const req of await c.keys()) { const u = new URL(req.url); if (u.pathname.endsWith(`/models/index-${g}.bin`) && u.searchParams.get("h") !== String(hash || "1")) await c.delete(req); }
  }

  async function refresh() {
    const eFiles = engineFiles(gpuOk());
    const [eHave, eSizes] = await Promise.all([Promise.all(eFiles.map(has)), navigator.onLine ? Promise.all(eFiles.map(head)) : []]);
    engine = { have: eHave.every(Boolean), size: eSizes.reduce((a, b) => a + b, 0) || engine.size };
    await Promise.all(keys.map(async (g) => {
      const st = (state[g] ??= {}); if (st.busy) return;
      const meta = await cachedMeta(g);
      st.have = !!meta && (await Promise.all([...dataFiles(g), binFile(g, meta.hash)].map(has))).every(Boolean);
      // a game already used before this page existed: its database may sit in the app's own cache, emptied at
      // each update — copied into the lasting one
      if (st.have) {
        const keep = await caches.open(DATA_CACHE);
        for (const p of [...dataFiles(g), metaFile(g)]) if (!(await keep.match(abs(p)))) { const r = await caches.match(abs(p)); if (r) await keep.put(abs(p), r); }
      }
      const live = navigator.onLine ? await onlineMeta(g) : null, liveMeta = live ? await live.json().catch(() => null) : null;
      st.update = st.have && liveMeta && liveMeta.hash !== meta.hash;
      if (liveMeta) st.size = (await Promise.all([...dataFiles(g), metaFile(g), binFile(g, liveMeta.hash)].map(head))).reduce((a, b) => a + b, 0) || st.size;
    }));
    render();
  }

  async function download(g) {
    const st = state[g]; if (st.busy) return;
    if (!navigator.onLine) { toast("Pas de connexion : le téléchargement reprendra quand tu seras en ligne."); return; }
    st.busy = true; st.pct = 0; render();
    try {
      const live = await onlineMeta(g); if (!live) throw new Error(metaFile(g));
      const meta = await live.clone().json();
      const files = [...dataFiles(g), binFile(g, meta.hash)], eAll = engineFiles(gpuOk());
      const eHave = await Promise.all(eAll.map(has)), eFiles = eAll.filter((p, i) => !eHave[i]);
      const all = [...files, ...eFiles], sizes = await Promise.all(all.map(head));
      await fetchAll(all, sizes, (f) => { st.pct = Math.round(f * 100); paint(g); });
      await (await caches.open(DATA_CACHE)).put(abs(metaFile(g)), live);
      await dropOldIndexes(g, meta.hash);
      st.have = true; st.update = false; engine.have = true;
      navigator.storage?.persist?.().catch(() => {});
      toast(`${games[g].name} est sur ton téléphone : le scan marche sans connexion.`);
    } catch (e) {
      console.warn("offline download", g, e);
      toast(`Téléchargement de ${games[g].name} interrompu. Réessaie avec une bonne connexion.`);
    } finally { st.busy = false; render(); }
  }

  async function remove(g) {
    const st = state[g];
    for (const name of [DATA_CACHE, MODEL_CACHE, ...(await caches.keys()).filter((k) => k.startsWith("card-scanner-v"))]) {
      const c = await caches.open(name);
      for (const req of await c.keys()) {
        const path = new URL(req.url).pathname;
        if (path.endsWith(`/models/index-${g}.bin`) || path.endsWith("/" + metaFile(g)) || (g !== "ygo" && dataFiles(g).some((p) => path.endsWith("/" + p)))) await c.delete(req);
      }
    }
    st.have = false; st.update = false;
    // the engine goes with the last game
    if (!keys.some((k) => state[k].have)) {
      const c = await caches.open(MODEL_CACHE);
      for (const p of engineFiles(true).concat(engineFiles(false))) await c.delete(abs(p));
      engine.have = false;
    }
    toast(`${games[g].name} retiré du téléphone.`);
    render();
  }

  function rowHtml(g) {
    const st = state[g] || {};
    const sub = st.busy ? `Téléchargement… ${st.pct || 0} %` : st.have ? (st.update ? "Nouvelles cartes à télécharger" : "Sur le téléphone") : st.size ? mo(st.size) : "—";
    const btn = st.busy ? `<span class="og-bar"><i style="width:${st.pct || 0}%"></i></span>`
      : st.have ? `${st.update ? `<button class="btn small" type="button" data-og="get" data-g="${g}">Mettre à jour</button>` : `<span class="og-ok" aria-label="Téléchargé">✓</span>`}<button class="btn small danger" type="button" data-og="del" data-g="${g}">Supprimer</button>`
      : `<button class="btn small primary" type="button" data-og="get" data-g="${g}">Télécharger</button>`;
    return `<div class="og-row" data-row="${g}"><span class="og-ico">${icon(g)}</span><div class="og-txt"><strong>${games[g].name}</strong><span class="muted small" data-sub>${sub}</span></div><div class="og-act">${btn}</div></div>`;
  }
  function paint(g) { // progress only, without rebuilding the sheet
    const row = sheet?.querySelector(`[data-row="${g}"]`); if (!row) return;
    row.querySelector("[data-sub]").textContent = `Téléchargement… ${state[g].pct} %`;
    const bar = row.querySelector(".og-bar i"); if (bar) bar.style.width = state[g].pct + "%";
  }
  async function render() {
    onChange?.();
    if (!sheet || sheet.hidden) return;
    const body = sheet.querySelector("#offlineBody");
    const eng = engine.have ? "sur le téléphone" : engine.size ? `${mo(engine.size)}, téléchargé avec le premier jeu` : "téléchargé avec le premier jeu";
    let used = "";
    try { const e = await navigator.storage?.estimate?.(); if (e?.usage) used = `Place utilisée par l'app : ${mo(e.usage)}.`; } catch {}
    body.innerHTML = keys.map(rowHtml).join("") +
      `<p class="muted small">Moteur de scan, commun à tous les jeux : ${eng}.</p>` +
      `<p class="muted small">Un jeu téléchargé se scanne même sans réseau. Les nouvelles cartes s'ajoutent quand tu scannes en ligne. ${used}</p>`;
  }

  return {
    /** Opens the sheet; intro: text shown above the games (first visit of the Scanner). */
    open(intro = "") {
      sheet = document.getElementById("offlineSheet");
      document.getElementById("offlineIntro").textContent = intro;
      document.getElementById("offlineIntro").hidden = !intro;
      sheet.hidden = false; render(); refresh();
    },
    close() { if (sheet) sheet.hidden = true; },
    click(e) {
      const b = e.target.closest("[data-og]"); if (!b) return;
      if (b.dataset.og === "get") download(b.dataset.g); else remove(b.dataset.g);
    },
    /** Is this game's database kept on the phone? */
    async isOnPhone(g) {
      if (!state[g]) await refresh().catch(() => {});
      return !!state[g]?.have || !!state[g]?.busy;
    },
    /** One line for the Réglages panel. */
    async summary() {
      if (!keys.some((g) => state[g])) await refresh().catch(() => {});
      const on = keys.filter((g) => state[g]?.have).map((g) => games[g].name);
      return on.length ? `Sur le téléphone : ${on.join(", ")}.` : "Aucun jeu téléchargé : le scan a besoin du réseau.";
    },
  };
}
