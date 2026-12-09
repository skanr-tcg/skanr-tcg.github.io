/* SkanR sur ordinateur — Sessions de scan : les sessions de l'appli (table scan_sessions, en lecture seule),
   suivies en direct pendant que le téléphone scanne, rangées dans la collection ou exportées en CSV Cardmarket.
   Les corrections se font dans l'appli, ou dans la collection une fois la session rangée. */
import { $, esc, eur, toast, S, sb, condBadge, rarIcon, foilIcon, imgTag, cote, GAMES } from "./store.js";
import { fromSession, storeSessions } from "./collection.js";
import { LANG_SHORT, langView, loadGame, dataFor, onCardmarket } from "../core/games.js";
import { buildCardmarketCsv, DEFAULT_RULE } from "../core/csv.js";

const LIVE_MS = 3 * 60 * 1000;          // modifiée depuis moins de 3 min : le téléphone scanne sans doute encore
let SES = [], cur = null, flt = "all", fq = "", timer = null, seen = new Set(), loaded = 0;

const rowsOf = (s) => (s.items || []).filter((it) => it && it.id && (it.key || it.code)).map((it) => ({ ...fromSession(it, s.id), _raw: it }));
const isLive = (s) => Date.now() - new Date(s.updated_at).getTime() < LIVE_MS;
const stored = (s) => { const ids = new Set(S.items.map((i) => i.id)), r = rowsOf(s); return r.length ? r.filter((x) => ids.has(x.id)).length / r.length : 0; };
const doubt = (r) => !!r._raw.edGuess || (Array.isArray(r._raw.cands) && r._raw.cands.length > 1 && !r._raw.picked);
const value = (rows) => rows.reduce((a, r) => a + (r.price ?? cote(r) ?? 0) * r.qty, 0);

