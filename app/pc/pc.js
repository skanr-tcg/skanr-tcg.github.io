/* SkanR sur ordinateur — démarrage : connexion, navigation entre les pages (#collection, #io/…), rechargement des données.
   Même compte et même base Supabase que l'appli ; voir store.js (données), collection.js et io.js (pages). */
import { sb, $, S, loadAll, toast, esc } from "./store.js";
import { mountCollection, render as renderCollection } from "./collection.js";
import { mountIO, openIO } from "./io.js";
import { mountReglages, renderReglages } from "./reglages.js";
import { mountSessions, renderSessions } from "./sessions.js";

/* icônes de rareté des maquettes (dépôt privé, local seulement) : la page se redessine quand elles arrivent */
const rs = document.createElement("script"); rs.src = "../web/maquette-raretes.js"; rs.onload = () => route(); document.head.append(rs);

/* ---------- navigation ---------- */
function route() {
  if (!S.user) return;
  const h = location.hash.slice(1) || "collection", [page, ...rest] = h.split("/");
  const v = ["io", "reglages", "sessions"].includes(page) ? page : "collection";
  for (const x of ["collection", "io", "reglages", "sessions"]) $("view-" + x).hidden = v !== x;
  document.querySelectorAll(".nav a[data-v]").forEach((a) => a.classList.toggle("on", a.dataset.v === v));
  document.title = "SkanR — " + { io: "Import / Export", reglages: "Réglages", sessions: "Sessions de scan", collection: "Ma collection" }[v];
  if (v === "io") openIO(rest.join("/")); else if (v === "reglages") renderReglages(); else if (v === "sessions") renderSessions(); else renderCollection();
  const c = $("content"); c.classList.remove("swap"); void c.offsetWidth; c.classList.add("swap");
}
addEventListener("hashchange", route);

/* ---------- connexion ---------- */
let started = false;
async function start() {
  const { data } = await sb.auth.getSession();
  S.user = data.session?.user || null;
  $("login").hidden = !!S.user; $("app").hidden = !S.user;
  if (!S.user) return;
  $("who").textContent = S.user.email || "";
  if (!started) { started = true; mountCollection(); mountIO(); mountReglages(); mountSessions(); }
  route(); await loadAll(); route();
}
sb.auth.onAuthStateChange((ev) => { if (ev === "SIGNED_IN" && !S.user) start(); if (ev === "SIGNED_OUT") { S.user = null; S.items = []; start(); } });
$("lgForm").onsubmit = async (e) => {
  e.preventDefault(); $("lgErr").textContent = "";
  const { error } = await sb.auth.signInWithPassword({ email: $("lgMail").value.trim(), password: $("lgPass").value });
  if (error) $("lgErr").textContent = /invalid/i.test(error.message) ? "E-mail ou mot de passe incorrect." : error.message;
};
document.querySelectorAll("[data-provider]").forEach((b) => b.onclick = () => sb.auth.signInWithOAuth({ provider: b.dataset.provider, options: { redirectTo: location.origin + location.pathname } }));
$("logout").onclick = () => sb.auth.signOut();
$("reload").onclick = () => loadAll().then(() => toast("Données rechargées"));
document.querySelectorAll("[data-close]").forEach((b) => b.onclick = () => b.closest(".modal").classList.remove("show"));
addEventListener("error", (e) => toast("Erreur : " + esc(e.message)));

start();
