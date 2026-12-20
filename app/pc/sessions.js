import { _t, LOCALE } from "../i18n/i18n.js?v=1";
/* SkanR sur ordinateur — Sessions de scan : les sessions de l'appli (table scan_sessions, en lecture seule),
   suivies en direct pendant que le téléphone scanne, rangées dans la collection ou exportées en CSV Cardmarket.
   Les corrections se font dans l'appli, ou dans la collection une fois la session rangée. */
import { $, esc, eur, toast, S, sb, condBadge, rarIcon, foilIcon, imgTag, cote, GAMES } from "./store.js";
import { fromSession, storeSessions } from "./collection.js";
import { LANG_SHORT, langView, loadGame, dataFor, onCardmarket } from "../core/games.js";
import { buildCardmarketCsv, savedRule } from "../core/csv.js";

const LIVE_MS = 3 * 60 * 1000;          // modifiée depuis moins de 3 min : le téléphone scanne sans doute encore
let SES = [], cur = null, flt = "all", fq = "", timer = null, seen = new Set(), loaded = 0;

const rowsOf = (s) => (s.items || []).filter((it) => it && it.id && (it.key || it.code)).map((it) => ({ ...fromSession(it, s.id), _raw: it }));
const isLive = (s) => Date.now() - new Date(s.updated_at).getTime() < LIVE_MS;
const stored = (s) => { const ids = new Set(S.items.map((i) => i.id)), r = rowsOf(s); return r.length ? r.filter((x) => ids.has(x.id)).length / r.length : 0; };
const doubt = (r) => !!r._raw.edGuess || (Array.isArray(r._raw.cands) && r._raw.cands.length > 1 && !r._raw.picked);
const value = (rows) => rows.reduce((a, r) => a + (r.price ?? cote(r) ?? 0) * r.qty, 0);

