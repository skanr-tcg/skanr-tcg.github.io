import { _t, LOCALE } from "../i18n/i18n.js?v=1";
/* SkanR sur ordinateur — compte eBay relié au site.
   Tout passe par la fonction Supabase « ebay » (supabase/functions/ebay) : elle garde le Cert ID et les jetons eBay,
   le navigateur ne les voit jamais. ebayApi("GET", "/sell/inventory/v1/inventory_item", { query: { limit: 10 } }). */
import { sb, $, esc, toast, ask } from "./store.js";
import { sellerState, saveLocation, createPolicies, loadCfg, saveCfg, SHIP, priceCfg, setPriceCfg } from "./ebaysell.js";

async function call(route, body, method = "POST") {
  const { data, error } = await sb.functions.invoke("ebay/" + route, { method, body });
  if (error) {
    let m = error.message, j = null;
    try { j = await error.context.json(); const e = j.errors?.[0]; m = j.error || (e && (e.longMessage || e.message)) || m; } catch { /* réponse sans détail */ }   // errors[] = réponse d'eBay
    throw Object.assign(new Error(m), { reconnect: !!j?.reconnect, status: error.context?.status, ebay: j?.errors || [] });
  }
  return data;
}
/* appel aux API de vente eBay (annonces, commandes) au nom du compte relié */
export const ebayApi = (method, path, opts = {}) => call("api", { method, path, ...opts });

let st = null, stAt = 0;
export async function ebayStatus(force) {
  if (force || !st || Date.now() - stAt > 60e3) { st = await call("status", undefined, "GET"); stAt = Date.now(); }
  return st;
}

export async function renderEbay(force) {
  const el = $("rgEbay"); if (!el) return;
  if (!st) el.innerHTML = '<span class="faint">' + _t("pc.verification") + '</span>';
  try {
    const s = await ebayStatus(force), test = s.env === "sandbox" ? ' <span class="faint">' + _t("pc.modeTestSandbox") + '</span>' : "";
    el.innerHTML = s.connected
      ? `<div class="rgebay"><span>${_t("pc.relieEbay", s.username ? ` : <b>${esc(s.username)}</b>` : "", test)}</span><button class="btn ghost sm" id="ebOff">${_t("pc.delier")}</button></div><div class="ebseller" id="ebSeller"><span class="faint">${_t("pc.lectureDuCompteVendeur")}</span></div>`
      : `<div class="rgebay"><span class="faint">${_t("pc.aucunCompteEbayRelie", test)}</span><button class="btn primary sm" id="ebOn">${_t("pc.relierMonCompteEbay")}</button></div>`;
    if (s.connected) renderSeller(force);
  } catch (e) { el.innerHTML = `<span class="faint">${_t("pc.ebayIndisponible", esc(e.message))}</span>`; }
}

