/* SkanR sur ordinateur — Ventes : les cartes en vente par plateforme (Cardmarket, eBay, Vinted, « À vendre »),
   l'anti-double vente (même carte en vente à plusieurs endroits), la vente notée à la main (prix, date, plateforme),
   et le bilan (chiffre, cartes vendues, marge quand le prix d'achat est connu, par plateforme, par mois).
   La publication d'annonces eBay / Vinted viendra avec le compte développeur eBay (voir le rapport du projet). */
import { $, esc, eur, toast, uid, S, ST, SALE, condBadge, rarIcon, imgTag, cote, patch, insertRows, changed, GAMES } from "./store.js";
import { LANG_SHORT } from "../core/games.js";
import { fetchReleve, releveError, analyse, applySales, autoApply, askExtension, PAID_URL, horsCollection } from "./releve.js";

const PF = { cm: "Cardmarket", ebay: "eBay", vinted: "Vinted", avendre: "À vendre" };
const LOGO = { cm: "pf-cardmarket.png", ebay: "pf-ebay.png", vinted: "pf-vinted.png" };
let tab = "ship", pf = "all", period = "month", sellId = null, relLoaded = false;
const logo = (k) => LOGO[k] ? `<img class="pfl" src="../web/${LOGO[k]}" alt="" onerror="this.remove()">` : "";
const same = (it) => [it.game, it.card_key, it.rarity, it.lang, it.condition || "", it.first_ed].join("|");
/* ventes : celles de la collection, plus celles de la relève Cardmarket absentes de la collection (« hors collection ») */
const sold = () => S.items.filter((i) => i.status === "vendu").concat(horsCollection().map((h) => ({ id: "h:" + h.key, hors: true, game: h.game || "", card_key: h.set, code: "", name: h.name,
  set_name: h.set, qty: h.qty, sold_price: h.price, sold_at: h.at, condition: h.cond, lang: h.lang, extra: { sold_on: "cm" } })));
const onSale = () => S.items.filter((i) => i.status === "avendre" || SALE.includes(i.status));

/* même exemplaire (carte, rareté, langue, état, édition) en vente sur deux plateformes ou plus */
function doubles() {
  const m = new Map();
  for (const it of S.items) if (SALE.includes(it.status)) { const k = same(it); if (!m.has(k)) m.set(k, []); m.get(k).push(it); }
  return [...m.values()].filter((l) => new Set(l.map((i) => i.status)).size > 1);
}

