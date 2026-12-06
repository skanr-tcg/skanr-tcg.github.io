/* SkanR sur ordinateur — compte eBay relié au site.
   Tout passe par la fonction Supabase « ebay » (supabase/functions/ebay) : elle garde le Cert ID et les jetons eBay,
   le navigateur ne les voit jamais. ebayApi("GET", "/sell/inventory/v1/inventory_item", { query: { limit: 10 } }). */
import { sb, $, esc, toast } from "./store.js";

async function call(route, body, method = "POST") {
  const { data, error } = await sb.functions.invoke("ebay/" + route, { method, body });
  if (error) {
    let m = error.message, j = null;
    try { j = await error.context.json(); m = j.error || m; } catch { /* réponse sans détail */ }
    throw Object.assign(new Error(m), { reconnect: !!j?.reconnect });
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
      ? `<span>Relié à eBay${s.username ? ` : <b>${esc(s.username)}</b>` : ""}${test}</span><button class="btn ghost sm" id="ebOff">Délier</button>`
      : `<span class="faint">Aucun compte eBay relié.${test}</span><button class="btn primary sm" id="ebOn">Relier mon compte eBay</button>`;
  } catch (e) { el.innerHTML = `<span class="faint">eBay indisponible : ${esc(e.message)}</span>`; }
}

export function mountEbay() {
  $("rgEbay").addEventListener("click", async (e) => {
    const b = e.target.closest("button"); if (!b) return;
    if (b.id === "ebOn") { b.disabled = true;
      try { const { url } = await call("login", { returnTo: location.href }); location.href = url; }
      catch (er) { toast("eBay : " + esc(er.message)); b.disabled = false; } }
    if (b.id === "ebOff") { if (!confirm("Délier le compte eBay ? Les annonces déjà sur eBay ne sont pas touchées.")) return;
      try { await call("disconnect", {}); await renderEbay(true); toast("Compte eBay délié"); } catch (er) { toast("eBay : " + esc(er.message)); } }
  });
  /* retour d'eBay : #reglages?ebay=ok|refus|expire|erreur */
  const m = location.hash.match(/[?&]ebay=(\w+)/);
  if (m) {
    toast({ ok: "Compte eBay relié ✓", refus: "Accord refusé sur eBay : rien n'a été relié", expire: "Lien expiré : recommence depuis Réglages", erreur: "eBay a refusé la connexion : réessaie" }[m[1]] || "eBay : " + esc(m[1]), 5000);
    history.replaceState(null, "", location.pathname + location.search + "#reglages");
  }
}
