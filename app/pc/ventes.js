import { _t, LOCALE } from "../i18n/i18n.js?v=1";
/* SkanR sur ordinateur — Ventes : les cartes en vente par plateforme (Cardmarket, eBay, Vinted, « À vendre »),
   l'anti-double vente (même carte en vente à plusieurs endroits), la vente notée à la main (prix, date, plateforme),
   et le bilan (chiffre, cartes vendues, marge quand le prix d'achat est connu, par plateforme, par mois).
   eBay (ebaysell.js) : « Synchroniser eBay » publie, met à jour ou retire les annonces selon la collection ;
   les ventes eBay sont notées seules à l'ouverture de la page. Vinted : plus tard. */
import { $, esc, eur, toast, uid, S, ST, SALE, condBadge, rarIcon, foilIcon, imgTag, imgHd, cote, patch, insertRows, changed, GAMES, ask, nameIn } from "./store.js";
import { LANG_SHORT, langView } from "../core/games.js";
import { fetchReleve, releveError, analyse, applySales, autoApply, askExtension, PAID_URL, horsCollection, fetchAdresses, adresses, askEtiquette, lines as relLines, fetchSuivis, suivis, suivisErreurs, syncSuivis, donnerSuivis, veilleEtat } from "./releve.js";
import { parseComment, isBinder, binderStats } from "./binders.js";
import { ebayStatus, sellerReady } from "./ebay.js";
import { publishItem, withdrawItem, blockers, priceOf, basePrice, listingUrl, ebaySales } from "./ebaysell.js";

const PF = { cm: "Cardmarket", ebay: "eBay", vinted: "Vinted", avendre: _t("pc.vendre") };
const LOGO = { cm: "pf-cardmarket.png", ebay: "pf-ebay.png", vinted: "pf-vinted.png" };
let tab = "ship", pf = "all", period = "month", sellId = null, relLoaded = false;
const logo = (k) => LOGO[k] ? `<img class="pfl" src="../icons/brands/${LOGO[k]}" alt="" onerror="this.remove()">` : "";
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

/* ---- eBay : la collection fait foi ; on compare avec ce qui est en ligne (extra.ebay = { listing, offer, qty, price, env }) ---- */
let EB = { busy: "", st: null };
const ebOf = (it) => it.extra?.ebay;
function ebayPlan() {
  const pub = [], upd = [], del = [], live = [], blocked = [];
  for (const it of S.items) {
    const e = ebOf(it);
    if (it.status === "ebay") {
      const b = blockers(it);
      if (!e?.listing) (b.length ? blocked : pub).push(it);
      else { live.push(it); if (!b.length && (e.qty !== it.qty || e.price !== priceOf(it))) upd.push(it); }
    } else if (e?.listing && !(it.status === "vendu" && it.extra?.sold_on === "ebay")) del.push(it);   // plus en vente sur eBay (retirée, vendue ailleurs)
  }
  return { pub, upd, del, live, blocked };
}
function ebayBar() {
  const p = ebayPlan(), todo = p.pub.length + p.upd.length + p.del.length;
  if (pf !== "ebay" && !todo && !p.blocked.length) return "";
  const st = EB.st, env = st?.env === "sandbox" ? ' <span class="faint">' + _t("pc.testSandbox") + '</span>' : "";
  const head = !st ? '<span class="faint">' + _t("pc.lectureDuCompteEbay") + '</span>'
    : !st.connected ? `<span>${_t("pc.aucunCompteEbayRelie2")}</span> <a class="lnk" href="#reglages">${_t("pc.leRelierDansReglages")}</a>`
    : !st.ready ? `<span>${_t("pc.compteEbayPreparerLieuExpedition")}</span> <a class="lnk" href="#reglages">${_t("pc.reglages2")}</a>`
    : `<span>${_t("pc.enLigne2", p.live.length, env, p.pub.length ? _t("pc.publier2", p.pub.length) : "", p.upd.length ? _t("pc.mettreJour3", p.upd.length) : "", p.del.length ? _t("pc.retirer2", p.del.length) : "")}</span>`;
  const btn = st?.ready && todo ? `<button class="btn primary sm" data-ebsync${EB.busy ? " disabled" : ""}>${EB.busy || _t("pc.synchroniserEbay", todo)}</button>` : "";
  const bl = p.blocked.length ? _t("pc.cartePasPubliable", p.blocked.length, p.blocked.length > 1 ? "s" : "", p.blocked.length > 1 ? "s" : "", p.blocked.slice(0, 4).map((i) => `${esc(i.name)} (${blockers(i).join(", ")})`).join(" · "), p.blocked.length > 4 ? "…" : "") : "";
  return `<div class="ebbar">${logo("ebay")}<div>${head}${bl}</div>${btn}</div>`;
}
const ebCell = (it) => { const e = ebOf(it); if (it.status !== "ebay") return "";
  if (e?.listing) return ` <a class="eblink" href="${listingUrl(e.listing, e.env)}" target="_blank" rel="noopener" title="${_t("pc.voirAnnonceSurEbay")}">${_t("pc.enLigne")}</a>`;
  const b = blockers(it); return b.length ? ` <span class="ebwait" title="${esc(b.join(", "))}">${_t("pc.bloquee")}</span>` : ' <span class="ebwait">' + _t("pc.publier") + '</span>'; };

async function ebaySync() {
  const p = ebayPlan(), st = await sellerReady(true); EB.st = st;
  if (!st.ready) { toast(_t("pc.compteEbayPreparerDansReglages")); renderVentes(); return; }
  const jobs = [...p.del.map((it) => ["del", it]), ...p.upd.map((it) => ["pub", it]), ...p.pub.map((it) => ["pub", it])], errs = [];
  let done = 0;
  for (const [k, it] of jobs) {
    EB.busy = `eBay… ${++done}/${jobs.length}`; if (!$("view-ventes").hidden) { const b = document.querySelector("[data-ebsync]"); if (b) b.textContent = EB.busy; }
    try {
      if (k === "del") { await withdrawItem(it); const { ebay, ...extra } = it.extra || {}; patch(it, { extra }); }
      else { const r = await publishItem(it, st); patch(it, { extra: { ...(it.extra || {}), ebay: { ...r, qty: it.qty, price: priceOf(it) } } }); }
    } catch (e) { errs.push(`${it.name} : ${e.message}`); }
  }
  EB.busy = ""; changed(); renderVentes();
  toast(errs.length ? _t("pc.ebayFait", jobs.length - errs.length, jobs.length, esc(errs[0]), errs.length > 1 ? ` (+${errs.length - 1})` : "") : _t("pc.ebayJourOperation", jobs.length, jobs.length > 1 ? "s" : ""), errs.length ? 9000 : 3000);
}