function saleTab() {
  const all = onSale(), d = doubles(), list = all.filter((i) => pf === "all" || i.status === pf).sort((a, b) => (cote(b) ?? 0) - (cote(a) ?? 0));
  const n = (k) => all.filter((i) => i.status === k).reduce((a, i) => a + i.qty, 0), v = (k) => all.filter((i) => i.status === k).reduce((a, i) => a + (i.price ?? cote(i) ?? 0) * i.qty, 0);
  const shown = list.slice(0, 200);
  return `<p class="faint" style="font-size:12px;margin:12px 0 -6px">Montants au prix demandé (« Mon prix »), sinon à la cote.</p><div class="pfcards">${["cm", "ebay", "vinted", "avendre"].map((k) => `<button class="pfc${pf === k ? " on" : ""}" data-pf="${k}">${logo(k)}<span><b>${n(k).toLocaleString("fr-FR")}</b><small>${PF[k]} · ${eur(v(k))}</small></span></button>`).join("")}
      <button class="pfc${pf === "all" ? " on" : ""}" data-pf="all"><span><b>${all.reduce((a, i) => a + i.qty, 0).toLocaleString("fr-FR")}</b><small>Tout · ${eur(all.reduce((a, i) => a + (i.price ?? cote(i) ?? 0) * i.qty, 0))}</small></span></button></div>
    ${d.length ? `<div class="issuebar"><i>!</i><div><b>Anti-double vente : ${d.length} carte${d.length > 1 ? "s" : ""} en vente sur plusieurs plateformes</b><small>${d.slice(0, 4).map((l) => `${esc(l[0].name)} (${l.map((i) => PF[i.status]).join(" + ")})`).join(" · ")}${d.length > 4 ? "…" : ""}. Quand elle se vend quelque part, pense à la retirer des autres.</small></div></div>` : ""}
    <div class="tablewrap"><table><thead><tr><th></th><th>Carte</th><th>État · langue</th><th>Plateforme</th><th class="r">Qté</th><th class="r">Cote</th><th class="r">Mon prix</th><th></th></tr></thead><tbody>
    ${shown.map((it) => { const dbl = d.some((l) => l.includes(it));
      return `<tr data-id="${esc(it.id)}"><td><span class="thw" data-open>${imgTag(it)}${it.rarity ? `<span class="rarb">${rarIcon(it.rarity, it.game)}</span>` : ""}</span></td>
        <td><div class="cname"><b>${esc(it.name)}${dbl ? '<span class="dup">aussi ailleurs</span>' : ""}</b><small><span class="setc" title="${esc(it.set_name)}">${esc(it.code || it.card_key)}</span>${it.comment ? " · " + esc(it.comment) : ""}</small></div></td>
        <td>${condBadge(it.condition)} <span class="faint">${esc(LANG_SHORT[it.lang] || it.lang || "")}</span></td>
        <td><select class="tsel" data-move>${["cm", "ebay", "vinted", "avendre"].map((k) => `<option value="${k}"${it.status === k ? " selected" : ""}>${PF[k]}</option>`).join("")}<option value="collection">Retirer de la vente</option></select></td>
        <td class="r">${it.qty}</td><td class="r">${eur(cote(it))}</td><td class="r">${it.price != null ? eur(it.price) : '<span class="faint">—</span>'}</td>
        <td class="r"><button class="btn primary sm" data-sell>Vendue…</button></td></tr>`; }).join("")}
    </tbody></table>${list.length ? (list.length > 200 ? `<p class="faint" style="padding:8px 12px">200 premières sur ${list.length} (les plus chères) · le reste dans la collection, onglet « En vente ».</p>` : "") : '<div class="empty"><b>Rien en vente ici</b>Passe des cartes en « À vendre » ou « En vente » depuis la collection.</div>'}</div>`;
}

