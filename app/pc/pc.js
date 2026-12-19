import { _t, LOCALE } from "../i18n/i18n.js?v=1";
/* SkanR sur ordinateur — démarrage : connexion, navigation entre les pages (#collection, #io/…), rechargement des données.
   Même compte et même base Supabase que l'appli ; voir store.js (données), collection.js et io.js (pages). */
import { sb, $, S, loadAll, toast, esc, onChange, startCollectionPoll } from "./store.js";
import { startDemandePoll } from "./releve.js";
import { mountCollection, render as renderCollection, renderGames, fromQuery, doneSessions, ISSUES } from "./collection.js";
import { mountIO, openIO } from "./io.js";
import { mountReglages, renderReglages } from "./reglages.js";
import { mountSessions, renderSessions } from "./sessions.js";
import { mountHome, renderHome, openHome } from "./home.js";
import { mountVentes, renderVentes, openVentes } from "./ventes.js";
import { mountListes, renderListes } from "./listes.js";
import { mountPhotos, renderPhotos, loadPhotoIndex } from "./photos.js";
import { startPresence } from "./releve.js";
import { startRelevePrix } from "./releve-prix.js";
import { renderCompta, renderCompte, isPro } from "./compta.js";
import { openHistorique } from "./historique.js";
import { startAlerts, mountAlertes, renderAlertes, titleBadge } from "./alertes.js";
import { renderShares, mountShares } from "./partage.js";
import "./langue.js";   // langue du site (FR / EN)
import "./annonce.js";   // « Préparer une annonce » (fiche carte)

/* ---------- navigation ---------- */
function route() {
  if (!S.user) return;
  const [h, qs] = (location.hash.slice(1) || "home").split("?"), [page, ...rest] = h.split("/");
  const v = page === "compta" && !isPro() ? "reglages" : ["io", "reglages", "sessions", "home", "ventes", "listes", "photos", "compta", "historique"].includes(page) ? page : "collection";
  $("navCompta").hidden = !isPro();
  for (const x of ["home", "collection", "io", "reglages", "sessions", "ventes", "listes", "photos", "compta", "historique"]) $("view-" + x).hidden = v !== x;
  document.querySelectorAll(".nav a[data-v]").forEach((a) => a.classList.toggle("on", a.dataset.v === v));
  document.title = _t("pc.skanr") + { home: _t("pc.accueil"), ventes: _t("pc.ventes"), listes: _t("pc.listes"), photos: _t("pc.photos"), io: _t("pc.importExport"), reglages: _t("pc.reglages"), compta: _t("pc.comptabilite"), historique: _t("core.histTitre"), sessions: _t("pc.sessionsDeScan"), collection: _t("pc.maCollection") }[v]; titleBadge();
  if (v === "io") openIO(rest.join("/"), qs); else if (v === "reglages") { renderReglages(); renderAlertes(); renderShares(); renderCompte(); } else if (v === "compta") renderCompta(); else if (v === "historique") openHistorique(); else if (v === "sessions") renderSessions(); else if (v === "home") openHome(); else if (v === "listes") renderListes(); else if (v === "photos") renderPhotos(); else if (v === "ventes") openVentes(); else { fromQuery(qs); renderCollection(); }
  renderGames();
  const c = $("content"); c.classList.remove("swap"); void c.offsetWidth; c.classList.add("swap");
}
addEventListener("hashchange", route);

/* compteurs du menu : sessions à ranger, cartes à corriger (un clic mène à la liste) */
function navBadges() {
  const set = (v, n, title, href) => { const a = document.querySelector(`.nav a[data-v="${v}"]`); if (!a) return; let b = a.querySelector(".n");
    if (!n) { b?.remove(); return; } if (!b) { b = document.createElement("span"); b.className = "n hot"; a.append(b); }
    b.textContent = n > 999 ? "999+" : n; b.title = title; b.dataset.href = href || ""; };
  const done = doneSessions(), left = S.sessions.filter((x) => !done.has(x.id)).length;
  const fix = S.items.filter((i) => ISSUES.noid.test(i)).length;
  set("sessions", left, _t("pc.ranger2", left, (left) > 1 ? "sessions" : "session"));
  set("collection", fix, _t("pc.sansIdentifiantCardmarketClicPour", fix, (fix) > 1 ? _t("pc.motCartePl") : _t("pc.motCarte")), "#collection?issue=noid&view=table");
}
onChange(navBadges); onChange(() => { if (!$("view-compta").hidden) renderCompta(); if (!$("view-ventes").hidden) renderVentes(); if (!$("view-home").hidden) renderHome(); });
document.querySelector(".nav").addEventListener("click", (e) => { const b = e.target.closest(".n[data-href]"); if (b?.dataset.href) { e.preventDefault(); location.hash = b.dataset.href; } });

