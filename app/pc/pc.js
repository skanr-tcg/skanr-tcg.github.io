/* SkanR sur ordinateur — démarrage : connexion, navigation entre les pages (#collection, #io/…), rechargement des données.
   Même compte et même base Supabase que l'appli ; voir store.js (données), collection.js et io.js (pages). */
import { sb, $, S, loadAll, toast, esc } from "./store.js";
import { mountCollection, render as renderCollection, renderGames, fromQuery } from "./collection.js";
import { mountIO, openIO } from "./io.js";
import { mountReglages, renderReglages } from "./reglages.js";
import { mountSessions, renderSessions } from "./sessions.js";
import { mountHome, renderHome } from "./home.js";

/* icônes de rareté des maquettes (dépôt privé, local seulement) : la page se redessine quand elles arrivent */
const rs = document.createElement("script"); rs.src = "../web/maquette-raretes.js"; rs.onload = () => route(); document.head.append(rs);

/* ---------- navigation ---------- */
function route() {
  if (!S.user) return;
  const [h, qs] = (location.hash.slice(1) || "home").split("?"), [page, ...rest] = h.split("/");
  const v = ["io", "reglages", "sessions", "home"].includes(page) ? page : "collection";
  for (const x of ["home", "collection", "io", "reglages", "sessions"]) $("view-" + x).hidden = v !== x;
  document.querySelectorAll(".nav a[data-v]").forEach((a) => a.classList.toggle("on", a.dataset.v === v));
  document.title = "SkanR — " + { home: "Accueil", io: "Import / Export", reglages: "Réglages", sessions: "Sessions de scan", collection: "Ma collection" }[v];
  if (v === "io") openIO(rest.join("/")); else if (v === "reglages") renderReglages(); else if (v === "sessions") renderSessions(); else if (v === "home") renderHome(); else { fromQuery(qs); renderCollection(); }
  renderGames();
  const c = $("content"); c.classList.remove("swap"); void c.offsetWidth; c.classList.add("swap");
}
addEventListener("hashchange", route);

/* ---------- connexion ---------- */
let started = false, starting = null;
const start = () => starting || (starting = doStart().finally(() => { starting = null; }));   // une seule fois même si la connexion est signalée deux fois
async function doStart() {
  const { data } = await sb.auth.getSession();
  S.user = data.session?.user || null;
  $("login").hidden = !!S.user; $("app").hidden = !S.user;
  if (!S.user) return;
  $("who").textContent = S.user.email || "";
  if (!started) { started = true; mountCollection(); mountIO(); mountReglages(); mountSessions(); mountHome(); }
  route(); await loadAll(); route();
}
sb.auth.onAuthStateChange((ev) => { if (ev === "SIGNED_IN" && !S.user && !started) start(); if (ev === "SIGNED_OUT") { S.user = null; S.items = []; start(); } });
$("lgForm").onsubmit = async (e) => {
  e.preventDefault(); $("lgErr").textContent = "";
  const { error } = await sb.auth.signInWithPassword({ email: $("lgMail").value.trim(), password: $("lgPass").value });
  if (error) $("lgErr").textContent = /invalid/i.test(error.message) ? "E-mail ou mot de passe incorrect." : error.message;
};
document.querySelectorAll("[data-provider]").forEach((b) => b.onclick = () => sb.auth.signInWithOAuth({ provider: b.dataset.provider, options: { redirectTo: location.origin + location.pathname } }));
$("logout").onclick = () => sb.auth.signOut();
$("reload").onclick = () => loadAll({ full: true }).then(() => toast("Données rechargées"));
document.querySelectorAll("[data-close]").forEach((b) => b.onclick = () => b.closest(".modal").classList.remove("show"));
addEventListener("error", (e) => toast("Erreur : " + esc(e.message)));

start();
