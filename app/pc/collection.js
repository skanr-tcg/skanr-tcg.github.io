/* SkanR sur ordinateur — page Collection : tableau, filtres, sélection et actions groupées, fiche carte,
   rangement des sessions de scan de l'appli (copiées, jamais modifiées). */
import { GAMES, onCardmarket, dataFor, candidatesFor, cmPrice, priceRow, cardImage, LANG_SHORT } from "../core/games.js";
import { CONDS, LANGS, cmIdOf } from "../core/csv.js";
import { binderPage, binderStats, isBinder, setBinder, setAllBinders, resetBinders, chosenBinders } from "./binders.js";
import { photosOf, photoStrip, fillPhotoStrip } from "./photos.js";
import { openShare, rowOf } from "./partage.js";
import { $, esc, eur, toast, S, ST, SALE, COND_N, condBadge, rarIcon, onChange, changed, patch, patchMany, insertRows, softDelete, version, cote, imgTag, cardOf, locName, loadAll, sb, ask } from "./store.js";

const F = { view: localStorage.getItem("pc-view") || "table", binderBy: localStorage.getItem("pc-binder") || "set", tab: "all", issue: "", src: "", game: "", q: "", com: "", sets: new Set(), rar: new Set(), cond: new Set(), lang: new Set(), loc: new Set(), min: "", max: "", sort: "add", page: 1, show: false };
const sel = new Set(); let drawerId = null;
const PER = 50, nat = new Intl.Collator("fr", { numeric: true });
/** petite icône appareil photo quand la carte a des photos envoyées depuis l'appli */
const camIco = (it) => { const n = photosOf(it.id).length; return n ? `<span class="camic" title="${n} photo${n > 1 ? "s" : ""} (fiche de la carte)"><svg viewBox="0 0 24 24"><rect x="3" y="6.5" width="18" height="13.5" rx="2"/><circle cx="12" cy="13.2" r="3.4"/><path d="M8.5 6.5 10 4h4l1.5 2.5"/></svg>${n > 1 ? n : ""}</span>` : ""; };
export const filters = F;
export const selection = () => S.items.filter((i) => sel.has(i.id));

/* ================= filtres ================= */
const inTab = (it, t) => t === "all" || (t === "sale" ? SALE.includes(it.status) : it.status === t);
/* cartes à corriger (alertes de l'export et de l'Accueil) : la collection filtrée sur elles, avec ce qu'il faut faire */
export const ISSUES = {
  noid: { label: "sans identifiant Cardmarket", test: (it) => it.status !== "vendu" && onCardmarket(it.game) && !cmIdOf(it),
    help: "Ouvre chaque carte et choisis sa <b>version</b> (rareté) dans la fiche : l'identifiant Cardmarket se remplit tout seul. Sans identifiant, Cardmarket refuse la ligne à l'import du CSV." },
  nocond: { label: "sans état", test: (it) => it.status !== "vendu" && !it.condition, help: "Choisis l'état dans la fiche, ou sélectionne-les toutes et utilise « État… » dans la barre du bas. Sinon elles partent en NM." },
  noprice: { label: "sans prix ni cote", test: (it) => it.status !== "vendu" && it.price == null && cote(it) == null, help: "Donne un prix dans la fiche (« Mon prix »), ou sélectionne-les et règle le prix dans le tableau." },
};
export function showIssue(kind, game = "") { location.hash = "#collection?" + new URLSearchParams({ issue: kind, view: "table", ...(game ? { game } : {}) }); }

/* ---- l'état de la collection dans l'adresse : #collection?tab=sale&game=pk&card=… (F5, Précédent, liens entre pages) ---- */
const LISTS = ["sets", "rar", "cond", "lang", "loc"], KEYS = ["tab", "issue", "src", "game", "q", "com", "min", "max", "sort", "view", "binderBy"];
const DEF = { tab: "all", sort: "add", view: "table", binderBy: "set" };
let pendingCard = null;
/** applique les filtres de l'adresse (sans paramètres : on garde les filtres en cours) */
export function fromQuery(qs) {
  if (!qs) return;
  const p = new URLSearchParams(qs);
  Object.assign(F, { tab: "all", issue: "", src: "", game: "", q: "", com: "", min: "", max: "", page: 1 }); LISTS.forEach((k) => (F[k] = new Set()));
  for (const [k, v] of p) { if (LISTS.includes(k)) F[k] = new Set(v.split("|")); else if (k === "page") F.page = +v || 1; else if (k === "card") pendingCard = v; else if (KEYS.includes(k)) F[k] = v; }
  if ($("q")) $("q").value = F.q;
}
function syncUrl() {
  if ($("view-collection").hidden) return;
  const p = new URLSearchParams();
  for (const k of KEYS) if (k === "view" || (k === "binderBy" ? F.view === "binder" : F[k] && F[k] !== (DEF[k] ?? ""))) p.set(k, F[k]);   // la vue toujours (sinon la dernière vue utilisée reviendrait)
  LISTS.forEach((k) => F[k].size && p.set(k, [...F[k]].join("|")));
  if (F.page > 1) p.set("page", F.page); if (drawerId) p.set("card", drawerId);
  const h = "#collection" + (p.size ? "?" + p : "");
  if (location.hash !== h) history.replaceState(null, "", h);
}
export function visible() {
  const q = F.q.trim().toLowerCase(), cq = F.com.trim().toLowerCase(), mn = parseFloat(F.min.replace(",", ".")), mx = parseFloat(F.max.replace(",", "."));
  const r = S.items.filter((it) => (!F.game || it.game === F.game) && inTab(it, F.tab) && (!F.issue || ISSUES[F.issue].test(it)) && (!F.src || it.source === F.src)
    && (!q || `${it.name} ${it.extra?.nameEN || ""} ${it.extra?.nameFR || ""} ${it.code} ${it.card_key} ${it.set_name} ${it.comment}`.toLowerCase().includes(q))
    && (!cq || it.comment.toLowerCase().includes(cq))
    && (!F.sets.size || F.sets.has(it.set_name)) && (!F.rar.size || F.rar.has(it.rarity)) && (!F.cond.size || F.cond.has(it.condition || "—"))
    && (!F.lang.size || F.lang.has(it.lang)) && (!F.loc.size || F.loc.has(it.location_id || "—"))
    && (isNaN(mn) || (cote(it) ?? -1) >= mn) && (isNaN(mx) || (cote(it) ?? Infinity) <= mx));
  const by = { add: (a, b) => b.created_at.localeCompare(a.created_at), trend: (a, b) => (cote(b) ?? -1) - (cote(a) ?? -1), name: (a, b) => nat.compare(a.name, b.name),
    set: (a, b) => nat.compare(a.set_name, b.set_name) || nat.compare(a.card_key, b.card_key), com: (a, b) => (!a.comment) - (!b.comment) || nat.compare(a.comment, b.comment) || nat.compare(a.card_key, b.card_key) };
  return r.sort(by[F.sort]);
}
const count = (get) => { const m = new Map(); S.items.filter((i) => !F.game || i.game === F.game).forEach((i) => { const k = get(i); m.set(k, (m.get(k) || 0) + 1); }); return [...m].sort((a, b) => b[1] - a[1]); };
function filtersHtml() {
  const chips = (k, list, lab = (v) => esc(v)) => list.map(([v, n]) => `<button class="chip${F[k].has(v) ? " on" : ""}" data-f="${k}" data-v="${esc(v)}" title="${esc(v)} · ${n}">${lab(v)}</button>`).join("");
  return `<div class="fg"><h5>Extension ${F.sets.size ? '<a data-clear="sets">Effacer</a>' : ""}</h5><div class="sets">${count((i) => i.set_name).map(([s, n]) => `<label class="chk"><input type="checkbox" data-f="sets" data-v="${esc(s)}"${F.sets.has(s) ? " checked" : ""}><span class="t">${esc(s || "—")}</span><span class="k">${n}</span></label>`).join("")}</div></div>
    <div class="fg"><h5>Rareté</h5><div class="chips">${chips("rar", count((i) => i.rarity).filter(([r]) => r), (v) => rarIcon(v, F.game || S.items.find((i) => i.rarity === v)?.game))}</div></div>
    <div class="fg"><h5>État</h5><div class="chips">${chips("cond", count((i) => i.condition || "—"), (v) => v === "—" ? "Aucun" : condBadge(v))}</div></div>
    <div class="fg"><h5>Langue</h5><div class="chips">${chips("lang", count((i) => i.lang), (v) => LANG_SHORT[v] || esc(v))}</div></div>
    <div class="fg"><h5>Cote (€)</h5><div class="range"><input id="fmin" placeholder="Min" value="${esc(F.min)}"><input id="fmax" placeholder="Max" value="${esc(F.max)}"></div></div>
    ${S.locations.length ? `<div class="fg"><h5>Emplacement</h5>${count((i) => i.location_id || "—").map(([l, n]) => `<label class="chk"><input type="checkbox" data-f="loc" data-v="${esc(l)}"${F.loc.has(l) ? " checked" : ""}><span class="t">${esc(l === "—" ? "Sans emplacement" : locName(l))}</span><span class="k">${n}</span></label>`).join("")}</div>` : ""}`;
}

