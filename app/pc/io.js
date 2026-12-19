import { _t, LOCALE } from "../i18n/i18n.js?v=1";
/* SkanR sur ordinateur — page Import / Export.
   Export : CSV Cardmarket (Lister en masse, BetterCardMarket) avec règle de prix et vérifications.
   Import : CSV Cardmarket / SkanR / PowerTools, aperçu, fusion ou ajout, historique annulable. */
import { GAMES, loadGame, dataFor, onCardmarket, LANG_SHORT, langView } from "../core/games.js";
import { openCsvCards } from "./csvcards.js";
import { planSync, applySync, lastSync, undoSync } from "./stocksync.js";
import { showIssue } from "./collection.js";
import { buildCardmarketCsv, readCardmarketCsv, guessGame, priceFor, cmIdOf, savedRule } from "../core/csv.js";
import { $, esc, eur, toast, uid, S, ST, SALE, condBadge, rarIcon, foilIcon, changed, onChange, patch, patchMany, insertRows, softDelete, cote, imgTag, loadAll, ask, nameIn } from "./store.js";
import { visible, selection } from "./collection.js";
import { envoyerCsvExtension, stockExtension } from "./releve.js";

let sub = "export", scope = "", imp = null, intent = "";   // intent : "stock" (mettre à jour le stock Cardmarket) ou "" (importer dans la collection)
const RULE = savedRule(localStorage.getItem("pc-rule"));
const saveRule = () => { const { _t, ...r } = RULE; localStorage.setItem("pc-rule", JSON.stringify(r)); };

