import { _t, LOCALE } from "../i18n/i18n.js?v=1";
/* SkanR sur ordinateur — relecture automatique des prix (relevé partagé prix_releves, lu par l'appli mobile au scan).
   Tant que le site est ouvert, il fait relire par l'extension, une à une, les cartes de la collection dont le relevé
   manque ou a plus de 48 h : d'abord celles en vente, puis les plus récemment ajoutées. Même lecture que l'encart de la
   fiche carte (une fiche Cardmarket filtrée, dans l'onglet Cardmarket déjà ouvert, avec ta session).
   Prudence (erreur 1015 de Cloudflare le 2026-12-20 : trop de demandes depuis ton adresse) : une seule boucle même avec
   plusieurs onglets SkanR ouverts, une fiche toutes les 2 à 3 min, plafond par jour (réglable), rien pendant que tu
   navigues sur Cardmarket ni pendant l'Auto-Pricing ou une page de stock, arrêt de 6 h au premier refus de Cardmarket.
   Réglage et état : page Réglages, « Prix relevés ». */
import { S, sb, esc } from "./store.js";
import { cmIdOf } from "../core/csv.js";
import { GAMES, onCardmarket } from "../core/games.js";
import { CM_LANG_ID } from "../core/prix.js";
import { ficheOffres } from "./releve.js";
import { saveReleve, firstEd } from "./encart-prix.js";

const CLE = "pc-releve-prix", AGE_MAX = 48 * 3600e3, PAUSE = [120e3, 180e3], PAUSE_REFUS = 6 * 3600e3;
const VENTE = new Set(["cm", "avendre", "ebay", "vinted"]);
export const reglage = () => { try { return { actif: true, parJour: 120, ...JSON.parse(localStorage.getItem(CLE) || "{}") }; } catch { return { actif: true, parJour: 120 }; } };
export const setReglage = (r) => { localStorage.setItem(CLE, JSON.stringify({ ...reglage(), ...r })); planifier(1000); dessiner(); };
const jour = () => new Date().toISOString().slice(0, 10);
const faits = () => { try { const o = JSON.parse(localStorage.getItem(CLE + "-jour") || "{}"); return o.j === jour() ? o.n : 0; } catch { return 0; } };
const compter = () => localStorage.setItem(CLE + "-jour", JSON.stringify({ j: jour(), n: faits() + 1 }));

const E = { file: [], construiteA: 0, aJour: 0, total: 0, etat: _t("pc.enAttente"), dernier: "", prochaine: 0 };
let minuteur = null, chef = false;   // chef : cet onglet tient le verrou (seul à relire)
const planifier = (ms) => { if (!chef) return; clearTimeout(minuteur); E.prochaine = Date.now() + ms; minuteur = setTimeout(tour, ms); };
const cle = (it) => [it.game, cmIdOf(it), it.lang || "French", firstEd(it), !!it.foil].join("|");

/** Cartes à relire : collection (pas vendues), avec identifiant Cardmarket ; relevé absent ou de plus de 48 h. */
async function construireFile() {
  const vues = new Map();
  const items = S.items.filter((it) => it.status !== "vendu" && onCardmarket(it.game) && cmIdOf(it) && CM_LANG_ID[it.lang || "French"])
    .sort((a, b) => (VENTE.has(b.status) - VENTE.has(a.status)) || String(b.created_at || "").localeCompare(String(a.created_at || "")));
  for (const it of items) { const k = cle(it); if (!vues.has(k)) vues.set(k, it); }
  const ids = [...new Set([...vues.values()].map(cmIdOf))], ages = new Map();
  for (let i = 0; i < ids.length; i += 200) {
    const { data, error } = await sb.from("prix_releves").select("game,cm_id,lang,first_ed,foil,at").in("cm_id", ids.slice(i, i + 200));
    if (error) throw new Error(error.message);
    for (const r of data || []) ages.set([r.game, r.cm_id, r.lang, r.first_ed, r.foil].join("|"), new Date(r.at).getTime());
  }
  const now = Date.now();
  E.total = vues.size;
  E.file = [...vues.entries()].filter(([k]) => !(now - (ages.get(k) || 0) < AGE_MAX)).map(([, it]) => it);
  E.aJour = E.total - E.file.length; E.construiteA = now;
}

