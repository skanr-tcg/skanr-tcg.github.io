/* SkanR sur ordinateur — Listes : extensions à compléter et decks (table lists, supabase/schema-lists.sql).
   Set à compléter : toutes les cartes d'une extension (base du jeu), possédées ou manquantes d'après la collection,
                     par numéro ou par version (rareté), avec le coût des manquantes à la cote du jour.
   Deck : un .ydk (codes des cartes) ou une liste collée (« 3 Ash Blossom & Joyous Spring ») : ce que tu as déjà,
          ce qui manque, et combien ça coûte (version la moins chère). */
import { $, esc, eur, toast, uid, S, sb, imgTag, GAMES, rarIcon, ask } from "./store.js";
import { dataFor, loadGame, cmPrice, cardImage } from "../core/games.js";
import { nat } from "./binders.js";
import { openShare, absImg } from "./partage.js";

let LISTS = [], cur = null, filt = "all", loaded = false, creating = null, q = "", SHARE = null;   // SHARE : de quoi partager la liste affichée
const live = () => S.items.filter((i) => i.status !== "vendu");

/* ---------- données ---------- */
async function loadLists() {
  const { data, error } = await sb.from("lists").select("*").eq("deleted", false).order("position").order("created_at");
  if (error) { LISTS = []; loaded = "erreur"; return error; }
  LISTS = data || []; loaded = true; return null;
}
async function saveList(l) {
  l.updated_at = new Date().toISOString();
  const { error } = await sb.from("lists").upsert({ id: l.id, kind: l.kind, name: l.name, game: l.game, data: l.data, position: l.position || 0, updated_at: l.updated_at, deleted: !!l.deleted });
  if (error) throw error;
}

/* ---------- index de la base (une fois par jeu) ---------- */
const IDX = new Map();
function index(g) {
  if (IDX.has(g)) return IDX.get(g);
  const D = dataFor(g); if (!D) return null;
  const sets = new Map(), byCard = new Map(), names = new Map(), pass = new Map();
  for (const [key, list] of Object.entries(D.prints)) {
    const pre = key.slice(0, key.lastIndexOf("-")); if (!pre) continue;
    const name = D.sets?.[list[0][1]] || pre;
    if (!sets.has(pre)) sets.set(pre, { pre, name, keys: [] });
    sets.get(pre).keys.push(key);
    for (const x of list) { if (!byCard.has(x[0])) byCard.set(x[0], []); byCard.get(x[0]).push([key, x]); }
  }
  D.cards.forEach((c, i) => { for (const n of [c[0], c[1]]) if (n && !names.has(n.toLowerCase())) names.set(n.toLowerCase(), i); if (g === "ygo" && c[2]) pass.set(String(c[2]), i); });
  const r = { D, sets, byCard, names, pass }; IDX.set(g, r); return r;
}
const cheapest = (ix, card) => { const p = (ix.byCard.get(card) || []).map(([, x]) => cmPrice(x[3])?.lo).filter((v) => v != null); return p.length ? Math.min(...p) : null; };