/* ================= export ================= */
function scopes() {
  const sel = selection();
  return [
    ["selection", _t("pc.maSelectionDansLaCollection"), sel],
    ["filter", _t("pc.leFiltreActuelDeLa"), visible()],
    ["avendre", _t("pc.toutCeQuiEstVendre"), S.items.filter((i) => i.status === "avendre")],
    ["all", _t("pc.touteLaCollectionHorsVendues"), S.items.filter((i) => i.status !== "vendu")],
  ].map(([k, lab, l]) => [k, lab, l.filter((i) => onCardmarket(i.game))])   // Naruto Mythos & co : pas de CSV Cardmarket
    .filter(([k, , l]) => k !== "selection" || l.length);
}
function exportList() {
  const sc = scopes(), cur = sc.find(([k]) => k === scope) || sc.find(([, , l]) => l.length) || sc[0];
  scope = cur[0];
  const games = [...new Set(cur[2].map((i) => i.game))], g = games.includes(RULE.game) ? RULE.game : games[0];
  return { sc, list: cur[2].filter((i) => i.game === g), games, game: g };
}
function renderExport() {
  const { sc, list, games, game } = exportList();
  const { lines, missing, noPrice } = buildCardmarketCsv(list, RULE);
  const sold = list.filter((i) => ["ebay", "vinted"].includes(i.status)).length, nocond = list.filter((i) => !i.condition).length;
  const fix = (k) => ` <button class="lnk" data-issue="${k}" data-game="${game}">${_t("pc.voirEtCorriger")}</button>`;
  const checks = [
    [missing ? "w" : "ok", missing ? _t("pc.sansIdentifiantCardmarketVersionChoisir", missing, (missing) > 1 ? _t("pc.motCartePl") : _t("pc.motCarte"), fix("noid")) : _t("pc.toutesLesCartesOntLeur")],
    [noPrice ? "w" : "ok", RULE.src === "none" ? _t("pc.prixLaissesVidesSaufMon") : noPrice ? _t("pc.sansPrixNiCoteCompleter", noPrice, (noPrice) > 1 ? _t("pc.motCartePl") : _t("pc.motCarte"), fix("noprice")) : _t("pc.toutesLesCartesOntUn")],
    [nocond ? "w" : "ok", nocond ? _t("pc.sansEtatExporteesEnNm", nocond, (nocond) > 1 ? _t("pc.motCartePl") : _t("pc.motCarte"), fix("nocond")) : _t("pc.tousLesEtatsSontRenseignes")],
    [sold ? "w" : "ok", sold ? _t("pc.dejaEnVenteSurEbay", sold, (sold) > 1 ? _t("pc.motCartePl") : _t("pc.motCarte")) : _t("pc.aucuneCarteDejaEnVente")],
  ];
  $("ioBody").innerHTML = `<div class="grid2io">
    <div>
      <div class="box"><h3>${_t("pc.quellesCartes")}</h3><div class="scope">${sc.map(([k, lab, l]) => `<label class="radio"><input type="radio" name="sc" value="${k}"${k === scope ? " checked" : ""}>${_t("pc.lignesCartes4", lab, l.length, l.reduce((s, i) => s + i.qty, 0))}</label>`).join("")}</div>
        ${games.length > 1 ? `<div class="fld" style="margin-top:12px"><label>${_t("pc.unFichierParJeuLequel")}</label><select id="exGame">${games.map((x) => `<option value="${x}"${x === game ? " selected" : ""}>${esc(GAMES[x]?.name || x)}</option>`).join("")}</select></div>` : ""}</div>
      <div class="box"><h3>${_t("pc.regleDePrixPourLes")}</h3>
        <div class="rule">
          <div class="fld"><label>${_t("pc.siAiDonneUnPrix")}</label><select id="rKeep"><option value="1"${RULE.keep ? " selected" : ""}>${_t("pc.garderMonPrix")}</option><option value="0"${RULE.keep ? "" : " selected"}>${_t("pc.appliquerLaRegleQuandMeme")}</option></select></div>
          <div class="fld"><label>${_t("pc.base")}</label><select id="rSrc"><option value="none"${RULE.src === "none" ? " selected" : ""}>${_t("pc.laisserVideAutoPricing")}</option><option value="trend"${RULE.src === "trend" ? " selected" : ""}>${_t("pc.coteDuJourCardmarket")}</option><option value="low"${RULE.src === "low" ? " selected" : ""}>${_t("pc.prixPartirDe")}</option></select></div>
          ${RULE.src === "none" ? "" : `<div class="fld"><label>${_t("pc.ajustement")} <span>${RULE.pct} %</span></label><input type="range" id="rPct" min="70" max="140" value="${RULE.pct}" style="padding:0;border:0;accent-color:var(--o)"></div>
          <div class="fld"><label>${_t("pc.arrondi")}</label><select id="rRound"><option value="cent"${RULE.round === "cent" ? " selected" : ""}>${_t("pc.auCentime")}</option><option value="x9"${RULE.round === "x9" ? " selected" : ""}>${_t("pc.finirEnX9")}</option><option value="49"${RULE.round === "49" ? " selected" : ""}>${_t("pc.49Ou99")}</option></select></div>`}
        </div>
        ${RULE.src === "none" ? `<p class="hint">${_t("pc.lesCartesSansMonPrix")}</p>` : `<div class="fld" style="margin:4px 0 0"><label>${_t("pc.prixMinimumParRarete")}</label></div>
        <div class="minp">${Object.entries(RULE.min).map(([r, v]) => `<label title="${esc(r)}"><span>${rarIcon(r)}</span><input data-min="${esc(r)}" value="${String(v).replace(".", ",")}"></label>`).join("")}</div>`}
      </div>
      <div class="box flat"><h3>${_t("pc.apercu", list.length ? _t("pc.15PremieresLignesSur", list.length) : "")}</h3>
        ${list.length ? `<div class="tablewrap" style="border-top:0"><table><thead><tr><th></th><th>${_t("pc.carte")}</th><th>${_t("pc.etat")}</th><th class="r">${_t("pc.qte")}</th><th class="r">${_t("pc.cote2")}</th><th class="r">${_t("pc.exporte2")}</th></tr></thead><tbody>
        ${list.slice(0, 15).map((it) => { const p = priceFor(it, RULE);
          return `<tr><td>${imgTag(it)}</td><td><div class="cname"><b>${esc(nameIn(it))}</b><small>${esc(it.code || it.card_key)} ${rarIcon(it.rarity, it.game)}${foilIcon(it)}${cmIdOf(it) ? "" : ' <span class="warnid">' + _t("pc.sansIdentifiant") + '</span>'}</small></div></td><td>${condBadge(it.condition)}</td><td class="r">${it.qty}</td><td class="r">${eur(cote(it))}</td><td class="r"><b class="newp">${eur(p.price)}</b><br><span class="src-tag">${p.src}</span></td></tr>`; }).join("")}
        </tbody></table></div>` : '<p class="faint">' + _t("pc.aucuneCarteDansCeChoix") + '</p>'}
      </div>
    </div>
    <div class="side3">
      <div class="box"><h3>${_t("pc.verification2")}</h3>${checks.map(([k, t]) => `<div class="check ${k}"><i>${k === "ok" ? "✓" : "!"}</i>${t}</div>`).join("")}
        <div class="fld" style="margin-top:12px"><label>${_t("pc.apresExport")}</label><select id="exAfter"><option value="cm">${_t("pc.passerEnEnVenteCardmarket")}</option><option value="">${_t("pc.neRienChanger")}</option></select></div>
        <button class="btn export" id="exGo" style="width:100%;justify-content:center"${lines ? "" : " disabled"}>${_t("pc.telechargerLeCsvLigne", lines, lines > 1 ? "s" : "")}</button>
        <button class="btn ghost" id="exCards" style="width:100%;justify-content:center;margin-top:6px"${lines ? "" : " disabled"}>${_t("pc.voirLesCartesDuCsv")}</button>
        <button class="btn" id="exSend" style="width:100%;justify-content:center;margin-top:6px" title="${esc(_t("pc.envoyerExtensionAide"))}"${lines ? "" : " disabled"}>${_t("pc.envoyerExtension")}</button>
        <p class="hint">${_t("pc.ensuiteBettercardmarketListerEnMasse")}</p></div>
    </div></div>`;
}
function download() {
  const { list, game } = exportList();
  const { csv, lines } = buildCardmarketCsv(list, RULE);
  const name = `cardmarket-${(GAMES[game]?.name || game).normalize("NFD").replace(/\p{M}/gu, "").replace(/[^A-Za-z0-9]+/g, "-").toLowerCase()}-${new Date().toISOString().slice(0, 10)}.csv`;
  const a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(new Blob([csv], { type: "text/csv" })), download: name });
  document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  showExportCards(name);
  const after = $("exAfter").value;
  if (after) patchMany(list.filter((i) => i.status !== after), { status: after });
  toast(_t("pc.telecharge", esc(name), lines, (lines) > 1 ? _t("pc.motLignePl") : _t("pc.motLigne"), after ? _t("pc.passeesEnVente") : "")); changed();
}