/* ---- bilan ---- */
const START = { week: () => Date.now() - 7 * 864e5, month: () => new Date(new Date().getFullYear(), new Date().getMonth(), 1).getTime(), q: () => Date.now() - 92 * 864e5, year: () => new Date(new Date().getFullYear(), 0, 1).getTime(), all: () => 0 };
const soldAt = (i) => new Date(i.sold_at || i.updated_at).getTime();
function bilanTab() {
  const t0 = START[period](), l = sold().filter((i) => soldAt(i) >= t0).sort((a, b) => soldAt(b) - soldAt(a));
  const ca = l.reduce((a, i) => a + (i.sold_price ?? 0) * i.qty, 0), cards = l.reduce((a, i) => a + i.qty, 0), noPrice = l.filter((i) => i.sold_price == null).length;
  const withBuy = l.filter((i) => i.buy_price != null && i.sold_price != null), marge = withBuy.reduce((a, i) => a + (i.sold_price - i.buy_price) * i.qty, 0);
  const byPf = ["cm", "ebay", "vinted", ""].map((k) => [k, l.filter((i) => (i.extra?.sold_on || "") === k).reduce((a, i) => a + (i.sold_price ?? 0) * i.qty, 0)]).filter(([, v]) => v > 0);
  const mx = Math.max(1, ...byPf.map(([, v]) => v));
  const months = []; for (let k = 5; k >= 0; k--) { const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() - k); const a = d.getTime(), b = new Date(d.getFullYear(), d.getMonth() + 1, 1).getTime();
    months.push([d.toLocaleDateString("fr-FR", { month: "short" }), sold().filter((i) => soldAt(i) >= a && soldAt(i) < b).reduce((s, i) => s + (i.sold_price ?? 0) * i.qty, 0), k === 0]); }
  const mm = Math.max(1, ...months.map((m) => m[1]));
  return `<div class="bar2"><div class="seg" id="per">${[["week", "7 jours"], ["month", "Ce mois"], ["q", "3 mois"], ["year", "Cette année"], ["all", "Tout"]].map(([k, lab]) => `<button data-per="${k}" class="${period === k ? "on" : ""}">${lab}</button>`).join("")}</div><span class="spacer"></span><button class="btn ghost sm" id="soldCsv"${l.length ? "" : " disabled"}>Exporter pour la comptabilité (CSV)</button></div>
    <div class="kpis"><div><small>Chiffre d'affaires</small><b>${eur(ca)}</b></div><div><small>Cartes vendues</small><b>${cards}</b></div><div><small>Prix moyen</small><b>${eur(cards ? ca / cards : null)}</b></div>
      <div><small>Marge (prix d'achat connu)</small><b style="color:${marge >= 0 ? "var(--ok)" : "#ff8fa3"}">${withBuy.length ? (marge >= 0 ? "+" : "") + eur(marge) : "—"}</b>${withBuy.length ? `<em class="faint">${withBuy.length} vente${withBuy.length > 1 ? "s" : ""}</em>` : ""}</div>
      <div><small>Ventes sans prix noté</small><b style="color:${noPrice ? "var(--warn)" : "inherit"}">${noPrice}</b></div></div>
    <div class="grid2"><div>
      <div class="box"><h3>Par plateforme</h3>${byPf.length ? `<div class="bars">${byPf.map(([k, v]) => `<div class="brow"><span class="lg">${logo(k)}${k ? PF[k] : "Non précisée"}</span><div class="btrack"><i class="net" style="width:${v / mx * 100}%"></i></div><b>${eur(v)}</b></div>`).join("")}</div>` : '<p class="faint">Aucune vente avec un prix sur cette période.</p>'}</div>
      <div class="box flat"><h3>Ventes <small>${l.length} ligne${l.length > 1 ? "s" : ""}</small></h3><div class="tablewrap" style="border-top:0;margin-top:10px"><table><thead><tr><th></th><th>Carte</th><th>Plateforme</th><th>Date</th><th class="r">Qté</th><th class="r">Vendue</th><th class="r">Achat</th></tr></thead><tbody>
        ${l.slice(0, 150).map((i) => `<tr data-id="${esc(i.id)}"><td><span class="thw" data-open>${imgTag(i)}</span></td><td><div class="cname"><b>${esc(i.name)}${i.hors ? '<span class="dup" title="Vendue sur Cardmarket, absente de ta collection SkanR (autre version, accessoire…) : comptée dans le bilan">hors collection</span>' : ""}</b><small>${esc(i.code || i.card_key)} ${rarIcon(i.rarity, i.game)}</small></div></td>
          <td>${i.extra?.sold_on ? `<span class="lg">${logo(i.extra.sold_on)}${PF[i.extra.sold_on]}</span>` : '<span class="faint">—</span>'}</td><td>${new Date(soldAt(i)).toLocaleDateString("fr-FR")}</td><td class="r">${i.qty}</td>
          <td class="r">${i.sold_price != null ? `<b>${eur(i.sold_price)}</b>` : '<button class="lnk" data-sell>noter le prix</button>'}</td><td class="r">${i.buy_price != null ? eur(i.buy_price) : '<span class="faint">—</span>'}</td></tr>`).join("") || '<tr><td colspan="7" class="faint" style="padding:14px">Aucune vente sur cette période.</td></tr>'}
      </tbody></table></div></div>
    </div><div style="position:sticky;top:0">
      <div class="box"><h3>Chiffre par mois</h3><div class="months">${months.map(([lab, v, cur]) => `<div class="${cur ? "cur" : ""}" style="height:${Math.max(2, v / mm * 100)}%"><em>${v ? Math.round(v) + " €" : ""}</em><span>${lab}</span></div>`).join("")}</div></div>
      <div class="box flat"><h3>D'où viennent les chiffres</h3><p class="faint" style="font-size:12.5px;margin:6px 0 0">Des ventes notées ici (bouton « Vendue… ») ou dans la fiche d'une carte. Les frais et le port ne sont pas encore relevés : ils viendront de l'API eBay et du bilan de BetterCardMarket.</p></div>
    </div></div>`;
}