/* ---------- connexion ---------- */
let started = false, starting = null;
const start = () => starting || (starting = doStart().finally(() => { starting = null; }));   // une seule fois même si la connexion est signalée deux fois
async function doStart() {
  const { data } = await sb.auth.getSession();
  S.user = data.session?.user || null;
  $("login").hidden = !!S.user; $("app").hidden = !S.user;
  if (!S.user) return;
  $("who").textContent = S.user.email || "";
  if (!started) { started = true; mountCollection(); mountIO(); mountReglages(); mountSessions(); mountHome(); mountVentes(); mountListes(); mountPhotos(); mountAlertes(); mountShares(); startPresence(); startAlerts(); startRelevePrix(); }
  route(); loadPhotoIndex(); await loadAll(); route();
  startCollectionPoll();
  startDemandePoll();   // relève demandée depuis le téléphone
}
sb.auth.onAuthStateChange((ev) => { if (ev === "SIGNED_IN" && !S.user && !started) start(); if (ev === "SIGNED_OUT") { S.user = null; S.items = []; start(); } });
// page publique : « Fonctions », « Se connecter » défilent dans la page (sans toucher à l'adresse, qui sert aux pages du site)
document.querySelectorAll('#login a[href^="#"]').forEach((a) => a.onclick = (e) => { e.preventDefault(); $(a.getAttribute("href").slice(1))?.scrollIntoView({ behavior: "smooth" }); if (a.getAttribute("href") === "#connexion") setTimeout(() => $("lgMail").focus({ preventScroll: true }), 400); });
$("lgForm").onsubmit = async (e) => {
  e.preventDefault(); $("lgErr").textContent = "";
  const { error } = await sb.auth.signInWithPassword({ email: $("lgMail").value.trim(), password: $("lgPass").value });
  if (error) $("lgErr").textContent = /invalid/i.test(error.message) ? _t("pc.mailOuMotDePasse") : error.message;
};
document.querySelectorAll("[data-provider]").forEach((b) => b.onclick = () => sb.auth.signInWithOAuth({ provider: b.dataset.provider, options: { redirectTo: location.origin + location.pathname } }));
$("logout").onclick = () => sb.auth.signOut();
$("keysBtn").onclick = () => keyHelp();
$("reload").onclick = () => loadAll({ full: true }).then(() => toast(_t("pc.donneesRechargees")));
document.querySelectorAll("[data-close]").forEach((b) => b.onclick = () => b.closest(".modal").classList.remove("show"));
addEventListener("error", (e) => toast(_t("pc.erreur") + esc(e.message)));

start();

/* raccourcis clavier : « / » chercher, « g » puis une lettre pour changer de page, « ? » l'aide */
const KEYS_HELP = [["/", _t("pc.chercherUneCarte")], ["g a", _t("pc.accueil")], ["g c", _t("pc.collection")], ["g s", _t("pc.sessionsDeScan")], ["g i", _t("pc.importExport")], ["g r", _t("pc.reglages")], ["g v", _t("pc.ventes")], ["g l", _t("pc.listes")], ["g p", _t("pc.photos")],
  ["← →", _t("pc.cartePrecedenteSuivanteFicheOuverte")], [_t("pc.echap"), _t("pc.fermerLaFicheOuLa")], ["?", _t("pc.cetteAide")]];
let gWait = 0;
function keyHelp() {
  let m = $("mKeys");
  if (!m) { m = document.createElement("div"); m.className = "modal"; m.id = "mKeys";
    m.innerHTML = `<div class="mbox"><h3>${_t("pc.raccourcisClavier")}</h3><div class="keys">${KEYS_HELP.map(([k, l]) => `<span>${k.split(" ").map((x) => `<kbd>${esc(x)}</kbd>`).join(" ")}</span><span>${l}</span>`).join("")}</div><div class="mfoot"><button class="btn ghost" data-close>${_t("pc.fermer")}</button></div></div>`;
    document.body.append(m); m.addEventListener("click", (e) => { if (e.target === m || e.target.closest("[data-close]")) m.classList.remove("show"); }); }
  m.classList.toggle("show");
}
addEventListener("keydown", (e) => {
  if (!S.user || e.ctrlKey || e.metaKey || e.altKey || /INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName)) return;
  if (e.key === "Escape") { $("mKeys")?.classList.remove("show"); return; }
  if (e.key === "/") { e.preventDefault(); $("q").focus(); $("q").select(); return; }
  if (e.key === "?") { keyHelp(); return; }
  if (e.key === "g") { gWait = Date.now(); return; }
  if (Date.now() - gWait < 1200) { const to = { a: "#home", c: "#collection", s: "#sessions", i: "#io/export", r: "#reglages", v: "#ventes", l: "#listes", p: "#photos" }[e.key.toLowerCase()]; gWait = 0; if (to) { e.preventDefault(); location.hash = to; } }
});