/** Pont site → extension : le CSV part directement à l'extension, qui ouvre « Lister en masse » déjà chargé. */
async function envoyerExtension() {
  const { list, game } = exportList();
  const { csv, lines } = buildCardmarketCsv(list, RULE);
  const name = `cardmarket-${(GAMES[game]?.name || game).normalize("NFD").replace(/\p{M}/gu, "").replace(/[^A-Za-z0-9]+/g, "-").toLowerCase()}-${new Date().toISOString().slice(0, 10)}.csv`;
  const r = await envoyerCsvExtension({ nom: name, texte: csv, jeu: GAMES[game]?.cm || "YuGiOh" });
  if (!r || r.raison === "extension") return toast(_t("pc.extensionAbsenteEnvoi"));
  if (!r.ok) return toast(_t("pc.envoiExtensionEchec", esc(r.message || "?")));
  showExportCards(name);
  const after = $("exAfter").value;
  if (after) patchMany(list.filter((i) => i.status !== after), { status: after });
  toast(_t("pc.envoyeExtension", lines, lines > 1 ? "s" : "")); changed();
}

/* ================= import ================= */
function renderImport() {
  const hist = imports();
  $("ioBody").innerHTML = `<div class="grid2io"><div>
    ${!imp ? stocksBox() + `<div class="box"><div class="drop" id="drop"><svg class="big" viewBox="0 0 24 24"><path d="M12 16V4M7 9l5-5 5 5"/><path d="M4 14v5a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-5"/></svg>
        <h4>${intent === "stock" ? _t("pc.deposeTonExportDeStock") : _t("pc.deposeTonFichierCsvIci")}</h4><p>${_t("pc.ouMin")} <label class="lnk">${_t("pc.choisisLe")}<input type="file" id="file" accept=".csv,text/csv" hidden></label> — ${intent === "stock" ? _t("pc.ilFaitFoiPourTes") : _t("pc.lesCartesVontDansTa")}</p></div></div>`
      : importPreview()}
    </div><div class="side3">
      ${(() => { const u = lastSync(); return u ? `<div class="box flat"><h3>${_t("pc.derniereMiseJourDuStock")}</h3><div class="hrow"><div><b>${esc(u.file || _t("pc.stockCardmarket"))}</b><small>${new Date(u.at).toLocaleString(LOCALE, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })} · ${Object.keys(u.prev).length} ${(Object.keys(u.prev).length) > 1 ? _t("pc.cartesModifiees") : _t("pc.carteModifiee")} · ${u.added.length} ${(u.added.length) > 1 ? _t("pc.ajoutees") : _t("pc.ajoutee")}</small></div><span class="hacts"><button class="lnk" id="syncUndo">${_t("pc.annuler")}</button></span></div></div>` : ""; })()}
      <div class="box flat"><h3>${_t("pc.historiqueAnnulable")}</h3>${hist.length ? hist.map((h) => `<div class="hrow"><div>${_t("pc.lignesCartes3", esc(h.file), h.date, h.n, h.cards)}</div><span class="hacts"><a class="lnk" href="#collection?src=${encodeURIComponent(h.src)}">${_t("pc.voir")}</a><button class="lnk" data-undo="${esc(h.src)}">${_t("pc.annuler")}</button></span></div>`).join("") : '<p class="faint">' + _t("pc.aucunImportPourInstant") + '</p>'}</div>
    </div></div>`;
}
function importPreview() {
  const { rows, bad, file, game } = imp;
  const known = rows.filter((r) => r.known).length, unknown = rows.length - known, cards = rows.reduce((s, r) => s + r.row.qty, 0);
  const dup = rows.filter((r) => match(r.row)).length;
  return `<div class="box"><h3>${_t("pc.lignesCartes2", esc(file), esc(GAMES[game]?.name || game), rows.length, cards)}<button class="btn primary sm cv-open" id="imCards">${_t("pc.cartesDuCsv")}</button></h3>
    <div class="tally"><div class="g"><b>${known}</b><span>${_t("pc.reconnuesDansLaBase")}</span></div><div class="w"><b>${unknown}</b><span>${_t("pc.inconnuesGardeesAvecLeNom")}</span></div><div class="x"><b>${bad.length}</b><span>${_t("pc.illisiblesMisesDeCote")}</span></div></div>
    <div class="rule" style="margin-top:12px">
      <div class="fld"${imp.mode === "sync" ? " hidden" : ""}><label>${_t("pc.statutDesCartesImportees")}</label><select id="imSt"><option value="collection">${_t("pc.collection")}</option><option value="avendre">${_t("pc.vendre")}</option><option value="cm">${_t("pc.dejaEnVenteSurCardmarket")}</option></select></div>
      <div class="fld"><label>${_t("pc.queFaireDeCeFichier")} <span>${_t("pc.dejaDansMaCollection2", dup, (dup) > 1 ? _t("pc.motLignePl") : _t("pc.motLigne"))}</span></label><select id="imMode"><option value="sync"${imp.mode === "sync" ? " selected" : ""}>${_t("pc.mettreJourMonStockCardmarket")}</option><option value="merge"${imp.mode === "merge" ? " selected" : ""}>${_t("pc.ajouterAdditionnerLesQuantites")}</option><option value="add"${imp.mode === "add" ? " selected" : ""}>${_t("pc.ajouterLignesPart")}</option></select></div>
    </div>
    ${imp.mode === "sync" ? syncPreview() : ""}
    <div class="tablewrap" style="border-top:0;max-height:380px;overflow:auto"><table><thead><tr><th>${_t("pc.ligne")}</th><th>${_t("pc.carte")}</th><th>${_t("pc.code")}</th><th>${_t("pc.etat")}</th><th class="r">${_t("pc.qte")}</th><th class="r">${_t("pc.prix2")}</th><th></th></tr></thead><tbody>
      ${rows.slice(0, 60).map((r) => `<tr><td class="faint">${r.line}</td><td><b>${esc(r.row.name)}</b> ${rarIcon(r.row.rarity, r.row.game)}${foilIcon(r.row)}</td><td class="mono">${esc(r.row.code || r.row.card_key)}</td><td>${condBadge(r.row.condition)}</td><td class="r">${r.row.qty}</td><td class="r">${eur(r.row.price)}</td><td>${r.known ? "" : '<span class="warnid">inconnue</span>'}${match(r.row) ? ' <span class="dupt">' + _t("pc.dejaLa2") + '</span>' : ""}</td></tr>`).join("")}
    </tbody></table></div>${rows.length > 60 ? `<p class="faint">${_t("pc.etAutresLignes", rows.length - 60)}</p>` : ""}
    ${bad.length ? `<details style="margin-top:8px"><summary class="faint">${_t("pc.deCote", bad.length, (bad.length) > 1 ? _t("pc.lignesMises") : _t("pc.ligneMise"))}</summary>${bad.slice(0, 30).map((b) => `<div class="faint" style="font-size:12px">${_t("pc.ligneN", b.line)} ${esc(b.why)} — ${esc(b.raw)}</div>`).join("")}</details>` : ""}
    <div class="ctl2"><button class="btn ghost" id="imCancel">${_t("pc.changerDeFichier")}</button><button class="btn primary" id="imGo">${imp.mode === "sync" ? _t("pc.mettreJourMonStock") : _t("pc.importerLignes", rows.length)}</button></div></div>`;
}
/* aperçu de la mise à jour du stock : ce qui change avant d'écrire quoi que ce soit */
function syncPreview() {
  const p = imp.plan || (imp.plan = planSync(imp)), qd = p.changed.filter((c) => c.qty !== c.have), pd = p.changed.filter((c) => c.priceChanged && c.qty === c.have);
  const li = (t, l, f) => l.length ? `<details class="sdet"><summary><b>${l.length}</b> ${t}</summary>${l.slice(0, 40).map(f).join("")}${l.length > 40 ? `<div class="faint">${_t("pc.etAutres", l.length - 40)}</div>` : ""}</details>` : "";
  const nm = (x) => `${esc(x.name)} <span class="faint">${esc(x.code || x.card_key)} · ${esc(x.condition || "?")} · ${esc(LANG_SHORT[langView(x)] || x.lang || "")}${x.comment ? " · " + esc(x.comment) : ""}</span>`;
  return `<div class="sync"><div class="tally"><div class="g"><b>${p.same}</b><span>identiques</span></div><div class="w"><b>${p.changed.length}</b><span>${_t("pc.mettreJour2")}</span></div><div class="g"><b>${p.added.length}</b><span>${_t("pc.nouvellesDansTaCollection")}</span></div><div class="x"><b>${p.missing.length}</b><span>${_t("pc.enVenteChezToiAbsentes")}</span></div></div>
    ${li(_t("pc.quantitesChangees"), qd, (c) => `<div class="sl">${nm(c.items[0])} <b>${c.have} → ${c.qty}</b></div>`)}
    ${li(_t("pc.prixChanges"), pd, (c) => `<div class="sl">${nm(c.items[0])} <b>${eur(c.items[0].price)} → ${eur(c.price)}</b></div>`)}
    ${li(_t("pc.passentEnVenteCardmarketEtaient"), p.changed.filter((c) => c.moved), (c) => `<div class="sl">${nm(c.items[0])}</div>`)}
    ${li(_t("pc.nouvellesAjouteesEnVente"), p.added, (r) => `<div class="sl">${nm(r)} ×${r.qty}</div>`)}
    ${p.missing.length > 50 && p.missing.length > (p.same + p.changed.length) * 0.3 ? `<div class="issuebar"><i>!</i><div>${_t("pc.beaucoupDeCartesAbsentesDu", p.missing.length, esc(GAMES[p.game]?.name || p.game))}</div></div>` : ""}
    ${p.missing.length ? `<div class="fld" style="margin-top:10px"><label>${_t("pc.enVenteCardmarketChezToi", p.missing.length, (p.missing.length) > 1 ? _t("pc.motCartePl") : _t("pc.motCarte"))}</label><select id="syncMiss"><option value="">${_t("pc.neRienChanger")}</option><option value="vendu">${_t("pc.lesPasserEnVendue")}</option><option value="collection">${_t("pc.lesRemettreEnCollection")}</option></select></div>${li(_t("pc.absentesDuFichier"), p.missing, (i) => `<div class="sl">${nm(i)} ×${i.qty}</div>`)}` : ""}
    ${p.noid.length ? `<div class="issuebar"><i>!</i><div>${_t("pc.enVenteSansIdentifiantCardmarket", p.noid.length, (p.noid.length) > 1 ? _t("pc.motCartePl") : _t("pc.motCarte"))} <a class="lnk" href="#collection?issue=noid&game=${p.game}&view=table">${_t("pc.lesCorriger")}</a></small></div></div>` : ""}
    <p class="faint" style="font-size:12px;margin:8px 0 0">${_t("pc.seulesLesCartesSontConcernees", esc(GAMES[p.game]?.name || p.game))}</p></div>`;
}
/* « Cartes du CSV » : la grille des cartes du fichier lu ou téléchargé */
function showImportCards() {
  openCsvCards({ title: _t("pc.cartesDuCsv2") + imp.file, sub: (GAMES[imp.game]?.name || imp.game) + " · import", rows: imp.rows.map((r) => ({ it: r.row,
    tags: [r.known ? "" : r.ambiguous ? "Plusieurs versions possibles" : "Inconnue dans la base", match(r.row) ? "Déjà dans ma collection" : "", r.row.condition ? "" : "Sans état"].filter(Boolean) })) });
}
function showExportCards(file) {
  const { list, game } = exportList();
  openCsvCards({ title: _t("pc.cartesDuCsv") + (file ? " · " + file : ""), sub: (GAMES[game]?.name || game) + (file ? _t("pc.exporte") : _t("pc.apercuDeExport")), rows: list.map((it) => { const p = priceFor(it, RULE);
    return { it: { ...it, price: p.price }, tags: [cmIdOf(it) ? "" : "Sans identifiant Cardmarket", p.price ? "" : "Sans prix", it.condition ? "" : "Sans état (exportée en NM)", ["ebay", "vinted"].includes(it.status) ? "Déjà en vente ailleurs" : ""].filter(Boolean) }; }) });
}
const sameKey = (r) => [r.game, r.cm_id || r.card_key, r.rarity, r.lang, r.condition, r.first_ed, r.comment].join("|");
let MATCH = null;
const match = (r) => { if (!MATCH) MATCH = new Map(S.items.filter((i) => i.status !== "vendu").map((i) => [sameKey(i), i])); return MATCH.get(sameKey(r)); };
async function readFile(f) { try { await readText(await f.text(), f.name); } catch (e) { $("imWait")?.remove(); toast(esc(e.message || e)); } }
/** lit un CSV Cardmarket (fichier déposé ou export de stock de l'extension) ; game : connu d'avance, sinon deviné */
async function readText(text, name, known) {
  $("ioBody").insertAdjacentHTML("afterbegin", '<p class="faint" id="imWait">' + _t("pc.lectureDuFichierEtDes") + '</p>');
  const gs = ["ygo", "op", "rb", "pk", "pj", "mg"]; await Promise.all((known ? [known] : gs).map((g) => loadGame(g).catch(() => null)));
  const game = known || guessGame(text, gs.filter((g) => dataFor(g)));
  const { rows, bad } = readCardmarketCsv(text, game);
  MATCH = null; imp = { rows, bad, file: name, game, mode: intent === "stock" ? "sync" : "merge" }; renderImport(); showImportCards();
}

