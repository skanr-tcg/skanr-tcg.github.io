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

let sub = "export", scope = "", imp = null, intent = "";   // intent : "stock" (mettre à jour le stock Cardmarket) ou "" (importer dans la collection)
const RULE = savedRule(localStorage.getItem("pc-rule"));
const saveRule = () => { const { _t, ...r } = RULE; localStorage.setItem("pc-rule", JSON.stringify(r)); };

/* ================= export ================= */
function scopes() {
  const sel = selection();
  return [
    ["selection", `Ma sélection dans la collection`, sel],
    ["filter", `Le filtre actuel de la collection`, visible()],
    ["avendre", `Tout ce qui est « À vendre »`, S.items.filter((i) => i.status === "avendre")],
    ["all", `Toute la collection (hors vendues)`, S.items.filter((i) => i.status !== "vendu")],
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
  const fix = (k) => ` <button class="lnk" data-issue="${k}" data-game="${game}">Voir et corriger ›</button>`;
  const checks = [
    [missing ? "w" : "ok", missing ? `${missing} ${(missing) > 1 ? "cartes" : "carte"} sans identifiant Cardmarket : version à choisir dans la fiche (sinon refusées par Cardmarket).${fix("noid")}` : "Toutes les cartes ont leur identifiant Cardmarket"],
    [noPrice ? "w" : "ok", RULE.src === "none" ? "Prix laissés vides (sauf « mon prix ») : l'Auto-Pricing pourra les fixer" : noPrice ? `${noPrice} ${(noPrice) > 1 ? "cartes" : "carte"} sans prix ni cote : à compléter.${fix("noprice")}` : "Toutes les cartes ont un prix"],
    [nocond ? "w" : "ok", nocond ? `${nocond} ${(nocond) > 1 ? "cartes" : "carte"} sans état : exportées en NM.${fix("nocond")}` : "Tous les états sont renseignés"],
    [sold ? "w" : "ok", sold ? `${sold} ${(sold) > 1 ? "cartes" : "carte"} déjà en vente sur eBay / Vinted` : "Aucune carte déjà en vente ailleurs"],
  ];
  $("ioBody").innerHTML = `<div class="grid2io">
    <div>
      <div class="box"><h3>Quelles cartes ?</h3><div class="scope">${sc.map(([k, lab, l]) => `<label class="radio"><input type="radio" name="sc" value="${k}"${k === scope ? " checked" : ""}><b>${lab}</b><small>${l.length} lignes · ${l.reduce((s, i) => s + i.qty, 0)} cartes</small></label>`).join("")}</div>
        ${games.length > 1 ? `<div class="fld" style="margin-top:12px"><label>Un fichier par jeu : lequel ?</label><select id="exGame">${games.map((x) => `<option value="${x}"${x === game ? " selected" : ""}>${esc(GAMES[x]?.name || x)}</option>`).join("")}</select></div>` : ""}</div>
      <div class="box"><h3>Règle de prix <small>pour les cartes sans « mon prix », ou toutes</small></h3>
        <div class="rule">
          <div class="fld"><label>Si j'ai donné un prix</label><select id="rKeep"><option value="1"${RULE.keep ? " selected" : ""}>Garder mon prix</option><option value="0"${RULE.keep ? "" : " selected"}>Appliquer la règle quand même</option></select></div>
          <div class="fld"><label>Base</label><select id="rSrc"><option value="none"${RULE.src === "none" ? " selected" : ""}>Laisser vide (Auto-Pricing)</option><option value="trend"${RULE.src === "trend" ? " selected" : ""}>Cote du jour Cardmarket</option><option value="low"${RULE.src === "low" ? " selected" : ""}>Prix « à partir de »</option></select></div>
          ${RULE.src === "none" ? "" : `<div class="fld"><label>Ajustement <span>${RULE.pct} %</span></label><input type="range" id="rPct" min="70" max="140" value="${RULE.pct}" style="padding:0;border:0;accent-color:var(--o)"></div>
          <div class="fld"><label>Arrondi</label><select id="rRound"><option value="cent"${RULE.round === "cent" ? " selected" : ""}>Au centime</option><option value="x9"${RULE.round === "x9" ? " selected" : ""}>Finir en ,x9</option><option value="49"${RULE.round === "49" ? " selected" : ""}>À ,49 ou ,99</option></select></div>`}
        </div>
        ${RULE.src === "none" ? `<p class="hint">Les cartes sans « mon prix » partent sans prix : BetterCardMarket ou l'Auto-Pricing de Cardmarket les fixent après l'import.</p>` : `<div class="fld" style="margin:4px 0 0"><label>Prix minimum par rareté</label></div>
        <div class="minp">${Object.entries(RULE.min).map(([r, v]) => `<label title="${esc(r)}"><span>${rarIcon(r)}</span><input data-min="${esc(r)}" value="${String(v).replace(".", ",")}"></label>`).join("")}</div>`}
      </div>
      <div class="box flat"><h3>Aperçu <small>${list.length ? `15 premières lignes sur ${list.length}` : ""}</small></h3>
        ${list.length ? `<div class="tablewrap" style="border-top:0"><table><thead><tr><th></th><th>Carte</th><th>État</th><th class="r">Qté</th><th class="r">Cote</th><th class="r">Exporté à</th></tr></thead><tbody>
        ${list.slice(0, 15).map((it) => { const p = priceFor(it, RULE);
          return `<tr><td>${imgTag(it)}</td><td><div class="cname"><b>${esc(nameIn(it))}</b><small>${esc(it.code || it.card_key)} ${rarIcon(it.rarity, it.game)}${foilIcon(it)}${cmIdOf(it) ? "" : ' <span class="warnid">sans identifiant</span>'}</small></div></td><td>${condBadge(it.condition)}</td><td class="r">${it.qty}</td><td class="r">${eur(cote(it))}</td><td class="r"><b class="newp">${eur(p.price)}</b><br><span class="src-tag">${p.src}</span></td></tr>`; }).join("")}
        </tbody></table></div>` : '<p class="faint">Aucune carte dans ce choix.</p>'}
      </div>
    </div>
    <div class="side3">
      <div class="box"><h3>Vérification</h3>${checks.map(([k, t]) => `<div class="check ${k}"><i>${k === "ok" ? "✓" : "!"}</i>${t}</div>`).join("")}
        <div class="fld" style="margin-top:12px"><label>Après l'export</label><select id="exAfter"><option value="cm">Passer en « En vente · Cardmarket »</option><option value="">Ne rien changer</option></select></div>
        <button class="btn export" id="exGo" style="width:100%;justify-content:center"${lines ? "" : " disabled"}>Télécharger le CSV — ${lines} ligne${lines > 1 ? "s" : ""}</button>
        <button class="btn ghost" id="exCards" style="width:100%;justify-content:center;margin-top:6px"${lines ? "" : " disabled"}>Voir les cartes du CSV</button>
        <p class="hint">Ensuite : BetterCardMarket › « Lister en masse », ou Cardmarket › Stock › importer.</p></div>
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
  toast(`${esc(name)} téléchargé · ${lines} ${(lines) > 1 ? "lignes" : "ligne"}${after ? " · passées « En vente »" : ""}`); changed();
}

/* ================= import ================= */
function renderImport() {
  const hist = imports();
  $("ioBody").innerHTML = `<div class="grid2io"><div>
    ${!imp ? stocksBox() + `<div class="box"><div class="drop" id="drop"><svg class="big" viewBox="0 0 24 24"><path d="M12 16V4M7 9l5-5 5 5"/><path d="M4 14v5a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-5"/></svg>
        <h4>${intent === "stock" ? "Dépose ton export de stock Cardmarket" : "Dépose ton fichier CSV ici"}</h4><p>ou <label class="lnk">choisis-le<input type="file" id="file" accept=".csv,text/csv" hidden></label> — ${intent === "stock" ? "il fait foi pour tes cartes « en vente · Cardmarket » : aperçu avant d'écrire, annulable" : "les cartes vont dans ta collection (pas dans ton stock Cardmarket) · export Cardmarket, CSV de l'appli SkanR, PowerTools"}</p></div></div>`
      : importPreview()}
    </div><div class="side3">
      ${(() => { const u = lastSync(); return u ? `<div class="box flat"><h3>Dernière mise à jour du stock</h3><div class="hrow"><div><b>${esc(u.file || "Stock Cardmarket")}</b><small>${new Date(u.at).toLocaleString("fr-FR", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })} · ${Object.keys(u.prev).length} ${(Object.keys(u.prev).length) > 1 ? "cartes modifiées" : "carte modifiée"} · ${u.added.length} ${(u.added.length) > 1 ? "ajoutées" : "ajoutée"}</small></div><span class="hacts"><button class="lnk" id="syncUndo">Annuler</button></span></div></div>` : ""; })()}
      <div class="box flat"><h3>Historique <small>annulable</small></h3>${hist.length ? hist.map((h) => `<div class="hrow"><div><b>${esc(h.file)}</b><small>${h.date} · ${h.n} lignes · ${h.cards} cartes</small></div><span class="hacts"><a class="lnk" href="#collection?src=${encodeURIComponent(h.src)}">Voir ›</a><button class="lnk" data-undo="${esc(h.src)}">Annuler</button></span></div>`).join("") : '<p class="faint">Aucun import pour l\'instant.</p>'}</div>
    </div></div>`;
}
function importPreview() {
  const { rows, bad, file, game } = imp;
  const known = rows.filter((r) => r.known).length, unknown = rows.length - known, cards = rows.reduce((s, r) => s + r.row.qty, 0);
  const dup = rows.filter((r) => match(r.row)).length;
  return `<div class="box"><h3>${esc(file)} <small>${esc(GAMES[game]?.name || game)} · ${rows.length} lignes · ${cards} cartes</small><button class="btn primary sm cv-open" id="imCards">Cartes du CSV</button></h3>
    <div class="tally"><div class="g"><b>${known}</b><span>reconnues dans la base</span></div><div class="w"><b>${unknown}</b><span>inconnues : gardées avec le nom du fichier</span></div><div class="x"><b>${bad.length}</b><span>illisibles, mises de côté</span></div></div>
    <div class="rule" style="margin-top:12px">
      <div class="fld"${imp.mode === "sync" ? " hidden" : ""}><label>Statut des cartes importées</label><select id="imSt"><option value="collection">Collection</option><option value="avendre">À vendre</option><option value="cm">Déjà en vente sur Cardmarket</option></select></div>
      <div class="fld"><label>Que faire de ce fichier ? <span>${dup} ${(dup) > 1 ? "lignes" : "ligne"} déjà dans ma collection</span></label><select id="imMode"><option value="sync"${imp.mode === "sync" ? " selected" : ""}>Mettre à jour mon stock Cardmarket (le fichier fait foi)</option><option value="merge"${imp.mode === "merge" ? " selected" : ""}>Ajouter : additionner les quantités</option><option value="add"${imp.mode === "add" ? " selected" : ""}>Ajouter : lignes à part</option></select></div>
    </div>
    ${imp.mode === "sync" ? syncPreview() : ""}
    <div class="tablewrap" style="border-top:0;max-height:380px;overflow:auto"><table><thead><tr><th>Ligne</th><th>Carte</th><th>Code</th><th>État</th><th class="r">Qté</th><th class="r">Prix</th><th></th></tr></thead><tbody>
      ${rows.slice(0, 60).map((r) => `<tr><td class="faint">${r.line}</td><td><b>${esc(r.row.name)}</b> ${rarIcon(r.row.rarity, r.row.game)}${foilIcon(r.row)}</td><td class="mono">${esc(r.row.code || r.row.card_key)}</td><td>${condBadge(r.row.condition)}</td><td class="r">${r.row.qty}</td><td class="r">${eur(r.row.price)}</td><td>${r.known ? "" : '<span class="warnid">inconnue</span>'}${match(r.row) ? ' <span class="dupt">déjà là</span>' : ""}</td></tr>`).join("")}
    </tbody></table></div>${rows.length > 60 ? `<p class="faint">… et ${rows.length - 60} autres lignes</p>` : ""}
    ${bad.length ? `<details style="margin-top:8px"><summary class="faint">${bad.length} ${(bad.length) > 1 ? "lignes mises" : "ligne mise"} de côté</summary>${bad.slice(0, 30).map((b) => `<div class="faint" style="font-size:12px">ligne ${b.line} : ${esc(b.why)} — ${esc(b.raw)}</div>`).join("")}</details>` : ""}
    <div class="ctl2"><button class="btn ghost" id="imCancel">Changer de fichier</button><button class="btn primary" id="imGo">${imp.mode === "sync" ? "Mettre à jour mon stock" : `Importer ${rows.length} lignes`}</button></div></div>`;
}
/* aperçu de la mise à jour du stock : ce qui change avant d'écrire quoi que ce soit */
function syncPreview() {
  const p = imp.plan || (imp.plan = planSync(imp)), qd = p.changed.filter((c) => c.qty !== c.have), pd = p.changed.filter((c) => c.priceChanged && c.qty === c.have);
  const li = (t, l, f) => l.length ? `<details class="sdet"><summary><b>${l.length}</b> ${t}</summary>${l.slice(0, 40).map(f).join("")}${l.length > 40 ? `<div class="faint">… et ${l.length - 40} autres</div>` : ""}</details>` : "";
  const nm = (x) => `${esc(x.name)} <span class="faint">${esc(x.code || x.card_key)} · ${esc(x.condition || "?")} · ${esc(LANG_SHORT[langView(x)] || x.lang || "")}${x.comment ? " · " + esc(x.comment) : ""}</span>`;
  return `<div class="sync"><div class="tally"><div class="g"><b>${p.same}</b><span>identiques</span></div><div class="w"><b>${p.changed.length}</b><span>à mettre à jour</span></div><div class="g"><b>${p.added.length}</b><span>nouvelles dans ta collection</span></div><div class="x"><b>${p.missing.length}</b><span>en vente chez toi, absentes du fichier</span></div></div>
    ${li("quantités changées", qd, (c) => `<div class="sl">${nm(c.items[0])} <b>${c.have} → ${c.qty}</b></div>`)}
    ${li("prix changés", pd, (c) => `<div class="sl">${nm(c.items[0])} <b>${eur(c.items[0].price)} → ${eur(c.price)}</b></div>`)}
    ${li("passent « en vente · Cardmarket » (étaient en collection ou à vendre)", p.changed.filter((c) => c.moved), (c) => `<div class="sl">${nm(c.items[0])}</div>`)}
    ${li("nouvelles, ajoutées en vente", p.added, (r) => `<div class="sl">${nm(r)} ×${r.qty}</div>`)}
    ${p.missing.length > 50 && p.missing.length > (p.same + p.changed.length) * 0.3 ? `<div class="issuebar"><i>!</i><div><b>Beaucoup de cartes absentes du fichier (${p.missing.length})</b><small>L'export est peut-être incomplet (export interrompu, un seul jeu, une seule extension…). Laisse « Ne rien changer » pour les absentes, sauf si tu es sûr qu'il contient tout ton stock ${esc(GAMES[p.game]?.name || p.game)}.</small></div></div>` : ""}
    ${p.missing.length ? `<div class="fld" style="margin-top:10px"><label>${p.missing.length} ${(p.missing.length) > 1 ? "cartes" : "carte"} « en vente · Cardmarket » chez toi, absentes du fichier (vendues ou retirées)</label><select id="syncMiss"><option value="">Ne rien changer</option><option value="vendu">Les passer en « Vendue »</option><option value="collection">Les remettre en « Collection »</option></select></div>${li("absentes du fichier", p.missing, (i) => `<div class="sl">${nm(i)} ×${i.qty}</div>`)}` : ""}
    ${p.noid.length ? `<div class="issuebar"><i>!</i><div><b>${p.noid.length} ${(p.noid.length) > 1 ? "cartes" : "carte"} en vente sans identifiant Cardmarket : impossibles à comparer, laissées telles quelles</b><small>Choisis leur version pour qu'elles soient prises en compte à la prochaine mise à jour. <a class="lnk" href="#collection?issue=noid&game=${p.game}&view=table">Les corriger ›</a></small></div></div>` : ""}
    <p class="faint" style="font-size:12px;margin:8px 0 0">Seules les cartes ${esc(GAMES[p.game]?.name || p.game)} sont concernées. La mise à jour peut être annulée ensuite (« Dernière mise à jour du stock »).</p></div>`;
}
/* « Cartes du CSV » : la grille des cartes du fichier lu ou téléchargé */
function showImportCards() {
  openCsvCards({ title: "Cartes du CSV · " + imp.file, sub: (GAMES[imp.game]?.name || imp.game) + " · import", rows: imp.rows.map((r) => ({ it: r.row,
    tags: [r.known ? "" : r.ambiguous ? "Plusieurs versions possibles" : "Inconnue dans la base", match(r.row) ? "Déjà dans ma collection" : "", r.row.condition ? "" : "Sans état"].filter(Boolean) })) });
}
function showExportCards(file) {
  const { list, game } = exportList();
  openCsvCards({ title: "Cartes du CSV" + (file ? " · " + file : ""), sub: (GAMES[game]?.name || game) + (file ? " · exporté" : " · aperçu de l'export"), rows: list.map((it) => { const p = priceFor(it, RULE);
    return { it: { ...it, price: p.price }, tags: [cmIdOf(it) ? "" : "Sans identifiant Cardmarket", p.price ? "" : "Sans prix", it.condition ? "" : "Sans état (exportée en NM)", ["ebay", "vinted"].includes(it.status) ? "Déjà en vente ailleurs" : ""].filter(Boolean) }; }) });
}
const sameKey = (r) => [r.game, r.cm_id || r.card_key, r.rarity, r.lang, r.condition, r.first_ed, r.comment].join("|");
let MATCH = null;
const match = (r) => { if (!MATCH) MATCH = new Map(S.items.filter((i) => i.status !== "vendu").map((i) => [sameKey(i), i])); return MATCH.get(sameKey(r)); };
async function readFile(f) { try { await readText(await f.text(), f.name); } catch (e) { $("imWait")?.remove(); toast(esc(e.message || e)); } }
/** lit un CSV Cardmarket (fichier déposé ou export de stock de l'extension) ; game : connu d'avance, sinon deviné */
async function readText(text, name, known) {
  $("ioBody").insertAdjacentHTML("afterbegin", '<p class="faint" id="imWait">Lecture du fichier et des bases de cartes…</p>');
  const gs = ["ygo", "op", "rb", "pk", "pj", "mg"]; await Promise.all((known ? [known] : gs).map((g) => loadGame(g).catch(() => null)));
  const game = known || guessGame(text, gs.filter((g) => dataFor(g)));
  const { rows, bad } = readCardmarketCsv(text, game);
  MATCH = null; imp = { rows, bad, file: name, game, mode: intent === "stock" ? "sync" : "merge" }; renderImport(); showImportCards();
}

/* exports de stock faits par l'extension BetterCardMarket (« Export du stock »), gardés par son programme local */
const CM_GAME = { YuGiOh: "ygo", Pokemon: "pk", OnePiece: "op", Riftbound: "rb", Magic: "mg" };
let STOCKS = null;
async function loadStocks() {
  try { const r = await fetch("http://127.0.0.1:8790/api/stock", { headers: { "X-SkanR": "1" }, cache: "no-store", signal: AbortSignal.timeout(2500) }); STOCKS = r.ok ? (await r.json()).exports || [] : []; }
  catch { STOCKS = []; }
  if (sub === "import" && !imp) renderImport();
}
function stocksBox() {
  if (intent !== "stock") return "";
  if (STOCKS === null) { loadStocks(); return `<div class="box flat"><p class="faint">Recherche des exports de stock de l'extension…</p></div>`; }
  if (!STOCKS.length) return `<div class="box flat"><h3>Exports de l'extension</h3><p class="faint" style="font-size:12.5px">Aucun pour l'instant. Lance « Export du stock » de BetterCardMarket sur Cardmarket : à la fin, il apparaîtra ici (programme local allumé).</p></div>`;
  return `<div class="box"><h3>Exports de l'extension <small>le plus simple : un clic</small></h3>${STOCKS.map((x) => `<div class="hrow"><div><b>${esc(GAMES[CM_GAME[x.jeu]]?.name || x.jeu)}</b><small>${new Date(x.at).toLocaleString("fr-FR", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })} · ${(x.lignes || 0).toLocaleString("fr-FR")} lignes</small></div><span class="hacts"><button class="btn primary sm" data-stock="${esc(x.jeu)}">Utiliser</button></span></div>`).join("")}</div>`;
}
async function useStock(jeu) {
  try {
    const r = await fetch(`http://127.0.0.1:8790/api/stock?jeu=${encodeURIComponent(jeu)}`, { headers: { "X-SkanR": "1" }, cache: "no-store" });
    const x = (await r.json()).export; if (!x?.texte) throw new Error("export introuvable");
    await readText(x.texte, `Export du stock ${GAMES[CM_GAME[jeu]]?.name || jeu} · ${new Date(x.at).toLocaleDateString("fr-FR")}`, CM_GAME[jeu]);
  } catch (e) { $("imWait")?.remove(); toast("Export de stock illisible : " + esc(e.message || e)); }
}
async function doImport() {
  if (imp.mode === "sync") {
    $("imGo").disabled = true; $("imGo").textContent = "Mise à jour…";
    try { const r = await applySync(imp.plan || planSync(imp), $("syncMiss")?.value || "", imp.file); imp = null; renderImport();
      toast(`Stock mis à jour : ${r.changed} ${(r.changed) > 1 ? "cartes modifiées" : "carte modifiée"}, ${r.added} ${(r.added) > 1 ? "ajoutées" : "ajoutée"}${r.missing ? `, ${r.missing} ${(r.missing) > 1 ? "absentes traitées" : "absente traitée"}` : ""}`); }
    catch (e) { toast("Mise à jour interrompue : " + esc(e.message || e)); $("imGo").disabled = false; }
    return;
  }
  const st = $("imSt").value, mode = $("imMode").value, id = "import:" + uid(), now = new Date().toISOString();
  const add = [], merged = [];
  for (const r of imp.rows) {
    const ex = mode === "merge" && match(r.row);
    if (ex) { patch(ex, { qty: ex.qty + r.row.qty }); merged.push(ex); continue; }
    add.push({ ...r.row, status: st, source: id, extra: { ...r.row.extra, file: imp.file }, created_at: now });
  }
  $("imGo").disabled = true; $("imGo").textContent = "Import…";
  try { await insertRows(add); imp = null; await loadAll();
    // après l'import : ses cartes à corriger (sans identifiant Cardmarket : inconnues ou plusieurs versions), sinon toutes ses cartes
    const fixN = S.items.filter((i) => i.source === id && onCardmarket(i.game) && !cmIdOf(i)).length, src = encodeURIComponent(id);
    toast(`Import terminé : ${add.length} ${(add.length) > 1 ? "lignes ajoutées" : "ligne ajoutée"}${merged.length ? `, ${merged.length} ${(merged.length) > 1 ? "quantités additionnées" : "quantité additionnée"}` : ""} · ${fixN ? `<a class="lnk" href="#collection?src=${src}&issue=noid&view=table">${fixN} à corriger ›</a>` : `<a class="lnk" href="#collection?src=${src}">Voir ›</a>`}`); }
  catch (e) { toast("Import interrompu : " + esc(e.message || e)); $("imGo").disabled = false; }
}
function imports() {
  const m = new Map();
  for (const i of S.items) if (i.source?.startsWith("import:")) { const h = m.get(i.source) || { src: i.source, file: i.extra?.file || "Import", t: i.created_at, n: 0, cards: 0 }; h.n++; h.cards += i.qty; m.set(i.source, h); }
  return [...m.values()].sort((a, b) => b.t.localeCompare(a.t)).map((h) => ({ ...h, date: new Date(h.t).toLocaleString("fr-FR", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) }));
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
    if (e.target.id === "exCards") showExportCards();
    if (e.target.id === "imCards") showImportCards();
    if (e.target.id === "imCancel") { imp = null; renderImport(); }
    const st = e.target.closest("[data-stock]"); if (st) { useStock(st.dataset.stock); return; }
    if (e.target.id === "imGo") doImport();
    if (e.target.id === "syncUndo") { if (!(await ask("Annuler la dernière mise à jour du stock : remettre les quantités, prix et statuts d'avant, et retirer les cartes ajoutées ?", { ok: "Annuler la mise à jour", cancel: "Garder", danger: true }))) return;
      const n = await undoSync(); renderImport(); toast(`Mise à jour annulée : ${n} ${(n) > 1 ? "cartes remises" : "carte remise"} comme avant`); }
    const u = e.target.closest("[data-undo]");
    if (u) { const ids = S.items.filter((i) => i.source === u.dataset.undo).map((i) => i.id);
      if (!(await ask(`Annuler cet import : retirer ${ids.length} ${(ids.length) > 1 ? "lignes" : "ligne"} de la collection ?`, { ok: "Annuler l'import", cancel: "Garder", danger: true }))) return;
      await softDelete(ids); await loadAll(); toast(`Import annulé : ${ids.length} ${(ids.length) > 1 ? "lignes retirées" : "ligne retirée"}`); }
  });
  body.addEventListener("dragover", (e) => { if (e.target.closest("#drop")) { e.preventDefault(); $("drop").classList.add("over"); } });
  body.addEventListener("dragleave", (e) => { if (e.target.closest("#drop")) $("drop").classList.remove("over"); });
  body.addEventListener("drop", (e) => { if (!e.target.closest("#drop")) return; e.preventDefault(); const f = e.dataTransfer.files[0]; if (f) readFile(f); });
  onChange(() => { MATCH = null; renderIO(); });
}
