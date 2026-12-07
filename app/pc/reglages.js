/* SkanR sur ordinateur — Réglages : emplacements (boîtes, classeurs, racks) et étiquettes de rangement.
   Les emplacements sont dans la table locations (supabase/schema-site.sql) ; le « commentaire » d'un classeur
   est son préfixe Cardmarket (CM12 → pages CM12-01, CM12-02…), le même que lit la vue Classeur de la collection. */
import { $, esc, toast, S, saveLocation, changed, ask } from "./store.js";
import { binderPage, nat } from "./binders.js";
import { mountEbay, renderEbay } from "./ebay.js";

const KIND = { classeur: "Classeur", boite: "Boîte", rack: "Rack" };

/* cartes rattachées à un emplacement : choisi dans la fiche, ou repéré par le préfixe dans le commentaire */
function counts() {
  const byLoc = new Map(), byPre = new Map();
  for (const it of S.items) {
    if (it.location_id) byLoc.set(it.location_id, (byLoc.get(it.location_id) || 0) + it.qty);
    const bp = binderPage(it.comment); if (bp) byPre.set(bp.binder, (byPre.get(bp.binder) || 0) + it.qty);
  }
  return { byLoc, byPre };
}
/* préfixes de classeur trouvés dans les commentaires, pas encore déclarés en emplacement */
function detected() {
  const known = new Set(S.locations.map((l) => (l.comment || "").toUpperCase())), m = new Map();
  for (const it of S.items) { const bp = binderPage(it.comment); if (bp && !known.has(bp.binder)) { const e = m.get(bp.binder) || { pages: new Set(), n: 0, label: bp.label }; if (bp.page != null) e.pages.add(bp.page); e.n += it.qty; m.set(bp.binder, e); } }
  return [...m].sort((a, b) => nat.compare(a[1].label, b[1].label));
}

export function renderReglages() {
  const { byLoc, byPre } = counts(), det = detected(), locs = [...S.locations].sort((a, b) => (a.position ?? 0) - (b.position ?? 0));
  $("rgLocs").innerHTML = locs.length ? locs.map((l) => { const n = (byLoc.get(l.id) || 0), p = l.comment ? byPre.get(l.comment.toUpperCase()) || 0 : 0;
    return `<div class="loc2" draggable="true" data-id="${esc(l.id)}"><span class="grip" title="Glisser pour changer l'ordre">⋮⋮</span>
      <input data-f="name" value="${esc(l.name)}" aria-label="Nom">
      <select class="in2" data-f="kind">${Object.entries(KIND).map(([k, v]) => `<option value="${k}"${l.kind === k ? " selected" : ""}>${v}</option>`).join("")}</select>
      <input data-f="comment" class="mono" value="${esc(l.comment || "")}" placeholder="Préfixe (ex. CM5)" title="Commentaire Cardmarket : préfixe des pages (CM5 → CM5-01, CM5-02…)">
      <small>${n + p ? `<a class="lnk" href="#collection?${n ? "loc=" + encodeURIComponent(l.id) : "com=" + encodeURIComponent(l.comment || "")}" title="Voir ces cartes dans la collection">${n + p} carte${n + p > 1 ? "s" : ""} ›</a>` : "0 carte"}${p ? ` <span class="faint">(${p} par commentaire)</span>` : ""}</small>
      <span class="acts">${l.kind === "classeur" ? '<button class="lnk" data-a="lbl">Étiquettes</button>' : ""}<button class="lnk del" data-a="del" title="Supprimer l'emplacement (les cartes ne bougent pas)">Supprimer</button></span></div>`; }).join("")
    : '<div class="faint" style="padding:10px 0">Aucun emplacement pour l\'instant.</div>';
  $("rgDet").hidden = !det.length;
  if (det.length) $("rgDet").innerHTML = `<div><b>${det.length} classeur${det.length > 1 ? "s" : ""} repéré${det.length > 1 ? "s" : ""} dans tes commentaires</b><small>Choisis lesquels dans Collection → vue Classeur → « Choisir les classeurs ». ${det.slice(0, 12).map(([b, e]) => `<span class="mono">${esc(e.label)}</span> (${e.pages.size ? e.pages.size + " p." : e.n + " cartes"})`).join(" · ")}${det.length > 12 ? " …" : ""}</small></div><button class="btn primary sm" id="rgAddDet">Les ajouter en emplacements</button>`;
  $("lbBinder").innerHTML = `<option value="">— préfixe libre —</option>` + locs.filter((l) => l.kind === "classeur" && l.comment).map((l) => `<option value="${esc(l.comment)}">${esc(l.name)} (${esc(l.comment)})</option>`).join("");
  if (!$("lbl").hidden) lbl();
  renderEbay();
}