/* exports de stock faits par l'extension BetterCardMarket (« Export du stock »), gardés par son programme local */
const CM_GAME = { YuGiOh: "ygo", Pokemon: "pk", OnePiece: "op", Riftbound: "rb", Magic: "mg" };
let STOCKS = null;
let EXT_STOCK = {};   // exports de stock gardés par l'extension (quand le programme local ne répond pas)
async function loadStocks() {
  try { const r = await fetch("http://127.0.0.1:8790/api/stock", { headers: { "X-SkanR": "1" }, cache: "no-store", signal: AbortSignal.timeout(2500) }); STOCKS = r.ok ? (await r.json()).exports || [] : []; }
  catch { STOCKS = []; }
  // sans programme local : le dernier export gardé par l'extension elle-même (pont site ↔ extension)
  if (!STOCKS.length) { const e = await stockExtension(); EXT_STOCK = (e && e.ok && e.jeux) || {}; STOCKS = Object.entries(EXT_STOCK).map(([jeu, x]) => ({ jeu, at: x.at, nom: x.nom, lignes: x.lignes })); }
  if (sub === "import" && !imp) renderImport();
}
function stocksBox() {
  if (intent !== "stock") return "";
  if (STOCKS === null) { loadStocks(); return `<div class="box flat"><p class="faint">${_t("pc.rechercheDesExportsDeStock")}</p></div>`; }
  if (!STOCKS.length) return `<div class="box flat"><h3>${_t("pc.exportsDeExtension")}</h3><p class="faint" style="font-size:12.5px">${_t("pc.aucunPourInstantLanceExport")}</p></div>`;
  return `<div class="box"><h3>${_t("pc.exportsDeExtensionLePlus")}</h3>${STOCKS.map((x) => `<div class="hrow"><div><b>${esc(GAMES[CM_GAME[x.jeu]]?.name || x.jeu)}</b><small>${new Date(x.at).toLocaleString(LOCALE, { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })} · ${_t("pc.nLignePl", (x.lignes || 0).toLocaleString(LOCALE))}</small></div><span class="hacts"><button class="btn primary sm" data-stock="${esc(x.jeu)}">${_t("pc.utiliser")}</button></span></div>`).join("")}</div>`;
}
async function useStock(jeu) {
  try {
    const x = EXT_STOCK[jeu] || (await (await fetch(`http://127.0.0.1:8790/api/stock?jeu=${encodeURIComponent(jeu)}`, { headers: { "X-SkanR": "1" }, cache: "no-store" })).json()).export;
    if (!x?.texte) throw new Error("export introuvable");
    await readText(x.texte, _t("pc.exportDuStock", GAMES[CM_GAME[jeu]]?.name || jeu, new Date(x.at).toLocaleDateString(LOCALE)), CM_GAME[jeu]);
  } catch (e) { $("imWait")?.remove(); toast(_t("pc.exportDeStockIllisible") + esc(e.message || e)); }
}
async function doImport() {
  if (imp.mode === "sync") {
    $("imGo").disabled = true; $("imGo").textContent = _t("pc.miseJour");
    try { const r = await applySync(imp.plan || planSync(imp), $("syncMiss")?.value || "", imp.file); imp = null; renderImport();
      toast(_t("pc.stockMisJour", r.changed, (r.changed) > 1 ? _t("pc.cartesModifiees") : _t("pc.carteModifiee"), r.added, (r.added) > 1 ? _t("pc.ajoutees") : _t("pc.ajoutee"), r.missing ? `, ${r.missing} ${(r.missing) > 1 ? _t("pc.absentesTraitees") : _t("pc.absenteTraitee")}` : "")); }
    catch (e) { toast(_t("pc.miseJourInterrompue") + esc(e.message || e)); $("imGo").disabled = false; }
    return;
  }
  const st = $("imSt").value, mode = $("imMode").value, id = "import:" + uid(), now = new Date().toISOString();
  const add = [], merged = [];
  for (const r of imp.rows) {
    const ex = mode === "merge" && match(r.row);
    if (ex) { patch(ex, { qty: ex.qty + r.row.qty }); merged.push(ex); continue; }
    add.push({ ...r.row, status: st, source: id, extra: { ...r.row.extra, file: imp.file }, created_at: now });
  }
  $("imGo").disabled = true; $("imGo").textContent = _t("pc.import3");
  try { await insertRows(add); imp = null; await loadAll();
    // après l'import : ses cartes à corriger (sans identifiant Cardmarket : inconnues ou plusieurs versions), sinon toutes ses cartes
    const fixN = S.items.filter((i) => i.source === id && onCardmarket(i.game) && !cmIdOf(i)).length, src = encodeURIComponent(id);
    toast(_t("pc.importTermine", add.length, (add.length) > 1 ? _t("pc.lignesAjoutees") : _t("pc.ligneAjoutee"), merged.length ? `, ${merged.length} ${(merged.length) > 1 ? _t("pc.quantitesAdditionnees") : _t("pc.quantiteAdditionnee")}` : "", fixN ? `<a class="lnk" href="#collection?src=${src}&issue=noid&view=table">${_t("pc.corriger3", fixN)}</a>` : `<a class="lnk" href="#collection?src=${src}">${_t("pc.voir")}</a>`)); }
  catch (e) { toast(_t("pc.importInterrompu") + esc(e.message || e)); $("imGo").disabled = false; }
}
function imports() {
  const m = new Map();
  for (const i of S.items) if (i.source?.startsWith("import:")) { const h = m.get(i.source) || { src: i.source, file: i.extra?.file || _t("pc.import2"), t: i.created_at, n: 0, cards: 0 }; h.n++; h.cards += i.qty; m.set(i.source, h); }
  return [...m.values()].sort((a, b) => b.t.localeCompare(a.t)).map((h) => ({ ...h, date: new Date(h.t).toLocaleString(LOCALE, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) }));
}