/* ---------- set à compléter ---------- */
function setView(l) {
  const ix = index(l.game); if (!ix) return '<p class="faint">Chargement de la base…</p>';
  const s = ix.sets.get(l.data.prefix); if (!s) return `<div class="empty"><b>Extension introuvable</b>${esc(l.data.prefix)}</div>`;
  const byV = !!l.data.byVersion, mine = live().filter((i) => i.game === l.game);
  const own = new Map(); for (const i of mine) { const k = byV ? i.card_key + "|" + i.rarity : i.card_key; own.set(k, (own.get(k) || 0) + i.qty); }
  const slots = [];
  for (const key of [...s.keys].sort(nat.compare)) {
    const list = ix.D.prints[key];
    if (byV) for (const x of list.filter((x, i) => list.findIndex((y) => y[0] === x[0] && y[2] === x[2]) === i)) slots.push({ key, card: x[0], rarity: x[2], cm: x[3], n: own.get(key + "|" + x[2]) || 0 });
    else slots.push({ key, card: list[0][0], rarity: list.map((x) => x[2]).join(" / "), cm: list.flatMap((x) => [].concat(x[3] || [])), n: own.get(key) || 0 });
  }
  const nm = (c) => ix.D.cards[c]?.[1] || ix.D.cards[c]?.[0] || "";
  SHARE = { kind: "set", title: l.name, rows: (pr) => slots.map((x) => ({ n: nm(x.card), c: x.key, r: x.rarity, q: x.n, miss: x.n ? 0 : 1, g: l.game, i: absImg(cardImage(l.game, x.card, true)), a: absImg(cardImage(l.game, x.card)), ...(pr ? { p: cmPrice(x.cm)?.lo ?? null } : {}) })) };
  const got = slots.filter((x) => x.n > 0).length, miss = slots.filter((x) => !x.n), cost = miss.reduce((a, x) => a + (cmPrice(x.cm)?.lo || 0), 0);
  const shown = slots.filter((x) => filt === "all" || (filt === "miss" ? !x.n : x.n > 0));
  return `<div class="lhead"><div><span class="kind">Extension à compléter · ${esc(GAMES[l.game]?.name || l.game)}</span><h2>${esc(l.name)}</h2><small class="faint">${esc(s.pre)} · ${byV ? "chaque version (rareté) compte" : "une carte par numéro"}</small></div>
      <div class="stats"><div class="stat"><small>Possédées</small><b>${got} / ${slots.length}</b></div><div class="stat"><small>Progression</small><b>${slots.length ? Math.round(got / slots.length * 100) : 0} %</b></div><div class="stat"><small>Manquantes à la cote</small><b>${eur(cost)}</b></div></div>
      <div class="lacts"><label class="chk2"><input type="checkbox" id="lByV"${byV ? " checked" : ""}> par version</label><button class="lnk" data-lshare>Partager</button><button class="lnk del" data-ldel>Supprimer la liste</button></div></div>
    <div class="lprog"><i style="width:${slots.length ? got / slots.length * 100 : 0}%"></i></div>
    <div class="bar2"><div class="seg" id="lFilt">${[["all", `Toutes (${slots.length})`], ["miss", `Manquantes (${miss.length})`], ["got", `Possédées (${got})`]].map(([k, t]) => `<button data-lf="${k}" class="${filt === k ? "on" : ""}">${t}</button>`).join("")}</div></div>
    <div class="lgrid">${shown.map((x) => `<div class="lcard${x.n ? " got" : ""}" title="${esc(ix.D.cards[x.card]?.[0] || "")} · ${esc(x.key)}${x.rarity ? " · " + esc(x.rarity) : ""}">
        <div class="lim">${imgTag({ game: l.game, card_key: x.key, rarity: byV ? x.rarity : "", extra: { card: x.card, nameEN: ix.D.cards[x.card]?.[0] } }, "")}${x.n ? `<span class="lq">×${x.n}</span>` : ""}</div>
        <div class="lft"><span class="mono">${esc(x.key)}</span>${byV ? rarIcon(x.rarity, l.game) : ""}<b>${x.n ? "" : eur(cmPrice(x.cm)?.lo)}</b></div></div>`).join("")}</div>`;
}

