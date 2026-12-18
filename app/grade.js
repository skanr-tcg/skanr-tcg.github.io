/* Page « Pré-grading » : photo HD du recto et du verso → centrage mesuré → note maximale que le centrage
   permet chez PSA, BGS, CGC et PCA. Indépendante du scanner (aucun modèle chargé). */
import { analyse, ratios } from "./grade-measure.js";
import { SCALES, capFor } from "./grade-scales.js";

const SIDES = ["left", "right", "top", "bottom"];
const LBL = { left: "Gauche", right: "Droite", top: "Haut", bottom: "Bas" };
const FACE = { front: "Recto", back: "Verso" };
const fmt = (v, n = 1) => v.toFixed(n).replace(".", ",");
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

let root = null, face = "front", sel = "left", busy = "";
const S = { front: null, back: null }; // { res, manual:{}, base:HTMLCanvasElement }

export function open(el) {
  if (!document.getElementById("gradeCss")) {
    const l = document.createElement("link"); l.id = "gradeCss"; l.rel = "stylesheet"; l.href = "grade.css?v=1"; document.head.appendChild(l);
  }
  if (root !== el) { root = el; build(); }
  render();
}

function build() {
  root.innerHTML = `
  <header class="list-head"><h1 class="title-input static">Pré-grading</h1></header>
  <p class="gr-intro">Mesure le <b>centrage</b> de ta carte Pokémon sur une photo HD et donne la note maximale qu'il permet chez PSA, BGS, CGC et PCA. Coins, bords et surface ne sont pas encore évalués.</p>
  <details class="gr-tips" id="grTips">
    <summary>Comment prendre la photo (important pour la précision)</summary>
    <ol>
      <li><b>Sors la carte de sa pochette</b> : le plastique cache les bords et fait des reflets.</li>
      <li>Pose-la <b>bien à plat</b> sur un <b>fond uni et mat</b>, de préférence sombre (tapis de jeu noir, feuille noire), sans motif.</li>
      <li>Lumière <b>douce</b> (jour près d'une fenêtre, plafonnier), <b>sans flash</b>, sans l'ombre du téléphone sur la carte.</li>
      <li>Tiens le téléphone <b>bien parallèle</b> à la carte, à 25-30 cm, avec le <b>zoom ×2</b> (moins de déformation qu'en grand-angle). Coudes posés sur la table.</li>
      <li>Laisse une <b>marge</b> tout autour : la carte remplit environ les deux tiers de l'image. Touche la carte à l'écran pour faire la mise au point.</li>
      <li>Utilise <b>l'appareil photo du téléphone</b> en <b>résolution maximale</b> (iPhone : Réglages › Appareil photo › Formats › Résolution 48 Mpx ; Android : résolution maximale), sans mode Portrait ni filtre, puis « Choisir une photo ».</li>
      <li>Une photo pour le <b>recto</b>, une pour le <b>verso</b>.</li>
    </ol>
  </details>
  <div class="segmented gr-face" role="tablist">
    <button class="seg on" type="button" data-face="front">Recto</button><button class="seg" type="button" data-face="back">Verso</button>
  </div>
  <div class="gr-slot" id="grSlot"></div>
  <div class="gr-result" id="grResult"></div>
  <p class="gr-foot">Estimation indicative : seules les sociétés de grading donnent une note. PSA et CGC : barèmes officiels. BGS : barème des guides, à confirmer. PCA : pas de barème de centrage publié, estimation sur la même base.</p>`;
  if (!localStorage.getItem("cs-grade-tips")) { root.querySelector("#grTips").open = true; localStorage.setItem("cs-grade-tips", "1"); }
  root.addEventListener("click", onClick);
  root.addEventListener("change", (e) => { const f = e.target.closest("input[type=file]")?.files?.[0]; if (f) { run(f); e.target.value = ""; } });
}

function onClick(e) {
  const t = e.target.closest("button"); if (!t) return;
  if (t.dataset.face) { face = t.dataset.face; render(); return; }
  if (t.dataset.side) { sel = t.dataset.side; renderSlot(); return; }
  const st = S[face];
  if (t.dataset.nudge && st) { const r = st.res.borders[sel]; const cur = st.manual[sel] ?? (r.ok ? r.mm : 3); st.manual[sel] = Math.max(0.05, cur + Number(t.dataset.nudge)); refresh(); return; }
  if (t.id === "grAuto" && st) { delete st.manual[sel]; refresh(); return; }
  if (t.id === "grRedo") { S[face] = null; render(); return; }
}

