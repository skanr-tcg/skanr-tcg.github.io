/* SkanR sur ordinateur — Accueil : valeur de la collection (et son évolution, notée à chaque visite),
   par jeu, ce qu'il reste à faire, cotes du jour de tes cartes (moyenne d'hier contre moyenne 7 jours),
   statuts de vente et activité récente. Tout vient des données déjà chargées (store.js). */
import { $, esc, eur, S, ST, imgTag, rarIcon, cote, GAMES } from "./store.js";
import { priceRow, onCardmarket } from "../core/games.js";
import { cmIdOf } from "../core/csv.js";
import { doneSessions, showIssue } from "./collection.js";

const ICON = { ygo: "yugioh.png", op: "onepiece.png", rb: "riftbound.svg", nm: "mythos.png", pk: "pokemon.png", mg: "magic.svg" };
let moveTab = "up";

/* une valeur par jour, gardée dans ce navigateur : la courbe se construit au fil des visites */
function history(total) {
  const h = JSON.parse(localStorage.getItem("pc-value") || "{}"), d = new Date().toISOString().slice(0, 10);
  if (total > 0) { h[d] = Math.round(total * 100) / 100; localStorage.setItem("pc-value", JSON.stringify(h)); }
  return Object.entries(h).sort((a, b) => a[0].localeCompare(b[0])).slice(-90);
}
function chart(pts) {
  if (pts.length < 2) return `<p class="faint" style="font-size:12.5px;margin:6px 0 0">La courbe se dessine au fil des jours : la valeur est notée à chaque visite de cette page.</p>`;
  const W = 600, H = 160, vs = pts.map((p) => p[1]), lo = Math.min(...vs) * 0.98, hi = Math.max(...vs) * 1.02 || 1;
  const x = (i) => (i / (pts.length - 1)) * W, y = (v) => H - ((v - lo) / (hi - lo || 1)) * H;
  const line = pts.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(p[1]).toFixed(1)}`).join("");
  return `<svg class="chart" viewBox="0 0 ${W} ${H + 18}" preserveAspectRatio="none" style="height:180px"><defs><linearGradient id="ga" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="var(--o)" stop-opacity=".25"/><stop offset="1" stop-color="var(--o)" stop-opacity="0"/></linearGradient></defs>
    <path class="area" d="${line}L${W},${H}L0,${H}Z"/><path class="line" d="${line}"/>
    <g class="xl"><text x="0" y="${H + 14}">${new Date(pts[0][0]).toLocaleDateString("fr-FR", { day: "numeric", month: "short" })}</text><text x="${W}" y="${H + 14}" text-anchor="end">${new Date(pts[pts.length - 1][0]).toLocaleDateString("fr-FR", { day: "numeric", month: "short" })}</text></g></svg>`;
}

function movers(items) {
  const by = new Map();
  for (const it of items) { if (it.status === "vendu") continue; const id = cmIdOf(it); if (!id || by.has(id)) continue; const r = priceRow(id); if (!r) continue;
    const [, , avg7, avg1] = r; if (!(avg7 >= 1) || avg1 == null) continue; by.set(id, { it, avg7, avg1, pct: (avg1 - avg7) / avg7 * 100 }); }
  const l = [...by.values()].filter((m) => Math.abs(m.pct) >= 5);
  return { up: l.filter((m) => m.pct > 0).sort((a, b) => b.pct - a.pct).slice(0, 7), dn: l.filter((m) => m.pct < 0).sort((a, b) => a.pct - b.pct).slice(0, 7) };
}
const mvRow = (m) => `<div class="mv" data-open-id="${esc(m.it.id)}">${imgTag(m.it, "")}<div class="nm"><b title="${esc(m.it.name)}">${esc(m.it.name)}</b><small>${esc(m.it.code || m.it.card_key)} ${rarIcon(m.it.rarity, m.it.game)}</small></div>
  <div class="ch"><b>${eur(m.avg1)}</b><span class="${m.pct > 0 ? "up" : "dn"}">${m.pct > 0 ? "▲ +" : "▼ "}${Math.round(m.pct)} %</span></div></div>`;

export function renderHome() {
  const items = S.items.filter((i) => i.status !== "vendu"), cards = items.reduce((a, i) => a + i.qty, 0);
  const val = (l) => l.reduce((a, i) => a + (cote(i) ?? 0) * i.qty, 0), total = val(items);
  const games = [...new Set(items.map((i) => i.game))].map((g) => { const l = items.filter((i) => i.game === g); return { g, v: val(l), n: l.reduce((a, i) => a + i.qty, 0) }; }).sort((a, b) => b.v - a.v);
  const pts = history(total), prev = pts.length > 1 ? pts[pts.length - 2][1] : null;
  const done = doneSessions(), left = S.sessions.filter((s) => !done.has(s.id));
  const noPrice = items.filter((i) => i.status === "avendre" && i.price == null && cote(i) == null).length;
  const noId = items.filter((i) => onCardmarket(i.game) && !cmIdOf(i)).length, noCond = items.filter((i) => !i.condition).length;
  const st = Object.keys(ST).map((k) => [k, S.items.filter((i) => i.status === k).reduce((a, i) => a + i.qty, 0)]);
  const mv = movers(items), top = [...items].sort((a, b) => (cote(b) ?? 0) - (cote(a) ?? 0)).slice(0, 7);
  const imports = new Map(); for (const i of S.items) if (i.source?.startsWith("import:")) { const h = imports.get(i.source) || { file: i.extra?.file || "Import", t: i.created_at, n: 0 }; h.n += i.qty; imports.set(i.source, h); }
  const acts = [...S.sessions.slice(0, 6).map((s) => ({ t: s.updated_at, ic: "📱", b: "Session de scan · " + (s.name || ""), s: done.has(s.id) ? "rangée dans la collection" : "pas encore rangée", href: "#sessions" })),
    ...[...imports].map(([src, h]) => ({ t: h.t, ic: "⬆", b: "Import · " + h.file, s: `${h.n} cartes`, href: "#collection?src=" + encodeURIComponent(src) }))].sort((a, b) => b.t.localeCompare(a.t)).slice(0, 7);
  const todo = [
    [left.length, "Sessions du téléphone à ranger", left.length ? left.slice(0, 2).map((s) => s.name).join(", ") + (left.length > 2 ? "…" : "") : "tout est rangé", "#sessions", "Ranger"],
    [noPrice, "Cartes à vendre sans prix ni cote", "la règle de prix de l'export ne peut pas les compléter", "issue:noprice", "Corriger"],
    [noId, "Cartes sans identifiant Cardmarket", "version à choisir dans la fiche, sinon refusées à l'import Cardmarket", "issue:noid", "Corriger"],
    [noCond, "Cartes sans état", "exportées en NM si rien n'est choisi", "issue:nocond", "Corriger"],
  ];
  const name = (S.user?.email || "").split("@")[0];
  $("homeBody").innerHTML = `
    <div class="head"><div><h1>Tableau de bord</h1><div class="hello">Bonjour ${esc(name)} · ${new Date().toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long" })}</div></div>
      <div class="acts" style="margin-left:auto;display:flex;gap:4px"><a class="btn primary" href="#sessions" style="text-decoration:none">Sessions de scan</a><a class="btn ghost" href="#io/import" style="text-decoration:none">Importer</a><a class="btn export" href="#io/export" style="text-decoration:none">Exporter CSV Cardmarket</a></div></div>
    <div class="g3">
      <div class="box hot"><h3>Valeur de mes collections <small>tous les jeux · cote Cardmarket du jour</small></h3>
        <div class="hero"><span class="v">${eur(total)}</span>${prev != null ? `<span class="d ${total >= prev ? "" : "dn"}">${total >= prev ? "▲ +" : "▼ "}${eur(Math.abs(total - prev))}<small>depuis le ${new Date(pts[pts.length - 2][0]).toLocaleDateString("fr-FR", { day: "numeric", month: "short" })}</small></span>` : ""}<span class="faint" style="margin-left:auto;font-size:13px">${cards.toLocaleString("fr-FR")} cartes · ${items.length.toLocaleString("fr-FR")} lignes</span></div>
        <div class="chartw">${chart(pts)}</div></div>
      <div class="box"><h3>Par jeu</h3><div class="bars">${games.map(({ g, v, n }) => `<a class="brow" href="#collection?game=${g}" title="Voir mes cartes ${esc(GAMES[g]?.name || g)}"><span class="gname"><img src="../icons/games/${ICON[g] || "yugioh.png"}" alt="">${esc(GAMES[g]?.name || g)}</span>
        <span class="track"><b style="width:${total ? Math.max(1, v / games[0].v * 100) : 0}%"></b></span><span class="val">${eur(v)}</span><small>${n.toLocaleString("fr-FR")} cartes · ${total ? Math.round(v / total * 100) : 0} %</small></a>`).join("") || '<p class="faint">Aucune carte</p>'}</div></div>
    </div>
    <div class="g3b">
      <div class="box hot"><h3>À faire</h3><ul class="todo">${todo.map(([n, b, s, href, lab]) => `<li class="${n ? "" : "okk"}"><span class="n">${n ? n.toLocaleString("fr-FR") : "✓"}</span><span><b>${b}</b><small>${esc(s)}</small></span>${n && href ? (href.startsWith("issue:") ? `<a href="#collection" data-issue="${href.slice(6)}">${lab} ›</a>` : `<a href="${href}">${lab} ›</a>`) : "<span></span>"}</li>`).join("")}</ul></div>
      <div class="box"><h3>Cotes du jour <span class="minitabs" id="mvTabs"><button data-mv="up" class="${moveTab === "up" ? "on" : ""}">Hausses</button><button data-mv="dn" class="${moveTab === "dn" ? "on" : ""}">Baisses</button></span></h3>
        <div id="mvList">${(mv[moveTab].map(mvRow).join("")) || '<p class="faint" style="font-size:12.5px">Aucun écart de plus de 5 % entre hier et la moyenne sur 7 jours.</p>'}</div>
        <p class="faint" style="font-size:11.5px;margin:8px 0 0">Prix moyen d'hier comparé à la moyenne sur 7 jours, cartes à plus de 1 €.</p></div>
      <div class="box"><h3>Mes cartes les plus chères</h3>${top.map((it) => `<div class="mv" data-open-id="${esc(it.id)}">${imgTag(it, "")}<div class="nm"><b title="${esc(it.name)}">${esc(it.name)}</b><small>${esc(it.code || it.card_key)} ${rarIcon(it.rarity, it.game)}${it.qty > 1 ? " · ×" + it.qty : ""}</small></div><div class="ch"><b>${eur(cote(it))}</b></div></div>`).join("")}</div>
    </div>
    <div class="g2">
      <div class="box"><h3>Statuts <a href="#collection">Voir la collection ›</a></h3><div class="stt-grid">${st.map(([k, n]) => `<button class="stc" data-st="${k}"><b>${n.toLocaleString("fr-FR")}</b><span class="stt st-${k}">${ST[k]}</span></button>`).join("")}</div></div>
      <div class="box"><h3>Activité récente</h3>${acts.map((a) => `<a class="act" href="${a.href}"><span class="ic">${a.ic}</span><span><b>${esc(a.b)}</b><small>${esc(a.s)} · ${new Date(a.t).toLocaleString("fr-FR", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}</small></span></a>`).join("") || '<p class="faint">Rien pour l\'instant.</p>'}</div>
    </div>`;
}

export function mountHome() {
  $("homeBody").addEventListener("click", (e) => {
    const is = e.target.closest("[data-issue]"); if (is) { e.preventDefault(); showIssue(is.dataset.issue); return; }
    const t = e.target.closest("[data-mv]"); if (t) { moveTab = t.dataset.mv; renderHome(); return; }
    const s = e.target.closest("[data-st]"); if (s) { location.hash = "#collection?tab=" + (["cm", "ebay", "vinted"].includes(s.dataset.st) ? "sale" : s.dataset.st); return; }
    const o = e.target.closest("[data-open-id]"); if (o) { location.hash = "#collection"; setTimeout(() => document.dispatchEvent(new CustomEvent("pc-open", { detail: o.dataset.openId })), 50); }
  });
}