async function fetchSessions() {
  const { data, error } = await sb.from("scan_sessions").select("id,name,created_at,updated_at,items").eq("deleted", false).not("id", "like", "sale-%").order("updated_at", { ascending: false });
  if (error) { toast("Sessions indisponibles : " + esc(error.message)); return; }
  SES = data || []; loaded = Date.now();
}
const when = (d) => new Date(d).toLocaleString("fr-FR", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

function list() {
  $("sesList").innerHTML = SES.length ? SES.map((s) => { const r = rowsOf(s), st = isLive(s) ? "live" : stored(s) >= 1 ? "done" : "todo", d = r.filter(doubt).length, coms = [...new Set(r.map((x) => x.comment).filter(Boolean))];
    return `<button class="ss${s.id === cur ? " on" : ""}" data-sid="${esc(s.id)}"><b>${st === "live" ? '<span class="livedot"></span>' : ""}${esc(s.name || when(s.created_at))}</b>
      <small>${r.length} ligne${r.length > 1 ? "s" : ""} · ${r.reduce((a, x) => a + x.qty, 0)} cartes · ${eur(value(r))}${d ? ` · ${d} à vérifier` : ""}</small>
      ${coms.length ? `<small class="sloc">Comm. ${coms.slice(0, 3).map((c) => `« ${esc(c)} »`).join(", ")}${coms.length > 3 ? "…" : ""}</small>` : ""}
      <span class="st2 ${st}">${st === "live" ? "En cours sur le téléphone" : st === "done" ? "Rangée" : stored(s) > 0 ? "En partie rangée" : "À ranger"}</span>
      <span class="strip">${r.slice(0, 9).map((x) => imgTag(x, "")).join("")}</span></button>`; }).join("")
    : '<div class="empty"><b>Aucune session</b>Scanne des cartes dans l\'appli : elles apparaissent ici.</div>';
}

function detail(keep) {
  const s = SES.find((x) => x.id === cur), el = $("sesDet");
  if (!s) { el.innerHTML = '<div class="empty"><b>Choisis une session</b></div>'; return; }
  if (!keep) { el.classList.remove("swap"); void el.offsetWidth; el.classList.add("swap"); }
  const all = rowsOf(s), live = isLive(s), part = stored(s), q = fq.trim().toLowerCase();
  const rows = all.filter((r) => flt === "all" || (flt === "doubt" && doubt(r))).filter((r) => !q || (r.comment || "").toLowerCase().includes(q) || (r.name || "").toLowerCase().includes(q) || (r.code || "").toLowerCase().includes(q))
    .sort((a, b) => (b._raw.createdAt || 0) - (a._raw.createdAt || 0));
  const games = [...new Set(all.map((r) => r.game))].filter(onCardmarket);   // pas de CSV Cardmarket pour un jeu qui n'y est pas vendu
  el.innerHTML = `<div class="dhead"><div><span class="kind">${live ? "Session en direct" : part >= 1 ? "Session rangée" : "Session à ranger"}</span><h2>${esc(s.name || when(s.created_at))}</h2></div>
      <div class="stats"><div class="stat"><small>Cartes</small><b>${all.reduce((a, r) => a + r.qty, 0)}</b></div><div class="stat"><small>Valeur</small><b>${eur(value(all))}</b></div><div class="stat"><small>À vérifier</small><b style="color:var(--o)">${all.filter(doubt).length}</b></div></div>
      <div class="acts">${part > 0 ? `<a class="btn ghost sm" href="#collection?src=${encodeURIComponent("session:" + s.id)}" style="text-decoration:none">Voir ses cartes dans la collection</a>` : ""}${part >= 1 ? '<span class="okmsg">✓ Toutes les cartes sont dans ta collection</span>' : `<button class="btn primary sm" data-a="store">${part > 0 ? "Ranger les nouvelles cartes" : "Ranger dans la collection"}</button>`}
        ${games.map((g) => `<button class="btn ghost sm" data-a="csv" data-g="${g}">CSV Cardmarket${games.length > 1 ? " · " + esc(GAMES[g]?.name || g) : ""}</button>`).join("")}</div></div>
    ${live ? `<div class="livebar"><span class="livedot"></span><span><b>Le téléphone scanne en ce moment</b> : chaque carte apparaît ici toute seule. Les corrections se font dans l'appli.</span><span class="phone">mise à jour ${new Date(s.updated_at).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit", second: "2-digit" })}</span></div>` : ""}
    <div class="flt"><div class="seg" id="sesFlt"><button data-f="all" class="${flt === "all" ? "on" : ""}">Toutes (${all.length})</button><button data-f="doubt" class="${flt === "doubt" ? "on" : ""}">À vérifier (${all.filter(doubt).length})</button></div>
      <label class="find comf"><svg viewBox="0 0 24 24"><path d="M3 12V4h8l10 10-8 8z"/><circle cx="7.5" cy="8" r="1.5"/></svg><input id="sesQ" value="${esc(fq)}" placeholder="Commentaire, nom, code…"></label>
      <span class="spacer"></span><span class="faint" style="font-size:12px">Ce que l'appli a lu et la carte retenue · les plus récentes en haut</span></div>
    <div class="tablewrap"><table><thead><tr><th></th><th>Code lu</th><th>Carte</th><th title="Commentaire Cardmarket">Rangement</th><th>État · langue</th><th class="r">Qté</th><th class="r">Cote</th><th class="r">Mon prix</th></tr></thead><tbody>
    ${rows.map((r) => { const d = doubt(r), isNew = !seen.has(r.id), cands = Array.isArray(r._raw.cands) ? r._raw.cands : [];
      return `<tr class="${isNew && keep ? "new" : ""}${d ? " doubt" : ""}"><td><span class="thw">${imgTag(r)}${foilIcon(r)}${r.rarity ? `<span class="rarb">${rarIcon(r.rarity, r.game)}</span>` : ""}</span></td>
        <td><span class="codeR">${esc(r.code || r.card_key)}</span>${d ? `<span class="conf q" title="${esc(cands.map((c) => c.rarity + (c.set ? " · " + c.set : "")).join(" / "))}">${r._raw.edGuess ? "édition à vérifier" : cands.length + " versions possibles"}</span>` : ""}</td>
        <td><div class="cname"><b title="${esc(r.name)}">${esc(r.name || r.card_key)}</b><small><span class="setc" title="${esc(r.set_name)}">${esc(r.set_name)}</span>${r.first_ed ? '<span class="ed">1re</span>' : ""}</small></div></td>
        <td>${r.comment ? `<span class="mono" style="color:var(--o)">${esc(r.comment)}</span>` : '<span class="faint">—</span>'}</td>
        <td>${condBadge(r.condition)} <span class="faint">${esc(LANG_SHORT[langView(r)] || langView(r) || "")}</span></td>
        <td class="r"><b>${r.qty}</b></td><td class="r">${eur(cote(r))}</td><td class="r">${r.price != null ? eur(r.price) : '<span class="faint">—</span>'}</td></tr>`; }).join("")}
    </tbody></table>${rows.length ? "" : '<div class="empty"><b>Aucune carte</b></div>'}</div>`;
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
  if (!SES.length || Date.now() - loaded > 15000) { $("sesList").innerHTML = '<p class="faint">Chargement des sessions…</p>'; await fetchSessions(); }
  if (!cur || !SES.some((s) => s.id === cur)) cur = SES[0]?.id || null;
  list(); detail(); tick();
  // bases des jeux des sessions qui ne sont pas encore dans la collection (ex. Magic) : chargées puis la page se redessine
  const need = [...new Set(SES.flatMap((s) => (s.items || []).map((it) => it?.game).filter(Boolean)))].filter((g) => GAMES[g] && !dataFor(g));
  if (need.length) { await Promise.all(need.map((g) => loadGame(g).catch(() => null))); list(); detail(true); }
}

function csv(g) {
  const s = SES.find((x) => x.id === cur); if (!s) return;
  const rule = Object.assign(structuredClone(DEFAULT_RULE), JSON.parse(localStorage.getItem("pc-rule") || "{}"));
  const list = rowsOf(s).filter((r) => r.game === g), { csv, lines, missing } = buildCardmarketCsv(list, rule);
  const name = `cardmarket-${(s.name || "session").normalize("NFD").replace(/\p{M}/gu, "").replace(/[^A-Za-z0-9]+/g, "-").toLowerCase()}.csv`;
  const a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(new Blob([csv], { type: "text/csv" })), download: name });
  document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  toast(`${esc(name)} téléchargé · ${lines} ${(lines) > 1 ? "lignes" : "ligne"}${missing ? ` · ${missing} sans identifiant Cardmarket` : ""}`);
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