async function tour() {
  const r = reglage();
  try {
    if (!r.actif) { E.etat = _t("pc.desactivee"); return planifier(5 * 60e3); }
    if (!S.user || !S.items.length) { E.etat = _t("pc.enAttenteDeLaCollection"); return planifier(60e3); }
    if (faits() >= r.parJour) { E.etat = _t("pc.plafondDuJourAtteintFiches", r.parJour); return planifier(30 * 60e3); }
    if (!E.file.length || Date.now() - E.construiteA > 30 * 60e3) await construireFile();
    if (!E.file.length) { E.etat = _t("pc.toutEstJour"); return planifier(30 * 60e3); }
    const it = E.file.shift();
    E.etat = "lecture…"; dessiner();
    const lang = it.lang || "French";
    const rep = await ficheOffres({ jeu: GAMES[it.game]?.cm || "YuGiOh", id: String(cmIdOf(it)), langue: String(CM_LANG_ID[lang]), premiere: firstEd(it), foil: !!it.foil, auto: true });
    if (rep.ok) {
      if (!rep.cache) { await saveReleve(it, lang, rep); compter(); }
      E.aJour++; E.dernier = `${it.code || it.card_key} ${lang === "French" ? "FR" : lang}`; E.etat = _t("pc.enCours");
      return planifier(PAUSE[0] + Math.random() * (PAUSE[1] - PAUSE[0]));
    }
    E.file.unshift(it);   // pas lue : on la reprendra
    E.etat = _t("pc.enPause", rep.message || _t("pc.lectureImpossible"));
    if (rep.raison === "controle" || rep.raison === "pause") return planifier(Math.max(rep.jusqua ? rep.jusqua - Date.now() : 0, rep.raison === "controle" ? PAUSE_REFUS : 35 * 60e3));
    return planifier(rep.raison === "occupe" || rep.raison === "navigation" ? 3 * 60e3 : rep.raison === "inactif" ? 2 * 60e3 : rep.raison === "introuvable" || rep.raison === "pas-fiche" ? (E.file.shift(), 30e3) : 5 * 60e3);
  } catch (e) { E.etat = "erreur : " + (e.message || e); planifier(10 * 60e3); }
  finally { dessiner(); }
}

/** Section « Prix relevés » de la page Réglages. */
export function dessiner() {
  const el = document.getElementById("rgPrixBody"); if (!el) return;
  const r = reglage(), s = Math.max(0, Math.round((E.prochaine - Date.now()) / 1000));
  el.innerHTML = `<label class="chk2"><input type="checkbox" id="rpActif"${r.actif ? " checked" : ""}> ${_t("pc.relireLesPrixEnArriere")}</label>
    <div class="rpline"><span>${_t("pc.plafond")} <input type="number" id="rpJour" min="20" max="2000" step="10" value="${r.parJour}" style="width:80px"> ${_t("pc.fichesParJour")}</span>
      <span class="faint">${_t("pc.aujourdHuiJourCartesReste", faits(), E.aJour, E.total || "—", E.file.length)}</span></div>
    <p class="faint">${_t("pc.etat2", esc(E.etat), E.dernier ? _t("pc.derniere", esc(E.dernier)) : "", r.actif && E.prochaine ? _t("pc.prochaineDans", s) : "")}</p>`;
  el.querySelector("#rpActif").onchange = (e) => setReglage({ actif: e.target.checked });
  el.querySelector("#rpJour").onchange = (e) => setReglage({ parJour: Math.max(20, Math.min(2000, +e.target.value || 120)) });
}

// Une seule boucle pour tout le navigateur : les autres onglets SkanR attendent le verrou (repris si l'onglet se ferme).
// COUPÉE le 2026-12-20 : avec elle, toi et un ami avez eu l'erreur 1015 de Cloudflare (trop de demandes) sur Cardmarket.
// Les prix se lisent seulement à la demande (encart de la fiche carte). Pour la remettre : RELECTURE_AUTO = true, et
// enlever le refus de msg.auto dans releve-fond.js (extension).
const RELECTURE_AUTO = false;
export function startRelevePrix() {
  const lancer = () => { chef = true; planifier(60e3); return new Promise(() => {}); };   // verrou gardé tant que l'onglet vit
  if (!RELECTURE_AUTO) E.etat = _t("pc.desactivee");
  else if (navigator.locks) { E.etat = _t("pc.enAttente"); navigator.locks.request("skanr-releve-prix", lancer); } else lancer();
  setInterval(() => { const el = document.getElementById("rgPrixBody"); if (el?.offsetParent && !el.contains(document.activeElement)) dessiner(); }, 5000);
}
