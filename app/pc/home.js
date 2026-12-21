import { _t, LOCALE } from "../i18n/i18n.js?v=1";
/* SkanR sur ordinateur — Accueil : valeur de la collection (et son évolution, notée à chaque visite),
   par jeu, ce qu'il reste à faire, cotes du jour de tes cartes (moyenne d'hier contre moyenne 7 jours),
   statuts de vente et activité récente. Tout vient des données déjà chargées (store.js). */
import { $, esc, eur, S, ST, imgTag, rarIcon, foilIcon, cote, GAMES, toast, nameIn, sb } from "./store.js";
import { priceRow, onCardmarket } from "../core/games.js";
import { cmIdOf } from "../core/csv.js";
import { doneSessions, showIssue, openSessions, ISSUES } from "./collection.js";
import { fetchReleve, analyse, askExtension, autoApply, PAID_URL, extensionFound } from "./releve.js";

/** bandeau en haut à droite : l'extension SkanR pour Cardmarket (page d'installation guidée, publique) */
const extBanner = () => extensionFound()
  ? `<a class="extban on" href="extension.html" title="${_t("pc.guideDeExtensionSkanr")}"><img src="../icons/icon-192.png" alt=""><span>${_t("pc.extensionSkanrInstalleeVoirLe")}</span></a>`
  : `<a class="extban" href="extension.html"><img src="../icons/icon-192.png" alt=""><span>${_t("pc.extensionSkanrPourCardmarketInstaller")}</span></a>`;

/** à côté : relier son IA à SkanR (guide et exemples, page publique) */
const iaBanner = () => `<a class="extban" href="ia.html" title="${_t("pc.iaConnecterAide")}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5h16v11h-9l-5 4v-4H4z"/><path d="M12 7.5l.9 2.1 2.1.9-2.1.9-.9 2.1-.9-2.1-2.1-.9 2.1-.9z"/></svg><span><b>${_t("pc.iaConnecter")}</b><small>Claude, ChatGPT</small></span></a>`;

const ICON = { ygo: "yugioh.png", op: "onepiece.png", rb: "riftbound.svg", nm: "mythos.png", pk: "pokemon.png", pj: "pokemon-jp.png", mg: "magic.svg" };
let moveTab = "up";