/* ================= rendu ================= */
/** jeux du haut (toutes les pages) : sur la collection ils filtrent, ailleurs ils y mènent */
export function renderGames() {
  const gs = [...new Set(S.items.map((i) => i.game))], onCol = !$("view-collection").hidden;
  $("games").innerHTML = gs.length > 1 ? [`<button class="${onCol && !F.game ? "on" : ""}" data-g="">Tous</button>`, ...gs.map((g) => `<button class="${onCol && F.game === g ? "on" : ""}" data-g="${g}" title="${onCol ? "" : "Voir mes cartes " + esc(GAMES[g]?.name || g)}">${esc(GAMES[g]?.name || g)}</button>`)].join("") : "";
}
export function render() {
  if (!S.user || $("view-collection").hidden) return;
  renderList(); syncUrl();
  if (pendingCard && S.items.some((i) => i.id === pendingCard)) { const c = pendingCard; pendingCard = null; drawer(c); }
}
function renderList() {
  const ib = $("issueBar"); ib.hidden = !F.issue && !F.src;
  if (F.src && !F.issue) { const l = S.items.filter((it) => it.source === F.src), sess = F.src.startsWith("session:") && S.sessions.find((x) => x.id === F.src.slice(8));
    ib.innerHTML = `<i>↳</i><div><b>${F.src.startsWith("session:") ? "Cartes de la session « " + esc(sess?.name || "supprimée") + " »" : "Cartes de l'import « " + esc(l[0]?.extra?.file || "fichier") + " »"}</b><small>${l.length} ligne${l.length > 1 ? "s" : ""} · ${l.reduce((a, i) => a + i.qty, 0)} cartes</small></div><button class="btn ghost sm" id="issueX">Voir toute la collection</button>`; }
  if (F.issue) { const I = ISSUES[F.issue], l = S.items.filter((it) => (!F.game || it.game === F.game) && I.test(it)), k = l.length, q = l.reduce((a, i) => a + i.qty, 0);
    ib.innerHTML = `<i>!</i><div><b>${k} ligne${k > 1 ? "s" : ""} (${q} carte${q > 1 ? "s" : ""}) ${I.label}${F.game ? " · " + esc(GAMES[F.game]?.name || F.game) : ""}</b><small>${I.help}</small></div><button class="btn ghost sm" id="issueX">Voir toute la collection</button>`; }
  const live = S.items.filter((i) => i.status !== "vendu"), n = live.reduce((s, i) => s + i.qty, 0);
  $("sCards").textContent = n.toLocaleString("fr-FR");
  const val = live.reduce((s, i) => s + (cote(i) || 0) * i.qty, 0); $("sValue").textContent = val ? eur(Math.round(val)) : "—";
  $("sSale").textContent = S.items.filter((i) => i.status === "avendre" || SALE.includes(i.status)).length;
  renderGames();
  const cnt = (k) => S.items.filter((it) => (!F.game || it.game === F.game) && inTab(it, k)).length;
  $("tabs").innerHTML = [["all", "Tout"], ["collection", "Collection"], ["avendre", "À vendre"], ["sale", "En vente"], ["vendu", "Vendues"]].map(([k, l]) => `<button data-tab="${k}" class="${F.tab === k ? "on" : ""}">${l}<span class="c">${cnt(k)}</span></button>`).join("");
  $("comlist").innerHTML = [...new Set(S.items.map((i) => i.comment).filter(Boolean))].sort(nat.compare).map((c) => `<option value="${esc(c)}">`).join("");
  $("filters").innerHTML = filtersHtml(); $("cbody").classList.toggle("nofilters", !F.show); $("ftoggle").classList.toggle("on", F.show);
  const nf = F.sets.size + F.rar.size + F.cond.size + F.lang.size + F.loc.size + (F.min ? 1 : 0) + (F.max ? 1 : 0); $("fcount").hidden = !nf; $("fcount").textContent = nf;
  banner();
  const rows = visible(), pages = Math.max(1, Math.ceil(rows.length / PER)); F.page = Math.min(F.page, pages);
  if (!S.items.length) { $("list").innerHTML = `<div class="empty"><b>Aucune carte pour l'instant</b>Range tes sessions de scan avec le bandeau ci-dessus, importe un CSV, ou scanne des cartes avec l'appli.</div>`; selbar(); return; }
  document.querySelectorAll("#viewseg [data-v]").forEach((b) => b.classList.toggle("on", b.dataset.v === F.view));
  if (F.view === "grid") { $("list").innerHTML = gridHtml(rows); selbar(); if (drawerId) drawer(drawerId); return; }
  if (F.view === "binder") { $("list").innerHTML = binderSwitch() + (F.binderBy === "comment" ? binderByComment(rows) : binderHtml(rows)); $("list").querySelectorAll(".book").forEach(bookPos); selbar(); if (drawerId) drawer(drawerId); return; }
  const vis = rows.slice((F.page - 1) * PER, F.page * PER), allOn = vis.length && vis.every((i) => sel.has(i.id));
  $("list").innerHTML = `<div class="tablewrap"><table><thead><tr><th style="width:30px"><input type="checkbox" id="selAll"${allOn ? " checked" : ""} title="Tout cocher sur cette page"></th><th></th><th>Carte</th><th>Rangement</th><th>État · langue</th><th class="r">Qté</th><th class="r">Cote</th><th class="r">Mon prix</th><th>Statut</th></tr></thead><tbody>
    ${vis.map((it) => { const c = cote(it);
      return `<tr data-id="${esc(it.id)}" class="${sel.has(it.id) ? "sel" : ""}"><td><input type="checkbox" data-sel${sel.has(it.id) ? " checked" : ""}></td><td><span class="thw" data-open>${imgTag(it)}${it.rarity ? `<span class="rarb">${rarIcon(it.rarity, it.game)}</span>` : ""}</span></td>
      <td><div class="cname"><b data-open title="${esc(it.name)}">${esc(it.name || it.card_key)}</b><small><span class="setc" title="${esc(it.set_name || "Extension inconnue")}">${esc(it.code || it.card_key)}</span>${it.first_ed ? '<span class="ed">1re</span>' : ""}${camIco(it)}</small></div></td>
      <td><div class="cname"><span class="loc${it.location_id ? "" : " none"}">${esc(locName(it.location_id) || "Non rangée")}</span>${it.comment ? `<small class="comm">Comm. « ${esc(it.comment)} »</small>` : ""}</div></td>
      <td>${condBadge(it.condition)} <span class="lng">${LANG_SHORT[it.lang] || esc(it.lang)}</span></td>
      <td class="r"><span class="qty"><button data-q="-1">−</button><span>${it.qty}</span><button data-q="1">+</button></span></td>
      <td class="r">${c != null ? `<span class="trend">${eur(c)}</span>` : '<span class="faint">—</span>'}</td>
      <td class="r"><input class="pin" data-price value="${it.price != null ? Number(it.price).toLocaleString("fr-FR", { minimumFractionDigits: 2 }) : ""}" placeholder="—"></td>
      <td><select class="stsel" data-st>${Object.entries(ST).map(([k, l]) => `<option value="${k}"${it.status === k ? " selected" : ""}>${l}</option>`).join("")}</select></td></tr>`; }).join("")}
    </tbody></table></div>
    <div class="tfoot">${rows.length} lignes · ${rows.reduce((s, i) => s + i.qty, 0)} cartes · ${eur(rows.reduce((s, i) => s + (cote(i) || 0) * i.qty, 0))} de cote
      ${rows.length > vis.length ? `<button class="lnk" id="selFilter">Cocher les ${rows.length} lignes du filtre</button>` : ""}
      <div class="pager">${pageButtons(pages)}</div></div>`;
  selbar();
  if (drawerId) drawer(drawerId);
}
/* ---- vue Grille : une vignette par ligne de la collection ---- */
const GPER = 60;
function gridHtml(rows) {
  const pages = Math.max(1, Math.ceil(rows.length / GPER)); F.page = Math.min(F.page, pages);
  const vis = rows.slice((F.page - 1) * GPER, F.page * GPER);
  return `<div class="grid">${vis.map((it) => { const c = cote(it), p = it.price != null ? Number(it.price) : c;
    return `<div class="tile${sel.has(it.id) ? " sel" : ""}" data-id="${esc(it.id)}"><div class="im" data-open>${imgTag(it, "", true)}
      <label class="ck" onclick="event.stopPropagation()"><input type="checkbox" data-sel${sel.has(it.id) ? " checked" : ""}></label>${it.qty > 1 ? `<span class="qb">×${it.qty}</span>` : ""}
      <div class="meta">${condBadge(it.condition)}<span>${LANG_SHORT[it.lang] || esc(it.lang)}</span>${it.first_ed ? "<span>1re</span>" : ""}</div>${it.rarity ? `<span class="rarb">${rarIcon(it.rarity, it.game)}</span>` : ""}</div>
      <div class="in"><b title="${esc(it.name)}">${esc(it.name || it.card_key)}</b><small><span class="setc" title="${esc(it.set_name)}">${esc(it.code || it.card_key)}</span>${it.comment ? " · " + esc(it.comment) : ""}${camIco(it)}</small>
      <div class="pr"><strong title="${it.price != null ? "Mon prix" : "Cote"}">${eur(p)}</strong><span class="stt st-${it.status}">${ST[it.status]}</span></div></div></div>`; }).join("")}</div>
    <div class="tfoot">${rows.length} lignes · ${rows.reduce((s, i) => s + i.qty, 0)} cartes<div class="pager">${pageButtons(pages)}</div></div>`;
}
/* ---- un classeur feuilletable : deux pages à la fois, flèches, onglets de pages, page qui tourne ---- */
const BOOK = new Map();   // position de chaque classeur (gardée quand la liste se redessine)
function book(key, leaves) {   // leaves : [[titre, html des cases]]
  const n = leaves.length, spreads = Math.ceil(n / 2), at = Math.min(BOOK.get(key) || 0, spreads - 1);
  const leaf = (l, i) => `<div class="leaf${Math.floor(i / 2) === at ? " vis" : ""}" data-i="${i}"><div class="pgh">${esc(l[0])}</div><div class="page">${l[1]}</div></div>`;
  return `<div class="book" data-book="${esc(key)}" data-at="${at}" data-s="${spreads}">
    ${spreads > 1 ? `<div class="bnav"><button class="bgo" data-go="-1" title="Pages précédentes (←)"${at ? "" : " disabled"}>‹</button><span class="bpos"></span><button class="bgo" data-go="1" title="Pages suivantes (→)"${at < spreads - 1 ? "" : " disabled"}>›</button>
      <div class="ticks">${Array.from({ length: spreads }, (_, i) => `<button data-to="${i}" class="${i === at ? "on" : ""}" title="${esc(leaves[i * 2][0])}${leaves[i * 2 + 1] ? " – " + esc(leaves[i * 2 + 1][0]) : ""}"></button>`).join("")}</div></div>` : ""}
    <div class="spread">${leaves.map(leaf).join("")}</div></div>`;
}
function bookPos(b) { const at = +b.dataset.at, s = +b.dataset.s, L = [...b.querySelectorAll(".leaf.vis .pgh")].map((x) => x.textContent); const p = b.querySelector(".bpos"); if (p) p.textContent = `${L.join(" · ")}  ·  ${at + 1} / ${s}`; }
function turn(b, to) {
  const s = +b.dataset.s, from = +b.dataset.at; to = Math.max(0, Math.min(s - 1, to)); if (to === from) return;
  b.dataset.at = to; BOOK.set(b.dataset.book, to);
  b.querySelectorAll(".leaf").forEach((l) => l.classList.toggle("vis", Math.floor(+l.dataset.i / 2) === to));
  b.querySelectorAll(".ticks button").forEach((t, i) => t.classList.toggle("on", i === to));
  b.querySelector('[data-go="-1"]').disabled = to === 0; b.querySelector('[data-go="1"]').disabled = to === s - 1;
  const sp = b.querySelector(".spread"); sp.classList.remove("fwd", "back"); void sp.offsetWidth; sp.classList.add(to > from ? "fwd" : "back");
  bookPos(b);
}
let hoverBook = null;
/* ---- vue Classeur : les pages (3 × 3) de chaque extension, cases vides = cartes du set qui manquent ---- */
const BPER = 6;
function binderHtml(rows) {
  const sets = new Map();
  for (const it of rows) {
    if (it.extra?.sealed) continue;
    const i = it.card_key.lastIndexOf("-"); if (i < 0) continue;
    const pre = it.card_key.slice(0, i), k = it.game + "|" + pre;
    if (!sets.has(k)) sets.set(k, { game: it.game, pre, items: [], names: new Map() });
    const s = sets.get(k); s.items.push(it); s.names.set(it.set_name, (s.names.get(it.set_name) || 0) + 1);
  }
  const list = [...sets.values()].sort((a, b) => b.items.length - a.items.length);
  const pages = Math.max(1, Math.ceil(list.length / BPER)); F.page = Math.min(F.page, pages);
  const html = list.slice((F.page - 1) * BPER, F.page * BPER).map((s) => {
    const D = dataFor(s.game), own = new Map();
    for (const it of s.items) { if (!own.has(it.card_key)) own.set(it.card_key, []); own.get(it.card_key).push(it); }
    const keys = (D ? Object.keys(D.prints).filter((k) => k.startsWith(s.pre + "-")) : [...own.keys()]).sort(nat.compare);
    const name = [...s.names].sort((a, b) => b[1] - a[1])[0][0] || s.pre, got = keys.filter((k) => own.has(k)).length, pct = keys.length ? Math.round(got / keys.length * 100) : 0;
    const chunks = []; for (let i = 0; i < keys.length; i += 9) chunks.push([i / 9 + 1, keys.slice(i, i + 9)]);
    const shown = chunks.filter(([, ks]) => ks.some((k) => own.has(k)));
    return `<div class="binder-set"><h3>${esc(name)} <small>${esc(s.pre)} · ${got} / ${keys.length} · ${pct} %${shown.length < chunks.length ? ` · ${chunks.length - shown.length} ${(chunks.length - shown.length) > 1 ? "pages vides masquées" : "page vide masquée"}` : ""}</small><span class="prog"><i style="width:${pct}%"></i></span></h3>
      ${book(s.game + "|" + s.pre, shown.map(([n, ks]) => ["Page " + n, ks.map((k) => { const its = own.get(k);
        if (!its) return `<div class="slot" title="Manquante : ${esc(k)}">${esc(s.pre)}<br>${esc(k.slice(s.pre.length + 1))}</div>`;
        const it = its[0], q = its.reduce((a, x) => a + x.qty, 0);
        return `<div class="slot got" data-id="${esc(it.id)}" data-open title="${esc(it.name)} · ${esc(k)}">${imgTag(it, "", true)}${q > 1 ? `<span class="q">×${q}</span>` : ""}</div>`; }).join("")]))}</div>`;
  }).join("");
  return (html || '<div class="empty"><b>Rien à ranger en classeur</b>Les cartes filtrées n\'ont pas de code de set.</div>') + `<div class="tfoot">${list.length} extensions · ${rows.length} lignes<div class="pager">${pageButtons(pages)}</div></div>`;
}
/* ---- Classeur par commentaire / emplacement ----
   Les commentaires choisis comme classeurs (binders.js) : « CM1-40 » = classeur CM1, page 40 ; un classeur sans numéros
   de page (« Dark », « Synchro ») est rempli à la suite, 9 cartes par page. Les autres cartes : par commentaire, sinon par emplacement. */
