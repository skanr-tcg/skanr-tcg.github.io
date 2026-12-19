/* Page « Pré-grading » : photo HD du recto et du verso → carte repérée et redressée → parcours guidé côté par
   côté (loupe, ligne A sur la découpe, ligne B sur le début du cadre imprimé, placées d'avance par la mesure
   automatique) → centrage et note maximale qu'il permet chez PSA, BGS, CGC et PCA. */
import { detect, measure, snapQuad, sharpen, ratios, plausible, renderLoupe, loupeGeom, CARD_W, CARD_H } from "./grade-measure.js";
import { SCALES, capFor, wearGrade, SURFACE, surfaceGrade, finalGrade, centerSub } from "./grade-scales.js";
import { analyseWear, CORNERS, CORNER_LBL, M_WHITE, M_MISS } from "./grade-wear.js";

const SIDES = ["left", "right", "top", "bottom"];
const LBL = { left: "Gauche", right: "Droite", top: "Haut", bottom: "Bas" };
const FACE = { front: "Recto", back: "Verso" };
const fmt = (v, n = 1) => v.toFixed(n).replace(".", ",");
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

let root = null, face = "front", busy = "", ab = "b";
// par face : { det, res, base, lines:{côté:{a,b,adj}}, zone:{côté:mm}, step:0..3 côté en cours, 4 = coins et bords, 5 = résumé,
//   wear (coins et bords, calculé en arrivant à l'étape 4), edit:quad|null }
const S = { front: null, back: null };
const WEAR = 4, DONE = 5, NSTEP = 5;
const surf = { checked: false, v: {} }; // surface : liste cochée par l'utilisateur (les deux faces)
const SEV = ["Net", "Léger", "Marqué"];
const D0 = -1.5, D1 = 7.5; // la loupe montre de 1,5 mm hors de la carte à 7,5 mm à l'intérieur

export function open(el) {
  if (!document.getElementById("gradeCss")) {
    const l = document.createElement("link"); l.id = "gradeCss"; l.rel = "stylesheet"; l.href = "grade.css?v=5"; document.head.appendChild(l);
  }
  if (root !== el) { root = el; build(); }
  render();
}

function build() {
  root.innerHTML = `
  <header class="list-head"><h1 class="title-input static">Pré-grading</h1></header>
  <p class="gr-intro">Mesure le <b>centrage</b> de ta carte Pokémon sur une photo HD, repère l'usure des <b>coins</b> et des <b>bords</b>, te guide pour la <b>surface</b>, puis estime la note chez PSA, BGS, CGC et PCA.</p>
  <details class="gr-tips" id="grTips">
    <summary>Comment prendre la photo (important pour la précision)</summary>
    <ol>
      <li><b>Sors la carte de sa pochette</b> : le plastique cache les bords et fait des reflets.</li>
      <li>Pose-la <b>bien à plat</b> sur un <b>fond uni, mat et sombre</b> (tapis de jeu noir, feuille noire) : pas de fond blanc ou crème, qui se confond avec les bordures jaunes ou argentées.</li>
      <li>Lumière <b>douce</b> (jour près d'une fenêtre, plafonnier), <b>sans flash</b>, sans l'ombre du téléphone sur la carte.</li>
      <li>Tiens le téléphone <b>bien parallèle</b> à la carte, à 25-30 cm, avec le <b>zoom ×2</b> (moins de déformation qu'en grand-angle). Coudes posés sur la table.</li>
      <li>Laisse une <b>marge</b> tout autour : la carte remplit environ les deux tiers de l'image. Touche la carte à l'écran pour faire la mise au point.</li>
      <li>Utilise <b>l'appareil photo du téléphone</b> en <b>résolution maximale</b> (iPhone : Réglages › Appareil photo › Formats › Mode Photo : 48 Mpx, sur les modèles qui l'ont ; Android : résolution maximale), sans mode Portrait ni filtre, puis « Choisir une photo ».</li>
      <li>Une photo pour le <b>recto</b>, une pour le <b>verso</b>.</li>
    </ol>
  </details>
  <div class="segmented gr-face" role="tablist">
    <button class="seg on" type="button" data-face="front">Recto</button><button class="seg" type="button" data-face="back">Verso</button>
  </div>
  <div class="gr-slot" id="grSlot"></div>
  <div class="gr-result" id="grResult"></div>
  <p class="gr-foot">Estimation indicative : seules les sociétés de grading donnent une note. PSA et CGC : barèmes officiels. BGS : barème des guides, à confirmer. PCA : pas de barème de centrage publié, estimation sur la même base. Coins, bords, surface et note finale : estimation d'après les repères des guides, aucune société ne publie sa formule.</p>`;
  if (!localStorage.getItem("cs-grade-tips")) { root.querySelector("#grTips").open = true; localStorage.setItem("cs-grade-tips", "1"); }
  root.addEventListener("click", onClick);
  root.addEventListener("change", (e) => { const f = e.target.closest("input[type=file]")?.files?.[0]; if (f) { run(f); e.target.value = ""; } });
}

