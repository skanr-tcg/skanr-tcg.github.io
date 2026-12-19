import { _t, LOCALE } from "../i18n/i18n.js?v=1";
/* SkanR sur ordinateur — compte pro et page Comptabilité (micro-entreprise, achat-revente de cartes).
   Le mode pro se coche dans Réglages › Compte ; il est gardé dans le compte (user_metadata.pro), donc le même sur
   l'appli et le site. Sans lui, la page et son menu n'existent pas (pas de surcharge pour un utilisateur lambda).
   Chiffres : ventes Cardmarket du bilan de l'extension (date de paiement, articles + port encaissés) quand il est là,
   sinon les ventes notées dans la collection (prix de vente × quantité) ; eBay, Vinted et ventes à la main : collection.
   Taux et seuils 2026 (vérifiés le 2026-12-19, à revérifier chaque année) : cotisations achat-revente 12,3 % du CA
   encaissé, versement libératoire 1 % en option, plafond micro 203 100 €, franchise de TVA 85 000 € (majoré 93 500 €),
   DAC7 : 30 ventes ou 2 000 € par plateforme et par an. Estimations : la déclaration officielle se fait sur urssaf.fr. */
import { $, esc, eur, toast, S, sb } from "./store.js";
import { bilanCM, chargerBilan, soldAt } from "./ventes.js";

export const SEUILS = { taux: 12.3, vl: 1, plafond: 203100, tva: 85000, tvaMaj: 93500, dac7n: 30, dac7e: 2000 };
const PF = { cm: "Cardmarket", ebay: "eBay", vinted: "Vinted", "": _t("pc.autreLaMain") };
export const isPro = () => !!S.user?.user_metadata?.pro;
const cfg = () => ({ taux: SEUILS.taux, vl: false, ...(S.user?.user_metadata?.compta || {}) });
let annee = new Date().getFullYear();

async function majCompte(data) {
  const { data: r, error } = await sb.auth.updateUser({ data });
  if (error) return toast(_t("pc.reglageNonEnregistre") + esc(error.message));
  if (r?.user) S.user = r.user;
  if (location.hash.startsWith("#reglages")) dispatchEvent(new HashChangeEvent("hashchange"));   // onglet Comptabilité de « Chiffres »
  renderCompte(); toast(_t("pc.reglageEnregistre"));
}

/** Réglages › Compte : interrupteur pro et paramètres de la micro-entreprise. */
export function renderCompte() {
  const el = $("rgCompte"); if (!el) return;
  const c = cfg();
  el.innerHTML = `<label class="chk2"><input type="checkbox" id="cpPro"${isPro() ? " checked" : ""}> ${_t("pc.jeVendsEnProfessionnelMicro")}</label>
    ${isPro() ? `<div class="rpline"><span>${_t("pc.tauxDeCotisations")} <input type="number" id="cpTaux" step="0.1" min="0" max="50" value="${c.taux}" style="width:70px"> %</span>
      <label class="chk2" style="margin:0"><input type="checkbox" id="cpVl"${c.vl ? " checked" : ""}> ${_t("pc.versementLiberatoireDeImpot1")}</label></div>
      <p class="faint">${_t("pc.achatReventeEn202612")}</p>` : ""}`;
  el.querySelector("#cpPro").onchange = (e) => majCompte({ pro: e.target.checked });
  el.querySelector("#cpTaux")?.addEventListener("change", (e) => majCompte({ compta: { ...cfg(), taux: Math.max(0, Math.min(50, +String(e.target.value).replace(",", ".") || SEUILS.taux)) } }));
  el.querySelector("#cpVl")?.addEventListener("change", (e) => majCompte({ compta: { ...cfg(), vl: e.target.checked } }));
}

