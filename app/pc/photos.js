/* SkanR sur ordinateur — Photos : les photos de cartes envoyées depuis l'appli (Mes photos › « Envoyer au site »).
   Fiches : table card_photos ; images : stockage privé « card-photos » (supabase/schema-photos.sql), lues par liens signés
   valables une heure. Chaque photo est reliée à sa carte de la collection (item_id = identifiant de la ligne de scan). */
import { $, esc, eur, toast, sb, S, ST, GAMES, locName, ask, nameIn } from "./store.js";

const BUCKET = "card-photos", TTL = 3600, MAX = 200;   // 200 photos par compte (aussi imposé par Supabase)
let PH = [], loaded = false, q = "", fg = "all", idx = -1, VL = [];   // VL : photos parcourues par la visionneuse
const URLS = new Map();   // chemin -> { u, t }
let BY = new Map();       // carte de la collection (item_id) -> ses photos

function reindex() { BY = new Map(); for (const p of PH) if (p.item_id) { if (!BY.has(p.item_id)) BY.set(p.item_id, []); BY.get(p.item_id).push(p); } }
const changedPhotos = () => { reindex(); dispatchEvent(new Event("skanr-photos")); };   // la Collection se redessine (icônes, fiche)
async function load() {
  const { data, error } = await sb.from("card_photos").select("*").eq("deleted", false).order("taken_at", { ascending: false });
  if (error) { PH = []; loaded = "erreur"; reindex(); return error; }
  PH = data || []; loaded = true; changedPhotos(); return null;
}
/** photos de la carte (ligne de la collection) */
export const photosOf = (itemId) => BY.get(itemId) || [];
/** liste des photos, lue une fois au démarrage du site (puis à chaque « Actualiser » de la page Photos) */
export async function loadPhotoIndex() { if (loaded !== true) await load(); }
/** photos d'autres exemplaires de la même carte : même jeu, même code (donc même édition et même langue),
    et même rareté quand on la connaît des deux côtés */
export function photosLike(itemId) {
  const it = S.items.find((i) => i.id === itemId); if (!it) return [];
  return PH.filter((p) => { if (p.item_id === itemId || p.game !== it.game || p.card_key !== it.card_key) return false;
    const src = itemOf(p); return !src?.rarity || !it.rarity || src.rarity === it.rarity; });
}
const thumbs = (ps) => ps.map((p) => `<button data-phopen="${esc(p.id)}" title="Photo du ${when(p.taken_at)}"><img data-phpath="${esc(p.thumb_path)}" alt=""></button>`).join("");
/** blocs « Mes photos » et « Même carte, autre exemplaire » de la fiche carte ; les vignettes arrivent ensuite par fillPhotoStrip */
export function photoStrip(itemId) {
  const ps = photosOf(itemId), like = photosLike(itemId);
  return (ps.length ? `<div class="sec dph" data-phitem="${esc(itemId)}"><h4>Mes photos <small>${ps.length}</small></h4><div class="dphs">${thumbs(ps)}</div></div>` : "")
    + (like.length ? `<div class="sec dph like" data-phlike="${esc(itemId)}"><h4>Même carte, autre exemplaire <small>${like.length}</small></h4><div class="dphs">${thumbs(like)}</div>
        <p class="hint">Photos prises sur une autre ligne de ta collection (autre état, langue ou commentaire possible) : vérifie avant de t'en servir pour une annonce.</p></div>` : "");
}
/** liens des images (1600 px) de ces photos pour une annonce : eBay les télécharge, ils restent valables 1 an */
export async function listingPhotoUrls(list, days = 365) {
  if (!list?.length) return [];
  const { data, error } = await sb.storage.from(BUCKET).createSignedUrls(list.map((p) => p.path), days * 86400);
  if (error) throw error;
  return (data || []).map((r) => r.signedUrl).filter(Boolean);
}
/** télécharge l'image d'une photo (nom de fichier : code-nom.jpg) */
export async function downloadPhoto(p, n = 0) {
  const { data, error } = await sb.storage.from(BUCKET).createSignedUrl(p.path, 120, { download: fileName(p, n) });
  if (error) throw error;
  const l = document.createElement("a"); l.href = data.signedUrl; document.body.append(l); l.click(); l.remove();
}
export { url as photoUrl, sign as signPhotos };
export async function fillPhotoStrip(root) {
  const imgs = [...(root?.querySelectorAll("img[data-phpath]") || [])]; if (!imgs.length) return;
  await sign(imgs.map((i) => i.dataset.phpath));
  for (const i of imgs) if (i.isConnected) i.src = url(i.dataset.phpath);
}
/** liens signés des chemins demandés (par paquets, réutilisés tant qu'ils ont plus de 10 minutes devant eux) */
async function sign(paths) {
  const need = paths.filter((p) => { const x = URLS.get(p); return !x || Date.now() - x.t > (TTL - 600) * 1000; });
  for (let i = 0; i < need.length; i += 100) {
    const { data, error } = await sb.storage.from(BUCKET).createSignedUrls(need.slice(i, i + 100), TTL);
    if (error) { toast("Photos indisponibles : " + esc(error.message)); return; }
    for (const r of data || []) if (r.signedUrl) URLS.set(r.path, { u: r.signedUrl, t: Date.now() });
  }
}
const url = (p) => URLS.get(p)?.u || "";
const itemOf = (p) => p.item_id ? S.items.find((i) => i.id === p.item_id) : null;
const shown = () => {
  const qq = q.trim().toLowerCase();
  return PH.filter((p) => (fg === "all" || p.game === fg) && (!qq || `${p.code} ${p.name} ${itemOf(p)?.name || ""}`.toLowerCase().includes(qq)));
};
const size = (b) => b >= 1e9 ? `${(b / 1e9).toFixed(2).replace(".", ",")} Go` : b >= 1e6 ? `${(b / 1e6).toFixed(1).replace(".", ",")} Mo` : `${Math.max(1, Math.round(b / 1e3))} Ko`;
const when = (t) => new Date(t).toLocaleDateString("fr-FR", { day: "numeric", month: "short", year: "numeric" });

