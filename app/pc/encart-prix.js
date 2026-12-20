import { _t, LOCALE } from "../i18n/i18n.js?v=1";
/* SkanR sur ordinateur — encart de prix « Auto-Pricing » de la fiche carte (maquette app/web/maquette-encart-prix.html).
   Sur ton clic (« Lire les prix Cardmarket », jamais à l'ouverture de la fiche ni en passant d'une carte à l'autre :
   erreur 1015 de Cloudflare le 2026-12-20, trop de demandes) : l'extension lit la fiche Cardmarket filtrée (langue, 1re édition, foil, non signée), dans
   un onglet Cardmarket déjà ouvert ; on applique les règles de l'Auto-Pricing de l'extension (core/prix.js), on montre
   les offres et la grille par état, et on garde le relevé (chiffres seulement) dans prix_releves pour l'appli mobile.
   Une lecture par clic ; une carte déjà lue se réaffiche sans nouvelle demande ; l'extension garde la même fiche 10 min. */
import { GAMES, onCardmarket } from "../core/games.js";
import { cmIdOf } from "../core/csv.js";
import { autoPricing, grilleEtats, descRegle, offresPartagees, ageTexte, ETATS, CM_LANG_ID, REGLES_DEFAUT } from "../core/prix.js";
import { esc, eur, condBadge, patch, toast, sb, S } from "./store.js";
import { ficheOffres } from "./releve.js";

const OPTS_CLE = "pc-encart-prix";
const opts = () => { try { return { anglais: false, proSeul: false, sousPro: false, ...JSON.parse(localStorage.getItem(OPTS_CLE) || "{}") }; } catch { return { anglais: false, proSeul: false, sousPro: false }; } };
const setOpts = (o) => { localStorage.setItem(OPTS_CLE, JSON.stringify(o)); saveRegles(null, o); };
const c2e = (c) => c == null ? "—" : eur(c / 100);
export const firstEd = (it) => (it.game === "ygo" || it.game === "pk" || it.game === "pj") ? (it.first_ed ? "Y" : "N") : "";
let jeton = 0, dernieresRegles = null;
const MEMO = new Map();

/** Règles copiées dans Supabase (pour que le téléphone calcule le même prix), seulement quand elles changent. */
async function saveRegles(regles, o) {
  if (!S.user) return;
  if (regles) { const s = JSON.stringify(regles); if (s === dernieresRegles) return; dernieresRegles = s; }
  const row = { user_id: S.user.id, updated_at: new Date().toISOString(), opts: o || opts() };
  if (regles) row.regles = regles;
  await sb.from("prix_regles").upsert(row).then(() => {}, () => {});
}
export async function saveReleve(it, lang, rep) {
  if (!S.user) return;
  await sb.from("prix_releves").upsert({ game: it.game, cm_id: cmIdOf(it), lang, first_ed: firstEd(it), foil: !!it.foil,
    at: new Date(rep.at || Date.now()).toISOString(), offres: offresPartagees(rep.offres), user_id: S.user.id }).then(() => {}, () => {});
}

export const encartHtml = (it) => onCardmarket(it.game) && cmIdOf(it) ? `<div class="apx" id="apBox" data-id="${esc(it.id)}"><div class="aph"><h4>Auto-Pricing</h4></div></div>` : "";

/** Lit la fiche (et la fiche anglaise si « + anglais ») puis dessine l'encart. */
export async function remplirEncart(it, { relire = false, lire = false } = {}) {
  const box = document.getElementById("apBox"); if (!box || box.dataset.id !== it.id) return;
  const t = ++jeton, o = opts(), g = GAMES[it.game]?.cm || "YuGiOh", lang = it.lang || "French";
  const q = { jeu: g, id: String(cmIdOf(it)), premiere: firstEd(it), foil: !!it.foil, relire };
  // la fiche carte se redessine à chaque modification : on garde la dernière lecture de cette carte (même filtres)
  const cle = JSON.stringify([q.jeu, q.id, q.premiere, q.foil, lang, o.anglais]);
  const m = !relire && MEMO.get(cle);
  if (m) return dessiner(it, m.rep, m.en);
  if (!lire && !relire) return dessinerAttente(it);   // pas de clic : aucune demande à Cardmarket
  box.innerHTML = `<div class="aph"><h4>Auto-Pricing</h4><span class="live wait">${_t("pc.lectureDeLaFicheCardmarket")}</span></div>`;
  const rep = await ficheOffres({ ...q, langue: String(CM_LANG_ID[lang] || 2) });
  let en = null;
  if (rep.ok && o.anglais && lang !== "English") en = await ficheOffres({ ...q, langue: "1" });
  if (rep.ok) MEMO.set(cle, { rep, en: en?.ok ? en : null });
  if (t !== jeton || !document.getElementById("apBox")) return;
  if (!rep.ok) return dessinerErreur(it, rep);
  if (!rep.cache) { saveReleve(it, lang, rep); if (en?.ok && !en.cache) saveReleve(it, "English", en); }
  saveRegles(rep.regles);
  dessiner(it, rep, en?.ok ? en : null);
}