const binderSwitch = () => `<div class="bswitch"><span>Ranger le classeur</span><div class="seg" id="bySeg"><button data-by="set" class="${F.binderBy === "set" ? "on" : ""}">Par extension</button><button data-by="comment" class="${F.binderBy === "comment" ? "on" : ""}">Par commentaire / emplacement</button></div>${F.binderBy === "comment" ? `<button class="btn ghost sm" id="bpickBtn">Choisir les classeurs (${chosenBinders().length})</button>` : ""}</div>${F.binderBy === "comment" && F.bpick ? bpickHtml() : ""}`;
function bpickHtml() {
  const all = [...binderStats().values()], q = (F.bq || "").toLowerCase();
  const list = all.filter((e) => !q || e.label.toLowerCase().includes(q)).sort((a, b) => (isBinder(b.key) - isBinder(a.key)) || nat.compare(a.label, b.label));
  return `<div class="bpick"><div class="bph"><div><b>Quels commentaires sont des classeurs ?</b><small>Tous les débuts de commentaire de ta collection (cartes scannées et CSV importés). « CM1-40 » = classeur CM1, page 40 ; un classeur sans numéro de page est rempli à la suite, 9 cartes par page.</small></div>
    <input class="in2" id="bq" placeholder="Chercher…" value="${esc(F.bq || "")}"><button class="lnk" data-bp="all">Tout</button><button class="lnk" data-bp="none">Aucun</button><button class="lnk" data-bp="reset">Par défaut</button><button class="x" data-bp="close" title="Fermer">✕</button></div>
    <div class="bpl">${list.map((e) => `<label class="${isBinder(e.key) ? "on" : ""}"><input type="checkbox" data-bk="${esc(e.key)}"${isBinder(e.key) ? " checked" : ""}><b>${esc(e.label)}</b><small>${e.n} carte${e.n > 1 ? "s" : ""}${e.pages.size ? ` · ${e.pages.size} p.` : ""}</small></label>`).join("")}</div></div>`;
}
const cell = (it) => `<div class="slot got" data-id="${esc(it.id)}" data-open title="${esc(it.name)} · ${esc(it.code || it.card_key)}${it.comment ? " · " + esc(it.comment) : ""}">${imgTag(it, "", true)}${it.qty > 1 ? `<span class="q">×${it.qty}</span>` : ""}</div>`;
/* même carte (même nom, toutes raretés et éditions confondues) plusieurs fois sur une page, avec des commentaires différents : une seule case, on choisit la version au clic */
const sameCard = (l) => { const m = new Map(); for (const it of l) { const D = dataFor(it.game), c = cardOf(it), n = D && c != null ? D.cards[c]?.[0] : null;
    const k = it.game + "|" + String(n || it.extra?.nameEN || it.name || it.card_key).toLowerCase(); if (!m.has(k)) m.set(k, []); m.get(k).push(it); } return [...m.values()]; };