/* ventes eBay : chaque ligne de commande d'une carte SkanR est notée une fois (extra.ebay_line) */
let ebSalesAt = 0;
async function ebayRelSales(force) {
  if (!force && Date.now() - ebSalesAt < 5 * 60e3) return; ebSalesAt = Date.now();
  let lines; try { if (!(await ebayStatus()).connected) return; lines = await ebaySales(90); } catch { return; }
  const seen = new Set(S.items.map((i) => i.extra?.ebay_line).filter(Boolean)); let n = 0;
  for (const l of lines) {
    if (l.cancelled || seen.has(l.line)) continue;
    const it = S.items.find((x) => x.id === l.id && x.status !== "vendu"); if (!it) continue;
    const q = Math.min(it.qty, l.qty), ch = { status: "vendu", sold_price: Math.round(l.price * 100) / 100, sold_at: l.at,
      extra: { ...(it.extra || {}), sold_on: "ebay", ebay_line: l.line, ebay_order: l.order } };
    try {
      if (q < it.qty) { const { id, created_at, updated_at, ...rest } = it;
        const [row] = await insertRows([{ ...rest, ...ch, id: uid(), qty: q }], { ignoreDuplicates: false }); S.items.unshift(row);
        patch(it, { qty: it.qty - q, extra: { ...(it.extra || {}), ebay: ebOf(it) && { ...ebOf(it), qty: it.qty - q } } });   // eBay a déjà baissé la quantité en ligne
      } else patch(it, ch);
      n++;
    } catch (e) { console.warn("vente eBay", e); }
  }
  if (n) { changed(); toast(_t("pc.venteEbayNotee", n, n > 1 ? "s" : "", n > 1 ? "s" : "")); }
}

function saleTab() {
  const all = onSale(), d = doubles(), list = all.filter((i) => pf === "all" || i.status === pf).sort((a, b) => (cote(b) ?? 0) - (cote(a) ?? 0));
  const n = (k) => all.filter((i) => i.status === k).reduce((a, i) => a + i.qty, 0), v = (k) => all.filter((i) => i.status === k).reduce((a, i) => a + (i.price ?? cote(i) ?? 0) * i.qty, 0);
  const shown = list.slice(0, 200);
  return `<div style="display:flex;justify-content:flex-end;margin:10px 0 -4px"><a class="btn sm" href="#io/import?mode=stock">${_t("pc.majStockCardmarket")}</a></div><p class="faint" style="font-size:12px;margin:12px 0 -6px">${_t("pc.montantsAuPrixDemandeMon")}</p><div class="pfcards">${["cm", "ebay", "vinted", "avendre"].map((k) => `<button class="pfc${pf === k ? " on" : ""}" data-pf="${k}">${logo(k)}<span><b>${n(k).toLocaleString(LOCALE)}</b><small>${PF[k]} · ${eur(v(k))}</small></span></button>`).join("")}
      <button class="pfc${pf === "all" ? " on" : ""}" data-pf="all"><span>${_t("pc.tout2", all.reduce((a, i) => a + i.qty, 0).toLocaleString(LOCALE), eur(all.reduce((a, i) => a + (i.price ?? cote(i) ?? 0) * i.qty, 0)))}</span></button></div>
    ${ebayBar()}
    ${d.length ? `<div class="issuebar"><i>!</i><div>${_t("pc.antiDoubleVenteCarteEn", d.length, d.length > 1 ? "s" : "", d.slice(0, 4).map((l) => `${esc(l[0].name)} (${l.map((i) => PF[i.status]).join(" + ")})`).join(" · "), d.length > 4 ? "…" : "")}</div></div>` : ""}
    <div class="tablewrap"><table><thead><tr><th></th><th>${_t("pc.carte")}</th><th>${_t("pc.etatLangue")}</th><th>${_t("pc.plateforme")}</th><th class="r">${_t("pc.qte")}</th><th class="r">${_t("pc.cote2")}</th><th class="r">${_t("pc.monPrix2")}</th>${pf === "ebay" ? '<th class="r" title="' + _t("pc.prixSurEbayPartDe") + '">' + _t("pc.prixEbay3") + '</th>' : ""}<th></th></tr></thead><tbody>
    ${shown.map((it) => { const dbl = d.some((l) => l.includes(it));
      return `<tr data-id="${esc(it.id)}"><td><span class="thw" data-open>${imgTag(it)}${foilIcon(it)}${it.rarity ? `<span class="rarb">${rarIcon(it.rarity, it.game)}</span>` : ""}</span></td>
        <td><div class="cname"><b>${esc(nameIn(it))}${dbl ? '<span class="dup">' + _t("pc.aussiAilleurs") + '</span>' : ""}</b><small><span class="setc" title="${esc(it.set_name)}">${esc(it.code || it.card_key)}</span>${it.comment ? " · " + esc(it.comment) : ""}</small></div></td>
        <td>${condBadge(it.condition)} <span class="faint">${esc(LANG_SHORT[langView(it)] || langView(it) || "")}</span></td>
        <td><select class="tsel" data-move>${["cm", "ebay", "vinted", "avendre"].map((k) => `<option value="${k}"${it.status === k ? " selected" : ""}>${PF[k]}</option>`).join("")}<option value="collection">${_t("pc.retirerDeLaVente")}</option></select>${ebCell(it)}</td>
        <td class="r">${it.qty}</td><td class="r">${eur(cote(it))}</td><td class="r">${it.price != null ? eur(it.price) : '<span class="faint">—</span>'}</td>
        ${pf === "ebay" ? `<td class="r"><input class="in2 ebprice" data-ebprice inputmode="decimal" size="6" value="${it.extra?.ebay_price != null ? String(it.extra.ebay_price).replace(".", ",") : ""}" placeholder="${(() => { const b = basePrice(it); return b == null ? "—" : b.toFixed(2).replace(".", ","); })()}"${ebOf(it)?.listing && ebOf(it).price != null ? ` title="En ligne à ${eur(ebOf(it).price)}"` : ""}></td>` : ""}
        <td class="r">${ebOf(it)?.listing && it.status === "ebay" ? `<button class="btn ghost sm" data-ebdel title="${_t("pc.termineAnnonceSurEbayLa")}">${_t("pc.retirerEbay")}</button> `
          : (it.status === "avendre" || it.status === "ebay") ? (() => { const b = blockers(it); return `<button class="btn ghost sm" data-ebpub${b.length ? _t("pc.disabledTitlePasPubliable", esc(b.join(", "))) : ` title="Publie l'annonce sur eBay maintenant${it.status === "avendre" ? _t("pc.laCartePasseEnEbay") : ""}"`}>${_t("pc.publierSurEbay")}</button> `; })() : ""}<button class="btn primary sm" data-sell>${_t("pc.vendue3")}</button></td></tr>`; }).join("")}
    </tbody></table>${list.length ? (list.length > 200 ? `<p class="faint" style="padding:8px 12px">${_t("pc.200PremieresSurLesPlus", list.length)}</p>` : "") : '<div class="empty">' + _t("pc.rienEnVenteIciPasse") + '</div>'}</div>`;
}

