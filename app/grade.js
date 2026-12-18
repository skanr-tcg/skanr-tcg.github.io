/* Page « Pré-grading » : photo HD du recto et du verso → centrage mesuré → note maximale que le centrage
   permet chez PSA, BGS, CGC et PCA. Indépendante du scanner (aucun modèle chargé). */
import { detect, measure, snapQuad, ratios, plausible } from "./grade-measure.js";
import { SCALES, capFor } from "./grade-scales.js";

const SIDES = ["left", "right", "top", "bottom"];
const LBL = { left: "Gauche", right: "Droite", top: "Haut", bottom: "Bas" };
const FACE = { front: "Recto", back: "Verso" };
const fmt = (v, n = 1) => v.toFixed(n).replace(".", ",");
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

let root = null, face = "front", sel = "left", busy = "";
const S = { front: null, back: null }; // { det, res, manual:{}, base:HTMLCanvasElement, edit:quad|null }

export function open(el) {
  if (!document.getElementById("gradeCss")) {
    const l = document.createElement("link"); l.id = "gradeCss"; l.rel = "stylesheet"; l.href = "grade.css?v=2"; document.head.appendChild(l);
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
      <li>Pose-la <b>bien à plat</b> sur un <b>fond uni, mat et sombre</b> (tapis de jeu noir, feuille noire) : pas de fond blanc ou crème, qui se confond avec les bordures jaunes ou argentées.</li>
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
  if (t.id === "grEdit" && st?.det) { st.edit = st.det.quad.map((p) => p.slice()); renderSlot(); return; }
  if (t.id === "grEditCancel" && st) { if (st.res) { st.edit = null; renderSlot(); } else { S[face] = null; render(); } return; }
  if (t.id === "grEditOk" && st?.edit) { applyQuad(st); return; }
}

async function run(file) {
  const f = face; busy = "Analyse…"; renderSlot();
  const step = (m) => { busy = m; const b = root.querySelector(".gr-busy"); if (b) b.textContent = m; };
  try {
    const det = await detect(file, step);
    if (!det.img) S[f] = { err: det.err };
    else if (!det.quad) { // carte non trouvée : on propose de placer les coins à la main
      const { w, h } = det.img, mx = w * 0.25, my = h * 0.2;
      S[f] = { det, manual: {}, edit: det.guess || [[mx, my], [w - mx, my], [w - mx, h - my], [mx, h - my]],
        hint: "Je n'ai pas trouvé la carte avec certitude : place les 4 coins à la main" + (det.bgLum > 140 ? " (un fond sombre aide beaucoup)." : ".") };
    } else {
      await new Promise(requestAnimationFrame);
      S[f] = { det, manual: {} }; setResult(S[f], measure(det, step));
      if (!det.sure || !plausible(S[f].res)) { S[f].edit = det.quad.map((p) => p.slice()); S[f].hint = "Contour incertain : vérifie que les 4 coins bleus sont bien sur les coins de la carte" + (det.bgLum > 140 ? " (un fond sombre aide beaucoup)." : "."); }
    }
  } catch (err) { console.error(err); S[f] = { err: "Impossible de lire cette photo (" + (err.message || err) + ")." }; }
  busy = ""; render();
}
function setResult(st, res) {
  const base = document.createElement("canvas"); base.width = res.card.w; base.height = res.card.h;
  base.getContext("2d").putImageData(res.card.image, 0, 0);
  st.res = res; st.base = base; st.manual = {};
  sel = SIDES.find((s) => !res.borders[s].ok) || "left";
}
async function applyQuad(st) {
  busy = "Mesure…"; renderSlot(); await new Promise(requestAnimationFrame); await new Promise((r) => setTimeout(r, 30));
  try { st.det = snapQuad(st.det, st.edit); setResult(st, measure(st.det)); st.edit = null; st.hint = null;
    st.warn = st.res.quality.raw || plausible(st.res) ? null : "Les bordures mesurées ne ressemblent pas à celles d'une carte : contour mal placé, ou fond trop proche de la couleur des bordures. Reprends la photo sur un fond sombre."; }
  catch (err) { console.error(err); st.hint = "Mesure impossible avec ce contour."; }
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
  if (st?.edit) { renderEdit(slot, st); return; }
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
        <p class="gr-hint">Vérifie que l'image de gauche montre la carte droite, sans fond autour ; sinon touche « Contour de la carte ». Glisse la ligne bleue dans la loupe pour la placer sur le début du cadre imprimé.</p>
      </div>
    </div>
    <ul class="gr-quality" id="grQuality"></ul>
    <div class="gr-acts"><button class="btn small" type="button" id="grEdit"><svg class="ico sm"><use href="#i-pencil"/></svg> Contour de la carte</button>
    <button class="btn small gr-redo" type="button" id="grRedo"><svg class="ico sm"><use href="#i-refresh"/></svg> Autre photo du ${FACE[face].toLowerCase()}</button></div>`;
  bindLoupe(); refresh(); renderQuality();
}

/* ---------- contour de la carte, coins déplaçables ---------- */
let edGeo = null;
function renderEdit(slot, st) {
  slot.innerHTML = `
    ${st.hint ? `<p class="note">${esc(st.hint)}</p>` : ""}
    <p class="gr-hint">Fais glisser chaque rond bleu sur le coin de la carte (le bout de la découpe, pas l'arrondi). La loupe montre le coin que tu déplaces ; le contour est ensuite recollé aux bords tout seul.</p>
    <canvas class="gr-photo" id="grPhoto"></canvas>
    <div class="gr-acts"><button class="btn primary small" type="button" id="grEditOk"><svg class="ico sm"><use href="#i-check"/></svg> Valider le contour</button>
    <button class="btn small" type="button" id="grEditCancel">Annuler</button></div>`;
  const cv = slot.querySelector("#grPhoto"), img = st.det.img, k = Math.min(1, 1400 / Math.max(img.w, img.h));
  cv.width = Math.round(img.w * k); cv.height = Math.round(img.h * k);
  const small = document.createElement("canvas"); small.width = cv.width; small.height = cv.height;
  small.getContext("2d").drawImage(img.canvas, 0, 0, cv.width, cv.height);
  edGeo = { cv, k, small, img, drag: -1 };
  drawEdit();
  const pos = (e) => { const r = cv.getBoundingClientRect(); return [(e.clientX - r.left) * cv.width / r.width / k, (e.clientY - r.top) * cv.height / r.height / k]; };
  cv.addEventListener("pointerdown", (e) => {
    const p = pos(e), q = st.edit; let bi = 0, bd = Infinity;
    q.forEach((c, i) => { const d = Math.hypot(c[0] - p[0], c[1] - p[1]); if (d < bd) { bd = d; bi = i; } });
    if (bd > Math.max(img.w, img.h) * 0.2) return;
    edGeo.drag = bi; edGeo.off = [q[bi][0] - p[0], q[bi][1] - p[1]]; cv.setPointerCapture(e.pointerId); e.preventDefault(); drawEdit();
  });
  cv.addEventListener("pointermove", (e) => { if (edGeo.drag < 0) return; const p = pos(e);
    st.edit[edGeo.drag] = [Math.max(0, Math.min(img.w - 1, p[0] + edGeo.off[0])), Math.max(0, Math.min(img.h - 1, p[1] + edGeo.off[1]))]; drawEdit(); });
  const end = () => { edGeo.drag = -1; drawEdit(); }; cv.addEventListener("pointerup", end); cv.addEventListener("pointercancel", end);
}
function drawEdit() {
  const { cv, k, small, img, drag } = edGeo, st = S[face], q = st.edit, ctx = cv.getContext("2d"), u = cv.width / 360;
  ctx.drawImage(small, 0, 0);
  ctx.strokeStyle = "#2ad4ff"; ctx.lineWidth = 1.6 * u; ctx.beginPath();
  q.forEach((p, i) => (i ? ctx.lineTo(p[0] * k, p[1] * k) : ctx.moveTo(p[0] * k, p[1] * k))); ctx.closePath(); ctx.stroke();
  q.forEach((p, i) => { ctx.beginPath(); ctx.arc(p[0] * k, p[1] * k, (i === drag ? 9 : 7) * u, 0, 7); ctx.fillStyle = i === drag ? "rgba(42,212,255,.35)" : "rgba(0,0,0,.25)"; ctx.fill(); ctx.stroke(); });
  if (drag < 0) return;
  // loupe ×4 (sur la photo pleine résolution) dans le coin opposé au doigt
  const p = q[drag], L = Math.round(cv.width * 0.36), zoom = 4 / k, sw = L / zoom;
  const lx = p[0] * k < cv.width / 2 ? cv.width - L - 6 * u : 6 * u, ly = 6 * u;
  ctx.save(); ctx.beginPath(); ctx.rect(lx, ly, L, L); ctx.clip();
  ctx.drawImage(img.canvas, p[0] - sw / 2, p[1] - sw / 2, sw, sw, lx, ly, L, L);
  ctx.strokeStyle = "#2ad4ff"; ctx.lineWidth = 1.2 * u;
  const n = (drag + 3) % 4, m = (drag + 1) % 4, toL = (c) => [lx + L / 2 + (c[0] - p[0]) * zoom, ly + L / 2 + (c[1] - p[1]) * zoom];
  ctx.beginPath(); ctx.moveTo(...toL(q[n])); ctx.lineTo(...toL(p)); ctx.lineTo(...toL(q[m])); ctx.stroke();
  ctx.beginPath(); ctx.arc(lx + L / 2, ly + L / 2, 3 * u, 0, 7); ctx.stroke();
  ctx.restore(); ctx.strokeStyle = "#fff"; ctx.lineWidth = 1.5 * u; ctx.strokeRect(lx, ly, L, L);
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
  if (st.warn) out.push(["bad", st.warn]);
  else if (!q.raw && !plausible(st.res, st.manual)) out.push(["bad", "Bordures peu vraisemblables : vérifie le contour de la carte et les lignes bleues"]);
  if (q.bgLum > 140) out.push(["mid", "Fond clair : un fond uni sombre et mat (tapis noir, feuille noire) rend le repérage de la carte plus sûr"]);
  if (q.raw) out.push(["bad", "Bords de la carte trop peu contrastés avec le fond : contour gardé tel que tu l'as placé, précision réduite. Reprends la photo sur un fond sombre."]);
  else if (st.det?.manual) out.push(["ok", "Contour placé à la main puis recollé aux bords"]);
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