const gcell = (g) => { if (g.length === 1) return cell(g[0]); const it = g[0], q = g.reduce((a, x) => a + x.qty, 0);
  return `<div class="slot got multi" data-id="${esc(it.id)}" data-ids="${esc(g.map((x) => x.id).join(","))}" data-open title="${esc(it.name)} · ${esc(it.code || it.card_key)} · ${g.length} versions (${esc(g.map((x) => x.comment || "sans commentaire").join(" / "))})">${imgTag(it, "", true)}<span class="vn">${g.length} versions</span>${q > 1 ? `<span class="q">×${q}</span>` : ""}</div>`; };
function versionPick(slot) {
  const its = slot.dataset.ids.split(",").map((id) => S.items.find((x) => x.id === id)).filter(Boolean);
  let m = $("vpick"); if (!m) { m = document.createElement("div"); m.id = "vpick"; document.body.appendChild(m);
    m.addEventListener("click", (e) => { const b = e.target.closest("[data-vid]"); if (b) { m.hidden = true; drawer(b.dataset.vid); } });
    document.addEventListener("pointerdown", (e) => { if (!m.hidden && !m.contains(e.target) && !e.target.closest(".slot.multi")) m.hidden = true; });
    document.addEventListener("keydown", (e) => { if (e.key === "Escape") m.hidden = true; }); }
  m.innerHTML = `<small>Quelle version ?</small>` + its.map((it) => `<button data-vid="${esc(it.id)}"><b>${esc(it.code || it.card_key)} ${rarIcon(it.rarity, it.game)} <i>${esc(it.comment || "Sans commentaire")}</i></b><span>${condBadge(it.condition)} ${esc(LANG_SHORT[it.lang] || it.lang || "")} · ×${it.qty}${it.first_ed ? " · 1re" : ""} · ${ST[it.status]}</span></button>`).join("");
  m.hidden = false; const r = slot.getBoundingClientRect(), z = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--z")) || 1;
  m.style.left = Math.min(r.right / z + 6, innerWidth / z - 270) + "px"; m.style.top = Math.max(8, Math.min(r.top / z, innerHeight / z - m.offsetHeight - 8)) + "px";
}
function binderByComment(rows) {
  const binders = new Map(), loose = new Map();
  for (const it of rows) {
    const bp = binderPage(it.comment);
    if (bp) { let B = binders.get(bp.binder); if (!B) binders.set(bp.binder, B = { label: bp.label, pages: new Map(), nopage: [] });
      if (bp.page == null) B.nopage.push(it); else { if (!B.pages.has(bp.page)) B.pages.set(bp.page, []); B.pages.get(bp.page).push(it); } }
    else { const k = it.comment ? "Commentaire « " + it.comment + " »" : it.location_id ? locName(it.location_id) || "Emplacement" : "Sans commentaire ni emplacement"; if (!loose.has(k)) loose.set(k, []); loose.get(k).push(it); }
  }
  const bl = [...binders].sort((a, b) => nat.compare(a[1].label, b[1].label)), ll = [...loose].sort((a, b) => nat.compare(a[0], b[0]));
  const groups = [...bl.map((b) => ["b", b]), ...ll.map((l) => ["l", l])], GP = 5, pages = Math.max(1, Math.ceil(groups.length / GP)); F.page = Math.min(F.page, pages);
  const shown = groups.slice((F.page - 1) * GP, F.page * GP);
  const classic = (a, b) => nat.compare(a.set_name, b.set_name) || nat.compare(a.card_key, b.card_key);
  const pageHtml = (label, gs) => [label, gs.map(gcell).join("") + (gs.length < 9 ? '<div class="slot empty"></div>'.repeat(9 - gs.length) : "")];
  const html = shown.map(([t, g]) => {
    if (t === "l") { const [k, l] = g; return `<div class="binder-set"><h3>${esc(k)} <small>${l.reduce((a, i) => a + i.qty, 0)} cartes · pas un classeur : tri par extension et numéro</small></h3><div class="loosegrid">${l.sort(classic).map(cell).join("")}</div></div>`; }
    const [key, B] = g, ps = [...B.pages].sort((x, y) => x[0] - y[0]), n = [...B.pages.values(), B.nopage].reduce((s, l) => s + l.reduce((a, i) => a + i.qty, 0), 0);
    const name = S.locations.find((l) => (l.comment || "").toUpperCase() === key)?.name || "Classeur " + B.label;
    let body, info;
    if (ps.length) {   // pages numérotées ; les cartes sans numéro à la fin
      body = book("c|" + key, ps.map(([p, l]) => pageHtml("Page " + p, sameCard(l.sort(classic)))));
      info = `${ps.length} page${ps.length > 1 ? "s" : ""} (${ps[0][0]} à ${ps[ps.length - 1][0]})`;
      if (B.nopage.length) body += `<h4 class="nopg">Sans numéro de page · ${B.nopage.reduce((a, i) => a + i.qty, 0)} cartes</h4><div class="loosegrid">${B.nopage.sort(classic).map(cell).join("")}</div>`;
    } else {           // classeur sans numéros de page : rempli à la suite
      const gs = sameCard(B.nopage.sort(classic)), chunks = []; for (let i = 0; i < gs.length; i += 9) chunks.push(gs.slice(i, i + 9));
      body = book("c|" + key, chunks.map((c, i) => pageHtml("Page " + (i + 1), c))); info = `${chunks.length} page${chunks.length > 1 ? "s" : ""} remplie${chunks.length > 1 ? "s" : ""} à la suite`;
    }
    return `<div class="binder-set"><h3>${esc(name)} <small>${esc(B.label)} · ${info} · ${n} cartes</small></h3>${body}</div>`;
  }).join("");
  return (html || '<div class="empty"><b>Aucune carte</b></div>') + `<div class="tfoot">${bl.length} ${(bl.length) > 1 ? "classeurs" : "classeur"} · ${ll.length} ${(ll.length) > 1 ? "autres groupes" : "autre groupe"} · ${rows.length} lignes<div class="pager">${pageButtons(pages)}</div></div>`;
}
const pageButtons = (pages) => { if (pages <= 1) return ""; const P = F.page, set = new Set([1, pages, P - 1, P, P + 1].filter((p) => p >= 1 && p <= pages)); let last = 0, h = "";
  for (const p of [...set].sort((a, b) => a - b)) { if (p - last > 1) h += '<span class="faint">…</span>'; h += `<button data-page="${p}" class="${p === P ? "on" : ""}">${p}</button>`; last = p; } return h; };