/* ---- bilan ---- */
const START = { week: () => Date.now() - 7 * 864e5, month: () => new Date(new Date().getFullYear(), new Date().getMonth(), 1).getTime(), q: () => Date.now() - 92 * 864e5, year: () => new Date(new Date().getFullYear(), 0, 1).getTime(), all: () => 0 };
/* bilan Cardmarket de l'extension (transactions + détail des commandes), via son programme local, sans les pseudos */
let BIL = null, BILt = 0, BILload = null;
function loadBilan(force) {
  if (BILload || (!force && Date.now() - BILt < 60000)) return BILload;
  return (BILload = fetch("http://127.0.0.1:8790/api/bilan", { headers: { "X-SkanR": "1" }, cache: "no-store", signal: AbortSignal.timeout(3000) })
    .then((r) => (r.ok ? r.json() : null)).catch(() => null)
    .then((b) => { BIL = b?.maj ? b : null; BILt = Date.now(); BILload = null; if (!$("view-ventes").hidden && tab === "bilan") renderVentes(); }));
}
/** pour la page Comptabilité (compta.js) : bilan Cardmarket du programme local, chargé à la demande */
export const bilanCM = () => BIL;
export const chargerBilan = (force) => loadBilan(force);
/* date de la vente : celle du paiement de la commande Cardmarket quand le bilan la connaît, sinon celle notée */
export const soldAt = (i) => { const p = BIL?.cmds?.[i.extra?.cm_order_id]?.payee; return new Date(p ? p + "T12:00:00" : i.sold_at || i.updated_at).getTime(); };
/** commandes Cardmarket du bilan payées depuis t0 : nombre, articles, port, commissions, net reçu, par pays */
function cmBilan(t0) {
  if (!BIL) return null;
  const fees = new Map(); for (const t of BIL.trans || []) if (t.cmd && t.m < 0) fees.set(t.cmd, (fees.get(t.cmd) || 0) - t.m);
  const o = Object.entries(BIL.cmds || {}).filter(([, c]) => c.payee && new Date(c.payee + "T12:00:00").getTime() >= t0);
  const sum = (f) => o.reduce((s, x) => s + (f(x) || 0), 0), pays = new Map();
  for (const [, c] of o) pays.set(c.pays || "?", (pays.get(c.pays || "?") || 0) + (c.val || 0));
  const commission = sum(([id]) => fees.get(id)), tot = sum(([, c]) => c.tot);
  return { n: o.length, val: sum(([, c]) => c.val), port: sum(([, c]) => c.port), commission, net: tot - commission, cartes: sum(([, c]) => (c.art || []).reduce((s, a) => s + (a[1] || 1), 0)),
    pays: [...pays].sort((a, b) => b[1] - a[1]) };
}
function bilanTab() {
  const t0 = START[period](), l = sold().filter((i) => soldAt(i) >= t0).sort((a, b) => soldAt(b) - soldAt(a));
  const ca = l.reduce((a, i) => a + (i.sold_price ?? 0) * i.qty, 0), cards = l.reduce((a, i) => a + i.qty, 0), noPrice = l.filter((i) => i.sold_price == null).length;
  const withBuy = l.filter((i) => i.buy_price != null && i.sold_price != null), marge = withBuy.reduce((a, i) => a + (i.sold_price - i.buy_price) * i.qty, 0);
  const byPf = ["cm", "ebay", "vinted", ""].map((k) => [k, l.filter((i) => (i.extra?.sold_on || "") === k).reduce((a, i) => a + (i.sold_price ?? 0) * i.qty, 0)]).filter(([, v]) => v > 0);
  const mx = Math.max(1, ...byPf.map(([, v]) => v));
  const months = []; for (let k = 5; k >= 0; k--) { const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() - k); const a = d.getTime(), b = new Date(d.getFullYear(), d.getMonth() + 1, 1).getTime();
    months.push([d.toLocaleDateString(LOCALE, { month: "short" }), sold().filter((i) => soldAt(i) >= a && soldAt(i) < b).reduce((s, i) => s + (i.sold_price ?? 0) * i.qty, 0), k === 0]); }
  const mm = Math.max(1, ...months.map((m) => m[1]));
  return `<div class="bar2"><div class="seg" id="per">${[["week", "7 jours"], ["month", _t("pc.ceMois")], ["q", "3 mois"], ["year", _t("pc.cetteAnnee")], ["all", _t("pc.tout")]].map(([k, lab]) => `<button data-per="${k}" class="${period === k ? "on" : ""}">${lab}</button>`).join("")}</div><span class="spacer"></span><button class="btn ghost sm" id="soldCsv"${l.length ? "" : " disabled"}>${_t("pc.exporterPourLaComptabiliteCsv")}</button></div>
    <div class="kpis"><div>${_t("pc.chiffreAffaires", eur(ca))}</div><div>${_t("pc.cartesVendues", cards)}</div><div>${_t("pc.prixMoyen", eur(cards ? ca / cards : null))}</div>
      <div>${_t("pc.margePrixAchatConnu", marge >= 0 ? "var(--ok)" : "#ff8fa3", withBuy.length ? (marge >= 0 ? "+" : "") + eur(marge) : "—", withBuy.length ? `<em class="faint">${withBuy.length} vente${withBuy.length > 1 ? "s" : ""}</em>` : "")}</div>
      <div>${_t("pc.ventesSansPrixNote", noPrice ? "var(--warn)" : "inherit", noPrice)}</div></div>
    <div class="grid2"><div>
      <div class="box"><h3>${_t("pc.parPlateforme")}</h3>${byPf.length ? `<div class="bars">${byPf.map(([k, v]) => `<div class="brow"><span class="lg">${logo(k)}${k ? PF[k] : _t("pc.nonPrecisee")}</span><div class="btrack"><i class="net" style="width:${v / mx * 100}%"></i></div><b>${eur(v)}</b></div>`).join("")}</div>` : '<p class="faint">' + _t("pc.aucuneVenteAvecUnPrix") + '</p>'}</div>
      <div class="box flat"><h3>${_t("pc.ventesLigne", l.length, l.length > 1 ? "s" : "")}</h3><div class="tablewrap" style="border-top:0;margin-top:10px"><table><thead><tr><th></th><th>${_t("pc.carte")}</th><th>${_t("pc.plateforme")}</th><th>${_t("pc.date")}</th><th class="r">${_t("pc.qte")}</th><th class="r">${_t("pc.vendue")}</th><th class="r">${_t("pc.achat")}</th></tr></thead><tbody>
        ${l.slice(0, 150).map((i) => `<tr data-id="${esc(i.id)}"><td><span class="thw" data-open>${imgTag(i)}</span></td><td><div class="cname"><b>${esc(nameIn(i))}${i.hors ? '<span class="dup" title="' + _t("pc.vendueSurCardmarketAbsenteDe") + '">' + _t("pc.horsCollection3") + '</span>' : ""}</b><small>${esc(i.code || i.card_key)} ${rarIcon(i.rarity, i.game)}${foilIcon(i)}</small></div></td>
          <td>${i.extra?.sold_on ? `<span class="lg">${logo(i.extra.sold_on)}${PF[i.extra.sold_on]}</span>` : '<span class="faint">—</span>'}</td><td>${new Date(soldAt(i)).toLocaleDateString(LOCALE)}</td><td class="r">${i.qty}</td>
          <td class="r">${i.sold_price != null ? `<b>${eur(i.sold_price)}</b>` : '<button class="lnk" data-sell>' + _t("pc.noterLePrix") + '</button>'}</td><td class="r">${i.buy_price != null ? eur(i.buy_price) : '<span class="faint">—</span>'}</td></tr>`).join("") || '<tr><td colspan="7" class="faint" style="padding:14px">' + _t("pc.aucuneVenteSurCettePeriode") + '</td></tr>'}
      </tbody></table></div></div>
    </div><div style="position:sticky;top:0">
      <div class="box"><h3>${_t("pc.chiffreParMois")}</h3><div class="months">${months.map(([lab, v, cur]) => `<div class="${cur ? "cur" : ""}" style="height:${Math.max(2, v / mm * 100)}%"><em>${v ? Math.round(v) + " €" : ""}</em><span>${lab}</span></div>`).join("")}</div></div>
      ${(() => { const b = cmBilan(t0); if (!b) return `<div class="box"><h3>${_t("pc.cardmarketFraisEtPays")}</h3><p class="faint" style="font-size:12.5px;margin:6px 0 0">${BILload ? _t("pc.lectureDuBilan") : _t("pc.pasDeBilanCardmarketSur")}</p></div>`;
        const mx = Math.max(1, ...b.pays.map((p) => p[1]));
        return `<div class="box"><h3>${_t("pc.cardmarketFraisEtPaysBilan", new Date(BIL.maj).toLocaleDateString(LOCALE, { day: "numeric", month: "short" }))}</h3>
          <div class="cmb"><div>${_t("pc.commandes", b.n)}</div><div>${_t("pc.articles", eur(b.val))}</div><div>${_t("pc.portEncaisse", eur(b.port))}</div><div>${_t("pc.commissions", eur(b.commission))}</div><div class="wide">${_t("pc.netRecuSurTonCompte", eur(b.net))}</div></div>
          ${b.pays.length ? `<h4 class="sub4">${_t("pc.parPays")}</h4><div class="bars">${b.pays.slice(0, 8).map(([p, v]) => `<div class="brow"><span class="lg">${esc(p)}</span><div class="btrack"><i class="net" style="width:${v / mx * 100}%"></i></div><b>${eur(v)}</b></div>`).join("")}</div>` : ""}</div>`; })()}
      <div class="box flat"><h3>${_t("pc.ouViennentLesChiffres")}</h3><p class="faint" style="font-size:12.5px;margin:6px 0 0">${_t("pc.ventesCardmarketReleveDesCommandes")}</p></div>
    </div></div>`;
}

