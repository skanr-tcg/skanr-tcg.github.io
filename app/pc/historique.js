/* SkanR sur ordinateur — page Historique : les actions sur la collection (site et appli), avec « Annuler ».
   Données et annulation : core/historique.js (table historique). */
import { _t, LOCALE } from "../i18n/i18n.js?v=1";
import { lister, annuler, nbCartes } from "../core/historique.js";
import { $, esc, toast, sb, ask, loadAll, journal } from "./store.js";

let liste = null, erreur = "";
async function charger() {
  await journal.fermer();   // l'action en cours (moins de 2,5 s) apparaît tout de suite
  try { liste = await lister(sb, 120); erreur = ""; } catch (e) { liste = []; erreur = e.message || String(e); }
  renderHistorique();
}
export function openHistorique() { liste = null; renderHistorique(); charger(); }

export function renderHistorique() {
  const el = $("histBody"); if (!el) return;
  const quand = (t) => new Date(t).toLocaleString(LOCALE, { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  el.innerHTML = `<div class="head"><h1>${_t("core.histTitre")}</h1></div><p class="faint">${_t("core.histAide")}</p>
    ${erreur ? `<div class="dwarn"><i>!</i><span>${esc(_t("core.histIndispo", erreur))}</span></div>` : ""}
    <div class="box">${liste === null ? `<p class="faint">…</p>` : liste.length ? liste.map((e) => `<div class="hrow${e.annule_at ? " hdone" : ""}">
        <div><b>${esc(e.label)}</b><small>${quand(e.at)} · ${esc(e.source === "appli" ? _t("core.histAppli") : _t("core.histSite"))}${e.annule_at ? ` · <span class="cptag">${_t("core.histAnnulee")}</span>` : ""}</small></div>
        <span class="hacts">${e.annule_at ? "" : `<button class="btn sm ghost" data-annuler="${esc(e.id)}">${_t("core.histAnnuler")}</button>`}</span></div>`).join("")
      : `<p class="faint">${_t("core.histVide")}</p>`}</div>`;
  el.querySelectorAll("[data-annuler]").forEach((b) => b.onclick = async () => {
    const e = liste.find((x) => x.id === b.dataset.annuler); if (!e) return;
    if (!(await ask(_t("core.histConfirmer", e.label, nbCartes(e)), { ok: _t("core.histAnnuler") }))) return;
    b.disabled = true;
    try { const n = await annuler(sb, e, "site"); toast(_t("core.histFait", n)); await loadAll({ full: true }); }
    catch (err) { toast(esc(_t("core.histErreur", err.message || err))); }
    charger();
  });
}