/* ---- bandeau : ranger les sessions de scan de l'appli ---- */
export const doneSessions = () => new Set(S.items.map((i) => i.source).filter((s) => s.startsWith("session:")).map((s) => s.slice(8)));
function banner() {
  const left = S.sessions.filter((s) => !doneSessions().has(s.id));
  $("banner").hidden = !left.length;
  $("bTitle").textContent = S.items.length ? `${left.length} session${left.length > 1 ? "s" : ""} de scan pas encore rangée${left.length > 1 ? "s" : ""}` : "Ta collection est vide : range tes sessions de scan";
}
export const fromSession = (it, sid) => ({
  id: it.id, game: GAMES[it.game] ? it.game : "ygo", card_key: it.key || it.code || "?", code: it.code || "",
  cm_id: typeof it.cm === "number" && it.cm ? it.cm : null,
  name: (it.lang === "French" ? it.nameFR || it.nameEN : it.nameEN || it.nameFR) || "", set_name: it.set || "", rarity: it.rarity || "",
  lang: it.lang || "French", condition: CONDS.includes(it.condition) ? it.condition : null,
  first_ed: !!it.firstEd, signed: !!it.signed, foil: !!it.foil, qty: Math.max(0, +it.qty || 1),
  price: parseFloat(String(it.price || "").replace(",", ".")) || null, comment: it.comment || "", status: "collection",
  source: "session:" + sid, extra: { card: it.card ?? null, nameEN: it.nameEN || "", nameFR: it.nameFR || "", cm: Array.isArray(it.cm) ? it.cm : undefined, sealed: it.sealed || undefined },
  created_at: new Date(it.createdAt || Date.now()).toISOString(),
});
export function openSessions() {
  const d = doneSessions();
  $("sessPick").innerHTML = S.sessions.map((s) => `<label><input type="checkbox" value="${esc(s.id)}"${d.has(s.id) ? " disabled" : " checked"}><span><b>${esc(s.name || "Session sans nom")}</b><br><small>${new Date(s.updated_at).toLocaleDateString("fr-FR", { day: "numeric", month: "long", year: "numeric" })}</small></span>${d.has(s.id) ? '<span class="done">déjà rangée ✓</span>' : ""}</label>`).join("");
  $("mSess").classList.add("show");
}
/** Copie les cartes des sessions dans la collection (une carte déjà copiée ne l'est pas deux fois : même identifiant). */
export async function storeSessions(ids, btn = $("sessGo")) {
  ids = ids || [...$("sessPick").querySelectorAll("input:checked:not(:disabled)")].map((i) => i.value);
  if (!ids.length) return;
  const label = btn.textContent; btn.disabled = true; btn.textContent = "Rangement…";
  let n = 0;
  try {
    for (let i = 0; i < ids.length; i += 10) {
      const { data, error } = await sb.from("scan_sessions").select("id,items").in("id", ids.slice(i, i + 10));
      if (error) throw error;
      const rows = data.flatMap((s) => (s.items || []).filter((it) => it && it.id && (it.key || it.code)).map((it) => fromSession(it, s.id)));
      await insertRows(rows); n += rows.length;
    }
    $("mSess").classList.remove("show"); toast(`${n} carte${n > 1 ? "s" : ""} rangée${n > 1 ? "s" : ""} dans ta collection`); await loadAll();
  } catch (e) { toast("Rangement interrompu : " + esc(e.message || e)); }
  btn.disabled = false; btn.textContent = label;
}

