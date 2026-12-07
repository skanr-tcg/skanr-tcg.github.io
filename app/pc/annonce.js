/* SkanR sur ordinateur — « Préparer une annonce » (fiche carte) : titre, prix, description et photos de l'exemplaire,
   pour Vinted (à copier, Vinted n'a pas d'accès pour les sites), eBay (publication directe) ou un autre site.
   Photos : celles de l'exemplaire (cochées) et celles d'autres exemplaires de la même carte (à cocher soi-même). */
import { $, esc, eur, toast, S, GAMES, cote, imgHd, patch, changed, nameIn } from "./store.js";
import { photosOf, photosLike, signPhotos, photoUrl, downloadPhoto } from "./photos.js";
import { sellerReady } from "./ebay.js";
import { publishItem, priceOf, titleOf, blockers, listingUrl } from "./ebaysell.js";

const LANGUE = { French: "Français", English: "Anglais", German: "Allemand", Italian: "Italien", Spanish: "Espagnol", Portuguese: "Portugais", Japanese: "Japonais", Korean: "Coréen", "S-Chinese": "Chinois simplifié", "T-Chinese": "Chinois traditionnel", Russian: "Russe" };
const ETAT = { MT: "Mint", NM: "Near Mint", EX: "Excellent", GD: "Good", LP: "Light Played", PL: "Played", PO: "Poor" };
const PF = { vinted: "Vinted", ebay: "eBay", autre: "Autre site" };
let it = null, pf = localStorage.getItem("pc-annonce-pf") || "vinted", pick = new Set(), F = {};

const num = (v) => { const n = parseFloat(String(v ?? "").replace(",", ".")); return Number.isFinite(n) ? n : null; };
const prix0 = (x) => { const p = x.price ?? cote(x); return p == null ? "" : (Math.round(p * 100) / 100).toFixed(2).replace(".", ","); };
function titre(x) {
  const t = [nameIn(x), "–", x.code || x.card_key, x.rarity, "–", LANGUE[x.lang] || x.lang, x.condition, x.first_ed ? "1re édition" : ""].filter(Boolean).join(" ").replace(/\s–\s*$/, "");
  return t.length > 100 ? t.slice(0, 99) + "…" : t;
}
function description(x, avecPhotos) {
  // carte française : le nom français d'abord, l'anglais entre parenthèses (et l'inverse)
  const name = nameIn(x), other = nameIn(x, x.lang !== "French");
  return [
    `${GAMES[x.game]?.name || ""} — ${name}${other && other !== name ? ` (${other})` : ""}`,
    "",
    `• Extension : ${x.set_name || "—"} (${x.code || x.card_key})`,
    x.rarity && `• Rareté : ${x.rarity}`,
    `• Langue : ${LANGUE[x.lang] || x.lang}`,
    x.condition && `• État : ${ETAT[x.condition] || x.condition} (barème Cardmarket)`,
    x.first_ed && "• 1re édition",
    x.signed && "• Signée",
    x.qty > 1 && `• Quantité disponible : ${x.qty}`,
    "",
    avecPhotos && "Les photos montrent l'exemplaire envoyé.",
    "Envoi soigné : pochette + protection rigide, en lettre suivie.",
  ].filter((l) => typeof l === "string").join("\n");   // "" = ligne vide voulue ; les champs absents disparaissent
}

export async function openAnnonce(id) {
  it = S.items.find((x) => x.id === id); if (!it) return;
  const own = photosOf(id), like = photosLike(id);
  pick = new Set(own.map((p) => p.id));
  F = { titre: titre(it), prix: prix0(it), desc: description(it, own.length > 0) };
  await signPhotos([...own, ...like].map((p) => p.thumb_path));
  let m = $("mAnn"); if (!m) { m = document.createElement("div"); m.className = "modal"; m.id = "mAnn"; document.body.append(m); mount(m); }
  draw(); m.classList.add("show");
}