async function run(file) {
  const f = face; busy = "Analyse…"; renderSlot();
  try {
    const res = await analyse(file, (m) => { busy = m; const b = root.querySelector(".gr-busy"); if (b) b.textContent = m; });
    await new Promise(requestAnimationFrame);
    if (res.err) { S[f] = { err: res.err }; }
    else {
      const base = document.createElement("canvas"); base.width = res.card.w; base.height = res.card.h;
      base.getContext("2d").putImageData(res.card.image, 0, 0);
      S[f] = { res, manual: {}, base };
      sel = SIDES.find((s) => !res.borders[s].ok) || "left";
    }
  } catch (err) { console.error(err); S[f] = { err: "Impossible de lire cette photo (" + (err.message || err) + ")." }; }
  busy = ""; render();
}

function render() {
  root.querySelectorAll("[data-face]").forEach((b) => {
    b.classList.toggle("on", b.dataset.face === face);
    b.textContent = FACE[b.dataset.face] + (S[b.dataset.face]?.res ? " ✓" : "");
  });
  renderSlot(); renderResult();
}
function refresh() { drawCard(); drawLoupe(); renderChips(); renderResult(); }

function renderSlot() {
  const slot = root.querySelector("#grSlot"), st = S[face];
  if (busy) { slot.innerHTML = `<div class="gr-empty"><span class="gr-spin"></span><p class="gr-busy">${esc(busy)}</p></div>`; return; }
  if (!st?.res) {
    slot.innerHTML = `<div class="gr-empty">
      ${st?.err ? `<p class="note">${esc(st.err)}</p>` : `<p>Photo du <b>${FACE[face].toLowerCase()}</b> de la carte</p>`}
      <div class="gr-pick">
        <label class="btn primary"><svg class="ico"><use href="#i-image"/></svg> Choisir une photo<input type="file" accept="image/*" hidden></label>
        <label class="btn"><svg class="ico"><use href="#i-camera"/></svg> Prendre une photo<input type="file" accept="image/*" capture="environment" hidden></label>
      </div>
      <p class="gr-hint">« Choisir une photo » garde la pleine résolution de l'appareil photo du téléphone.</p></div>`;
    return;
  }
  slot.innerHTML = `
    <div class="gr-view">
      <canvas class="gr-card" id="grCard" width="${st.res.card.w}" height="${st.res.card.h}"></canvas>
      <div class="gr-side">
        <div class="gr-chips" id="grChips"></div>
        <canvas class="gr-loupe" id="grLoupe"></canvas>
        <div class="gr-adj">
          <button class="btn small" type="button" data-nudge="-0.05" aria-label="Réduire la bordure">−</button>
          <button class="btn small" type="button" id="grAuto">Auto</button>
          <button class="btn small" type="button" data-nudge="0.05" aria-label="Agrandir la bordure">+</button>
        </div>
        <p class="gr-hint">Glisse la ligne bleue dans la loupe pour la placer sur le début du cadre imprimé.</p>
      </div>
    </div>
    <ul class="gr-quality" id="grQuality"></ul>
    <button class="btn small gr-redo" type="button" id="grRedo"><svg class="ico sm"><use href="#i-refresh"/></svg> Autre photo du ${FACE[face].toLowerCase()}</button>`;
  bindLoupe(); refresh(); renderQuality();
}

const width = (st, s) => st.manual[s] ?? (st.res.borders[s].ok ? st.res.borders[s].mm : null);

function renderChips() {
  const st = S[face], el = root.querySelector("#grChips"); if (!el) return;
  el.innerHTML = SIDES.map((s) => { const v = width(st, s), man = st.manual[s] != null;
    return `<button type="button" class="gr-chip${s === sel ? " on" : ""}${v == null ? " miss" : ""}${man ? " man" : ""}" data-side="${s}">${LBL[s]}<b>${v == null ? "?" : fmt(v, 2) + " mm"}</b></button>`; }).join("");
}