/* ---- barre de sélection : actions groupées ---- */
function selbar() {
  const cs = selection(); $("selbar").classList.toggle("show", cs.length > 0);
  $("selN").textContent = cs.length + (cs.length > 1 ? " lignes sélectionnées" : " ligne sélectionnée");
  $("selV").textContent = `${cs.reduce((s, i) => s + i.qty, 0)} cartes · ${eur(cs.reduce((s, i) => s + (cote(i) || 0) * i.qty, 0))} de cote`;
  $("bulkLoc").innerHTML = `<option value="">Emplacement…</option><option value="-">Aucun emplacement</option>${S.locations.map((l) => `<option value="${esc(l.id)}">${esc(l.name)}</option>`).join("")}`;
}
async function bulk(act, v) {
  const cs = selection(); if (!cs.length) return;
  if (act === "status") { patchMany(cs, { status: v }); toast(`${cs.length} ${(cs.length) > 1 ? "lignes" : "ligne"} : ${ST[v]}`); }
  if (act === "cond") { patchMany(cs, { condition: v === "-" ? null : v }); toast(`État appliqué à ${cs.length} ${(cs.length) > 1 ? "lignes" : "ligne"}`); }
  if (act === "lang") { patchMany(cs, { lang: v }); toast(`Langue appliquée à ${cs.length} ${(cs.length) > 1 ? "lignes" : "ligne"}`); }
  if (act === "loc") { patchMany(cs, { location_id: v === "-" ? null : v }); toast(`Emplacement appliqué à ${cs.length} ${(cs.length) > 1 ? "lignes" : "ligne"}`); }
  if (act === "comment") { const c = await ask("Commentaire Cardmarket pour les lignes sélectionnées (vide = effacer) :", { input: cs[0].comment || "", ok: "Enregistrer" }); if (c === null) return; patchMany(cs, { comment: c.trim() }); toast("Commentaire appliqué"); }
  if (act === "delete") {
    if (!(await ask(`Retirer ${cs.length} ${(cs.length) > 1 ? "lignes" : "ligne"} de la collection ? (annulable tout de suite)`, { ok: "Retirer", danger: true }))) return;
    const ids = cs.map((i) => i.id); await softDelete(ids); S.items = S.items.filter((i) => !sel.has(i.id)); sel.clear();
    toast(`${ids.length} ${(ids.length) > 1 ? "lignes retirées" : "ligne retirée"} · <button class="lnk" id="undoDel">Annuler</button>`);
    $("undoDel")?.addEventListener("click", async () => { await softDelete(ids, false); await loadAll(); toast("Retour annulé ✓"); });
  }
  if (act === "export") { location.hash = "#io/export/selection"; return; }
  changed();
}

/* ================= fiche carte ================= */
const CM_LANG = { English: 1, French: 2, German: 3, Spanish: 4, Italian: 5 }, CM_COND = { MT: 1, NM: 2, EX: 3, GD: 4, LP: 5, PL: 6, PO: 7 };
export const cmLink = (it) => { const id = cmIdOf(it), g = GAMES[it.game]?.cm || "YuGiOh", f = new URLSearchParams();
  if (CM_LANG[it.lang]) f.set("language", CM_LANG[it.lang]); if (it.condition) f.set("minCondition", CM_COND[it.condition]);
  if (it.game === "ygo" || it.game === "pk") f.set("isFirstEd", it.first_ed ? "Y" : "N");
  return id ? `https://www.cardmarket.com/fr/${g}/Products?idProduct=${id}&${f}` : `https://www.cardmarket.com/fr/${g}/Products/Search?searchString=${encodeURIComponent(it.extra?.nameEN || it.name)}&${f}`; };