export async function renderPhotos(reload) {
  if (!S.user || $("view-photos").hidden) return;
  if (loaded !== true || reload) {
    $("phBody").innerHTML = '<p class="faint">Chargement des photos…</p>';
    const err = await load();
    if (err) { $("phBody").innerHTML = `<div class="issuebar"><i>!</i><div><b>Table des photos absente</b><small>Applique <span class="mono">supabase/schema-photos.sql</span> dans Supabase › SQL Editor, puis recharge.</small></div></div>`; return; }
  }
  const list = shown();
  await sign(list.map((p) => p.thumb_path));
  const games = [...new Set(PH.map((p) => p.game))], bytes = PH.reduce((a, p) => a + (p.bytes || 0), 0);
  $("phInfo").textContent = PH.length ? `${PH.length} / ${MAX} photos · ${size(bytes)} sur ton compte${PH.length >= MAX ? " · limite atteinte : supprimes-en pour en envoyer d'autres" : ""}` : "";
  $("phBody").innerHTML = !PH.length
    ? `<div class="empty"><b>Aucune photo sur le site</b>Dans l'appli : Mes photos › Sélectionner, choisis tes photos puis « Envoyer au site ».<br>Une photo ouverte a aussi son bouton nuage.</div>`
    : `<div class="bar2"><label class="find" style="flex:1;max-width:420px"><input id="phQ" placeholder="Chercher un code ou un nom" value="${esc(q)}"></label>
        ${games.length > 1 ? `<div class="seg" id="phGames">${[["all", "Tous"], ...games.map((g) => [g, GAMES[g]?.name || g])].map(([k, t]) => `<button data-pg="${k}" class="${fg === k ? "on" : ""}">${esc(t)}</button>`).join("")}</div>` : ""}
        <span class="spacer"></span><small class="faint">${list.length} affichée${list.length > 1 ? "s" : ""}</small></div>
      <div class="phgrid">${list.map((p) => { const it = itemOf(p);
        return `<button class="phc" data-ph="${esc(p.id)}"><span class="phim">${url(p.thumb_path) ? `<img src="${esc(url(p.thumb_path))}" alt="" loading="lazy">` : ""}</span>
          <span class="phtx"><span class="mono">${esc(p.code || "—")}</span><b>${esc(p.name || it?.name || "Carte non identifiée")}</b>
          <small class="faint">${when(p.taken_at)}${it ? "" : ' · <i class="phno">hors collection</i>'}</small></span></button>`; }).join("") || '<p class="faint">Aucune photo ne correspond.</p>'}</div>`;
}