function renderQuality() {
  const st = S[face], q = st.res.quality, el = root.querySelector("#grQuality"), out = [];
  const mp = (q.srcW * q.srcH / 1e6);
  out.push([q.native >= 20 ? "ok" : q.native >= 12 ? "mid" : "bad", `Résolution sur la carte : ${Math.round(q.native)} px/mm (photo ${fmt(mp, 0)} Mpx)` + (q.native < 12 ? " — trop faible : rapproche-toi ou zoome ×2" : q.native < 20 ? " — correcte, mieux avec le zoom ×2" : "")]);
  if (q.persp > 1.06) out.push(["mid", "Photo prise de biais : c'est corrigé, mais tiens le téléphone plus parallèle pour plus de précision"]);
  if (Math.abs(q.aspect - 1) > 0.07) out.push(["bad", "Proportions inhabituelles : carte pas bien à plat ou bord mal détecté — reprends la photo"]);
  if (q.edgeRms > 1.6) out.push(["mid", "Bords de la carte irréguliers ou flous (mise au point, pochette, coins abîmés ?)"]);
  for (const s of SIDES) { const b = st.res.borders[s];
    if (!b.ok) out.push(["bad", `Bordure ${LBL[s].toLowerCase()} non trouvée (carte sans bordure, full art ?) : place-la à la main`]);
    else if (Math.abs(b.tiltDeg) > 0.35) out.push(["mid", `Cadre imprimé incliné de ${fmt(Math.abs(b.tiltDeg), 1)}° côté ${LBL[s].toLowerCase()} (impression ou découpe de travers)`]);
    else if (b.inliers < 0.6) out.push(["mid", `Bordure ${LBL[s].toLowerCase()} irrégulière (texte, motif) : vérifie la ligne dans la loupe`]); }
  el.innerHTML = out.map(([k, t]) => `<li class="${k}">${esc(t)}</li>`).join("");
}

/* ---------- dessin ---------- */
function linePts(st, s) { // segment de la limite intérieure d'un côté, en pixels redressés
  const c = st.res.card, b = st.res.borders[s], m = st.manual[s];
  const along = s === "left" || s === "right" ? c.h : c.w, t0 = along * 0.04, t1 = along * 0.96;
  const dep = (t) => (m != null ? m * c.P : b.depthAt(t) + 0.5);
  const at = { left: (t, d) => [d, t], right: (t, d) => [c.w - d, t], top: (t, d) => [t, d], bottom: (t, d) => [t, c.h - d] }[s];
  return [at(t0, dep(t0)), at(t1, dep(t1))];
}
function drawCard() {
  const st = S[face], cv = root.querySelector("#grCard"); if (!cv) return;
  const ctx = cv.getContext("2d"), c = st.res.card, k = c.w / 300;
  ctx.drawImage(st.base, 0, 0);
  for (const s of SIDES) {
    if (width(st, s) == null) continue;
    const [a, b] = linePts(st, s);
    ctx.strokeStyle = st.manual[s] != null ? "#ff8a1f" : "#2ad4ff"; ctx.lineWidth = (s === sel ? 2.2 : 1.2) * k;
    ctx.beginPath(); ctx.moveTo(...a); ctx.lineTo(...b); ctx.stroke();
  }
}
let loupeGeo = null;
function drawLoupe() {
  const st = S[face], cv = root.querySelector("#grLoupe"); if (!cv) return;
  const c = st.res.card, P = c.P, vert = sel === "left" || sel === "right";
  const cssW = cv.clientWidth || 200, cssH = Math.round(cssW * (vert ? 1.25 : 0.8)), dpr = devicePixelRatio || 1;
  if (cv.width !== Math.round(cssW * dpr)) { cv.width = Math.round(cssW * dpr); cv.height = Math.round(cssH * dpr); cv.style.height = cssH + "px"; }
  // zone : 9 mm de profondeur depuis le bord, ±(9×ratio)/2 mm le long du côté, au milieu
  const depMm = 9, alongMm = depMm * 1.25; // même rapport que la loupe (5:4)
  const midT = (vert ? c.h : c.w) / 2;
  let sx, sy, sw, sh;
  if (vert) { sw = depMm * P; sh = alongMm * P; sy = midT - sh / 2; sx = sel === "left" ? 0 : c.w - sw; }
  else { sh = depMm * P; sw = alongMm * P; sx = midT - sw / 2; sy = sel === "top" ? 0 : c.h - sh; }
  const ctx = cv.getContext("2d"); ctx.imageSmoothingEnabled = true;
  ctx.fillStyle = "#000"; ctx.fillRect(0, 0, cv.width, cv.height);
  ctx.drawImage(st.base, sx, sy, sw, sh, 0, 0, cv.width, cv.height);
  const sc = cv.width / sw; loupeGeo = { sc, dpr, vert };
  const v = width(st, sel);
  if (v != null) {
    const d = v * P * sc;
    ctx.strokeStyle = st.manual[sel] != null ? "#ff8a1f" : "#2ad4ff"; ctx.lineWidth = 2 * dpr;
    ctx.beginPath();
    if (sel === "left") { ctx.moveTo(d, 0); ctx.lineTo(d, cv.height); }
    else if (sel === "right") { ctx.moveTo(cv.width - d, 0); ctx.lineTo(cv.width - d, cv.height); }
    else if (sel === "top") { ctx.moveTo(0, d); ctx.lineTo(cv.width, d); }
    else { ctx.moveTo(0, cv.height - d); ctx.lineTo(cv.width, cv.height - d); }
    ctx.stroke();
    ctx.fillStyle = "rgba(0,0,0,.6)"; ctx.fillRect(6 * dpr, 6 * dpr, 92 * dpr, 22 * dpr);
    ctx.fillStyle = "#fff"; ctx.font = `600 ${13 * dpr}px system-ui`; ctx.fillText(fmt(v, 2) + " mm", 12 * dpr, 22 * dpr);
  }
}
function bindLoupe() {
  const cv = root.querySelector("#grLoupe"); if (!cv) return;
  let last = null;
  const pos = (e) => { const r = cv.getBoundingClientRect(); return [(e.clientX - r.left) * loupeGeo.dpr, (e.clientY - r.top) * loupeGeo.dpr]; };
  const setFrom = (p) => { // la ligne suit le doigt
    const st = S[face], c = st.res.card, g = loupeGeo;
    let d = sel === "left" ? p[0] : sel === "right" ? cv.width - p[0] : sel === "top" ? p[1] : cv.height - p[1];
    st.manual[sel] = Math.max(0.05, d / g.sc / c.P); refresh();
  };
  cv.addEventListener("pointerdown", (e) => { cv.setPointerCapture(e.pointerId); last = pos(e); setFrom(last); e.preventDefault(); });
  cv.addEventListener("pointermove", (e) => { if (last) { last = pos(e); setFrom(last); } });
  const end = () => { last = null; }; cv.addEventListener("pointerup", end); cv.addEventListener("pointercancel", end);
}