/* ---------- étiquettes : plusieurs commentaires par étiquette, traits de coupe entre eux ---------- */
let LAB = { labels: [], W: 62, L: 0, F: 6, rows: 1, segL: 30, rowH: 11 };
function lbl() {
  const pre = $("lbPre").value.trim() || "CM", from = Math.max(1, +$("lbFrom").value || 1), to = Math.max(from, +$("lbTo").value || from), dig = +$("lbDig").value, per = +$("lbPer").value;
  const all = []; for (let p = from; p <= to; p++) all.push(`${pre}-${String(p).padStart(dig, "0")}`);
  const [W, L] = $("lbPaper").value.split(":").map(Number), F = +$("lbSize").value, MM = 2.4;   // MM : échelle de l'aperçu (px par mm)
  const segL = Math.max(...all.map((c) => c.length)) * F * .6 + 6, rowH = F * 1.9;
  const rows = Math.max(1, Math.floor((W - 2) / rowH)), cols = L ? Math.max(1, Math.floor((L - 2) / segL)) : Math.ceil(per / rows);
  const cap = L ? rows * cols : per, n = Math.min(per, cap);
  const labels = []; for (let i = 0; i < all.length; i += n) labels.push(all.slice(i, i + n));
  const lenOf = (l) => L || Math.round(Math.ceil(l.length / rows) * segL + 2);
  LAB = { labels, W, L, F, rows, segL, rowH, lenOf };
  $("lbEx").textContent = all.length > 1 ? `${all[0]} (page ${from}) … ${all[all.length - 1]} (page ${to})` : all[0];
  $("lblPrev").innerHTML = labels.slice(0, 40).map((l) => `<div class="lab" style="height:${W * MM}px;width:${lenOf(l) * MM}px;grid-template-rows:repeat(${rows},${rowH * MM}px);grid-auto-columns:${segL * MM}px">${l.map((c) => `<span style="font-size:${F * MM}px">${esc(c)}</span>`).join("")}</div>`).join("") + (labels.length > 40 ? `<div class="faint">… et ${labels.length - 40} autres</div>` : "");
  $("lbSum").innerHTML = `${all.length} commentaire${all.length > 1 ? "s" : ""} → <b>${labels.length} étiquette${labels.length > 1 ? "s" : ""}</b> de ${n} (${rows} ligne${rows > 1 ? "s" : ""}) · ${W} × ${lenOf(labels[0])} mm${L ? "" : " (continu)"}` + (n < per ? ` <span style="color:var(--o)">· ${cap} commentaires max sur ce format</span>` : "");
}
/* impression aux vraies dimensions : une page par étiquette (pilote de l'imprimante d'étiquettes, marges à zéro) */
function printLabels() {
  const { labels, W, F, rows, segL, rowH, lenOf } = LAB; if (!labels.length) return;
  const w = open("", "_blank"); if (!w) { toast("Autorise les fenêtres pour imprimer"); return; }
  const pages = labels.map((l) => `<div class="lab" style="width:${lenOf(l)}mm"><div class="g" style="grid-template-rows:repeat(${rows},${rowH}mm);grid-auto-columns:${segL}mm">${l.map((c) => `<span>${esc(c)}</span>`).join("")}</div></div>`).join("");
  w.document.write(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>Étiquettes</title><style>
    @page{size:${lenOf(labels[0])}mm ${W}mm;margin:0}
    html,body{margin:0;padding:0}
    .lab{height:${W}mm;display:flex;align-items:center;page-break-after:always;break-after:page;overflow:hidden}
    .lab:last-child{page-break-after:auto;break-after:auto}
    .g{display:grid;grid-auto-flow:column;padding:0 1mm}
    span{font:800 ${F}mm Consolas,monospace;display:flex;align-items:center;justify-content:center;border-right:.3mm dashed #888;border-bottom:.3mm dashed #aaa;white-space:nowrap;color:#000}
  </style></head><body>${pages}<script>onload=()=>{print();setTimeout(()=>close(),300)}<\/script></body></html>`);
  w.document.close();
}
function openLbl(loc) {
  $("lbl").hidden = false;
  if (loc?.comment) { $("lbBinder").value = loc.comment; $("lbPre").value = loc.comment; }
  const pre = $("lbPre").value.trim().toUpperCase(), pages = S.items.map((i) => binderPage(i.comment)).filter((b) => b && b.binder === pre).map((b) => b.page);
  if (pages.length) { $("lbFrom").value = 1; $("lbTo").value = Math.max(...pages); }
  lbl(); $("lbl").scrollIntoView({ behavior: "smooth", block: "nearest" });
}

/* ---------- branchement ---------- */
const locOf = (el) => S.locations.find((l) => l.id === el.closest(".loc2")?.dataset.id);
async function save(loc, ch, msg) {
  try { await saveLocation({ ...loc, ...ch }); renderReglages(); changed(); if (msg) toast(msg); $("rgSaved").textContent = "Enregistré · " + new Date().toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" }); }
  catch (e) { toast("Non enregistré : " + esc(e.message)); }
}
export function mountReglages() {
  const L = $("rgLocs");
  L.addEventListener("change", (e) => { const f = e.target.dataset.f, l = locOf(e.target); if (!f || !l) return;
    const v = f === "comment" ? e.target.value.trim().toUpperCase() : e.target.value.trim();
    if (f === "name" && !v) { e.target.value = l.name; return; }
    save(l, { [f]: v }); });
  L.addEventListener("click", async (e) => { const b = e.target.closest("[data-a]"), l = b && locOf(b); if (!l) return;
    if (b.dataset.a === "lbl") openLbl(l);
    if (b.dataset.a === "del") { if (!(await ask(`Supprimer l'emplacement « ${l.name} » ? Les cartes ne sont pas touchées.`, { ok: "Supprimer", danger: true }))) return; await save(l, { deleted: true }, `« ${esc(l.name)} » supprimé`); } });
  let drag = null;
  L.addEventListener("dragstart", (e) => { drag = e.target.closest(".loc2")?.dataset.id; });
  L.addEventListener("dragover", (e) => e.preventDefault());
  L.addEventListener("drop", async (e) => { e.preventDefault(); const t = e.target.closest(".loc2"); if (!t || !drag || t.dataset.id === drag) return;
    const list = [...S.locations].sort((a, b) => (a.position ?? 0) - (b.position ?? 0)), from = list.findIndex((l) => l.id === drag), to = list.findIndex((l) => l.id === t.dataset.id);
    const [m] = list.splice(from, 1); list.splice(to, 0, m); drag = null;
    try { await Promise.all(list.map((l, i) => l.position === i ? null : saveLocation({ ...l, position: i }))); renderReglages(); changed(); toast("Ordre mis à jour"); } catch (er) { toast("Non enregistré : " + esc(er.message)); } });
  $("rgAdd").onclick = () => save({ name: "Nouvel emplacement", kind: "boite" }, {}, "Emplacement ajouté");
  $("rgDet").addEventListener("click", async (e) => { if (e.target.id !== "rgAddDet") return; e.target.disabled = true;
    const det = detected(); let pos = S.locations.length;
    try { for (const [, e] of det) await saveLocation({ name: "Classeur " + e.label, kind: "classeur", comment: e.label, position: pos++ }); renderReglages(); changed(); toast(`${det.length} ${(det.length) > 1 ? "classeurs ajoutés" : "classeur ajouté"}`); }
    catch (er) { toast("Non enregistré : " + esc(er.message)); e.target.disabled = false; } });
  $("lblBtn").onclick = () => openLbl(null);
  $("lbClose").onclick = () => $("lbl").hidden = true;
  $("lbBinder").onchange = (e) => { if (e.target.value) openLbl({ comment: e.target.value }); };
  ["lbPre", "lbFrom", "lbTo", "lbDig", "lbPer", "lbPaper", "lbSize"].forEach((id) => $(id).addEventListener("input", lbl));
  $("lbPrint").onclick = printLabels;
  mountEbay();
}