/* ---------- visionneuse ---------- */
async function openViewer(id, from) {
  if (from) VL = from; const list = VL; idx = list.findIndex((p) => p.id === id); const p = list[idx]; if (!p) return;
  await sign([p.path]);
  const it = itemOf(p), m = $("mPhoto");
  m.innerHTML = `<div class="mbox phbox">
    <div class="phbig"><img src="${esc(url(p.path) || url(p.thumb_path))}" alt="">
      ${list.length > 1 ? `<button class="phnav prev" data-pv="prev" aria-label="Photo précédente">‹</button><button class="phnav next" data-pv="next" aria-label="Photo suivante">›</button>` : ""}</div>
    <div class="phside">
      <span class="kind">${idx + 1} / ${list.length} · ${esc(GAMES[p.game]?.name || p.game)}</span>
      <h3>${esc(p.name || it?.name || "Carte non identifiée")}</h3>
      <p><span class="mono">${esc(p.code || "")}</span>${p.code ? " · " : ""}${new Date(p.taken_at).toLocaleString("fr-FR", { dateStyle: "long", timeStyle: "short" })}<br>${p.w}×${p.h} · ${size(p.bytes || 0)}</p>
      ${it ? `<div class="phcard"><small class="faint">Dans ta collection</small><b>${esc(nameIn(it))}</b>
          <span>${esc(ST[it.status] || it.status)}${it.rarity ? " · " + esc(it.rarity) : ""}${it.condition ? " · " + esc(it.condition) : ""}${it.price ? " · " + eur(it.price) : ""}</span>
          ${it.location_id || it.comment ? `<span class="faint">${esc([locName(it.location_id), it.comment].filter(Boolean).join(" · "))}</span>` : ""}
          <a class="lnk" href="#collection?card=${encodeURIComponent(it.id)}" data-pv="go">Voir la carte ›</a></div>`
        : `<div class="phcard"><small class="faint">Pas dans ta collection</small><span>La carte de cette photo n'est pas (ou plus) dans ta collection : range la session de scan pour l'y ajouter.</span></div>`}
      <div class="mfoot"><button class="btn ghost sm del" data-pv="del">Supprimer du site</button><button class="btn ghost sm" data-pv="dl">Télécharger</button><button class="btn primary sm" data-pv="close">Fermer</button></div>
    </div></div>`;
  m.classList.add("show");
}
const fileName = (p, n = 0) => `${(p.code || "carte").replace(/[^\w-]+/g, "")}${p.name ? "-" + p.name.normalize("NFD").replace(/\p{M}/gu, "").replace(/[^\w]+/g, "-").slice(0, 40) : ""}${n ? "-" + n : ""}.jpg`;
async function viewerAct(a) {
  const list = VL, p = list[idx], m = $("mPhoto");
  if (a === "close" || a === "go") { m.classList.remove("show"); return; }
  if (!p) return;
  if (a === "prev" || a === "next") { const n = list.length; return openViewer(list[(idx + (a === "next" ? 1 : n - 1)) % n].id); }
  if (a === "dl") { downloadPhoto(p).catch((er) => toast("Téléchargement impossible : " + esc(er.message))); return; }
  if (a === "del") {
    if (!(await ask("Supprimer cette photo du site ? Elle reste dans l'appli sur ton téléphone (tu pourras la renvoyer).", { ok: "Supprimer", danger: true }))) return;
    const { error: e1 } = await sb.storage.from(BUCKET).remove([p.path, p.thumb_path]);
    if (e1) { toast("Non supprimée : " + esc(e1.message)); return; }
    const { error: e2 } = await sb.from("card_photos").delete().eq("id", p.id);
    if (e2) { toast("Non supprimée : " + esc(e2.message)); return; }
    PH = PH.filter((x) => x.id !== p.id); VL = VL.filter((x) => x.id !== p.id); toast("Photo supprimée du site");
    changedPhotos(); renderPhotos();
    if (VL.length) openViewer(VL[Math.min(idx, VL.length - 1)].id); else m.classList.remove("show");
  }
}

export function mountPhotos() {
  const body = $("phBody");
  body.addEventListener("input", (e) => { if (e.target.id === "phQ") { q = e.target.value; const pos = e.target.selectionStart; renderPhotos().then(() => { const i = $("phQ"); if (i) { i.focus(); i.setSelectionRange(pos, pos); } }); } });
  body.addEventListener("click", (e) => {
    const g = e.target.closest("[data-pg]"); if (g) { fg = g.dataset.pg; renderPhotos(); return; }
    const c = e.target.closest("[data-ph]"); if (c) openViewer(c.dataset.ph, shown());
  });
  // vignettes de la fiche carte (Collection)
  document.addEventListener("click", (e) => {
    const b = e.target.closest("[data-phopen]"); if (!b) return;
    const own = b.closest("[data-phitem]")?.dataset.phitem, like = b.closest("[data-phlike]")?.dataset.phlike;
    openViewer(b.dataset.phopen, own ? photosOf(own) : photosLike(like));
  });
  $("phReload").addEventListener("click", () => renderPhotos(true));
  const m = $("mPhoto");
  m.addEventListener("click", (e) => { const b = e.target.closest("[data-pv]"); if (b) viewerAct(b.dataset.pv); else if (e.target === m) m.classList.remove("show"); });
  addEventListener("keydown", (e) => {
    if (!m.classList.contains("show")) return;
    if (e.key === "ArrowRight") viewerAct("next"); else if (e.key === "ArrowLeft") viewerAct("prev"); else if (e.key === "Escape") m.classList.remove("show"); else return;
    e.preventDefault(); e.stopPropagation();
  }, true);
}