/* ---------- résultat ---------- */
function faceSummary(f) {
  const st = S[f]; if (!st?.res) return null;
  const r = ratios(st.res, st.manual); if (!r.lr || !r.tb) return { st, r, worst: null };
  return { st, r, worst: Math.max(r.lr.big, r.tb.big), err: Math.max(r.lr.err, r.tb.err) };
}
const pair = (ax, a, c) => `${fmt(ax.pctA)} / ${fmt(100 - ax.pctA)}`;
function renderResult() {
  const el = root.querySelector("#grResult"), F = faceSummary("front"), B = faceSummary("back");
  if (!F && !B) { el.innerHTML = ""; return; }
  const line = (f, s) => !s ? `<div class="gr-ax"><span>${FACE[f]}</span><em>pas encore de photo</em></div>` : !s.worst ? `<div class="gr-ax"><span>${FACE[f]}</span><em>bordure manquante : place-la à la main</em></div>` :
    `<div class="gr-ax"><span>${FACE[f]}</span><b>G/D ${pair(s.r.lr)}</b><b>H/B ${pair(s.r.tb)}</b><small>± ${fmt(s.err)}</small></div>`;
  let table = "";
  if (F?.worst) {
    const back = B?.worst ?? null, err = Math.max(F.err, B?.err ?? 0);
    table = `<table class="gr-table"><thead><tr><th>Société</th><th>Note max. (centrage)</th><th>Barème ${FACE.front.toLowerCase()} · ${FACE.back.toLowerCase()}</th></tr></thead><tbody>` +
      SCALES.map((sc) => { const cap = capFor(sc, F.worst, back, err), row = cap.row;
        return `<tr><td><b>${sc.name}</b>${sc.official ? "" : ` <small title="Barème non officiel">≈</small>`}</td>
          <td>${row ? esc(row[1]) : "sous le barème"}${cap.up ? `<small class="gr-border">limite : ${esc(cap.up[1])} possible</small>` : cap.borderline ? `<small class="gr-border">à la limite</small>` : ""}</td>
          <td>${row ? `${row[2]}/${100 - row[2]} · ${row[3]}/${100 - row[3]}` : "—"}</td></tr>`; }).join("") + `</tbody></table>` +
      (back == null ? `<p class="gr-hint">Verso pas encore mesuré : la note ne tient compte que du recto.</p>` : "");
  }
  el.innerHTML = `<h2>Centrage</h2>${line("front", F)}${line("back", B)}${table}`;
}