/* ---------- compte vendeur : lieu d'expédition et politiques (livraison, paiement, retours) ---------- */
let SELLER = null;
const POL_N = { fulfillment: _t("pc.livraison"), payment: _t("pc.paiement"), return: _t("pc.retours") };
async function renderSeller(force) {
  const el = $("ebSeller"); if (!el) return;
  try { if (force || !SELLER) SELLER = await sellerState(); } catch (e) { el.innerHTML = `<span class="faint">${_t("pc.compteVendeurIllisible", esc(e.message))}</span>`; return; }
  const v = SELLER, missing = Object.keys(POL_N).filter((k) => !v.pol[k].length);
  el.innerHTML = `<div class="ebrow">${_t("pc.expedieDepuis")}<input id="ebCp" class="in2" placeholder="${_t("pc.codePostal")}" value="${esc(v.location?.postalCode || "")}" size="7">
      <input id="ebCity" class="in2" placeholder="${_t("pc.ville")}" value="${esc(v.location?.city || "")}"><button class="btn ghost sm" id="ebLoc">${v.location ? _t("pc.mettreJour") : _t("pc.enregistrer")}</button></div>
    ${Object.entries(POL_N).filter(([k]) => v.pol[k].length).map(([k, n]) => `<div class="ebrow"><b>${n}</b><select class="in2" data-pol="${k}">${v.pol[k].map((p) => `<option value="${esc(p[v.id[k]])}"${p[v.id[k]] === v.pick[k] ? " selected" : ""}>${esc(p.name)}</option>`).join("")}</select></div>`).join("")}
    ${missing.length ? `<div class="ebnew">${_t("pc.creerLesPolitiquesSkanrIl", missing.map((k) => POL_N[k].toLowerCase()).join(", "))}
      <div class="ebrow"><select class="in2" id="ebSvc">${Object.entries(SHIP).map(([c, n]) => `<option value="${c}">${n}</option>`).join("")}</select>
        <label>${_t("pc.port")} <input id="ebCost" class="in2" inputmode="decimal" value="2,50" size="5"> €</label>
        <select class="in2" id="ebRet"><option value="0" selected>${_t("pc.pasDeRetours")}</option><option value="14">${_t("pc.retours14Jours")}</option><option value="30">${_t("pc.retours30Jours")}</option></select>
        <button class="btn primary sm" id="ebPol">${_t("pc.creer")}</button></div></div>` : ""}
    <div class="ebrow">${_t("pc.prixEbay2")}<select class="in2" data-pcfg="priceMode"><option value="frozen"${priceCfg().priceMode === "frozen" ? " selected" : ""}>${_t("pc.neJamaisModifierLePrix")}</option><option value="follow"${priceCfg().priceMode === "follow" ? " selected" : ""}>${_t("pc.suivreMonPrixLaCote")}</option></select>
      <label title="${_t("pc.prixDeDepartDesCartes")}">${_t("pc.departMonPrix")} <input class="in2" data-pcfg="coef" inputmode="decimal" size="4" value="${String(priceCfg().coef).replace(".", ",")}"></label></div>
    ${_t("pc.lePrixEbayUneCarte", priceCfg().priceMode === "frozen" ? _t("pc.uneFoisEnLigneSkanr") : "")}
    <div class="ebstate">${v.ready ? '<span class="ok">' + _t("pc.pretPublierPasseDesCartes") + '</span>' : '<span class="faint">' + _t("pc.completerAvantDePublier") + ' ' + [!v.location && _t("pc.lieuExpedition"), ...missing.map((k) => POL_N[k].toLowerCase())].filter(Boolean).join(", ") + ".</span>"}</div>`;
}
async function sellerAction(b) {
  const v = SELLER; b.disabled = true;
  try {
    if (b.id === "ebLoc") { const postalCode = $("ebCp").value.trim(), city = $("ebCity").value.trim();
      if (!/^\d{5}$/.test(postalCode) || !city) { toast(_t("pc.codePostal5ChiffresEt")); return; }
      await saveLocation({ postalCode, city }, !!v.location); toast(_t("pc.lieuExpeditionEnregistreSurEbay")); }
    if (b.id === "ebPol") { const cost = parseFloat($("ebCost").value.replace(",", "."));
      if (!(cost >= 0)) { toast(_t("pc.fraisDePortInvalides")); return; }
      const ids = await createPolicies({ service: $("ebSvc").value, cost, returnDays: +$("ebRet").value });
      saveCfg(v.env, { ...loadCfg(v.env), ...Object.fromEntries(Object.entries(ids).filter(([, x]) => x)) }); toast(_t("pc.politiquesSkanrCreeesSurEbay")); }
    await renderSeller(true);
  } catch (e) { toast("eBay : " + esc(e.message), 6000); }
  finally { b.disabled = false; }
}
/** compte vendeur prêt (lieu + politiques), pour la page Ventes */
export async function sellerReady(force) { if (force || !SELLER) SELLER = await sellerState(); return SELLER; }

export function mountEbay() {
  $("rgEbay").addEventListener("change", (e) => { const pc = e.target.dataset.pcfg;
    if (pc && SELLER) { const v = pc === "coef" ? parseFloat(e.target.value.replace(",", ".")) : e.target.value;
      if (pc === "coef" && !(v >= 0.5 && v <= 5)) { toast(_t("pc.coefficientEntre05Et")); e.target.value = String(priceCfg().coef).replace(".", ","); return; }
      setPriceCfg(SELLER.env, { [pc]: v }); renderSeller(); toast(pc === "coef" ? _t("pc.prixDeDepartMonPrix", String(v).replace(".", ",")) : v === "frozen" ? _t("pc.prixEnLigneJamaisModifie") : _t("pc.prixEnLigneSuitMon")); return; }
    const k = e.target.dataset.pol; if (!k || !SELLER) return;
    saveCfg(SELLER.env, { ...loadCfg(SELLER.env), [k]: e.target.value }); SELLER.pick[k] = e.target.value; toast(`${POL_N[k]} : « ${esc(e.target.selectedOptions[0].text)} »`); });
  $("rgEbay").addEventListener("click", async (e) => {
    const b = e.target.closest("button"); if (!b) return;
    if (b.id === "ebLoc" || b.id === "ebPol") return sellerAction(b);
    if (b.id === "ebOn") { b.disabled = true;
      try { const { url } = await call("login", { returnTo: location.href }); location.href = url; }
      catch (er) { toast("eBay : " + esc(er.message)); b.disabled = false; } }
    if (b.id === "ebOff") { if (!(await ask(_t("pc.delierLeCompteEbayLes"), { ok: _t("pc.delier"), danger: true }))) return;
      try { await call("disconnect", {}); SELLER = null; await renderEbay(true); toast(_t("pc.compteEbayDelie")); } catch (er) { toast("eBay : " + esc(er.message)); } }
  });
  /* retour d'eBay : #reglages?ebay=ok|refus|expire|erreur */
  const m = location.hash.match(/[?&]ebay=(\w+)/);
  if (m) {
    toast({ ok: _t("pc.compteEbayRelie"), refus: _t("pc.accordRefuseSurEbayRien"), expire: _t("pc.lienExpireRecommenceDepuisReglages"), erreur: _t("pc.ebayRefuseLaConnexionReessaie") }[m[1]] || "eBay : " + esc(m[1]), 5000);
    history.replaceState(null, "", location.pathname + location.search + "#reglages");
  }
}