function onClick(e) {
  const cvE = e.target.closest("canvas[data-ev]");
  if (cvE && S[face]?.wear) { const ed = S[face].wear.edges[cvE.dataset.ev]; if (ed.spots.length > 1) { ed.view = ((ed.view || 0) + 1) % ed.spots.length; drawWear(); } return; }
  const t = e.target.closest("button"); if (!t) return;
  if (t.dataset.face) { face = t.dataset.face; render(); return; }
  if (t.dataset.surf) { surf.v[t.dataset.surf] = Number(t.dataset.v); surf.checked = true; renderResult(); return; }
  if (t.id === "grSurfNone") { surf.v = {}; surf.checked = true; renderResult(); return; }
  const st = S[face];
  if (t.id === "grRedo") { S[face] = null; render(); return; }
  if (t.id === "grEdit" && st?.det) { st.edit = st.det.quad.map((p) => p.slice()); renderSlot(); return; }
  if (t.id === "grEditCancel" && st) { if (st.res) { st.edit = null; renderSlot(); } else { S[face] = null; render(); } return; }
  if (t.id === "grEditOk" && st?.edit) { applyQuad(st); return; }
  if (!st?.res) return;
  if (t.dataset.sev != null && st.wear) { const g = t.closest(".gr-sev"), o = g.dataset.kind === "c" ? st.wear.corners[g.dataset.id] : st.wear.edges[g.dataset.id];
    o.sev = Number(t.dataset.sev); g.querySelectorAll(".seg").forEach((b) => b.classList.toggle("on", b === t)); renderResult(); return; }
  if (t.dataset.gostep) { st.step = Number(t.dataset.gostep); render(); return; }
  const side = SIDES[st.step];
  if (t.dataset.ab) { ab = t.dataset.ab; drawStep(); return; }
  if (t.dataset.nudge) { const L = st.lines[side]; L[ab] = clampAB(L, ab, L[ab] + Number(t.dataset.nudge) * 0.02); L.adj = true; drawStep(); return; }
  if (t.dataset.move) { moveZone(st, side, Number(t.dataset.move)); return; }
  if (t.id === "grAutoLines") { st.lines[side] = autoLine(st, side); drawStep(); return; }
  if (t.id === "grPrev") { if (st.step > 0) { st.step--; ab = "b"; renderSlot(); } return; }
  if (t.id === "grNext") { st.step++; ab = "b"; render(); return; }
  if (t.id === "grReview") { st.step = 0; ab = "b"; render(); return; }
  if (t.id === "grToBack") { face = "back"; render(); root.querySelector(".gr-face")?.scrollIntoView({ block: "start", behavior: "smooth" }); return; }
  if (t.dataset.goside) { st.step = SIDES.indexOf(t.dataset.goside); ab = "b"; render(); return; }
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
      await new Promise((r) => setTimeout(r, 16));
      S[f] = { det, manual: {} }; setResult(S[f], measure(det, step));
      if (det.sure && plausible(S[f].res)) await toFullRes(S[f], step);
      else { S[f].edit = det.quad.map((p) => p.slice()); S[f].hint = "Contour incertain : vérifie que les 4 coins bleus sont bien sur les coins de la carte" + (det.bgLum > 140 ? " (un fond sombre aide beaucoup)." : "."); }
    }
  } catch (err) { console.error(err); S[f] = { err: "Impossible de lire cette photo (" + (err.message || err) + ")." }; }
  busy = ""; render();
}
function setResult(st, res) {
  const base = document.createElement("canvas"); base.width = res.card.w; base.height = res.card.h;
  base.getContext("2d").putImageData(res.card.image, 0, 0);
  st.res = res; st.base = base; st.step = 0; st.zone = {}; st.lines = {}; st.wear = null; ab = "b";
  for (const s of SIDES) { st.zone[s] = (s === "left" || s === "right" ? CARD_H : CARD_W) / 2; st.lines[s] = autoLine(st, s); }
}
/* lignes proposées par la mesure automatique à l'endroit de la loupe : A sur la découpe (0), B sur le cadre */
function autoLine(st, s) {
  const b = st.res.borders[s], P = st.res.card.P;
  const B = b.ok ? (b.depthAt(st.zone[s] * P) + 0.5) / P : null;
  return { a: 0, b: B ?? 2.5, adj: false, miss: B == null };
}
const clampAB = (L, k, v) => (k === "a" ? Math.max(D0 + 0.1, Math.min(L.b - 0.1, v)) : Math.max(L.a + 0.1, Math.min(D1 - 0.1, v)));
function moveZone(st, side, dir) {
  const len = side === "left" || side === "right" ? CARD_H : CARD_W;
  st.zone[side] = Math.max(9, Math.min(len - 9, st.zone[side] + dir * 8));
  if (!st.lines[side].adj) st.lines[side] = autoLine(st, side);
  drawStep(true);
}
/* largeurs retenues (B − A) de chaque côté, en mm : c'est ce qui sert au centrage */
const widths = (st) => Object.fromEntries(SIDES.map((s) => [s, st.lines[s].b - st.lines[s].a]));
/* la carte relue en pleine résolution (photo 48 Mpx…) ; gardée seulement si la mesure reste vraisemblable */
async function toFullRes(st, step = () => {}) {
  step("Lecture de la carte en pleine résolution…"); await new Promise((r) => setTimeout(r, 16));
  try {
    const hi = await sharpen(st.det); if (hi === st.det) return;
    const res = measure(hi, step);
    if (plausible(res) || !plausible(st.res)) { st.det = hi; setResult(st, res); }
  } catch (err) { console.warn("pleine résolution indisponible", err); }
}
async function applyQuad(st) {
  busy = "Mesure…"; renderSlot(); await new Promise((r) => setTimeout(r, 30));
  try { st.det = snapQuad(st.det, st.edit); setResult(st, measure(st.det)); await toFullRes(st, (m) => { busy = m; }); st.edit = null; st.hint = null;
    st.warn = st.res.quality.raw || plausible(st.res) ? null : "Les bordures mesurées ne ressemblent pas à celles d'une carte : contour mal placé, ou fond trop proche de la couleur des bordures. Reprends la photo sur un fond sombre."; }
  catch (err) { console.error(err); st.hint = "Mesure impossible avec ce contour."; }
  busy = ""; render();
}