/* ---- à expédier : la relève des commandes payées (extension BetterCardMarket → programme local → ici) ---- */
const ago = (t) => { const m = Math.round((Date.now() - new Date(t)) / 60000); return m < 1 ? "à l'instant" : m < 60 ? `il y a ${m} min` : m < 1440 ? `il y a ${Math.round(m / 60)} h` : `il y a ${Math.round(m / 1440)} j`; };
function shipTab() {
  const head = (extra) => `<div class="bar2"><span class="faint" style="font-size:13px">${extra}</span><span class="spacer"></span>
    <button class="btn ghost sm" data-rel="read">Relire</button><button class="btn primary sm" data-rel="now" title="Ouvre la page des ventes payées sur Cardmarket : l'extension BetterCardMarket y relève tes commandes (10 à 15 s), puis reviens ici"${relBusy ? " disabled" : ""}>${relBusy ? "Relève en cours…" : "Relever maintenant"}</button></div>`;
  if (!relLoaded) return head("Lecture de la dernière relève…");
  const rel = REL_CACHE, err = releveError();
  if (!rel) return head("") + `<div class="issuebar"><i>!</i><div><b>Relève indisponible</b><small>${esc(err)}</small></div></div>`;
  if (!rel.at) return head("") + `<div class="empty"><b>Pas encore de relève</b>« Relever maintenant » ouvre Cardmarket : l'extension BetterCardMarket lit tes commandes payées et les envoie ici. Ensuite, elle le refait seule une fois par jour quand tu navigues sur Cardmarket.</div>`;
  const blocked = rel.erreur && (!rel.at || rel.erreur_at > rel.at) ? `<div class="issuebar"><i>!</i><div><b>Dernière relève automatique arrêtée : ${esc(rel.erreur)}</b><small>${new Date(rel.erreur_at).toLocaleString("fr-FR", { weekday: "short", hour: "2-digit", minute: "2-digit" })} · ouvre Cardmarket une fois dans Brave (et connecte-toi si besoin), puis « Relever maintenant ». Les relèves automatiques reprennent seules dans 6 h au plus.</small></div></div>` : "";
  const a = analyse(rel), orders = [...a.orders.values()], arts = orders.flat().reduce((s, l) => s + l.qty, 0), tot = orders.flat().reduce((s, l) => s + (l.price || 0) * l.qty, 0);
  const st = (l) => a.done.includes(l) ? '<span class="okt">✓ vendue notée</span>' : a.none.includes(l) ? '<span class="faint">pas dans la collection</span>' : '<span class="dup">à vérifier</span>';
  return head(`Dernière relève : <b>${ago(rel.at)}</b> (${new Date(rel.at).toLocaleString("fr-FR", { weekday: "short", hour: "2-digit", minute: "2-digit" })})`)
    + blocked + `<div class="kpis kp3"><div><small>Commandes à expédier</small><b>${orders.length}</b></div><div><small>Articles</small><b>${arts}</b></div><div><small>Montant</small><b>${eur(tot)}</b></div></div>`
    + (a.doubt.length ? `<div class="box"><h3>À vérifier <small>${a.doubt.length} ligne${a.doubt.length > 1 ? "s" : ""} : plusieurs exemplaires possibles, ou langue / état différents</small></h3>${a.doubt.map(([l, c], k) => `<div class="dline"><b>${esc(l.name)}</b> <span class="faint">${esc(l.set)} · ${esc(l.cond || "")} · ${esc(LANG_SHORT[l.lang] || l.lang)} · ×${l.qty} · ${eur(l.price)}${l.comment ? " · " + esc(l.comment) : ""}</span>
        <span class="dch">${c.slice(0, 4).map(({ i }) => `<button class="btn ghost sm" data-pick="${k}" data-item="${esc(i.id)}" title="${esc(ST[i.status])} · ${esc(i.comment || "sans commentaire")}">${esc(i.condition || "?")} ${esc(LANG_SHORT[i.lang] || i.lang)} ×${i.qty}${i.comment ? " · " + esc(i.comment) : ""}</button>`).join("")}</span></div>`).join("")}</div>` : "")
    + orders.map((ls) => `<div class="order"><div class="oh"><b>Commande ${esc(ls[0].orderId)}</b><span class="faint">${ls.reduce((s, l) => s + l.qty, 0)} article(s) · ${eur(ls.reduce((s, l) => s + (l.price || 0) * l.qty, 0))}</span></div>
        <table><tbody>${ls.map((l) => `<tr><td class="mono" style="color:var(--o);width:110px">${esc(l.comment || "—")}</td><td><b>${esc(l.name)}</b> <span class="faint">${esc(l.set)}</span></td><td>${esc(l.cond || "")} ${esc(LANG_SHORT[l.lang] || l.lang)}${l.first ? " · 1re" : ""}</td><td class="r">×${l.qty}</td><td class="r">${eur(l.price)}</td><td class="r">${st(l)}</td></tr>`).join("")}</tbody></table></div>`).join("")
    + (orders.length ? "" : '<div class="empty"><b>Aucune commande payée en attente</b>Tout est expédié.</div>');
}
let REL_CACHE = null, DOUBT = [], relBusy = false;
async function loadShip(force) {
  REL_CACHE = await fetchReleve(force); relLoaded = true;
  DOUBT = REL_CACHE?.at ? analyse(REL_CACHE).doubt : [];
  if (!$("view-ventes").hidden && tab === "ship") $("vBody").innerHTML = shipTab();
}