function dessinerAttente(it) {
  const box = document.getElementById("apBox");
  box.innerHTML = `<div class="aph"><h4>Auto-Pricing</h4><button class="refresh" data-ap="lire">${_t("pc.lirePrixCardmarket")}</button></div>
    <p class="apmsg">${_t("pc.encartALaDemande")}</p>`;
  lier(it);
}

function dessinerErreur(it, rep) {
  const box = document.getElementById("apBox");
  box.innerHTML = `<div class="aph"><h4>Auto-Pricing</h4><span class="live off">${_t("pc.pasDeLecture")}</span><button class="refresh" data-ap="relire">${_t("pc.relire")}</button></div>
    <p class="apmsg">${esc(rep.message || _t("pc.lectureImpossible"))}.</p>`;
  lier(it);
}

function dessiner(it, rep, en) {
  const o = opts(), regles = { ...REGLES_DEFAUT, ...(rep.regles || {}) }, etatMin = it.condition || "NM";
  const offres = [...rep.offres, ...(en ? en.offres : [])].sort((a, b) => a.prix - b.prix);
  const res = autoPricing(offres, regles, { etatMin, proSeul: o.proSeul, sousPro: o.sousPro });
  const grille = grilleEtats(rep.offres);
  const juste = grille[etatMin]?.juste;
  const tog = (k, l) => `<button class="tog${o[k] ? " on" : ""}" data-tog="${k}">${l}</button>`;
  const ligne = (x, i) => { const cls = x.moi ? "me" : res.utilises.has(i) ? "used" : "out";
    return `<div class="off ${cls}"><span class="ctry">${esc(paysCourt(x.pays))}</span><span class="apwho${x.pro ? " pro" : ""}" title="${x.pro === "powerseller" ? _t("pc.powerseller") : x.pro ? _t("pc.professionnel") : _t("pc.particulier")}">${x.pro ? IC_PRO : IC_PART}${esc(x.moi ? "toi" : x.vendeur || "")}</span>
      ${condBadge(x.etat)}<span class="lng">${esc(langCourt(x.langue))}</span><span class="q">${x.qte}×</span><span class="p">${c2e(x.prix)}</span></div>`; };
  const box = document.getElementById("apBox");
  box.innerHTML = `<div class="aph"><h4>Auto-Pricing</h4><span class="live">${_t("pc.luParExtension", ageTexte(rep.at))}</span><button class="refresh" data-ap="relire" title="${_t("pc.relireLaFicheCardmarket")}">${_t("pc.relire")}</button></div>
    <div class="apres"><div class="apbig">${res.prix ? c2e(res.prix) : "—"}</div>
      <div><div class="aprule">${_t("pc.plancherMinimumOffresEtatEt", o.sousPro ? _t("pc.sousLe1erVendeurPro") : _t("pc.maRegle", esc(descRegle(regles))), eur(regles.plancher), regles.minOffres, regles.pays ? _t("pc.vendeursDe", esc(regles.paysNom)) : "", esc(etatMin), res.raison ? ` · <span class="warn">${esc(res.raison)}</span>` : "")}</div>
        <div class="togs">${tog("anglais", `${esc(langCourt(it.lang))} + anglais`)}${tog("proSeul", _t("pc.vendeursPros"))}${tog("sousPro", _t("pc.sousLe1erPro1"))}</div></div></div>
    <div class="acts">${res.prix ? `<button class="btn sm primary" data-ap="mettre" data-c="${res.prix}">${_t("pc.mettreCommeMonPrix", c2e(res.prix))}</button>` : ""}${juste != null ? `<button class="btn sm ghost" data-ap="mettre" data-c="${juste}" title="${_t("pc.offreLaMoinsChere1", esc(etatMin))}">${_t("pc.prixJuste", c2e(juste))}</button>` : ""}</div>
    <div class="offs">${offres.length ? offres.slice(0, 12).map(ligne).join("") : `<p class="apmsg">${_t("pc.aucuneOffreSurLaFiche")}</p>`}</div>
    <div class="legend"><span>${_t("pc.enCouleurOffresPrisesPar")}</span><span>${_t("pc.griseesHorsCalcul")}</span><span>${_t("pc.offreLue", offres.length, offres.length > 1 ? "s" : "", offres.length > 1 ? "s" : "")}</span><a href="${esc(rep.fiche || "#")}" target="_blank" rel="noopener">${_t("pc.voirLaFiche")}</a></div>
    <div class="sec"><h4>${_t("pc.prixJusteParEtatOffre", esc(langCourt(it.lang)))}</h4>
      <div class="grid7">${ETATS.map((e) => `<div class="${grille[e].juste == null ? "na" : ""}">${condBadge(e)}<b>${c2e(grille[e].juste)}</b><small>${grille[e].n ? `${_t("pc.nOffre", grille[e].n, grille[e].n > 1 ? "s" : "")}` : "aucune"}</small></div>`).join("")}</div>
      <p class="hint">${_t("pc.gardeDansLeRelevePartage")}</p></div>`;
  lier(it);
}