/** Recettes de l'année : une ligne par encaissement { t, pf, ref, montant, detail }. */
function recettes(y) {
  const a = new Date(y, 0, 1).getTime(), b = new Date(y + 1, 0, 1).getTime(), out = [], B = bilanCM();
  if (B) for (const [id, c] of Object.entries(B.cmds || {})) {
    if (!c.payee) continue; const t = new Date(c.payee + "T12:00:00").getTime(); if (t < a || t >= b) continue;
    out.push({ t, pf: "cm", ref: _t("pc.commande") + id, montant: c.tot || ((c.val || 0) + (c.port || 0)), detail: _t("pc.cartePort", (c.art || []).reduce((s, x) => s + (x[1] || 1), 0), eur(c.port || 0), c.pays ? " · " + c.pays : "") });
  }
  for (const i of S.items) {
    if (i.status !== "vendu" || i.sold_price == null) continue;
    const pf = i.extra?.sold_on || ""; if (B && pf === "cm") continue;   // déjà dans le bilan Cardmarket
    const t = soldAt(i); if (t < a || t >= b) continue;
    out.push({ t, pf, ref: [i.code || i.card_key, i.name].filter(Boolean).join(" · "), montant: i.sold_price * i.qty, detail: `${i.qty} × ${eur(i.sold_price)}` });
  }
  return out.sort((x, y2) => x.t - y2.t);
}
/** Achats de l'année (prix d'achat noté sur une carte) : registre des achats. */
const achats = (y) => S.items.filter((i) => i.buy_price != null && new Date(i.created_at).getFullYear() === y)
  .map((i) => ({ t: new Date(i.created_at).getTime(), ref: [i.code || i.card_key, i.name].filter(Boolean).join(" · "), montant: i.buy_price * i.qty, qty: i.qty })).sort((a, b) => a.t - b.t);

const barre = (v, max, lbl) => { const p = Math.min(100, v / max * 100); return `<div class="cpbar"><div class="cpbar-h"><span>${lbl}</span><b>${eur(v)} / ${eur(max)}</b></div><div class="cpbar-t"><i class="${p >= 90 ? "bad" : p >= 70 ? "warn" : ""}" style="width:${p.toFixed(1)}%"></i></div></div>`; };
const csv = (nom, lignes) => { const b = new Blob(["\ufeff" + lignes.map((l) => l.map((x) => `"${String(x).replace(/"/g, '""')}"`).join(";")).join("\r\n")], { type: "text/csv" });
  const a = document.createElement("a"); a.href = URL.createObjectURL(b); a.download = nom; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000); };
const jourFr = (t) => new Date(t).toLocaleDateString(LOCALE);