function drawer(id) {
  const it = S.items.find((x) => x.id === id); if (!it) return closeDrawer();
  drawerId = id; const D = dataFor(it.game), cands = candidatesFor(it.card_key, it.game), id0 = cmIdOf(it), row = id0 ? priceRow(id0) : null;
  const rows = visible(), i = rows.findIndex((x) => x.id === id);
  $("dPos").textContent = i >= 0 ? `${i + 1} / ${rows.length}${F.issue ? " à corriger" : ""}` : "";
  const other = it.lang === "French" ? it.extra?.nameEN : it.extra?.nameFR;
  $("dBody").innerHTML = `<div class="top2">${imgTag(it, "dimg", true)}
      <div><h2>${esc(it.name || it.card_key)}</h2>${other && other !== it.name ? `<div class="en">${esc(other)}</div>` : ""}
        <div class="pills"><span class="pill code">${esc(it.code || it.card_key)}</span><span class="pill">${esc(it.set_name)}</span>${it.rarity ? `<span class="pill pill-r">${rarIcon(it.rarity, it.game)}</span>` : ""}${it.first_ed ? '<span class="pill">1re édition</span>' : ""}</div>
        <div class="cote"><small>Cote Cardmarket</small><div class="big">${eur(cote(it))}</div>
          <div class="row">${row ? `<span>Tendance <b>${eur(row[0])}</b></span><span>À partir de <b>${eur(row[1])}</b></span><span>Moy. 7 j <b>${eur(row[2])}</b></span>` : "<span>Pas de cote connue pour cette version</span>"}</div></div>
      </div></div>
    ${photoStrip(it.id)}
    ${!id0 && it.status !== "vendu" && onCardmarket(it.game) ? `<div class="dwarn"><i>!</i><span>${cands.length > 1 ? "<b>Pas d'identifiant Cardmarket</b> : choisis la bonne version ci-dessous (rareté), il se remplit tout seul." : "<b>Pas d'identifiant Cardmarket</b> : cette version n'en a pas dans la base de SkanR (jeton, promo…). Cardmarket refusera cette ligne à l'import du CSV : mets-la en vente à la main."}</span></div>` : ""}
    ${cands.length > 1 ? `<div class="sec"><h4>Version <small style="font:500 12px var(--f);color:var(--muted);text-transform:none">${cands.length} possibles pour ${esc(it.card_key)}</small></h4><div class="vers">${cands.map((c) => { const p = cmPrice(c.cm)?.lo;
      return `<button class="ver${c.rarity === it.rarity ? " on" : ""}" data-ver="${esc(c.rarity)}" data-card="${c.card}"><img src="${esc(cardImage(it.game, c.card, true))}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.style.visibility='hidden'">${rarIcon(c.rarity, it.game)}<span>${p != null ? eur(p) : "—"}</span></button>`; }).join("")}</div></div>` : ""}
    <div class="sec"><h4>Cet exemplaire</h4><div class="form2">
      <div class="fld"><label>État</label><select data-k="condition"><option value="">Aucun</option>${CONDS.map((c) => `<option${it.condition === c ? " selected" : ""}>${c}</option>`).join("")}</select></div>
      <div class="fld"><label>Langue</label><select data-k="lang">${LANGS.map((l) => `<option value="${l}"${it.lang === l ? " selected" : ""}>${LANG_SHORT[l] || l} — ${l}</option>`).join("")}</select></div>
      <div class="fld"><label>Quantité</label><input type="number" min="0" data-k="qty" value="${it.qty}"></div>
      <div class="fld"><label>Statut</label><select data-k="status">${Object.entries(ST).map(([k, l]) => `<option value="${k}"${it.status === k ? " selected" : ""}>${l}</option>`).join("")}</select></div>
      <div class="fld"><label>Mon prix (€)</label><input data-k="price" inputmode="decimal" value="${it.price ?? ""}"></div>
      <div class="fld"><label>Prix d'achat (€)</label><input data-k="buy_price" inputmode="decimal" value="${it.buy_price ?? ""}"></div>
      <div class="fld"><label>Emplacement</label><select data-k="location_id"><option value="">Aucun</option>${S.locations.map((l) => `<option value="${esc(l.id)}"${it.location_id === l.id ? " selected" : ""}>${esc(l.name)}</option>`).join("")}</select></div>
      <div class="fld"><label>Commentaire Cardmarket</label><input data-k="comment" class="mono" value="${esc(it.comment)}"></div>
      <label class="chk2"><input type="checkbox" data-k="first_ed"${it.first_ed ? " checked" : ""}> 1re édition</label>
      <label class="chk2"><input type="checkbox" data-k="signed"${it.signed ? " checked" : ""}> Signée</label>
    </div></div>
    <div class="sec"><h4>Ailleurs</h4><div class="links2">
      <button class="btn sm primary" data-annonce="${esc(it.id)}" title="Titre, prix, description et photos pour Vinted, eBay ou un autre site">Préparer une annonce</button>
      <a class="btn sm ghost" target="_blank" rel="noopener" href="${esc(cmLink(it))}"><img src="../icons/brands/pf-cardmarket.png" alt="" onerror="this.remove()">Cardmarket — offres filtrées</a>
      <a class="btn sm ghost" target="_blank" rel="noopener" href="https://www.ebay.fr/sch/i.html?_nkw=${encodeURIComponent((it.code || it.card_key) + " " + (it.extra?.nameEN || it.name))}&LH_Sold=1&LH_Complete=1">eBay — ventes réussies</a>
    </div><p class="hint">Provenance : ${esc(it.source || "—")} · ajoutée le ${new Date(it.created_at).toLocaleDateString("fr-FR")}</p>
    <button class="lnk danger2" data-del>Retirer de la collection</button></div>`;
  $("drawer").classList.add("show"); $("scrim").classList.add("show"); syncUrl();
  fillPhotoStrip($("dBody"));
}
function closeDrawer() { drawerId = null; $("drawer").classList.remove("show"); $("scrim").classList.remove("show"); syncUrl(); }
/* liste « à corriger » : une fois la carte corrigée, la suivante s'ouvre toute seule */
function nextFix(list, id) {
  if (!F.issue) return false;
  const it = S.items.find((x) => x.id === id); if (!it || ISSUES[F.issue].test(it)) return false;
  const i = list.findIndex((x) => x.id === id), rest = list.slice(i + 1).concat(list.slice(0, i)).filter((x) => ISSUES[F.issue].test(x));
  if (rest.length) { drawer(rest[0].id); toast(`Corrigée ✓ · encore ${rest.length} à corriger`); }
  else { closeDrawer(); toast("Tout est corrigé ✓"); }
  return true;
}
const step = (d) => { const rows = visible(), i = rows.findIndex((x) => x.id === drawerId); const n = rows[i + d]; if (n) drawer(n.id); };