export function renderVentes() {
  if (!S.user || $("view-ventes").hidden) return;
  document.querySelectorAll("#vTabs [data-t]").forEach((b) => b.classList.toggle("on", b.dataset.t === tab));
  $("vBody").innerHTML = tab === "ship" ? shipTab() : tab === "sale" ? saleTab() : bilanTab();
  if (tab === "ship" && !relLoaded) loadShip();
}
/** à l'ouverture de la page : relit la relève et note seul ce qui est sûr */
export async function openVentes() { relLoaded = false; renderVentes(); await autoApply(true); await loadShip(); }

/* ---- vendre : prix, quantité (une partie seulement : la ligne est coupée en deux), date, plateforme ---- */
function openSell(id) {
  const it = S.items.find((x) => x.id === id); if (!it) return; sellId = id;
  const on = SALE.includes(it.status) ? it.status : it.extra?.sold_on || "cm";
  $("mSell").querySelector(".mbox").innerHTML = `<h3>Vendue : ${esc(it.name)}</h3><p>${esc(it.code || it.card_key)} · ${esc(LANG_SHORT[it.lang] || it.lang)} · ${it.condition || "état ?"} · cote ${eur(cote(it))}</p>
    <div class="form2"><div class="fld"><label>Prix de vente (€, par carte)</label><input id="sPrice" inputmode="decimal" value="${String(it.sold_price ?? it.price ?? cote(it) ?? "").replace(".", ",")}"></div>
      <div class="fld"><label>Quantité vendue</label><input id="sQty" type="number" min="1" max="${it.qty}" value="${it.qty}"${it.status === "vendu" ? " disabled" : ""}></div>
      <div class="fld"><label>Plateforme</label><select id="sOn">${["cm", "ebay", "vinted"].map((k) => `<option value="${k}"${on === k ? " selected" : ""}>${PF[k]}</option>`).join("")}<option value="">Autre (main propre…)</option></select></div>
      <div class="fld"><label>Date</label><input id="sDate" type="date" value="${new Date(it.sold_at || Date.now()).toISOString().slice(0, 10)}"></div></div>
    <div class="mfoot"><button class="btn ghost" data-close>Annuler</button><button class="btn primary" id="sGo">Enregistrer la vente</button></div>`;
  $("mSell").classList.add("show"); $("sPrice").focus(); $("sPrice").select();
}
async function saveSell() {
  const it = S.items.find((x) => x.id === sellId); if (!it) return;
  const price = parseFloat($("sPrice").value.replace(",", ".")), q = Math.min(it.qty, Math.max(1, parseInt($("sQty").value, 10) || it.qty));
  const ch = { status: "vendu", sold_price: isNaN(price) ? null : Math.round(price * 100) / 100, sold_at: new Date($("sDate").value + "T12:00:00").toISOString(), extra: { ...(it.extra || {}), sold_on: $("sOn").value || undefined } };
  try {
    if (it.status !== "vendu" && q < it.qty) {   // une partie vendue : la ligne garde le reste, une nouvelle ligne « vendue » est créée
      const { id, created_at, updated_at, ...rest } = it;
      const [row] = await insertRows([{ ...rest, ...ch, id: uid(), qty: q }], { ignoreDuplicates: false });
      S.items.unshift(row); patch(it, { qty: it.qty - q });
    } else patch(it, ch);
    $("mSell").classList.remove("show"); changed();
    toast(`Vente enregistrée : ${q} × ${esc(it.name)}${ch.sold_price != null ? " à " + eur(ch.sold_price) : ""}`);
  } catch (e) { toast("Non enregistrée : " + esc(e.message || e)); }
}
function soldCsv() {
  const t0 = START[period](), l = sold().filter((i) => soldAt(i) >= t0).sort((a, b) => soldAt(a) - soldAt(b));
  const q = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  const rows = [["Date", "Carte", "Code", "Jeu", "Plateforme", "Quantité", "Prix unitaire", "Total", "Prix d'achat unitaire"].map(q).join(";"),
    ...l.map((i) => [new Date(soldAt(i)).toLocaleDateString("fr-FR"), i.name, i.code || i.card_key, GAMES[i.game]?.name || i.game, PF[i.extra?.sold_on] || "", i.qty,
      i.sold_price != null ? String(i.sold_price).replace(".", ",") : "", i.sold_price != null ? String(Math.round(i.sold_price * i.qty * 100) / 100).replace(".", ",") : "", i.buy_price != null ? String(i.buy_price).replace(".", ",") : ""].map(q).join(";"))];
  const a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(new Blob(["﻿" + rows.join("\r\n")], { type: "text/csv" })), download: `ventes-skanr-${new Date().toISOString().slice(0, 10)}.csv` });
  document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