function render() {
  root.querySelectorAll("[data-face]").forEach((b) => {
    b.classList.toggle("on", b.dataset.face === face);
    b.textContent = FACE[b.dataset.face] + (S[b.dataset.face]?.step === DONE ? " ✓" : "");
  });
  renderSlot(); renderResult();
}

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
  if (st.step < WEAR) renderStep(slot, st); else if (st.step === WEAR) renderWear(slot, st); else renderSummary(slot, st);
}

/* ---------- parcours guidé : un côté par étape ---------- */
const HINT = { left: "à gauche", right: "à droite", top: "en haut", bottom: "en bas" };
function renderStep(slot, st) {
  const side = SIDES[st.step], b = st.res.borders[side];
  const warn = !b.ok ? "Bordure non trouvée automatiquement (carte sans bordure ?) : place B toi-même."
    : Math.abs(b.tiltDeg) > 0.35 ? `Cadre imprimé incliné de ${fmt(Math.abs(b.tiltDeg), 1)}° : la largeur change le long du côté, déplace la zone pour vérifier.`
    : b.inliers < 0.6 ? "Bordure irrégulière à cet endroit (texte, motif) : vérifie bien la ligne B." : "";
  slot.innerHTML = `
    <div class="gr-step">
      <div class="gr-step-head"><h2>Bordure ${LBL[side].toLowerCase()}</h2><span>${FACE[face]} · ${st.step + 1}/${NSTEP}</span></div>
      ${prog(st)}
      <p class="gr-hint">Le bord de la carte est ${HINT[side]}. Place <b class="gr-a">A</b> sur la découpe de la carte et <b class="gr-b">B</b> au début du cadre imprimé.</p>
      ${warn ? `<p class="gr-warn">${esc(warn)}</p>` : ""}
      <canvas class="gr-loupe" id="grLoupe"></canvas>
      <div class="gr-readout"><span id="grState"></span><b id="grMm"></b></div>
      <div class="gr-tools">
        <div class="segmented gr-ab"><button class="seg" type="button" data-ab="a">A · découpe</button><button class="seg" type="button" data-ab="b">B · cadre</button></div>
        <button class="btn small gr-nudge" type="button" data-nudge="-1" aria-label="Déplacer la ligne vers le bord">−</button>
        <button class="btn small gr-nudge" type="button" data-nudge="1" aria-label="Déplacer la ligne vers l'intérieur">+</button>
      </div>
      <div class="gr-tools gr-zone">
        <button class="btn small" type="button" data-move="-1" aria-label="Zone précédente">‹</button>
        <span id="grZone"></span>
        <button class="btn small" type="button" data-move="1" aria-label="Zone suivante">›</button>
        <button class="btn small" type="button" id="grAutoLines"><svg class="ico sm"><use href="#i-refresh"/></svg> Auto</button>
      </div>
      <div class="gr-nav"><button class="btn" type="button" id="grPrev"${st.step ? "" : " hidden"}>Précédent</button>
        <button class="btn primary" type="button" id="grNext">${st.step < 3 ? "Suivant" : "Coins et bords"}</button></div>
    </div>
    <div class="gr-acts gr-minor"><button class="btn small" type="button" id="grEdit"><svg class="ico sm"><use href="#i-pencil"/></svg> Contour de la carte</button>
      <button class="btn small" type="button" id="grRedo"><svg class="ico sm"><use href="#i-refresh"/></svg> Autre photo</button></div>`;
  bindLoupe(); drawStep(true);
}
let lp = null; // loupe en cours : { side, img (fond déjà calculé), g (géométrie), W, H, dpr }
function drawStep(rebuild = false) {
  const st = S[face], cv = root.querySelector("#grLoupe"); if (!cv || st.step > 3) return;
  const side = SIDES[st.step], L = st.lines[side], dpr = Math.min(3, devicePixelRatio || 1);
  const cssW = cv.clientWidth || 320, cssH = Math.round(cssW * 0.72), W = Math.round(cssW * dpr), H = Math.round(cssH * dpr);
  if (rebuild || !lp || lp.side !== side || lp.W !== W || lp.zone !== st.zone[side]) {
    cv.width = W; cv.height = H; cv.style.height = cssH + "px";
    const bg = document.createElement("canvas"); bg.width = W; bg.height = H;
    bg.getContext("2d").putImageData(renderLoupe(st.det, side, W, H, D0, D1, st.zone[side]), 0, 0);
    lp = { side, bg, g: loupeGeom(side, W, H, D0, D1, st.zone[side]), W, H, dpr, zone: st.zone[side] };
  }
  const ctx = cv.getContext("2d"), { g } = lp;
  ctx.drawImage(lp.bg, 0, 0);
  // bande mesurée (entre A et B) légèrement teintée
  const pa = g.toScreen(L.a), pb = g.toScreen(L.b);
  ctx.fillStyle = "rgba(47,211,255,.12)";
  if (g.vert) ctx.fillRect(0, Math.min(pa, pb), W, Math.abs(pb - pa)); else ctx.fillRect(Math.min(pa, pb), 0, Math.abs(pb - pa), H);
  const line = (p, col, txt, on) => {
    ctx.strokeStyle = col; ctx.lineWidth = (on ? 2.5 : 1.5) * dpr; ctx.setLineDash(on ? [] : [6 * dpr, 4 * dpr]);
    ctx.beginPath(); if (g.vert) { ctx.moveTo(0, p); ctx.lineTo(W, p); } else { ctx.moveTo(p, 0); ctx.lineTo(p, H); } ctx.stroke(); ctx.setLineDash([]);
    ctx.font = `italic 800 ${13 * dpr}px Saira, system-ui`; const tw = ctx.measureText(txt).width + 10 * dpr;
    const x = g.vert ? 8 * dpr : Math.min(W - tw - 4 * dpr, p + 5 * dpr), y = g.vert ? Math.max(4 * dpr, p - 22 * dpr) : 8 * dpr;
    ctx.fillStyle = col; ctx.fillRect(x, y, tw, 18 * dpr); ctx.fillStyle = "#03141c"; ctx.fillText(txt, x + 5 * dpr, y + 13.5 * dpr);
  };
  line(pa, "#ffffff", "A", ab === "a"); line(pb, "#2fd3ff", "B", ab === "b");
  root.querySelector("#grMm").textContent = fmt(L.b - L.a, 2) + " mm";
  root.querySelector("#grState").textContent = L.adj ? "Ajustée à la main" : L.miss ? "À placer" : "Placée automatiquement";
  root.querySelectorAll("[data-ab]").forEach((x) => x.classList.toggle("on", x.dataset.ab === ab));
  const len = side === "left" || side === "right" ? CARD_H : CARD_W, z = st.zone[side];
  root.querySelector("#grZone").textContent = Math.abs(z - len / 2) < 1 ? "Zone : milieu du côté" : `Zone : à ${fmt(z, 0)} mm du coin`;
}
function bindLoupe() {
  const cv = root.querySelector("#grLoupe"); if (!cv) return;
  let drag = null;
  const pos = (e) => { const r = cv.getBoundingClientRect(); return [(e.clientX - r.left) * lp.dpr, (e.clientY - r.top) * lp.dpr]; };
  cv.addEventListener("pointerdown", (e) => {
    const st = S[face], L = st.lines[lp.side], p = pos(e), v = lp.g.vert ? p[1] : p[0];
    ab = Math.abs(v - lp.g.toScreen(L.a)) < Math.abs(v - lp.g.toScreen(L.b)) ? "a" : "b"; // la ligne la plus proche
    drag = { v, start: L[ab] }; cv.setPointerCapture(e.pointerId); e.preventDefault(); drawStep();
  });
  cv.addEventListener("pointermove", (e) => { if (!drag) return;
    const st = S[face], L = st.lines[lp.side], p = pos(e), v = lp.g.vert ? p[1] : p[0];
    // glissement relatif (le doigt ne cache pas la ligne) ; sens : vers l'intérieur de la carte = profondeur qui augmente
    const sign = lp.side === "left" || lp.side === "top" ? 1 : -1;
    L[ab] = clampAB(L, ab, drag.start + sign * (v - drag.v) / lp.g.k); L.adj = true; drawStep(); });
  const end = () => { drag = null; }; cv.addEventListener("pointerup", end); cv.addEventListener("pointercancel", end);
}