/* ================= événements ================= */
export function mountCollection() {
  addEventListener("skanr-photos", () => render());
  // « Partager » : lien en lecture seule vers les cartes affichées (filtres compris), vendues exclues
  $("shareView").onclick = () => {
    const rows = visible().filter((i) => i.status !== "vendu" && i.qty > 0), binder = F.view === "binder";
    if (!rows.length) { toast("Aucune carte à partager avec ces filtres"); return; }
    const title = [F.com ? `Classeur ${F.com}` : binder ? "Mon classeur" : "Ma collection", F.game ? GAMES[F.game]?.name : "", F.q ? `« ${F.q} »` : ""].filter(Boolean).join(" · ");
    openShare({ kind: binder ? "classeur" : "vue", title, note: rows.length > 5000 ? "Seules les 5 000 premières lignes sont partagées." : "",
      build: (prices) => ({ rows: rows.slice(0, 5000).map((it) => rowOf(it, prices)), mode: binder ? "binder" : "grid" }) });
  };   // photos lues ou supprimées : icônes et fiche à jour
  $("issueBar").addEventListener("click", (e) => { if (e.target.id === "issueX") { F.issue = ""; F.src = ""; F.page = 1; render(); } });
  $("tabs").onclick = (e) => { const b = e.target.closest("[data-tab]"); if (b) { F.tab = b.dataset.tab; F.page = 1; render(); } };
  $("games").onclick = (e) => { const b = e.target.closest("[data-g]"); if (b) { if (away()) fresh(); F.game = b.dataset.g; F.page = 1; toCollection(); } };
  // recherche et jeu du haut : depuis n'importe quelle page, ils mènent à la collection
  const away = () => $("view-collection").hidden;
  const fresh = () => { Object.assign(F, { tab: "all", issue: "", src: "", game: "", q: "", com: "", min: "", max: "" }); LISTS.forEach((k) => (F[k] = new Set())); };   // depuis une autre page : toute la collection
  const toCollection = () => { if (away()) location.hash = "#collection"; else render(); };
  $("q").addEventListener("input", (e) => { const v = e.target.value; if (away()) fresh(); F.q = v; F.page = 1; F.issue = ""; toCollection(); });
  $("fcom").addEventListener("input", (e) => { F.com = e.target.value; F.page = 1; render(); });
  $("sort").onchange = (e) => { F.sort = e.target.value; render(); };
  $("ftoggle").onclick = () => { F.show = !F.show; render(); };
  $("list").addEventListener("click", (e) => {
    const bk = e.target.closest(".book"); if (bk) { const g = e.target.closest("[data-go]"), t = e.target.closest("[data-to]");
      if (g) { turn(bk, +bk.dataset.at + +g.dataset.go); return; } if (t) { turn(bk, +t.dataset.to); return; } }
    if (e.target.closest("#bpickBtn")) { F.bpick = !F.bpick; render(); return; }
    const bp = e.target.closest("[data-bp]"); if (bp) { const a = bp.dataset.bp; if (a === "close") F.bpick = false; else if (a === "all") setAllBinders(true); else if (a === "none") setAllBinders(false); else resetBinders(); F.page = 1; render(); return; } });
  $("list").addEventListener("change", (e) => { const k = e.target.dataset.bk; if (k != null) { setBinder(k, e.target.checked); F.page = 1; render(); } });
  $("list").addEventListener("input", (e) => { if (e.target.id === "bq") { F.bq = e.target.value; clearTimeout(F._bq); F._bq = setTimeout(() => { render(); const q = $("bq"); if (q) { q.focus(); q.setSelectionRange(q.value.length, q.value.length); } }, 250); } });
  $("list").addEventListener("click", (e) => { const b = e.target.closest("#bySeg [data-by]"); if (b) { F.binderBy = b.dataset.by; F.page = 1; localStorage.setItem("pc-binder", F.binderBy); render(); } });
  $("viewseg").onclick = (e) => { const b = e.target.closest("[data-v]"); if (!b) return; F.view = b.dataset.v; F.page = 1; localStorage.setItem("pc-view", F.view); render();
    const l = $("list"); l.classList.remove("swap"); void l.offsetWidth; l.classList.add("swap"); };
  $("filters").addEventListener("click", (e) => {
    const cl = e.target.closest("[data-clear]"); if (cl) { F[cl.dataset.clear].clear(); F.page = 1; render(); return; }
    const b = e.target.closest("button[data-f]"); if (!b) return; const s = F[b.dataset.f]; s.has(b.dataset.v) ? s.delete(b.dataset.v) : s.add(b.dataset.v); F.page = 1; render(); });
  $("filters").addEventListener("change", (e) => { const t = e.target; if (t.dataset.f) { const s = F[t.dataset.f]; t.checked ? s.add(t.dataset.v) : s.delete(t.dataset.v); F.page = 1; render(); } });
  $("filters").addEventListener("input", (e) => { if (e.target.id === "fmin" || e.target.id === "fmax") { F[e.target.id === "fmin" ? "min" : "max"] = e.target.value; F.page = 1; clearTimeout(F._t); F._t = setTimeout(render, 300); } });
  $("bGo").onclick = openSessions; $("sessGo").onclick = () => storeSessions();
  $("list").addEventListener("click", (e) => {
    const pg = e.target.closest("[data-page]"); if (pg) { F.page = +pg.dataset.page; render(); $("content").scrollTo({ top: 0 }); return; }
    if (e.target.id === "selFilter") { visible().forEach((i) => sel.add(i.id)); render(); return; }
    const tr = e.target.closest("[data-id]"); if (!tr) return; const it = S.items.find((x) => x.id === tr.dataset.id);
    const q = e.target.closest("[data-q]"); if (q) { patch(it, { qty: Math.max(0, it.qty + +q.dataset.q) }); render(); return; }
    const ms = e.target.closest(".slot.multi"); if (ms) { versionPick(ms); return; }
    if (e.target.closest("[data-open]")) { drawer(it.id); return; }
  });
  $("list").addEventListener("change", (e) => {
    if (e.target.id === "selAll") { const vis = visible().slice((F.page - 1) * PER, F.page * PER); vis.forEach((i) => e.target.checked ? sel.add(i.id) : sel.delete(i.id)); render(); return; }
    const tr = e.target.closest("[data-id]"); if (!tr) return; const it = S.items.find((x) => x.id === tr.dataset.id);
    if ("sel" in e.target.dataset) { e.target.checked ? sel.add(it.id) : sel.delete(it.id); tr.classList.toggle("sel", e.target.checked); selbar(); return; }
    if ("price" in e.target.dataset) { const v = parseFloat(e.target.value.replace(",", ".")); patch(it, { price: isNaN(v) ? null : Math.round(v * 100) / 100 }); }
    if ("st" in e.target.dataset) patch(it, { status: e.target.value });
    render();
  });
  $("selbar").addEventListener("click", (e) => { const b = e.target.closest("[data-b]"); if (b) bulk(b.dataset.b); if (e.target.id === "selX") { sel.clear(); render(); } });
  $("selbar").addEventListener("change", (e) => { const t = e.target; if (t.dataset.bulk && t.value) { bulk(t.dataset.bulk, t.value); t.value = ""; } });
  $("dClose").onclick = closeDrawer; $("scrim").onclick = closeDrawer; $("dPrev").onclick = () => step(-1); $("dNext").onclick = () => step(1);
  $("dBody").addEventListener("change", (e) => {
    const it = S.items.find((x) => x.id === drawerId), k = e.target.dataset.k; if (!it || !k) return;
    let v = e.target.type === "checkbox" ? e.target.checked : e.target.value;
    if (k === "price" || k === "buy_price") { v = parseFloat(String(v).replace(",", ".")); v = isNaN(v) ? null : Math.round(v * 100) / 100; }
    if (k === "qty") v = Math.max(0, parseInt(v, 10) || 0);
    if (k === "condition" || k === "location_id") v = v || null;
    if (k === "comment") v = String(v).trim();
    const list = visible(); patch(it, { [k]: v }); render(); nextFix(list, it.id);
  });
  $("dBody").addEventListener("click", async (e) => {
    const it = S.items.find((x) => x.id === drawerId); if (!it) return;
    const vb = e.target.closest("[data-ver]");
    if (vb) { const c = candidatesFor(it.card_key, it.game).find((x) => x.rarity === vb.dataset.ver), list = visible();
      patch(it, { rarity: c.rarity, cm_id: typeof c.cm === "number" && c.cm ? c.cm : null, extra: { ...(it.extra || {}), card: c.card, cm: Array.isArray(c.cm) ? c.cm : undefined } }); render(); if (!nextFix(list, it.id)) toast("Version choisie : " + esc(c.rarity)); return; }
    if (e.target.closest("[data-del]")) { await softDelete([it.id]); S.items = S.items.filter((x) => x.id !== it.id); closeDrawer(); changed(); toast("Carte retirée · <button class=\"lnk\" id=\"undoOne\">Annuler</button>"); $("undoOne")?.addEventListener("click", async () => { await softDelete([it.id], false); await loadAll(); }); }
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") closeDrawer();
    if (!drawerId && hoverBook?.isConnected && !document.querySelector("#csvc.on") && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName) && (e.key === "ArrowRight" || e.key === "ArrowLeft")) { e.preventDefault(); turn(hoverBook, +hoverBook.dataset.at + (e.key === "ArrowRight" ? 1 : -1)); return; }
    if (drawerId && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) { if (e.key === "ArrowRight") step(1); if (e.key === "ArrowLeft") step(-1); }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") { e.preventDefault(); $("q").focus(); }
  });
  $("list").addEventListener("pointerover", (e) => { const b = e.target.closest(".book"); if (b) hoverBook = b; });
  document.addEventListener("pc-open", (e) => drawer(e.detail));   // fiche ouverte depuis une autre page (Accueil)
  onChange(render);
}
