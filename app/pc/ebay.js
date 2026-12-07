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
  if (!st) el.innerHTML = '<span class="faint">Vérification…</span>';
  try {
    const s = await ebayStatus(force), test = s.env === "sandbox" ? ' <span class="faint">(mode test Sandbox)</span>' : "";
    el.innerHTML = s.connected
      ? `<div class="rgebay"><span>Relié à eBay${s.username ? ` : <b>${esc(s.username)}</b>` : ""}${test}</span><button class="btn ghost sm" id="ebOff">Délier</button></div><div class="ebseller" id="ebSeller"><span class="faint">Lecture du compte vendeur…</span></div>`
      : `<div class="rgebay"><span class="faint">Aucun compte eBay relié.${test}</span><button class="btn primary sm" id="ebOn">Relier mon compte eBay</button></div>`;
    if (s.connected) renderSeller(force);
  } catch (e) { el.innerHTML = `<span class="faint">eBay indisponible : ${esc(e.message)}</span>`; }
}

/* ---------- compte vendeur : lieu d'expédition et politiques (livraison, paiement, retours) ---------- */
let SELLER = null;
const POL_N = { fulfillment: "Livraison", payment: "Paiement", return: "Retours" };
async function renderSeller(force) {
  const el = $("ebSeller"); if (!el) return;
  try { if (force || !SELLER) SELLER = await sellerState(); } catch (e) { el.innerHTML = `<span class="faint">Compte vendeur illisible : ${esc(e.message)}</span>`; return; }
  const v = SELLER, missing = Object.keys(POL_N).filter((k) => !v.pol[k].length);
  el.innerHTML = `<div class="ebrow"><b>Expédié depuis</b><input id="ebCp" class="in2" placeholder="Code postal" value="${esc(v.location?.postalCode || "")}" size="7">
      <input id="ebCity" class="in2" placeholder="Ville" value="${esc(v.location?.city || "")}"><button class="btn ghost sm" id="ebLoc">${v.location ? "Mettre à jour" : "Enregistrer"}</button></div>
    ${Object.entries(POL_N).filter(([k]) => v.pol[k].length).map(([k, n]) => `<div class="ebrow"><b>${n}</b><select class="in2" data-pol="${k}">${v.pol[k].map((p) => `<option value="${esc(p[v.id[k]])}"${p[v.id[k]] === v.pick[k] ? " selected" : ""}>${esc(p.name)}</option>`).join("")}</select></div>`).join("")}
    ${missing.length ? `<div class="ebnew"><b>Créer les politiques SkanR</b><small>Il te manque : ${missing.map((k) => POL_N[k].toLowerCase()).join(", ")}. Elles s'enregistrent sur ton compte eBay et se changent ensuite sur eBay.</small>
      <div class="ebrow"><select class="in2" id="ebSvc">${Object.entries(SHIP).map(([c, n]) => `<option value="${c}">${n}</option>`).join("")}</select>
        <label>Port <input id="ebCost" class="in2" inputmode="decimal" value="2,50" size="5"> €</label>
        <select class="in2" id="ebRet"><option value="0" selected>Pas de retours</option><option value="14">Retours 14 jours</option><option value="30">Retours 30 jours</option></select>
        <button class="btn primary sm" id="ebPol">Créer</button></div></div>` : ""}
    <div class="ebrow"><b>Prix eBay</b><select class="in2" data-pcfg="priceMode"><option value="frozen"${priceCfg().priceMode === "frozen" ? " selected" : ""}>Ne jamais modifier le prix en ligne</option><option value="follow"${priceCfg().priceMode === "follow" ? " selected" : ""}>Suivre Mon prix / la cote</option></select>
      <label title="Prix de départ des cartes sans prix eBay : Mon prix (ou la cote) × ce coefficient">Départ : Mon prix × <input class="in2" data-pcfg="coef" inputmode="decimal" size="4" value="${String(priceCfg().coef).replace(".", ",")}"></label></div>
    <small class="faint">Le prix eBay d'une carte se règle dans Ventes › En vente › eBay ; s'il est vide, la carte part à Mon prix (ou la cote) × le coefficient.${priceCfg().priceMode === "frozen" ? " Une fois en ligne, SkanR ne change plus le prix, sauf si tu changes le prix eBay de la carte." : ""}</small>
    <div class="ebstate">${v.ready ? '<span class="ok">✓ Prêt à publier : passe des cartes en « eBay » dans Ventes → En vente.</span>' : '<span class="faint">À compléter avant de publier : ' + [!v.location && "lieu d'expédition", ...missing.map((k) => POL_N[k].toLowerCase())].filter(Boolean).join(", ") + ".</span>"}</div>`;
}
async function sellerAction(b) {
  const v = SELLER; b.disabled = true;
  try {
    if (b.id === "ebLoc") { const postalCode = $("ebCp").value.trim(), city = $("ebCity").value.trim();
      if (!/^\d{5}$/.test(postalCode) || !city) { toast("Code postal (5 chiffres) et ville"); return; }
      await saveLocation({ postalCode, city }, !!v.location); toast("Lieu d'expédition enregistré sur eBay"); }
    if (b.id === "ebPol") { const cost = parseFloat($("ebCost").value.replace(",", "."));
      if (!(cost >= 0)) { toast("Frais de port invalides"); return; }
      const ids = await createPolicies({ service: $("ebSvc").value, cost, returnDays: +$("ebRet").value });
      saveCfg(v.env, { ...loadCfg(v.env), ...Object.fromEntries(Object.entries(ids).filter(([, x]) => x)) }); toast("Politiques SkanR créées sur eBay"); }
    await renderSeller(true);
  } catch (e) { toast("eBay : " + esc(e.message), 6000); }
  finally { b.disabled = false; }
}
/** compte vendeur prêt (lieu + politiques), pour la page Ventes */
export async function sellerReady(force) { if (force || !SELLER) SELLER = await sellerState(); return SELLER; }