export function mountVentes() {
  $("vTabs").onclick = (e) => { const b = e.target.closest("[data-t]"); if (b) { tab = b.dataset.t; renderVentes(); } };
  const body = $("vBody");
  body.addEventListener("click", (e) => {
    const rl = e.target.closest("[data-rel]");
    if (rl?.dataset.rel === "now") { relBusy = true; renderVentes();
      askExtension(REL_CACHE).then(async (r) => {
        relBusy = false;
        if (!r || r.ouvrir) { toast(r?.ouvrir ? "La relève se fait depuis Cardmarket : la page des ventes payées s'ouvre, reviens ici ensuite" : "Extension BetterCardMarket injoignable depuis le site : Cardmarket s'ouvre pour faire la relève"); window.open(PAID_URL + "#skanr-releve", "_blank", "noopener"); renderVentes(); return; }
        toast(r.ok ? `Relève : ${esc(r.message)}` : `Relève arrêtée : ${esc(r.message)}`);
        await new Promise((x) => setTimeout(x, 600)); relLoaded = false; await autoApply(true); await loadShip(); });
      return; }
    if (rl) { relLoaded = false; renderVentes(); autoApply(true).then(() => loadShip()); return; }
    const pk = e.target.closest("[data-pick]"); if (pk) { const [l] = DOUBT[+pk.dataset.pick] || [], it = S.items.find((x) => x.id === pk.dataset.item);
      if (l && it) applySales([[l, it]]).then(() => { toast(`Vente notée : ${esc(l.name)}`); loadShip(); }).catch((er) => toast("Non notée : " + esc(er.message || er))); return; }
    const p = e.target.closest("[data-pf]"); if (p) { pf = p.dataset.pf; renderVentes(); return; }
    const pr = e.target.closest("[data-per]"); if (pr) { period = pr.dataset.per; renderVentes(); return; }
    if (e.target.id === "soldCsv") { soldCsv(); return; }
    const tr = e.target.closest("tr[data-id]"); if (!tr) return;
    if (e.target.closest("[data-sell]")) { openSell(tr.dataset.id); return; }
    if (e.target.closest("[data-open]")) { location.hash = "#collection"; setTimeout(() => document.dispatchEvent(new CustomEvent("pc-open", { detail: tr.dataset.id })), 50); }
  });
  body.addEventListener("change", (e) => { const s = e.target.closest("[data-move]"); if (!s) return; const it = S.items.find((x) => x.id === s.closest("tr").dataset.id); if (!it) return;
    patch(it, { status: s.value }); changed(); toast(s.value === "collection" ? "Retirée de la vente" : `Passée en « ${ST[s.value]} »`); });
  $("mSell").addEventListener("click", (e) => { if (e.target.id === "sGo") saveSell(); if (e.target === $("mSell") || e.target.closest("[data-close]")) $("mSell").classList.remove("show"); });
  $("mSell").addEventListener("keydown", (e) => { if (e.key === "Enter") saveSell(); if (e.key === "Escape") $("mSell").classList.remove("show"); });
}