/* ---- à expédier : la relève des commandes payées (extension BetterCardMarket → programme local → ici) ---- */
const ago = (t) => { const m = Math.round((Date.now() - new Date(t)) / 60000); return m < 1 ? _t("pc.instant") : m < 60 ? _t("pc.ilMin", m) : m < 1440 ? _t("pc.il2", Math.round(m / 60)) : _t("pc.il", Math.round(m / 1440)); };
function shipTab() {
  const head = (extra) => `<div class="bar2"><span class="faint" style="font-size:13px">${extra}</span><span class="spacer"></span>
    ${SUIVIS_A_FAIRE ? `<button class="btn sm" data-suivis title="${_t("pc.ouvreCardmarketExtensionSaisitChaque")}">${_t("pc.saisirSuiviSurCardmarket", SUIVIS_A_FAIRE, SUIVIS_A_FAIRE > 1 ? "s" : "")}</button>` : ""}<button class="btn ghost sm" data-rel="read">${_t("pc.relire2")}</button><button class="btn primary sm" data-rel="now" title="${_t("pc.ouvreLaPageDesVentes")}"${relBusy ? " disabled" : ""}>${relBusy ? _t("pc.releveEnCours") : _t("pc.releverMaintenant")}</button></div>`;
  if (!relLoaded) return head(_t("pc.lectureDeLaDerniereReleve"));
  const rel = REL_CACHE, err = releveError();
  if (!rel) return head("") + `<div class="issuebar"><i>!</i><div>${_t("pc.releveIndisponible", esc(err))}</div></div>`;
  if (!rel.at) return head("") + `<div class="empty">${_t("pc.pasEncoreDeReleveRelever")}</div>`;
  const blocked = rel.erreur && (!rel.at || rel.erreur_at > rel.at) ? `<div class="issuebar"><i>!</i><div>${_t("pc.derniereReleveAutomatiqueArreteeOuvre", esc(rel.erreur), new Date(rel.erreur_at).toLocaleString(LOCALE, { weekday: "short", hour: "2-digit", minute: "2-digit" }))}</div></div>` : "";
  const a = analyse(rel), orders = [...a.orders.values()], arts = orders.flat().reduce((s, l) => s + l.qty, 0), tot = orders.flat().reduce((s, l) => s + (l.price || 0) * l.qty, 0);
  const st = (l) => a.done.includes(l) ? '<span class="okt">' + _t("pc.vendueNotee") + '</span>' : a.none.includes(l) ? '<span class="faint">' + _t("pc.pasDansLaCollection") + '</span>' : '<span class="dup">' + _t("pc.verifier5") + '</span>';
  return head(_t("pc.derniereReleve", ago(rel.at), new Date(rel.at).toLocaleString(LOCALE, { weekday: "short", hour: "2-digit", minute: "2-digit" }), veilleTxt()))
    + blocked + `<div class="kpis kp3"><div>${_t("pc.commandesExpedier2", orders.length)}</div><div>${_t("pc.articles", arts)}</div><div>${_t("pc.montant3", eur(tot))}</div></div>`
    + (a.doubt.length ? `<div class="box"><h3>${_t("pc.verifierLignePlusieursExemplairesPossibles", a.doubt.length, a.doubt.length > 1 ? "s" : "")}</h3>${a.doubt.map(([l, c], k) => `<div class="dline"><b>${esc(l.name)}</b> <span class="faint">${esc(l.set)} · ${esc(l.cond || "")} · ${esc(LANG_SHORT[l.lang] || l.lang)} · ×${l.qty} · ${eur(l.price)}${l.comment ? " · " + esc(l.comment) : ""}</span>
        <span class="dch">${c.slice(0, 4).map(({ i }) => `<button class="btn ghost sm" data-pick="${k}" data-item="${esc(i.id)}" title="${esc(ST[i.status])} · ${esc(i.comment || _t("pc.sansCommentaire2"))}">${esc(i.condition || "?")} ${esc(LANG_SHORT[i.lang] || i.lang)} ×${i.qty}${i.comment ? " · " + esc(i.comment) : ""}</button>`).join("")}</span></div>`).join("")}</div>` : "")
    + picking(a, orders, st)
    + (orders.length ? "" : '<div class="empty">' + _t("pc.aucuneCommandePayeeEnAttente") + '</div>');
}
let REL_CACHE = null, DOUBT = [], relBusy = false;