/* ---------- résumé d'une face ---------- */
function renderSummary(slot, st) {
  const w = widths(st), adj = SIDES.filter((s) => st.lines[s].adj).length;
  const other = face === "front" ? "back" : "front";
  slot.innerHTML = `
    <div class="gr-sum">
      <canvas class="gr-card" id="grCard" width="${st.res.card.w}" height="${st.res.card.h}"></canvas>
      <div class="gr-sum-side">
        ${SIDES.map((s) => `<button class="gr-chip" type="button" data-goside="${s}"><span>${LBL[s]}</span><b>${fmt(w[s], 2)} mm</b>${st.lines[s].adj ? "<em>ajustée</em>" : ""}</button>`).join("")}
        ${st.wear ? `<button class="gr-chip" type="button" data-gostep="${WEAR}"><span>Coins</span><b class="gr-w">${wearText(CORNERS.map((id) => st.wear.corners[id].sev))}</b></button>
        <button class="gr-chip" type="button" data-gostep="${WEAR}"><span>Bords</span><b class="gr-w">${wearText(SIDES.map((id) => st.wear.edges[id].sev))}</b></button>` : ""}
        <p class="gr-hint">${adj ? `${adj} ligne${adj > 1 ? "s" : ""} ajustée${adj > 1 ? "s" : ""} à la main` : "Lignes de la mesure automatique"} · touche une ligne pour la revoir.</p>
      </div>
    </div>
    <ul class="gr-quality" id="grQuality"></ul>
    <div class="gr-acts">
      ${!S[other]?.res ? `<button class="btn primary small" type="button" id="grToBack">Passer au ${FACE[other].toLowerCase()}</button>` : ""}
      <button class="btn small" type="button" id="grReview">Revoir les bordures</button>
      <button class="btn small" type="button" id="grEdit"><svg class="ico sm"><use href="#i-pencil"/></svg> Contour</button>
      <button class="btn small" type="button" id="grRedo"><svg class="ico sm"><use href="#i-refresh"/></svg> Autre photo</button>
    </div>`;
  drawCard(); renderQuality();
}