export function mountEbay() {
  $("rgEbay").addEventListener("change", (e) => { const pc = e.target.dataset.pcfg;
    if (pc && SELLER) { const v = pc === "coef" ? parseFloat(e.target.value.replace(",", ".")) : e.target.value;
      if (pc === "coef" && !(v >= 0.5 && v <= 5)) { toast("Coefficient entre 0,5 et 5"); e.target.value = String(priceCfg().coef).replace(".", ","); return; }
      setPriceCfg(SELLER.env, { [pc]: v }); renderSeller(); toast(pc === "coef" ? `Prix de départ : Mon prix × ${String(v).replace(".", ",")}` : v === "frozen" ? "Prix en ligne jamais modifié par SkanR" : "Prix en ligne : suit Mon prix / la cote"); return; }
    const k = e.target.dataset.pol; if (!k || !SELLER) return;
    saveCfg(SELLER.env, { ...loadCfg(SELLER.env), [k]: e.target.value }); SELLER.pick[k] = e.target.value; toast(`${POL_N[k]} : « ${esc(e.target.selectedOptions[0].text)} »`); });
  $("rgEbay").addEventListener("click", async (e) => {
    const b = e.target.closest("button"); if (!b) return;
    if (b.id === "ebLoc" || b.id === "ebPol") return sellerAction(b);
    if (b.id === "ebOn") { b.disabled = true;
      try { const { url } = await call("login", { returnTo: location.href }); location.href = url; }
      catch (er) { toast("eBay : " + esc(er.message)); b.disabled = false; } }
    if (b.id === "ebOff") { if (!(await ask("Délier le compte eBay ? Les annonces déjà sur eBay ne sont pas touchées.", { ok: "Délier", danger: true }))) return;
      try { await call("disconnect", {}); SELLER = null; await renderEbay(true); toast("Compte eBay délié"); } catch (er) { toast("eBay : " + esc(er.message)); } }
  });
  /* retour d'eBay : #reglages?ebay=ok|refus|expire|erreur */
  const m = location.hash.match(/[?&]ebay=(\w+)/);
  if (m) {
    toast({ ok: "Compte eBay relié ✓", refus: "Accord refusé sur eBay : rien n'a été relié", expire: "Lien expiré : recommence depuis Réglages", erreur: "eBay a refusé la connexion : réessaie" }[m[1]] || "eBay : " + esc(m[1]), 5000);
    history.replaceState(null, "", location.pathname + location.search + "#reglages");
  }
}