/* ================= page ================= */
export function renderIO() {
  if (!S.user || $("view-io").hidden) return;
  document.querySelectorAll("#ioTabs [data-sub]").forEach((b) => b.classList.toggle("on", b.dataset.sub === sub));
  sub === "export" ? renderExport() : renderImport();
}
export function openIO(path, qs) {   // #io/export, #io/export/selection, #io/import, #io/import?mode=stock
  const [s, sc] = (path || "export").split("/"); sub = s === "import" ? "import" : "export"; if (sc) scope = sc;
  if (sub === "import") { STOCKS = null; const was = intent; intent = new URLSearchParams(qs || "").get("mode") === "stock" ? "stock" : ""; if (imp && was !== intent) imp = null; }   // autre intention : on repart d'un fichier neuf
  renderIO();
}
export function mountIO() {
  $("ioTabs").onclick = (e) => { const b = e.target.closest("[data-sub]"); if (b) location.hash = "#io/" + b.dataset.sub; };
  const body = $("ioBody");
  body.addEventListener("change", (e) => {
    const t = e.target;
    if (t.name === "sc") { scope = t.value; renderExport(); }
    if (t.id === "exGame") { RULE.game = t.value; saveRule(); renderExport(); }
    if (t.id === "rKeep") { RULE.keep = t.value === "1"; saveRule(); renderExport(); }
    if (t.id === "rSrc") { RULE.src = t.value; saveRule(); renderExport(); }
    if (t.id === "rRound") { RULE.round = t.value; saveRule(); renderExport(); }
    if (t.dataset.min) { RULE.min[t.dataset.min] = parseFloat(t.value.replace(",", ".")) || 0; saveRule(); renderExport(); }
    if (t.id === "file" && t.files[0]) readFile(t.files[0]);
    if (t.id === "imMode" && imp) { imp.mode = t.value; renderImport(); }
  });
  body.addEventListener("input", (e) => { if (e.target.id === "rPct") { RULE.pct = +e.target.value; saveRule(); clearTimeout(RULE._t); RULE._t = setTimeout(renderExport, 120); } });
  body.addEventListener("click", async (e) => {
    const iss = e.target.closest("[data-issue]"); if (iss) { showIssue(iss.dataset.issue, iss.dataset.game); return; }
    if (e.target.id === "exGo") download();
    if (e.target.id === "exSend") envoyerExtension();
    if (e.target.id === "exCards") showExportCards();
    if (e.target.id === "imCards") showImportCards();
    if (e.target.id === "imCancel") { imp = null; renderImport(); }
    const st = e.target.closest("[data-stock]"); if (st) { useStock(st.dataset.stock); return; }
    if (e.target.id === "imGo") doImport();
    if (e.target.id === "syncUndo") { if (!(await ask(_t("pc.annulerLaDerniereMiseJour"), { ok: _t("pc.annulerLaMiseJour"), cancel: _t("pc.garder"), danger: true }))) return;
      const n = await undoSync(); renderImport(); toast(_t("pc.miseJourAnnuleeCommeAvant", n, (n) > 1 ? _t("pc.cartesRemises") : _t("pc.carteRemise"))); }
    const u = e.target.closest("[data-undo]");
    if (u) { const ids = S.items.filter((i) => i.source === u.dataset.undo).map((i) => i.id);
      if (!(await ask(_t("pc.annulerCetImportRetirerDe", ids.length, (ids.length) > 1 ? _t("pc.motLignePl") : _t("pc.motLigne")), { ok: _t("pc.annulerImport"), cancel: _t("pc.garder"), danger: true }))) return;
      await softDelete(ids); await loadAll(); toast(_t("pc.importAnnule", ids.length, (ids.length) > 1 ? _t("pc.lignesRetirees") : _t("pc.ligneRetiree"))); }
  });
  body.addEventListener("dragover", (e) => { if (e.target.closest("#drop")) { e.preventDefault(); $("drop").classList.add("over"); } });
  body.addEventListener("dragleave", (e) => { if (e.target.closest("#drop")) $("drop").classList.remove("over"); });
  body.addEventListener("drop", (e) => { if (!e.target.closest("#drop")) return; e.preventDefault(); const f = e.dataTransfer.files[0]; if (f) readFile(f); });
  onChange(() => { MATCH = null; renderIO(); });
}
