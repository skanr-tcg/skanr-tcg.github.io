import { _t, LOCALE } from "../i18n/i18n.js?v=1";
/* SkanR sur ordinateur — « Préparer une annonce » (fiche carte) : titre, prix, description et photos de l'exemplaire,
   pour Vinted (à copier, Vinted n'a pas d'accès pour les sites), eBay (publication directe) ou un autre site.
   Photos : celles de l'exemplaire (cochées) et celles d'autres exemplaires de la même carte (à cocher soi-même). */
import { $, esc, eur, toast, S, GAMES, cote, imgHd, patch, changed, nameIn } from "./store.js";
import { photosOf, photosLike, signPhotos, photoUrl, downloadPhoto } from "./photos.js";
import { sellerReady } from "./ebay.js";
import { publishItem, priceOf, titleOf, blockers, listingUrl } from "./ebaysell.js";

const LANGUE = { French: "Français", English: "Anglais", German: "Allemand", Italian: "Italien", Spanish: "Espagnol", Portuguese: "Portugais", Japanese: "Japonais", Korean: "Coréen", "S-Chinese": "Chinois simplifié", "T-Chinese": "Chinois traditionnel", Russian: "Russe" };
const ETAT = { MT: "Mint", NM: "Near Mint", EX: "Excellent", GD: "Good", LP: "Light Played", PL: "Played", PO: "Poor" };
const PF = { vinted: "Vinted", ebay: "eBay", autre: _t("pc.autreSite") };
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
      <img src="${esc(photoUrl(p.thumb_path))}" alt="">${autre ? _t("pc.autreExemplaire") : ""}</label>`;
  const off = imgHd(it);
  m.innerHTML = `<div class="mbox annbox">
    <h3>${_t("pc.preparerUneAnnonce")}</h3><p>${esc(nameIn(it))} · <span class="mono">${esc(it.code || it.card_key)}</span>${it.condition ? " · " + esc(it.condition) : ""} · ${esc(LANGUE[it.lang] || it.lang)}</p>
    <div class="seg anseg">${Object.entries(PF).map(([k, t]) => `<button data-anpf="${k}" class="${pf === k ? "on" : ""}">${t}</button>`).join("")}</div>
    <div class="anlay"><div class="anf">
      ${eb ? `<div class="fld"><label>${_t("pc.titreEbayGenere80Caracteres")}</label><input class="in2" value="${esc(titleOf(it))}" readonly></div>
          <div class="fld"><label>${_t("pc.prixEbay")}</label><input class="in2" id="anPrix" inputmode="decimal" value="${esc(String(priceOf(it) ?? "").replace(".", ","))}"></div>
          <p class="hint">${_t("pc.laDescriptionEbayEstFaite")}</p>`
        : `<div class="fld"><label>${_t("pc.titre")} <button class="lnk" data-ancp="titre">${_t("pc.copier")}</button></label><input class="in2" id="anTitre" value="${esc(F.titre)}"></div>
          <div class="fld"><label>${_t("pc.prix")} <button class="lnk" data-ancp="prix">${_t("pc.copier")}</button></label><input class="in2" id="anPrix" inputmode="decimal" value="${esc(F.prix)}">
            ${_t("pc.cote", eur(cote(it)), it.price != null ? _t("pc.tonPrix", eur(it.price)) : "")}</div>
          <div class="fld"><label>${_t("pc.description")} <button class="lnk" data-ancp="desc">${_t("pc.copier")}</button></label><textarea class="in2" id="anDesc" rows="11">${esc(F.desc)}</textarea></div>`}
    </div><div class="anp">
      <h4>${_t("pc.photosCochee", pick.size, pick.size > 1 ? "s" : "")}</h4>
      ${own.length || like.length ? `<div class="angrid">${own.map((p) => tile(p)).join("")}${like.map((p) => tile(p, true)).join("")}</div>`
        : `<p class="hint">${_t("pc.pasDePhotoDeCette", pf === "vinted" ? _t("pc.vintedDemandeTesPropresPhotos") : "")}</p>`}
      ${like.length ? '<p class="hint">' + _t("pc.autreExemplairePhotoUneAutre") + '</p>' : ""}
      ${!eb && pick.size ? `<button class="btn ghost sm" data-andl>${pick.size > 1 ? _t("pc.telechargerLesPhotos", pick.size) : _t("pc.telechargerLaPhoto")}</button>` : ""}
      ${off ? `<p class="hint">${_t("pc.illustrationOfficielle")} <a class="lnk" href="${esc(off)}" target="_blank" rel="noopener">ouvrir</a>${eb ? _t("pc.ajouteeApresTesPhotos") : ""}</p>` : ""}
    </div></div>
    <div class="mfoot">${pf === "vinted" ? '<span class="hint anhint">' + _t("pc.vintedColleLeTitreEt") + '</span>' : ""}
      <button class="btn ghost sm" data-anclose>${_t("pc.fermer")}</button>
      ${pf === "vinted" ? '<a class="btn primary sm" href="https://www.vinted.fr/items/new" target="_blank" rel="noopener">' + _t("pc.ouvrirVinted") + '</a>'
        : eb ? `<button class="btn primary sm" data-anpub>${it.extra?.ebay?.listing ? _t("pc.mettreJourSurEbay") : _t("pc.publierSurEbay")}</button>` : ""}
    </div></div>`;
}

function mount(m) {
  m.addEventListener("input", (e) => { if (e.target.id === "anTitre") F.titre = e.target.value; if (e.target.id === "anPrix" && pf !== "ebay") F.prix = e.target.value; if (e.target.id === "anDesc") F.desc = e.target.value; });
  m.addEventListener("change", (e) => { const c = e.target.closest("[data-anp]"); if (c) { c.checked ? pick.add(c.dataset.anp) : pick.delete(c.dataset.anp); draw(); } });
  m.addEventListener("click", async (e) => {
    if (e.target === m || e.target.closest("[data-anclose]")) { m.classList.remove("show"); return; }
    const t = e.target.closest("[data-anpf]"); if (t) { pf = t.dataset.anpf; localStorage.setItem("pc-annonce-pf", pf); draw(); return; }
    const cp = e.target.closest("[data-ancp]"); if (cp) { e.preventDefault();
      try { await navigator.clipboard.writeText(F[cp.dataset.ancp] || ""); toast({ titre: _t("pc.titreCopie"), prix: _t("pc.prixCopie"), desc: _t("pc.descriptionCopiee") }[cp.dataset.ancp]); } catch { toast(_t("pc.copieRefuseeParLeNavigateur")); } return; }
    if (e.target.closest("[data-andl]")) {
      const list = [...photosOf(it.id), ...photosLike(it.id)].filter((p) => pick.has(p.id));
      for (let i = 0; i < list.length; i++) { try { await downloadPhoto(list[i], list.length > 1 ? i + 1 : 0); } catch (er) { toast(_t("pc.telechargementImpossible") + esc(er.message)); break; } await new Promise((r) => setTimeout(r, 400)); }
      return;
    }
    const pb = e.target.closest("[data-anpub]"); if (pb) publish(pb);
  });
  addEventListener("keydown", (e) => { if (e.key === "Escape" && m.classList.contains("show")) { m.classList.remove("show"); e.stopPropagation(); } }, true);
}

async function publish(btn) {
  const p = num($("anPrix")?.value);   // le champ « Prix eBay » de l'onglet eBay
  if (p != null && p !== priceOf(it)) { patch(it, { extra: { ...(it.extra || {}), ebay_price: p } }); }
  const b = blockers(it); if (b.length) { toast(_t("pc.pasEncorePubliableSurEbay") + esc(b.join(", ")), 6000); return; }
  btn.disabled = true; btn.textContent = _t("pc.publication");
  try {
    const st = await sellerReady(true);
    if (!st.connected || !st.ready) { toast(st.connected ? _t("pc.compteEbayPreparerDansReglages") : _t("pc.relieTonCompteEbayDans")); btn.disabled = false; draw(); return; }
    const chosen = [...photosOf(it.id), ...photosLike(it.id)].filter((x) => pick.has(x.id));
    const r = await publishItem(it, st, chosen);
    patch(it, { status: "ebay", extra: { ...(it.extra || {}), ebay: { ...r, qty: it.qty, price: priceOf(it) } } }); changed();
    $("mAnn").classList.remove("show");
    toast(`${_t("pc.enLigneSurEbay", esc(it.name), eur(priceOf(it)), chosen.length ? _t("pc.avecPhoto", chosen.length, chosen.length > 1 ? "s" : "") : "")} <a class="lnk" href="${listingUrl(r.listing, r.env)}" target="_blank" rel="noopener">${_t("pc.voirAnnonce")}</a>`, 8000);
  } catch (er) { btn.disabled = false; btn.textContent = _t("pc.publierSurEbay"); toast("eBay : " + esc(er.message), 7000); }
}

/* bouton « Préparer une annonce » de la fiche carte */
document.addEventListener("click", (e) => { const b = e.target.closest("[data-annonce]"); if (b) openAnnonce(b.dataset.annonce); });