function lier(it) {
  const box = document.getElementById("apBox"); if (!box) return;
  box.onclick = (e) => {
    const b = e.target.closest("[data-ap],[data-tog]"); if (!b) return;
    if (b.dataset.tog) { const o = opts(); o[b.dataset.tog] = !o[b.dataset.tog]; if (b.dataset.tog === "sousPro" && o.sousPro) o.proSeul = false; if (b.dataset.tog === "proSeul" && o.proSeul) o.sousPro = false; setOpts(o); remplirEncart(it, { lire: true }); return; }
    if (b.dataset.ap === "lire") { remplirEncart(it, { lire: true }); return; }
    if (b.dataset.ap === "relire") { box.querySelector(".live")?.classList.add("wait"); remplirEncart(it, { relire: true }); return; }
    if (b.dataset.ap === "mettre") { const v = (+b.dataset.c / 100); patch(it, { price: v }); const f = document.querySelector('#dBody [data-k="price"]'); if (f) f.value = v.toFixed(2); toast(_t("pc.prixMis", eur(v))); }
  };
}

const PAYS = { France: "FR", Germany: "DE", Belgium: "BE", Italy: "IT", Spain: "ES", Netherlands: "NL", Austria: "AT", Portugal: "PT", Luxembourg: "LU", Switzerland: "CH", "United Kingdom": "UK", Poland: "PL", Czechia: "CZ", "Czech Republic": "CZ", Denmark: "DK", Sweden: "SE", Finland: "FI", Ireland: "IE", Greece: "GR", Hungary: "HU", Romania: "RO", Slovakia: "SK", Slovenia: "SI", Croatia: "HR", Bulgaria: "BG", Lithuania: "LT", Latvia: "LV", Estonia: "EE", Malta: "MT", Cyprus: "CY", Norway: "NO", Japan: "JP", Canada: "CA", Singapore: "SG", Iceland: "IS", Liechtenstein: "LI" };
const paysCourt = (p) => PAYS[p] || String(p || "").slice(0, 2).toUpperCase();
const LANGC = { English: "EN", French: "FR", German: "DE", Spanish: "ES", Italian: "IT", Japanese: "JP", Portuguese: "PT", Korean: "KR" };
const langCourt = (l) => LANGC[l] || String(l || "").slice(0, 2).toUpperCase();
const IC_PRO = '<svg viewBox="0 0 24 24"><rect x="3" y="7" width="18" height="13"/><path d="M9 7V4h6v3"/></svg>';
const IC_PART = '<svg viewBox="0 0 24 24"><circle cx="12" cy="8" r="4"/><path d="M4 21c1-4 4-6 8-6s7 2 8 6"/></svg>';