/* ---- préparation des commandes : cocher chaque article pris, par emplacement (tous les CM1, puis CM2…) ou par commande ---- */
let shipView = localStorage.getItem("pc-ship-view") || "loc";
const PICK = "pc-picked", nat = new Intl.Collator("fr", { numeric: true, sensitivity: "base" });
const picked = () => { try { return new Set(JSON.parse(localStorage.getItem(PICK) || "[]")); } catch { return new Set(); } };
const savePicked = (set) => localStorage.setItem(PICK, JSON.stringify([...set]));
/* drapeaux dessinés (Windows n'affiche pas les drapeaux emoji), comme la page Commandes du Comptoir */
const bands = (c, v) => c.map((col, i) => v ? `<rect x="${i}" width="1" height="2" fill="${col}"/>` : `<rect y="${i * 2 / 3}" width="3" height=".67" fill="${col}"/>`).join("");
const FLAGS = { French: [_t("pc.francais"), bands(["#0055a4", "#fff", "#ef4135"], true)],
  English: [_t("pc.anglais"), '<rect width="3" height="2" fill="#012169"/><path d="M0 0l3 2M3 0L0 2" stroke="#fff" stroke-width=".45"/><path d="M0 0l3 2M3 0L0 2" stroke="#c8102e" stroke-width=".18"/><path d="M1.5 0v2M0 1h3" stroke="#fff" stroke-width=".7"/><path d="M1.5 0v2M0 1h3" stroke="#c8102e" stroke-width=".4"/>'],
  German: [_t("pc.allemand"), bands(["#000", "#dd0000", "#ffce00"])], Italian: [_t("pc.italien"), bands(["#008c45", "#fff", "#cd212a"], true)],
  Spanish: [_t("pc.espagnol"), '<rect width="3" height="2" fill="#aa151b"/><rect y=".5" width="3" height="1" fill="#f1bf00"/>'],
  Portuguese: [_t("pc.portugais"), '<rect width="3" height="2" fill="#da291c"/><rect width="1.2" height="2" fill="#046a38"/><circle cx="1.2" cy="1" r=".35" fill="#ffe900"/>'],
  American: [_t("pc.americain"), '<rect width="3" height="2" fill="#b22234"/><rect y="0.154" width="3" height="0.154" fill="#fff"/><rect y="0.462" width="3" height="0.154" fill="#fff"/><rect y="0.769" width="3" height="0.154" fill="#fff"/><rect y="1.077" width="3" height="0.154" fill="#fff"/><rect y="1.385" width="3" height="0.154" fill="#fff"/><rect y="1.692" width="3" height="0.154" fill="#fff"/><rect width="1.2" height="1.077" fill="#3c3b6e"/>'] };
