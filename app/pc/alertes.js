/* SkanR sur ordinateur — alertes de nouvelles commandes Cardmarket.
   Tant que le site est ouvert, il relit la relève du programme local toutes les minutes (rien ne part vers Cardmarket :
   c'est l'extension qui relève). Une commande jamais vue → notification de l'ordinateur, bandeau sur le site,
   compteur dans le titre de l'onglet, et message Discord si un webhook est réglé (sans le nom de l'acheteur). */
import { $, esc, eur, toast } from "./store.js";
import { fetchReleve, lines, autoApply } from "./releve.js";

const SEEN = "pc-cmd-vues", CFG = "pc-alertes", MAX_SEEN = 3000;
const WEBHOOK = /^https:\/\/(?:ptb\.|canary\.)?discord(?:app)?\.com\/api\/webhooks\/\d+\/[\w-]+$/;
const cfg = () => { try { return { notif: false, discord: "", ...JSON.parse(localStorage.getItem(CFG) || "{}") }; } catch { return { notif: false, discord: "" }; } };
const saveCfg = (c) => localStorage.setItem(CFG, JSON.stringify(c));
let lastAt = null, unread = 0;

/** commandes de la relève : { id, n (cartes), total, names[], game } */
function orders(rel) {
  const m = new Map();
  for (const l of lines(rel)) {
    const o = m.get(l.orderId) || { id: l.orderId, n: 0, total: 0, names: [], game: l.game };
    o.n += l.qty; o.total += (l.price || 0) * l.qty; if (o.names.length < 4) o.names.push(l.name); m.set(l.orderId, o);
  }
  return [...m.values()];
}
const resume = (list) => {
  const n = list.reduce((a, o) => a + o.n, 0), total = list.reduce((a, o) => a + o.total, 0);
  return { title: list.length > 1 ? `${list.length} nouvelles commandes Cardmarket` : "Nouvelle commande Cardmarket",
    body: `${n} carte${n > 1 ? "s" : ""} · ${eur(total)} — ${[...new Set(list.flatMap((o) => o.names))].slice(0, 4).join(", ")}${list.reduce((a, o) => a + o.names.length, 0) > 4 ? "…" : ""}` };
};

export function titleBadge() { document.title = document.title.replace(/^\(\d+\) /, ""); if (unread) document.title = `(${unread}) ${document.title}`; }
export function clearUnread() { unread = 0; titleBadge(); }

async function discord(url, text) {
  // multipart (payload_json) : requête « simple », acceptée par Discord sans en-têtes CORS ; la réponse n'est pas lisible
  const f = new FormData(); f.append("payload_json", JSON.stringify({ username: "SkanR", content: text.slice(0, 1900), allowed_mentions: { parse: [] } }));
  await fetch(url, { method: "POST", body: f, mode: "no-cors" });
}

async function notify(list) {
  const { title, body } = resume(list), c = cfg();
  unread += list.length; titleBadge();
  toast(`<b>${esc(title)}</b> · ${esc(body)} · <a class="lnk" href="#ventes">À expédier ›</a>`, 9000);
  if (c.notif && "Notification" in window && Notification.permission === "granted") {
    try { const n = new Notification(title, { body, icon: "../icons/icon-192.png", tag: "skanr-commandes" }); n.onclick = () => { window.focus(); location.hash = "#ventes"; n.close(); }; } catch { /* navigateur sans notifications */ }
  }
  if (WEBHOOK.test(c.discord || "")) discord(c.discord, `🦈 **${title}**\n${body}\n<https://skanr-tcg.github.io/pc/#ventes>`).catch(() => {});
}

/** relit la relève ; à la toute première lecture, les commandes présentes sont juste mémorisées (pas d'alerte) */
async function check() {
  const rel = await fetchReleve(true); if (!rel?.at || rel.at === lastAt) return;
  lastAt = rel.at;
  const list = orders(rel); if (!list.length) return;
  let seen = null; try { seen = JSON.parse(localStorage.getItem(SEEN) || "null"); } catch { seen = null; }
  const fresh = seen ? list.filter((o) => !seen.includes(o.id)) : [];
  localStorage.setItem(SEEN, JSON.stringify([...new Set([...(seen || []), ...list.map((o) => o.id)])].slice(-MAX_SEEN)));
  if (fresh.length) { await notify(fresh); autoApply(true); }   // ventes sûres notées dans la collection, comme d'habitude
}
export function startAlerts() { check(); setInterval(check, 60000); addEventListener("hashchange", () => { if (location.hash.startsWith("#ventes")) clearUnread(); }); }

/* ---------- Réglages ---------- */
export function renderAlertes() {
  const c = cfg(), perm = "Notification" in window ? Notification.permission : "absent";
  $("rgAlert").innerHTML = `<div class="alrt">
    <label class="chk2"><input type="checkbox" id="alNotif"${c.notif && perm === "granted" ? " checked" : ""}${perm === "absent" ? " disabled" : ""}> Notification de l'ordinateur</label>
    <small class="faint">${perm === "denied" ? "Refusées par le navigateur : autorise-les dans le cadenas à gauche de l'adresse, puis recoche." : perm === "absent" ? "Ce navigateur ne gère pas les notifications." : "Une petite fenêtre en bas de l'écran, même si l'onglet SkanR est caché."}</small>
    <div class="fld"><label>Webhook Discord <small class="faint">(facultatif : Paramètres du salon › Intégrations › Webhooks › Copier l'URL)</small></label>
      <div class="ctl"><input class="in2" id="alDiscord" style="flex:1" placeholder="https://discord.com/api/webhooks/…" value="${esc(c.discord || "")}" spellcheck="false">
      <button class="btn ghost sm" id="alSave">Enregistrer</button><button class="btn ghost sm" id="alTest">Envoyer un test</button></div></div>
    <small class="faint">Le webhook reste dans ce navigateur. Message envoyé : nombre de cartes, total et noms des cartes, jamais l'acheteur.</small></div>`;
}
export function mountAlertes() {
  $("rgAlert").addEventListener("change", async (e) => {
    if (e.target.id !== "alNotif") return;
    const c = cfg();
    if (e.target.checked && Notification.permission !== "granted") { const p = await Notification.requestPermission(); if (p !== "granted") { toast("Notifications refusées par le navigateur"); renderAlertes(); return; } }
    c.notif = e.target.checked; saveCfg(c); renderAlertes(); toast(c.notif ? "Notifications activées" : "Notifications coupées");
  });
  $("rgAlert").addEventListener("click", async (e) => {
    if (e.target.id === "alSave" || e.target.id === "alTest") {
      const url = $("alDiscord").value.trim(), c = cfg();
      if (url && !WEBHOOK.test(url)) { toast("Ce n'est pas une adresse de webhook Discord (https://discord.com/api/webhooks/…)"); return; }
      c.discord = url; saveCfg(c);
      if (e.target.id === "alSave") { toast(url ? "Webhook Discord enregistré" : "Webhook Discord retiré"); return; }
      const demo = [{ id: "test", n: 2, total: 7.5, names: ["Ash Blossom & Joyous Spring", "Maxx \"C\""] }], { title, body } = resume(demo);
      if (c.notif && Notification.permission === "granted") new Notification("Test : " + title, { body, icon: "../icons/icon-192.png" });
      if (url) { await discord(url, `🦈 **Test SkanR : ${title}**\n${body}`).catch(() => {}); toast("Test envoyé : regarde ton salon Discord"); }
      else if (!c.notif) toast("Coche la notification ou ajoute un webhook Discord pour tester");
    }
  });
}