async function fetchSessions() {
  const { data, error } = await sb.from("scan_sessions").select("id,name,created_at,updated_at,items").eq("deleted", false).not("id", "like", "sale-%").order("updated_at", { ascending: false });
  if (error) { toast(_t("pc.sessionsIndisponibles") + esc(error.message)); return; }
  SES = data || []; loaded = Date.now();
}
const when = (d) => new Date(d).toLocaleString(LOCALE, { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

function list() {
  $("sesList").innerHTML = SES.length ? SES.map((s) => { const r = rowsOf(s), st = isLive(s) ? "live" : stored(s) >= 1 ? "done" : "todo", d = r.filter(doubt).length, coms = [...new Set(r.map((x) => x.comment).filter(Boolean))];
    return `<button class="ss${s.id === cur ? " on" : ""}" data-sid="${esc(s.id)}">${_t("pc.ligneCartes3", st === "live" ? '<span class="livedot"></span>' : "", esc(s.name || when(s.created_at)), r.length, r.length > 1 ? "s" : "", r.reduce((a, x) => a + x.qty, 0), eur(value(r)), d ? _t("pc.verifier3", d) : "", coms.length ? _t("pc.comm2", coms.slice(0, 3).map((c) => `« ${esc(c)} »`).join(", "), coms.length > 3 ? "…" : "") : "")}
      <span class="st2 ${st}">${st === "live" ? _t("pc.enCoursSurLeTelephone") : st === "done" ? _t("pc.rangee") : stored(s) > 0 ? _t("pc.enPartieRangee") : _t("pc.ranger3")}</span>
      <span class="strip">${r.slice(0, 9).map((x) => imgTag(x, "")).join("")}</span></button>`; }).join("")
    : '<div class="empty">' + _t("pc.aucuneSessionScanneDesCartes") + '</div>';
}

function detail(keep) {
  const s = SES.find((x) => x.id === cur), el = $("sesDet");
  if (!s) { el.innerHTML = '<div class="empty">' + _t("pc.choisisUneSession") + '</div>'; return; }
  if (!keep) { el.classList.remove("swap"); void el.offsetWidth; el.classList.add("swap"); }
  const all = rowsOf(s), live = isLive(s), part = stored(s), q = fq.trim().toLowerCase();
  const rows = all.filter((r) => flt === "all" || (flt === "doubt" && doubt(r))).filter((r) => !q || (r.comment || "").toLowerCase().includes(q) || (r.name || "").toLowerCase().includes(q) || (r.code || "").toLowerCase().includes(q))
    .sort((a, b) => (b._raw.createdAt || 0) - (a._raw.createdAt || 0));
  const games = [...new Set(all.map((r) => r.game))].filter(onCardmarket);   // pas de CSV Cardmarket pour un jeu qui n'y est pas vendu
  el.innerHTML = `<div class="dhead"><div><span class="kind">${live ? _t("pc.sessionEnDirect") : part >= 1 ? _t("pc.sessionRangee") : _t("pc.sessionRanger")}</span><h2>${esc(s.name || when(s.created_at))}</h2></div>
      <div class="stats"><div class="stat">${_t("pc.cartes2", all.reduce((a, r) => a + r.qty, 0))}</div><div class="stat">${_t("pc.valeur", eur(value(all)))}</div><div class="stat">${_t("pc.verifier2", all.filter(doubt).length)}</div></div>
      <div class="acts">${part > 0 ? `<a class="btn ghost sm" href="#collection?src=${encodeURIComponent("session:" + s.id)}" style="text-decoration:none">${_t("pc.voirSesCartesDansLa")}</a>` : ""}${part >= 1 ? '<span class="okmsg">' + _t("pc.toutesLesCartesSontDans") + '</span>' : `<button class="btn primary sm" data-a="store">${part > 0 ? _t("pc.rangerLesNouvellesCartes") : _t("pc.rangerDansLaCollection")}</button>`}
        ${games.map((g) => `<button class="btn ghost sm" data-a="csv" data-g="${g}">${_t("pc.csvCardmarket", games.length > 1 ? " · " + esc(GAMES[g]?.name || g) : "")}</button>`).join("")}</div></div>
    ${live ? `<div class="livebar"><span class="livedot"></span><span>${_t("pc.leTelephoneScanneEnCe")}</span><span class="phone">${_t("pc.miseJour2", new Date(s.updated_at).toLocaleTimeString(LOCALE, { hour: "2-digit", minute: "2-digit", second: "2-digit" }))}</span></div>` : ""}
    <div class="flt"><div class="seg" id="sesFlt"><button data-f="all" class="${flt === "all" ? "on" : ""}">${_t("pc.toutes", all.length)}</button><button data-f="doubt" class="${flt === "doubt" ? "on" : ""}">${_t("pc.verifier", all.filter(doubt).length)}</button></div>
      <label class="find comf"><svg viewBox="0 0 24 24"><path d="M3 12V4h8l10 10-8 8z"/><circle cx="7.5" cy="8" r="1.5"/></svg><input id="sesQ" value="${esc(fq)}" placeholder="${_t("pc.commentaireNomCode")}"></label>
      <span class="spacer"></span><span class="faint" style="font-size:12px">${_t("pc.ceQueAppliLuEt")}</span></div>
    <div class="tablewrap"><table><thead><tr><th></th><th>${_t("pc.codeLu")}</th><th>${_t("pc.carte")}</th><th title="${_t("pc.commentaireCardmarket")}">${_t("pc.rangement2")}</th><th>${_t("pc.etatLangue")}</th><th class="r">${_t("pc.qte")}</th><th class="r">${_t("pc.cote2")}</th><th class="r">${_t("pc.monPrix2")}</th></tr></thead><tbody>
    ${rows.map((r) => { const d = doubt(r), isNew = !seen.has(r.id), cands = Array.isArray(r._raw.cands) ? r._raw.cands : [];
      return `<tr class="${isNew && keep ? "new" : ""}${d ? " doubt" : ""}"><td><span class="thw">${imgTag(r)}${foilIcon(r)}${r.rarity ? `<span class="rarb">${rarIcon(r.rarity, r.game)}</span>` : ""}</span></td>
        <td><span class="codeR">${esc(r.code || r.card_key)}</span>${d ? `<span class="conf q" title="${esc(cands.map((c) => c.rarity + (c.set ? " · " + c.set : "")).join(" / "))}">${r._raw.edGuess ? _t("pc.editionVerifier") : cands.length + _t("pc.versionsPossibles")}</span>` : ""}</td>
        <td><div class="cname"><b title="${esc(r.name)}">${esc(r.name || r.card_key)}</b><small><span class="setc" title="${esc(r.set_name)}">${esc(r.set_name)}</span>${r.first_ed ? '<span class="ed">1re</span>' : ""}</small></div></td>
        <td>${r.comment ? `<span class="mono" style="color:var(--o)">${esc(r.comment)}</span>` : '<span class="faint">—</span>'}</td>
        <td>${condBadge(r.condition)} <span class="faint">${esc(LANG_SHORT[langView(r)] || langView(r) || "")}</span></td>
        <td class="r"><b>${r.qty}</b></td><td class="r">${eur(cote(r))}</td><td class="r">${r.price != null ? eur(r.price) : '<span class="faint">—</span>'}</td></tr>`; }).join("")}
    </tbody></table>${rows.length ? "" : '<div class="empty">' + _t("pc.aucuneCarte") + '</div>'}</div>`;
  all.forEach((r) => seen.add(r.id));
}

/* suivi en direct : relecture toutes les 5 s tant que la page est ouverte et qu'une session bouge */
function tick() {
  clearTimeout(timer);
  if ($("view-sessions").hidden || document.hidden) return;
  timer = setTimeout(async () => {
    if ($("view-sessions").hidden) return;
    const before = new Map(SES.map((s) => [s.id, s.updated_at]));
    await fetchSessions();
    const moved = SES.some((s) => before.get(s.id) !== s.updated_at) || SES.length !== before.size;
    if (moved) { list(); if (cur) detail(true); }
    tick();
  }, SES.some(isLive) ? 5000 : 30000);
}

export async function renderSessions() {
  if (!SES.length || Date.now() - loaded > 15000) { $("sesList").innerHTML = '<p class="faint">' + _t("pc.chargementDesSessions") + '</p>'; await fetchSessions(); }
  if (!cur || !SES.some((s) => s.id === cur)) cur = SES[0]?.id || null;
  list(); detail(); tick();
  // bases des jeux des sessions qui ne sont pas encore dans la collection (ex. Magic) : chargées puis la page se redessine
  const need = [...new Set(SES.flatMap((s) => rowsOf(s).map((r) => r.game)))].filter((g) => GAMES[g] && !dataFor(g));   // jeu absent = Yu-Gi-Oh (comme fromSession)
  if (need.length) { await Promise.all(need.map((g) => loadGame(g).catch(() => null))); list(); detail(true); }
}

function csv(g) {
  const s = SES.find((x) => x.id === cur); if (!s) return;
  const rule = savedRule(localStorage.getItem("pc-rule"));
  const list = rowsOf(s).filter((r) => r.game === g), { csv, lines, missing } = buildCardmarketCsv(list, rule);
  const name = `cardmarket-${(s.name || "session").normalize("NFD").replace(/\p{M}/gu, "").replace(/[^A-Za-z0-9]+/g, "-").toLowerCase()}.csv`;
  const a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(new Blob([csv], { type: "text/csv" })), download: name });
  document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  toast(_t("pc.telecharge", esc(name), lines, (lines) > 1 ? _t("pc.motLignePl") : _t("pc.motLigne"), missing ? _t("pc.sansIdentifiantCardmarket3", missing) : ""));
}

export function mountSessions() {
  $("sesList").addEventListener("click", (e) => { const b = e.target.closest("[data-sid]"); if (b) { cur = b.dataset.sid; flt = "all"; fq = ""; list(); detail(); } });
  $("sesDet").addEventListener("click", async (e) => {
    const f = e.target.closest("[data-f]"); if (f) { flt = f.dataset.f; detail(true); return; }
    const a = e.target.closest("[data-a]"); if (!a) return;
    if (a.dataset.a === "csv") csv(a.dataset.g);
    if (a.dataset.a === "store") { await storeSessions([cur], a); list(); detail(true); }
  });
  $("sesDet").addEventListener("input", (e) => { if (e.target.id === "sesQ") { fq = e.target.value; const p = e.target.selectionStart; detail(true); const n = $("sesQ"); n.focus(); n.setSelectionRange(p, p); } });
  document.addEventListener("visibilitychange", () => { if (!document.hidden && !$("view-sessions").hidden) tick(); });
}