export function renderCompta() {
  const el = $("cpBody"); if (!el) return;
  if (!bilanCM()) chargerBilan().then(() => { if (!$("view-compta").hidden && bilanCM()) renderCompta(); });
  const c = cfg(), R = recettes(annee), A = achats(annee), ca = R.reduce((s, r) => s + r.montant, 0);
  const tx = c.taux / 100 + (c.vl ? SEUILS.vl / 100 : 0);
  const trim = [0, 1, 2, 3].map((q) => R.filter((r) => Math.floor(new Date(r.t).getMonth() / 3) === q).reduce((s, r) => s + r.montant, 0));
  const parPf = Object.keys(PF).map((k) => { const l = R.filter((r) => r.pf === k); return [k, l.length, l.reduce((s, r) => s + r.montant, 0)]; }).filter(([, n]) => n);
  const ans = [...new Set([new Date().getFullYear(), ...S.items.filter((i) => i.status === "vendu").map((i) => new Date(soldAt(i)).getFullYear())])].sort((a, b) => b - a);
  el.innerHTML = `<div class="head"><h1>${_t("pc.comptabilite")}</h1><select id="cpAn" class="in2" style="margin-left:auto">${ans.map((y) => `<option${y === annee ? " selected" : ""}>${y}</option>`).join("")}</select></div>
    ${bilanCM() ? "" : `<div class="dwarn"><i>!</i><span>${_t("pc.pasDeBilanCardmarketProgramme")}</span></div>`}
    <div class="cpk"><div>${_t("pc.chiffreAffairesEncaisse", annee, eur(ca))}</div><div>${_t("pc.cotisationsEstimees", String(c.taux).replace(".", ","), c.vl ? _t("pc.1Impot") : "", eur(ca * tx))}</div>
      <div>${_t("pc.ventes2", R.length)}</div><div>${_t("pc.achatsNotes", eur(A.reduce((s, x) => s + x.montant, 0)))}</div></div>
    <div class="cpgrid">
      <div class="box"><h3>${_t("pc.parTrimestreDeclarerSurUrssaf")}</h3><table class="cpt"><tr><th></th><th class="r">${_t("pc.caEncaisse")}</th><th class="r">${_t("pc.cotisations")}</th></tr>
        ${trim.map((v, q) => `<tr><td>T${q + 1} <span class="faint">${[_t("pc.janvMars"), _t("pc.avrJuin"), _t("pc.juilSept"), _t("pc.octDec")][q]}</span></td><td class="r"><b>${eur(v)}</b></td><td class="r">${eur(v * tx)}</td></tr>`).join("")}</table>
        <p class="faint">${_t("pc.echeancesTrimestrielles30Avril31")}</p></div>
      <div class="box"><h3>${_t("pc.seuils", annee)}</h3>${barre(ca, SEUILS.plafond, _t("pc.plafondMicroEntreprise"))}${barre(ca, SEUILS.tva, _t("pc.franchiseDeTva"))}
        <p class="faint">${_t("pc.auDelaDeDeCa", eur(SEUILS.tva), eur(SEUILS.tvaMaj))}</p></div>
      <div class="box"><h3>${_t("pc.dac7DeclarationDesPlateformesAu")}</h3><table class="cpt"><tr><th>${_t("pc.plateforme")}</th><th class="r">${_t("pc.ventes")}</th><th class="r">${_t("pc.montant2")}</th><th></th></tr>
        ${parPf.map(([k, n, v]) => { const hit = n >= SEUILS.dac7n || v >= SEUILS.dac7e; return `<tr><td>${esc(PF[k])}</td><td class="r">${n}</td><td class="r">${eur(v)}</td><td>${k ? (hit ? '<span class="cptag bad">' + _t("pc.declare") + '</span>' : '<span class="cptag">' + _t("pc.sousLeSeuil") + '</span>') : ""}</td></tr>`; }).join("") || '<tr><td colspan="4" class="faint">' + _t("pc.aucuneVente") + '</td></tr>'}</table>
        <p class="faint">${_t("pc.chaquePlateformeTransmetTesVentes", SEUILS.dac7n, eur(SEUILS.dac7e))}</p></div>
    </div>
    <div class="box"><h3>${_t("pc.livreDesRecettesLigne", R.length, R.length > 1 ? "s" : "")}<button class="btn sm ghost" id="cpRec" style="margin-left:auto">Exporter (.csv)</button></h3>
      <table class="cpt"><tr><th>${_t("pc.date")}</th><th>${_t("pc.plateforme")}</th><th>${_t("pc.reference")}</th><th>${_t("pc.detail")}</th><th class="r">${_t("pc.montant2")}</th></tr>
      ${R.slice(-60).reverse().map((r) => `<tr><td>${jourFr(r.t)}</td><td>${esc(PF[r.pf] || r.pf)}</td><td>${esc(r.ref)}</td><td class="faint">${esc(r.detail)}</td><td class="r"><b>${eur(r.montant)}</b></td></tr>`).join("") || '<tr><td colspan="5" class="faint">' + _t("pc.aucuneRecetteCetteAnnee") + '</td></tr>'}</table>
      ${R.length > 60 ? `<p class="faint">${_t("pc.60DernieresLignesAfficheesExport")}</p>` : ""}</div>
    <div class="box"><h3>${_t("pc.registreDesAchatsPrixAchat")}<button class="btn sm ghost" id="cpAch" style="margin-left:auto">Exporter (.csv)</button></h3>
      <p class="faint">${_t("pc.carteAvecUnPrixAchat", A.length, A.length > 1 ? "s" : "", A.length > 1 ? "s" : "", annee)}</p></div>
    <p class="faint">${_t("pc.estimationsPourAiderPreparerTes")}</p>`;
  el.querySelector("#cpAn").onchange = (e) => { annee = +e.target.value; renderCompta(); };
  el.querySelector("#cpRec").onclick = () => csv(`livre-des-recettes-${annee}.csv`, [[_t("pc.date"), _t("pc.plateforme"), _t("pc.reference"), _t("pc.detail"), _t("pc.montant")], ...R.map((r) => [jourFr(r.t), PF[r.pf] || r.pf, r.ref, r.detail, r.montant.toFixed(2).replace(".", ",")])]);
  el.querySelector("#cpAch").onclick = () => csv(`registre-des-achats-${annee}.csv`, [[_t("pc.date"), _t("pc.designation"), _t("pc.quantite"), _t("pc.montant")], ...A.map((x) => [jourFr(x.t), x.ref, x.qty, x.montant.toFixed(2).replace(".", ",")])]);
}