const flag = (l) => FLAGS[l] ? `<svg class="flag" viewBox="0 0 3 2" preserveAspectRatio="none" role="img" aria-label="${FLAGS[l][0]}"><title>${FLAGS[l][0]}</title>${FLAGS[l][1]}</svg>` : `<em>${esc(LANG_SHORT[l] || l || "")}</em>`;
function picking(a, orders, st) {
  const all = orders.flat(), keys = new Set(all.map((l) => l.key)), pk = picked();
  if ([...pk].some((k) => !keys.has(k))) { [...pk].forEach((k) => keys.has(k) || pk.delete(k)); savePicked(pk); }   // commandes expédiées : oubliées
  if (!orders.length) return "";
  const item = (l) => S.items.find((i) => [].concat(i.extra?.cm_order || []).includes(l.key)) || a.sure.find(([x]) => x === l)?.[1] || a.doubt.find(([x]) => x === l)?.[1]?.[0]?.i;
  const place = (l) => { const p = parseComment(l.comment); return p && isBinder(p.key) ? { binder: binderStats().get(p.key)?.label || p.label, page: p.page ?? 0 } : { binder: "", page: 0 }; };
  const byLoc = (x, y) => { const p = place(x), q = place(y); return (!p.binder) - (!q.binder) || nat.compare(p.binder, q.binder) || p.page - q.page || nat.compare(x.comment || "", y.comment || ""); };
  const lines = [...all].sort(shipView === "order" ? (x, y) => x.pos - y.pos || byLoc(x, y) : byLoc);
  const group = (l) => shipView === "order" ? _t("pc.commande5", l.pos || "", l.orderId) : place(l).binder ? _t("pc.classeur", place(l).binder) : _t("pc.sansEmplacement");
  const done = all.filter((l) => pk.has(l.key)).reduce((s, l) => s + l.qty, 0), tot = all.reduce((s, l) => s + l.qty, 0);
  const rowOf = (l) => {
    const it = item(l), on = pk.has(l.key), code = it ? (it.card_key || "").replace(/-[^-]*$/, "") : "", note = a.none.includes(l) ? _t("pc.horsCollection2") : a.doubt.some(([x]) => x === l) ? _t("pc.verifier4") : "";
    return `<label class="pick${on ? " done" : ""}" data-key="${esc(l.key)}"><input type="checkbox"${on ? " checked" : ""}>
      <span class="num cdeN" title="${_t("pc.commande4", esc(l.orderId))}">${l.pos || "—"}</span>
      ${(() => { const c = it || { game: l.game || "ygo", cm_id: l.pid, card_key: "", name: l.name, extra: { nameEN: l.nameOther } }; return `<span class="mini" data-hd="${esc(imgHd(c))}">${imgTag(c, "")}`; })()}<b class="qty${l.qty > 1 ? " many" : ""}" title="${_t("pc.quantite2", l.qty)}">×${l.qty}</b></span>
      <span class="loc">${esc(l.comment || "—")}</span>
      <span class="ext" title="${esc(l.set)}"><b>${esc(code || l.set)}</b>${l.cn ? ` #${esc(l.cn)}` : ""}</span>
      <span class="tags">${l.rarity ? rarIcon(l.rarity, l.game) : ""}${l.cond ? condBadge(l.cond) : ""}${flag(langView(l))}${l.first ? (["rb", "mg"].includes(l.game) ? foilIcon({ foil: 1 }) : '<em title="1re édition">1re</em>') : ""}</span>
      <span class="card"><b>${esc(l.name)}${l.version ? ` <small class="faint">${esc(l.version)}</small>` : ""}${note}</b>${(() => { const en = it?.extra?.nameEN || (l.nameOther !== l.name ? l.nameOther : ""); return en && en !== l.name ? `<i>${esc(en)}</i>` : ""; })()}</span>
      <span class="r">${eur(l.price)}</span></label>`;
  };
  // groupes qu'on déplie / replie d'un clic sur leur en-tête : emplacements ouverts par défaut, commandes repliées
  const cardOf = (l) => item(l) || { game: l.game || "ygo", cm_id: l.pid, card_key: "", name: l.name, extra: { nameEN: l.nameOther } };
  const groups = new Map(); for (const l of lines) { const g = group(l); if (!groups.has(g)) groups.set(g, []); groups.get(g).push(l); }
  const rows = [...groups].map(([g, ls]) => {
    const isOrder = shipView === "order", open = isOrder ? shipOpen.has(g) : !shipClosed.has(g);
    const n = ls.reduce((s, l) => s + l.qty, 0), got = ls.filter((l) => pk.has(l.key)).reduce((s, l) => s + l.qty, 0);
    const count = `<span class="gcount${got === n ? " ok" : ""}">${got ? `${got}/` : ""}${_t("pc.nCarte", n, n > 1 ? "s" : "")}</span>`;
    const side = isOrder ? orderSide(ls, open, cardOf) : "";
    return `<div class="binder grp${open ? " open" : ""}${isOrder ? " ord" : ""}" data-grp="${esc(g)}" role="button" tabindex="0" aria-expanded="${open}"><span class="gchev" aria-hidden="true">›</span><span class="gname">${isOrder ? _t("pc.commande3", esc(String(ls[0].pos || "")), esc(ls[0].orderId)) : esc(g)}</span>${count}${side}</div>${open ? (isOrder ? CARD_HEAD.replace("cols-head", "cols-head sub") : "") + ls.map(rowOf).join("") : ""}`;
  }).join("");
  return `<div class="bar2"><div class="seg" id="shipView"><button data-sv="loc" class="${shipView === "loc" ? "on" : ""}">${_t("pc.parEmplacement")}</button><button data-sv="order" class="${shipView === "order" ? "on" : ""}">${_t("pc.parCommande")}</button></div>
    <span class="pprog"><b>${done}</b> / ${_t("pc.nCarte", tot, tot > 1 ? "s" : "")} prélevée${done > 1 ? "s" : ""}<span class="pbar"><i style="width:${tot ? done / tot * 100 : 0}%"></i></span></span><span class="spacer"></span>${done ? '<button class="btn ghost sm" data-unpick>' + _t("pc.toutDecocher2") + '</button>' : ""}</div>
    <div class="picks">${shipView === "order" ? ORDER_HEAD : CARD_HEAD}${rows}</div>`;
}
/* vue « Par commande », à droite de l'en-tête : adresse, mode d'envoi (relevés par l'extension, gardés sur cet ordinateur),
   bouton étiquette, et quand la commande est repliée, ses premières cartes en miniature */
let shipOpen = new Set(), shipClosed = new Set();
const CARD_HEAD = `<div class="pick cols-head" aria-hidden="true"><span></span><span>${_t("pc.cde")}</span><span></span><span>${_t("pc.emplacement")}</span><span>${_t("pc.extension2")}</span><span>${_t("pc.details")}</span><span>${_t("pc.carte")}</span><span class="r">${_t("pc.prix2")}</span></div>`;
const ORDER_HEAD = `<div class="pick cols-head ohead" aria-hidden="true"><span></span><span>${_t("pc.commande2")}</span><span>${_t("pc.cartes3")}</span><span>${_t("pc.adresseDeLivraison")}</span><span>${_t("pc.modeEnvoi")}</span><span>${_t("pc.etiquette3")}</span><span>${_t("pc.apercu2")}</span></div>`;
const ETQ = "pc-etq-faites", etqFaites = () => { try { return JSON.parse(localStorage.getItem(ETQ) || "{}"); } catch { return {}; } };
function orderSide(ls, open, cardOf) {
  const id = ls[0].orderId, c = adresses()[id], faite = etqFaites()[id];
  const s = suivis()[id], err = suivisErreurs()[id];
  const trk = s ? `<span class="shipt${s.sent_at ? " ok" : err ? " err" : ""}" title="${esc(s.sent_at ? _t("pc.saisiSurCardmarket") : err ? _t("pc.nonSaisi2") + err : _t("pc.enAttenteExtensionLeSaisira"))}">${esc(s.tracking)} · ${s.sent_at ? _t("pc.surCardmarket") : err ? _t("pc.nonSaisi") : _t("pc.enAttente")}</span>` : "";
  const mode = (c?.methode || trk) ? `<span class="shipmc">${c?.methode ? `<span class="shipm${c.suivi ? " tracked" : ""}">${esc(c.methode)}${c.suivi ? " · suivi" : ""}</span>` : ""}${trk}</span>` : "";
  const adr = c?.adresse?.length ? `<span class="shipa">${c.adresse.map((x) => `<span>${esc(x)}</span>`).join("")}</span>` : `<span class="shipa faint">${_t("pc.relanceUneReleve")}</span>`;
  const etq = !c?.adresse?.length ? "<span></span>" : `<button class="btn ghost sm etq${faite ? " faite" : ""}" type="button" data-etq="${esc(id)}" title="${_t("pc.imprimerEtiquetteImprimanteDeOrdinateur")}">${faite ? _t("pc.etiquette2") : _t("pc.etiquette")}</button>`;
  const minis = open ? "<span></span>" : `<span class="gminis">${ls.slice(0, 5).map((l) => `<span class="gmini">${imgTag(cardOf(l), "")}</span>`).join("")}${ls.length > 5 ? `<em>+${ls.length - 5}</em>` : ""}</span>`;
  return `${adr}${mode || "<span></span>"}${etq}${minis}`;
}
let SUIVIS_A_FAIRE = 0, VEILLE = null;
/* veille de l'extension, en une ligne : dernier passage ; si la session Cardmarket est tombée, après combien de temps */
function veilleTxt() {
  const v = VEILLE; if (!v) return "";
  const hm = (t) => new Date(t).toLocaleTimeString(LOCALE, { hour: "2-digit", minute: "2-digit" });
  const ch = v.journal?.chutes || [], der = ch[ch.length - 1];
  const pause = v.pause && v.pause > Date.now() ? _t("pc.enPauseJusqu", hm(v.pause), v.erreur ? ` (${esc(v.erreur)})` : "") : "";
  return _t("pc.veille", v.at ? _t("pc.dernierPassage", hm(v.at)) : _t("pc.pasEncorePassee"), v.journal?.ok ? _t("pc.passageReussi", v.journal.ok, v.journal.ok > 1 ? "s" : "", v.journal.ok > 1 ? "s" : "") : "", der ? _t("pc.sessionTombeeFoisLaDerniere", ch.length, der.inactifMin) : "", pause);
}
/* signature de ce qu'affiche « Commandes à expédier » : la page n'est redessinée par la relecture que si elle change */
const shipSig = () => JSON.stringify([VEILLE?.at, VEILLE?.pause, REL_CACHE?.at, REL_CACHE?.erreur_at, Object.entries(adresses()).map(([k, c]) => k + c.methode).join(), Object.values(suivis()).map((s) => s.order_id + s.tracking + s.sent_at).join(), SUIVIS_A_FAIRE, suivisErreurs()]);
const shipShown = () => !$("view-ventes").hidden && tab === "ship";
async function loadShip(force, quiet = false) {
  const before = quiet ? shipSig() : null;
  const redraw = () => { if (shipShown() && (!quiet || shipSig() !== before) && !document.activeElement?.closest?.("#vBody input:not([type=checkbox]), #vBody select, #vBody textarea")) $("vBody").innerHTML = shipTab(); };
  [REL_CACHE] = await Promise.all([fetchReleve(force), fetchAdresses(), fetchSuivis().catch(() => ({}))]); relLoaded = true;
  // suivis : ceux saisis par l'extension sont notés, les autres lui sont donnés (commandes encore payées)
  await syncSuivis(new Set(relLines(REL_CACHE || {}).map((l) => l.orderId))).then((n) => { SUIVIS_A_FAIRE = n; }).catch(() => {});
  VEILLE = await veilleEtat().catch(() => null);
  DOUBT = REL_CACHE?.at ? analyse(REL_CACHE).doubt : [];
  redraw();
  shipPoll();
}
/* Relecture régulière (comme la page Sessions) : toutes les 30 s tant que « Commandes à expédier » est ouverte et visible —
   relève, adresses et suivis (un suivi validé sur le téléphone apparaît seul, puis passe à ✓ une fois saisi) */
let shipT = null;
function shipPoll() {
  clearTimeout(shipT);
  if (!shipShown() || document.hidden) return;   // reprend à la prochaine ouverture de la page ou quand l'onglet revient
  shipT = setTimeout(() => { if (shipShown() && !document.hidden && !relBusy) loadShip(false, true); else shipPoll(); }, 30000);
}
document.addEventListener("visibilitychange", () => { if (!document.hidden && shipShown()) loadShip(false, true); });

export function renderVentes() {
  if (!S.user || $("view-ventes").hidden) return;
  document.querySelectorAll("#vTabs [data-t]").forEach((b) => b.classList.toggle("on", b.dataset.t === tab));
  if (tab === "bilan" && !BIL) loadBilan();
  $("vBody").innerHTML = tab === "ship" ? shipTab() : tab === "sale" ? saleTab() : bilanTab();
  if (tab === "ship" && !relLoaded) loadShip();
  else if (tab === "ship") shipPoll();   // revenu sur l'onglet : la relecture régulière reprend
}
/** à l'ouverture de la page : relit la relève et note seul ce qui est sûr */
export async function openVentes(t) {
  if (["ship", "sale", "bilan"].includes(t)) tab = t;   // onglet choisi dans le menu (Vendre / Chiffres)
  relLoaded = false; renderVentes();
  sellerReady().then((s) => { EB.st = s; if (tab === "sale") renderVentes(); }).catch(() => { EB.st = { connected: false }; });
  ebayRelSales();
  await autoApply(true); await loadShip();
}

/* ---- vendre : prix, quantité (une partie seulement : la ligne est coupée en deux), date, plateforme ---- */
function openSell(id) {
  const it = S.items.find((x) => x.id === id); if (!it) return; sellId = id;
  const on = SALE.includes(it.status) ? it.status : it.extra?.sold_on || "cm";
  $("mSell").querySelector(".mbox").innerHTML = `<h3>${_t("pc.vendue2", esc(it.name))}</h3><p>${esc(it.code || it.card_key)} · ${esc(LANG_SHORT[it.lang] || it.lang)} · ${it.condition || _t("pc.etat3")} · cote ${eur(cote(it))}</p>
    <div class="form2"><div class="fld"><label>${_t("pc.prixDeVenteParCarte")}</label><input id="sPrice" inputmode="decimal" value="${String(it.sold_price ?? it.price ?? cote(it) ?? "").replace(".", ",")}"></div>
      <div class="fld"><label>${_t("pc.quantiteVendue")}</label><input id="sQty" type="number" min="1" max="${it.qty}" value="${it.qty}"${it.status === "vendu" ? " disabled" : ""}></div>
      <div class="fld"><label>${_t("pc.plateforme")}</label><select id="sOn">${["cm", "ebay", "vinted"].map((k) => `<option value="${k}"${on === k ? " selected" : ""}>${PF[k]}</option>`).join("")}<option value="">${_t("pc.autreMainPropre")}</option></select></div>
      <div class="fld"><label>${_t("pc.date")}</label><input id="sDate" type="date" value="${new Date(it.sold_at || Date.now()).toISOString().slice(0, 10)}"></div></div>
    <div class="mfoot"><button class="btn ghost" data-close>${_t("pc.annuler")}</button><button class="btn primary" id="sGo">${_t("pc.enregistrerLaVente")}</button></div>`;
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
    toast(_t("pc.venteEnregistree", q, esc(it.name), ch.sold_price != null ? " à " + eur(ch.sold_price) : ""));
  } catch (e) { toast(_t("pc.nonEnregistree") + esc(e.message || e)); }
}
function soldCsv() {
  const t0 = START[period](), l = sold().filter((i) => soldAt(i) >= t0).sort((a, b) => soldAt(a) - soldAt(b));
  const q = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  const rows = [[_t("pc.date"), _t("pc.carte"), _t("pc.code"), _t("pc.jeu"), _t("pc.plateforme"), _t("pc.quantite"), _t("pc.prixUnitaire"), _t("pc.total"), _t("pc.prixAchatUnitaire")].map(q).join(";"),
    ...l.map((i) => [new Date(soldAt(i)).toLocaleDateString(LOCALE), i.name, i.code || i.card_key, GAMES[i.game]?.name || i.game, PF[i.extra?.sold_on] || "", i.qty,
      i.sold_price != null ? String(i.sold_price).replace(".", ",") : "", i.sold_price != null ? String(Math.round(i.sold_price * i.qty * 100) / 100).replace(".", ",") : "", i.buy_price != null ? String(i.buy_price).replace(".", ",") : ""].map(q).join(";"))];
  const a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(new Blob(["﻿" + rows.join("\r\n")], { type: "text/csv" })), download: `ventes-skanr-${new Date().toISOString().slice(0, 10)}.csv` });
  document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

export function mountVentes() {
  $("vTabs").onclick = (e) => { const b = e.target.closest("[data-t]"); if (b) { tab = b.dataset.t; renderVentes(); } };
  const body = $("vBody");
  body.addEventListener("click", (e) => {
    const etq = e.target.closest("[data-etq]");
    if (etq) {
      etq.disabled = true; etq.textContent = _t("pc.impression");
      askEtiquette(etq.dataset.etq).then((r) => {
        if (r?.ok) { const f = etqFaites(); f[etq.dataset.etq] = Date.now(); localStorage.setItem(ETQ, JSON.stringify(f)); toast(_t("pc.etiquetteEnvoyeeImprimante")); }
        else toast(_t("pc.etiquetteNonImprimee", r?.message || _t("pc.extensionIndisponible")));
        renderVentes();
      });
      return;
    }
    const grp = e.target.closest("[data-grp]");
    if (grp) { const g = grp.dataset.grp, s = shipView === "order" ? shipOpen : shipClosed; s.has(g) ? s.delete(g) : s.add(g); renderVentes(); return; }
    const sv = e.target.closest("[data-sv]"); if (sv) { shipView = sv.dataset.sv; localStorage.setItem("pc-ship-view", shipView); renderVentes(); return; }
    if (e.target.closest("[data-unpick]")) { ask(_t("pc.toutDecocher"), { ok: _t("pc.decocher") }).then((y) => { if (y) { savePicked(new Set()); renderVentes(); } }); return; }

    if (e.target.closest("[data-suivis]")) {
      // la page s'ouvre tout de suite (sinon le navigateur la bloque) ; la liste est redonnée à l'extension pendant ce temps
      const w = window.open(PAID_URL + "#skanr-suivis", "_blank");
      if (w) w.opener = null;
      donnerSuivis().then((ok) => toast(!ok ? _t("pc.extensionSkanrIntrouvableRechargeLa")
        : !w ? _t("pc.leNavigateurBloqueOuvertureDe")
        : _t("pc.cardmarketOuvreExtensionSaisitLes")));
      return;
    }
    const rl = e.target.closest("[data-rel]");
    if (rl?.dataset.rel === "now") { relBusy = true; renderVentes();
      askExtension(REL_CACHE).then(async (r) => {
        relBusy = false;
        if (!r || r.ouvrir) { toast(r?.ouvrir ? _t("pc.laReleveSeFaitDepuis") : _t("pc.extensionBettercardmarketInjoignableDepuisLe")); window.open(PAID_URL + "#skanr-releve", "_blank", "noopener"); renderVentes(); return; }
        toast(r.ok ? _t("pc.releve", esc(r.message)) : _t("pc.releveArretee", esc(r.message)));
        await new Promise((x) => setTimeout(x, 600)); relLoaded = false; await autoApply(true); await loadShip(); });
      return; }
    if (rl) { relLoaded = false; renderVentes(); autoApply(true).then(() => loadShip()); return; }
    const pk = e.target.closest("[data-pick]"); if (pk) { const [l] = DOUBT[+pk.dataset.pick] || [], it = S.items.find((x) => x.id === pk.dataset.item);
      if (l && it) applySales([[l, it]]).then(() => { toast(_t("pc.venteNotee", esc(l.name))); loadShip(); }).catch((er) => toast(_t("pc.nonNotee") + esc(er.message || er))); return; }
    const p = e.target.closest("[data-pf]"); if (p) { pf = p.dataset.pf; renderVentes(); return; }
    const pr = e.target.closest("[data-per]"); if (pr) { period = pr.dataset.per; renderVentes(); return; }
    if (e.target.id === "soldCsv") { soldCsv(); return; }
    if (e.target.closest("[data-ebsync]")) { if (!EB.busy) ebaySync(); return; }
    const tr = e.target.closest("tr[data-id]"); if (!tr) return;
    if (e.target.closest("[data-sell]")) { openSell(tr.dataset.id); return; }
    const pub = e.target.closest("[data-ebpub]");
    if (pub) { const it = S.items.find((x) => x.id === tr.dataset.id); if (!it) return;
      pub.disabled = true; pub.textContent = _t("pc.publication");
      sellerReady(true).then(async (st) => { EB.st = st;
        if (!st.connected || !st.ready) { toast(st.connected ? _t("pc.compteEbayPreparerDansReglages") : _t("pc.relieTonCompteEbayDans")); renderVentes(); return; }
        const r = await publishItem(it, st);
        patch(it, { status: "ebay", extra: { ...(it.extra || {}), ebay: { ...r, qty: it.qty, price: priceOf(it) } } }); changed();
        toast(`${_t("pc.enLigneSurEbay2", esc(it.name), eur(priceOf(it)))} <a class="lnk" href="${listingUrl(r.listing, r.env)}" target="_blank" rel="noopener">${_t("pc.voirAnnonce")}</a>`); })
        .catch((er) => { pub.disabled = false; pub.textContent = _t("pc.publierSurEbay"); toast("eBay : " + esc(er.message), 7000); });
      return; }
    const del = e.target.closest("[data-ebdel]");
    if (del) { const it = S.items.find((x) => x.id === tr.dataset.id); if (!it) return;
      ask(_t("pc.retirerEbayAnnonceEstTerminee", it.name), { ok: _t("pc.retirerEbay"), danger: true }).then((y) => { if (!y) return;
      del.disabled = true; del.textContent = _t("pc.retrait");
      withdrawItem(it).then(() => { const { ebay, ...extra } = it.extra || {}; patch(it, { status: "avendre", extra }); changed(); toast(_t("pc.retireeEbay", esc(it.name))); })
        .catch((er) => { del.disabled = false; del.textContent = _t("pc.retirerEbay"); toast("eBay : " + esc(er.message), 6000); }); });
      return; }
    if (e.target.closest("[data-open]")) { location.hash = "#collection"; setTimeout(() => document.dispatchEvent(new CustomEvent("pc-open", { detail: tr.dataset.id })), 50); }
  });
  // miniature agrandie au survol, à droite, sans sortir de la fenêtre (comme le Comptoir)
  const zoom = Object.assign(document.createElement("img"), { className: "zoom-card", hidden: true, alt: "" }); document.body.append(zoom);
  const place = (m) => { const r = m.getBoundingClientRect(), h = zoom.offsetHeight || 300; zoom.style.left = Math.min(r.right + 12, innerWidth - 232) + "px"; zoom.style.top = Math.max(8, Math.min(r.top + r.height / 2 - h / 2, innerHeight - h - 8)) + "px"; };
  body.addEventListener("mouseover", (e) => { const m = e.target.closest(".picks .mini"), img = m?.querySelector("img"); if (!img?.naturalWidth) return; zoom.onload = () => place(m); zoom.onerror = () => { if (zoom.src !== img.src) zoom.src = img.src; }; zoom.src = m.dataset.hd || img.src; zoom.hidden = false; place(m); });   // grand format, sinon la miniature
  body.addEventListener("mouseout", (e) => { const m = e.target.closest(".picks .mini"); if (m && !m.contains(e.relatedTarget)) zoom.hidden = true; });
  $("content").addEventListener("scroll", () => (zoom.hidden = true), { passive: true });
  body.addEventListener("change", (e) => {
    const pl = e.target.closest("label.pick"); if (pl) { const pk = picked(); e.target.checked ? pk.add(pl.dataset.key) : pk.delete(pl.dataset.key); savePicked(pk);
      pl.classList.toggle("done", e.target.checked); const all = [...body.querySelectorAll("label.pick")], qty = (x) => +(x.querySelector(".qty").textContent.slice(1)) || 1;
      const d = all.filter((x) => x.classList.contains("done")).reduce((s, x) => s + qty(x), 0), t = all.reduce((s, x) => s + qty(x), 0), pr = body.querySelector(".pprog");
      if (pr) { pr.querySelector("b").textContent = d; pr.querySelector(".pbar i").style.width = (t ? d / t * 100 : 0) + "%"; } return; }
    if (e.target.matches("[data-ebprice]")) { const it = S.items.find((x) => x.id === e.target.closest("tr").dataset.id); if (!it) return;
      const raw = e.target.value.trim(), v = raw === "" ? null : Math.round(parseFloat(raw.replace(",", ".")) * 100) / 100;
      if (v != null && !(v >= 1)) { toast(_t("pc.prixEbay1MinimumVide")); e.target.value = it.extra?.ebay_price != null ? String(it.extra.ebay_price).replace(".", ",") : ""; return; }
      const { ebay_price, ...rest } = it.extra || {}; patch(it, { extra: v == null ? rest : { ...rest, ebay_price: v } }); changed();
      toast(v == null ? _t("pc.prixEbayMonPrixCoefficient") : _t("pc.prixEbay4", eur(v), ebOf(it)?.listing ? _t("pc.synchroniserEbayPourAppliquerAnnonce") : "")); return; }
    const s = e.target.closest("[data-move]"); if (!s) return; const it = S.items.find((x) => x.id === s.closest("tr").dataset.id); if (!it) return;
    patch(it, { status: s.value }); changed();
    toast((s.value === "collection" ? _t("pc.retireeDeLaVente") : _t("pc.passeeEn", ST[s.value])) + (s.value === "ebay" || ebOf(it)?.listing ? _t("pc.synchroniserEbayPourMettreAnnonce") : "")); });
  $("mSell").addEventListener("click", (e) => { if (e.target.id === "sGo") saveSell(); if (e.target === $("mSell") || e.target.closest("[data-close]")) $("mSell").classList.remove("show"); });
  $("mSell").addEventListener("keydown", (e) => { if (e.key === "Enter") saveSell(); if (e.key === "Escape") $("mSell").classList.remove("show"); });
}