const prog = (st) => `<div class="gr-prog">${Array.from({ length: NSTEP }, (_, i) => `<i class="${i < st.step ? "done" : i === st.step ? "on" : ""}"></i>`).join("")}</div>`;

/* ---------- coins et bords : loupes sur la découpe, verdict proposé, corrigeable ---------- */
const sevSeg = (kind, id, v) => `<div class="segmented gr-sev" data-kind="${kind}" data-id="${id}">${SEV.map((l, i) => `<button class="seg${v === i ? " on" : ""}" type="button" data-sev="${i}">${l}</button>`).join("")}</div>`;
const plural = (n, w) => `${n} ${w}${n > 1 ? "s" : ""}`;
function cornerInfo(c) {
  if (c.auto == null) return "à juger à l'œil";
  const t = [];
  if (c.whitePx >= 6 && c.whiteMm2 >= 0.03) t.push(`blanchi sur ${fmt(c.whiteMm2, 2)} mm²`);
  if (c.extra > 0.45) t.push("plus arrondi que les autres");
  return t.length ? t.join(", ") : "rien repéré";
}
function edgeInfo(e) {
  if (e.auto == null) return "à juger à l'œil";
  if (!e.spots.length) return "rien repéré";
  const w = e.spots.filter((s) => s.kind === "white").length, c = e.spots.length - w;
  return [w ? (w > 1 ? `${w} points blancs` : "1 point blanc") : "", c ? plural(c, "manque") : ""].filter(Boolean).join(", ") +
    ` · ${fmt(e.total, 1)} mm` + (e.spots.length > 1 ? ` · ${(e.view || 0) + 1}/${e.spots.length}, touche la bande` : "");
}
function renderWear(slot, st) {
  if (!st.wear) st.wear = analyseWear(st.det, st.res.quality);
  const w = st.wear, nat = st.res.quality.native;
  slot.innerHTML = `
    <div class="gr-step">
      <div class="gr-step-head"><h2>Coins et bords</h2><span>${FACE[face]} · ${NSTEP}/${NSTEP}</span></div>
      ${prog(st)}
      <p class="gr-hint">En <b class="gr-o">orange</b> : carton blanc apparent (blanchiment) et manques repérés sur la découpe (pointillés). Vérifie chaque loupe et corrige le verdict si c'est un reflet ou une poussière.</p>
      ${!w.reliable ? `<p class="gr-warn">Fond clair : je ne peux pas distinguer le blanchiment du fond. Juge à l'œil sur les loupes, ou reprends la photo sur un fond sombre.</p>` : ""}
      ${nat < 15 ? `<p class="gr-warn">Résolution faible (${Math.round(nat)} px/mm) : les petits points blancs peuvent passer inaperçus. Photo en 48 Mpx ou zoom ×2 conseillés.</p>` : ""}
      <h3 class="gr-sub">Coins</h3>
      <div class="gr-corners">${CORNERS.map((id) => { const c = w.corners[id]; return `<div class="gr-cn"><canvas data-cv="${id}"></canvas>
        <div class="gr-cn-h"><span>${CORNER_LBL[id]}</span><small>${esc(cornerInfo(c))}</small></div>${sevSeg("c", id, c.sev)}</div>`; }).join("")}</div>
      <h3 class="gr-sub">Bords <small>le bord de la carte est en haut de chaque bande</small></h3>
      <div class="gr-edges">${SIDES.map((s) => { const e = w.edges[s]; return `<div class="gr-ed">
        <div class="gr-cn-h"><span>${LBL[s]}</span><small data-ei="${s}">${esc(edgeInfo(e))}</small></div><canvas data-ev="${s}"></canvas>${sevSeg("e", s, e.sev)}</div>`; }).join("")}</div>
      <div class="gr-nav"><button class="btn" type="button" id="grPrev">Précédent</button>
        <button class="btn primary" type="button" id="grNext">Voir le résultat</button></div>
    </div>`;
  drawWear();
}
// image de la loupe avec les pixels retenus teintés en orange
function tinted(img, w, h, keep) {
  const c = document.createElement("canvas"); c.width = w; c.height = h;
  const o = new ImageData(new Uint8ClampedArray(img.data), w, h), d = o.data;
  for (let j = 0; j < w * h; j++) if (keep(j)) { const k = j * 4; d[k] = d[k] * 0.12 + 224; d[k + 1] = d[k + 1] * 0.12 + 80; d[k + 2] = d[k + 2] * 0.12 + 51; }
  c.getContext("2d").putImageData(o, 0, 0); return c;
}
function drawWear() {
  const st = S[face], w = st?.wear; if (!w) return;
  const dpr = Math.min(3, devicePixelRatio || 1);
  const dash = (ctx, f) => { ctx.strokeStyle = "rgba(255,255,255,.6)"; ctx.lineWidth = dpr; ctx.setLineDash([4 * dpr, 4 * dpr]); ctx.beginPath(); f(); ctx.stroke(); ctx.setLineDash([]); };
  root.querySelectorAll("canvas[data-cv]").forEach((cv) => {
    const c = w.corners[cv.dataset.cv];
    c._cv ??= tinted(c.image, c.N, c.N, (j) => c.reliable && c.mask[j] === M_WHITE);
    const css = cv.clientWidth || 150, W = Math.round(css * dpr); cv.width = W; cv.height = W; cv.style.height = css + "px";
    const ctx = cv.getContext("2d"); ctx.imageSmoothingQuality = "high"; ctx.drawImage(c._cv, 0, 0, W, W);
    const k = W / c.N * c.P, x = ((c.id === "tr" || c.id === "br" ? CARD_W : 0) - c.X0) * k, y = ((c.id === "br" || c.id === "bl" ? CARD_H : 0) - c.Y0) * k;
    dash(ctx, () => { ctx.moveTo(x, 0); ctx.lineTo(x, W); ctx.moveTo(0, y); ctx.lineTo(W, y); });
  });
  root.querySelectorAll("canvas[data-ev]").forEach((cv) => {
    const e = w.edges[cv.dataset.ev], P = e.P, L = 14;
    if (!e._cv) { // blanchiment partout ; manques seulement dans les encoches retenues
      const chips = e.spots.filter((s) => s.kind === "chip");
      e._cv = tinted(e.image, e.NT, e.ND, (j) => { if (!e.reliable) return false; const m = e.mask[j]; if (m === M_WHITE) return true;
        if (m !== M_MISS) return false; const t = e.t0 + (j % e.NT) / P; return chips.some((s) => t >= s.t0 && t <= s.t1); });
    }
    const sp = e.spots[e.view || 0], ctr = sp ? (sp.t0 + sp.t1) / 2 : e.len / 2;
    const sx = Math.max(0, Math.min(e.NT - L * P, (ctr - L / 2 - e.t0) * P));
    const css = cv.clientWidth || 320, W = Math.round(css * dpr), cssH = Math.round(css * (e.ND / P) / L), H = Math.round(cssH * dpr);
    cv.width = W; cv.height = H; cv.style.height = cssH + "px";
    const ctx = cv.getContext("2d"); ctx.imageSmoothingQuality = "high"; ctx.drawImage(e._cv, sx, 0, L * P, e.ND, 0, 0, W, H);
    const k = W / (L * P), yc = -e.d0 * P * k; dash(ctx, () => { ctx.moveTo(0, yc); ctx.lineTo(W, yc); });
    if (sp) { const a = ((sp.t0 - e.t0) * P - sx) * k, b = ((sp.t1 - e.t0) * P - sx) * k; ctx.strokeStyle = "#ff5b3a"; ctx.lineWidth = 2 * dpr; ctx.strokeRect(a - 3 * dpr, 1 * dpr, b - a + 6 * dpr, H - 2 * dpr); }
    const lab = root.querySelector(`[data-ei="${e.side}"]`); if (lab) lab.textContent = edgeInfo(e);
  });
}
const wearText = (list) => { const n2 = list.filter((v) => v === 2).length, n1 = list.filter((v) => v === 1).length, n0 = list.filter((v) => v == null).length;
  const t = [n2 ? plural(n2, "marqué") : "", n1 ? plural(n1, "léger") : "", n0 ? `${n0} à juger` : ""].filter(Boolean); return t.length ? t.join(", ") : "nets"; };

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

function renderQuality() {
  const st = S[face], q = st.res.quality, el = root.querySelector("#grQuality"), out = [];
  const mp = (q.srcW * q.srcH / 1e6);
  out.push([q.native >= 20 ? "ok" : q.native >= 12 ? "mid" : "bad", `Résolution sur la carte : ${Math.round(q.native)} px/mm (photo ${fmt(mp, 0)} Mpx${q.sharp ? ", carte lue en pleine résolution" : ""})` + (q.native < 12 ? " — trop faible : rapproche-toi ou zoome ×2" : q.native < 20 ? " — correcte, mieux avec le zoom ×2" : "")]);
  if (st.warn) out.push(["bad", st.warn]);
  else if (!q.raw && !plausible(st.res, widths(st))) out.push(["bad", "Bordures peu vraisemblables : vérifie le contour de la carte et les lignes bleues"]);
  if (q.bgLum > 140) out.push(["mid", "Fond clair : un fond uni sombre et mat (tapis noir, feuille noire) rend le repérage de la carte plus sûr"]);
  if (q.raw) out.push(["bad", "Bords de la carte trop peu contrastés avec le fond : contour gardé tel que tu l'as placé, précision réduite. Reprends la photo sur un fond sombre."]);
  else if (st.det?.manual) out.push(["ok", "Contour placé à la main puis recollé aux bords"]);
  if (q.persp > 1.06) out.push(["mid", "Photo prise de biais : c'est corrigé, mais tiens le téléphone plus parallèle pour plus de précision"]);
  if (Math.abs(q.aspect - 1) > 0.07) out.push(["bad", "Proportions inhabituelles : carte pas bien à plat ou bord mal détecté — reprends la photo"]);
  if (q.edgeRms > 1.6) out.push(["mid", "Bords de la carte irréguliers ou flous (mise au point, pochette, coins abîmés ?)"]);
  for (const s of SIDES) { const b = st.res.borders[s];
    if (b.ok && Math.abs(b.tiltDeg) > 0.35) out.push(["mid", `Cadre imprimé incliné de ${fmt(Math.abs(b.tiltDeg), 1)}° côté ${LBL[s].toLowerCase()} (impression ou découpe de travers)`]); }
  el.innerHTML = out.map(([k, t]) => `<li class="${k}">${esc(t)}</li>`).join("");
}

/* ---------- carte du résumé : les 4 bandes mesurées teintées, avec leur largeur ---------- */
function drawCard() {
  const st = S[face], cv = root.querySelector("#grCard"); if (!cv) return;
  const ctx = cv.getContext("2d"), c = st.res.card, P = c.P, k = c.w / 300, w = widths(st);
  ctx.drawImage(st.base, 0, 0);
  for (const s of SIDES) {
    const L = st.lines[s], a = Math.max(0, L.a) * P, b = L.b * P;
    ctx.fillStyle = L.adj ? "rgba(255,91,58,.35)" : "rgba(47,211,255,.35)";
    if (s === "left") ctx.fillRect(a, 0, b - a, c.h); else if (s === "right") ctx.fillRect(c.w - b, 0, b - a, c.h);
    else if (s === "top") ctx.fillRect(0, a, c.w, b - a); else ctx.fillRect(0, c.h - b, c.w, b - a);
  }
  ctx.font = `italic 800 ${15 * k}px Saira, system-ui`; ctx.textAlign = "center"; ctx.textBaseline = "middle";
  const lab = (txt, x, y) => { const tw = ctx.measureText(txt).width + 10 * k; ctx.fillStyle = "rgba(6,10,18,.85)"; ctx.fillRect(x - tw / 2, y - 11 * k, tw, 22 * k); ctx.fillStyle = "#fff"; ctx.fillText(txt, x, y); };
  lab(fmt(w.left, 2), 34 * k, c.h / 2); lab(fmt(w.right, 2), c.w - 34 * k, c.h / 2); lab(fmt(w.top, 2), c.w / 2, 26 * k); lab(fmt(w.bottom, 2), c.w / 2, c.h - 26 * k);
}

/* ---------- résultat ---------- */
function faceSummary(f) {
  const st = S[f]; if (!st?.res || st.step !== DONE) return null;
  const r = ratios(st.res, widths(st)); if (!r.lr || !r.tb) return { st, r, worst: null };
  return { st, r, worst: Math.max(r.lr.big, r.tb.big), err: Math.max(r.lr.err, r.tb.err) };
}
const pair = (ax, a, c) => `${fmt(ax.pctA)} / ${fmt(100 - ax.pctA)}`;
const LIM = { center: "centrage", corners: "coins", edges: "bords", surface: "surface" };
const gfmt = (v) => String(v).replace(".", ",");
function renderResult() {
  const el = root.querySelector("#grResult"), F = faceSummary("front"), B = faceSummary("back");
  if (!F && !B) { el.innerHTML = ""; return; }
  const line = (f, s) => !s ? `<div class="gr-ax"><span>${FACE[f]}</span><em>${S[f]?.res ? "à terminer" : "pas encore de photo"}</em></div>` : !s.worst ? `<div class="gr-ax"><span>${FACE[f]}</span><em>bordure manquante : place-la à la main</em></div>` :
    `<div class="gr-ax"><span>${FACE[f]}</span><b>G/D ${pair(s.r.lr)}</b><b>H/B ${pair(s.r.tb)}</b><small>± ${fmt(s.err)}</small></div>`;
  let html = `<h2>Centrage</h2>${line("front", F)}${line("back", B)}`;
  html += `<h2>Surface</h2>
    <p class="gr-hint">Incline la carte sous une lampe (lumière rasante), recto puis verso : rayures, bosses et plis apparaissent dans le reflet. Une photo à plat ne les montre pas, c'est à toi de juger.</p>
    <div class="gr-surf">${SURFACE.map((it) => `<div class="gr-surf-row"><span>${esc(it.label)}</span><div class="segmented gr-sev">${["Aucun", "Léger", "Marqué"].map((l, i) =>
      `<button class="seg${surf.checked && (surf.v[it.id] || 0) === i ? " on" : ""}" type="button" data-surf="${it.id}" data-v="${i}">${l}</button>`).join("")}</div></div>`).join("")}</div>
    ${surf.checked ? "" : `<button class="btn small gr-none" type="button" id="grSurfNone"><svg class="ico sm"><use href="#i-check"/></svg> Je n'ai rien vu</button>`}`;
  if (F?.worst) {
    const back = B?.worst ?? null, err = Math.max(F.err, B?.err ?? 0), faces = [F, B].filter(Boolean).map((x) => x.st);
    const sub = { corners: wearGrade(faces.flatMap((s) => CORNERS.map((id) => s.wear?.corners[id].sev ?? 0))),
      edges: wearGrade(faces.flatMap((s) => SIDES.map((id) => s.wear?.edges[id].sev ?? 0))), surface: surfaceGrade(surf.v) };
    const unjudged = faces.some((s) => !s.wear || CORNERS.some((id) => s.wear.corners[id].sev == null) || SIDES.some((id) => s.wear.edges[id].sev == null));
    const notes = [back == null ? "Verso pas encore fait : la note ne tient compte que du recto (le verso compte aussi pour le centrage, les coins et les bords)." : "",
      surf.checked ? "" : "Surface pas encore vérifiée : supposée parfaite.",
      unjudged ? "Des coins ou des bords sont sans verdict (fond clair) : comptés comme nets." : ""].filter(Boolean);
    html += `<h2>Note estimée</h2>
      <div class="gr-subs"><span>Coins <b>${gfmt(sub.corners)}</b></span><span>Bords <b>${gfmt(sub.edges)}</b></span><span>Surface <b>${gfmt(sub.surface)}</b>${surf.checked ? "" : "<em>?</em>"}</span></div>
      <table class="gr-table"><thead><tr><th>Société</th><th>Note estimée</th><th>Centrage seul</th></tr></thead><tbody>` +
      SCALES.map((sc) => { const cap = capFor(sc, F.worst, back, err), fg = finalGrade(sc, { ...sub, center: centerSub(sc, cap) });
        return `<tr><td><b>${sc.name}</b></td><td><b class="gr-grade">${esc(fg.label)}</b>${fg.lim.length ? `<small class="gr-lim">limitée par : ${fg.lim.map((k) => LIM[k]).join(", ")}</small>` : ""}</td>
          <td>${cap.row ? esc(cap.row[1]) : "sous le barème"}${cap.up ? `<small class="gr-border">limite : ${esc(cap.up[1])} possible</small>` : cap.borderline ? `<small class="gr-border">à la limite</small>` : ""}
          <small class="gr-sc">${cap.row ? `${cap.row[2]}/${100 - cap.row[2]} · ${cap.row[3]}/${100 - cap.row[3]}` : ""}</small></td></tr>`; }).join("") + `</tbody></table>` +
      notes.map((n) => `<p class="gr-hint">${n}</p>`).join("");
  }
  el.innerHTML = html;
}