function draw() {
  const m = $("mAnn"), own = photosOf(it.id), like = photosLike(it.id), eb = pf === "ebay";
  const tile = (p, autre) => `<label class="anph${pick.has(p.id) ? " on" : ""}"><input type="checkbox" data-anp="${esc(p.id)}"${pick.has(p.id) ? " checked" : ""}>
      <img src="${esc(photoUrl(p.thumb_path))}" alt="">${autre ? '<small>autre exemplaire</small>' : ""}</label>`;
  const off = imgHd(it);
  m.innerHTML = `<div class="mbox annbox">
    <h3>Préparer une annonce</h3><p>${esc(nameIn(it))} · <span class="mono">${esc(it.code || it.card_key)}</span>${it.condition ? " · " + esc(it.condition) : ""} · ${esc(LANGUE[it.lang] || it.lang)}</p>
    <div class="seg anseg">${Object.entries(PF).map(([k, t]) => `<button data-anpf="${k}" class="${pf === k ? "on" : ""}">${t}</button>`).join("")}</div>
    <div class="anlay"><div class="anf">
      ${eb ? `<div class="fld"><label>Titre eBay <small class="faint">(généré, 80 caractères)</small></label><input class="in2" value="${esc(titleOf(it))}" readonly></div>
          <div class="fld"><label>Prix eBay (€)</label><input class="in2" id="anPrix" inputmode="decimal" value="${esc(String(priceOf(it) ?? "").replace(".", ","))}"></div>
          <p class="hint">La description eBay est faite toute seule (jeu, extension, rareté, langue, état). Les photos cochées passent en premier, puis l'illustration officielle.</p>`
        : `<div class="fld"><label>Titre <button class="lnk" data-ancp="titre">Copier</button></label><input class="in2" id="anTitre" value="${esc(F.titre)}"></div>
          <div class="fld"><label>Prix (€) <button class="lnk" data-ancp="prix">Copier</button></label><input class="in2" id="anPrix" inputmode="decimal" value="${esc(F.prix)}">
            <small class="faint">Cote ${eur(cote(it))}${it.price != null ? ` · ton prix ${eur(it.price)}` : ""}</small></div>
          <div class="fld"><label>Description <button class="lnk" data-ancp="desc">Copier</button></label><textarea class="in2" id="anDesc" rows="11">${esc(F.desc)}</textarea></div>`}
    </div><div class="anp">
      <h4>Photos <small>${pick.size} cochée${pick.size > 1 ? "s" : ""}</small></h4>
      ${own.length || like.length ? `<div class="angrid">${own.map((p) => tile(p)).join("")}${like.map((p) => tile(p, true)).join("")}</div>`
        : `<p class="hint">Pas de photo de cette carte : dans l'appli, prends-la en photo puis « Envoyer au site ».${pf === "vinted" ? " Vinted demande tes propres photos." : ""}</p>`}
      ${like.length ? '<p class="hint">« Autre exemplaire » : photo d\'une autre ligne de ta collection, vérifie l\'état avant de t\'en servir.</p>' : ""}
      ${!eb && pick.size ? `<button class="btn ghost sm" data-andl>${pick.size > 1 ? `Télécharger les ${pick.size} photos` : "Télécharger la photo"}</button>` : ""}
      ${off ? `<p class="hint">Illustration officielle : <a class="lnk" href="${esc(off)}" target="_blank" rel="noopener">ouvrir</a>${eb ? " (ajoutée après tes photos)" : ""}</p>` : ""}
    </div></div>
    <div class="mfoot">${pf === "vinted" ? '<span class="hint anhint">Vinted : colle le titre et la description, ajoute les photos téléchargées.</span>' : ""}
      <button class="btn ghost sm" data-anclose>Fermer</button>
      ${pf === "vinted" ? '<a class="btn primary sm" href="https://www.vinted.fr/items/new" target="_blank" rel="noopener">Ouvrir Vinted ↗</a>'
        : eb ? `<button class="btn primary sm" data-anpub>${it.extra?.ebay?.listing ? "Mettre à jour sur eBay" : "Publier sur eBay"}</button>` : ""}
    </div></div>`;
}

function mount(m) {
  m.addEventListener("input", (e) => { if (e.target.id === "anTitre") F.titre = e.target.value; if (e.target.id === "anPrix" && pf !== "ebay") F.prix = e.target.value; if (e.target.id === "anDesc") F.desc = e.target.value; });
  m.addEventListener("change", (e) => { const c = e.target.closest("[data-anp]"); if (c) { c.checked ? pick.add(c.dataset.anp) : pick.delete(c.dataset.anp); draw(); } });
  m.addEventListener("click", async (e) => {
    if (e.target === m || e.target.closest("[data-anclose]")) { m.classList.remove("show"); return; }
    const t = e.target.closest("[data-anpf]"); if (t) { pf = t.dataset.anpf; localStorage.setItem("pc-annonce-pf", pf); draw(); return; }
    const cp = e.target.closest("[data-ancp]"); if (cp) { e.preventDefault();
      try { await navigator.clipboard.writeText(F[cp.dataset.ancp] || ""); toast({ titre: "Titre copié", prix: "Prix copié", desc: "Description copiée" }[cp.dataset.ancp]); } catch { toast("Copie refusée par le navigateur"); } return; }
    if (e.target.closest("[data-andl]")) {
      const list = [...photosOf(it.id), ...photosLike(it.id)].filter((p) => pick.has(p.id));
      for (let i = 0; i < list.length; i++) { try { await downloadPhoto(list[i], list.length > 1 ? i + 1 : 0); } catch (er) { toast("Téléchargement impossible : " + esc(er.message)); break; } await new Promise((r) => setTimeout(r, 400)); }
      return;
    }
    const pb = e.target.closest("[data-anpub]"); if (pb) publish(pb);
  });
  addEventListener("keydown", (e) => { if (e.key === "Escape" && m.classList.contains("show")) { m.classList.remove("show"); e.stopPropagation(); } }, true);
}

async function publish(btn) {
  const p = num($("anPrix")?.value);   // le champ « Prix eBay » de l'onglet eBay
  if (p != null && p !== priceOf(it)) { patch(it, { extra: { ...(it.extra || {}), ebay_price: p } }); }
  const b = blockers(it); if (b.length) { toast("Pas encore publiable sur eBay : " + esc(b.join(", ")), 6000); return; }
  btn.disabled = true; btn.textContent = "Publication…";
  try {
    const st = await sellerReady(true);
    if (!st.connected || !st.ready) { toast(st.connected ? "Compte eBay à préparer dans Réglages" : "Relie ton compte eBay dans Réglages"); btn.disabled = false; draw(); return; }
    const chosen = [...photosOf(it.id), ...photosLike(it.id)].filter((x) => pick.has(x.id));
    const r = await publishItem(it, st, chosen);
    patch(it, { status: "ebay", extra: { ...(it.extra || {}), ebay: { ...r, qty: it.qty, price: priceOf(it) } } }); changed();
    $("mAnn").classList.remove("show");
    toast(`« ${esc(it.name)} » en ligne sur eBay à ${eur(priceOf(it))}${chosen.length ? ` avec ${chosen.length} photo${chosen.length > 1 ? "s" : ""}` : ""} · <a class="lnk" href="${listingUrl(r.listing, r.env)}" target="_blank" rel="noopener">voir l'annonce ↗</a>`, 8000);
  } catch (er) { btn.disabled = false; btn.textContent = "Publier sur eBay"; toast("eBay : " + esc(er.message), 7000); }
}

/* bouton « Préparer une annonce » de la fiche carte */
document.addEventListener("click", (e) => { const b = e.target.closest("[data-annonce]"); if (b) openAnnonce(b.dataset.annonce); });