/* ---------- deck ---------- */
/** lit un .ydk (#main / #extra / !side + codes) ou une liste collée (« 3 Nom », « 3x Nom », « Nom x3 ») */
function parseDeck(text, g) {
  const ix = index(g), out = { main: [], extra: [], side: [] }, unknown = [];
  let part = "main";
  const add = (card, n) => { const p = out[part], e = p.find((x) => x[0] === card); if (e) e[1] += n; else p.push([card, n]); };
  for (let line of String(text).split(/\r?\n/)) {
    line = line.trim(); if (!line || line.startsWith("//")) continue;
    if (/^#main/i.test(line) || /^main( deck)?\s*:?$/i.test(line)) { part = "main"; continue; }
    if (/^#extra/i.test(line) || /^extra( deck)?\s*:?$/i.test(line)) { part = "extra"; continue; }
    if (/^!side/i.test(line) || /^side( deck)?\s*:?$/i.test(line)) { part = "side"; continue; }
    if (line.startsWith("#") || line.startsWith("!")) continue;
    if (/^\d{5,10}$/.test(line)) { const c = ix.pass.get(String(+line)); if (c != null) add(c, 1); else unknown.push(line); continue; }
    const m = line.match(/^(\d+)\s*x?\s+(.+)$/i) || line.match(/^(.+?)\s+x?(\d+)$/i);
    const [n, name] = m ? (/^\d+$/.test(m[1]) ? [+m[1], m[2]] : [+m[2], m[1]]) : [1, line];
    const c = ix.names.get(name.trim().toLowerCase()); if (c != null) add(c, n); else unknown.push(line);
  }
  return { ...out, unknown };
}
function deckView(l) {
  const ix = index(l.game); if (!ix) return '<p class="faint">Chargement de la base…</p>';
  const have = new Map(); for (const i of live().filter((x) => x.game === l.game)) { const c = ix.names.get(String(i.extra?.nameEN || i.name || "").toLowerCase()); if (c != null) have.set(c, (have.get(c) || 0) + i.qty); }
  const part = (title, rows) => { if (!rows?.length) return "";
    return `<div class="dsec"><h3>${title} <small>${rows.reduce((a, r) => a + r[1], 0)} cartes</small></h3>${rows.map(([c, n]) => { const h = have.get(c) || 0, m = Math.max(0, n - h), p = cheapest(ix, c);
      return `<div class="drow${m ? " miss" : ""}"><span class="dim">${cardImage(l.game, c) ? `<img src="${esc(cardImage(l.game, c))}" alt="" loading="lazy" referrerpolicy="no-referrer">` : ""}</span><b>${esc(ix.D.cards[c]?.[1] || ix.D.cards[c]?.[0])}</b><i class="faint">${esc(ix.D.cards[c]?.[0] || "")}</i>
        <span class="dn">×${n}</span><span class="${m ? "dmiss" : "dok"}">${m ? `il en manque ${m}` : "✓ tu l'as"}${h && m ? ` (tu en as ${h})` : ""}</span><span class="r">${m ? eur(p != null ? p * m : null) : ""}</span></div>`; }).join("")}</div>`; };
  const all = [...(l.data.main || []), ...(l.data.extra || []), ...(l.data.side || [])];
  SHARE = { kind: "deck", title: l.name, rows: (pr) => [["main", l.data.main], ["extra", l.data.extra], ["side", l.data.side]].flatMap(([part, rows]) => (rows || []).map(([c, n]) => {
    const h = have.get(c) || 0; return { n: ix.D.cards[c]?.[1] || ix.D.cards[c]?.[0] || "", q: n, h: Math.min(h, n), miss: Math.max(0, n - h), part, g: l.game, i: absImg(cardImage(l.game, c, true)), a: absImg(cardImage(l.game, c)), ...(pr ? { p: cheapest(ix, c) } : {}) }; })) };
  const missN = all.reduce((a, [c, n]) => a + Math.max(0, n - (have.get(c) || 0)), 0), total = all.reduce((a, [, n]) => a + n, 0);
  const cost = all.reduce((a, [c, n]) => { const m = Math.max(0, n - (have.get(c) || 0)), p = cheapest(ix, c); return a + (m && p ? m * p : 0); }, 0);
  return `<div class="lhead"><div><span class="kind">Deck · ${esc(GAMES[l.game]?.name || l.game)}</span><h2>${esc(l.name)}</h2><small class="faint">${esc(l.data.source || "")}</small></div>
      <div class="stats"><div class="stat"><small>Cartes</small><b>${total}</b></div><div class="stat"><small>Déjà à toi</small><b>${total - missN} / ${total}</b></div><div class="stat"><small>Pour le compléter</small><b>${eur(cost)}</b></div></div>
      <div class="lacts"><button class="lnk" data-lshare>Partager</button><button class="lnk del" data-ldel>Supprimer la liste</button></div></div>
    <div class="lprog"><i style="width:${total ? (total - missN) / total * 100 : 0}%"></i></div>
    ${l.data.unknown?.length ? `<div class="issuebar"><i>!</i><div><b>${l.data.unknown.length} ${(l.data.unknown.length) > 1 ? "lignes non reconnues" : "ligne non reconnue"}</b><small>${l.data.unknown.slice(0, 8).map(esc).join(" · ")}${l.data.unknown.length > 8 ? "…" : ""}</small></div></div>` : ""}
    ${part("Main deck", l.data.main)}${part("Extra deck", l.data.extra)}${part("Side deck", l.data.side)}
    <p class="faint" style="font-size:12px">Possédées : toutes versions confondues, hors cartes vendues. Coût : version la moins chère à la cote du jour.</p>`;
}

/* ---------- création ---------- */
function newForm() {
  if (creating === "set") {
    const games = Object.keys(GAMES).filter((g) => dataFor(g));
    const g = $("lnGame")?.value || "ygo", sets = index(g) ? [...index(g).sets.values()] : [];
    const qq = q.trim().toLowerCase(), found = qq ? sets.filter((s) => s.pre.toLowerCase().includes(qq) || s.name.toLowerCase().includes(qq)).slice(0, 30) : [];
    return `<div class="box lnew"><h3>Nouvelle extension à compléter</h3><div class="ctl"><select class="tsel" id="lnGame">${games.map((x) => `<option value="${x}"${x === g ? " selected" : ""}>${esc(GAMES[x].name)}</option>`).join("")}</select>
      <label class="find" style="flex:1"><input id="lnQ" placeholder="Code ou nom de l'extension (ex. LOB, Legend of Blue Eyes)" value="${esc(q)}"></label></div>
      <div class="lfound">${found.map((s) => `<button class="lset" data-lset="${esc(s.pre)}"><b>${esc(s.name)}</b><small>${esc(s.pre)} · ${s.keys.length} cartes</small></button>`).join("") || (qq ? '<p class="faint">Aucune extension trouvée.</p>' : "")}</div>
      <div class="mfoot"><button class="btn ghost sm" data-lcancel>Annuler</button></div></div>`;
  }
  if (creating === "deck") return `<div class="box lnew"><h3>Nouveau deck (Yu-Gi-Oh)</h3>
      <div class="ctl"><input class="in2" id="ldName" placeholder="Nom du deck" style="flex:1"><label class="btn ghost sm">Choisir un fichier .ydk<input type="file" id="ldFile" accept=".ydk,.txt" hidden></label></div>
      <textarea class="in2" id="ldText" rows="8" placeholder="… ou colle la liste ici : une carte par ligne (« 3 Ash Blossom & Joyous Spring ») ; « Extra deck » et « Side deck » pour changer de partie" style="width:100%;margin-top:8px"></textarea>
      <div class="mfoot"><button class="btn ghost sm" data-lcancel>Annuler</button><button class="btn primary sm" data-ldeck>Créer le deck</button></div></div>`;
  return "";
}

/* ---------- page ---------- */
export async function renderListes(reload) {
  if (!S.user || $("view-listes").hidden) return;
  if (loaded !== true || reload) { $("lsBody").innerHTML = '<p class="faint">Chargement des listes…</p>'; const err = await loadLists();
    if (err) { $("lsBody").innerHTML = `<div class="issuebar"><i>!</i><div><b>Table des listes absente</b><small>Applique <span class="mono">supabase/schema-lists.sql</span> dans Supabase › SQL Editor, puis recharge.</small></div></div>`; return; } }
  await Promise.all([...new Set(["ygo", ...LISTS.map((l) => l.game)])].map((g) => loadGame(g).catch(() => null)));
  if (cur && !LISTS.some((l) => l.id === cur)) cur = null;
  if (!cur && LISTS.length && !creating) cur = LISTS[0].id;
  const l = LISTS.find((x) => x.id === cur);
  $("lsList").innerHTML = `<div class="lnewbtns"><button class="btn primary sm" data-lnew="set">+ Extension à compléter</button><button class="btn ghost sm" data-lnew="deck">+ Deck</button></div>`
    + LISTS.map((x) => `<button class="ss${x.id === cur && !creating ? " on" : ""}" data-lid="${esc(x.id)}"><small class="kind2">${x.kind === "set" ? "Extension" : "Deck"} · ${esc(GAMES[x.game]?.name || x.game)}</small><b>${esc(x.name)}</b></button>`).join("")
    + (LISTS.length ? "" : '<p class="faint" style="font-size:12.5px">Aucune liste pour l\'instant.</p>');
  $("lsBody").innerHTML = creating ? newForm() : l ? (l.kind === "set" ? setView(l) : deckView(l)) : '<div class="empty"><b>Crée ta première liste</b>Une extension à compléter, ou un deck à monter.</div>';
}

export function mountListes() {
  $("lsList").addEventListener("click", (e) => {
    const n = e.target.closest("[data-lnew]"); if (n) { creating = n.dataset.lnew; q = ""; renderListes(); return; }
    const b = e.target.closest("[data-lid]"); if (b) { cur = b.dataset.lid; creating = null; filt = "all"; renderListes(); }
  });
  const body = $("lsBody");
  body.addEventListener("input", (e) => { if (e.target.id === "lnQ") { q = e.target.value; const p = e.target.selectionStart; renderListes(); const i = $("lnQ"); i.focus(); i.setSelectionRange(p, p); } });
  body.addEventListener("change", async (e) => {
    if (e.target.id === "lnGame") { await loadGame(e.target.value).catch(() => null); renderListes(); }
    if (e.target.id === "ldFile" && e.target.files[0]) { const f = e.target.files[0]; $("ldText").value = await f.text(); if (!$("ldName").value) $("ldName").value = f.name.replace(/\.(ydk|txt)$/i, ""); }
    if (e.target.id === "lByV") { const l = LISTS.find((x) => x.id === cur); if (l) { l.data = { ...l.data, byVersion: e.target.checked }; renderListes(); saveList(l).catch((er) => toast("Non enregistré : " + esc(er.message))); } }
  });
  body.addEventListener("click", async (e) => {
    if (e.target.closest("[data-lcancel]")) { creating = null; renderListes(); return; }
    if (e.target.closest("[data-lshare]") && SHARE) { const sh = SHARE;
      openShare({ kind: sh.kind, title: sh.title, build: (pr) => ({ rows: sh.rows(pr), mode: sh.kind }), note: sh.kind === "set" ? "Les cartes manquantes y sont signalées : pratique pour demander des échanges." : "Ce qui te manque y est signalé." }); return; }
    const f = e.target.closest("[data-lf]"); if (f) { filt = f.dataset.lf; renderListes(); return; }
    const st = e.target.closest("[data-lset]"); if (st) {
      const g = $("lnGame").value, s = index(g).sets.get(st.dataset.lset);
      const l = { id: uid(), kind: "set", name: s.name, game: g, data: { prefix: s.pre, byVersion: false }, position: LISTS.length };
      try { await saveList(l); LISTS.push(l); cur = l.id; creating = null; renderListes(); toast(`« ${esc(s.name)} » ajoutée`); } catch (er) { toast("Non enregistré : " + esc(er.message)); }
      return;
    }
    if (e.target.closest("[data-ldeck]")) {
      const text = $("ldText").value.trim(); if (!text) { toast("Colle une liste ou choisis un fichier .ydk"); return; }
      const d = parseDeck(text, "ygo"), name = $("ldName").value.trim() || "Mon deck";
      if (!d.main.length && !d.extra.length && !d.side.length) { toast("Aucune carte reconnue dans cette liste"); return; }
      const l = { id: uid(), kind: "deck", name, game: "ygo", data: { ...d, source: /^\s*#/.test(text) ? "fichier .ydk" : "liste collée" }, position: LISTS.length };
      try { await saveList(l); LISTS.push(l); cur = l.id; creating = null; renderListes(); toast(`Deck « ${esc(name)} » créé`); } catch (er) { toast("Non enregistré : " + esc(er.message)); }
      return;
    }
    if (e.target.closest("[data-ldel]")) { const l = LISTS.find((x) => x.id === cur); if (!l || !(await ask(`Supprimer la liste « ${l.name} » ?`, { ok: "Supprimer", danger: true }))) return;
      l.deleted = true; try { await saveList(l); LISTS = LISTS.filter((x) => x.id !== l.id); cur = null; renderListes(); toast("Liste supprimée"); } catch (er) { toast("Non supprimée : " + esc(er.message)); } }
  });
}