/* une valeur par jour, gardée dans ce navigateur : la courbe se construit au fil des visites */
function history(total) {
  const h = JSON.parse(localStorage.getItem("pc-value") || "{}"), d = new Date().toISOString().slice(0, 10);
  if (total > 0) { h[d] = Math.round(total * 100) / 100; localStorage.setItem("pc-value", JSON.stringify(h)); }
  return Object.entries(h).sort((a, b) => a[0].localeCompare(b[0])).slice(-90);
}
function chart(pts) {
  if (pts.length < 2) return `<p class="faint" style="font-size:12.5px;margin:6px 0 0">${_t("pc.laCourbeSeDessineAu")}</p>`;
  const W = 600, H = 160, vs = pts.map((p) => p[1]), lo = Math.min(...vs) * 0.98, hi = Math.max(...vs) * 1.02 || 1;
  const x = (i) => (i / (pts.length - 1)) * W, y = (v) => H - ((v - lo) / (hi - lo || 1)) * H;
  const line = pts.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(p[1]).toFixed(1)}`).join("");
  return `<svg class="chart" viewBox="0 0 ${W} ${H + 18}" preserveAspectRatio="none" style="height:180px"><defs><linearGradient id="ga" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="var(--o)" stop-opacity=".25"/><stop offset="1" stop-color="var(--o)" stop-opacity="0"/></linearGradient></defs>
    <path class="area" d="${line}L${W},${H}L0,${H}Z"/><path class="line" d="${line}"/>
    <g class="xl"><text x="0" y="${H + 14}">${new Date(pts[0][0]).toLocaleDateString(LOCALE, { day: "numeric", month: "short" })}</text><text x="${W}" y="${H + 14}" text-anchor="end">${new Date(pts[pts.length - 1][0]).toLocaleDateString(LOCALE, { day: "numeric", month: "short" })}</text></g></svg>`;
}

function movers(items) {
  const by = new Map();
  for (const it of items) { if (it.status === "vendu") continue; const id = cmIdOf(it); if (!id || by.has(id)) continue; const r = priceRow(id); if (!r) continue;
    const [, , avg7, avg1] = r; if (!(avg7 >= 1) || avg1 == null) continue; by.set(id, { it, avg7, avg1, pct: (avg1 - avg7) / avg7 * 100 }); }
  const l = [...by.values()].filter((m) => Math.abs(m.pct) >= 5);
  return { up: l.filter((m) => m.pct > 0).sort((a, b) => b.pct - a.pct).slice(0, 7), dn: l.filter((m) => m.pct < 0).sort((a, b) => a.pct - b.pct).slice(0, 7) };
}
const mvRow = (m) => `<div class="mv" data-open-id="${esc(m.it.id)}">${imgTag(m.it, "")}<div class="nm"><b title="${esc(m.it.name)}">${esc(m.it.name)}</b><small>${esc(m.it.code || m.it.card_key)} ${rarIcon(m.it.rarity, m.it.game)}${foilIcon(m.it)}</small></div>
  <div class="ch"><b>${eur(m.avg1)}</b><span class="${m.pct > 0 ? "up" : "dn"}">${m.pct > 0 ? "▲ +" : "▼ "}${Math.round(m.pct)} %</span></div></div>`;

/* ---- actions rapides : ce qu'on fait le plus souvent, en un clic depuis l'Accueil ---- */
let shipN = null, relBusy = false;
const ICONS = {
  rel: '<path d="M21 12a9 9 0 1 1-3-6.7"/><path d="M21 4v5h-5"/>', ship: '<path d="M3 7h13v10H3z"/><path d="M16 10h4l1 3v4h-5"/><circle cx="7" cy="18" r="1.6"/><circle cx="18" cy="18" r="1.6"/>',
  stock: '<path d="M4 7l8-4 8 4v10l-8 4-8-4z"/><path d="M4 7l8 4 8-4M12 11v10"/>', sess: '<rect x="6" y="2" width="12" height="20" rx="2"/><path d="M10 6h4M9 11h6M9 15h6"/>',
  fix: '<path d="M14.7 6.3a4 4 0 0 0-5.4 5.4L3 18l3 3 6.3-6.3a4 4 0 0 0 5.4-5.4l-2.6 2.6-2.4-.6-.6-2.4z"/>', imp: '<path d="M12 16V4M7 9l5-5 5 5"/><path d="M4 14v5a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-5"/>' };
function quick(sessLeft) {
  const fix = S.items.filter((i) => ISSUES.noid.test(i)).length;
  const b = (k, label, sub, n, attrs) => `<${attrs.href ? "a" : "button"} class="qa${n ? " hot" : ""}" ${attrs.href ? `href="${attrs.href}"` : ""} ${attrs.data || ""}${attrs.dis ? " disabled" : ""}>
      <svg viewBox="0 0 24 24">${ICONS[k]}</svg><span><b>${label}${n != null ? ` <em>${n}</em>` : ""}</b><small>${sub}</small></span></${attrs.href ? "a" : "button"}>`;
  return `<div class="box qbox"><h3>${_t("pc.actionsRapides")}</h3><div class="qgrid">
    ${b("rel", relBusy ? _t("pc.releveEnCours") : _t("pc.releverMaintenant"), _t("pc.ouvreCardmarketExtensionReleveTes"), null, { data: 'data-qa="rel"', dis: relBusy })}
    ${b("ship", _t("pc.expedier2"), shipN == null ? _t("pc.lectureDeLaReleve") : shipN ? _t("pc.commandesPayeesAvecEmplacementDes") : _t("pc.aucuneCommandeEnAttente"), shipN || null, { href: "#ventes" })}
    ${b("stock", _t("pc.mettreJourMonStock"), _t("pc.exportDeStockCardmarketIl"), null, { href: "#io/import?mode=stock" })}
    ${b("sess", _t("pc.rangerLesSessions"), sessLeft ? _t("pc.scanneesSurLeTelephonePas") : _t("pc.toutEstRange"), sessLeft || null, { data: sessLeft ? 'data-qa="sess"' : "", dis: !sessLeft })}
    ${b("fix", _t("pc.corriger2"), fix ? _t("pc.cartesSansIdentifiantCardmarket2") : _t("pc.rienCorriger"), fix || null, fix ? { href: "#collection?issue=noid&view=table" } : { dis: true })}
    ${b("imp", _t("pc.importerUnCsv"), _t("pc.dansLaCollectionSansToucher"), null, { href: "#io/import" })}
  </div></div>`;
}
/* nombre de commandes à expédier, d'après la dernière relève (programme local) */
async function loadShipCount(force) {
  const rel = await fetchReleve(force); const n = rel?.at ? analyse(rel).orders.size : 0;
  if (n !== shipN) { shipN = n; if (!$("view-home").hidden) renderHome(); }
}
async function relever() {
  relBusy = true; renderHome();
  const r = await askExtension().catch(() => null);
  relBusy = false;
  if (!r || r.ouvrir) { toast(r?.ouvrir ? _t("pc.laReleveSeFaitDepuis") : _t("pc.extensionSkanrInjoignableDepuisLe")); window.open(PAID_URL + "#skanr-releve", "_blank", "noopener"); renderHome(); return; }
  toast(r.ok ? _t("pc.releve", esc(r.message)) : _t("pc.releveArretee", esc(r.message)));
  await new Promise((x) => setTimeout(x, 600)); await autoApply(true); shipN = null; await loadShipCount(true);
}

/* ---- tableau de bord personnalisable : des blocs (widgets) posés sur une grille de 6 colonnes ----
   Chaque bloc a des tailles permises (S = 1/3, M = 1/2, L = 2/3, Pleine = toute la largeur). Les blocs se rangent par
   rangées dans l'ordre choisi ; une rangée incomplète est toujours remplie (le dernier bloc s'élargit), donc pas de trou
   ni de bloc qui saute ailleurs. « Personnaliser » : glisser par la poignée, taille, retirer, ajouter depuis la liste.
   Disposition enregistrée sur le compte (données du compte Supabase, user_metadata.pc_dash : rien à créer côté serveur),
   avec une copie dans ce navigateur (pc-home-layout) pour s'afficher tout de suite. */
const SPAN = { s: 2, m: 3, l: 4, f: 6 }, SIZE_TXT = { s: "S", m: "M", l: "L", f: _t("pc.pleine") };
const LAYOUT_KEY = "pc-home-layout";
let editing = false, drag = null;

const box = (title, body, cls = "") => `<div class="box${cls ? " " + cls : ""}"><h3>${title}</h3>${body}</div>`;
const W = {
  quick: { t: _t("pc.actionsRapides"), d: _t("pc.releveCommandesExpedierStockSessions"), sizes: ["f"], r: (c) => quick(c.left.length) },
  value: { t: _t("pc.valeurDeMesCollections"), d: _t("pc.valeurDuJourEtSa"), sizes: ["l", "f", "m"],
    r: (c) => box(_t("pc.valeurDeMesCollectionsTous"), `
      <div class="hero"><span class="v">${eur(c.total)}</span>${c.prev != null ? `<span class="d ${c.total >= c.prev ? "" : "dn"}">${_t("pc.depuisLe", c.total >= c.prev ? "▲ +" : "▼ ", eur(Math.abs(c.total - c.prev)), new Date(c.pts[c.pts.length - 2][0]).toLocaleDateString(LOCALE, { day: "numeric", month: "short" }))}</span>` : ""}<span class="faint" style="margin-left:auto;font-size:13px">${_t("pc.cartesLignes", c.cards.toLocaleString(LOCALE), c.items.length.toLocaleString(LOCALE))}</span></div>
      <div class="chartw">${chart(c.pts)}</div>`, "hot") },
  games: { t: _t("pc.parJeu"), d: _t("pc.valeurEtNombreDeCartes"), sizes: ["s", "m", "l"],
    r: (c) => box(_t("pc.parJeu"), `<div class="bars">${c.games.map(({ g, v, n }) => `<a class="brow" href="#collection?game=${g}" title="${_t("pc.voirMesCartes2", esc(GAMES[g]?.name || g))}"><span class="gname"><img src="../icons/games/${ICON[g] || "yugioh.png"}" alt="">${esc(GAMES[g]?.name || g)}</span>
        <span class="track"><b style="width:${c.total ? Math.max(1, v / c.games[0].v * 100) : 0}%"></b></span><span class="val">${eur(v)}</span><small>${_t("pc.nCartePl", n.toLocaleString(LOCALE))} · ${c.total ? Math.round(v / c.total * 100) : 0} %</small></a>`).join("") || '<p class="faint">' + _t("pc.aucuneCarte2") + '</p>'}</div>`) },
  todo: { t: _t("pc.faire"), d: _t("pc.sessionsRangerCartesSansPrix"), sizes: ["s", "m"],
    r: (c) => box(_t("pc.faire"), `<ul class="todo">${c.todo.map(([n, b, s, href, lab]) => `<li class="${n ? "" : "okk"}"><span class="n">${n ? n.toLocaleString(LOCALE) : "✓"}</span><span><b>${b}</b><small>${esc(s)}</small></span>${n && href ? (href.startsWith("issue:") ? `<a href="#collection" data-issue="${href.slice(6)}">${lab} ›</a>` : `<a href="${href}">${lab} ›</a>`) : "<span></span>"}</li>`).join("")}</ul>`, "hot") },
  movers: { t: _t("pc.cotesDuJour"), d: _t("pc.tesCartesQuiMontentOu"), sizes: ["s", "m"],
    r: (c) => box(`${_t("pc.cotesDuJour")} <span class="minitabs" id="mvTabs"><button data-mv="up" class="${moveTab === "up" ? "on" : ""}">${_t("pc.hausses")}</button><button data-mv="dn" class="${moveTab === "dn" ? "on" : ""}">${_t("pc.baisses")}</button></span>`,
      `<div id="mvList">${(c.mv[moveTab].map(mvRow).join("")) || '<p class="faint" style="font-size:12.5px">' + _t("pc.aucunEcartDePlusDe") + '</p>'}</div>
      <p class="faint" style="font-size:11.5px;margin:8px 0 0">${_t("pc.prixMoyenHierCompareLa")}</p>`) },
  top: { t: _t("pc.mesCartesLesPlusCheres"), d: _t("pc.les7CartesDeTa"), sizes: ["s", "m"],
    r: (c) => box(_t("pc.mesCartesLesPlusCheres"), c.top.map((it) => `<div class="mv" data-open-id="${esc(it.id)}">${imgTag(it, "")}<div class="nm"><b title="${esc(nameIn(it))}">${esc(nameIn(it))}</b><small>${esc(it.code || it.card_key)} ${rarIcon(it.rarity, it.game)}${foilIcon(it)}${it.qty > 1 ? " · ×" + it.qty : ""}</small></div><div class="ch"><b>${eur(cote(it))}</b></div></div>`).join("")) },
  status: { t: _t("pc.statuts"), d: _t("pc.nombreDeCartesParStatut"), sizes: ["m", "l", "f", "s"],
    r: (c) => box(`${_t("pc.statuts")} <a href="#collection">${_t("pc.voirLaCollection")}</a>`, `<div class="stt-grid">${c.st.map(([k, n]) => `<button class="stc" data-st="${k}"><b>${n.toLocaleString(LOCALE)}</b><span class="stt st-${k}">${ST[k]}</span></button>`).join("")}</div>`) },
  activity: { t: _t("pc.activiteRecente"), d: _t("pc.dernieresSessionsDeScanEt"), sizes: ["m", "s", "l"],
    r: (c) => box(_t("pc.activiteRecente"), c.acts.map((a) => `<a class="act" href="${a.href}"><span class="ic">${a.ic}</span><span><b>${esc(a.b)}</b><small>${esc(a.s)} · ${new Date(a.t).toLocaleString(LOCALE, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}</small></span></a>`).join("") || '<p class="faint">' + _t("pc.rienPourInstant") + '</p>') },
  // ---- blocs proposés (à ajouter depuis « Personnaliser ») ----
  ship: { t: _t("pc.commandesExpedier"), d: _t("pc.leNombreDeCommandesCardmarket"), sizes: ["s", "m"],
    r: () => box(`${_t("pc.commandesExpedier")} <a href="#ventes">${_t("pc.preparer")}</a>`, `<div class="bign"><b>${shipN == null ? "…" : shipN}</b><span>${shipN == null ? _t("pc.lectureDeLaReleve") : shipN ? _t("pc.commandePayeeAvecEmplacementDes", shipN > 1 ? "s" : "", shipN > 1 ? "s" : "") : _t("pc.aucuneCommandeEnAttente")}</span></div>`) },
  sales: { t: _t("pc.ventesDuMois2"), d: _t("pc.ceQueTuAsVendu"), sizes: ["s", "m"],
    r: (c) => box(_t("pc.ventesDuMois", new Date().toLocaleDateString(LOCALE, { month: "long" })), `<div class="bign"><b>${eur(c.sales.sum)}</b><span>${_t("pc.carteVendue", c.sales.n.toLocaleString(LOCALE), c.sales.n > 1 ? "s" : "", c.sales.n > 1 ? "s" : "")}</span></div>
      <div class="kvl">${Object.entries(c.sales.by).map(([k, v]) => `<div><span>${esc(PF_NAME[k] || k)}</span><b>${eur(v.sum)}</b><small>${v.n}</small></div>`).join("") || '<p class="faint" style="font-size:12.5px;margin:0">' + _t("pc.aucuneVenteEnregistreeCeMois") + '</p>'}</div>`) },
  forsale: { t: _t("pc.enVente"), d: _t("pc.cartesVendreEtEnVente"), sizes: ["s", "m"],
    r: (c) => box(`${_t("pc.enVente")} <a href="#collection?tab=sale">${_t("pc.voir")}</a>`, `<div class="kvl">${c.forsale.map(([k, n, v]) => `<div><span class="stt st-${k}">${ST[k]}</span><b>${eur(v)}</b><small>${n.toLocaleString(LOCALE)}</small></div>`).join("")}</div>`) },
  recent: { t: _t("pc.dernieresCartesAjoutees"), d: _t("pc.les7DernieresCartesEntrees"), sizes: ["s", "m"],
    r: (c) => box(_t("pc.dernieresCartesAjoutees"), c.recent.map((it) => `<div class="mv" data-open-id="${esc(it.id)}">${imgTag(it, "")}<div class="nm"><b title="${esc(nameIn(it))}">${esc(nameIn(it))}</b><small>${esc(it.code || it.card_key)} ${rarIcon(it.rarity, it.game)}${foilIcon(it)} · ${new Date(it.created_at).toLocaleDateString(LOCALE, { day: "numeric", month: "short" })}</small></div><div class="ch"><b>${eur(cote(it))}</b></div></div>`).join("") || '<p class="faint">' + _t("pc.rienPourInstant") + '</p>') },
};
const DEFAULT = { order: ["quick", "value", "games", "todo", "movers", "top", "status", "activity"], size: {} };
const PF_NAME = { cm: "Cardmarket", ebay: "eBay", vinted: "Vinted", autre: _t("pc.autre") };
function loadLayout() {
  const clean = (l) => (l?.order ? { order: l.order.filter((id) => W[id]), size: l.size || {} } : null);
  // le compte d'abord (même disposition sur tous les ordinateurs), sinon la copie de ce navigateur
  const acc = clean(S.user?.user_metadata?.pc_dash);
  if (acc) return acc;
  try { const l = clean(JSON.parse(localStorage.getItem(LAYOUT_KEY) || "null")); if (l) return l; } catch {}
  return structuredClone(DEFAULT);
}
let saveTimer = 0;
function saveLayout(l) {
  localStorage.setItem(LAYOUT_KEY, JSON.stringify(l));
  if (S.user) S.user = { ...S.user, user_metadata: { ...(S.user.user_metadata || {}), pc_dash: l } };
  // sur le compte : une seule écriture après une série de changements (glisser, tailles…)
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => sb.auth.updateUser({ data: { pc_dash: l } }).then(({ error }) => { if (error) throw error; })
    .catch((e) => { console.warn(e); toast(_t("pc.dispositionGardeeSurCetOrdinateur")); }), 800);
}
function resetLayout() {
  localStorage.removeItem(LAYOUT_KEY);
  if (S.user) S.user = { ...S.user, user_metadata: { ...(S.user.user_metadata || {}), pc_dash: null } };
  clearTimeout(saveTimer);
  sb.auth.updateUser({ data: { pc_dash: null } }).catch((e) => console.warn(e));
}
const sizeOf = (L, id) => (W[id].sizes.includes(L.size[id]) ? L.size[id] : W[id].sizes[0]);
/** largeur de chaque bloc : rangées remplies dans l'ordre ; une rangée incomplète s'étire (la place restante est partagée) */
function spans(L) {
  const out = {}; let row = [], used = 0;
  // place restante d'une rangée : partagée entre ses blocs (un par un, en partant du dernier), pour garder des largeurs égales
  const close = () => { for (let k = 0; row.length && used < 6; k++, used++) out[row[row.length - 1 - (k % row.length)]]++; row = []; used = 0; };
  for (const id of L.order) {
    const s = SPAN[sizeOf(L, id)];
    if (used + s > 6) close();
    out[id] = s; row.push(id); used += s;
    if (used === 6) close();
  }
  close();
  return out;
}
const HANDLE = '<svg viewBox="0 0 24 24"><circle cx="9" cy="6" r="1.6"/><circle cx="15" cy="6" r="1.6"/><circle cx="9" cy="12" r="1.6"/><circle cx="15" cy="12" r="1.6"/><circle cx="9" cy="18" r="1.6"/><circle cx="15" cy="18" r="1.6"/></svg>';
function dashHtml(ctx) {
  const L = loadLayout(), sp = spans(L);
  const cells = L.order.map((id) => `<section class="w" data-w="${id}" style="grid-column:span ${sp[id]}">
      ${editing ? `<div class="w-bar"><span class="w-grip" data-grip title="${_t("pc.glisserPourDeplacer")}">${HANDLE}</span><b>${esc(W[id].t)}</b>
        ${W[id].sizes.length > 1 ? `<button class="w-size" data-wsize="${id}" title="${_t("pc.changerLaTaille")}">${SIZE_TXT[sizeOf(L, id)]}</button>` : ""}
        <button class="w-del" data-wdel="${id}" title="${_t("pc.retirerCeBloc")}" aria-label="${_t("pc.retirer")}">✕</button></div>` : ""}
      <div class="w-in">${W[id].r(ctx)}</div></section>`).join("");
  const hidden = Object.keys(W).filter((id) => !L.order.includes(id));
  const add = editing ? `<section class="w w-add" style="grid-column:span 6"><div class="w-addh">${_t("pc.ajouterUnBloc", hidden.length ? _t("pc.toucheUnBlocPourAjouter") : _t("pc.tousLesBlocsSontDeja"))}</div>
      <div class="w-cat">${hidden.map((id) => `<button class="w-pick" data-wadd="${id}"><b>${esc(W[id].t)}</b><small>${esc(W[id].d)}</small><span>${_t("pc.ajouter")}</span></button>`).join("")}</div></section>` : "";
  return `<div class="dash${editing ? " edit" : ""}" id="dash">${cells}${add}</div>`;
}

export function renderHome() {
  if (drag) return;
  const items = S.items.filter((i) => i.status !== "vendu"), cards = items.reduce((a, i) => a + i.qty, 0);
  const val = (l) => l.reduce((a, i) => a + (cote(i) ?? 0) * i.qty, 0), total = val(items);
  const games = [...new Set(items.map((i) => i.game))].map((g) => { const l = items.filter((i) => i.game === g); return { g, v: val(l), n: l.reduce((a, i) => a + i.qty, 0) }; }).sort((a, b) => b.v - a.v);
  const pts = history(total), prev = pts.length > 1 ? pts[pts.length - 2][1] : null;
  const done = doneSessions(), left = S.sessions.filter((s) => !done.has(s.id));
  const noPrice = items.filter((i) => i.status === "avendre" && i.price == null && cote(i) == null).length;
  const noId = items.filter((i) => onCardmarket(i.game) && !cmIdOf(i)).length, noCond = items.filter((i) => !i.condition).length;
  const st = Object.keys(ST).map((k) => [k, S.items.filter((i) => i.status === k).reduce((a, i) => a + i.qty, 0)]);
  const mv = movers(items), top = [...items].sort((a, b) => (cote(b) ?? 0) - (cote(a) ?? 0)).slice(0, 7);
  const imports = new Map(); for (const i of S.items) if (i.source?.startsWith("import:")) { const h = imports.get(i.source) || { file: i.extra?.file || _t("pc.import2"), t: i.created_at, n: 0 }; h.n += i.qty; imports.set(i.source, h); }
  const acts = [...S.sessions.slice(0, 6).map((s) => ({ t: s.updated_at, ic: "📱", b: _t("pc.sessionDeScan") + (s.name || ""), s: done.has(s.id) ? _t("pc.rangeeDansLaCollection") : _t("pc.pasEncoreRangee"), href: "#sessions" })),
    ...[...imports].map(([src, h]) => ({ t: h.t, ic: "⬆", b: _t("pc.import") + h.file, s: `${_t("pc.nCartePl", h.n)}`, href: "#collection?src=" + encodeURIComponent(src) }))].sort((a, b) => b.t.localeCompare(a.t)).slice(0, 7);
  const todo = [
    [left.length, _t("pc.sessionsDuTelephoneRanger"), left.length ? left.slice(0, 2).map((s) => s.name).join(", ") + (left.length > 2 ? "…" : "") : _t("pc.toutEstRange"), "#sessions", _t("pc.ranger")],
    [noPrice, _t("pc.cartesVendreSansPrixNi"), _t("pc.laRegleDePrixDe"), "issue:noprice", _t("pc.corriger2")],
    [noId, _t("pc.cartesSansIdentifiantCardmarket"), _t("pc.versionChoisirDansLaFiche"), "issue:noid", _t("pc.corriger2")],
    [noCond, _t("pc.cartesSansEtat"), _t("pc.exporteesEnNmSiRien"), "issue:nocond", _t("pc.corriger2")],
  ];
  // ventes du mois (par plateforme), cartes en vente, dernières cartes : pour les blocs proposés
  const m0 = new Date(); m0.setDate(1); m0.setHours(0, 0, 0, 0);
  const sales = { n: 0, sum: 0, by: {} };
  for (const i of S.items) if (i.status === "vendu" && i.sold_at && new Date(i.sold_at) >= m0) {
    const k = i.extra?.sold_on || "autre", v = (i.sold_price || 0) * i.qty; sales.n += i.qty; sales.sum += v;
    (sales.by[k] ??= { n: 0, sum: 0 }); sales.by[k].n += i.qty; sales.by[k].sum += v;
  }
  const forsale = ["avendre", "cm", "ebay", "vinted"].map((k) => { const l = S.items.filter((i) => i.status === k); return [k, l.reduce((a, i) => a + i.qty, 0), val(l)]; });
  const recent = [...items].sort((a, b) => String(b.created_at || "").localeCompare(String(a.created_at || ""))).slice(0, 7);
  const ctx = { items, cards, total, games, pts, prev, left, todo, st, mv, top, acts, sales, forsale, recent };
  const name = (S.user?.email || "").split("@")[0];
  $("homeBody").innerHTML = `
    <div class="head"><div><h1>${_t("pc.tableauDeBord")}</h1><div class="hello">${_t("pc.bonjour", esc(name), new Date().toLocaleDateString(LOCALE, { weekday: "long", day: "numeric", month: "long" }))}</div></div>
      <div class="acts" style="margin-left:auto;display:flex;gap:10px;align-items:center;flex-wrap:wrap">${extBanner()}${iaBanner()}
        ${editing ? `<button class="btn" data-dash="reset" title="${_t("pc.revenirAuxBlocsDeDepart")}">${_t("pc.parDefaut")}</button><button class="btn primary" data-dash="done">${_t("pc.terminer")}</button>`
          : `<button class="btn" data-dash="edit" title="${_t("pc.deplacerRetirerOuAjouterDes")}">${_t("pc.personnaliser")}</button>`}
        <a class="btn export" href="#io/export" style="text-decoration:none">${_t("pc.exporterCsvCardmarket")}</a></div></div>
    ${dashHtml(ctx)}`;
}

/* ---- glisser un bloc par sa poignée : les autres se rangent en douceur (animation de leur ancienne à leur nouvelle place) ---- */
function flipTo(order) {
  const dash = $("dash"), secs = [...dash.querySelectorAll(".w[data-w]")], before = new Map(secs.map((x) => [x, x.getBoundingClientRect()]));
  const L = loadLayout(); L.order = order; saveLayout(L);
  const sp = spans(L), add = dash.querySelector(".w-add");
  for (const id of order) { const x = dash.querySelector(`.w[data-w="${id}"]`); x.style.gridColumn = `span ${sp[id]}`; dash.insertBefore(x, add); }
  for (const x of secs) {
    if (x.classList.contains("w-drag")) continue;
    const a = before.get(x), b = x.getBoundingClientRect(), dx = a.left - b.left, dy = a.top - b.top;
    if (!dx && !dy) continue;
    x.style.transition = "none"; x.style.transform = `translate(${dx}px,${dy}px)`;
    requestAnimationFrame(() => { x.style.transition = "transform .22s ease"; x.style.transform = ""; });
  }
}
function dragStart(e, sec) {
  e.preventDefault();
  const r = sec.getBoundingClientRect(), ghost = sec.cloneNode(true);
  ghost.classList.add("w-ghost");
  Object.assign(ghost.style, { position: "fixed", left: r.left + "px", top: r.top + "px", width: r.width + "px", height: Math.min(r.height, 180) + "px", zIndex: 60, pointerEvents: "none", margin: 0 });
  document.body.appendChild(ghost); sec.classList.add("w-drag");
  drag = { id: sec.dataset.w, ghost, dx: e.clientX - r.left, dy: e.clientY - r.top, key: "" };
}
function dragMove(e) {
  if (!drag) return;
  drag.ghost.style.left = e.clientX - drag.dx + "px"; drag.ghost.style.top = e.clientY - drag.dy + "px";
  const t = document.elementFromPoint(e.clientX, e.clientY)?.closest(".dash .w[data-w]");
  if (!t || t.dataset.w === drag.id) return;
  const r = t.getBoundingClientRect(), before = e.clientX < r.left + r.width / 2, key = t.dataset.w + (before ? "<" : ">");
  if (key === drag.key) return;
  drag.key = key;
  const order = loadLayout().order.filter((id) => id !== drag.id);
  order.splice(order.indexOf(t.dataset.w) + (before ? 0 : 1), 0, drag.id);
  flipTo(order);
}
function dragEnd() {
  if (!drag) return;
  drag.ghost.remove(); $("dash")?.querySelector(".w-drag")?.classList.remove("w-drag"); drag = null;
}
addEventListener("pointermove", dragMove);
addEventListener("pointerup", dragEnd);
addEventListener("pointercancel", dragEnd);

export function mountHome() {
  $("homeBody").addEventListener("pointerdown", (e) => { const g = editing && e.target.closest("[data-grip]"); if (g) dragStart(e, g.closest(".w")); });
  $("homeBody").addEventListener("click", (e) => {
    const d = e.target.closest("[data-dash]")?.dataset.dash;
    if (d) { if (d === "edit") editing = true; if (d === "done") editing = false; if (d === "reset") { resetLayout(); toast(_t("pc.tableauDeBordRemisPar")); } renderHome(); return; }
    const L = loadLayout();
    const sz = e.target.closest("[data-wsize]")?.dataset.wsize;
    if (sz) { const ss = W[sz].sizes, cur = sizeOf(L, sz); L.size[sz] = ss[(ss.indexOf(cur) + 1) % ss.length]; saveLayout(L); renderHome(); return; }
    const del = e.target.closest("[data-wdel]")?.dataset.wdel;
    if (del) { L.order = L.order.filter((id) => id !== del); saveLayout(L); renderHome(); return; }
    const add = e.target.closest("[data-wadd]")?.dataset.wadd;
    if (add) { L.order.push(add); saveLayout(L); renderHome(); toast(_t("pc.ajouteLaFin", W[add].t)); return; }
    if (editing) return;   // en mode Personnaliser, le contenu des blocs ne réagit pas
    const q = e.target.closest("[data-qa]"); if (q) { if (q.dataset.qa === "rel") relever(); if (q.dataset.qa === "sess") openSessions(); return; }
    const is = e.target.closest("[data-issue]"); if (is) { e.preventDefault(); showIssue(is.dataset.issue); return; }
    const t = e.target.closest("[data-mv]"); if (t) { moveTab = t.dataset.mv; renderHome(); return; }
    const s = e.target.closest("[data-st]"); if (s) { location.hash = "#collection?tab=" + (["cm", "ebay", "vinted"].includes(s.dataset.st) ? "sale" : s.dataset.st); return; }
    const o = e.target.closest("[data-open-id]"); if (o) { location.hash = "#collection"; setTimeout(() => document.dispatchEvent(new CustomEvent("pc-open", { detail: o.dataset.openId })), 50); }
  });
}

/** à l'ouverture de l'Accueil : la page, puis le nombre de commandes à expédier */
export function openHome() { renderHome(); loadShipCount(); }
