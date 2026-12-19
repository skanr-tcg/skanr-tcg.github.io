/* Card Scanner — reconnaissance du code de set sur le téléphone (PaddleOCR + ONNX Runtime), sans serveur. */
import { _t, LANG, LOCALE, setLang, langChosen } from "./i18n/i18n.js?v=1";
import { createOfflineGames } from "./offline-games.js?v=3";
import { pickCard } from "./core/cardpick.js?v=2";
import { rarIcon } from "./core/rarity.js?v=2";
import { lines as releveLines } from "./core/releve.js?v=1";
import { autoPricing, grilleEtats, offresDepuisReleve, ageTexte, RELEVE_MAX_JOURS, REGLES_DEFAUT } from "./core/prix.js?v=3";
import { creerJournal, lister as histLister, annuler as histAnnuler, nbCartes as histN } from "./core/historique.js?v=1";
import { readLocation, commentStats, locIndex, potentialList, cleanChoices, parseComment, FORMATS, fmtId, fmtFromExample, formatLoc } from "./core/locations.js?v=3";
const APP_VERSION = "71", APP_DATE = "2026-12-18";   // date : à changer avec la version
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const REGION = { FR: "French", F: "French", EN: "English", E: "English", DE: "German", G: "German", D: "German", IT: "Italian", I: "Italian", SP: "Spanish", S: "Spanish", ES: "Spanish", PT: "Portuguese", P: "Portuguese" };
const LANGS = ["French", "English", "German", "Italian", "Spanish", "Portuguese", "Japanese"];   // Japanese: Pokémon JP
const LANG_SHORT = { French: "FR", English: "EN", German: "DE", Italian: "IT", Spanish: "ES", Portuguese: "PT", Japanese: "JA", American: "US" };
/** Langue AFFICHÉE d'une carte (tri, filtres, drapeaux) : « American » (US) pour une carte anglaise dont le commentaire
    ou l'emplacement contient « American ». Purement visuel : la langue enregistrée, les CSV et les envois vers
    Cardmarket / eBay restent « English ». */
// commentaire / emplacement qui marque une carte américaine (majuscules indifférentes)
const US_WORDS = /\bamerican\b|^\s*(?:us|us print|ami)\s*$/i;   // « American » n’importe où ; « US », « US Print », « Ami » seuls dans le commentaire (sinon « trust us », « un ami »…)
const langView = (it) => it?.lang === "English" && US_WORDS.test(it.comment || "") ? "American" : it?.lang;
/* drapeaux dessinés (comme le site : les drapeaux emoji ne s'affichent pas partout) */
const flagBands = (c, v) => c.map((col, i) => v ? `<rect x="${i}" width="1" height="2" fill="${col}"/>` : `<rect y="${i * 2 / 3}" width="3" height=".67" fill="${col}"/>`).join("");
const FLAGS = { French: [_t("app.francais2"), flagBands(["#0055a4", "#fff", "#ef4135"], true)],
  English: [_t("app.anglais"), '<rect width="3" height="2" fill="#012169"/><path d="M0 0l3 2M3 0L0 2" stroke="#fff" stroke-width=".45"/><path d="M0 0l3 2M3 0L0 2" stroke="#c8102e" stroke-width=".18"/><path d="M1.5 0v2M0 1h3" stroke="#fff" stroke-width=".7"/><path d="M1.5 0v2M0 1h3" stroke="#c8102e" stroke-width=".4"/>'],
  German: [_t("app.allemand"), flagBands(["#000", "#dd0000", "#ffce00"])], Italian: [_t("app.italien"), flagBands(["#008c45", "#fff", "#cd212a"], true)],
  Spanish: [_t("app.espagnol"), '<rect width="3" height="2" fill="#aa151b"/><rect y=".5" width="3" height="1" fill="#f1bf00"/>'],
  Portuguese: [_t("app.portugais"), '<rect width="3" height="2" fill="#da291c"/><rect width="1.2" height="2" fill="#046a38"/><circle cx="1.2" cy="1" r=".35" fill="#ffe900"/>'],
  American: [_t("app.americain"), '<rect width="3" height="2" fill="#b22234"/><rect y="0.154" width="3" height="0.154" fill="#fff"/><rect y="0.462" width="3" height="0.154" fill="#fff"/><rect y="0.769" width="3" height="0.154" fill="#fff"/><rect y="1.077" width="3" height="0.154" fill="#fff"/><rect y="1.385" width="3" height="0.154" fill="#fff"/><rect y="1.692" width="3" height="0.154" fill="#fff"/><rect width="1.2" height="1.077" fill="#3c3b6e"/>'] };
const flagSvg = (l) => FLAGS[l] ? `<svg class="flag" viewBox="0 0 3 2" preserveAspectRatio="none" role="img" aria-label="${FLAGS[l][0]}">${FLAGS[l][1]}</svg>` : `<span class="tag">${LANG_SHORT[l] || ""}</span>`;
const COND = ["MT", "NM", "EX", "GD", "LP", "PL", "PO"];
const eur = (n) => n == null ? "" : n.toLocaleString(LOCALE, { style: "currency", currency: "EUR" });

/* ================= persistence ================= */
const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch { return false; } },
};
const settings = Object.assign({ cond: "NM", lang: "French", edition: "newest", comment: "", priceTrend: false, sound: true, debug: false, torch: false, gem: 5 }, store.get("cs-settings", {}));

/* ----- sessions: one list per scanning session ----- */
function newSession(itemsIn = []) {
  const d = new Date();
  return { id: uid(), createdAt: Date.now(), updatedAt: Date.now(), items: itemsIn,
    name: `${d.toLocaleDateString(LOCALE, { weekday: "short", day: "numeric", month: "short" })} · ${d.toLocaleTimeString(LOCALE, { hour: "2-digit", minute: "2-digit" })}` };
}
// Sessions live in IndexedDB (room for many thousands of cards; localStorage holds about 5 MB).
// Older versions kept them in localStorage: they are read once from there, then moved.
const idb = {
  db: null,
  open() {
    return (this.db ||= new Promise((res, rej) => {
      const r = indexedDB.open("card-scanner", 2);
      r.onupgradeneeded = () => {
        const db = r.result;
        if (!db.objectStoreNames.contains("kv")) db.createObjectStore("kv");
        if (!db.objectStoreNames.contains("photos")) db.createObjectStore("photos", { keyPath: "id" }); // card photos (v29)
      };
      r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
    }));
  },
  async get(k) { const db = await this.open(); return new Promise((res, rej) => { const q = db.transaction("kv").objectStore("kv").get(k); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); }); },
  async set(k, v) { const db = await this.open(); return new Promise((res, rej) => { const tx = db.transaction("kv", "readwrite"); tx.objectStore("kv").put(v, k); tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error); tx.onabort = () => rej(tx.error); }); },
  async photos() { const db = await this.open(); return new Promise((res, rej) => { const q = db.transaction("photos").objectStore("photos").getAll(); q.onsuccess = () => res(q.result || []); q.onerror = () => rej(q.error); }); },
  async putPhoto(p) { const db = await this.open(); return new Promise((res, rej) => { const tx = db.transaction("photos", "readwrite"); tx.objectStore("photos").put(p); tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error); tx.onabort = () => rej(tx.error); }); },
  async delPhoto(id) { const db = await this.open(); return new Promise((res, rej) => { const tx = db.transaction("photos", "readwrite"); tx.objectStore("photos").delete(id); tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error); }); },
};
let sessions = store.get("cs-sessions", null);
if (!Array.isArray(sessions) || !sessions.length) sessions = [newSession(store.get("cs-items", []))]; // migrate the single list of v1–v4
let current = sessions.find((s) => s.id === store.get("cs-current", "")) || sessions[0];
let items = current.items;
/* Mise en vente : une liste par plateforme (Cardmarket, eBay, Vinted) = une session à part, d'identifiant
   « sale-<cm|eb|vt>-<uuid> », gardée hors de `sessions` (ni dans Historique, ni dans Ma collection) et synchronisée
   dans la même table scan_sessions. Le scanner (et la liste de vente ouverte) prennent cette session comme `current` :
   ajout, +1, annulation et photos marchent comme pour une session. Le reste de l'appli revient à la session normale. */
const SALE_PF = { cm: "Cardmarket", eb: "eBay", vt: "Vinted" };
const isSaleId = (id) => /^sale-(cm|eb|vt)-/.test(id || "");
const salePfOf = (s) => (s && isSaleId(s.id) ? s.id.slice(5, 7) : null);
let saleSess = store.get("cs-sale", []);
const lastBy = new Map();   // dernière carte de chaque session, retrouvée en revenant dessus
let dataReady = false; // true once the sessions saved in IndexedDB are loaded
/* Collection du compte (table collection_items, la même que sur le site) : lue seulement une fois connecté,
   hors du Scanner (jamais pendant un scan). mod : core/collection.js, chargé à la demande. */
const ACC = { uid: null, rows: null, at: null, sessions: null, stock: null, mod: null, loading: null, fetched: 0, ver: 0, pending: new Map(), busy: false };
async function loadSessions() {
  try {
    const saved = await idb.get("sessions");
    if (Array.isArray(saved) && saved.length) {
      sessions = saved;
      for (const s of sessions) fixItems(s.items);
      current = sessions.find((s) => s.id === store.get("cs-current", "")) || sessions[0];
      items = current.items;
    } else {
      await idb.set("sessions", sessions); // first run of this version: move the localStorage copy
    }
    const sale = await idb.get("sale");
    if (Array.isArray(sale)) { saleSess = sale; for (const s of saleSess) fixItems(s.items); mergeSaleDupes(); }
    try { localStorage.removeItem("cs-sessions"); localStorage.removeItem("cs-items"); } catch {}
  } catch (e) { console.warn("IndexedDB unavailable, staying on localStorage", e); idbBroken = true; }
  dataReady = true;
  for (const g of Object.keys(GAMES)) if (GAMES[g].lazy && sessions.some((s) => s.items.some((it) => it.game === g))) ensureGame(g);
  renderList(); renderSessionBar(); renderLast(); if (view === "home") renderHome();
  scheduleSync(300);
}
let idbBroken = false, persistT = null;
function saveItems() {
  current.items = items; current.updatedAt = Date.now();
  persist();
  // the list is only redrawn when it is on screen (a big "Ma collection" is slow to build)
  if (!$("view-list").hidden) renderList(); else updateTabCount();
  renderSessionBar();
  scheduleSync();
}
/** Save a session that may not be the current one (product page, photos). */
function saveSession(s) {
  if (s === current) { saveItems(); return; }
  s.updatedAt = Date.now(); persist(); renderSessionBar(); scheduleSync();
}
function updateTabCount() { const n = items.reduce((t, x) => t + x.qty, 0); $("tabCount").textContent = n; $("tabCount").classList.toggle("zero", !n); }
function persist() {
  if (!isSaleId(current.id)) store.set("cs-current", current.id);   // la session normale à retrouver
  if (idbBroken) { if (!store.set("cs-sessions", sessions) || !store.set("cs-sale", saleSess)) toast(_t("app.impossibleEnregistrerSurCeTelephone")); return; }
  clearTimeout(persistT);
  persistT = setTimeout(() => Promise.all([idb.set("sessions", sessions), idb.set("sale", saleSess)]).catch((e) => { console.warn(e); toast(_t("app.impossibleEnregistrerSurCeTelephone")); }), 250);
}
// write immediately when the app is hidden or closed
document.addEventListener("visibilitychange", () => { if (document.hidden && persistT && !idbBroken) { clearTimeout(persistT); persistT = null; idb.set("sessions", sessions).catch(() => {}); idb.set("sale", saleSess).catch(() => {}); } });
function switchSession(s) { current = s; items = s.items; lastAdded = null; saveItems(); renderLast(); }
function startNewSession() {
  if (!items.length) { toast(_t("app.cetteSessionEstEncoreVide")); return; }
  const s = newSession(); sessions.unshift(s); switchSession(s);
  toast(_t("app.nouvelleSessionCommencee")); bump($("sessionBar"));
}
navigator.storage?.persist?.().catch(() => {});

/* ================= card data ================= */
/** Spelling fixes for rarity names from the card database ("PLatinum Secret Rare" → "Platinum Secret Rare"). */
const fixRar = (r) => (typeof r === "string" ? r.replace(/\bPLatinum\b/g, "Platinum") : r);
function fixItems(list) { for (const it of list || []) { it.rarity = fixRar(it.rarity); for (const c of it.cands || []) c.rarity = fixRar(c.rarity); } }
let DATA = null, PREFIXES = null;
/* Other card games: each has its own database (data/<file>). Their items carry game: "rb" / "op". */
const GAMES = {
  ygo: { name: "Yu-Gi-Oh", cm: "YuGiOh" },
  rb: { name: "Riftbound", cm: "Riftbound", file: "riftbound.json", lang: "English", img: (u) => `${u}?w=360&fm=webp&accountingTag=RB` },
  // DON!! (no code, artwork only): pictures kept on the site, app/op-don (tools/import_op_don.py)
  op: { name: "One Piece", cm: "OnePiece", file: "onepiece.json", lang: "English", img: (u) => u.replace(/^.*@don\//, "/op-don/").replace(/^.*@alt\//, "/op-alt/") },
  // Pokémon: big database (4 MB), loaded only when the game is used
  pk: { name: "Pokémon", cm: "Pokemon", file: "pokemon.json", lazy: true, img: (u) => `${u}/low.jpg` },
  // Pokémon JP: Japanese cards as their own game (own database and artwork index, tools/build_pokemon_jp.py), so that
  // a Pokémon card never asks FR / EN / JP. Same Cardmarket game, language Japanese. Pictures: Limitless ("l:") or TCGdex ("t:")
  pj: { name: "Pokémon JP", cm: "Pokemon", file: "pokemon_jp.json", lazy: true, lang: "Japanese", img: (u) => pjImg(u) },
  // NARUTO Mythos: recognised by its artwork only (no code reading yet), no Cardmarket prices yet
  nm: { name: "Naruto Mythos", cm: "NarutoMythos", file: "mythos.json", lazy: true, img: (u) => u },
  // Magic: big database (10 MB), loaded only when the game is used. Pictures: Scryfall id -> its address
  mg: { name: "Magic", cm: "Magic", file: "magic.json", lazy: true, img: (u) => u.replace(/([0-9a-f])([0-9a-f])([0-9a-f-]{34})$/, "front/$1/$2/$1$2$3.jpg") },
};
/** Pokémon JP picture key → address ("l:SV4a/SV4a_360" Limitless, "t:ja/SV/SV4a/360" TCGdex). */
function pjImg(u) { return u.startsWith("l:") ? `https://limitlesstcg.nyc3.cdn.digitaloceanspaces.com/tpc/${u.slice(2)}_R_JP_SM.png` : u.startsWith("p:") ? `https://den-cards.pokellector.com/${u.slice(2)}.thumb.png` : u.startsWith("b:") ? `https://archives.bulbagarden.net/media/upload/${u.slice(2)}` : u.startsWith("g:") ? `https://images.pokemontcg.io/${u.slice(2)}.png` : u.startsWith("t:") ? `https://assets.tcgdex.net/${u.slice(2)}/low.jpg` : u; }
/** Pokémon, international or Japanese: same card layout, same code reading. */
const isPokemon = (g) => g === "pk" || g === "pj";
/* games sold as Foil / non-Foil (a "Foil" button, the "isFoil" column of the export) instead of 1st edition */
const FOIL_GAMES = ["rb", "mg"];
const GAME_NAME = Object.fromEntries(Object.entries(GAMES).map(([k, v]) => [k, v.name]));
/* « Jeux hors connexion » (offline-games.js): a game's database and artwork index kept on the phone on request,
   offered at the first visit of the Scanner and in Réglages */
const offline = createOfflineGames({
  games: GAMES,
  icon: (g) => document.querySelector(`#gameMode [data-game="${g}"]`)?.innerHTML || "",
  gpuOk: () => gpuAllowed(),
  toast: (m) => toast(m),
  onChange: () => offline.summary().then((t) => { $("offlineInfo").textContent = t; }),
});
$("offlineOpen").addEventListener("click", () => offline.open());
$("offlineScanBtn").addEventListener("click", () => offline.open());
/** Switching to a game not kept on the phone: offer to download it (once per game, only when online). */
async function offerOffline(g) {
  const asked = store.get("cs-offline-offered", []);
  if (asked.includes(g) || !navigator.onLine || (await offline.isOnPhone(g)) || g !== game) return;
  store.set("cs-offline-offered", [...asked, g]);
  offline.open(_t("app.estPasEncoreSurTon", GAME_NAME[g]));
}
$("offlineClose").addEventListener("click", () => offline.close());
$("offlineSheet").addEventListener("click", (e) => { if (e.target === $("offlineSheet")) offline.close(); else offline.click(e); });
const EXTRA = {}; // game -> loaded database
let game = GAMES[settings.game] ? settings.game : "ygo";
const gameOf = (it) => (GAMES[it?.game] && it.game !== "ygo" ? it.game : "ygo");
const dataFor = (g) => (g === "ygo" ? DATA : EXTRA[g] || null);
let RB = null; // Riftbound database (kept as a name: its matcher uses it)
const loading = {};
/** Load a game's database once (lazy games: when first chosen, or when a list holds its cards). */
function ensureGame(g) { if (GAMES[g]?.file && !EXTRA[g] && !loading[g]) loading[g] = loadGame(g); return loading[g]; }
async function loadGame(g) {
  try {
    EXTRA[g] = await (await fetch("data/" + GAMES[g].file)).json();
    if (g === "rb") RB = EXTRA.rb;
    renderList(); renderLast();
  } catch (e) { console.warn(GAMES[g].name + " data unavailable", e); }
}
async function loadData() {
  for (const g of Object.keys(GAMES)) if (GAMES[g].file && (!GAMES[g].lazy || game === g)) ensureGame(g);
  try {
    const r = await fetch("data/cards.json");
    DATA = await r.json();
    for (const l of Object.values(DATA.prints)) for (const e of l) e[2] = fixRar(e[2]);
    PREFIXES = new Set(Object.keys(DATA.prints).map((k) => k.slice(0, k.indexOf("-"))));
    $("dataInfo").textContent = _t("app.versionDuBaseCartesCotes", APP_VERSION, new Date(APP_DATE).toLocaleDateString(LOCALE), DATA.cards.length.toLocaleString(LOCALE), new Date(DATA.v).toLocaleDateString(LOCALE));
    renderList();
  } catch {
    setStatus(_t("app.laBaseDeCartesPas"));
  }
}
/* ----- sealed products (displays, coffrets, boosters…), Pokémon and One Piece: added by a search (data/sealed_<game>.json) -----
   Item: {sealed: type, key: "S"+idProduct, cm: idProduct, rarity: "Scellé", set: expansion, code: set code (One Piece), logo} */
const SEALED_GAMES = ["pk", "op"];
const SEALED = {}, sealedLoading = {};
// type → [French label, short badge, search words]
const SEALED_TYPES = {
  display: ["Display", "DISP", "display booster box boite"], etb: ["Coffret Dresseur d'Élite", "ETB", "etb coffret dresseur elite trainer box"],
  bundle: ["Bundle", "BNDL", "bundle"], case: ["Carton", "CART", "carton case"], upc: ["Coffret Ultra-Premium", "UPC", "upc coffret ultra premium collection"],
  bnb: ["Kit d'Avant-Première", "AVP", "avant premiere build battle"], tin: ["Pokébox", "TIN", "tin pokebox boite metal"],
  blister: ["Blister", "BLIS", "blister tripack"], deck: ["Deck", "DECK", "deck starter structure"], booster: ["Booster", "BOOS", "booster pack"],
  box: ["Coffret", "COFF", "coffret collection box"], other: ["Produit", "—", ""],
};
const isSealed = (it) => !!it?.sealed;
/** Nom affiché d'une carte : celui de sa langue (français pour une carte française, anglais sinon), comme sur le site.
    Nom français absent de la fiche (carte venue d'un export Cardmarket…) : repris de la base du jeu. */
function cardName(it, fr = it.lang === "French") {
  let frn = it.nameFR && it.nameFR !== it.nameEN ? it.nameFR : "";
  if (fr && !frn && !isSealed(it)) { const D = dataFor(gameOf(it)), k = D ? pickCard(D, it) : null; frn = (k != null && D.cards[k]?.[1]) || ""; }
  return (fr ? frn || it.nameEN : it.nameEN || frn) || it.nameFR || it.nameEN || "";
}
/** l'autre nom (anglais pour une carte française, et l'inverse), s'il est différent */
const otherName = (it) => { const a = cardName(it), b = cardName(it, it.lang !== "French"); return b && b !== a ? b : ""; };
const sealedFold = (s) => String(s || "").toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").replace(/[^a-z0-9]+/g, " ").trim();
function ensureSealed(g) {
  if (!SEALED_GAMES.includes(g)) return null;
  if (!SEALED[g] && !sealedLoading[g]) sealedLoading[g] = (async () => {
    try {
      const D = await (await fetch(`data/sealed_${g}.json`)).json();
      D.index = D.items.map((r) => { const x = D.exps[r[4]]; return " " + sealedFold([r[1], r[2], SEALED_TYPES[r[3]]?.[2], x?.[0], x?.[1], g === "op" && x ? x[2] + " " + x[2].replace("-", "") : ""].join(" ")) + " "; });
      SEALED[g] = D; renderList(); renderLast();
      if ($("sealedQuery").value) suggestSealed($("sealedQuery").value);
    } catch (e) { console.warn("sealed data unavailable", e); sealedLoading[g] = null; }
  })();
  return sealedLoading[g];
}
/** Products whose names hold every word typed (French or English), main products (displays, ETB…) first. */
function searchSealed(g, q) {
  const D = SEALED[g], words = sealedFold(q).split(" ").filter(Boolean); if (!D || !words.length) return [];
  const rank = { display: 0, etb: 0, upc: 1, bundle: 1, box: 2, tin: 2, bnb: 2, deck: 2, booster: 3, blister: 3, case: 4, other: 5 };
  const hits = [];
  for (let i = 0; i < D.items.length && hits.length < 400; i++) {
    const t = D.index[i];
    if (words.every((w) => t.includes(" " + w) || (w.length > 2 && t.includes(w)))) hits.push(i);
  }
  // items are stored newest first: keep that order of expansions inside each rank, the plain product (shortest name) first
  const first = new Map(); for (const i of hits) { const x = D.items[i][4]; if (!first.has(x)) first.set(x, i); }
  const key = (i) => [rank[D.items[i][3]], D.items[i][4] < 0 ? i : first.get(D.items[i][4]), D.items[i][1].length, i];
  return hits.sort((a, b) => { const p = key(a), q = key(b); for (let k = 0; k < 4; k++) if (p[k] !== q[k]) return p[k] - q[k]; return 0; }).slice(0, 30);
}
const sealedLogo = (it) => {
  if (it.logo) return `<img class="logo" src="https://assets.tcgdex.net/${it.lang === "French" ? "fr" : "en"}/${esc(it.logo)}/logo.webp" data-alt="https://assets.tcgdex.net/en/${esc(it.logo)}/logo.webp" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="if(this.dataset.alt&&this.src!==this.dataset.alt){this.src=this.dataset.alt;this.dataset.alt=''}else this.remove()">`;
  return it.code ? `<span class="set-code">${esc(it.code)}</span>` : "";
};
const sealedBadge = (it) => `<span class="rar r-sealed" title="${esc(SEALED_TYPES[it.sealed]?.[0] || _t("app.scelle"))}">${esc(SEALED_TYPES[it.sealed]?.[1] || "—")}</span>`;
function makeSealed(g, i) {
  const D = SEALED[g], [id, en, fr, type, xi] = D.items[i], x = D.exps[xi];
  return {
    id: uid(), createdAt: Date.now(), game: g, sealed: type, key: "S" + id, cm: id, code: g === "op" && x ? x[2] : "", prefix: "", cn: "",
    nameEN: en, nameFR: fr || en, set: x ? x[1] || x[0] : SEALED_TYPES[type]?.[0] || "", logo: g === "pk" && x ? x[2] : "",
    rarity: "Scellé", lang: settings.lang, firstEd: false, condition: settings.cond, comment: scanComment(), qty: 1, price: "", cands: [],
  };
}
function suggestSealed(q, g = game, box = $("sealedSuggest")) {
  const D = SEALED[g];
  if (!q.trim()) { box.hidden = true; box.innerHTML = ""; return; }
  if (!D) { ensureSealed(g)?.then(() => box.isConnected && suggestSealed(q, g, box)); box.innerHTML = `<p class="muted small sug-empty">${_t("app.chargementDesProduits")}</p>`; box.hidden = false; return; }
  const hits = searchSealed(g, q);
  box.innerHTML = hits.length ? hits.map((i) => {
    const it = makeSealed(g, i), p = cmPrice(it.cm);
    return `<button type="button" class="sug" data-sealed="${i}" data-sg="${g}"><span class="thumb sm sealed-th">${sealedLogo(it)}</span>
      <span class="row-text"><span class="name">${esc(it.nameFR)}</span><span class="meta">${esc(SEALED_TYPES[it.sealed]?.[0] || "")}${it.nameFR !== it.nameEN ? " · " + esc(it.nameEN) : ""}</span></span>
      <span class="muted small">${p ? esc(pricePlain(p)) : ""}</span></button>`;
  }).join("") : `<p class="muted small sug-empty">${_t("app.aucunProduitTrouvePour", esc(q))}</p>`;
  box.hidden = false;
}

/** Cardmarket price guide row of a product: [trend, low ("De"), avg7, avg1] (avg1 missing in data built before v50). */
const priceRow = (i) => DATA?.prices[i] ?? Object.values(EXTRA).reduce((v, D) => v ?? D?.prices[i], undefined) ?? Object.values(SEALED).reduce((v, D) => v ?? D?.prices[i], undefined);
/** Price shown for a card: Cardmarket's 1-day average; the trend when no sale was recorded that day. */
const shownPrice = (row) => (row ? row[3] ?? row[0] : null);
function cmPrice(cm) {
  if (!DATA || !cm) return null;
  const ids = Array.isArray(cm) ? cm : [cm];
  const t = ids.map((i) => shownPrice(priceRow(i))).filter((x) => x != null);
  if (!t.length) return null;
  return { lo: Math.min(...t), hi: Math.max(...t) };
}
/** "De" on Cardmarket: the lowest price on offer, all languages. */
function cmLow(cm) {
  if (!DATA || !cm) return null;
  const t = (Array.isArray(cm) ? cm : [cm]).map((i) => priceRow(i)?.[1]).filter((x) => x != null && x > 0);
  return t.length ? Math.min(...t) : null;
}
const priceText = (p) => !p ? "" : p.lo === p.hi ? eur(p.lo) : `${eur(p.lo)} – ${eur(p.hi)}`;
function candidatesFor(key, g = "ygo") {
  const D = dataFor(g), seen = new Set(), out = [];
  for (const e of D?.prints[key] || []) {
    const id = e[0] + "|" + e[2];
    if (seen.has(id)) continue; seen.add(id);
    out.push({ card: e[0], set: D.sets[e[1]], rarity: e[2], cm: e[3] || 0 });
  }
  return out;
}
/** One Piece card saved with fewer versions than the current data knows (older scan): the versions of its code
    with the same picture as the chosen one (reprints, promos; not the alternate artworks), to choose from on the card. */
function refreshCands(it) {
  if (gameOf(it) !== "op" || isSealed(it) || !dataFor("op")) return;
  // the picture of the chosen version, read again from the current data (its number may have changed since)
  const all = candidatesFor(it.key, "op"), ref = (all.find((c) => c.rarity === it.rarity) || it).card;
  const same = all.filter((c) => c.card === ref);
  const c = it.rarity && same.length ? same : all;
  if (c.length > (it.cands || []).length) it.cands = c;
}
function applyCandidate(it, c) {
  const D = dataFor(gameOf(it));
  it.card = c.card; it.nameEN = D.cards[c.card][0]; it.nameFR = D.cards[c.card][1] || it.nameEN;
  it.set = c.set; it.rarity = c.rarity; it.cm = c.cm;
}
/* Several Cardmarket product pages for the same code AND rarity (data row [.., [ids], n, [V numbers]]): the
   original print and its 25th anniversary reprint (PSV-088 Common), or alternate artworks (26LP-011 Ultra Rare
   V.1 / V.2). Only these cards ask "Quelle version ?". */
function versionRow(it) {
  if (!it.rarity || isSealed(it)) return null;
  const row = (dataFor(gameOf(it))?.prints?.[it.key] || []).find((r) => r[0] === it.card && r[2] === it.rarity);
  return row && Array.isArray(row[3]) && row[3].length > 1 ? row : null;   // without version numbers too: never a silent pick
}
/** Two pages far apart in Cardmarket ids: an old print and a much later reprint; otherwise "Version n". */
function versionLabels(row) {
  const ids = row[3], lo = Math.min(...ids), hi = Math.max(...ids);
  if (ids.length === 2 && hi - lo > 150000) return ids.map((i) => (i === lo ? _t("app.originale") : _t("app.reedition")));
  return ids.map((_, i) => (Array.isArray(row[5]) && row[5][i] ? _t("app.version3", row[5][i]) : _t("app.version3", i + 1)));
}
/** Version still to choose (the export then uses the default edition setting). */
const versionTodo = (it) => !(typeof it.cm === "number" && it.cm) && !!versionRow(it);
function versionChips(it) {
  const row = versionRow(it); if (!row) return "";
  const labels = versionLabels(row);
  return `${versionTodo(it) ? `<span class="ask">${_t("app.quelleVersion")}</span>` : ""}<div class="chips">${row[3].map((id, i) => {
    const p = cmPrice(id);
    return `<button class="chip ${it.cm === id ? "on" : ""}" data-ver="${id}">${esc(labels[i])}${p ? ` · ${esc(pricePlain(p))}` : ""}</button>`;
  }).join("")}</div>`;
}
let scanFoil = false; // Riftbound scan button "Foil": off by default, on = scanned cards count as Foil
// Language of the scanned cards, chosen on the scan page (games whose code does not print it): kept per game
const LANG_BTN_GAMES = ["pk", "op", "rb", "mg"];
const scanLangOf = (g) => settings.scanLang?.[g] || GAMES[g]?.lang || settings.lang;
// Yu-Gi-Oh "American" button: adds the word to the comment (location) of the scanned cards, for this session
let scanUS = false;
const withUS = (c) => [String(c || "").trim(), "American"].filter(Boolean).join(" ");
/** Build an item from a matched code {key, code, region}. */
function makeItem(m, extra = {}) {
  const g = GAMES[m.game] ? m.game : "ygo";
  let cands = candidatesFor(m.key, g);
  if (m.cards) { const f = cands.filter((c) => m.cards.includes(c.card)); if (f.length) cands = f; }
  // One Piece: the same picture is often sold as several products (reprint in another set, promos) that a scan
  // cannot tell apart. Take the version of the card list (not a Cardmarket-only "Autre version") without asking;
  // the card keeps only the versions with the recognised picture (no alternate artworks), to choose from on the card.
  let pick = cands.length === 1 ? cands[0] : null;
  if (g === "op" && !pick) {
    const main = cands.filter((c) => !/^(Autre version|Version) · /.test(c.rarity));
    if (main.length === 1) pick = main[0];
  }
  const it = {
    id: uid(), createdAt: Date.now(), key: m.key, code: m.code, ...(g === "pj" && m.key.includes("-") ? { prefix: m.key.slice(0, m.key.lastIndexOf("-")), cn: m.key.slice(m.key.lastIndexOf("-") + 1) } : { prefix: m.key.split("-")[0], cn: m.key.split("-")[1] }),   // Pokémon JP: "DP-P-001"
    // Riftbound cards are printed in English unless the code line says otherwise
    // language chosen with the FR / EN button of the scan page (games whose code does not print it)
    lang: LANG_BTN_GAMES.includes(g) ? (scanLangOf(g) === "English" ? "English" : "French") : REGION[m.region] || GAMES[g].lang || settings.lang, firstEd: false, condition: settings.cond,
    comment: g === "ygo" && scanUS ? withUS(scanComment()) : scanComment(),
    qty: 1, price: "", cands, ...(g !== "ygo" ? { game: g } : {}), ...(FOIL_GAMES.includes(g) && scanFoil ? { foil: true } : {}), ...extra,
  };
  applyCandidate(it, pick || cands[0]);
  if (!pick && cands.length > 1) { it.rarity = ""; it.cm = [...new Set(cands.flatMap((c) => Array.isArray(c.cm) ? c.cm : c.cm ? [c.cm] : []))]; }
  return it;
}

/* ================= code matching (OCR text -> real set code) ================= */
const L2D = { O: "0", Q: "0", D: "0", U: "0", I: "1", L: "1", J: "1", T: "7", Z: "2", S: "5", B: "8", G: "6", A: "4" };
const D2L = { 0: "O", 1: "I", 5: "S", 8: "B", 2: "Z", 6: "G", 4: "A", 7: "T" };
const REGION_FIX = { EH: "EN", FN: "EN", EW: "EN", ER: "FR", PR: "FR", FA: "FR", FB: "FR", DF: "DE", OE: "DE", IF: "IT", SF: "SP", SR: "SP", PF: "PT" };
function prefixVariants(p, loose = false) {
  if (PREFIXES.has(p)) return [p];
  const opts = [...p].map((ch) => { const s = new Set([ch]); if (L2D[ch]) s.add(L2D[ch]); if (D2L[ch]) s.add(D2L[ch]); return [...s]; });
  const out = [];
  (function rec(i, acc, changes) {
    if (out.length > 3) return;
    if (i === opts.length) { if (PREFIXES.has(acc)) out.push(acc); return; }
    for (const c of opts[i]) { const ch = c !== p[i]; if (ch && changes >= 2) continue; rec(i + 1, acc + c, changes + (ch ? 1 : 0)); }
  })(0, "", 0);
  // The corrections below only for a clean "XXXX-FR123" read (hyphen, language, 3 real digits): on
  // ordinary words they invent codes ("UNE FOIS" would be DUNE-015).
  if (!loose) return out;
  // a vertical stroke (artwork spilling over the code on Overframe cards, a card edge) read as an extra
  // I / L / 1 / J: "MIAMS" is MAMS. Not an exact read, so it still needs a second matching frame.
  if (!out.length && p.length >= 4)
    for (let i = 0; i < p.length; i++) if ("IL1J".includes(p[i])) { const q = p.slice(0, i) + p.slice(i + 1); if (PREFIXES.has(q) && !out.includes(q)) out.push(q); }
  // a thin I read as T ("PHNT" is PHNI)
  if (!out.length && p.includes("T"))
    for (let i = 0; i < p.length; i++) if (p[i] === "T") { const q = p.slice(0, i) + "I" + p.slice(i + 1); if (PREFIXES.has(q) && !out.includes(q)) out.push(q); }
  // the first letter lost against the card frame ("NFO" is INFO): only when a single set fits
  if (!out.length && p.length === 3) { const fit = [...PREFIXES].filter((q) => q.length === 4 && q.endsWith(p)); if (fit.length === 1) out.push(fit[0]); }
  return out;
}
// Letters OCR may return in place of a digit (Z is ambiguous: 2 or 7).
const L2DS = { O: ["0"], Q: ["0"], D: ["0"], U: ["0"], I: ["1"], L: ["1"], J: ["1"], T: ["7"], Z: ["2", "7"], S: ["5"], B: ["8"], G: ["6"], A: ["4"] };
function parseSuffix(s) {
  if (s.length < 3 || s.length > 6) return null;
  let nums = [""], clean = true;
  for (const c of s.slice(-3)) {
    const opts = /\d/.test(c) ? [c] : (L2DS[c] || []);
    if (!opts.length) return null;
    if (!/\d/.test(c)) clean = false;
    nums = nums.flatMap((n) => opts.map((o) => n + o));
  }
  const raw = s.slice(0, -3);
  let reg = raw.replace(/\d/g, (c) => D2L[c] || "");
  if (reg.length > 2) reg = reg.slice(-2);
  if (!REGION[reg] && REGION_FIX[reg]) reg = REGION_FIX[reg];
  if (reg !== raw || !REGION[reg]) clean = false;
  return { region: REGION[reg] ? reg : "", nums, clean };
}
function tryCode(pre, suf, out, hyphen = false) {
  pre = pre.replace(/[^A-Z0-9]/g, ""); suf = suf.replace(/[^A-Z0-9]/g, "");
  if (pre.length < 2 || pre.length > 5) return;
  const found = [];
  // "Legendary Decks" numbers start with a letter: L26D-ENX21, LAVD-ENL22 (key "L26D-X21")
  const lm = /^([A-Z]{1,2})([A-Z]\d{2,3})$/.exec(suf);
  if (lm && REGION[lm[1]]) for (const pv of prefixVariants(pre)) {
    const key = pv + "-" + lm[2];
    if (DATA.prints[key]) found.push({ key, code: `${pv}-${lm[1]}${lm[2]}`, region: lm[1] });
  }
  const sx = found.length ? null : parseSuffix(suf);
  if (!sx && !found.length) return;
  if (sx) for (const pv of prefixVariants(pre, hyphen && /^[A-Z]{2}\d{3}$/.test(suf) && !!REGION[suf.slice(0, 2)])) for (const n of sx.nums) {
    const key = pv + "-" + n;
    if (DATA.prints[key]) found.push({ key, code: `${pv}-${sx.region}${n}`, region: sx.region });
  }
  // Several real codes fit the same blurry read: flag them so a single read never decides.
  // "exact": read as printed, no character had to be corrected, so one read is enough.
  for (const f of found) if (!out.some((o) => o.key === f.key))
    out.push({ ...f, unsure: found.length > 1, exact: found.length === 1 && (sx ? sx.clean : true) && f.key.startsWith(pre + "-") });
}
/** All real set codes found in a block of OCR text, best first. */
function matchAll(text) {
  if (!DATA) return [];
  const out = [];
  const lines = text.toUpperCase().replace(/[—–_~=]/g, "-").split(/\n+/);
  for (const line of lines) {
    // the copyright line ("©2020 Studio Dice/SHUEISHA, TV TOKYO, KONAMI"): "2020 STUDI" would read as 2020-001
    if (/STUD|DICE|SHUE|EISHA|TOKYO|KONAM|©/.test(line)) continue;
    const toks = line.replace(/[^A-Z0-9\- ]/g, " ").split(/\s+/).filter(Boolean);
    for (let i = 0; i < toks.length; i++) {
      const variants = [toks[i]];
      if (toks[i + 1]) variants.push(toks[i] + toks[i + 1]);
      for (const s of variants) {
        const j = s.indexOf("-");
        if (j > 0) { tryCode(s.slice(0, j), s.slice(j + 1).replace(/-/g, ""), out, true); continue; }
        // 5 digits in a row with no hyphen: the card's passcode (bottom left, "27204311"), never a set code
        if (s.length >= 7 && s.length <= 11 && !/^\d{5}/.test(s)) for (let k = 2; k <= 5; k++) tryCode(s.slice(0, k), s.slice(k), out);
      }
    }
  }
  return out;
}
/* ----- Riftbound: "VEN · 136a/166 · EN" printed at the bottom left ----- */
const RB_L2D = { O: "0", Q: "0", D: "0", U: "0", I: "1", L: "1", J: "1", T: "7", Z: "2", S: "5", B: "8", G: "6" };
const RB_D2L = { 0: "O", 1: "I", 5: "S", 8: "B", 2: "Z", 6: "G", 7: "T" };
/** Set codes the read could be (an exact read first, then one character mistaken for a look-alike). */
function rbSets(raw) {
  const sets = Object.keys(RB.totals);
  if (sets.includes(raw)) return [raw];
  const near = (a, b) => [...a].every((ch, i) => ch === b[i] || RB_L2D[ch] === b[i] || RB_D2L[ch] === b[i] || (RB_L2D[b[i]] && RB_L2D[b[i]] === ch));
  return sets.filter((x) => x.length === raw.length && near(raw, x) && [...raw].filter((ch, i) => ch !== x[i]).length <= 1);
}
function matchRiftbound(text) {
  if (!RB) return [];
  const out = [];
  const s = String(text).toUpperCase().replace(/[·•:;,.|]/g, " ").replace(/\s+/g, " ");
  // SET  NUM/TOTAL  [LANG]   — and SET R01 / T03 (runes, tokens), which have no total
  const re = /([A-Z0-9]{3}) ?-? ?([A-Z]{0,2}[0-9OILSBZG]{1,3}[A-Z*]?) ?\/ ?([0-9OILSBZG]{3})(?: ([A-Z]{2})\b)?|([A-Z0-9]{3}) ?-? ?([RT][0-9OI]{2})\b/g;
  for (const mm of s.matchAll(re)) {
    const rawSet = mm[1] || mm[5], rawNum = mm[2] || mm[6], rawTot = mm[3] || "", lang = mm[4] || "";
    const pre = rawNum.match(/^(SP|[RT])?/)[0], rest = rawNum.slice(pre.length);
    const suf = /[A-Z*]$/.test(rest) && !RB_L2D[rest.slice(-1)] ? rest.slice(-1) : rest.endsWith("*") ? "*" : "";
    const digits = rest.slice(0, rest.length - suf.length);
    const fixed = [...digits].map((ch) => RB_L2D[ch] || ch).join("");
    if (!/^\d+$/.test(fixed)) continue;
    const tot = [...rawTot].map((ch) => RB_L2D[ch] || ch).join("");
    const found = [];
    for (const setc of rbSets(rawSet)) {
      // the number after the slash must be the set's (special cards: their own small total)
      if (tot && pre !== "SP" && Number(tot) !== RB.totals[setc]) continue;
      const num = pre + (pre ? fixed : fixed.padStart(3, "0")) + suf;
      const key = `${setc}-${num}`;
      if (RB.prints[key]) found.push({ key, setc, num });
    }
    const clean = fixed === digits && tot === rawTot;
    for (const f of found) if (!out.some((o) => o.key === f.key)) {
      const region = REGION[lang] ? lang : REGION_FIX[lang] || "";
      out.push({ key: f.key, code: `${f.setc}-${f.num.toLowerCase().replace(/^(sp|r|t)/, (x) => x.toUpperCase())}`, region, game: "rb",
        unsure: found.length > 1, exact: found.length === 1 && clean && f.setc === rawSet && !!(tot || pre) });
    }
  }
  return out;
}
const OP_FIX = { O: "0", Q: "0", D: "0", I: "1", L: "1", Z: "2", S: "5", B: "8", G: "6" };
function matchOnePiece(text) {
  const D = EXTRA.op; if (!D) return [];
  const out = [], s = String(text).toUpperCase().replace(/[—–_~=]/g, "-");
  for (const mm of s.matchAll(/(?:^|[^A-Z0-9])(OP|0P|ST|5T|EB|E8|PRB|P)\s?([0-9OIL]{2})?\s?-\s?([0-9OILZSBG]{3})(?![0-9])/g)) {
    const pre = mm[1].replace(/^0/, "O").replace(/^5/, "S").replace(/^E8$/, "EB") + (mm[2] ? [...mm[2]].map((c) => OP_FIX[c] || c).join("") : ""), num = [...mm[3]].map((c) => OP_FIX[c] || c).join("");
    const key = `${pre}-${num}`;
    if (!D.prints[key] || out.some((o) => o.key === key)) continue;
    // exact: every digit read as a digit (no letter taken for a digit)
    out.push({ key, code: key, region: "", game: "op", unsure: false, exact: /^\d+$/.test((mm[2] || "") + mm[3]) });
  }
  return out;
}
/* ----- Pokémon: "PBL FR 071/084" (2023 onwards) or "21/149" (older cards: the name tells sets apart) ----- */
const foldName = (s) => String(s || "").toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").replace(/[^a-z0-9]/g, "");
function matchPokemon(text, g = "pk") {
  const D = EXTRA[g]; if (!D) return [];
  const out = [], s = String(text).toUpperCase().replace(/[|]/g, "/");
  for (const nm of s.matchAll(/(?<![0-9])([0-9OIL]{1,3})\s*\/\s*([0-9OIL]{2,4})/g)) {
    // the set code is the word just before the number ("PBLFR", "PBLN", "30C")
    const mm = [null, (s.slice(0, nm.index).trimEnd().match(/([A-Z0-9]{2,7})$/) || [])[1], nm[1], nm[2]];
    const fix = (x) => x.replace(/[OI]/g, (c) => (c === "O" ? "0" : "1")).replace(/L/g, "1");
    const num = parseInt(fix(mm[2]), 10), totRaw = fix(mm[3]);
    // set code just before the number ("PBLFR", "PBLR", "30C"): try its first 2 to 4 characters
    // Pokémon JP: the whole code ("SV4A", "SM12A", "S10D"), no language letters after it
    if (mm[1]) for (let k = g === "pj" ? mm[1].length : 4; k >= 2; k--) {
      const key = `${mm[1].slice(0, k)}-${String(num).padStart(3, "0")}`;
      // a real set code: the number after the slash is that set's size (rejects stray words read before the number)
      const same = [totRaw, totRaw.slice(0, 3), totRaw.slice(0, 2)].some((t) => (D.prints[`${num}/${parseInt(t, 10)}`] || []).some((e) => (D.prints[key] || []).some((x) => x[0] === e[0])));
      if (D.prints[key] && same) { const lang = g === "pj" ? "" : (mm[1].slice(k).match(/^(FR|EN|DE|IT|ES|PT)/) || [])[1] || ""; out.push({ key, code: `${mm[1].slice(0, k)} ${String(num).padStart(3, "0")}`, region: lang, game: g, exact: true, unsure: false }); break; }
    }
    if (out.length) break;
    // "27/1240": OCR may add a character after the set size
    for (const tot of [totRaw, totRaw.slice(0, 3), totRaw.slice(0, 2)]) {
      const key = `${num}/${parseInt(tot, 10)}`;
      if (D.prints[key]) { out.push({ key, code: `${String(num).padStart(tot.length, "0")}/${tot}`, region: "", game: g, exact: true, unsure: false, needName: D.prints[key].length > 1 }); break; }
    }
    if (out.length) break;
  }
  return out;
}
/** Several sets share "21/149": keep the ones whose name (French or English) was read on the card. */
function pickByName(key, texts, g = "pk") {
  const D = EXTRA[g], list = D.prints[key] || [];
  const read = texts.map(foldName).filter((t) => t.length >= 3);
  const score = (e) => { const [en, fr] = D.cards[e[0]]; let best = 0; for (const t of read) for (const n of [foldName(fr), foldName(en)]) if (n && (t.includes(n) || n.includes(t))) best = Math.max(best, Math.min(n.length, t.length)); return best; };
  const sc = list.map(score), top = Math.max(0, ...sc);
  return top ? list.filter((e, i) => sc[i] === top).map((e) => e[0]) : null;
}
/** Naruto Mythos code typed by hand: "S1-108", "S1 108" or "108/130" (the number after the slash gives the set). */
function matchMythos(raw) {
  const D = EXTRA.nm; if (!D) return null;
  const s = String(raw).toUpperCase().trim();
  let m = s.match(/^S(\d)\s*[- ]?\s*(\d{1,3})$/), key = m && `S${m[1]}-${m[2].padStart(3, "0")}`;
  if (!key && (m = s.match(/^(\d{1,3})\s*\/\s*(\d{2,3})/)) && D.totals?.[m[2]]) key = `${D.totals[m[2]]}-${m[1].padStart(3, "0")}`;
  return key && D.prints[key] ? { key, code: key, region: "", game: "nm" } : null;
}
/* ----- Magic: printed at the bottom left since 2019, the collector number over the set and the language:
   "C 0526" (or "100/271 U" in 2019–2022) then "FDN • EN" (Secret Lair: "SLD ★ EN"). Key: FDN-526. ----- */
let mgSets = null, mgSetsOf = null;
/** Set codes the read could be: as read, a 0/O mistaken for the other, or the bullet read as a last letter. */
function mgSetVariants(tok) {
  const D = EXTRA.mg; if (mgSetsOf !== D) { mgSetsOf = D; mgSets = new Set(Object.keys(D.prints).map((k) => k.slice(0, k.indexOf("-")))); }
  const out = [], add = (x) => { if (mgSets.has(x) && !out.includes(x)) out.push(x); };
  for (const t of [tok, tok.slice(0, -1)]) {
    add(t);
    for (let i = 0; i < t.length; i++) if (t[i] === "0" || t[i] === "O") add(t.slice(0, i) + (t[i] === "0" ? "O" : "0") + t.slice(i + 1));
  }
  return out;
}
/** Codes read on the lines of the bottom-left corner (all lines together: the number and the set are on two lines). */
function matchMagicLines(texts) {
  const D = EXTRA.mg; if (!D) return [];
  const lines = texts.map((t) => String(t || "").toUpperCase()), sets = [];
  for (const t of lines) for (const mm of t.matchAll(/(?:^|[^A-Z0-9])([A-Z0-9]{3,6})\s*[•·★*.,:+°]?\s*(EN|FR|DE|IT|ES|SP|PT|JP|JA)(?![A-Z])/g))
    for (const set of mgSetVariants(mm[1])) if (!sets.some((x) => x.set === set)) sets.push({ set, lang: mm[2] === "ES" ? "SP" : mm[2] });
  if (!sets.length) return [];
  const out = [];
  // the number is above the set or before it, never after it (artist name, its brush icon read as a digit)
  const before = lines.map((t) => t.replace(/[A-Z0-9]{3,6}\s*[•·★*.,:+°]?\s*(EN|FR|DE|IT|ES|SP|PT|JP|JA)(?![A-Z]).*$/, ""));
  for (const t of before) for (const nm of t.matchAll(/(?<![0-9A-Z])([0-9OIL]{1,4})(?:\s*\/\s*[0-9OIL]{2,4})?[A-Z]?(?![0-9A-Z])/g)) {
    if (!/\d/.test(nm[1])) continue;
    const num = String(parseInt(nm[1].replace(/O/g, "0").replace(/[IL]/g, "1"), 10));
    for (const { set, lang } of sets) {
      const key = `${set}-${num}`;
      if (D.prints[key] && !out.some((o) => o.key === key))
        out.push({ key, code: `${set} ${num.padStart(4, "0")}`, region: REGION[lang] ? lang : "", game: "mg", exact: /^\d+$/.test(nm[1]), unsure: false });
    }
  }
  return out;
}
/** Magic code typed by hand: "FDN 0526", "FDN-526", "fdn526". */
function matchMagicManual(raw) {
  const D = EXTRA.mg; if (!D) return null;
  const m = String(raw).toUpperCase().trim().match(/^([A-Z0-9]{2,6}?)\s*[-–•·\s]?\s*0*(\d+[A-Z★]?)$/);
  if (!m) return null;
  for (const set of [m[1], ...mgSetVariants(m[1])]) {
    const key = `${set}-${m[2]}`;
    if (D.prints[key]) return { key, code: `${set} ${m[2].padStart(4, "0")}`, region: "", game: "mg" };
  }
  return null;
}
/** Reads the bottom-left corner of card rectangle r in src (camera or recorded frame). */
async function readMagicCode(src, r, enhanced = false) {
  const zx = Math.max(0, r.x - r.w * 0.02), zy = Math.max(0, r.y + r.h * 0.86);
  const zw = Math.min((src.videoWidth || src.width) - zx, r.w * 0.62), zh = Math.min((src.videoHeight || src.height) - zy, r.h * 0.16);
  if (zw <= 0 || zh <= 0) return { zone: null, res: { boxes: [], lines: [], matches: [] }, m: null };
  let zone = grab(src, zx, zy, zw, zh, 1280);
  if (enhanced) zone = enhance(zone);
  // the code is two short lines at the left: those first, the artist and the copyright line last
  const prefer = (b) => b.x / zone.width - (b.w / zone.width > 0.5 ? 0 : 0.3);
  const res = await readCodes(zone, { prefer, maxLines: 4, match: () => [] });
  res.matches = matchMagicLines(res.lines.map((l) => l.text));
  return { zone, res, m: res.matches[0] || null };
}

/** Pokémon: the number line at the bottom of a card found by its artwork (same zone as scanPokemon). */
async function readPokemonCode(src, r, g) {
  const zx = Math.max(0, r.x - r.w * 0.03), zy = Math.max(0, r.y + r.h * 0.84);
  const zw = Math.min((src.videoWidth || src.width) - zx, r.w * 1.06), zh = Math.min((src.videoHeight || src.height) - zy, r.h * 0.2);
  if (zw <= 0 || zh <= 0) return null;
  const zone = grab(src, zx, zy, zw, zh, 1280);
  const prefer = (b) => (b.w / zone.width > 0.4 ? 1 : 0) - ((b.y + b.h) / zone.height) * 0.3;
  const res = await readCodes(zone, { prefer, maxLines: 5, match: (t) => matchPokemon(t, g) });
  return res.matches[0] || null;
}

function matchManual(raw) {
  if (game === "pj") {   // "SV4a 360", "SV4a-360/190": the key directly
    const mm = String(raw).toUpperCase().trim().match(/^([A-Z0-9]{2,6})[- ]+0*(\d{1,3})(?:\s*\/\s*\d+)?$/), key = mm && `${mm[1]}-${mm[2].padStart(3, "0")}`;
    if (key && EXTRA.pj?.prints[key]) return { key, code: `${mm[1]} ${mm[2].padStart(3, "0")}`, region: "", game: "pj", exact: true, unsure: false };
  }
  if (isPokemon(game)) return matchPokemon(String(raw).toUpperCase().replace(/^([A-Z0-9]{2,6})[- ]+(\d{1,3})$/, (x, a, n) => `${a} ${n}/999`), game)[0] || matchPokemon(String(raw), game)[0] || null;
  if (game === "op") return matchOnePiece(String(raw))[0] || null;
  if (game === "nm") return matchMythos(raw);
  if (game === "mg") return matchMagicManual(raw);
  if (game === "rb") return matchRiftbound(String(raw).toUpperCase().replace(/^([A-Z]{3})-/, "$1 ").replace(/\s+/g, " ").replace(/^([A-Z]{3} [A-Z]{0,2}\d+[A-Z*]?)$/, (x) => { const [setc] = x.split(" "); return `${x}/${RB?.totals[setc] || ""}`; }))[0] || null;
  const s = String(raw).toUpperCase().replace(/\s+/g, "");
  const m = s.match(/^([A-Z0-9]{2,5})-([A-Z]{0,2})(\d{1,3})$/);
  if (m) {
    const key = m[1] + "-" + m[3].padStart(3, "0");
    if (DATA.prints[key]) return { key, code: `${m[1]}-${m[2]}${m[3].padStart(3, "0")}`, region: REGION[m[2]] ? m[2] : "" };
  }
  return matchAll(s)[0] || null;
}

/* ================= OCR (PaddleOCR via ONNX Runtime, on the phone) ================= */
let engineP = null, ownEngineP = null, keysP = null;
const loadKeys = () => keysP ??= fetch("vendor/paddle/keys.txt").then((r) => r.text()).then((t) => {
  const keys = t.split(/\r?\n/); if (keys.at(-1) === "") keys.pop(); keys.push(" "); return keys;
}).catch((e) => { keysP = null; throw e; });
/* The code reader's models. With the WebGPU artwork engine running, they run inside it (text finder on the
   graphics chip: iPhone 115 → 76 ms; lines on the processor) and the app's own ONNX Runtime is not loaded at all;
   otherwise (other games, no WebGPU) or after any error there: the app's own engine (ownEngine). Same interface
   either way: { det, rec, keys }, det/rec answering run(feeds) like ONNX Runtime sessions. */
function getEngine() {
  if (!engineP) {
    engineP = (async () => {
      if (ocrGate) await ocrGate; // the WebGPU engine starts first (see ocrGate)
      if (visualScanner?.engine !== "gpu" || !visualScanner.ocr) return ownEngine();
      const viaGpu = (model) => ({
        inputNames: ["x"], outputNames: ["y"],
        async run(feeds) {
          const t = feeds.x;
          if (visualScanner?.engine === "gpu") {
            try { return { y: await visualScanner.ocr(model, new Float32Array(t.data), t.dims) }; }
            catch (e) { console.warn("Lecteur de code sur WebGPU indisponible, moteur habituel", e); }
          }
          const own = (await ownEngine())[model];
          const out = await own.run({ [own.inputNames[0]]: new ort.Tensor("float32", t.data, t.dims) });
          return { y: out[own.outputNames[0]] };
        },
      });
      return { det: viaGpu("det"), rec: viaGpu("rec"), keys: await loadKeys() };
    })().catch((e) => { engineP = null; throw e; });
  }
  return engineP;
}
/** The app's own ONNX Runtime (vendor/ort) running the code reader on the processor. */
function ownEngine() {
  if (!ownEngineP) {
    ownEngineP = (async () => {
      ort.env.wasm.wasmPaths = new URL("vendor/ort/", location.href).href;
      ort.env.wasm.numThreads = 1;
      // run the neural networks in a background worker: inference used to freeze the page (buttons, menus)
      ort.env.wasm.proxy = true;
      const opt = { executionProviders: ["wasm"], graphOptimizationLevel: "all" };
      const load = () => Promise.all([
        ort.InferenceSession.create("vendor/paddle/det.onnx", opt),
        ort.InferenceSession.create("vendor/paddle/rec.onnx", opt),
        loadKeys(),
      ]);
      let det, rec, keys;
      try { [det, rec, keys] = await load(); }
      catch (e) { console.warn("worker OCR indisponible, retour au thread principal", e); ort.env.wasm.proxy = false; [det, rec, keys] = await load(); }
      return { det, rec, keys };
    })().catch((e) => { ownEngineP = null; throw e; });
  }
  return ownEngineP;
}
/** Copy a region of an image/video into a canvas, scaled so its longest side is at most `max`. */
function grab(src, x, y, w, h, max = 960) {
  const s = Math.min(1, max / Math.max(w, h));
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(w * s)); c.height = Math.max(1, Math.round(h * s));
  const g = c.getContext("2d", { willReadFrequently: true }); g.imageSmoothingQuality = "high";
  g.drawImage(src, x, y, w, h, 0, 0, c.width, c.height);
  return c;
}
/** Text detection (DBNet): boxes of text in canvas `c`, in its pixel coordinates. */
async function detectText(c, maxSide = 0) {
  const { det } = await getEngine();
  // finding text lines works on a smaller copy (much faster); the letters are then read on the full picture
  const ds = maxSide ? Math.min(1, maxSide / Math.max(c.width, c.height)) : 1;
  const W = Math.max(32, Math.round((c.width * ds) / 32) * 32), H = Math.max(32, Math.round((c.height * ds) / 32) * 32);
  const t = document.createElement("canvas"); t.width = W; t.height = H;
  const g = t.getContext("2d", { willReadFrequently: true }); g.drawImage(c, 0, 0, W, H);
  const d = g.getImageData(0, 0, W, H).data, n = W * H, f = new Float32Array(3 * n);
  const mean = [0.485, 0.456, 0.406], std = [0.229, 0.224, 0.225];
  for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) f[k * n + i] = (d[i * 4 + k] / 255 - mean[k]) / std[k];
  const out = await det.run({ [det.inputNames[0]]: new ort.Tensor("float32", f, [1, 3, H, W]) });
  const p = out[det.outputNames[0]].data;
  // connected components of the probability map
  const seen = new Uint8Array(n), boxes = [], stack = [];
  for (let i = 0; i < n; i++) {
    if (seen[i] || p[i] < 0.3) continue;
    let x0 = W, y0 = H, x1 = 0, y1 = 0, cnt = 0, sum = 0;
    stack.push(i); seen[i] = 1;
    while (stack.length) {
      const j = stack.pop(), x = j % W, y = (j / W) | 0;
      cnt++; sum += p[j]; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      for (const k of [j - 1, j + 1, j - W, j + W]) {
        if (k < 0 || k >= n || seen[k] || p[k] < 0.3) continue;
        if ((k === j - 1 && x === 0) || (k === j + 1 && x === W - 1)) continue;
        seen[k] = 1; stack.push(k);
      }
    }
    if (cnt < 12 || sum / cnt < 0.5) continue;
    const bw = x1 - x0 + 1, bh = y1 - y0 + 1, off = (bw * bh * 1.5) / (2 * (bw + bh)); // DB "unclip"
    const sx = c.width / W, sy = c.height / H;
    const bx = Math.max(0, x0 - off) * sx, by = Math.max(0, y0 - off) * sy;
    boxes.push({ x: bx, y: by, w: Math.min(c.width, (x1 + off + 1) * sx) - bx, h: Math.min(c.height, (y1 + off + 1) * sy) - by });
  }
  return boxes;
}
/** Text recognition (CRNN + CTC) of one box of canvas `c`. */
async function recognize(c, b) {
  const { rec, keys } = await getEngine();
  const H = 48, W = Math.min(960, Math.max(48, Math.round(b.w * H / b.h)));
  const t = document.createElement("canvas"); t.width = W; t.height = H;
  const g = t.getContext("2d", { willReadFrequently: true }); g.imageSmoothingQuality = "high";
  g.drawImage(c, b.x, b.y, b.w, b.h, 0, 0, W, H);
  const d = g.getImageData(0, 0, W, H).data, n = W * H, f = new Float32Array(3 * n);
  for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) f[k * n + i] = d[i * 4 + k] / 127.5 - 1;
  const out = await rec.run({ [rec.inputNames[0]]: new ort.Tensor("float32", f, [1, 3, H, W]) });
  const o = out[rec.outputNames[0]], [, T, C] = o.dims;
  let s = "", prev = 0;
  for (let i = 0; i < T; i++) {
    let bi = 0, bv = -1; for (let k = 0; k < C; k++) { const v = o.data[i * C + k]; if (v > bv) { bv = v; bi = k; } }
    if (bi !== 0 && bi !== prev) s += keys[bi - 1] ?? "";
    prev = bi;
  }
  return s;
}
/** All set codes found in canvas `c` (detection + recognition of every likely line). */
async function readCodes(c, { textH = 0, maxLines = 8, prefer = null, match = matchAll, detMax = 0 } = {}) {
  const raw = (await detectText(c, detMax)).filter((b) => b.w > b.h * 2);
  // detected boxes are padded ("unclip"): about 2.5× the height of the letters
  let boxes = textH ? raw.filter((b) => b.h > textH * 0.6 && b.h < textH * 4.5) : raw;
  if (prefer) boxes.sort((a, b) => prefer(a) - prefer(b));
  // reading a line costs time in proportion to its length: the set code is always a short line, so the long
  // lines (effect text, w > 16 × h) are read last, only if nothing else matched
  boxes = [...boxes.filter((b) => b.w <= b.h * 16), ...boxes.filter((b) => b.w > b.h * 16)];
  const lines = [];
  for (const b of boxes.slice(0, maxLines)) {
    const text = await recognize(c, b);
    const matches = match(text.toUpperCase());
    lines.push({ box: b, text, matches });
    if (matches.some((m) => !m.unsure) && prefer) break;
  }
  return { boxes, raw, lines, matches: lines.flatMap((l) => l.matches) };
}

/* ================= camera scanning ================= */
let video = $("video");
/** iOS: after a while away from the Scanner, the old video element keeps drawing the camera shrunk in the middle
   of the screen (its size is right, only the picture is not; re-plugging the stream or resizing it does not
   help). A brand-new element draws it full size: swap it in when coming back. */
function freshVideo() {
  const n = video.cloneNode(false);
  video.replaceWith(n);
  if (cam === video) cam = n;
  video = n;
}
let cam = video; // a recorded frame (canvas) while replaying a diagnostic recording
let stream = null, scanning = false, wantScan = false, audioCtx = null, wakeLock = null;
let reads = [], last = null /* {sig} */, changed = true, changedHits = 0;

function guideInVideo() {
  if (replaying) return replaying.r;
  const st = $("stage").getBoundingClientRect(), gr = $("guide").getBoundingClientRect();
  const vw = cam.videoWidth, vh = cam.videoHeight;
  const s = Math.max(st.width / vw, st.height / vh);
  const ox = (st.width - vw * s) / 2, oy = (st.height - vh * s) / 2;
  return { x: (gr.left - st.left - ox) / s, y: (gr.top - st.top - oy) / s, w: gr.width / s, h: gr.height / s };
}
const sigCanvas = document.createElement("canvas"); sigCanvas.width = 24; sigCanvas.height = 35;
function signature(r) {
  const g = sigCanvas.getContext("2d", { willReadFrequently: true });
  g.drawImage(cam, r.x, r.y, r.w, r.h, 0, 0, 24, 35);
  const d = g.getImageData(0, 0, 24, 35).data, out = new Uint8Array(24 * 35);
  for (let i = 0, j = 0; i < d.length; i += 4, j++) out[j] = (d[i] + d[i + 1] + d[i + 2]) / 3;
  return out;
}
const sigDiff = (a, b) => { let s = 0; for (let i = 0; i < a.length; i++) s += Math.abs(a[i] - b[i]); return s / a.length; };

// iOS home-screen apps often fail to hand the camera back once it has been released. So leaving the
// Scanner only pauses reading and keeps the camera open for a while; it is released after 2 minutes
// away, when the app goes to the background, or when the person presses Pause.
const KEEP_CAMERA_MS = 120000;
let starting = false, loopToken = 0, releaseTimer = null;
const liveTrack = () => { const t = stream?.getVideoTracks()[0]; return t && t.readyState === "live" ? t : null; };
function resetVideo() {
  try { video.pause(); } catch {}
  video.srcObject = null; video.removeAttribute("src");
  try { video.load(); } catch {}
}
async function waitForFrames(ms = 4000) {
  const t0 = Date.now();
  while (!cam.videoWidth && Date.now() - t0 < ms) await sleep(100);
  if (!cam.videoWidth) throw Object.assign(new Error("no frames"), { name: "NoFrames" });
}
async function startCamera() {
  if (!DATA) { toast(_t("app.laBaseDeCartesCharge2")); return; }
  if (starting) return;
  starting = true;
  warmVisualScanner();
  clearTimeout(releaseTimer);
  try {
    if (!audioCtx) { const AC = window.AudioContext || window.webkitAudioContext; if (AC) audioCtx = new AC(); }
    audioCtx?.resume?.();
    if (liveTrack()) {
      // camera still open (we only left the Scanner for a moment): just resume, in a new video element (iOS
      // may otherwise keep drawing the picture shrunk, see freshVideo)
      try { video.pause(); } catch {}
      video.srcObject = null; freshVideo(); video.srcObject = stream;
      await video.play().catch(() => {});
      await waitForFrames(1500).catch(async () => { await openCamera(); });
    } else {
      await openCamera();
    }
  } catch (e) {
    console.warn(e);
    stopCamera(false);
    setStatus(e && e.name === "NotAllowedError"
      ? _t("app.accesLaCameraRefuseAutorise")
      : _t("app.laCameraNeRepondPas3"));
    starting = false; return;
  }
  try { wakeLock = await navigator.wakeLock?.request("screen"); } catch {}
  $("torchBtn").disabled = false;
  if (settings.torch && !torchOn) setTorch(true, true);
  try {
    setStatus(_t("app.chargementDuMoteurDeLecture"));
    await getEngine();
  } catch (e) {
    console.warn(e); stopCamera(false); starting = false;
    setStatus(_t("app.leMoteurDeLecturePas")); return;
  }
  starting = false;
  if (view && view !== "scan") { pauseScan(); return; } // the person left while the camera was starting
  wantScan = true;
  scanning = true; reads = []; changed = true;
  setShutter(true);
  setStatus(_t("app.placeUneCarteDansLe"));
  loop();
}
async function openCamera() {
  stream?.getTracks().forEach((t) => t.stop());
  stream = null; resetVideo(); freshVideo();
  // Yu-Gi-Oh (artwork scanner): 1080p reads as many codes as 4K (replay of 3 recorded phone sessions: 40 reads,
  // the same 20 codes) with 4 times fewer pixels to copy (less heat). Other games read everything by OCR: 4K.
  // 30 frames/s for a smooth preview (15 looked jerky); the reading itself slows down when nothing is in view.
  const hd = visualOn() ? { width: { ideal: 1920 }, height: { ideal: 1080 } } : { width: { ideal: 3840 }, height: { ideal: 2160 } };
  stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: "environment" }, frameRate: { ideal: 30, max: 30 }, ...hd } });
  torchOn = false;
  stream.getVideoTracks()[0]?.addEventListener("ended", () => { if (scanning) { stopCamera(true); setStatus(_t("app.laCameraEteCoupeeTouche")); } });
  video.srcObject = stream;
  await video.play();
  await waitForFrames();
  try { const tr = stream.getVideoTracks()[0]; const caps = tr.getCapabilities?.() || {}; if (caps.focusMode?.includes("continuous")) await tr.applyConstraints({ advanced: [{ focusMode: "continuous" }] }); } catch {}
}
/** Leaving the Scanner: stop reading, keep the camera open for a quick return. */
function pauseScan() {
  scanning = false; loopToken++;
  releaseVisualScanner();
  try { video.pause(); } catch {}
  if (torchOn) { const keep = settings.torch; setTorch(false, true).then(() => { settings.torch = keep; store.set("cs-settings", settings); }); }
  try { wakeLock?.release(); } catch {} wakeLock = null;
  setShutter(false);
  clearTimeout(releaseTimer);
  releaseTimer = setTimeout(() => { if (!scanning) stopCamera(true); }, KEEP_CAMERA_MS);
}
function setShutter(on) {
  const b = $("startBtn"); b.classList.toggle("on", on);
  b.setAttribute("aria-label", on ? _t("app.mettreLeScanEnPause") : _t("app.demarrerLeScan"));
  $("stage").classList.toggle("live", on);
  if (!on) { failStreak = 0; showHint(null); }
}
/* ----- flash (torch). iOS 17+ accepts the "torch" constraint but may not report it back, so we keep our own state. */
let torchOn = false;
async function setTorch(on, quiet = false) {
  const tr = liveTrack();
  if (!tr) return;
  try {
    await tr.applyConstraints({ advanced: [{ torch: on }] });
    torchOn = on;
  } catch {
    torchOn = false;
    if (!quiet) toast(_t("app.leFlashEstPasDisponible"));
  }
  settings.torch = torchOn && on; store.set("cs-settings", settings);
  $("torchBtn").classList.toggle("on", torchOn);
  $("torchBtn").setAttribute("aria-pressed", String(torchOn));
}
$("torchBtn").addEventListener("click", () => setTorch(!torchOn));
function stopCamera(keepWanted = false) {
  // releasing the camera turns the flash off; settings.torch is kept so it comes back on next start
  clearTimeout(releaseTimer); loopToken++;
  releaseVisualScanner();
  torchOn = false; $("torchBtn").classList.remove("on"); $("torchBtn").disabled = true;
  scanning = false; if (!keepWanted) wantScan = false;
  stream?.getTracks().forEach((t) => t.stop()); stream = null; resetVideo();
  try { wakeLock?.release(); } catch {} wakeLock = null;
  setShutter(false);
  if (!keepWanted) setStatus(_t("app.enPause"));
}
async function loop() {
  const me = ++loopToken; // a newer loop (after a quick pause/resume) replaces this one
  let misses = 0, idleSig = null, idleAt = 0;
  while (scanning && me === loopToken) {
    // Heat: reading as fast as possible while nothing is in front of the camera keeps the CPU at 100 %.
    // After ~8 fruitless reads, only a cheap look at the frame runs (120 ms); the full reading starts again
    // as soon as the picture changes (a card arrives), and at least once per second.
    if (misses >= 8 && changed && !replaying && cam.videoWidth) {
      const sig = signature(guideInVideo()), now = performance.now();
      if (idleSig && sigDiff(sig, idleSig) < 6 && now - idleAt < 1000) { await sleep(120); continue; }
      idleSig = sig; idleAt = now;
    }
    const n0 = commitN;
    try { await scanFrame(); } catch (e) { console.warn(e); await sleep(300); }
    misses = commitN !== n0 || !changed ? 0 : misses + 1;
    await sleep(0);
  }
}
// The lower part of the card holds the set code (right, under the artwork; bottom-left on Pendulum
// cards) and the "1st Edition" mention. Reading this whole area tolerates a badly placed card.
const LOWER = { y: 0.56, h: 0.46, x: -0.04, w: 1.08 };
let sawEmpty = true; // a frame without any readable code since the last card was added

/* ----- harder cards (holo foils like Starlight, codes printed on the artwork, glare): a cleaned-up copy ----- */
/** Black and white copy, holo glitter smoothed out (3×3 median) and contrast stretched: the letters stand out. */
function enhance(src) {
  const w = src.width, h = src.height, c = document.createElement("canvas"); c.width = w; c.height = h;
  const g = c.getContext("2d", { willReadFrequently: true }); g.drawImage(src, 0, 0);
  const img = g.getImageData(0, 0, w, h), d = img.data, L = new Uint8Array(w * h), M = new Uint8Array(w * h);
  for (let i = 0, j = 0; j < L.length; i += 4, j++) L[j] = (d[i] * 77 + d[i + 1] * 150 + d[i + 2] * 29) >> 8;
  const v = new Uint8Array(9);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (!x || !y || x === w - 1 || y === h - 1) { M[y * w + x] = L[y * w + x]; continue; }
    let k = 0; for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) v[k++] = L[(y + dy) * w + x + dx];
    v.sort(); M[y * w + x] = v[4];
  }
  const hist = new Uint32Array(256); for (const p of M) hist[p]++;
  let lo = 0, hi = 255, acc = 0; const cut = M.length * 0.02;
  while (lo < 255 && (acc += hist[lo]) < cut) lo++;
  acc = 0; while (hi > 0 && (acc += hist[hi]) < cut) hi--;
  const span = Math.max(1, hi - lo);
  for (let i = 0, j = 0; j < M.length; i += 4, j++) { const t = Math.max(0, Math.min(255, ((M[j] - lo) * 255) / span)); d[i] = d[i + 1] = d[i + 2] = t; }
  g.putImageData(img, 0, 0);
  return c;
}
/** Black and white copy with the contrast stretched: a dark code on a dark holo frame stands out (cheap). */
function grayStretch(c) {
  const g = c.getContext("2d", { willReadFrequently: true }), im = g.getImageData(0, 0, c.width, c.height), d = im.data;
  const n = d.length / 4, L = new Uint8Array(n), hist = new Uint32Array(256);
  for (let i = 0, j = 0; j < n; i += 4, j++) { L[j] = (d[i] * 77 + d[i + 1] * 150 + d[i + 2] * 29) >> 8; hist[L[j]]++; }
  let lo = 0, hi = 255, acc = 0; const cut = n * 0.01;
  while (lo < 255 && (acc += hist[lo]) < cut) lo++;
  acc = 0; while (hi > 0 && (acc += hist[hi]) < cut) hi--;
  const span = Math.max(1, hi - lo);
  for (let i = 0, j = 0; j < n; i += 4, j++) { const t = Math.max(0, Math.min(255, ((L[j] - lo) * 255) / span)); d[i] = d[i + 1] = d[i + 2] = t; }
  g.putImageData(im, 0, 0);
  return c;
}
/* ----- Yu-Gi-Oh plan B: the passcode printed bottom left ("30453613 1st Edition") names the card for sure;
   any piece of its set code read elsewhere ("FR09", "095") then tells which of its prints it is. ----- */
let passMem = null, cardKeys = null;
function keysOfCard(idx) {
  if (!cardKeys) { cardKeys = new Map(); for (const [k, l] of Object.entries(DATA.prints)) for (const e of l) { if (!cardKeys.has(e[0])) cardKeys.set(e[0], new Set()); cardKeys.get(e[0]).add(k); } }
  return [...(cardKeys.get(idx) || [])];
}
let idOfCard = null;
function passcodeIn(texts) {
  if (!idOfCard) idOfCard = new Map(DATA.cards.map((c, i) => [c[2], i]));
  for (const t of texts) {
    const mm = String(t).replace(/[Oo]/g, "0").match(/(?:^|\D)(\d{8})(?!\d)/);
    if (mm && idOfCard.has(Number(mm[1]))) return idOfCard.get(Number(mm[1]));
  }
  return null;
}
function byPasscode(idx, texts, fresh) {
  const keys = keysOfCard(idx); if (!keys.length) return null;
  const regionOf = (t) => (String(t).toUpperCase().match(/(FR|EN|DE|IT|SP|PT)[0-9OIL]{2,3}\b/) || [])[1] || REGION_OF[settings.lang] || "";
  const mk = (key, t) => { const [p, n] = key.split("-"), reg = regionOf(t); return { key, code: `${p}-${reg}${n}`, region: reg, unsure: false, exact: false, plan: "passcode" }; };
  // short lines only (a set code), digits read as letters put back: "FRO9S" → 095
  const nums = [];
  for (const t of texts) {
    const s = String(t).toUpperCase(); if (s.length > 16 || /\d{6}/.test(s)) continue;
    const dg = s.replace(/[OQD]/g, "0").replace(/[IL]/g, "1").replace(/S/g, "5");
    for (const mm of dg.matchAll(/(?:^|[^0-9])([0-9]{3})(?![0-9])/g)) nums.push([mm[1], t]);
  }
  const hits = keys.filter((k) => nums.some(([n]) => k.endsWith("-" + n)));
  if (hits.length === 1) return mk(hits[0], nums.find(([n]) => hits[0].endsWith("-" + n))[1]);
  // a card printed in a single set: the passcode alone is enough (still read twice before adding)
  if (keys.length === 1 && fresh) return mk(keys[0], "");
  return null;
}
/** A strip of the camera picture turned a quarter turn (dir 1: clockwise), so vertical text reads left to right. */
function turnedStrip(x, y, w, h, dir, max = 1280) {
  x = Math.max(0, x); y = Math.max(0, y); w = Math.min(cam.videoWidth - x, w); h = Math.min(cam.videoHeight - y, h);
  const k = Math.min(1, max / Math.max(w, h)), c = document.createElement("canvas");
  c.width = Math.round(h * k); c.height = Math.round(w * k);
  const g = c.getContext("2d"); g.imageSmoothingQuality = "high";
  if (dir > 0) { g.translate(c.width, 0); g.rotate(Math.PI / 2); } else { g.translate(0, c.height); g.rotate(-Math.PI / 2); }
  g.drawImage(cam, x, y, w, h, 0, 0, w * k, h * k);
  return c;
}
/* ----- Yu-Gi-Oh: the code line itself (right, just under the artwork), at full camera resolution ----- */
async function readCodeStrip(r, { detMax = 0 } = {}) {
  try {
    // tall strip: held a bit far, the card is smaller than the frame and its code sits higher (≈ 58–66 %)
    const x0 = Math.max(0, r.x + r.w * 0.4), y0 = Math.max(0, r.y + r.h * 0.54);
    const w = Math.min(cam.videoWidth - x0, r.w * 0.64), h = Math.min(cam.videoHeight - y0, r.h * 0.26);
    if (w < 20 || h < 20) return null;
    // full camera resolution, enlarged when small (the code is tiny: the text finder needs it bigger)
    const k = Math.max(1, Math.min(2.5, 960 / w)), strip = document.createElement("canvas");
    strip.width = Math.round(w * k); strip.height = Math.round(h * k);
    const sg = strip.getContext("2d", { willReadFrequently: true }); sg.imageSmoothingQuality = "high";
    sg.drawImage(cam, x0, y0, w, h, 0, 0, strip.width, strip.height);
    grayStretch(strip); // dark code on a dark holo frame (Quarter Century, Starlight)
    // the code is a short line that does not touch the strip's edges (effect text cut by the strip does)
    const prefer = (b) => (b.x < strip.width * 0.02 || b.x + b.w > strip.width * 0.98 ? 2 : 0) + (b.x + b.w > strip.width * 0.55 ? 0 : 0.5) + b.w / strip.width;
    const res = await readCodes(strip, { prefer, maxLines: 3, detMax });
    return Object.assign(res, { canvas: strip, ox: x0, oy: y0, k });
  } catch (e) { console.warn(e); return null; }
}
/** The code strip read on the card found by the artwork scanner (window.__stripDet overrides the text-finder
    size when comparing settings on recorded sessions). */
// detMax 800: the text finder works on at most 800 px. Its memory never goes down during a session and follows
// the largest strip read: 172 MB for a card filling the picture (960×1056) against 100 MB at most with 800
// (measured). With WebGPU running too, the larger one made iOS close the page (during this very reading). On 5
// recorded sessions (240 frames) 800 reads the same 23 codes as no limit (52 reads vs 48); 640 loses one.
const visualStrip = (r) => readCodeStrip(r, { detMax: window.__stripDet ?? 800 });
/** Set code in an area cut out by the artwork scanner (straightened, already enlarged). */
async function readCodeArea(area) {
  grayStretch(area); // dark code on a dark holo frame (Quarter Century, Starlight)
  const prefer = (b) => (b.x < area.width * 0.02 || b.x + b.w > area.width * 0.98 ? 2 : 0) + b.w / area.width;
  // text finder on 640 px: twice as fast as on the full 960 px area, and reads as many codes (measured on
  // 41 recorded frames: 12 codes vs 11; 480 px loses most of them)
  return readCodes(area, { prefer, maxLines: 3, detMax: 640 });
}
let rescueTick = 0;
/* ----- Pendulum cards: set code at the bottom left, under the text box ----- */
let pendTick = 0;
async function readBottomLeft(r) {
  try {
    const x0 = Math.max(0, r.x - r.w * 0.03), y0 = Math.max(0, r.y + r.h * 0.76);
    const w = Math.min(cam.videoWidth - x0, r.w * 0.62), h = Math.min(cam.videoHeight - y0, r.h * 0.3);
    if (w < 20 || h < 20) return { matches: [], lines: [] };
    const strip = grab(cam, x0, y0, w, h, 1280);
    // short lines first (the code), long ones (effect text) last
    const prefer = (b) => (b.w / strip.width > 0.6 ? 1 : 0) + Math.abs((b.y + b.h / 2) / strip.height - 0.55);
    const res = await readCodes(strip, { prefer, maxLines: 4 });
    return { matches: res.matches, lines: res.lines };
  } catch (e) { console.warn(e); return { matches: [], lines: [] }; }
}

/* ----- scanning help: why a card is not read ----- */
let failStreak = 0;
const statCanvas = document.createElement("canvas");
/** Brightness, glare and sharpness of the lower part of the card (on a small copy, fast). */
function frameStats(zone) {
  const w = 200, h = Math.max(8, Math.round(zone.height * w / zone.width));
  statCanvas.width = w; statCanvas.height = h;
  const g = statCanvas.getContext("2d", { willReadFrequently: true }); g.drawImage(zone, 0, 0, w, h);
  const d = g.getImageData(0, 0, w, h).data, n = w * h, L = new Float32Array(n);
  let sum = 0, sq = 0, hot = 0;
  for (let i = 0; i < n; i++) { const y = d[i * 4] * 0.299 + d[i * 4 + 1] * 0.587 + d[i * 4 + 2] * 0.114; L[i] = y; sum += y; sq += y * y; if (y > 245) hot++; }
  const std = Math.sqrt(Math.max(0, sq / n - (sum / n) ** 2));
  let s1 = 0, s2 = 0, m = 0;
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const i = y * w + x, v = 4 * L[i] - L[i - 1] - L[i + 1] - L[i - w] - L[i + w];
    s1 += v; s2 += v * v; m++;
  }
  return { mean: sum / n, std, glare: hot / n, sharp: s2 / m - (s1 / m) ** 2 };
}
const HINTS = {
  dark: [_t("app.pasAssezDeLumiere"), _t("app.activeLeFlashOuRapproche")],
  glare: [_t("app.refletSurLaCarte"), _t("app.inclineLegerementLaCarteOu")],
  blur: [_t("app.imageFloue"), _t("app.tiensLeTelephoneImmobile15")],
  far: [_t("app.carteTropLoin"), _t("app.rapprocheLeTelephoneLaCarte")],
  close: [_t("app.carteTropPres"), _t("app.eloigneUnPeuLeTelephone")],
  empty: [_t("app.aucuneCarteDetectee"), _t("app.placeUneCarteFaceVisible")],
  nocode: [_t("app.codeDeSetIllisible"), _t("app.verifieQueLeCodeSous")],
  unsure: [_t("app.codeIncertain"), _t("app.gardeLaCarteImmobileUne")],
};
function diagnose(zone, res, textH) {
  const st = frameStats(zone);
  if (st.mean < 60) return "dark";
  if (st.glare > 0.06) return "glare";
  // nothing readable: a flat picture means no card at all, a contrasted but soft one means a blurry card
  const all = res.raw || res.boxes;
  if (!all.length) return st.std < 16 ? "empty" : st.sharp < 18 ? "blur" : "empty";
  // detected text lines are about 2.5× the letter height: compare every line found (even the ones too big
  // or too small to be read) with the size expected for a card that fills the frame
  if (!textH) return st.sharp < 18 ? "blur" : res.matches.some((x) => x.unsure) ? "unsure" : "nocode";
  const read = res.lines.filter((l) => (l.text || "").replace(/[^A-Za-z0-9]/g, "").length >= 3).map((l) => l.box);
  const hs = (read.length >= 2 ? read : all).map((b) => b.h).sort((a, b) => a - b), med = hs[hs.length >> 1], ratio = med / (2.5 * textH);
  window.__diag = { ratio, hs, textH, ...st }; // for troubleshooting from the console
  // measured on a card that fills the frame: ratio ≈ 0.6 with several lines found
  if (ratio < 0.42) return "far";
  if (ratio > 1.3 && read.length >= 2) return "close"; // only when real text lines look too big
  if (st.sharp < 18) return "blur";
  if (res.matches.some((x) => x.unsure)) return "unsure";
  return "nocode";
}
let hintShown = null;
function showHint(kind) {
  if (kind === hintShown) return;
  hintShown = kind;
  const box = $("scanHint");
  if (!kind) { box.hidden = true; return; }
  const [title, text] = kind === "nocode" && game === "rb" ? [_t("app.codeIllisible"), _t("app.verifieQueLeCodeEn3")]
    : kind === "nocode" && isPokemon(game) ? [_t("app.numeroIllisible"), game === "pj" ? _t("app.verifieQueLeNumeroEn2") : _t("app.verifieQueLeNumeroEn")]
    : kind === "nocode" && game === "mg" ? [_t("app.codeIllisible"), _t("app.verifieQueLeCodeEn2")]
    : kind === "nocode" && game === "op" ? [_t("app.codeIllisible"), _t("app.verifieQueLeCodeEn")] : HINTS[kind];
  box.innerHTML = `<span class="hint-ico">${ico(kind === "dark" ? "flash" : kind === "far" || kind === "close" ? "scan" : "card")}</span><div><strong>${esc(title)}</strong><span>${esc(text)}</span></div>`;
  box.hidden = false;
}
/* ----- Yu-Gi-Oh scanner by artwork (visual-scan.js): recognises the card from its artwork, then reads
   the set code among that card's prints. On by default for Yu-Gi-Oh; "?scan=reference" turns it off (remembered), "?scan=visuel" turns it back on. ----- */
{
  const choice = new URLSearchParams(location.search).get("scan");
  if (choice === "reference" || choice === "visuel") { settings.visualScan = choice === "visuel"; store.set("cs-settings", settings); }
}
// artwork scanner: Yu-Gi-Oh (artwork, then the set code) and Riftbound (artwork alone, code reading as fallback)
const visualOn = () => settings.visualScan !== false && (game === "ygo" || !!ART_GAMES[game]);
let visualScanner, visualWarmup, visualGeneration = 0, visualEngaged = false, visualMisses = 0;

// After a scan the engine is kept a few minutes (idle: no frame, no work), so coming back to the Scanner does
// not prepare WebGPU again (~7 s); app in the background or another game: released at once.
/* WebGPU crash guard: "cs-gpu-live" is set while the WebGPU engine runs and removed when the scanner is released
   or the app goes to the background. Still there when the app starts: the page died while it ran (iOS closes a
   page using too much memory), so this phone stays on the ordinary engine until the next engine version. */
const GPU_ENGINE = "12";
// "cs-gpu-step": the WebGPU engine's preparation step, shown in the diagnostic after a crash
if (store.get("cs-gpu-live", null)) {
  const at = new Date().toLocaleTimeString(LOCALE, { hour: "2-digit", minute: "2-digit" });
  store.set("cs-gpu-off", GPU_ENGINE);
  store.set("cs-gpu-crash", _t("app.vu", store.get("cs-gpu-step", "?"), at));
  localStorage.removeItem("cs-gpu-live");
}
["cs-gpu-test", "cs-gpu-test-choice"].forEach((k) => localStorage.removeItem(k)); // test mode removed
const gpuAllowed = () => store.get("cs-gpu-off", "") !== GPU_ENGINE;
const gpuLive = (on) => { if (on) store.set("cs-gpu-live", Date.now()); else localStorage.removeItem("cs-gpu-live"); };
const gpuStep = (s) => store.set("cs-gpu-step", s);
addEventListener("pagehide", () => gpuLive(false));
const VISUAL_KEEP_MS = 5 * 60_000, VISUAL_MIN_FRAME_MS = 200;
// a card in front of the camera (outlined less than 1 s ago): 10 frames a second instead of 5. With the corners
// followed between two runs of the corner model, a frame with a card takes ~50 ms on the iPhone 16e (recording
// of 2026-12-06): the outline follows the card twice as often. No card: still 5 a second (heat, battery).
const VISUAL_CARD_FRAME_MS = 100;
let visualCardAt = 0;
let visualFrameAt = 0;
let visualIdleTimer = null;
/* The code reader's engine waits for the WebGPU engine to be ready (or to fail): loaded first, its WebAssembly
   took the room the WebGPU engine needs on the iPhone ("RangeError: Out of memory", measured; loaded after it,
   both work). For the same reason the WebGPU engine is kept for the page's life: once the code reader is loaded
   it could not start again. Idle, it computes nothing (~120 MB). */
let ocrGate = null, ocrGateOpen = null;
const gpuPath = () => gpuAllowed() && !!navigator.gpu;
function releaseVisualScanner(now = false, force = false) {
  drawCardOutline(null, false);   // also stops a gliding outline
  visualEngaged = false;
  clearTimeout(visualIdleTimer); visualIdleTimer = null;
  if (!force && visualScanner && gpuPath() && visualScanner.engine !== "cpu") { visualScanner.reset?.(); return; }
  if (!now && visualScanner) { visualIdleTimer = setTimeout(() => releaseVisualScanner(true), VISUAL_KEEP_MS); return; }
  visualGeneration++;
  visualScanner?.stop();
  visualScanner = visualWarmup = null;
  gpuLive(false);
}

function warmVisualScanner() {
  if (!visualOn() || document.hidden || !DATA?.prints || (game !== "ygo" && !dataFor(game))) return;
  // kept from the last scan: reused as is
  if (visualIdleTimer) { clearTimeout(visualIdleTimer); visualIdleTimer = null; visualScanner?.reset?.(); }
  if (visualWarmup) { if (visualScanner?.engine === "gpu") gpuLive(true); return; }
  const generation = visualGeneration;
  // WebGPU about to start and the code reader not loaded yet: it waits (see ocrGate); 30 s at most
  if (gpuPath() && !engineP && !ocrGate) {
    ocrGate = new Promise((open) => { ocrGateOpen = open; });
    setTimeout(() => ocrGateOpen?.(), 30_000);
  }
  const openGate = () => { ocrGateOpen?.(); ocrGateOpen = null; };
  visualWarmup = import("./visual-scan.js?v=40").then(({ createVisualScanner }) => {
    if (generation !== visualGeneration) return;
    visualScanner = createVisualScanner(readCodeArea, (type, details) => {
      if (type === "visual-error" && generation === visualGeneration) console.warn("Scanner par l'image indisponible", details);
      // marked from the start of its preparation: that is when the page used to close
      if ((type === "visual-gpu-start" || type === "visual-gpu") && generation === visualGeneration) gpuLive(true);
      if (type === "visual-gpu-start") gpuStep(_t("app.chargementDuMoteurWebgpu"));
      if (type === "visual-gpu-step") gpuStep(details.step);
      if (type === "visual-gpu") gpuStep(_t("app.pretAucuneImageAnalysee"));
      if (type === "visual-gpu-failed") gpuLive(false);
      if (type === "visual-gpu-ready" || type === "visual-gpu-failed" || type === "visual-ready" || type === "visual-error") openGate();
      if (window.__visualLog) window.__visualLog.push({ type, ...details });
    }, ART_GAMES[game] ? { game, prints: dataFor(game).prints, cards: dataFor(game).cards, gpu: gpuAllowed(), minScore: ART_GAMES[game].minScore }
      : { prints: DATA.prints, cards: DATA.cards, readStrip: visualStrip, gpu: gpuAllowed(), minScore: YGO_MIN_SCORE });
  }).catch((error) => { openGate(); if (generation === visualGeneration) console.warn("Secours visuel indisponible", error); });
}

/* Card recognised by its artwork but its code unread: the print is chosen by the "Édition si le code est
   illisible" setting (newest = highest Cardmarket product id, cheapest = lowest shown price), in the
   scanning language. The item is marked "edition guessed" so it can be checked in the list. */
// The code has priority: the default print is used only after VISUAL_WAIT_MS without a readable code; if the
// code is read later while the card is still in view, it replaces the guessed print.
// on recorded phone sessions the code arrived 1.2–2.6 s after the card was first recognised
const VISUAL_WAIT_MS = 2500;
const VISUAL_PICK_MS = 2000;  // artwork unsure for this long: ask which card it is
// without a code, the artwork alone must be clearly recognised (an empty table can look like a plain artwork)
// "Quelle carte ?" only when the artwork is close to sure: below that, on the phone, the right card was often
// not even among the choices (Gordian Slicer offered as three "Contrat des Ténèbres" at 0.49)
const VISUAL_GUESS_SCORE = 0.5, VISUAL_ASK_SCORE = 0.6;
const visual = { card: null, since: 0, tries: 0, done: null, asked: false };
function defaultPrint(card) {
  buildNameIndex();
  const cheapest = settings.edition === "cheapest";
  let best = null;
  for (const p of cardPrints.get(card) || []) {
    for (const row of DATA.prints[p.key] || []) {
      if (row[0] !== card) continue;
      const ids = (Array.isArray(row[3]) ? row[3] : [row[3]]).filter(Boolean);
      const newest = ids.length ? Math.max(...ids) : 0, price = cmPrice(row[3])?.lo ?? Infinity;
      const better = !best || (cheapest ? price < best.price || (price === best.price && newest > best.newest) : newest > best.newest);
      if (better) best = { key: p.key, rarity: row[2], newest, price };
    }
  }
  return best;
}
function commitVisualGuess(card, scanner, scanSession) {
  const p = defaultPrint(card);
  if (!p) return false;
  const reg = REGION_OF[settings.lang] || "FR";
  const match = { key: p.key, code: p.key.replace("-", "-" + reg), region: reg };
  const it = makeItem({ ...match, cards: [card] }, { edGuess: true });
  const cand = it.cands.find((c) => c.rarity === p.rarity);
  if (cand && it.cands.length > 1) applyCandidate(it, cand);
  const shot = autoShot() ? capturePhoto() : null;   // mode Photo : aussi quand la carte est reconnue sans son code
  commit(it, "scan");
  if (shot) attachPhoto(shot, it, lastAdded?.id, scanSession);
  scanner?.accept(match.code);
  visual.done = card;
  last = { sig: signature(guideInVideo()), key: match.key, code: match.code, itemId: lastAdded?.id, edPending: 0, edFrom: 0.75 };
  changed = false; changedHits = 0; reads = []; sawEmpty = false; passMem = null;
  celebrate(it);
  setStatus(`${_t("app.ajoutee3")} <span class="code">${esc(match.code)}</span> ${_t("app.editionVerifier3", esc(cardName(it)), addedPrice(it))}`);
  return true;
}
/* Riftbound, One Piece and Pokémon by their artwork alone (the code matters less there, and reading it costs ~2× the time per frame):
   the card is added once recognised "sure" on two frames in a row. Reprints sharing the artwork (same name)
   take the print of the "Édition" setting, marked "Éd ?". Unsure, card too tilted (corners lost) or not in the
   index: false, and the ordinary code reading runs as before. */
// Riftbound recording (iPhone, 2026-12-05): real cards scored 0.71–0.96, the background without a card 0.45–0.56
// (and once "sure" at 0.53: a card added from the table). Below 0.65: no card (no outline, the code reading runs).
const RB_MIN_SCORE = 0.65;
// Yu-Gi-Oh (5 iPhone recordings): background 0.38–0.51, cards 0.46–0.93 (the low ones only while the card comes in or
// goes out). 0.45 drops 70 % of the background frames and no recognised card; the code reading still confirms each add.
const YGO_MIN_SCORE = 0.45;
// One Piece: same model and same kind of index as Riftbound; the threshold to check on a phone recording (background)
const OP_MIN_SCORE = 0.65;
// Pokémon (simulation, 19 300 cards indexed): at 0.65 3 wrong "sure" cards in 600 photos, none at 0.75
const PK_MIN_SCORE = 0.75;
// Naruto Mythos (612 cards, simulation): same model and index kind as One Piece; threshold to check on a phone
const NM_MIN_SCORE = 0.65;
// Magic (51 000 artworks, simulation only): like Pokémon, the bigger index needs the stricter threshold
const MG_MIN_SCORE = 0.75;
const ART_GAMES = { rb: { minScore: RB_MIN_SCORE }, op: { minScore: OP_MIN_SCORE }, pk: { minScore: PK_MIN_SCORE }, pj: { minScore: PK_MIN_SCORE }, nm: { minScore: NM_MIN_SCORE }, mg: { minScore: MG_MIN_SCORE } }; // games scanned by their artwork alone
const artKeyOf = {}; // game -> Map card index -> its print key ("UNL-131", "OP12-118")
function artKey(g, card) {
  if (g === "mg") return mgArtKeys(card)[0];
  const D = dataFor(g), m = artKeyOf[g] ??= new Map();
  // Pokémon cards have two keys, "B2-001" and "1/130" (shared by every set with that number): the set one is kept
  if (!m.size) for (const [k, rows] of Object.entries(D.prints)) for (const r of rows) if (!m.has(r[0]) || (k.includes("-") && !m.get(r[0]).includes("-"))) m.set(r[0], k);
  return m.get(card);
}
/** Magic: every print of an artwork (reprints share it), the likeliest first: ordinary sets before The List, promos,
    memorabilia and tokens (setInfo[1]); noCode (no code read at the bottom left, printed since July 2019): the prints
    released before it first. Then the "Édition" setting. A recording showed why: Seraph of Dawn (2012, no code)
    was added as its 2024 The List reprint. */
const MG_CODE_SINCE = "2019-07";
let mgArt = null, mgArtOf = null;
function mgArtKeys(card, noCode = false) {
  const D = dataFor("mg");
  if (mgArtOf !== D) { mgArtOf = D; mgArt = new Map(); for (const [k, rows] of Object.entries(D.prints)) for (const r of rows) { if (!mgArt.has(r[0])) mgArt.set(r[0], []); mgArt.get(r[0]).push([k, Number(r[3]) || 0, D.setInfo?.[r[1]] || ["", 0]]); } }
  const list = mgArt.get(card) || [], cheapest = settings.edition === "cheapest";
  // newest: by the set's release date (Cardmarket ids do not follow Magic's dates: 4BB, a 1995 set, has recent ids)
  const rank = ([, id, [date, minor]]) => [minor, noCode && date >= MG_CODE_SINCE ? 1 : 0, cheapest ? cmPrice(id)?.lo ?? Infinity : 0, date, id];
  return list.map((x) => [x[0], rank(x)])
    .sort((a, b) => a[1][0] - b[1][0] || a[1][1] - b[1][1] || a[1][2] - b[1][2] || (b[1][3] > a[1][3] ? 1 : b[1][3] < a[1][3] ? -1 : 0) || b[1][4] - a[1][4])
    .map((x) => x[0]);
}
function artPrintOf(g, cards) {
  const D = dataFor(g), cheapest = settings.edition === "cheapest";
  let best = null;
  for (const c of cards) {
    const key = artKey(g, c), row = key && D.prints[key].find((r) => r[0] === c); if (!row) continue;
    const id = Number(Array.isArray(row[3]) ? Math.max(...row[3]) : row[3]) || 0, price = cmPrice(row[3])?.lo ?? Infinity;
    if (!best || (cheapest ? price < best.price : id > best.id)) best = { card: c, id, price };
  }
  return best?.card ?? cards[0];
}
async function scanVisualArt() {
  const token = loopToken, scanSession = current, generation = visualGeneration, g = game, D = dataFor(g);
  const stale = () => !scanning || token !== loopToken || scanSession !== current || generation !== visualGeneration;
  try {
    warmVisualScanner();
    const scanner = visualScanner;
    if (!scanner || !D) return false;
    const frozen = rec.on ? recFreeze() : null, live = cam;
    let result;
    if (frozen) cam = frozen.c;
    try { result = await scanner.read(cam); } finally { if (frozen && cam === frozen.c) cam = live instanceof HTMLVideoElement ? video : live; }
    if (frozen) recSaveVisual(frozen, result);
    if (stale()) return true;
    if (settings.debug && result.times) {
      const t = result.times, m = visualScanner?.mem;
      $("debug").hidden = false;
      $("debugText").textContent = _t("app.imageScoreCoinsMsEmpreinte2", m ? _t("app.memoireDuMoteurMo", m.wasm, m.gpu ? _t("app.puceGraphiqueMo", m.gpu) : "") : "", D.cards[result.card]?.[0] || "—", result.best?.toFixed(2), result.sure ? _t("app.sur") : "", t.pose, t.embed, t.total, visualScanner?.engine === "gpu" ? "WebGPU" : "processeur");
    }
    drawCardOutline(result.handled ? result.quad : null, visual.done === result.card);
    if (result.handled) visualCardAt = performance.now();
    if (!result.handled) {
      if (result.released) { visual.done = null; visual.card = null; }
      return false;
    }
    if (result.card !== visual.card) { visual.card = result.card; visual.since = performance.now(); visual.tries = 0; visual.codeTries = 0; }
    if (!result.sure) return false; // unsure: the code reading decides
    visual.tries++;
    const name = D.cards[result.card][0];
    if (visual.done === result.card) { setStatus(_t("app.dejaAjouteePresenteLaSuivante")); return true; }
    if (visual.tries < 2) { setStatus(`${esc(name)} — reconnaissance…`); return true; }
    const same = (result.top || []).filter((t) => D.cards[t.card]?.[0] === name && t.score >= result.best - 0.03).map((t) => t.card);
    let guess = same.length > 1, card = guess ? artPrintOf(g, same) : result.card, region = "";
    let key = artKey(g, card);
    if (!key) return false;
    // Magic: an artwork reprinted in several sets: the code at the bottom left (cards since 2019) gives the set;
    // read on up to 2 frames, else the print of the "Édition" setting, to check
    if (g === "mg" && (guess || mgArtKeys(card).length > 1)) {
      const { m } = await readMagicCode(result.source || cam, result.rect);
      if (stale()) return true;
      const row = m && D.prints[m.key]?.find((x) => D.cards[x[0]]?.[0] === name);
      if (row) { key = m.key; card = row[0]; region = m.region; guess = false; }
      else if (++visual.codeTries < 2) { setStatus(_t("app.lectureDeExtension", esc(name))); return true; }
      else { guess = true; key = mgArtKeys(card, true)[0] || key; }   // no code: likely a card from before 2019
    }
    // Pokémon JP: the same artwork reprinted in several sets (trainers, energies, decks): the number at the bottom
    // ("SV9a 059/063") gives the set; read on up to 2 frames, else the likeliest print, to check
    if (g === "pj" && guess && result.rect) {
      const m = await readPokemonCode(result.source || cam, result.rect, g);
      if (stale()) return true;
      const row = m && D.prints[m.key]?.find((x) => D.cards[x[0]]?.[0] === name);
      if (row) { key = m.key; card = row[0]; guess = false; }
      else if (++visual.codeTries < 2) { setStatus(_t("app.lectureDuNumero", esc(name))); return true; }
    }
    // cards: the exact print of the artwork (One Piece: base, alternate art and SP share one code)
    // One Piece artwork close to another print of the same card (base / alternate art): no guess, the close
    // pictures are offered ("Quelle rareté ?"); other games keep the chosen print, to check
    const opAsk = g === "op" && guess && same.every((c) => artKey(g, c) === key);
    const it = makeItem({ key, code: key, region, game: g, cards: opAsk ? same : [card] }, guess && !opAsk ? { edGuess: true } : {});
    const shot = autoShot() ? capturePhoto(result.rect, result.source) : null;
    commit(it, "scan");
    if (shot) attachPhoto(shot, it, lastAdded?.id, scanSession);
    visual.done = result.card;
    last = { sig: signature(guideInVideo()), key, code: key, itemId: lastAdded?.id, edPending: 0 };
    changed = false; changedHits = 0; reads = []; sawEmpty = false;
    celebrate(it);
    setStatus(`${_t("app.ajoutee3")} <span class="code">${esc(key)}</span> ${esc(cardName(it))}${guess ? _t("app.editionVerifier2") : ""}${addedPrice(it)}`);
    return true;
  } catch (error) {
    console.warn("Scanner par l'image indisponible", error);
    if (token === loopToken && generation === visualGeneration) { visualScanner?.stop(); visualScanner = null; }
    return !scanning || token !== loopToken;
  }
}
/** Artwork unsure between a few cards: a compact strip under the status (it never covers the buttons). */
function askVisualCard(cands) {
  const box = $("pick");
  box.dataset.mode = "card"; box.dataset.id = "";
  $("scanHint").hidden = true;
  box.innerHTML = `<div class="pick-card" role="dialog" aria-label="${_t("app.choisirLaCarte")}">
    <div class="pick-head"><p class="pick-title">${_t("app.quelleCarte")}</p><button type="button" class="pick-later" data-later="1">${_t("app.aucune")}</button></div>
    <div class="pick-list">${cands.slice(0, 3).map((c) => { const [en, fr, id] = DATA.cards[c]; return `<button type="button" class="pick-opt" data-card="${c}">${id ? `<img class="pick-img" src="img/${id}.webp" alt="" loading="lazy" onerror="this.remove()">` : ""}<span class="pick-rar">${esc(fr || en)}</span></button>`; }).join("")}</div></div>`;
  box.hidden = false;
  // never over the scan buttons: the strip stops above the bottom panel, whatever its height
  const bottom = document.querySelector("#view-scan .scan-bottom")?.getBoundingClientRect().top;
  const top = box.getBoundingClientRect().top;
  box.style.maxHeight = bottom ? `${Math.max(120, bottom - top - 8)}px` : "";
  box.firstElementChild.style.maxHeight = box.style.maxHeight;
}
/** Outline of the card found by the artwork scanner, drawn over the video (green once added or confirmed). */
/* The outline glides to each new position (≈ 5 results a second) instead of jumping: drawn at the screen's
   rate, each corner moves to its new place in 150 ms. A card that appears or is lost: drawn or cleared at once. */
function drawCardOutline(quad, done) {
  // state kept on the function: it can be called before this line of the script has run (no TDZ)
  const outline = drawCardOutline.s ??= { shown: null, from: null, to: null, done: false, t0: 0, raf: 0 };
  cancelAnimationFrame(outline.raf);
  outline.done = done;
  if (!quad || !outline.shown) { outline.shown = quad; outline.to = quad; paintOutline(quad, done); return; }
  outline.from = outline.shown; outline.to = quad; outline.t0 = performance.now();
  const step = (now) => {
    const t = Math.min(1, (now - outline.t0) / 150), e = 1 - (1 - t) ** 3;
    outline.shown = outline.to.map(([x, y], i) => [outline.from[i][0] + (x - outline.from[i][0]) * e, outline.from[i][1] + (y - outline.from[i][1]) * e]);
    paintOutline(outline.shown, outline.done);
    if (t < 1) outline.raf = requestAnimationFrame(step);
  };
  outline.raf = requestAnimationFrame(step);
}
function paintOutline(quad, done) {
  const cv = $("cardOutline"), st = $("stage").getBoundingClientRect(), dpr = window.devicePixelRatio || 1;
  if (cv.width !== Math.round(st.width * dpr) || cv.height !== Math.round(st.height * dpr)) { cv.width = Math.round(st.width * dpr); cv.height = Math.round(st.height * dpr); }
  const g = cv.getContext("2d");
  g.clearRect(0, 0, cv.width, cv.height);
  const vw = cam.videoWidth, vh = cam.videoHeight;
  if (!quad || !vw || !vh) return;
  // the video fills the stage (object-fit: cover): same mapping as guideInVideo(), the other way round
  const s = Math.max(st.width / vw, st.height / vh), ox = (st.width - vw * s) / 2, oy = (st.height - vh * s) / 2;
  g.save(); g.scale(dpr, dpr);
  g.beginPath();
  quad.forEach(([x, y], i) => (i ? g.lineTo : g.moveTo).call(g, x * s + ox, y * s + oy));
  g.closePath();
  g.lineWidth = 3; g.lineJoin = "round";
  g.strokeStyle = done ? "rgba(70,220,140,.95)" : "rgba(255,255,255,.85)";
  g.shadowColor = "rgba(0,0,0,.5)"; g.shadowBlur = 6;
  g.stroke(); g.restore();
}

/** One visual read. true = the frame is handled (skip the ordinary OCR), false = go on with the ordinary OCR. */
async function scanVisualCard() {
  const token = loopToken, scanSession = current, generation = visualGeneration;
  const stale = () => !scanning || token !== loopToken || scanSession !== current || generation !== visualGeneration;
  try {
    warmVisualScanner();
    const scanner = visualScanner;
    if (!scanner) return false;
    // recording: the frame is frozen so that the saved picture is exactly the one analysed
    const frozen = rec.on ? recFreeze() : null, live = cam;
    let result;
    if (frozen) cam = frozen.c;
    try { result = await scanner.read(cam); } finally { if (frozen && cam === frozen.c) cam = live instanceof HTMLVideoElement ? video : live; }
    if (frozen) recSaveVisual(frozen, result);
    if (stale()) return true;
    // Réglages → Diagnostic: time of each step on this phone (corners, fingerprint, code reading)
    if (settings.debug && result.times) {
      const t = result.times, [en, fr] = result.card != null ? DATA.cards[result.card] : [];
      $("debug").hidden = false;
      $("debugText").textContent = _t("app.imageScoreCoinsMsEmpreinte", (() => { const m = visualScanner?.mem; return m ? _t("app.memoireDuMoteurMo", m.wasm, m.gpu ? _t("app.puceGraphiqueMo", m.gpu) : "") : ""; })(), fr || en || "—", result.best?.toFixed(2), result.sure ? _t("app.sur") : "", t.pose, t.embed, t.ocr, t.total, visualScanner?.engine === "gpu" ? "WebGPU" : gpuAllowed() ? "processeur" : _t("app.processeurWebgpuCoupeApresUn", store.get("cs-gpu-crash", "?")), result.confirmed || "—", cam.videoWidth, cam.videoHeight);
    }
    drawCardOutline(result.handled ? result.quad : null, result.confirmed || visual.done === result.card);
    if (result.handled) visualCardAt = performance.now();
    if (!result.handled) {
      if (result.released) { visual.done = null; visual.card = null; }
      return false;
    }
    const now = performance.now();
    if (result.card !== visual.card) { visual.card = result.card; visual.since = now; visual.tries = 0; visual.asked = false; }
    visual.tries++;
    if (!result.code && !result.confirmed) {
      // the card just added is still in front of the camera
      if (visual.done === result.card) { setStatus(_t("app.dejaAjouteePresenteLaSuivante")); return true; }
      if (result.sure && result.best >= VISUAL_GUESS_SCORE) {
        // the code has priority: the default print is only used when it stays unreadable
        if (now - visual.since >= VISUAL_WAIT_MS && visual.tries >= 2) commitVisualGuess(result.card, scanner, scanSession);
        else {
          const [en, fr] = DATA.cards[result.card];
          // code still unread after 1.2 s on a card under half the picture's height (recorded sessions: cards
          // held at 40–50 %): bigger in the picture, the code gets more pixels
          const far = result.rect && result.rect.h < 0.5 * Math.max(cam.videoWidth, cam.videoHeight) && now - visual.since > 1200;
          setStatus(far ? _t("app.approcheLaCartePourLire", esc(fr || en)) : _t("app.lectureDuCode", esc(fr || en)));
        }
      } else if (result.best >= VISUAL_ASK_SCORE && visual.tries >= 3 && now - visual.since >= VISUAL_PICK_MS && !visual.asked && $("pick").hidden) {
        visual.asked = true; askVisualCard(result.candidates);
        setStatus(_t("app.carteIncertaineChoisisLa"));
      } else setStatus(_t("app.reconnaissance"));
      return true;
    }
    if (!result.code) {
      // the guessed print was the right one: it is no longer a guess
      if (result.confirmed && last?.code === result.confirmed && last.itemId) {
        const g = items.find((x) => x.id === last.itemId);
        if (g?.edGuess) { delete g.edGuess; saveItems(); }
      }
      // same card still confirmed: use the visual frame to look for a missed "1st Edition" mention
      if (result.confirmed && last?.code === result.confirmed && last.itemId && last.edPending > 0) {
        const itemId = last.itemId;
        last.edPending--;
        const { rect, source } = result;
        const edition = await readEdition(rect, rect.y + rect.h * 0.75, source);
        if (!stale() && last?.itemId === itemId && edition.ed) { last.edPending = 0; markFirstEd(itemId); }
      }
      if (stale()) return true;
      if (!result.confirmed) setStatus(_t("app.verificationDuCode"));
      return true;
    }
    // the code must be a real print of the card the visual engine recognised
    const match = matchAll(result.code).find((m) => m.code === result.code && DATA.prints[m.key].some((row) => row[0] === result.card));
    if (!match) return true;
    const { rect, source } = result;
    const shot = autoShot() ? capturePhoto(rect, source) : null;
    const ed = await readEdition(rect, rect.y + rect.h * 0.75, source);
    if (stale()) return true;
    // the code arrived after this card was added with a guessed print: the read print replaces the guess;
    // added with a read code and still in front of the camera: another reading of it is not a new card
    if (visual.done === result.card && lastAdded) {
      const g = items.find((x) => x.id === lastAdded.id);
      if (g?.edGuess) { if (lastAdded.merged && g.qty > 1) g.qty -= 1; else items = items.filter((x) => x !== g); lastAdded = null; }
      else { setStatus(_t("app.dejaAjouteePresenteLaSuivante")); return true; }
    }
    // same path as an ordinary read: duplicates merge in commit(), rarity is chosen from the candidates, photo is stored
    const it = makeItem({ ...match, cards: [result.card] }, { firstEd: ed.ed === true });
    commit(it, "scan");
    if (shot) attachPhoto(shot, it, lastAdded?.id, scanSession);
    scanner.accept(match.code);
    visual.done = result.card;
    last = { sig: signature(guideInVideo()), key: match.key, code: match.code, itemId: lastAdded?.id, edPending: ed.ed ? 0 : 3, edFrom: 0.75 };
    changed = false; changedHits = 0; reads = []; sawEmpty = false; passMem = null;
    celebrate(it);
    setStatus(`${_t("app.ajoutee2", shot ? " + photo" : "")} <span class="code">${esc(match.code)}</span> ${esc(cardName(it))}${ed.ed ? _t("app.1reEdition3") : ""}${addedPrice(it)}`);
    return true;
  } catch (error) {
    console.warn("Scanner visuel indisponible", error);
    if (token === loopToken && generation === visualGeneration) { visualScanner?.stop(); visualScanner = null; }
    return !scanning || token !== loopToken;
  }
}

async function scanFrame() {
  if (!cam.videoWidth) { await sleep(100); return; }
  // Yu-Gi-Oh: the artwork scanner goes first (card anywhere in the picture, no need to frame it); the
  // ordinary reading only runs when it sees no known card or is not loaded yet.
  if (visualOn() && !replaying) {
    visualEngaged = true;
    // at most 5 frames a second without a card (with WebGPU an empty frame takes ~0.1 s, analysing more would
    // only heat the phone), 10 while a card is in front of the camera
    const gap = performance.now() - visualCardAt < 1000 ? VISUAL_CARD_FRAME_MS : VISUAL_MIN_FRAME_MS;
    const wait = visualFrameAt + gap - performance.now();
    if (wait > 0) await sleep(wait);
    visualFrameAt = performance.now();
    if (await (ART_GAMES[game] ? scanVisualArt() : scanVisualCard())) return;
  }
  const r = guideInVideo();
  const sig = signature(r);
  if (!changed) {
    // The card just added is still in front of the camera: only watch (cheaply) for it to move away.
    if (sigDiff(sig, last.sig) > 22) { if (++changedHits >= 2) { changed = true; reads = []; sawEmpty = false; passMem = null; setStatus(_t("app.rechercheDuCode")); } }
    else changedHits = 0;
    if (!changed) {
      // …and look a few more times for a "1st Edition" mention missed on the first read
      if (last.edPending > 0 && last.itemId) {
        last.edPending--;
        const token = loopToken;
        const ed = await readEdition(r, r.y + r.h * last.edFrom);
        if (token === loopToken && ed.ed) { last.edPending = 0; markFirstEd(last.itemId); }
      } else await sleep(120);
      return;
    }
  }
  if (rec.on) recSnap(r);
  if (game === "rb") return scanRiftbound(r, sig);
  if (game === "op") return scanOnePiece(r, sig);
  if (isPokemon(game)) return scanPokemon(r, sig);
  if (game === "mg") return scanMagic(r, sig);
  // Naruto Mythos: artwork only for now, no code reading
  if (game === "nm") { if (!EXTRA.nm) { ensureGame("nm"); setStatus(_t("app.laBaseNarutoMythosCharge")); } await sleep(150); return; }
  // One reading per frame, in turn (measured on a real recording: the code line alone finds most cards in
  // ≈ 0.3 s, the whole lower half rarely and in ≈ 0.55 s):
  //  2 frames out of 3: the code line, right under the artwork, at full camera resolution;
  //  every 3rd frame: the whole lower half (badly placed card, Pendulum code bottom left), and every other
  //  time, when that fails too, the bottom-left corner at full resolution (Pendulum cards).
  const step = pendTick++ % 6, token = loopToken;
  let zone, res, textH = 0, ox, oy, k;
  if (step % 3 !== 2) res = await readCodeStrip(r);
  if (res) ({ canvas: zone, ox, oy, k } = res);
  else {
    const zx = Math.max(0, r.x + r.w * LOWER.x), zy = Math.max(0, r.y + r.h * LOWER.y);
    const zw = Math.min(cam.videoWidth - zx, r.w * LOWER.w), zh = Math.min(cam.videoHeight - zy, r.h * LOWER.h);
    zone = grab(cam, zx, zy, zw, zh, 960);
    ox = zx; oy = zy; k = zone.height / zh; textH = r.h * 0.017 * k;
    // Read first the lines that look like a set code: a short line either under the artwork on the right
    // (most cards) or at the bottom left, under the text box (Pendulum cards). Long lines are effect text.
    const prefer = (b) => {
      const cy = (b.y + b.h / 2) / zone.height, cx = (b.x + b.w / 2) / zone.width, wide = b.w / zone.width > 0.5 ? 0.6 : 0;
      const normal = Math.abs(cy - 0.3) + (b.x + b.w > zone.width * 0.7 ? 0 : 0.4);
      const pendulum = Math.max(0, 0.6 - cy) + (cx < 0.45 ? 0 : 0.5);
      return Math.min(normal, pendulum) + wide;
    };
    res = await readCodes(zone, { textH, prefer, maxLines: 5 });
    if (!scanning || token !== loopToken) return;
    if (step === 5 && !res.matches.some((x) => !x.unsure)) {
      const extra = await readBottomLeft(r);
      if (!scanning || token !== loopToken) return;
      res.matches.push(...extra.matches); res.extraTexts = extra.lines.map((l) => l.text);
    }
  }
  if (!scanning || token !== loopToken) return;
  // plan B: passcode read on this frame or a recent one (same card) + a piece of the set code
  const texts = [...res.lines.map((l) => l.text || ""), ...(res.extraTexts || [])];
  const pc = passcodeIn(texts), now = performance.now();
  if (pc != null) passMem = { idx: pc, at: now, ed: false };
  // "30453613 1st Edition" read next to the passcode (not "Limited Edition"): a first edition
  if (passMem && texts.some((t) => /\d{6}/.test(t) && /EDI?TI?O?N/i.test(t) && !/LIMIT/i.test(t))) passMem.ed = true;
  else if (passMem && now - passMem.at > 4000) passMem = null;
  if (passMem && !res.matches.some((x) => !x.unsure)) { const f = byPasscode(passMem.idx, texts, pc != null); if (f) res.matches.push(f); }
  if (settings.debug || replaying) showDebug(zone, res, r);
  if (replaying) return;
  const m = res.matches.find((x) => !x.unsure) || null;
  reads.push(m ? m.key : null); if (reads.length > 4) reads.shift();
  if (!m) {
    // no text at all in the lower half: the card has left (the code line alone may be blank on a card still there)
    if (textH && (!res.boxes.length || res.lines.every((l) => !l.text))) sawEmpty = true;
    setStatus(_t("app.rechercheDuCode"));
    // after a few failed reads, tell the person what is probably wrong (judged on the lower-half readings)
    if (++failStreak >= 3 && textH) showHint(diagnose(zone, res, textH));
    return;
  }
  failStreak = 0; showHint(null);
  // Same code as the card just added and the camera never saw the card leave: it is the same card being moved.
  if (last && m.key === last.key && (!last.code || m.code === last.code) && !sawEmpty) { setStatus(`${_t("app.dejaAjoutee")} <span class="code">${esc(m.code)}</span> ${_t("app.presenteLaSuivante")}`); changed = false; last.sig = sig; return; }
  const hits = reads.filter((k) => k === m.key).length;
  if (m.exact || hits >= 2) {
    // The edition mention is the lowest line on the left, below the code line: read that strip on its own.
    const line = res.lines.find((l) => l.matches.some((x) => x.key === m.key));
    const fromY = line ? oy + (line.box.y + line.box.h) / k : r.y + r.h * 0.76;
    const ed = await readEdition(r, fromY);
    if (ed.ed !== true && passMem?.ed && keysOfCard(passMem.idx).includes(m.key)) ed.ed = true; // read on a frame just before
    const it = makeItem(m, { firstEd: ed.ed === true });
    const shot = autoShot() ? capturePhoto(r) : null; // picture taken right away, while the card is still in the frame
    commit(it, "scan");
    visualScanner?.accept(m.code);
    if (shot) attachPhoto(shot, it, lastAdded?.id);
    last = { sig, key: m.key, code: m.code, itemId: lastAdded?.id, edPending: ed.ed ? 0 : 3, edFrom: (fromY - r.y) / r.h };
    changed = false; changedHits = 0; reads = []; sawEmpty = false; passMem = null;
    celebrate(it);
    setStatus(`${_t("app.ajoutee2", shot ? " + photo" : "")} <span class="code">${esc(m.code)}</span> ${esc(cardName(it))}${ed.ed ? _t("app.1reEdition3") : ""}${addedPrice(it)}`);
  } else setStatus(`Lu : <span class="code">${esc(m.code)}</span> ${_t("app.verification")}`);
}
/* ----- Riftbound: the code is at the bottom left ("VEN · 136a/166 · EN"); a Battlefield card held
   sideways in the frame has it higher, around three quarters of the frame: read the lower-left area. ----- */
async function scanRiftbound(r, sig) {
  if (!RB) { setStatus(_t("app.laBaseRiftboundChargeEncore")); await sleep(400); return; }
  const zx = Math.max(0, r.x - r.w * 0.04), zy = Math.max(0, r.y + r.h * 0.56);
  const zw = Math.min(cam.videoWidth - zx, r.w * 0.66), zh = Math.min(cam.videoHeight - zy, r.h * 0.5);
  const zone = grab(cam, zx, zy, zw, zh, 1280); // full resolution: the code is small
  // short lines on the left first; long lines are effect text
  const prefer = (b) => (b.w / zone.width > 0.8 ? 1 : 0) + (b.x / zone.width > 0.35 ? 0.6 : 0) - ((b.y + b.h) / zone.height) * 0.2;
  const token = loopToken;
  const res = await readCodes(zone, { prefer, maxLines: 4, match: matchRiftbound });
  if (!scanning || token !== loopToken) return;
  if (!res.matches.some((x) => !x.unsure)) {
    // Battlefields are printed sideways: held upright, their code runs along the right edge (or the left one,
    // card turned the other way). Read those edges turned a quarter turn; every third time, the area without glare.
    const step = rescueTick++ % 3;
    const src = step === 0 ? turnedStrip(r.x + r.w * 0.76, r.y - r.h * 0.02, r.w * 0.3, r.h * 1.04, 1)
      : step === 1 ? turnedStrip(r.x - r.w * 0.06, r.y - r.h * 0.02, r.w * 0.3, r.h * 1.04, -1) : enhance(zone);
    // Turned, the card's outer edge (where the code runs) ends up at the bottom: read the lowest lines first.
    const prefer2 = step < 2 ? (b) => -(b.y + b.h) / src.height : prefer;
    const extra = await readCodes(src, { maxLines: 4, match: matchRiftbound, prefer: prefer2 });
    if (!scanning || token !== loopToken) return;
    res.matches.push(...extra.matches);
  }
  if (settings.debug || replaying) showDebug(zone, res, r);
  if (replaying) return;
  const m = res.matches.find((x) => !x.unsure) || null;
  reads.push(m ? m.key : null); if (reads.length > 4) reads.shift();
  if (!m) {
    if (!res.boxes.length || res.lines.every((l) => !l.text)) sawEmpty = true;
    setStatus(_t("app.rechercheDuCode"));
    if (++failStreak >= 3) showHint(diagnose(zone, res, 0));
    return;
  }
  failStreak = 0; showHint(null);
  if (last && m.key === last.key && !sawEmpty) { setStatus(`${_t("app.dejaAjoutee")} <span class="code">${esc(m.code)}</span> ${_t("app.presenteLaSuivante")}`); changed = false; last.sig = sig; return; }
  const hits = reads.filter((k) => k === m.key).length;
  if (!(m.exact || hits >= 2)) { setStatus(`Lu : <span class="code">${esc(m.code)}</span> ${_t("app.verification")}`); return; }
  const it = makeItem(m);
  const shot = autoShot() ? capturePhoto(r) : null;
  commit(it, "scan");
  if (shot) attachPhoto(shot, it, lastAdded?.id);
  last = { sig, key: m.key, itemId: lastAdded?.id, edPending: 0 };
  changed = false; changedHits = 0; reads = []; sawEmpty = false;
  celebrate(it);
  setStatus(`${_t("app.ajoutee2", shot ? " + photo" : "")} <span class="code">${esc(m.code)}</span> ${esc(cardName(it))}${addedPrice(it)}`);
}
/* ----- One Piece: code at the bottom right ("OP12-118"), language written vertically on the right edge ("… JAPAN FR") ----- */
async function scanOnePiece(r, sig) {
  if (!EXTRA.op) { setStatus(_t("app.laBaseOnePieceCharge")); await sleep(400); return; }
  const zx = Math.max(0, r.x + r.w * 0.4), zy = Math.max(0, r.y + r.h * 0.82);
  const zw = Math.min(cam.videoWidth - zx, r.w * 0.64), zh = Math.min(cam.videoHeight - zy, r.h * 0.22);
  const zone = grab(cam, zx, zy, zw, zh, 1280);
  const prefer = (b) => (b.w / zone.width > 0.7 ? 1 : 0) + ((b.x + b.w) / zone.width < 0.6 ? 0.5 : 0) - ((b.y + b.h) / zone.height) * 0.3;
  const token = loopToken;
  const res = await readCodes(zone, { prefer, maxLines: 4, match: matchOnePiece });
  if (!scanning || token !== loopToken) return;
  if (!res.matches.some((x) => !x.unsure) && rescueTick++ % 2 === 0) {
    const extra = await readCodes(enhance(zone), { prefer, maxLines: 4, match: matchOnePiece });
    if (!scanning || token !== loopToken) return;
    res.matches.push(...extra.matches);
  }
  if (settings.debug || replaying) showDebug(zone, res, r);
  if (replaying) return;
  const m = res.matches.find((x) => !x.unsure) || null;
  reads.push(m ? m.key : null); if (reads.length > 4) reads.shift();
  if (!m) {
    if (!res.boxes.length || res.lines.every((l) => !l.text)) sawEmpty = true;
    setStatus(_t("app.rechercheDuCode"));
    if (++failStreak >= 3) showHint(diagnose(zone, res, 0));
    return;
  }
  failStreak = 0; showHint(null);
  if (last && m.key === last.key && !sawEmpty) { setStatus(`${_t("app.dejaAjoutee")} <span class="code">${esc(m.code)}</span> ${_t("app.presenteLaSuivante")}`); changed = false; last.sig = sig; return; }
  const hits = reads.filter((k) => k === m.key).length;
  if (!(m.exact || hits >= 2)) { setStatus(`Lu : <span class="code">${esc(m.code)}</span> ${_t("app.verification")}`); return; }
  const shot = autoShot() ? capturePhoto(r) : null;
  m.region = await readOnePieceLang(r);
  const it = makeItem(m);
  commit(it, "scan");
  if (shot) attachPhoto(shot, it, lastAdded?.id);
  last = { sig, key: m.key, itemId: lastAdded?.id, edPending: 0 };
  changed = false; changedHits = 0; reads = []; sawEmpty = false;
  celebrate(it);
  setStatus(`${_t("app.ajoutee2", shot ? " + photo" : "")} <span class="code">${esc(m.code)}</span> ${esc(cardName(it))}${addedPrice(it)}`);
}
/* ----- Pokémon: number at the bottom (left on recent cards, right on the oldest); name at the top when needed ----- */
async function scanPokemon(r, sig) {
  const g = game, match = (t) => matchPokemon(t, g);   // "pk" or "pj" (Japanese cards: their own base)
  if (!EXTRA[g]) { ensureGame(g); setStatus(_t("app.laBaseCharge", GAME_NAME[g])); await sleep(500); return; }
  const zx = Math.max(0, r.x - r.w * 0.03), zy = Math.max(0, r.y + r.h * 0.84);
  const zw = Math.min(cam.videoWidth - zx, r.w * 1.06), zh = Math.min(cam.videoHeight - zy, r.h * 0.2);
  const zone = grab(cam, zx, zy, zw, zh, 1280);
  // the number is a short line: short lines first, effect text (long lines) last
  const prefer = (b) => (b.w / zone.width > 0.4 ? 1 : 0) - ((b.y + b.h) / zone.height) * 0.3;
  const token = loopToken;
  const res = await readCodes(zone, { prefer, maxLines: 5, match });
  if (!scanning || token !== loopToken) return;
  if (!res.matches.length && rescueTick++ % 2 === 0) {
    const extra = await readCodes(enhance(zone), { prefer, maxLines: 5, match });
    if (!scanning || token !== loopToken) return;
    res.matches.push(...extra.matches);
  }
  if (settings.debug || replaying) showDebug(zone, res, r);
  if (replaying) return;
  const m = res.matches[0] || null;
  reads.push(m ? m.key : null); if (reads.length > 4) reads.shift();
  if (!m) {
    if (!res.boxes.length || res.lines.every((l) => !l.text)) sawEmpty = true;
    setStatus(_t("app.rechercheDuNumero"));
    if (++failStreak >= 3) showHint(diagnose(zone, res, 0));
    return;
  }
  failStreak = 0; showHint(null);
  if (last && m.key === last.key && !sawEmpty) { setStatus(`${_t("app.dejaAjoutee")} <span class="code">${esc(m.code)}</span> ${_t("app.presenteLaSuivante")}`); changed = false; last.sig = sig; return; }
  const hits = reads.filter((k) => k === m.key).length;
  if (hits < 2) { setStatus(`Lu : <span class="code">${esc(m.code)}</span> ${_t("app.verification")}`); return; } // numbers are short: read twice
  const shot = autoShot() ? capturePhoto(r) : null;
  if (m.needName) { // the same number exists in several sets: read the name at the top of the card
    const top = grab(cam, r.x, r.y, r.w, r.h * 0.15, 960), texts = [];
    for (const b of (await detectText(top)).filter((b) => b.w > b.h * 1.5).slice(0, 4)) texts.push(await recognize(top, b));
    m.cards = pickByName(m.key, texts, g);
  }
  // Pokémon JP: names are not read (Japanese); the card the artwork scanner sees (even unsure) tells the sets apart
  if (g === "pj" && m.needName && !m.cards && visual.card != null) {
    const D = EXTRA[g], nm = D.cards[visual.card]?.[0], f = (D.prints[m.key] || []).filter((x) => D.cards[x[0]]?.[0] === nm).map((x) => x[0]);
    if (f.length) m.cards = f;
  }
  // Pokémon JP: one card found under "59/63": its set code key ("SV9A-059"), as printed, for the list and the export
  if (g === "pj" && !m.key.includes("-") && m.cards?.length === 1) { const k = artKey(g, m.cards[0]); if (k?.includes("-")) { m.readKey = m.key; m.key = k; m.code = k.replace("-", " "); } }
  if (!m.region && g !== "pj") m.region = REGION_OF[settings.lang] || "";
  const it = makeItem(m);
  commit(it, "scan");
  if (shot) attachPhoto(shot, it, lastAdded?.id);
  last = { sig, key: m.readKey || m.key, itemId: lastAdded?.id, edPending: 0 };   // the key as read (next frames)
  changed = false; changedHits = 0; reads = []; sawEmpty = false;
  celebrate(it);
  setStatus(`${_t("app.ajoutee2", shot ? " + photo" : "")} <span class="code">${esc(m.code)}</span> ${esc(cardName(it))}${addedPrice(it)}`);
}
async function scanMagic(r, sig) {
  if (!EXTRA.mg) { ensureGame("mg"); setStatus(_t("app.laBaseMagicCharge")); await sleep(500); return; }
  const token = loopToken;
  let { zone, res, m } = await readMagicCode(cam, r);
  if (!scanning || token !== loopToken) return;
  if (!m && zone && rescueTick++ % 2 === 0) {
    ({ res, m } = await readMagicCode(cam, r, true));
    if (!scanning || token !== loopToken) return;
  }
  if (zone && (settings.debug || replaying)) showDebug(zone, res, r);
  if (replaying) return;
  reads.push(m ? m.key : null); if (reads.length > 4) reads.shift();
  if (!m) {
    if (!res.boxes.length || res.lines.every((l) => !l.text)) sawEmpty = true;
    setStatus(_t("app.rechercheDuCode"));
    if (zone && ++failStreak >= 3) showHint(diagnose(zone, res, 0));
    return;
  }
  failStreak = 0; showHint(null);
  if (last && m.key === last.key && !sawEmpty) { setStatus(`${_t("app.dejaAjoutee")} <span class="code">${esc(m.code)}</span> ${_t("app.presenteLaSuivante")}`); changed = false; last.sig = sig; return; }
  if (reads.filter((k) => k === m.key).length < 2) { setStatus(`Lu : <span class="code">${esc(m.code)}</span> ${_t("app.verification")}`); return; } // short numbers: read twice
  const shot = autoShot() ? capturePhoto(r) : null;
  if (!m.region) m.region = REGION_OF[settings.lang] || "";
  const it = makeItem(m);
  commit(it, "scan");
  if (shot) attachPhoto(shot, it, lastAdded?.id);
  last = { sig, key: m.key, itemId: lastAdded?.id, edPending: 0 };
  changed = false; changedHits = 0; reads = []; sawEmpty = false;
  celebrate(it);
  setStatus(`${_t("app.ajoutee2", shot ? " + photo" : "")} <span class="code">${esc(m.code)}</span> ${esc(cardName(it))}${addedPrice(it)}`);
}
/** "BANDAI MADE IN JAPAN FR" printed bottom-up along the right edge: turn that strip and read the last word. */
async function readOnePieceLang(r) {
  try {
    for (const [x0, w0] of [[0.82, 0.22], [0.86, 0.18]]) { // two strip widths: the edge of the card is not always at the same place
      const sx = Math.max(0, r.x + r.w * x0), sy = Math.max(0, r.y + r.h * 0.45), sw = Math.min(cam.videoWidth - sx, r.w * w0), sh = Math.min(cam.videoHeight - sy, r.h * 0.52);
      const k = Math.max(1, 1100 / sh); // the text is tiny: enlarge small strips before reading
      const c = document.createElement("canvas"); c.width = Math.round(sh * k); c.height = Math.round(sw * k);
      const g = c.getContext("2d"); g.imageSmoothingQuality = "high"; g.translate(c.width, 0); g.rotate(Math.PI / 2); g.drawImage(cam, sx, sy, sw, sh, 0, 0, sw * k, sh * k);
      const z = grab(c, 0, 0, c.width, c.height, 1280);
      for (const b of (await detectText(z)).filter((b) => b.w > b.h * 3).slice(0, 3)) {
        const t = (await recognize(z, b)).toUpperCase();
        const m = t.match(/JAPAN\s*([A-Z]{2})\b/) || t.match(/\b(FR|EN|DE|IT|ES)\s*$/);
        if (m && REGION[m[1]]) return m[1];
      }
    }
  } catch (e) { console.warn(e); }
  return "";
}
/* ----- "1st Edition" mention: printed bottom-left, next to the 8-digit passcode ----- */
// 1st Edition · 1re/1ère Édition · 1. Auflage · 1a Edizione · 1a Edición · 1ª Edição — never "Limited Edition".
function isEditionText(t) {
  const s = String(t).toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").replace(/[^a-z0-9]/g, "");
  if (!s || /limit|imite|limita/.test(s)) return false; // Limited Edition / Édition Limitée / Edizione Limitata…
  return /dition|auflage|edizion|edicion|edicao|1st|1re|1ere/.test(s);
}
async function readEdition(r, fromY, source = cam) {
  try {
    const x0 = Math.max(0, r.x - r.w * 0.03), w = Math.min((source.videoWidth || source.width) - x0, r.w * 0.62);
    const y0 = Math.max(0, fromY), y1 = Math.min(source.videoHeight || source.height, r.y + r.h * 1.06);
    if (y1 - y0 < r.h * 0.05) return { ed: null, text: "" };
    const strip = grab(source, x0, y0, w, y1 - y0, 1280); // full resolution: the mention is tiny
    const boxes = (await detectText(strip))
      .filter((b) => b.w > b.h * 1.8 && b.x < strip.width * 0.55)
      .sort((a, b) => (b.y + b.h) - (a.y + a.h)).slice(0, 3);   // lowest lines first
    const texts = [];
    for (const b of boxes) {
      const t = await recognize(strip, b); texts.push(t);
      if (isEditionText(t)) { debugEdition(strip, texts, true); return { ed: true, text: texts.join(" | ") }; }
    }
    debugEdition(strip, texts, false);
    return { ed: boxes.length ? false : null, text: texts.join(" | ") };
  } catch (e) { console.warn(e); return { ed: null, text: "" }; }
}
function debugEdition(strip, texts, ed) {
  if (!settings.debug) return;
  const c = $("debugEdCanvas"); c.width = strip.width; c.height = strip.height; c.getContext("2d").drawImage(strip, 0, 0);
  $("debugEdText").textContent = _t("app.mentionEditionLue", texts.join(" ⏎ ") || _t("app.aucunTexte"), ed ? _t("app.1reEdition2") : _t("app.nonTrouvee"));
  $("debugEd").hidden = false;
}
/** A later read found "1st Edition" on the card just added: move one copy to its 1st-edition line. */
function markFirstEd(id) {
  const it = items.find((x) => x.id === id); if (!it || it.firstEd) return;
  if (it.qty > 1) {
    it.qty -= 1;
    const copy = { ...JSON.parse(JSON.stringify(it)), id: uid(), qty: 1, firstEd: true, createdAt: Date.now() };
    const twin = items.find((x) => x !== it && mergeKey(x) === mergeKey(copy));
    if (twin) { twin.qty += 1; mergePhotos(twin, copy); lastAdded = { id: twin.id, merged: true }; } else { items.unshift(copy); lastAdded = { id: copy.id, merged: false }; }
  } else {
    it.firstEd = true;
    const twin = items.find((x) => x !== it && mergeKey(x) === mergeKey(it));
    if (twin) { twin.qty += it.qty; mergePhotos(twin, it); items = items.filter((x) => x !== it); lastAdded = { id: twin.id, merged: true }; }
  }
  if (last) last.itemId = lastAdded?.id;
  saveItems(); renderLast(); toast(_t("app.1reEditionDetectee"));
}
function showDebug(zone, res, r) {
  if (replaying) { replaying.res = res; return; }
  recSave(res);
  const c = $("debugCanvas"); c.width = zone.width; c.height = zone.height;
  const g = c.getContext("2d"); g.drawImage(zone, 0, 0);
  g.lineWidth = 3;
  for (const b of res.boxes) { g.strokeStyle = "rgba(240,162,74,.9)"; g.strokeRect(b.x, b.y, b.w, b.h); }
  for (const l of res.lines) { g.strokeStyle = l.matches.length ? "#55c993" : "#3b82f6"; g.strokeRect(l.box.x, l.box.y, l.box.w, l.box.h); }
  $("debugText").textContent = _t("app.lignesLuesCodeReconnuVideo", res.lines.map((l) => l.text || "∅").join(" ⏎ ") || "(aucune)", res.matches.map((m) => m.code + (m.unsure ? " (incertain)" : "")).join(", ") || "aucun", cam.videoWidth, cam.videoHeight, Math.round(r.w), Math.round(r.h), res.boxes.length, (res.boxes.length) > 1 ? "zones" : "zone");
  $("debug").hidden = false;
}
/* ----- diagnostic recording: the real camera frames (full resolution, around the card) and what was read
   on each, in one .zip to send for troubleshooting. Kept on the phone only until it is sent. ----- */
const rec = { on: false, frames: [], snap: null, t0: 0, n: 0, file: null };
const REC_MAX = 60; // the last 60 frames read (ordinary reading ≈ 0.4 MB each, artwork scanner ≈ 0.6 MB)
function recSnap(r) {
  const mx = r.w * 0.08, my = r.h * 0.06, x = Math.max(0, r.x - mx), y = Math.max(0, r.y - my);
  const w = Math.min(cam.videoWidth - x, r.w + 2 * mx), h = Math.min(cam.videoHeight - y, r.h + 2 * my);
  const c = document.createElement("canvas"); c.width = Math.round(w); c.height = Math.round(h);
  c.getContext("2d").drawImage(cam, x, y, w, h, 0, 0, c.width, c.height);
  rec.snap = { c, r: { x: r.x - x, y: r.y - y, w: r.w, h: r.h }, t: performance.now() };
}
function recSave(res) {
  const sn = rec.snap; rec.snap = null;
  if (!sn || !rec.on) return;
  const rnd = (v) => Math.round(v);
  const meta = {
    i: ++rec.n, at: rnd(sn.t - rec.t0), ms: rnd(performance.now() - sn.t), game,
    video: [cam.videoWidth, cam.videoHeight], r: [sn.r.x, sn.r.y, sn.r.w, sn.r.h].map(rnd), hint: hintShown,
    lines: res.lines.map((l) => ({ text: l.text, box: [l.box.x, l.box.y, l.box.w, l.box.h].map(rnd) })), boxes: res.boxes.length,
    matches: res.matches.map((m) => ({ code: m.code, key: m.key, unsure: !!m.unsure, exact: !!m.exact })),
  };
  sn.c.toBlob((b) => { if (!b || !rec.on) return; rec.frames.push({ meta, blob: b }); if (rec.frames.length > REC_MAX) rec.frames.shift(); recButton(); }, "image/jpeg", 0.9);
}
/* Artwork scanner (Yu-Gi-Oh): while recording, each analysed frame is frozen first, so that what is saved is
   exactly what the scanner saw. Saved: the whole frame at 1280 px (corners + fingerprint can be replayed) and
   the card at full camera resolution (code reading can be replayed), with what was found and the times. */
function recFreeze() {
  const c = document.createElement("canvas"); c.width = cam.videoWidth; c.height = cam.videoHeight;
  c.getContext("2d").drawImage(cam, 0, 0);
  Object.defineProperties(c, { videoWidth: { value: c.width }, videoHeight: { value: c.height }, readyState: { value: 4 } });
  return { c, t: performance.now() };
}
function recSaveVisual(fr, result) {
  if (!rec.on || !fr) return;
  const W = fr.c.width, H = fr.c.height, rnd = (v) => Math.round(v);
  const k = 1280 / Math.max(W, H), small = document.createElement("canvas");
  small.width = rnd(W * k); small.height = rnd(H * k);
  small.getContext("2d").drawImage(fr.c, 0, 0, small.width, small.height);
  // the card (plus a margin) at full resolution
  let crop = null;
  if (result.rect) {
    const r = result.rect, mx = r.w * 0.1, my = r.h * 0.08;
    const x = Math.max(0, rnd(r.x - mx)), y = Math.max(0, rnd(r.y - my));
    const w = Math.min(W - x, rnd(r.w + 2 * mx)), h = Math.min(H - y, rnd(r.h + 2 * my));
    if (w > 8 && h > 8) { crop = document.createElement("canvas"); crop.width = w; crop.height = h; crop.getContext("2d").drawImage(fr.c, x, y, w, h, 0, 0, w, h); crop.pos = [x, y]; }
  }
  const names = (ids) => (ids || []).map((c) => (dataFor(game) || DATA).cards[c]?.[0]); // the scanned game's cards
  const meta = {
    i: ++rec.n, kind: "visual", at: rnd(fr.t - rec.t0), ms: rnd(performance.now() - fr.t), game, video: [W, H],
    handled: !!result.handled, card: names([result.card])[0] ?? null, candidates: names(result.candidates), best: result.best != null ? +result.best.toFixed(3) : null,
    sure: !!result.sure, confirmed: result.confirmed || null, code: result.code || null, times: result.times || null,
    ...(result.why ? { why: result.why, near: result.near.map((t) => [names([t.card])[0], +t.score.toFixed(3)]) } : {}),
    engine: visualScanner?.engine || null,
    quad: result.quad ? result.quad.map((p) => p.map(rnd)) : null, crop: crop ? [...crop.pos, crop.width, crop.height] : null, status: $("status").textContent,
  };
  const toBlob = (c, q) => new Promise((ok) => c.toBlob(ok, "image/jpeg", q));
  Promise.all([toBlob(small, 0.8), crop ? toBlob(crop, 0.8) : null]).then(([frame, card]) => {
    if (!rec.on || !frame) return;
    rec.frames.push({ meta, blob: frame, card });
    if (rec.frames.length > REC_MAX) rec.frames.shift();
    recButton();
  });
}
function recButton() {
  const b = $("debugRec");
  b.classList.toggle("on", rec.on); b.classList.toggle("ready", !!rec.file);
  b.textContent = rec.on ? _t("app.arreterImage", rec.frames.length, rec.frames.length > 1 ? "s" : "") : rec.file ? _t("app.envoyerLeFichier") : _t("app.enregistrer2");
}
/** Minimal .zip (stored, no compression: JPEG pictures are already compressed). */
const CRC_T = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function crc32(u8) { let c = 0xffffffff; for (let i = 0; i < u8.length; i++) c = CRC_T[(c ^ u8[i]) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
async function makeZip(entries) {
  const enc = new TextEncoder(), parts = [], central = []; let off = 0;
  for (const { name, data } of entries) {
    const u8 = data instanceof Blob ? new Uint8Array(await data.arrayBuffer()) : enc.encode(data), nm = enc.encode(name), crc = crc32(u8);
    const h = new DataView(new ArrayBuffer(30));
    h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(6, 0x800, true); h.setUint32(14, crc, true);
    h.setUint32(18, u8.length, true); h.setUint32(22, u8.length, true); h.setUint16(26, nm.length, true);
    parts.push(h, nm, u8);
    const c = new DataView(new ArrayBuffer(46));
    c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint16(8, 0x800, true); c.setUint32(16, crc, true);
    c.setUint32(20, u8.length, true); c.setUint32(24, u8.length, true); c.setUint16(28, nm.length, true); c.setUint32(42, off, true);
    central.push(c, nm);
    off += 30 + nm.length + u8.length;
  }
  const size = central.reduce((a, p) => a + p.byteLength, 0), e = new DataView(new ArrayBuffer(22));
  e.setUint32(0, 0x06054b50, true); e.setUint16(8, entries.length, true); e.setUint16(10, entries.length, true); e.setUint32(12, size, true); e.setUint32(16, off, true);
  return new Blob([...parts, ...central, e], { type: "application/zip" });
}
$("debugRec").addEventListener("click", async () => {
  if (rec.file) { // second tap: send it (the share sheet must open straight from a tap on iPhone)
    const f = rec.file;
    try {
      if (isPhone && navigator.canShare?.({ files: [f] })) { await navigator.share({ files: [f], title: f.name }); }
      else { const a = document.createElement("a"); a.href = URL.createObjectURL(f); a.download = f.name; document.body.append(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 2000); toast(_t("app.fichierTelecharge", f.name)); }
    } catch (e) { if (e?.name === "AbortError") return; console.warn(e); toast(_t("app.envoiImpossibleReessaie")); return; }
    rec.file = null; recButton(); return;
  }
  if (!rec.on) { Object.assign(rec, { on: true, frames: [], n: 0, t0: performance.now(), snap: null }); recButton(); toast(_t("app.enregistrementLancePresenteLaCarte")); return; }
  rec.on = false;
  const frames = rec.frames; rec.frames = [];
  if (!frames.length) { recButton(); toast(_t("app.aucuneImageEnregistreeLanceLe")); return; }
  const d = new Date(), p2 = (v) => String(v).padStart(2, "0");
  const stamp = `${d.getFullYear()}${p2(d.getMonth() + 1)}${p2(d.getDate())}-${p2(d.getHours())}${p2(d.getMinutes())}`;
  const info = { app: APP_VERSION, device: navigator.userAgent, date: d.toISOString(), game, frames: frames.map((f) => f.meta) };
  const num = (f) => String(f.meta.i).padStart(3, "0");
  const zip = await makeZip([{ name: "session.json", data: JSON.stringify(info, null, 1) }, ...frames.flatMap((f) => f.meta.kind === "visual"
    ? [{ name: `frames/${num(f)}-frame.jpg`, data: f.blob }, ...(f.card ? [{ name: `frames/${num(f)}-card.jpg`, data: f.card }] : [])]
    : [{ name: `frames/${num(f)}.jpg`, data: f.blob }])]);
  rec.file = new File([zip], `diagnostic-${game}-${stamp}.zip`, { type: "application/zip" });
  recButton(); toast(_t("app.imagesEnregistreesMoAppuieSur", frames.length, Math.max(1, Math.round(zip.size / 1e6))));
});
/* ----- replay (computer, from the console): a recorded artwork-scanner session, frame by frame, through the
   current scanner. `base` = URL of the unzipped recording folder (session.json + frames/). Each frame is rebuilt
   at camera size: the 1280 px frame enlarged, with the full-resolution card pasted back where it was. ----- */
async function replayVisualSession(base, { log = true, gpu = false, opt = "" } = {}) {
  const info = await (await fetch(base + "session.json")).json();
  if (info.game && info.game !== "ygo") await ensureGame(info.game);   // simulated sessions of the artwork-only games
  const frames = info.frames.filter((f) => f.kind === "visual");
  const { createVisualScanner } = await import(`./visual-scan.js?replay=${Date.now()}`);
  let ready = false, failed = null, gpuDone = !gpu;   // gpu: wait for the WebGPU engine before replaying
  const scanner = createVisualScanner(readCodeArea, (t, d) => {
    if (t === "visual-ready") ready = true; if (t === "visual-error") failed = d;
    if (t === "visual-gpu-ready" || t === "visual-gpu-failed") { gpuDone = true; if (log) console.log(t, d); }
  }, ART_GAMES[info.game] ? { game: info.game, prints: dataFor(info.game).prints, cards: dataFor(info.game).cards, gpu, minScore: ART_GAMES[info.game].minScore, opt }
    : { prints: DATA.prints, cards: DATA.cards, readStrip: visualStrip, opt });
  while ((!ready || !gpuDone) && !failed) await sleep(100);
  if (failed) throw new Error("scanner: " + JSON.stringify(failed));
  const load = (src) => new Promise((ok) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => ok(null); i.src = src; });
  const keep = cam, rows = [];
  try {
    for (const f of frames) {
      const n = String(f.i).padStart(3, "0"), [W, H] = f.video;
      const [frame, card] = await Promise.all([load(`${base}frames/${n}-frame.jpg`), f.crop ? load(`${base}frames/${n}-card.jpg`) : null]);
      if (!frame) continue;
      const c = document.createElement("canvas"); c.width = W; c.height = H;
      const g = c.getContext("2d"); g.drawImage(frame, 0, 0, W, H);
      if (card) g.drawImage(card, f.crop[0], f.crop[1], f.crop[2], f.crop[3]);
      Object.defineProperties(c, { videoWidth: { value: W }, videoHeight: { value: H }, readyState: { value: 4 } });
      cam = c;
      const t0 = performance.now(), r = await scanner.read(c), ms = Math.round(performance.now() - t0);
      rows.push({ i: f.i, at: f.at, phone: { card: f.card, best: f.best, code: f.confirmed, ms: f.times?.total },
        now: { card: (dataFor(info.game) || DATA).cards[r.card]?.[0] ?? null, sure: r.sure, handled: r.handled, truth: f.truthName, best: r.best != null ? +r.best.toFixed(3) : null, code: r.confirmed || null, ms,
          pose: r.times?.pose, embed: r.times?.embed, engine: scanner.engine } });
    }
  } finally { cam = keep; scanner.stop(); }
  const codes = (k) => rows.filter((r) => r[k].code).length;
  const summary = { frames: rows.length, codesPhone: codes("phone"), codesNow: codes("now"),
    cardsNow: [...new Set(rows.map((r) => r.now.code).filter(Boolean))], cardsPhone: [...new Set(rows.map((r) => r.phone.code).filter(Boolean))] };
  if (log) console.table(rows.map((r) => ({ i: r.i, at: r.at, phoneCard: r.phone.card, phoneCode: r.phone.code, nowCard: r.now.card, nowCode: r.now.code, nowBest: r.now.best })));
  return { summary, rows };
}
/* ----- replay (computer, from the console): run a recorded frame through the scanner again ----- */
let replaying = null;
async function replayFrame(img, meta, passes = 4) {
  const c = document.createElement("canvas"); c.width = img.naturalWidth || img.width; c.height = img.naturalHeight || img.height;
  c.getContext("2d").drawImage(img, 0, 0);
  Object.defineProperty(c, "videoWidth", { value: c.width }); Object.defineProperty(c, "videoHeight", { value: c.height });
  const keep = { game, scanning, cam };
  const out = [];
  try {
    if (meta.game && meta.game !== game) await setGameForReplay(meta.game);
    cam = c; scanning = true;
    for (let k = 0; k < passes; k++) {
      replaying = { r: { x: meta.r[0], y: meta.r[1], w: meta.r[2], h: meta.r[3] }, res: null };
      changed = true; reads = []; last = null;
      const t0 = performance.now(); await scanFrame();
      const res = replaying.res;
      out.push({ ms: Math.round(performance.now() - t0), lines: res ? res.lines.map((l) => l.text) : [], matches: res ? res.matches.map((m) => (m.unsure ? "?" : m.exact ? "" : "~") + m.code) : [] });
    }
  } finally { replaying = null; cam = keep.cam; scanning = keep.scanning; if (game !== keep.game) await setGameForReplay(keep.game); }
  return out;
}
async function setGameForReplay(g) { document.querySelector(`#gameMode [data-game="${g}"]`)?.click(); if (GAMES[g]?.file) await ensureGame(g); }
/** Restart a one-shot CSS animation on an element. */
function bump(el, cls = "bump") { if (!el) return; el.classList.remove(cls); void el.offsetWidth; el.classList.add(cls); }
/** Visual feedback when a card is added: green frame, a ticket flying to the list, counter pop. */
/** A "pépite": a card whose Cardmarket price reaches the threshold set in Réglages. */
function gemPrice(it) {
  const p = cmPrice(it.cm), t = Number(settings.gem) || 0;
  return t > 0 && p && p.hi >= t ? p : null;
}
/** "De 3,00 € · 1 jour 5,24 €" in the bubble shown when a card is added. */
function flyPrices(it) {
  const p = cmPrice(it.cm), low = cmLow(it.cm);
  const parts = [low != null ? `<b>${_t("app.prixDe")}</b> ${esc(eur(low))}` : "", p ? `<b>${_t("app.unJour")}</b> ${esc(p.lo === p.hi ? eur(p.lo) : `${num(p.lo)}–${num(p.hi)} €`)}` : ""].filter(Boolean);
  return parts.length ? `<span class="fly-prices">${parts.join(" · ")}</span>` : "";
}
function celebrate(it) {
  bump($("guide"), "hit");
  const gem = gemPrice(it);
  const fly = document.createElement("div");
  fly.className = gem ? "fly gem" : "fly";
  fly.innerHTML = gem
    ? `<span class="gem-title">${ico("gem")} ${esc(settings.gemMsg || _t("app.pepite2"))}</span><span>${esc(cardName(it))}</span><span class="gem-price">${gem.lo === gem.hi ? esc(eur(gem.lo)) : _t("app.jusqu", esc(eur(gem.hi)))}</span>${cmLow(it.cm) != null ? `<span class="fly-prices">${_t("app.de1Jour", esc(eur(cmLow(it.cm))), esc(gem.lo === gem.hi ? eur(gem.lo) : `${num(gem.lo)}–${num(gem.hi)} €`))}</span>` : ""}`
    : `<span class="code">${esc(it.code)}</span><span>${esc(cardName(it))}</span>${flyPrices(it)}`;
  const st = stockOf(it);
  if (st) fly.innerHTML += `<span class="fly-stock">${_t("app.dejaEnStock2", st.n)}</span>`;
  $("stage").append(fly);
  if (gem) { const burst = document.createElement("div"); burst.className = "burst"; $("stage").append(burst); setTimeout(() => burst.remove(), 1600); }
  fly.addEventListener("animationend", () => fly.remove());
  setTimeout(() => fly.remove(), gem ? 2600 : 1500);
  bump($("tabCount")); bump($("sessionCount"));
  gem ? chime() : beep();
}
/** Son de la pépite, choisi dans Réglages : carillon (trois notes montantes), pièces, fanfare, ou un son à soi
    (enregistré au micro ou importé, gardé dans IndexedDB sous « gem-sound »). */
let gemBuf = null, gemBufFor = null;
async function gemBuffer() {
  if (!audioCtx) return null;
  const blob = await idb.get("gem-sound").catch(() => null); if (!blob) return null;
  if (gemBufFor === blob.size + ":" + blob.type && gemBuf) return gemBuf;
  try { gemBuf = await audioCtx.decodeAudioData(await blob.arrayBuffer()); gemBufFor = blob.size + ":" + blob.type; } catch (e) { console.warn(e); gemBuf = null; }
  return gemBuf;
}
function tones(list, type) {
  list.forEach(([f, at, len, vol = 0.3]) => {
    const o = audioCtx.createOscillator(), g = audioCtx.createGain(), t = audioCtx.currentTime + at;
    o.type = type; o.frequency.value = f;
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol, t + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, t + len);
    o.connect(g).connect(audioCtx.destination); o.start(t); o.stop(t + len + 0.01);
  });
}
async function chime(force = false) {
  if ((!settings.sound && !force) || !audioCtx) return;
  const kind = settings.gemSound || "chime";
  try {
    if (kind === "custom") {
      const buf = await gemBuffer();
      if (buf) { const src = audioCtx.createBufferSource(); src.buffer = buf; src.connect(audioCtx.destination); src.start(); return; }
    }
    if (kind === "coins") { tones([[988, 0, 0.08, 0.25], [1319, 0.08, 0.4, 0.25], [988, 0.3, 0.08, 0.2], [1319, 0.38, 0.45, 0.2]], "square"); return; }
    if (kind === "fanfare") { tones([[523, 0, 0.14], [659, 0.12, 0.14], [784, 0.24, 0.14], [1047, 0.36, 0.6, 0.35]], "sawtooth"); return; }
  } catch {}
  try {
    [988, 1319, 1976].forEach((f, i) => {
      const o = audioCtx.createOscillator(), g = audioCtx.createGain(), t = audioCtx.currentTime + i * 0.09;
      o.type = "triangle"; o.frequency.value = f;
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.3, t + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.35);
      o.connect(g).connect(audioCtx.destination); o.start(t); o.stop(t + 0.36);
    });
  } catch {}
}
function beep() {
  if (!settings.sound || !audioCtx) return;
  try {
    const o = audioCtx.createOscillator(), g = audioCtx.createGain();
    o.frequency.value = 1320; g.gain.setValueAtTime(0.0001, audioCtx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.25, audioCtx.currentTime + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, audioCtx.currentTime + 0.12);
    o.connect(g).connect(audioCtx.destination); o.start(); o.stop(audioCtx.currentTime + 0.13);
  } catch {}
}
/** " · 2,17 €" after the name of a card just added (shown on the camera, the card panel being lower on the page). */
const addedPrice = (it) => {
  const p = cmPrice(it.cm), low = cmLow(it.cm);
  return (low != null ? ` · ${_t("app.prixDe")} ${esc(eur(low))}` : "") + (p ? ` · ${_t("app.unJour")} ${esc(p.lo === p.hi ? eur(p.lo) : `${num(p.lo)}–${num(p.hi)} €`)}` : "");
};
function setStatus(html) { $("status").innerHTML = html; }

/* ================= photo scanning ================= */
async function scanPhoto(file) {
  if (!DATA) { toast(_t("app.laBaseDeCartesCharge2")); return; }
  setStatus(_t("app.analyseDeLaPhoto"));
  try {
    const bmp = await createImageBitmap(file);
    const found = [];
    for (const rot of [0, 90, 270]) {
      const src = rotate(bmp, rot);
      const res = await readCodes(src, { maxLines: 40 });
      for (const m of res.matches) if (!m.unsure && !found.some((f) => f.key === m.key)) found.push(m);
      if (found.length) break;
    }
    if (!found.length) { setStatus(_t("app.aucunCodeLuSurCette")); toast(_t("app.aucunCodeTrouve")); return; }
    for (const m of found) commit(makeItem(m), "photo");
    setStatus(_t("app.carteAjouteeDepuisLaPhoto", found.length, found.length > 1 ? "s" : "", found.length > 1 ? "s" : ""));
  } catch (e) { console.warn(e); setStatus(_t("app.cettePhotoPasPuEtre2")); }
}
function rotate(bmp, deg) {
  const scale = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
  const w = Math.round(bmp.width * scale), h = Math.round(bmp.height * scale);
  const c = document.createElement("canvas"); const g = c.getContext("2d");
  if (deg % 180) { c.width = h; c.height = w; } else { c.width = w; c.height = h; }
  g.translate(c.width / 2, c.height / 2); g.rotate(deg * Math.PI / 180); g.drawImage(bmp, -w / 2, -h / 2, w, h);
  return c;
}

/* ================= binder page (Yu-Gi-Oh): a photo of a whole page of cards ================= */
/** Cards of a binder page: the cards are lighter than the black pockets. Returns rectangles (source pixels), in reading order. */
function binderCards(src) {
  const c = grab(src, 0, 0, src.width, src.height, 360), W = c.width, H = c.height, f = src.width / W;
  const d = c.getContext("2d", { willReadFrequently: true }).getImageData(0, 0, W, H).data, n = W * H, L = new Uint8Array(n), hist = new Uint32Array(256);
  for (let i = 0, j = 0; j < n; i += 4, j++) { L[j] = (d[i] * 77 + d[i + 1] * 150 + d[i + 2] * 29) >> 8; hist[L[j]]++; }
  // Otsu threshold between the dark pockets/fabric and the cards
  let sum = 0; for (let i = 0; i < 256; i++) sum += i * hist[i];
  let wB = 0, sB = 0, best = 0, thr = 80;
  for (let t = 0; t < 256; t++) {
    wB += hist[t]; if (!wB || wB === n) continue; sB += t * hist[t];
    const mB = sB / wB, mF = (sum - sB) / (n - wB), v = wB * (n - wB) * (mB - mF) ** 2;
    if (v > best) { best = v; thr = t; }
  }
  // mask in blocks of 4×4 pixels (the average of a block ignores the fabric's grain)
  const B = 4, bw = Math.floor(W / B), bh = Math.floor(H / B), M = new Uint8Array(bw * bh);
  for (let by = 0; by < bh; by++) for (let bx = 0; bx < bw; bx++) {
    let a = 0; for (let y = 0; y < B; y++) for (let x = 0; x < B; x++) a += L[(by * B + y) * W + bx * B + x];
    M[by * bw + bx] = a / (B * B) > thr * 0.9 ? 1 : 0;
  }
  // runs of a profile above `lim` (a fraction of its maximum), at least `min` long
  const runs = (p, lim, min) => {
    const mx = Math.max(...p), out = []; let s = -1;
    for (let i = 0; i <= p.length; i++) {
      const on = i < p.length && p[i] > mx * lim;
      if (on && s < 0) s = i; else if (!on && s >= 0) { if (i - s >= min) out.push([s, i]); s = -1; }
    }
    return out;
  };
  const rowP = new Array(bh).fill(0); for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) rowP[y] += M[y * bw + x];
  const out = [];
  for (const [y0, y1] of runs(rowP, 0.3, Math.max(4, bh * 0.1))) {
    const colP = new Array(bw).fill(0); for (let x = 0; x < bw; x++) for (let y = y0; y < y1; y++) colP[x] += M[y * bw + x];
    for (const [x0, x1] of runs(colP, 0.2, Math.max(3, bw * 0.08))) {
      // tighten on the rows really filled in this column band
      let ya = y1, yb = y0; for (let y = y0; y < y1; y++) { let s = 0; for (let x = x0; x < x1; x++) s += M[y * bw + x]; if (s > (x1 - x0) * 0.12) { if (y < ya) ya = y; if (y >= yb) yb = y + 1; } }
      if (yb - ya < 4) continue;
      out.push({ x: x0 * B * f, y: ya * B * f, w: (x1 - x0) * B * f, h: (yb - ya) * B * f });
    }
  }
  return out.slice(0, 24);
}
/** Reads one card of the page (the camera source `cam` is the page): set code, else passcode, plus the 1st Edition mention. */
async function binderReadCard(r) {
  const tryRes = (res) => res?.matches.find((x) => !x.unsure) || null;
  let m = null, unsure = null, where = null; const texts = [];
  const take = (res, ctx) => { if (!res) return; for (const l of res.lines || []) texts.push(l.text || ""); unsure = unsure || res.matches.find((x) => x.unsure) || null; if (!m && (m = tryRes(res))) where = ctx; };
  const strip = await readCodeStrip(r);
  take(strip, strip && { oy: strip.oy, k: strip.k, res: strip });
  if (!m) {
    const zx = Math.max(0, r.x + r.w * LOWER.x), zy = Math.max(0, r.y + r.h * LOWER.y);
    const zw = Math.min(cam.videoWidth - zx, r.w * LOWER.w), zh = Math.min(cam.videoHeight - zy, r.h * LOWER.h);
    const zone = grab(cam, zx, zy, zw, zh, 1280), k = zone.height / zh, textH = r.h * 0.017 * k;
    const prefer = (b) => {
      const cy = (b.y + b.h / 2) / zone.height, cx = (b.x + b.w / 2) / zone.width, wide = b.w / zone.width > 0.5 ? 0.6 : 0;
      return Math.min(Math.abs(cy - 0.3) + (b.x + b.w > zone.width * 0.7 ? 0 : 0.4), Math.max(0, 0.6 - cy) + (cx < 0.45 ? 0 : 0.5)) + wide;
    };
    const res = await readCodes(zone, { textH, prefer, maxLines: 6 });
    take(res, { oy: zy, k, res });
  }
  if (!m) take(await readBottomLeft(r), null);
  if (!m) { // plan B: the passcode names the card, a piece of the set code tells the print
    const pc = passcodeIn(texts); if (pc != null) { const f = byPasscode(pc, texts, true); if (f) m = f; }
  }
  // The title tells whether the code was read right: a code that is not an exact read, or deduced from the
  // passcode, is checked against the card named at the top (a digit mistaken for another gives another card).
  let nameCard = null, doubt = false;
  const title = !m || m.exact ? null : binderGuessName(await binderReadName(r));
  if (m && !m.exact) {
    const cards = candidatesFor(m.key).map((c) => c.card);
    if (title && !title.alts.some((a) => cards.includes(a.i))) { unsure = null; m = null; nameCard = title; }   // another card: trust the title
    else if (!title) doubt = true;                                                         // cannot confirm
    else if (m.plan === "passcode") doubt = true;                                          // right card, print deduced
  }
  // no usable code: the title names the card, then any piece of the code read (e.g. "…R007") picks the print
  if (!m && !unsure && !nameCard) nameCard = binderGuessName(await binderReadName(r));
  // (line by line, in reading order: the first lines are the code line itself, a later noisy reading may give another number)
  if (!m && nameCard) find: for (const t of texts) for (const a of nameCard.alts) { const f = byPasscode(a.i, [t], true); if (f) { if (nameCard.en) { f.region = "EN"; f.code = f.key.replace("-", "-EN"); } m = f; nameCard = null; doubt = true; break find; } }
  // still nothing: the damaged code read ("HEDAR00Z") is compared with the few codes this card really has
  if (!m && nameCard) for (const a of nameCard.alts) { const f = binderCodeByCard(a.i, texts, nameCard.en); if (f) { m = f; nameCard = null; doubt = true; break; } }
  let firstEd = false;
  if (m) {
    const line = where?.res.lines.find((l) => l.matches.some((x) => x.key === m.key));
    // "1st Edition" is on the code's own row, to its left (cards up to ~2005), or lower on the left (later cards)
    const rowY = line && where ? where.oy + line.box.y / where.k : r.y + r.h * 0.6, rowH = line && where ? line.box.h / where.k : r.h * 0.04;
    firstEd = await binderRowEdition(r, rowY, rowH);
    if (!firstEd) firstEd = (await readEdition(r, line && where ? where.oy + (line.box.y + line.box.h) / where.k : r.y + r.h * 0.76)).ed === true;
  }
  return { m, unsure, firstEd, nameCard, doubt };
}
/** Among the codes of card `idx`, the one closest to a damaged reading, if it clearly stands out. */
function binderCodeByCard(idx, texts, en) {
  const keys = keysOfCard(idx); if (!keys.length) return null;
  const reg = en ? "EN" : REGION_OF[settings.lang] || "FR";
  const us = texts.map((t) => String(t).toUpperCase().replace(/[^A-Z0-9]/g, "")).filter((u) => u.length >= 5 && u.length <= 12 && !/\d{6}/.test(u));
  const cand = keys.map((k) => {
    const [p, n] = k.split("-"), s = p + reg + n;
    return { k, p, n, sim: Math.max(0, ...us.map((u) => 1 - editDist(u, s) / Math.max(u.length, s.length))) };
  }).sort((a, b) => b.sim - a.sim);
  if (cand[0].sim < 0.5 || (cand.length > 1 && cand[0].sim - cand[1].sim < 0.15)) return null;
  return { key: cand[0].k, code: `${cand[0].p}-${reg}${cand[0].n}`, region: reg, unsure: false, exact: false, plan: "passcode" };
}
/** "1st Edition" printed on the same row as the set code, at its left. */
async function binderRowEdition(r, y, h) {
  try {
    const x0 = Math.max(0, r.x - r.w * 0.03), w = Math.min(cam.videoWidth - x0, r.w * 0.62);
    const y0 = Math.max(0, y - h * 0.9), hh = Math.min(cam.videoHeight - y0, h * 2.8);
    if (w < 20 || hh < 8) return false;
    const strip = grab(cam, x0, y0, w, hh, 1280);
    for (const b of (await detectText(strip)).filter((q) => q.w > q.h * 1.8 && q.x < strip.width * 0.6).slice(0, 3)) if (isEditionText(await recognize(strip, b))) return true;
  } catch (e) { console.warn(e); }
  return false;
}
/** Title lines of a card (top strip): the widest detected lines. */
async function binderReadName(r) {
  try {
    const strip = grab(cam, r.x + r.w * 0.03, r.y + r.h * 0.015, r.w * 0.94, r.h * 0.14, 1280);
    const boxes = (await detectText(strip)).filter((b) => b.w > b.h * 2).sort((a, b) => b.w - a.w).slice(0, 2);
    const out = []; for (const b of boxes) out.push(await recognize(strip, b));
    return out;
  } catch (e) { console.warn(e); return []; }
}
const editDist = (a, b) => {
  let p = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const q = [i];
    for (let j = 1; j <= b.length; j++) q[j] = Math.min(p[j] + 1, q[j - 1] + 1, p[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    p = q;
  }
  return p[b.length];
};
/** Closest card name to the read title lines (≥ 70 % alike), or null. */
function binderGuessName(texts) {
  buildNameIndex();
  let best = null; const all = [];
  for (const t of texts) {
    const f = fold(t); if (f.length < 4) continue;
    for (const n of nameIdx) for (const [nm, en] of [[n.fr, false], [n.en, true]]) {
      if (!nm || Math.abs(nm.length - f.length) > Math.max(3, f.length * 0.35)) continue;
      const sim = 1 - editDist(f, nm) / Math.max(f.length, nm.length);
      if (sim < 0.7) continue;
      all.push({ i: n.i, sim });
      if (!best || sim > best.sim) best = { i: n.i, sim, en: en && n.fr !== n.en, read: t };
    }
  }
  if (!best) return null;
  // close rivals (a digit apart, "LV1" / "LV5"): the code tells which one
  const seen = new Set(); best.alts = all.filter((a) => a.sim >= best.sim - 0.05).sort((a, b) => b.sim - a.sim).filter((a) => !seen.has(a.i) && seen.add(a.i)).slice(0, 8);
  return best;
}
const binder = { rows: [], busy: false };
const BINDER_LAYOUTS = { "3x3": [3, 3], "3x2": [3, 2], "3x1": [3, 1], "4x3": [4, 3], "2x2": [2, 2], "2x1": [2, 1] };
const BINDER_CELL = 0.74; // width / height of one pocket (a card is 0.686, plus the gap)
/** Cards of a picture framed on the page: equal cells, the card centred in each. */
function binderGridRects(src, cols, rows) {
  const cw = src.width / cols, ch = src.height / rows, out = [];
  const h = Math.min(ch * 0.97, (cw * 0.97) / 0.686), w = h * 0.686;
  for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) out.push({ x: i * cw + (cw - w) / 2, y: j * ch + (ch - h) / 2, w, h });
  return out;
}
/** Found rectangles look like cards of one page: card proportions, all about the same size. */
function binderRectsOk(rects) {
  if (rects.length < 2) return false;
  const med = (a) => a.slice().sort((x, y) => x - y)[a.length >> 1], mw = med(rects.map((r) => r.w)), mh = med(rects.map((r) => r.h));
  return rects.every((r) => r.w / r.h > 0.55 && r.w / r.h < 0.85 && Math.abs(r.w - mw) < mw * 0.2 && Math.abs(r.h - mh) < mh * 0.2);
}
/** Where the video is drawn in its element (object-fit: contain) and the guide rectangle, in screen pixels. */
function binderGeometry() {
  const v = $("binderVideo"), r = v.getBoundingClientRect(), [cols, rows] = BINDER_LAYOUTS[settings.binderLayout] || BINDER_LAYOUTS["3x3"];
  // vidéo en plein écran (object-fit: cover) : la grille tient dans la partie visible, entre le texte du haut et le déclencheur
  const vw = v.videoWidth || 1, vh = v.videoHeight || 1, sc = Math.max(r.width / vw, r.height / vh);
  const dw = vw * sc, dh = vh * sc, dx = r.left + (r.width - dw) / 2, dy = r.top + (r.height - dh) / 2;
  const top = r.top + Math.min(90, r.height * 0.12), bottom = r.bottom - Math.min(130, r.height * 0.17);
  const aspect = (cols * BINDER_CELL) / rows, maxW = r.width * 0.94, maxH = (bottom - top) * 0.96;
  const gw = Math.min(maxW, maxH * aspect), gh = gw / aspect;
  return { sc, dx, dy, gx: r.left + (r.width - gw) / 2, gy: top + (bottom - top - gh) / 2, gw, gh, cols, rows };
}
function drawBinderGuide() {
  const g = binderGeometry(), el = $("binderGuide");
  el.style.left = g.gx + "px"; el.style.top = g.gy + "px"; el.style.width = g.gw + "px"; el.style.height = g.gh + "px";
  el.innerHTML = "";
  for (let i = 1; i < g.cols; i++) el.insertAdjacentHTML("beforeend", `<i class="v" style="left:${(i * 100) / g.cols}%"></i>`);
  for (let j = 1; j < g.rows; j++) el.insertAdjacentHTML("beforeend", `<i class="h" style="top:${(j * 100) / g.rows}%"></i>`);
}
function setBinderLayout(v) {
  if (!BINDER_LAYOUTS[v]) v = "3x3";
  settings.binderLayout = v; store.set("cs-settings", settings);
  $("binderLayout").value = v; $("binderLayout2").value = v;
  if (!$("binderCam").hidden) drawBinderGuide();
}
$("binderLayout").addEventListener("change", (e) => setBinderLayout(e.target.value));
$("binderLayout2").addEventListener("change", (e) => setBinderLayout(e.target.value));
window.addEventListener("resize", () => { if (!$("binderCam").hidden) drawBinderGuide(); });
setBinderLayout(settings.binderLayout);
/** Prints of a card (all sets), sorted by set. */
const binderPrints = (i) => { buildNameIndex(); return (cardPrints.get(i) || []).slice().sort((a, b) => a.set.localeCompare(b.set, "fr")); };
const binderOpen = (on) => { $("binderSheet").hidden = !on; if (!on) resumeScanCam(); };
function binderRender(progress) {
  const body = $("binderBody"), read = binder.rows.filter((x) => x.item).length, add = $("binderAdd");
  const head = progress != null
    ? `<div class="b-prog"><i style="width:${Math.round(progress * 100)}%"></i></div><p class="muted small">${_t("app.lectureDesCartesReconnueSur", read, read > 1 ? "s" : "", binder.rows.length)}</p>`
    : `<p class="muted small">${_t("app.carteDetecteeReconnueVerifieCorrige", binder.rows.length, binder.rows.length > 1 ? "s" : "", binder.rows.length > 1 ? "s" : "", read, read > 1 ? "s" : "")}</p>`;
  body.innerHTML = head + binder.rows.map((x, i) => {
    const it = x.item, img = `<img src="${x.thumb}" alt="">`;
    if (!it && x.nameCard) {
      const [en, fr] = DATA.cards[x.nameCard.i], reg = x.nameCard.en ? "EN" : REGION_OF[settings.lang] || "FR";
      const prints = binderPrints(x.nameCard.i);
      return `<div class="b-row bad" data-i="${i}">${img}<div class="b-info"><strong>${esc((x.nameCard.en ? en : fr) || en)}</strong><span class="muted small">${_t("app.codeIllisibleNomReconnuChoisis")}</span><select class="b-ver"><option value="">${_t("app.version2")}</option>${prints.map((p, j) => `<option value="${j}">${esc(p.key.replace("-", "-" + reg))} · ${esc(p.set)} · ${esc(p.rarity)}</option>`).join("")}</select><input type="text" class="b-code" placeholder="${_t("app.ouSaisisLeCode")}" autocapitalize="characters" autocomplete="off"></div></div>`;
    }
    if (!it) return `<div class="b-row bad" data-i="${i}">${img}<div class="b-info">${_t("app.codeNonLu2")}<input type="text" class="b-code" placeholder="${_t("app.saisisLeCodeExLon")}" autocapitalize="characters" autocomplete="off"></div></div>`;
    const rars = [...new Map(it.cands.map((c, j) => [c.rarity, j])).entries()];
    const sel = it.cands.length > 1 ? `<select class="b-rar" aria-label="${_t("app.rarete")}"><option value="">${_t("app.rarete3")}</option>${rars.map(([r, j]) => `<option value="${j}"${it.rarity === r ? " selected" : ""}>${esc(r)}</option>`).join("")}</select>` : `<span class="muted small">${esc(it.rarity || "")}</span>`;
    return `<div class="b-row${x.unsure ? " bad" : ""}" data-i="${i}"><input type="checkbox" class="b-on" ${x.on ? "checked" : ""} aria-label="${_t("app.ajouter")}"> ${img}<div class="b-info"><strong>${esc(cardName(it))}</strong><span class="code small">${esc(it.code)}${x.unsure ? _t("app.verifier2") : ""}</span>${sel}<label class="small"><input type="checkbox" class="b-ed" ${it.firstEd ? "checked" : ""}> ${_t("app.1reEdition")}</label></div></div>`;
  }).join("");
  const n = binder.rows.filter((x) => x.item && x.on).length;
  add.hidden = progress != null; add.disabled = !n; add.textContent = n ? _t("app.ajouterCarte", n, n > 1 ? "s" : "") : _t("app.rienAjouter");
}
async function scanBinderPages(files) {
  if (binder.busy || !files.length) return;
  if (!DATA) { toast(_t("app.laBaseDeCartesCharge2")); return; }
  if (scanning) pauseScan();
  binder.busy = true; binder.rows = []; binderOpen(true); binderRender(0);
  const keep = cam;
  try {
    for (const item of files) {
      const file = item.canvas || item;
      // an <img> applies the photo's rotation (EXIF) in every browser; createImageBitmap does not always in Safari
      let bmp = file, url = null;
      if (!(file instanceof HTMLCanvasElement)) {
        url = URL.createObjectURL(file); bmp = new Image(); bmp.src = url;
        try { await bmp.decode(); } catch { bmp = await createImageBitmap(file); }
      }
      const bw = bmp.naturalWidth || bmp.width, bh = bmp.naturalHeight || bmp.height, s = Math.min(1, 4000 / Math.max(bw, bh));
      let src = document.createElement("canvas"); src.width = Math.round(bw * s); src.height = Math.round(bh * s);
      src.getContext("2d").drawImage(bmp, 0, 0, src.width, src.height);
      // cards are found on the reduced copy (fast); the letters are read on the full-size picture (the code is tiny)
      const full = bmp, F = bw / src.width;
      for (const [k, v] of [["videoWidth", bw], ["videoHeight", bh]]) Object.defineProperty(full, k, { value: v, configurable: true });
      const [gc, gr] = item.grid || BINDER_LAYOUTS[settings.binderLayout] || BINDER_LAYOUTS["3x3"];
      // framed with the guide: the page fills the picture, cut it in equal cells. Imported photo: try to find the cards, else cut in cells too.
      let rects = item.grid ? binderGridRects(src, gc, gr) : binderCards(src);
      if (!item.grid && (rects.length !== gc * gr || !binderRectsOk(rects))) rects = binderGridRects(src, gc, gr);
      if (!rects.length) { toast(_t("app.aucuneCarteRepereeSurCette")); continue; }
      cam = full;
      const base = binder.rows.length;
      rects.forEach((r) => binder.rows.push({ r, thumb: grab(src, r.x, r.y, r.w, r.h, 140).toDataURL("image/jpeg", 0.7), item: null, on: true }));
      for (let i = 0; i < rects.length; i++) {
        binderRender((i / rects.length));
        const r0 = rects[i], R = { x: r0.x * F, y: r0.y * F, w: r0.w * F, h: r0.h * F };
        let got = await binderReadCard(R);
        if (!got.m && !got.unsure && !got.nameCard) { // not found: look again on a slightly larger area (the cell may be a bit off)
          const e = 0.08; got = await binderReadCard({ x: Math.max(0, R.x - R.w * e), y: Math.max(0, R.y - R.h * e), w: Math.min(bw, R.w * (1 + 2 * e)), h: Math.min(bh, R.h * (1 + 2 * e)) });
        }
        const { m, unsure, firstEd, nameCard, doubt } = got;
        const row = binder.rows[base + i], pick = m || unsure;
        if (pick) { row.item = makeItem(pick, { firstEd }); row.unsure = !m || !!doubt; row.on = !!m && !doubt; }
        else if (nameCard) { row.nameCard = nameCard; row.on = false; }
      }
      if (url) URL.revokeObjectURL(url);
    }
  } catch (e) { console.warn(e); toast(_t("app.cettePhotoPasPuEtre")); }
  finally { cam = keep; binder.busy = false; }
  if (!binder.rows.length) { binderOpen(false); return; }
  binderRender();
}
/* ----- binder page camera: a dedicated full-screen camera asking for the highest resolution (like the scanner's 4K stream) ----- */
let binderStream = null;
function closeBinderCam(resume = true) {
  binderStream?.getTracks().forEach((t) => t.stop()); binderStream = null;
  $("binderVideo").srcObject = null; $("binderCam").hidden = true;
  if (resume) resumeScanCam();
}
/** Retour sur le Scanner après la caméra classeur ou ses résultats : la caméra du scan repart. */
function resumeScanCam() {
  if (view === "scan" && $("binderCam").hidden && $("binderSheet").hidden && !scanning && !starting) startCamera();
}
async function openBinderCam() {
  if (!DATA) { toast(_t("app.laBaseDeCartesCharge2")); return; }
  if (binder.busy) return;
  if (scanning || stream) stopCamera(true); // one camera at a time
  $("binderCam").hidden = false; $("binderCamInfo").textContent = _t("app.ouvertureDeLaCamera");
  try {
    // résolution choisie en haut de la caméra classeur (« max » = la plus haute que le téléphone accepte)
    const [rw, rh] = (BINDER_RES.find((x) => x.join("x") === settings.binderRes) || [4032, 3024]);
    binderStream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: "environment" }, width: { ideal: rw }, height: { ideal: rh } } });
    const v = $("binderVideo"); v.srcObject = binderStream; await v.play();
    const tr = binderStream.getVideoTracks()[0];
    fillBinderRes(tr);
    try { if (tr.getCapabilities?.().focusMode?.includes("continuous")) await tr.applyConstraints({ advanced: [{ focusMode: "continuous" }] }); } catch {}
    await waitForVideo(v);
    drawBinderGuide();
    $("binderCamInfo").textContent = _t("app.aligneLesCartesSurLa", v.videoWidth, v.videoHeight);
  } catch (e) {
    console.warn(e); closeBinderCam();
    toast(e && e.name === "NotAllowedError" ? _t("app.accesLaCameraRefuseReglages") : _t("app.laCameraNeRepondPas2"));
  }
}
/* Résolutions proposées pour la photo d'une page (4:3, du plus fin au plus léger) ; seules celles que le téléphone
   annonce (getCapabilities) sont gardées, sinon toutes sont proposées et le téléphone prend la plus proche. */
const BINDER_RES = [[4032, 3024], [3264, 2448], [2592, 1944], [2048, 1536], [1600, 1200]];
function fillBinderRes(tr) {
  let max = 0; try { max = tr.getCapabilities?.().width?.max || 0; } catch {}
  const list = BINDER_RES.filter(([w]) => !max || w <= max), cur = settings.binderRes || "max";
  $("binderRes").innerHTML = `<option value="max">${_t("app.resolutionMax")}</option>` + list.map(([w, h]) => `<option value="${w}x${h}">${_t("app.mpx", Math.round((w * h) / 1e6), w, h)}</option>`).join("");
  $("binderRes").value = list.some((x) => x.join("x") === cur) ? cur : "max";
}
$("binderRes").addEventListener("change", (e) => {
  settings.binderRes = e.target.value; store.set("cs-settings", settings);
  closeBinderCam(false); openBinderCam();   // la nouvelle résolution demande de rouvrir la caméra
});
const waitForVideo = async (v) => { for (let i = 0; i < 40 && !v.videoWidth; i++) await sleep(50); };
$("binderCamBtn").addEventListener("click", openBinderCam);
$("binderCamClose").addEventListener("click", () => closeBinderCam());
$("binderShot").addEventListener("click", async () => {
  const v = $("binderVideo"); if (!binderStream || !v.videoWidth) return;
  // keep only what is inside the guide, at full camera resolution
  const g = binderGeometry(), sx = Math.max(0, (g.gx - g.dx) / g.sc), sy = Math.max(0, (g.gy - g.dy) / g.sc);
  const sw = Math.min(v.videoWidth - sx, g.gw / g.sc), sh = Math.min(v.videoHeight - sy, g.gh / g.sc);
  const shot = document.createElement("canvas"); shot.width = Math.round(sw); shot.height = Math.round(sh);
  shot.getContext("2d").drawImage(v, sx, sy, sw, sh, 0, 0, shot.width, shot.height);
  closeBinderCam(false); // la caméra du scan repart quand les résultats sont fermés
  scanBinderPages([{ canvas: shot, grid: [g.cols, g.rows] }]);
});
$("binderInput").addEventListener("change", (e) => { const fs = [...e.target.files]; e.target.value = ""; scanBinderPages(fs); });
$("binderClose").addEventListener("click", () => { if (!binder.busy) binderOpen(false); });
$("binderBody").addEventListener("change", (e) => {
  const row = e.target.closest("[data-i]"), x = row && binder.rows[row.dataset.i]; if (!x) return;
  if (e.target.classList.contains("b-on")) x.on = e.target.checked;
  else if (e.target.classList.contains("b-ed")) x.item.firstEd = e.target.checked;
  else if (e.target.classList.contains("b-rar")) { if (e.target.value !== "") applyCandidate(x.item, x.item.cands[+e.target.value]); }
  else if (e.target.classList.contains("b-ver")) {
    if (e.target.value === "") return;
    const nc = x.nameCard, p = binderPrints(nc.i)[+e.target.value], reg = nc.en ? "EN" : REGION_OF[settings.lang] || "FR";
    const it = makeItem({ key: p.key, code: p.key.replace("-", "-" + reg), region: reg });
    const c = it.cands.find((q) => q.rarity === p.rarity && q.card === nc.i) || it.cands.find((q) => q.rarity === p.rarity);
    if (c) applyCandidate(it, c);
    x.item = it; x.on = true; x.unsure = false; binderRender();
    return;
  }
  else if (e.target.classList.contains("b-code")) {
    const m = matchManual(e.target.value);
    if (!m || !DATA.prints[m.key]) { toast(_t("app.codeInconnu")); return; }
    x.item = makeItem(m); x.on = true; x.unsure = false; binderRender();
    return;
  }
  const n = binder.rows.filter((q) => q.item && q.on).length; $("binderAdd").disabled = !n; $("binderAdd").textContent = n ? _t("app.ajouterCarte", n, n > 1 ? "s" : "") : _t("app.rienAjouter");
});
$("binderAdd").addEventListener("click", () => {
  const list = binder.rows.filter((x) => x.item && x.on);
  for (const x of list) commit(x.item, "binder");
  binderOpen(false); binder.rows = [];
  toast(_t("app.carteAjoutee", list.length, list.length > 1 ? "s" : "", list.length > 1 ? "s" : ""));
});

/* ================= list operations ================= */
const mergeKey = (it) => [gameOf(it), it.key, it.rarity, it.lang, it.firstEd, !!it.foil, it.condition, it.comment].join("|");
const foilBtn = (it, cls = "") => !FOIL_GAMES.includes(gameOf(it)) ? "" : `<button class="chip ${cls} ${it.foil ? "on" : ""}" data-act="foil" aria-pressed="${!!it.foil}" aria-label="Foil" title="Foil">Foil</button>`;
/** Merging two lines keeps the pictures of both. */
function mergePhotos(target, source) {
  if (source.photos?.length) target.photos = [...new Set([...(target.photos || []), ...source.photos])];
}
let lastAdded = null; // {id, merged}
let commitN = 0; // number of cards added (the scan loop slows down when nothing is being found)
function commit(it, source) {
  commitN++;
  const twin = items.find((x) => mergeKey(x) === mergeKey(it));
  if (twin) { twin.qty += 1; mergePhotos(twin, it); lastAdded = { id: twin.id, merged: true }; }
  else { items.unshift(it); lastAdded = { id: it.id, merged: false }; }
  saveItems(); renderLast(); rackTick(1);
  if (source === "manual") toast(_t("app.ajoutee", (twin || it).nameFR));
  // while scanning, the rarity is chosen with the "Quelle rareté ?" buttons of the last-card panel (a
  // pop-up on top of them covered the scan buttons); manual adds still get the pop-up
  if (source === "manual") askVersion(lastAdded.id);
}
/* ----- several versions under the same code (e.g. RA05-FR070): ask which one, right when it is scanned ----- */
/** Small picture of one version (games whose database has pictures: Riftbound, One Piece). */
const candImg = (it, c) => { const g = gameOf(it), D = dataFor(g), f = D && g !== "ygo" && D.cards[c.card]?.[2], fr = f && pkFrPath(g, D.cards[c.card], it.lang), a = f && (fr ? GAMES[g].img(D.img + f) : altImgOf(g, D.cards[c.card])); return f ? `<img class="pick-img" src="${esc(GAMES[g].img(D.img + (fr || f)))}" alt="" loading="lazy" referrerpolicy="no-referrer"${a ? ` data-alt="${esc(a)}"` : ""} ${IMG_FALLBACK}>` : ""; };
const pricePlain = (p) => !p ? "—" : p.lo === p.hi ? eur(p.lo) : `${num(p.lo)}–${num(p.hi)} €`;
function askVersion(id) {
  const box = $("pick"), it = items.find((x) => x.id === id);
  if (!it || it.rarity || (it.cands || []).length < 2) { if (box.dataset.mode !== "card") box.hidden = true; return; }
  box.dataset.id = id; box.dataset.mode = "";
  // prices per version when Cardmarket tells them apart; otherwise one range for all
  const prices = it.cands.map((c) => pricePlain(cmPrice(c.cm))), same = prices.every((p) => p === prices[0]);
  box.innerHTML = `<div class="pick-card" role="dialog" aria-label="${_t("app.choisirLaVersion")}">
    <p class="pick-title">${_t("app.plusieursVersionsLaquelle")}</p>
    <p class="pick-name">${esc(cardName(it))} · <span class="code">${esc(it.code)}</span>${same && prices[0] !== "—" ? _t("app.coteSelonLaVersion", esc(prices[0])) : ""}</p>
    <div class="pick-list">${it.cands.map((c, i) => `<button type="button" class="pick-opt" data-i="${i}">${candImg(it, c)}${rarBadge(c.rarity, gameOf(it))}<span class="pick-rar">${esc(c.rarity)}</span>${same ? "" : `<span class="pick-price">${esc(prices[i])}</span>`}</button>`).join("")}</div>
    <button type="button" class="pick-later" data-later="1">${_t("app.choisirPlusTard")}</button></div>`;
  box.hidden = false;
}
$("pick").addEventListener("click", (e) => {
  const box = $("pick"), b = e.target.closest("button"); if (!b) return;
  if (box.dataset.mode === "card") { // "Quelle carte ?" from the artwork scanner
    box.hidden = true; box.dataset.mode = "";
    if (b.dataset.card) commitVisualGuess(Number(b.dataset.card), visualScanner, current);
    return;
  }
  const it = items.find((x) => x.id === box.dataset.id);
  box.hidden = true;
  if (b.dataset.later || !it) { if (it) toast(_t("app.choisirPlusTardCarteVerifier")); return; }
  const c = it.cands[Number(b.dataset.i)]; if (!c) return;
  applyCandidate(it, c);
  const twin = items.find((x) => x !== it && mergeKey(x) === mergeKey(it));
  if (twin) { twin.qty += it.qty; mergePhotos(twin, it); items = items.filter((x) => x !== it); if (lastAdded?.id === it.id) lastAdded = { id: twin.id, merged: true }; }
  saveItems(); renderLast();
  toast(_t("app.enregistree", c.rarity));
});
function undoLast() {
  if (!lastAdded) return;
  $("pick").hidden = true;
  const it = items.find((x) => x.id === lastAdded.id);
  if (it) { if (lastAdded.merged && it.qty > 1) it.qty -= 1; else items = items.filter((x) => x.id !== it.id); }
  lastAdded = null; saveItems(); renderLast(); rackTick(-1); toast(_t("app.dernierAjoutAnnule"));
}
/* ================= Mode Rack : le commentaire des cartes scannées change tout seul au bout de N cartes =================
   Ex. R1T2A → R1T3A toutes les 50 cartes. Le commentaire est découpé en morceaux (lettres / chiffres) ; on choisit celui qui
   avance (un nombre +1, une lettre A → B), un maximum facultatif, et la retenue sur le morceau d'avant (T10 → R2T1).
   Réglages gardés sur le téléphone (settings.rack). Les cartes gardent le commentaire du rack où elles ont été scannées. */
const RACK0 = { on: false, start: "R1T1A", cur: "", seg: -1, every: 50, max: 0, carry: true, count: 0 };
function rack() { const r = settings.rack || (settings.rack = {}); for (const k in RACK0) if (!(k in r)) r[k] = RACK0[k]; return r; }
const rackParts = (t) => String(t || "").match(/\d+|[A-Za-z]+|[^A-Za-z\d]+/g) || [];
/** morceau qui avance par défaut : le dernier nombre */
function rackSeg(t, seg) {
  const p = rackParts(t), ok = (i) => i >= 0 && i < p.length && /^[A-Za-z\d]+$/.test(p[i]);
  if (ok(seg)) return seg;
  for (let i = p.length - 1; i >= 0; i--) if (/^\d+$/.test(p[i])) return i;
  for (let i = p.length - 1; i >= 0; i--) if (ok(i)) return i;
  return -1;
}
/** emplacement suivant (dir +1) ou précédent (dir -1) : le morceau choisi avance (avec son maximum) ; s'il fait le tour et que la
    retenue est cochée, le nombre précédent avance d'un (R1T10 → R2T1). Zéros gardés seulement s'il y en avait (008 → 009). */
function rackStep(t, dir = 1) {
  const r = rack(), p = rackParts(t), i = rackSeg(t, r.seg); if (i < 0) return t;
  const isNum = (x) => /^\d+$/.test(x), max = Math.max(0, +r.max || 0);
  const num = (x, n) => (x.length > 1 && x[0] === "0" ? String(n).padStart(x.length, "0") : String(n));
  let wrap = false;
  const x = p[i];
  if (isNum(x)) {
    let n = +x + dir;
    if (dir > 0 && max && n > max) { n = 1; wrap = true; }
    if (n < 1) { if (max) { n = max; wrap = true; } else n = 1; }
    p[i] = num(x, n);
  } else {
    const up = x === x.toUpperCase(), lim = max ? 64 + Math.min(max, 26) : 90;
    let cc = x.toUpperCase().charCodeAt(x.length - 1) + dir;
    if (cc > lim) { cc = 65; wrap = true; } if (cc < 65) { cc = lim; wrap = true; }
    const nx = x.slice(0, -1) + String.fromCharCode(cc); p[i] = up ? nx : nx.toLowerCase();
  }
  if (wrap && r.carry) {   // retenue sur le nombre d'avant (sans maximum)
    for (let j = i - 1; j >= 0; j--) if (isNum(p[j])) { p[j] = num(p[j], Math.max(1, +p[j] + dir)); break; }
  }
  return p.join("");
}
const rackOn = () => !!rack().on;
function scanComment() { const r = rack(); return rackOn() && r.cur ? r.cur : settings.comment; }
function rackSave() { store.set("cs-settings", settings); renderRack(); }
function rackTick(d) {
  if (!rackOn()) return;
  const r = rack(); r.count = Math.max(0, r.count + d);
  if (d > 0 && r.every > 0 && r.count >= r.every) {
    const from = r.cur; r.cur = rackStep(r.cur, 1); r.count = 0;
    toast(_t("app.rackPleinLesCartesVont", from, r.cur), 4000);
    try { navigator.vibrate?.([80, 60, 80]); } catch {}
    chime(true);
  }
  rackSave();
}
function renderRack() {
  const pill = $("rackPill"); if (!pill) return;
  const r = rack(), on = rackOn();
  pill.hidden = !on; $("rackBtn")?.classList.toggle("on", on); $("rackBtn")?.setAttribute("aria-pressed", String(on));
  if (on) pill.innerHTML = `${_t("app.rack2", esc(r.cur))}<span>${r.count} / ${r.every}</span><i style="--p:${Math.min(100, r.every ? (r.count / r.every) * 100 : 0)}%"></i>`;
}
$("rackBtn").addEventListener("click", () => openRack());
$("rackPill").addEventListener("click", () => openRack());
function openRack() {
  $("rackDlg")?.remove();
  const r = rack(); if (!r.cur) r.cur = r.start;
  const ov = document.createElement("div"); ov.className = "sale-ask"; ov.id = "rackDlg";
  const draw = () => {
    const parts = rackParts(r.start), seg = rackSeg(r.start, r.seg), nx = [r.start]; for (let k = 0; k < 3; k++) nx.push(rackStep(nx[nx.length - 1], 1));
    ov.innerHTML = `<div class="sale-dlg rack-dlg" role="dialog" aria-modal="true" aria-labelledby="rackT">
      <div class="sale-hd"><h2 id="rackT">${_t("app.modeRack")}</h2></div>
      <p class="muted small">${_t("app.lesCartesScanneesRecoiventLe")}</p>
      <label class="field">${_t("app.premierRackCommentaire")}<input id="rkStart" type="text" value="${esc(r.start)}" maxlength="30" autocomplete="off" placeholder="${_t("app.exR1t2a")}"></label>
      <div class="field">${_t("app.ceQuiAvance")}<div class="chips rk-parts">${parts.map((x, i) => /^[A-Za-z\d]+$/.test(x) ? `<button class="chip${i === seg ? " on" : ""}" type="button" data-rk-seg="${i}">${esc(x)}</button>` : `<span class="rk-sep">${esc(x)}</span>`).join("")}</div></div>
      <div class="rk-row"><label class="field">${_t("app.toutesLes")}<input id="rkEvery" type="number" inputmode="numeric" min="1" value="${r.every}"></label><span class="rk-unit">${_t("app.cartesUnite")}</span></div>
      <div class="rk-row"><label class="field">${_t("app.maximum")}<input id="rkMax" type="number" inputmode="numeric" min="0" value="${r.max || ""}" placeholder="aucun"></label>
        <label class="switch rk-carry"><span>${_t("app.puisRetenueSurLeMorceau")}</span><input type="checkbox" id="rkCarry"${r.carry ? " checked" : ""}><i></i></label></div>
      <p class="rk-prev">${nx.map((x, k) => `<b${k ? "" : ' class="on"'}>${esc(x)}</b>`).join(" → ")} …</p>
      ${r.on ? `<p class="muted small">${_t("app.enCoursCartes", esc(r.cur), r.count, r.every)}</p>
      <div class="sale-acts rk-acts"><button class="fin-btn" type="button" data-rk="prev">${_t("app.precedent")}</button><button class="fin-btn" type="button" data-rk="next">${_t("app.suivant")}</button><button class="fin-btn" type="button" data-rk="zero">${_t("app.compteur0")}</button></div>` : ""}
      <div class="sale-acts"><button class="fin-btn pri" type="button" data-rk="${r.on ? "apply" : "start"}">${r.on ? _t("app.appliquer") : _t("app.demarrerLeRack")}</button>${r.on ? `<button class="fin-btn" type="button" data-rk="stop">${_t("app.arreter")}</button>` : `<button class="fin-btn" type="button" data-rk="close">${_t("app.fermer")}</button>`}</div></div>`;
  };
  const read = () => {
    const st = $("rkStart").value.trim() || r.start;
    if (st !== r.start) { r.start = st; r.seg = -1; }
    r.every = Math.max(1, +$("rkEvery").value || 50); r.max = Math.max(0, +$("rkMax").value || 0); r.carry = $("rkCarry").checked;
  };
  ov.addEventListener("input", (e) => { if (e.target.id === "rkStart") { const pos = e.target.selectionStart; read(); draw(); const i = $("rkStart"); i.focus(); i.setSelectionRange(pos, pos); } });
  ov.addEventListener("change", (e) => { if (e.target.id !== "rkStart") { read(); draw(); } });
  ov.addEventListener("click", (e) => {
    if (e.target === ov) { ov.remove(); return; }
    const sg = e.target.closest("[data-rk-seg]"); if (sg) { read(); r.seg = +sg.dataset.rkSeg; draw(); return; }
    const a = e.target.closest("[data-rk]")?.dataset.rk; if (!a) return;
    read();
    if (a === "close") { rackSave(); ov.remove(); return; }
    if (a === "start") { r.on = true; r.cur = r.start; r.count = 0; rackSave(); ov.remove(); toast(_t("app.rackLesCartesScanneesAuront", r.cur)); return; }
    if (a === "apply") { rackSave(); ov.remove(); return; }
    if (a === "stop") { r.on = false; rackSave(); ov.remove(); toast(_t("app.modeRackArreteRetourAu")); return; }
    if (a === "next") { r.cur = rackStep(r.cur, 1); r.count = 0; }
    if (a === "prev") { r.cur = rackStep(r.cur, -1); r.count = 0; }
    if (a === "zero") r.count = 0;
    rackSave(); draw();
  });
  draw(); document.body.appendChild(ov);
}
function setRarity(it, rarity) {
  const c = (it.cands || []).find((x) => x.rarity === rarity); if (!c) return;
  applyCandidate(it, c);
  const twin = items.find((x) => x !== it && mergeKey(x) === mergeKey(it));
  if (twin) { twin.qty += it.qty; mergePhotos(twin, it); items = items.filter((x) => x !== it); if (lastAdded?.id === it.id) lastAdded = { id: twin.id, merged: true }; }
}
/** eBay search on the printed set code (MP20-FR167): finds that exact print and language. */
const ebayQuery = (it) => isSealed(it) ? `${gameOf(it) === "pk" ? "Pokemon" : "One Piece"} ${(it.lang === "French" ? it.nameFR : it.nameEN) || it.nameEN || ""}`.replace(/\s*\((?:V\.\d+|\d+ (?:Boosters?|Cards?|cartes|boosters))\)/gi, "").trim() : gameOf(it) === "rb" ? `Riftbound ${it.nameEN || ""}` : gameOf(it) === "mg" ? `MTG ${it.nameEN || ""} ${it.set || ""}`.trim() : gameOf(it) === "op" ? `One Piece ${it.code || ""} ${LANG_WORD[it.lang] || ""}`.trim() : gameOf(it) === "pk" ? `Pokemon ${(it.lang === "English" ? it.nameEN : it.nameFR) || it.nameEN || ""} ${it.code || ""}` : gameOf(it) === "pj" ? `Pokemon japanese ${it.code || ""} ${it.nameEN || ""}`.trim() : it.code || it.nameEN || "";
/** eBay site matching the card's language (no eBay Portugal: ebay.com); unknown language → ebay.fr. */
const EBAY_HOST = { French: "www.ebay.fr", English: "www.ebay.com", German: "www.ebay.de", Italian: "www.ebay.it", Spanish: "www.ebay.es", Portuguese: "www.ebay.com" };
const ebayHost = (it) => EBAY_HOST[it.lang] || "www.ebay.fr";
/** sold = true: "Ventes réussies" filter ticked (LH_Sold + LH_Complete). */
const ebayUrl = (host, q, sold = false) => `https://${host}/sch/i.html?_nkw=${encodeURIComponent(q.trim())}${sold ? "&LH_Sold=1&LH_Complete=1" : ""}`;
const ebayLink = (it, extra = "") => ebayUrl(ebayHost(it), ebayQuery(it) + " " + extra);
/** Graded copies on eBay: the same search + "PSA 10", "BGS 9.5"… (chosen in a small sheet). */
const GRADERS = { psa: { label: "PSA", word: "PSA", grades: ["10", "9", "8", "7", "6", "5"] }, bgs: { label: "Beckett", word: "BGS", grades: ["10", "9.5", "9", "8.5", "8", "7"] } };
const gradedBtns = (it) => Object.entries(GRADERS).map(([k, g]) => `<button type="button" class="brand-btn grade-btn ${k}" data-grader="${k}" data-q="${esc(ebayQuery(it))}" data-host="${ebayHost(it)}" aria-label="${_t("app.rechercherLesCartesGradeesSur", g.label)}" title="${_t("app.gradeesSurEbay", g.label)}">${k === "psa" ? "PSA" : "BGS"}</button>`).join("");
/** Search mode in the eBay / PSA / BGS sheets: normal listings or sold items (remembered while the app is open). */
let ebaySold = false;
const ebayModeChips = () => `<div class="chips ebay-mode"><button type="button" class="chip${ebaySold ? "" : " on"}" data-ebay-mode="0">${_t("app.rechercheNormale")}</button><button type="button" class="chip${ebaySold ? " on" : ""}" data-ebay-mode="1">${_t("app.ventesReussies")}</button></div>`;
document.addEventListener("click", (e) => {
  const m = e.target.closest?.("[data-ebay-mode]");
  if (m) {
    e.preventDefault(); e.stopPropagation();
    ebaySold = m.dataset.ebayMode === "1";
    const body = $("bulkBody");
    body.querySelectorAll("[data-ebay-mode]").forEach((c) => c.classList.toggle("on", c === m));
    body.querySelectorAll("a[data-ebay-q]").forEach((a) => { a.href = ebayUrl(a.dataset.host, a.dataset.ebayQ, ebaySold); });
    return;
  }
  const b = e.target.closest?.("[data-grader], [data-ebay]"); if (!b) return;
  e.preventDefault(); e.stopPropagation();
  const q = b.dataset.q, host = b.dataset.host || "www.ebay.fr";
  const link = (x, label) => { const qq = `${q} ${x}`.trim(); return `<a class="chip" href="${ebayUrl(host, qq, ebaySold)}" data-ebay-q="${esc(qq)}" data-host="${host}" target="_blank" rel="noopener">${label}</a>`; };
  if (b.dataset.ebay != null) {
    // eBay logo: choose between a normal search and sold items, opened directly.
    openBulk("eBay", `<p class="muted small">${esc(q)}</p><div class="chips big"><a class="chip" href="${ebayUrl(host, q)}" target="_blank" rel="noopener">${_t("app.rechercheNormale")}</a><a class="chip" href="${ebayUrl(host, q, true)}" target="_blank" rel="noopener">${_t("app.ventesReussies")}</a></div>`);
    return;
  }
  const g = GRADERS[b.dataset.grader];
  openBulk(_t("app.surEbay2", g.label), `<p class="muted small">${esc(q)}</p>${ebayModeChips()}<div class="chips big">${g.grades.map((n) => link(`${g.word} ${n}`, `${g.word} ${n}`)).join("")}${link(g.word, _t("app.toutesNotes"))}</div>`);
}, true);
/** Cardmarket and eBay logo buttons. */
/* iPhone, app installée sur l'écran d'accueil : un lien vers un autre site s'ouvre dans un navigateur intégré qui n'a
   ni la session Cardmarket de Safari ni sa vérification anti-robot déjà passée → page noire « Please login and retry »
   au bout de quelques fiches. « x-safari-https:// » (iOS 17 et plus) ouvre la fiche dans Safari lui-même. */
const iosMajor = +(navigator.userAgent.match(/OS (\d+)_/)?.[1] || 0);
const inSafari = (url) => navigator.standalone === true && /iPhone|iPad|iPod/.test(navigator.userAgent) && iosMajor >= 17
  ? url.replace(/^https:/, "x-safari-https:") : url;
const marketLinks = (it) => `<a class="brand-btn" href="${inSafari(cmLink(it))}" target="_blank" rel="noopener" aria-label="${_t("app.voirSurCardmarket2", LANG_SHORT[it.lang] || "FR")}" title="${_t("app.voirSurCardmarket")}"><img src="icons/brands/cardmarket.png" alt="" width="22" height="22"><span class="brand-lang">${LANG_SHORT[it.lang] || ""}</span></a>`
  + `<button type="button" class="brand-btn" data-ebay data-q="${esc(ebayQuery(it))}" data-host="${ebayHost(it)}" aria-label="${_t("app.rechercherSurEbay2", esc(it.code))}" title="${_t("app.rechercherSurEbay")}"><svg class="ebay-logo" viewBox="0 0 60 24" aria-hidden="true"><use href="#logo-ebay"/></svg></button>`
  + (isSealed(it) ? "" : gradedBtns(it))
  + `<a class="brand-btn vinted" href="${vintedLink(it)}" target="_blank" rel="noopener" aria-label="${_t("app.rechercherSurVinted2", esc(it.nameFR || it.nameEN))}" title="${_t("app.rechercherSurVinted")}"><img src="icons/brands/vinted.png" alt="" width="24" height="24"></a>`;
/** Vinted France search on the card's name (sellers rarely write the set code there). */
/** One Piece: the card's language is added to the eBay and Vinted searches ("Français", "English"…). */
const LANG_WORD = { French: "Français", English: "English", German: "Deutsch", Italian: "Italiano", Spanish: "Español", Portuguese: "Português" };
/** Vinted: name + printed code ("Galant Granite MP20-FR167", "Kumacy OP14-102"); Riftbound: name only. */
const vintedLink = (it) => {
  const g = gameOf(it), name = String(cardName(it)).replace(/^"+|"+$/g, "");
  const q = isSealed(it) ? ebayQuery({ ...it, lang: "French" }) : [name, g !== "rb" && g !== "mg" ? it.code : ""].filter(Boolean).join(" ");
  return `https://www.vinted.fr/catalog?search_text=${encodeURIComponent(q)}`;
};
// Cardmarket language ids (offer filter "language=").
const CM_LANG = { English: 1, French: 2, German: 3, Spanish: 4, Italian: 5, Japanese: 7, Portuguese: 8 };
/** Product page with offers filtered on the card's language; a name search when the exact product is unknown.
    One Piece codes sold in several expansions (e.g. Sabo P-105 in "Promos" and in "Adventure on Kami's Island"):
    a search on name + code ("Sabo P-105"), which lists every version whatever its expansion. */
const cmLink = (it) => {
  const lang = CM_LANG[it.lang] || 2, gm = gameOf(it), g = GAMES[gm].cm;
  if (gm === "op" && (dataFor("op")?.prints[it.key] || []).length > 1)
    return `https://www.cardmarket.com/fr/${g}/Products/Search?searchString=${encodeURIComponent(`${it.nameEN || ""} ${it.code || ""}`.trim())}&language=${lang}`;
  return typeof it.cm === "number" && it.cm
    ? `https://www.cardmarket.com/fr/${g}/Products?idProduct=${it.cm}&language=${lang}`
    : `https://www.cardmarket.com/fr/${g}/Products/Search?searchString=${encodeURIComponent(it.nameEN || "")}&language=${lang}`;
};

/* ================= rendering ================= */
function rarBadge(r, g) {
  if (!r) return `<span class="rar r-q" title="${_t("app.rareteChoisir2")}">?</span>`;
  // même badge que le site sur ordinateur (core/rarity.js) : sigle et couleurs Cardmarket
  return `<span class="rar rarw">${rarIcon(r, g)}</span>`;
}
const num = (n) => n.toLocaleString(LOCALE, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
/** The card's own selling price (from an imported listing or typed in), else null. */
const ownPrice = (it) => { const v = parseFloat(String(it?.price ?? "").replace(",", ".")); return Number.isFinite(v) && v > 0 ? v : null; };
/** Price shown and counted for a card: its own selling price first, else the Cardmarket trend. */
const itemPrice = (it) => { const o = ownPrice(it); if (o != null) return { lo: o, hi: o, own: true }; const p = cmPrice(it.cm); return p ? { ...p, own: false } : null; };
const priceHtml = (it) => {
  const p = itemPrice(it);
  if (!p) return `<span class="price range">—</span>`;
  if (p.own) {
    // arrow: green ↑ when the market trend is above your price (you could ask more), red ↓ when below
    const m = cmPrice(it.cm), cote = m && m.lo === m.hi ? m.lo : null;
    let arrow = "";
    if (cote != null && Math.abs(cote - p.lo) >= 0.01) {
      const up = cote > p.lo, pct = Math.round(((cote - p.lo) / p.lo) * 100);
      arrow = `<span class="trend ${up ? "up" : "down"}" title="${_t("app.coteCardmarketParRapportTon", eur(cote), pct > 0 ? "+" : "", pct)}" aria-label="${up ? _t("app.coteAuDessusDeTon") : _t("app.coteEnDessousDeTon")}">${ico(up ? "up" : "down")}</span>`;
    }
    return `<span class="price own" title="${_t("app.tonPrixDeVente")}">${arrow}${esc(eur(p.lo))}</span>`;
  }
  return p.lo === p.hi ? `<span class="price" title="${_t("app.prixMoyen1JourCardmarket")}">${esc(eur(p.lo))}</span>` : `<span class="price range" title="${_t("app.plusieursVersionsPossibles")}">${num(p.lo)}–${num(p.hi)} €</span>`;
};
/** Line in the detail panel: Cardmarket trend next to the own price. */
function marketLine(it) {
  const p = cmPrice(it.cm);
  if (!p) return "";
  const t = p.lo === p.hi ? eur(p.lo) : `${num(p.lo)}–${num(p.hi)} €`;
  const o = ownPrice(it);
  let diff = "";
  if (o != null && p.lo === p.hi && Math.abs(p.lo - o) >= 0.01) {
    const pct = Math.round(((p.lo - o) / o) * 100);
    diff = ` <span class="diff ${pct > 0 ? "up" : "down"}">${pct > 0 ? "▲ +" : "▼ "}${pct} %</span>`;
  }
  const low = cmLow(it.cm);
  return `<p class="full muted small market-line">${_t("app.cardmarket1Jour2", low != null ? `${_t("app.prixDe")} <strong>${esc(eur(low))}</strong> · ` : "", esc(t), o != null ? _t("app.tonPrix", esc(eur(o)), diff) : "")}</p>${releveHtml(it, "full")}`;
}

/* ---- encart de prix : dernier relevé partagé (prix_releves), fait quand une fiche carte est ouverte sur le site PC
   (l'extension y lit la fiche Cardmarket). Même règle que l'Auto-Pricing (core/prix.js, règles copiées dans prix_regles).
   Rien n'est affiché au-delà de RELEVE_MAX_JOURS : rien plutôt que faux. */
const RELEVES = new Map(); let PRIX_REGLES = null, prixReglesP = null;
const releveKey = (it) => [gameOf(it), it.cm, it.lang || "French", ["ygo", "pk", "pj"].includes(gameOf(it)) ? (it.firstEd ? "Y" : "N") : "", !!it.foil].join("|");
function chargerReleve(k) {
  let u = null; try { u = user; } catch { return; }
  if (!u || RELEVES.has(k)) return;
  RELEVES.set(k, { wait: true });
  if (!prixReglesP) prixReglesP = sb.from("prix_regles").select("regles,opts").maybeSingle().then(({ data }) => { PRIX_REGLES = data || {}; }, () => { PRIX_REGLES = {}; });
  const [g, cm, lang, fe, foil] = k.split("|");
  Promise.all([sb.from("prix_releves").select("at,offres").eq("game", g).eq("cm_id", +cm).eq("lang", lang).eq("first_ed", fe).eq("foil", foil === "true").maybeSingle(), prixReglesP])
    .then(([{ data, error }]) => RELEVES.set(k, error ? { err: true } : { row: data }), () => RELEVES.set(k, { err: true }))
    .then(() => document.querySelectorAll(".apm[data-apm]").forEach((el) => { if (el.dataset.apm === k) el.outerHTML = releveBlock(k, el.dataset.etat, el.dataset.mode); }));
}
function releveHtml(it, mode = "") {
  if (isSealed(it) || typeof it.cm !== "number" || !it.cm || !GAMES[gameOf(it)]?.cm) return "";
  const k = releveKey(it); chargerReleve(k);
  return releveBlock(k, it.condition || "NM", mode);
}
function releveBlock(k, etat, mode) {
  const st = RELEVES.get(k), att = `data-apm="${esc(k)}" data-etat="${esc(etat)}" data-mode="${esc(mode)}"`, cls = `apm${mode ? " " + mode : ""}`;
  if (!st || st.err) return "";
  if (st.wait) return `<div class="${cls} wait" ${att}><span>${_t("app.prixReleve")}</span></div>`;
  const row = st.row, lang = k.split("|")[2];
  if (!row || Date.now() - new Date(row.at).getTime() > RELEVE_MAX_JOURS * 864e5)
    return `<div class="${cls} none" ${att}>${_t("app.pasEncoreDePrixReleve2", esc(LANG_SHORT[lang] || lang), row ? _t("app.leDernierPlusDe") + RELEVE_MAX_JOURS + _t("app.joursFin") : "")}</div>`;
  const o = PRIX_REGLES?.opts || {}, offres = offresDepuisReleve(row.offres);
  const res = autoPricing(offres, { ...REGLES_DEFAUT, ...(PRIX_REGLES?.regles || {}) }, { etatMin: etat, proSeul: o.proSeul, sousPro: o.sousPro });
  const juste = grilleEtats(offres)[etat]?.juste;
  const c2 = (c) => c == null ? "—" : eur(c / 100);
  const bas = offres.filter((x, i) => res.utilises.has(i)).slice(0, 4);
  return `<div class="${cls}" ${att}><div class="apm-h"><span class="apm-big">${res.prix ? c2(res.prix) : "—"}</span>
      <span class="apm-t">${_t("app.autoPricing", esc(LANG_SHORT[lang] || ""), esc(etat), juste != null ? _t("app.justeA", c2(juste)) : "")}<span class="apm-age">${_t("app.releveOffre", ageTexte(row.at), offres.length, offres.length > 1 ? "s" : "", res.raison ? ` · ${esc(res.raison)}` : "")}</span></span></div>
    ${bas.length ? `<div class="apm-offs">${bas.map((x) => `<span>${esc(x.etat)} ${esc((x.pays || "").slice(0, 3))}${x.pro ? " · pro" : ""} <b>${c2(x.prix)}</b></span>`).join("")}</div>` : ""}</div>`;
}
const ico = (id) => `<svg class="ico"><use href="#i-${id}"/></svg>`;
/** YGOPRODeck id of the item's card (its thumbnail is img/<id>.webp). */
function cardImgId(it) {
  if (!DATA) return 0;
  const k = pickCard(DATA, it);   // même règle que le site sur ordinateur (core/cardpick.js)
  return k != null ? DATA.cards[k][2] || 0 : 0;
}
/** First photo taken of this card line, if it is on this phone. */
const itemPhoto = (it) => { if (!it.photos?.length || !photoCache) return null; for (const id of it.photos) { const p = photoCache.find((x) => x.id === id); if (p) return p; } return null; };
/** Riftbound picture of the item's card (resized by the image server). */
/** Naruto Mythos: some English pictures are missing on the official site; the French one (cards[i][5]) replaces it. */
// Pokémon: when TCGdex has no picture (trainer kits, galleries, promos…), the pokemontcg.io or TCGplayer one (cards[i][3])
const pkAlt = (a) => (a.startsWith("tcg:") ? `https://tcgplayer-cdn.tcgplayer.com/product/${a.slice(4)}_200w.jpg` : `https://images.pokemontcg.io/${a}.png`);
const altImgOf = (g, c) => (g === "nm" && c?.[5] ? GAMES[g].img(dataFor(g).img + c[5]) : g === "pk" && c?.[3] ? pkAlt(c[3]) : g === "pj" && c?.[3] ? pjImg(c[3]) : "");
/** Pokémon en français : l'image française de TCGdex (même chemin, « fr/ » au lieu de « en/ ») ; puis l'anglaise, puis
    celle de pokemontcg.io / TCGplayer (toutes les extensions n'ont pas leurs images françaises). */
const pkFrPath = (g, c, lang) => (g === "pk" && lang === "French" && c?.[2] && c[2].startsWith("en/") ? "fr/" + c[2].slice(3) : "");
const IMG_FALLBACK = `onerror="if(this.dataset.alt){this.src=this.dataset.alt;this.dataset.alt=this.dataset.alt2||'';this.dataset.alt2=''}else this.remove()"`;
function rbImg(it, alt = false) {
  const g = gameOf(it), D = dataFor(g); if (!D) { ensureGame(g); return ""; } // e.g. Pokémon cards synced from another device
  // the database is rebuilt every night and its card numbers can move: core/cardpick.js (shared with the desktop site)
  const k = pickCard(D, it), c = k != null && D.cards[k];
  const fr = pkFrPath(g, c, it.lang);   // carte Pokémon française : image française, l'anglaise en secours
  if (alt === 2) return fr ? altImgOf(g, c) : "";   // 2e secours (carte française) : pokemontcg.io / TCGplayer
  if (alt) return fr ? GAMES[g].img(D.img + c[2]) : altImgOf(g, c);
  return c && c[2] ? GAMES[g].img(D.img + (fr || c[2])) : "";
}
const thumb = (it, big = false) => {
  const ph = itemPhoto(it);
  if (isSealed(it)) {
    if (!SEALED[gameOf(it)]) ensureSealed(gameOf(it)); // prices of the products
    return ph ? `<span class="thumb ${big ? "lg" : ""} has-photo"><img src="${blobUrl(ph)}" alt="">${sealedBadge(it)}</span>`
      : `<span class="thumb ${big ? "lg" : ""} sealed-th">${sealedLogo(it)}${sealedBadge(it)}</span>`;
  }
  if (!ph && gameOf(it) !== "ygo") { const u = rbImg(it), a = u && rbImg(it, true), a2 = a && rbImg(it, 2); return `<span class="thumb ${big ? "lg" : ""}">${u ? `<img src="${esc(u)}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer"${a ? ` data-alt="${esc(a)}"` : ""}${a2 && a2 !== a ? ` data-alt2="${esc(a2)}"` : ""} ${IMG_FALLBACK}>` : ""}${rarBadge(it.rarity, gameOf(it))}</span>`; }
  // print chosen by default (artwork recognised, code unread): to check
  const edq = it.edGuess || versionTodo(it) ? `<span class="rar r-q ed-q" title="${_t("app.editionVerifier")}">${_t("app.ed")}</span>` : "";
  if (ph) return `<span class="thumb ${big ? "lg" : ""} has-photo"><img src="${blobUrl(ph)}" alt="">${rarBadge(it.rarity, gameOf(it))}${edq}<span class="cam-badge">${ico("camera")}${it.photos.length > 1 ? it.photos.length : ""}</span></span>`;
  const id = cardImgId(it);
  return `<span class="thumb ${big ? "lg" : ""}">${id ? `<img src="img/${id}.webp" alt="" loading="lazy" decoding="async" onerror="this.remove()">` : ""}${rarBadge(it.rarity, gameOf(it))}${edq}</span>`;
};

function renderLast() {
  const box = $("last");
  const it = lastAdded && items.find((x) => x.id === lastAdded.id);
  const pf = salePfOf(current), nIn = items.reduce((t, x) => t + x.qty, 0);
  // bas du ticket : la liste de vente (ou la session) et le bouton pour l'ouvrir
  const foot = pf ? `<div class="last-foot"><span><span class="pf-lg">${pfLogo(pf, pf === "eb" ? 11 : 15)}</span> ${_t("app.mettreEnVente2", nIn)}</span><button class="fin-btn pri" data-act="salelist" type="button">${_t("app.voirLaListe", ico("chev"))}</button></div>`
    : `<div class="last-foot"><span><span class="sc-dot" aria-hidden="true"></span><span class="lf-name">${esc(current.name)}</span> · <b>${nIn}</b> carte${nIn > 1 ? "s" : ""}</span><button class="fin-btn pri" data-act="sesslist" type="button">${_t("app.voirLaSession", ico("chev"))}</button></div>`;
  if (!it && pf) { box.hidden = false; box.className = "last only-foot"; box.dataset.id = ""; box.innerHTML = foot; renderDrawer(); return; }
  if (!it) { box.hidden = true; box.classList.remove("full"); renderDrawer(); return; }
  refreshCands(it);
  const fresh = box.dataset.id !== it.id + ":" + it.qty;
  // fiche dépliée (toucher la ligne) : gardée tant que c'est la même carte
  const full = box.classList.contains("full") && box.dataset.fid === it.id;
  box.dataset.id = it.id + ":" + it.qty; box.dataset.fid = it.id;
  box.hidden = false; box.className = "last" + (it.rarity ? "" : " todo") + (fresh ? " enter" : "") + (full ? " full" : "");
  const ask = it.cands.length > 1 && !it.rarity;
  const rarChips = `<div class="chips">${it.cands.map((c) => `<button class="chip ${c.rarity === it.rarity ? "on" : ""}" data-rar="${esc(c.rarity)}">${esc(c.rarity)}</button>`).join("")}</div>`;
  const quick = `<span class="last-quick"><button class="chip" data-act="plus" aria-label="${_t("app.ajouterUnExemplaire")}">+1</button><button class="chip" data-act="undo" aria-label="${_t("app.annulerLeDernierAjout")}" title="${_t("app.annuler")}">${ico("undo")}</button></span>`;
  // ticket : vignette, nom, code + rareté + état + langue, prix ; dessous +1 / annuler (session) ou la liste de vente
  box.innerHTML = `
    <div class="last-top" title="${_t("app.toucherPourVoirTouteLa")}">
      ${thumb(it, true)}
      <div class="last-main">
        <span class="eyebrow">${isSealed(it) ? _t("app.dernierAjout") : _t("app.derniereCarte")}${it.qty > 1 ? ` · ×${it.qty}` : ""}</span>
        <span class="name">${esc(cardName(it))}${it.qty > 1 ? ` <em class="last-qty">×${it.qty}</em>` : ""}</span>
        <span class="meta lt-meta">${isSealed(it) ? metaHtml(it) : `<span class="code">${esc(it.code)}</span><span class="last-set"> · ${esc(it.set)}</span>${it.rarity ? rarBadge(it.rarity, gameOf(it)) : ""}`}${isSealed(it) ? "" : `<span class="lt-cond ${esc(it.condition)}">${esc(it.condition)}</span>`}<span class="lt-lang">${LANG_SHORT[it.lang] || ""}</span></span>
        ${(() => { const s = stockOf(it); return s ? `<span class="stock-pill">${_t("app.dejaEnStock", ico("stack"), s.n, s.lang && s.lang !== s.n ? ` (${s.lang} ${LANG_SHORT[it.lang] || ""})` : "")}</span>` : ""; })()}
      </div>
      <span class="last-end">${priceHtml(it)}${pf ? (it.photos?.length ? `<span class="lt-st ph">${_t("app.photoReliee", ico("camera"))}</span>` : `<span class="lt-st">liste ${SALE_PF[pf]}</span>`) : quick}</span>
    </div>
    ${ask ? `<div class="last-ask">${rarChips}</div>` : ""}
    ${!ask && versionTodo(it) ? `<div class="last-ask">${versionChips(it)}</div>` : ""}
    <div class="last-more">
      ${it.cands.length > 1 && !ask ? rarChips : ""}
      ${!ask && versionTodo(it) ? "" : versionChips(it)}
      ${releveHtml(it)}
      <div class="actions">
        ${pf ? quick : ""}
        ${gameOf(it) !== "ygo" ? "" : `<button class="chip ${it.firstEd ? "on" : ""}" data-act="ed" aria-pressed="${it.firstEd}" aria-label="${_t("app.1reEdition")}" title="${_t("app.1reEdition")}">${_t("app.1reEd")}</button>`}
        ${foilBtn(it)}
        ${marketLinks(it)}
      </div>
    </div>
    ${foot}`;
  renderDrawer();
}
$("last").addEventListener("click", (e) => {
  // toucher la ligne (hors boutons) : déplie / replie la fiche de la carte
  if (e.target.closest(".last-top") && !e.target.closest("button,a")) { $("last").classList.toggle("full"); renderDrawer(); return; }
  const b = e.target.closest("button"); if (!b) return;
  if (b.dataset.act === "salelist") { openSaleList(salePfOf(current)); return; }
  if (b.dataset.act === "sesslist") { showView("list"); setListMode("session"); return; }
  const it = lastAdded && items.find((x) => x.id === lastAdded.id); if (!it) return;
  if (b.dataset.rar) setRarity(it, b.dataset.rar);
  else if (b.dataset.ver) it.cm = Number(b.dataset.ver);
  else if (b.dataset.act === "ed") it.firstEd = !it.firstEd;
  else if (b.dataset.act === "foil") it.foil = !it.foil;
  else if (b.dataset.act === "plus") { it.qty += 1; lastAdded.merged = true; rackTick(1); }
  else if (b.dataset.act === "undo") return undoLast();
  saveItems(); renderLast();
});

let filter = "all", sortBy = "recent", query = "", openId = null;
let listMode = "session", selecting = false; const selected = new Set();
const PAGE = 150; let showMax = PAGE; // long lists are drawn 150 lines at a time
const fold = (s) => String(s || "").toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").replace(/[^a-z0-9]/g, "");
const unitPrice = (it) => { const p = itemPrice(it); return p ? (p.lo + p.hi) / 2 : -1; };

/* ----- my Cardmarket stock (imported CSV, kept on this device) ----- */
let STOCK = store.get("cs-stock", null);
/* Cardmarket product id of each print + rarity, learned from the Cardmarket exports imported here (stock in
   Réglages, or a CSV imported as a session). The public Cardmarket catalogue names all versions of a card the
   same ("A Case for K9" ×4) and has no rarity, so it cannot tell them apart; the exports can
   ("A Case for K9" (V.1 - Super Rare) = 837591). Kept on this phone, added to at each import. */
let CMIDS = store.get("cs-cmids", {});
function learnCmIds(rows, col) {
  let n = 0;
  for (const r of rows) {
    const id = parseInt(r[col.id], 10), set = r[col.set], cn = r[col.cn], rar = r[col.rar];
    if (!id || !set || !cn || !rar) continue;
    const k = stockKey(set, cn, rar);
    if (CMIDS[k] !== id) { CMIDS[k] = id; n++; }
  }
  if (n) store.set("cs-cmids", CMIDS);
  return n;
}
const stockKey = (setCode, cn, rarity) => `${String(setCode).toUpperCase().replace(/-[A-Z]$/, "")}-${cn}|${rarity}`;
/** Stock Cardmarket utilisé : avec un compte, celui de la collection (lignes « en vente · Cardmarket ») ; sinon le CSV importé. */
const curStock = () => (accOn() ? ACC.stock : user ? null : STOCK);
function stockOf(it) {
  const ST = curStock(); if (!ST) return null;
  const e = (typeof it.cm === "number" && it.cm && ST.byId[it.cm]) || (it.rarity && ST.byKey[stockKey(it.prefix, it.cn, it.rarity)]);
  return e ? { n: e.n, lang: e.lang[it.lang] || 0 } : null;
}
function parseCsv(text) {
  const rows = []; let row = [], cell = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; }
    else if (c === '"') q = true;
    else if (c === "," || c === ";") { row.push(cell); cell = ""; }
    else if (c === "\n" || c === "\r") { if (c === "\r" && text[i + 1] === "\n") i++; row.push(cell); rows.push(row); row = []; cell = ""; }
    else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some((x) => x !== ""));
}
function importStock(text) {
  const rows = parseCsv(text.replace(/^﻿/, ""));
  const head = (rows.shift() || []).map((h) => h.trim());
  const col = (n) => head.indexOf(n);
  const ci = { id: col("cardmarketId"), qty: col("quantity"), set: col("setCode"), cn: col("cn"), lang: col("language"), rar: col("rarity") };
  if (ci.id < 0 || ci.qty < 0) throw new Error("format");
  const byId = {}, byKey = {}; let n = 0;
  const add = (map, k, qty, lang) => { const e = map[k] || (map[k] = { n: 0, lang: {} }); e.n += qty; e.lang[lang] = (e.lang[lang] || 0) + qty; };
  for (const r of rows) {
    const qty = parseInt(r[ci.qty], 10) || 0; if (!qty) continue;
    const lang = r[ci.lang] || "";
    if (r[ci.id]) add(byId, r[ci.id], qty, lang);
    if (ci.set >= 0 && ci.cn >= 0 && ci.rar >= 0 && r[ci.set]) add(byKey, stockKey(r[ci.set], r[ci.cn], r[ci.rar]), qty, lang);
    n += qty;
  }
  STOCK = { at: Date.now(), lines: rows.length, cards: n, byId, byKey };
  if (!store.set("cs-stock", STOCK)) throw new Error("storage");
  if (ci.set >= 0 && ci.cn >= 0 && ci.rar >= 0) learnCmIds(rows, ci);
}
function renderStockInfo() {
  const acc = !!user;
  $("stockBtns").hidden = acc; $("stockHelp").hidden = acc;
  if (acc) {
    const S = accOn() && ACC.stock;
    $("stockInfo").textContent = _t("app.tonStockVientDeTa")
      + (S ? _t("app.carteEnStockLigne", S.cards.toLocaleString(LOCALE), S.cards > 1 ? "s" : "", S.lines.toLocaleString(LOCALE), S.lines > 1 ? "s" : "") : _t("app.lectureDeTaCollection"));
    return;
  }
  $("stockClear").hidden = !STOCK;
  $("stockLabel").firstChild.textContent = STOCK ? _t("app.importerUnExportPlusRecent") : _t("app.importerMonExportCsv");
  $("stockInfo").textContent = STOCK
    ? _t("app.cartesEnStockLignesImporte", STOCK.cards.toLocaleString(LOCALE), STOCK.lines.toLocaleString(LOCALE), new Date(STOCK.at).toLocaleDateString(LOCALE))
    : _t("app.importeExportDeTonStock");
}
$("stockFile").addEventListener("change", async (e) => {
  const f = e.target.files[0]; e.target.value = ""; if (!f) return;
  try { importStock(await f.text()); renderStockInfo(); renderList(); renderLast(); toast(_t("app.stockImporteCartes", STOCK.cards.toLocaleString(LOCALE))); }
  catch (err) { toast(err.message === "format" ? _t("app.ceFichierEstPasUn2") : _t("app.importImpossibleFichierTropGros")); }
});
$("stockClear").addEventListener("click", () => { STOCK = null; try { localStorage.removeItem("cs-stock"); } catch {} renderStockInfo(); renderList(); renderLast(); toast(_t("app.stockRetire")); });
const stockTag = (it) => { const s = stockOf(it); return s ? `<span class="tag stock" title="${_t("app.dejaDansTonStockCardmarket")}">stock ${s.n}</span>` : ""; };

/* ----- collection du compte : la même que sur le site (collection_items, core/collection.js) -----
   Une fois connecté, « Ma collection » montre ces lignes (une ligne = un exemplaire ou un lot), les modifications
   y sont enregistrées (comme le site : changements groupés, envoyés une demi-seconde après le dernier), et le stock
   Cardmarket en vient (lignes « en vente · Cardmarket »). Sans compte : la somme des sessions de ce téléphone. */
const accOn = () => !!(user && ACC.rows && ACC.uid === user.id);
const accMod = () => ACC.mod || (ACC.mod = import("./core/collection.js?v=1").then((m) => (ACC.ci = m)).catch((e) => { ACC.mod = null; throw e; }));
/** Lit la collection : copie locale (IndexedDB) puis changements depuis la dernière lecture. Jamais sur le Scanner. */
function accLoad(force = false) {
  if (!sb || !user || !navigator.onLine && ACC.rows) return Promise.resolve();
  if (ACC.loading) return ACC.loading;
  if (!force && (view === "scan" || (ACC.uid === user.id && Date.now() - ACC.fetched < 60000))) return Promise.resolve();
  const uidNow = user.id;
  ACC.loading = (async () => {
    const CI = await accMod();
    if (ACC.uid !== uidNow) {   // autre compte, ou première lecture : la copie locale s'affiche tout de suite
      const c = await idb.get("ci:" + uidNow).catch(() => null);
      Object.assign(ACC, { uid: uidNow, rows: c?.items || null, at: c?.at || null, sessions: null, pending: new Map() });
      if (ACC.rows) accChanged();
    }
    const [rows, ses] = await Promise.all([CI.loadItems(sb, ACC.rows, ACC.rows && ACC.at),
      sb.from("scan_sessions").select("id,name,created_at,updated_at").eq("deleted", false).not("id", "like", "sale-%").order("updated_at", { ascending: false })]);
    if (ACC.uid !== uidNow || user?.id !== uidNow) return;
    for (const r of rows) { const p = ACC.pending.get(r.id); if (p) Object.assign(r, p); }   // modifications pas encore envoyées
    ACC.rows = rows; ACC.at = CI.newest(rows) || ACC.at || new Date().toISOString(); ACC.fetched = Date.now();
    if (!ses.error) ACC.sessions = ses.data || [];
    sb.from("locations").select("id,name,kind,comment,position").eq("deleted", false).then(({ data }) => { if (data) { setLocRows(data); if (view === "list" && listMode === "sale") renderList(); if (view === "settings") renderLocSettings(); } });
    accSave(0); accChanged();
  })().catch((e) => console.warn("collection du compte indisponible", e)).finally(() => { ACC.loading = null; });
  return ACC.loading;
}
function accReset() { Object.assign(ACC, { uid: null, rows: null, at: null, sessions: null, stock: null, fetched: 0, pending: new Map() }); ACC.ver++; }
let accSaveT;
function accSave(ms = 2000) { clearTimeout(accSaveT); accSaveT = setTimeout(() => { if (ACC.rows && ACC.uid) idb.set("ci:" + ACC.uid, { items: ACC.rows, at: ACC.at }).catch(() => {}); }, ms); }
/** Stock Cardmarket du compte : lignes « en vente · Cardmarket », par produit et par code + rareté ; ids : produits exacts. */
function accStockOf(rows) {
  const byId = {}, byKey = {}, ids = {}; let cards = 0, lines = 0;
  const add = (map, k, qty, lang) => { const e = map[k] || (map[k] = { n: 0, lang: {} }); e.n += qty; e.lang[lang] = (e.lang[lang] || 0) + qty; };
  for (const r of rows) {
    if (r.status !== "cm" || !(r.qty > 0)) continue;
    lines++; cards += r.qty;
    const a = r.extra?.cm, id = r.cm_id || (Array.isArray(a) && a.length === 1 ? a[0] : 0);
    if (id) add(byId, id, r.qty, r.lang);
    const key = r.card_key || "", i = key.indexOf("-");
    if (r.rarity && i > 0) { const k = stockKey(key.slice(0, i), key.slice(i + 1), r.rarity); add(byKey, k, r.qty, r.lang); if (id) ids[k] = id; }
  }
  return { lines, cards, byId, byKey, ids };
}
function accChanged() {
  ACC.ver++; ACC.stock = accStockOf(ACC.rows || []);
  for (const g of new Set((ACC.rows || []).map((r) => r.game))) if (GAMES[g]?.lazy) ensureGame(g);
  renderStockInfo(); renderRanger(); renderLast();
  LOCST = null; if (view === "settings") renderLocSettings();
  if (view === "home") renderHome();
  if (view === "list") { const vl = $("view-list");
    if (vl.classList.contains("tidy")) renderTidy(); else if (vl.classList.contains("tidy-hub")) renderTidySubs(); else if (vl.classList.contains("hub")) setListHub(true); else renderList(); }
  if (view === "card" && cardPg?.ci) renderCardPage();
}
/** Ligne de la collection → carte au format de l'appli (même lecture que le site : version du jour, cote). */
const ACC_MAP = new WeakMap();
function accItem(r) {
  const g = GAMES[r.game] ? r.game : "ygo", D = dataFor(g), sig = r.updated_at + (D ? "+" : "-");
  const c0 = ACC_MAP.get(r); if (c0 && c0.sig === sig) return c0.it;
  const x = r.extra || {}, key = r.card_key || "", i = key.indexOf("-");
  let cm = r.cm_id || x.cm || 0;
  if (!cm && D && !x.sealed) {   // version de ce code dans la base du jour : même rareté, sinon même carte (comme pc/store.js › version)
    const cs = candidatesFor(key, g), v = cs.find((c) => c.rarity === r.rarity) || cs.find((c) => c.card === x.card) || cs[0];
    if (v) cm = v.cm;
  }
  const it = { id: "ci:" + r.id, game: g, key, code: r.code || key, prefix: i > 0 ? key.slice(0, i) : key, cn: i > 0 ? key.slice(i + 1) : "",
    card: x.card ?? null, nameEN: x.nameEN || r.name || "", nameFR: x.nameFR || r.name || x.nameEN || "", set: r.set_name || "", rarity: r.rarity || "", cm,
    lang: r.lang || "French", condition: r.condition || "", firstEd: !!r.first_ed, foil: !!r.foil, signed: !!r.signed, qty: r.qty,
    price: r.price == null ? "" : String(r.price), comment: r.comment || "", createdAt: Date.parse(r.created_at) || 0, sealed: x.sealed || undefined, status: r.status, cands: [] };
  ACC_MAP.set(r, { sig, it }); return it;
}
let accList = null;
/** Cartes de « Ma collection » (vendues exclues, comme les totaux du site). */
function accItems() {
  const sig = ACC.ver + ":" + Object.keys(EXTRA).length + ":" + !!DATA;
  if (accList?.sig !== sig) accList = { sig, list: ACC.rows.filter((r) => r.status !== "vendu").map(accItem) };
  return accList.list;
}
/** Nombre de cartes et cote de la collection (cote du jour × quantité, vendues exclues) : les totaux du site. */
function accTotals(list = accItems()) {
  let n = 0, v = 0, priced = 0;
  for (const it of list) { n += it.qty; const p = cmPrice(it.cm); if (p) { v += p.lo * it.qty; priced += it.qty; } }
  return { n, v, priced };
}
const accRowOf = (id) => ACC.rows?.find((r) => r.id === id);
/* ---- historique des actions sur la collection (core/historique.js), commun avec le site ---- */
let journalApp = null;
const jApp = () => journalApp || (sb ? (journalApp = creerJournal(sb, "appli")) : null);
async function ciInsert(CI, rows, o) { const r = await CI.insertRows(sb, rows, o); jApp()?.ajout(r); return r; }
let histListe = null;
async function renderHistApp(recharger = true) {
  const el = $("histApp"); if (!el) return;
  if (recharger) { el.innerHTML = `<p class="muted small">…</p>`; try { await jApp()?.fermer(); histListe = user ? await histLister(sb, 80) : []; } catch (e) { el.innerHTML = `<p class="muted small">${esc(_t("core.histIndispo", e.message || e))}</p>`; return; } }
  const quand = (t) => new Date(t).toLocaleString(LOCALE, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  el.innerHTML = `<p class="muted small">${_t("core.histAide")}</p>` + (histListe.length ? histListe.map((e) => `<div class="hist-row${e.annule_at ? " done" : ""}"><span><b>${esc(e.label)}</b><small>${quand(e.at)} · ${esc(e.source === "site" ? _t("core.histSite") : _t("core.histAppli"))}${e.annule_at ? " · " + _t("core.histAnnulee") : ""}</small></span>${e.annule_at ? "" : `<button class="chip" type="button" data-hist="${esc(e.id)}">${_t("core.histAnnuler")}</button>`}</div>`).join("") : `<p class="muted small">${_t("core.histVide")}</p>`);
}
document.addEventListener("click", async (ev) => {
  const b = ev.target.closest("#histApp [data-hist]"); if (!b) return;
  const e = histListe?.find((x) => x.id === b.dataset.hist); if (!e || !confirm(_t("core.histConfirmer", e.label, histN(e)))) return;
  b.disabled = true;
  try { const n = await histAnnuler(sb, e, "appli"); toast(_t("core.histFait", n)); accLoad(true); } catch (err) { toast(_t("core.histErreur", err.message || err)); }
  renderHistApp();
});
/** Modifie une ligne (comme pc/store.js › patch) : changements groupés, envoyés une demi-seconde après le dernier. */
let accFlushT;
function accPatch(r, ch) {
  const now = new Date().toISOString();
  jApp()?.avant(r, ch);   // historique des actions (annulable, Réglages › Historique)
  Object.assign(r, ch, { updated_at: now });
  ACC.pending.set(r.id, { ...(ACC.pending.get(r.id) || {}), ...ch, updated_at: now });
  clearTimeout(accFlushT); accFlushT = setTimeout(accFlush, 500);
  accSave(); accChanged();
}
async function accFlush() {
  const todo = [...ACC.pending]; if (!todo.length) return;
  const byCh = new Map();
  for (const [id, ch] of todo) { const k = JSON.stringify(ch); if (!byCh.has(k)) byCh.set(k, { ch, ids: [] }); byCh.get(k).ids.push(id); }
  try {
    const CI = await accMod();
    for (const [k, { ch, ids }] of byCh) { await CI.updateRows(sb, ch, ids); for (const id of ids) if (JSON.stringify(ACC.pending.get(id)) === k) ACC.pending.delete(id); }
  } catch (e) { console.warn(e); toast(_t("app.modificationNonEnregistreeSurTon")); clearTimeout(accFlushT); accFlushT = setTimeout(accFlush, 8000); }
}
document.addEventListener("visibilitychange", () => { if (document.hidden && ACC.pending.size) { clearTimeout(accFlushT); accFlush(); } });
async function accDelete(ids) {
  const set = new Set(ids);
  ACC.rows = ACC.rows.filter((r) => !set.has(r.id)); for (const id of ids) ACC.pending.delete(id);
  accSave(); accChanged();
  try { await (await accMod()).softDelete(sb, ids); } catch (e) { toast(_t("app.suppressionNonEnregistree") + (e.message || e)); ACC.fetched = 0; accLoad(true); }
}

/* ----- sessions à ranger : même règle que le site (core/collection.js) ----- */
let rangerMemo = null;
function rangerLeft() {
  if (!accOn() || !ACC.sessions || !ACC.ci) return [];
  if (rangerMemo?.ver !== ACC.ver) rangerMemo = { ver: ACC.ver, left: ACC.ci.sessionsLeft(ACC.sessions, ACC.rows) };
  return rangerMemo.left;
}
function renderRanger() {
  const left = rangerLeft(), n = left.length;
  for (const id of ["homeRanger", "hubRanger"]) {
    const el = $(id); if (!el) continue;
    el.hidden = !n; if (!n) continue;
    el.querySelector("b").textContent = _t("app.sessionPasEncoreRangeeDans", n, n > 1 ? "s" : "", n > 1 ? "s" : "");
    el.querySelector("span").textContent = left.slice(0, 2).map((s) => `« ${s.name || _t("app.sessionSansNom")} »`).join(", ") + (n > 2 ? "…" : "") + _t("app.copieLeursCartesDansLa");
    const b = el.querySelector("button"); b.disabled = ACC.busy; b.textContent = ACC.busy ? _t("app.rangement") : _t("app.ranger2");
  }
}
/** Copie les cartes des sessions pas encore rangées dans la collection (même règle que « Ranger » du site).
    Si la session en cours en fait partie, une nouvelle session est commencée pour les prochains scans. */
async function rangerSessions() {
  if (!accOn() || ACC.busy) return;
  ACC.busy = true; renderRanger();
  try {
    while (syncing) await sleep(200);   // les dernières cartes scannées d'abord sur le compte
    clearTimeout(syncTimer); await sync();
    await accLoad(true);
    const CI = await accMod(), left = CI.sessionsLeft(ACC.sessions || [], ACC.rows || []);
    if (!left.length) { toast(_t("app.toutEstDejaRange")); return; }
    const ids = left.map((s) => s.id), n = await CI.storeSessions(sb, ids, (rows) => ciInsert(CI, rows, { uid }));
    const fresh = ids.includes(current.id) && items.length > 0;
    if (fresh) { const s = newSession(); sessions.unshift(s); switchSession(s); renderSessionBar(); }
    ACC.fetched = 0; await accLoad(true);
    toast(_t("app.carteRangeeDansTaCollection", n, n > 1 ? "s" : "", n > 1 ? "s" : "", fresh ? _t("app.nouvelleSessionPourTesProchains") : ""), 4000);
  } catch (e) { toast(_t("app.rangementInterrompu") + (e.message || e)); }
  finally { ACC.busy = false; renderRanger(); }
}
for (const id of ["homeRangerBtn", "hubRangerBtn"]) $(id).addEventListener("click", (e) => { e.stopPropagation(); rangerSessions(); });

/* ----- "Ma collection": every session merged, one line per card version and language ----- */
// A card with its own price (imported from a Cardmarket CSV, or typed in) stays on its own line, with that price;
// scanned copies (no price of their own) are grouped apart and show the Cardmarket price.
const colKey = (it) => [gameOf(it), typeof it.cm === "number" && it.cm ? it.cm : it.key, it.rarity, it.lang, it.firstEd, !!it.foil, ownPrice(it) ?? ""].join("|");
function collection() {
  if (accOn()) return accItems();
  const map = new Map();
  for (const s of sessions) for (const it of s.items) {
    const k = colKey(it);
    let e = map.get(k);
    if (!e) { e = { ...it, id: "col:" + k, qty: 0, createdAt: 0, sessionsIn: [] }; map.set(k, e); }
    else mergePhotos(e, it); // the collection line shows the pictures from every session
    e.qty += it.qty; e.createdAt = Math.max(e.createdAt, it.createdAt || 0);
    const si = e.sessionsIn.find((x) => x.s === s); if (si) si.qty += it.qty; else e.sessionsIn.push({ s, qty: it.qty });
  }
  return [...map.values()];
}
/* ----- one game at a time in the lists (logos above the list): the numbers and the CSV export follow it ----- */
let listGame = GAMES[settings.listGame] ? settings.listGame : "all";
const listSource = () => { const src = listMode === "collection" ? collection() : items; return listGame === "all" || listMode === "sale" ? src : src.filter((it) => gameOf(it) === listGame); };
function renderListGames() {
  const all = listMode === "collection" ? collection() : items, n = {};
  for (const it of all) n[gameOf(it)] = (n[gameOf(it)] || 0) + it.qty;
  $("listGames").querySelectorAll("[data-lgame]").forEach((b) => {
    const g = b.dataset.lgame; b.classList.toggle("on", g === listGame);
    const c = n[g] || 0; b.dataset.count = g === "all" || !c ? "" : c >= 10000 ? Math.floor(c / 1000) + "k" : c >= 1000 ? (c / 1000).toFixed(1).replace(".", ",") + "k" : String(c);
    b.classList.toggle("empty", g !== "all" && !n[g]);
  });
  $("listGames").hidden = listMode === "history";
}
$("listGames").addEventListener("click", (e) => {
  const b = e.target.closest("[data-lgame]"); if (!b || b.dataset.lgame === listGame) return;
  listGame = b.dataset.lgame; settings.listGame = listGame; store.set("cs-settings", settings);
  selected.clear(); showMax = PAGE; renderList();
});

function visibleItems(list) {
  const q = fold(query);
  let out = list.filter((it) => {
    if (q && !fold(`${it.nameFR} ${it.nameEN} ${it.code} ${it.set}`).includes(q)) return false;
    if (filter === "todo") return !it.rarity;
    if (filter === "gem") return !!gemPrice(it);
    if (filter === "instock") return !!stockOf(it);
    if (filter === "photo") return !!it.photos?.length;
    if (filter.startsWith("game:")) return gameOf(it) === filter.slice(5);
    if (filter === "notstock") return !stockOf(it);
    if (filter.startsWith("rarity:")) { const [, g, ...r] = filter.split(":"); return gameOf(it) === g && !!it.rarity && !it.sealed && rarKey(it.rarity) === r.join(":"); }
    if (filter.startsWith("lang:")) return langView(it) === filter.slice(5);
    return true;
  });
  const by = {
    recent: listMode === "collection" ? (a, b) => b.createdAt - a.createdAt : null,
    priceDesc: (a, b) => unitPrice(b) - unitPrice(a),
    priceAsc: (a, b) => (unitPrice(a) < 0) - (unitPrice(b) < 0) || unitPrice(a) - unitPrice(b),
    name: (a, b) => a.nameFR.localeCompare(b.nameFR, "fr"),
    set: (a, b) => a.set.localeCompare(b.set, "fr") || a.code.localeCompare(b.code),
  }[sortBy];
  if (by) out = [...out].sort(by);
  return out;
}
/* « Afficher » : les raretés présentes dans la liste affichée, un groupe par jeu, les plus nombreuses d'abord */
const rarKey = (r) => /^(Version|Autre version) ·/.test(r) ? "Promo" : r.replace(/ n°\d+$/, "");   // One Piece : « SR n°1 », « SR n°2 »… = même rareté ; versions promo regroupées
function renderRarityFilter(src) {
  const sel = $("listFilter"), by = new Map();
  for (const x of src) if (x.rarity && !x.sealed) { const g = gameOf(x), m = by.get(g) || new Map(), k = rarKey(x.rarity); m.set(k, (m.get(k) || 0) + x.qty); by.set(g, m); }
  sel.querySelectorAll("optgroup.rar-og").forEach((o) => o.remove());
  const before = sel.querySelector('optgroup[label="Langue"]');
  for (const [g, m] of by) {
    const og = document.createElement("optgroup"); og.className = "rar-og"; og.label = by.size > 1 ? _t("app.rarete2", GAMES[g].name) : _t("app.rarete");
    for (const [r, n] of [...m].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "fr"))) og.append(new Option(`${r} (${n})`, `rarity:${g}:${r}`));
    sel.insertBefore(og, before);
  }
  if (![...sel.options].some((o) => o.value === filter)) filter = "all";
  sel.value = filter;
}
function renderList() {
  const curTotal0 = items.reduce((n, x) => n + x.qty, 0);
  $("tabCount").textContent = curTotal0; $("tabCount").classList.toggle("zero", !curTotal0);
  const hist = listMode === "history";
  $("view-list").classList.toggle("hist", hist); $("history").hidden = !hist;
  if (hist) { selecting = false; renderBulkBar(); renderHistory(); return; }
  const coll = listMode === "collection";
  renderListGames();
  const src = listSource();
  renderRarityFilter(src);
  const total = src.reduce((n, x) => n + x.qty, 0);
  const acc = coll && accOn();
  let value = 0, priced = 0;
  if (acc) ({ v: value, priced } = accTotals(src));   // collection du compte : la cote, comme les totaux du site
  else for (const x of src) { const p = itemPrice(x); if (p && p.lo === p.hi) { value += p.lo * x.qty; priced += x.qty; } }
  const ownN = acc ? 0 : src.reduce((n, x) => n + (ownPrice(x) != null ? x.qty : 0), 0);
  const todo = src.filter((x) => !x.rarity).length;
  const curTotal = items.reduce((n, x) => n + x.qty, 0);
  $("tabCount").textContent = curTotal; $("tabCount").classList.toggle("zero", !curTotal);
  $("sessionTitle").closest(".title-box").hidden = coll; $("collTitle").hidden = !coll;
  $("selectBtn").querySelector("span").textContent = selecting ? _t("app.terminer") : _t("app.selectionner");
  if (!coll && document.activeElement !== $("sessionTitle")) { $("sessionTitle").value = current.name; growTitle(); }
  $("sessionDates").hidden = coll; $("switchSessionBtn").hidden = coll; $("clearBtn").hidden = coll;
  if (!coll) {
    const fmt = (t, o) => new Date(t).toLocaleString(LOCALE, o);
    const lastScan = items.reduce((m, x) => Math.max(m, x.createdAt || 0), 0);
    $("sessionDates").textContent = _t("app.commenceeLe", fmt(current.createdAt, { weekday: "long", day: "numeric", month: "long" }), fmt(current.createdAt, { hour: "2-digit", minute: "2-digit" }))
      + (lastScan ? _t("app.dernierAjoutLe", fmt(lastScan, { day: "numeric", month: "short" }), fmt(lastScan, { hour: "2-digit", minute: "2-digit" })) : "");
  }
  $("wipeBtn").hidden = !src.length || acc;   // la collection du compte se vide sur le site, pas d'ici
  $("wipeBtn").querySelector("span").textContent = wipeArmed ? (coll ? _t("app.confirmerToutSupprimer") : _t("app.confirmerViderLaSession")) : (coll ? _t("app.toutSupprimerCarteToutesSessions", total, total > 1 ? "s" : "") : _t("app.viderCetteSession"));
  $("statCards").textContent = total;
  $("statValue").textContent = priced ? eur(value).replace(/\s?€/, " €") : "—";
  $("statValueL").textContent = (ownN && ownN >= total * 0.5 ? _t("app.valeurTesPrix") : _t("app.coteEstimee")) + (priced && priced < total ? ` ${priced}/${total}` : "");
  $("statTodo").textContent = todo; $("statTodoBox").classList.toggle("has", todo > 0);
  fitText();
  $("exportNote").hidden = !todo;
  $("exportNote").textContent = _t("app.carteSansRareteChoisisLa", todo, todo > 1 ? "s" : "", todo > 1 ? _t("app.soientExportees") : _t("app.soitExportee"));
  const shown = visibleItems(src);
  $("listCount").hidden = shown.length === src.length || !src.length;
  $("listCount").textContent = shown.length ? _t("app.ligneSurAffichee", shown.length, shown.length > 1 ? "s" : "", src.length, shown.length > 1 ? "s" : "") : _t("app.aucuneCarteNeCorrespond2");
  $("empty").hidden = src.length > 0;
  $("empty").querySelector("p").textContent = coll ? _t("app.taCollectionEstVide") : _t("app.aucuneCarteDansCetteSession");
  $("view-list").classList.toggle("selecting", selecting);
  renderInsights(src, coll);
  renderBulkBar();
  $("moreBtn").hidden = shown.length <= showMax;
  $("moreBtn").textContent = _t("app.afficherDePlusRestantes", Math.min(PAGE, shown.length - showMax), shown.length - showMax);
  // affichage Liste / Grille (comme sur le site), gardé sur le téléphone
  const grid = settings.listView === "grid";
  $("list").classList.toggle("grid", grid);
  $("listView").querySelectorAll("[data-lv]").forEach((b) => { const on = b.dataset.lv === (grid ? "grid" : "list"); b.classList.toggle("on", on); b.setAttribute("aria-pressed", String(on)); });
  $("list").innerHTML = shown.slice(0, showMax).map((it) => {
    const isNew = !coll && Date.now() - it.createdAt < 1500, open = openId === it.id && !selecting, sel = selected.has(it.id);
    return `<div class="item ${it.rarity ? "" : "todo"} ${isNew ? "enter" : ""} ${sel ? "selected" : ""}" data-id="${esc(it.id)}">
      <button class="row-main" data-act="${selecting ? "pick" : "toggle"}" aria-expanded="${open}" ${selecting ? `aria-pressed="${sel}"` : ""}>
        ${selecting ? `<span class="pick" aria-hidden="true">${sel ? ico("check") : ""}</span>` : ""}
        ${thumb(it)}
        <span class="row-text">
          <span class="name">${esc(cardName(it))}</span>
          <span class="meta">${listMode === "sale" && !isSealed(it) ? `<span class="code">${esc(it.code)}</span>` : metaHtml(it)}</span>${listMode === "sale" ? saleNote(it) : ""}
        </span>
        <span class="row-side">
          ${priceHtml(it)}
          <span class="tags">${gemPrice(it) ? `<span class="tag gem" title="${_t("app.pepite")}">${ico("gem")}</span>` : ""}${stockTag(it)}${it.qty > 1 ? `<span class="tag qty">×${it.qty}</span>` : ""}${it.firstEd ? `<span class="tag ed">1re</span>` : ""}${it.foil ? `<span class="tag ed">Foil</span>` : ""}${listMode === "sale" ? `${flagSvg(langView(it))}${isSealed(it) ? "" : `<span class="lt-cond ${esc(it.condition)}">${esc(it.condition)}</span>`}${saleTag(it)}` : `<span class="tag">${LANG_SHORT[langView(it)] || ""}</span>${coll || isSealed(it) ? "" : `<span class="tag">${esc(it.condition)}</span>`}`}</span>
        </span>
      </button>
      ${open && !coll ? editPanel(it) : ""}
    </div>`;
  }).join("");
  renderSaleChrome();
}
/** Second line of a row: "MP20-FR167 · set", or for a sealed product "Display · Règne de Glace". */
const metaHtml = (it) => isSealed(it)
  ? `${esc(SEALED_TYPES[it.sealed]?.[0] || _t("app.scelle"))}${it.set && it.set !== SEALED_TYPES[it.sealed]?.[0] && it.set !== it.code.replace("-", "") ? ` · ${esc(it.set)}` : ""}${it.code ? ` · <span class="code">${esc(it.code)}</span>` : ""}`
  : `<span class="code">${esc(it.code)}</span> · ${esc(it.set)}`;
/** Sealed product: language, price, comment, own photo (shown in the list instead of the expansion logo). */
function sealedPanel(it) {
  return `<div class="edit">
    <label>${_t("app.langue")}<select data-f="lang">${LANGS.map((l) => `<option value="${l}" ${l === it.lang ? "selected" : ""}>${LANG_SHORT[l]}</option>`).join("")}</select></label>
    <label>${_t("app.prixDeVente2")}<input data-f="price" inputmode="decimal" placeholder="€" value="${esc(it.price)}"></label>
    <label class="full">${_t("app.commentaire")}<input data-f="comment" placeholder="—" value="${esc(it.comment)}"></label>
    ${it.nameFR !== it.nameEN ? `<p class="full muted small">${_t("app.cardmarket", esc(it.nameEN))}</p>` : ""}
    ${photoStrip(it)}
    ${marketLine(it)}
    <p class="full muted small scanned">${_t("app.ajouteLe", new Date(it.createdAt).toLocaleDateString(LOCALE, { day: "numeric", month: "long", year: "numeric" }), new Date(it.createdAt).toLocaleTimeString(LOCALE, { hour: "2-digit", minute: "2-digit" }))}</p>
    <div class="edit-row full">
      <span class="qty"><button data-act="minus" aria-label="${_t("app.retirerUnExemplaire")}">${ico("minus")}</button><span>${it.qty}</span><button data-act="plus" aria-label="${_t("app.ajouterUnExemplaire")}">${ico("plus")}</button></span>
      <button class="chip" data-act="ownphoto" aria-label="${_t("app.ajouterTaPhotoDuProduit")}">${_t("app.photo2", ico("camera"))}</button>
      ${marketLinks(it)}
      <button class="del" data-act="del" aria-label="${_t("app.supprimer")}">${ico("trash")}</button>
    </div>
  </div>`;
}
function editPanel(it) {
  if (isSealed(it)) return sealedPanel(it);
  refreshCands(it);
  return `<div class="edit">
    ${it.cands.length > 1 ? `<label class="full">${_t("app.rarete")}<select data-f="rarity">${it.rarity ? "" : `<option value="">${_t("app.choisir3")}</option>`}${it.cands.map((c) => `<option ${c.rarity === it.rarity ? "selected" : ""}>${esc(c.rarity)}</option>`).join("")}</select></label>` : ""}
    ${(() => { const row = versionRow(it); if (!row) return ""; const l = versionLabels(row);
      return `<label class="full">${_t("app.version")}<select data-f="ver">${versionTodo(it) ? `<option value="">${_t("app.choisir3")}</option>` : ""}${row[3].map((id, i) => `<option value="${id}" ${it.cm === id ? "selected" : ""}>${esc(l[i])}${cmPrice(id) ? ` · ${esc(pricePlain(cmPrice(id)))}` : ""}</option>`).join("")}</select></label>`; })()}
    <label>${_t("app.etat")}<select data-f="condition">${COND.map((c) => `<option ${c === it.condition ? "selected" : ""}>${c}</option>`).join("")}</select></label>
    <label>${_t("app.langue")}<select data-f="lang">${LANGS.map((l) => `<option value="${l}" ${l === it.lang ? "selected" : ""}>${LANG_SHORT[l]}</option>`).join("")}</select></label>
    <label>${_t("app.prixDeVente2")}<input data-f="price" inputmode="decimal" placeholder="€" value="${esc(it.price)}"></label>
    <label>${_t("app.commentaire")}<input data-f="comment" placeholder="—" value="${esc(it.comment)}"></label>
    ${stockLine(it)}
    ${photoStrip(it)}
    ${marketLine(it)}
    <p class="full muted small scanned">${_t("app.scanneeLe", new Date(it.createdAt).toLocaleDateString(LOCALE, { day: "numeric", month: "long", year: "numeric" }), new Date(it.createdAt).toLocaleTimeString(LOCALE, { hour: "2-digit", minute: "2-digit" }))}</p>
    <div class="edit-row full">
      <span class="qty"><button data-act="minus" aria-label="${_t("app.retirerUnExemplaire")}">${ico("minus")}</button><span>${it.qty}</span><button data-act="plus" aria-label="${_t("app.ajouterUnExemplaire")}">${ico("plus")}</button></span>
      ${FOIL_GAMES.includes(gameOf(it)) ? "" : `<button class="chip ${it.firstEd ? "on" : ""}" data-act="ed" aria-pressed="${it.firstEd}">${_t("app.1reEdition")}</button>`}
      ${foilBtn(it)}
      ${marketLinks(it)}
      <button class="del" data-act="del" aria-label="${_t("app.supprimer")}">${ico("trash")}</button>
    </div>
  </div>`;
}
function photoStrip(it) {
  const ps = (it.photos || []).map((id) => photoCache?.find((p) => p.id === id)).filter(Boolean);
  return ps.length ? `<div class="full photo-strip">${ps.map((p) => `<button type="button" class="ps" data-act="photo" data-photo="${p.id}"><img src="${blobUrl(p)}" alt="${_t("app.photo")}"></button>`).join("")}</div>` : "";
}
function stockLine(it) {
  const s = stockOf(it);
  return s ? `<p class="stock-line full">${_t("app.dejaDansTonStockCardmarket2", ico("stack"), s.n, s.lang && s.lang !== s.n ? _t("app.dontEn", s.lang, LANG_SHORT[it.lang] || "") : "")}</p>` : "";
}
const itemOf = (el) => items.find((x) => x.id === el.closest("[data-id]")?.dataset.id);
$("list").addEventListener("click", (e) => {
  const b = e.target.closest("button[data-act]"); if (!b) return;
  const a = b.dataset.act, rowId = b.closest("[data-id]")?.dataset.id;
  if (a === "toggle" && listMode === "collection") { openCardPage(rowId); return; }
  if (a === "toggle" && listMode === "sale") { openSaleCard(rowId); return; }
  if (a === "toggle") { openId = openId === rowId ? null : rowId; renderList(); return; }
  if (a === "pick") { selected.has(rowId) ? selected.delete(rowId) : selected.add(rowId); renderList(); return; }
  if (a === "photo") { openViewer(photoCache.findIndex((p) => p.id === b.dataset.photo)); return; }
  const it = itemOf(b); if (!it) return;
  if (a === "ownphoto") { pickOwnPhoto(it); return; }
  if (a === "plus") it.qty += 1;
  else if (a === "minus") { if (it.qty <= 1) return; it.qty -= 1; }
  else if (a === "ed") it.firstEd = !it.firstEd;
  else if (a === "foil") it.foil = !it.foil;
  else if (a === "del") { items = items.filter((x) => x !== it); openId = null; toast(_t("app.retiree", it.nameFR)); }
  saveItems(); renderLast();
});
$("list").addEventListener("change", (e) => {
  const f = e.target.dataset.f; const it = itemOf(e.target); if (!f || !it) return;
  if (f === "rarity") setRarity(it, e.target.value);
  else if (f === "ver") { if (e.target.value) it.cm = Number(e.target.value); }
  else if (f === "price") it.price = e.target.value.trim().replace(",", ".");
  else it[f] = e.target.value.trim();
  saveItems(); renderLast();
});
let searchT;
$("listSearch").addEventListener("input", (e) => { clearTimeout(searchT); searchT = setTimeout(() => { query = e.target.value; showMax = PAGE; renderList(); }, 120); });
$("listSort").addEventListener("change", (e) => { sortBy = e.target.value; showMax = PAGE; renderList(); });
$("listFilter").addEventListener("change", (e) => { filter = e.target.value; showMax = PAGE; renderList(); });
$("moreBtn").addEventListener("click", () => { showMax += PAGE; renderList(); });
$("statTodoBox").addEventListener("click", () => { filter = filter === "todo" ? "all" : "todo"; $("listFilter").value = filter; renderList(); });
const LIST_MODE_NAMES = { session: _t("app.session2"), collection: _t("app.maCollection3"), history: _t("app.historique") };
function setListMode(m) {
  listMode = m; openId = null; selecting = false; selected.clear(); showMax = PAGE;
  setListHub(false); $("listModeName").textContent = LIST_MODE_NAMES[m] || "";
  renderList(); $("view-list").scrollTop = 0;
}
/** "Liste" page: 3 big buttons (Sessions / Ma Collection / Historique) before the list itself. */
function setListHub(on) {
  $("view-list").classList.toggle("hub", on); $("view-list").classList.remove("sale-hub", "tidy-hub", "tidy");
  if (on) {
    if (listMode === "sale") listMode = "session";
    useRegular();
    selecting = false; selected.clear(); renderBulkBar();
    renderListHub(); renderSaleHubSubs(); renderTidySubs();
    renderHome();   // calcule l'en-tête de l'accueil (total, cote) et le recopie ici
    renderRanger(); accLoad();
    $("view-list").scrollTop = 0;
  }
}
$("listView").addEventListener("click", (e) => {
  const b = e.target.closest("[data-lv]"); if (!b) return;
  settings.listView = b.dataset.lv; store.set("cs-settings", settings); renderList();
});
// même animation que l'accueil : les bandes sortent sur le côté, puis la liste s'ouvre
let hubOut = 0;
$("listHub").addEventListener("click", (e) => {
  if (e.target.closest("[data-sale-back],[data-tidy-back]")) { setListHub(true); return; }
  const b = e.target.closest("[data-mode],[data-sale-hub],[data-sale-pf],[data-tidy-hub],[data-tidy]"); if (!b || hubOut) return;
  const go = () => { hubOut = 0; $("listHub").classList.remove("leaving");
    if (b.dataset.salePf) openSaleList(b.dataset.salePf); else if (b.hasAttribute("data-sale-hub")) openSaleHub();
    else if (b.hasAttribute("data-tidy-hub")) openTidyHub(); else if (b.dataset.tidy) openTidy(b.dataset.tidy); else setListMode(b.dataset.mode); };
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) { go(); return; }
  $("listHub").classList.add("leaving"); hubOut = setTimeout(go, 460);
});
$("listBackBtn").addEventListener("click", () => (listMode === "sale" ? openSaleHub() : setListHub(true)));

/* ----- Listes › « À ranger » : deux sous-menus (retour d'annotation du 8 déc.)
   À classer : cartes scannées dans les sessions, ni dans la collection du compte ni dans une liste de vente ;
     d'ici, chaque carte part dans la collection ou dans la liste de vente d'une plateforme.
   À ranger : cartes de la collection sans emplacement (classeur, boîte) ; d'ici, on leur donne un emplacement. */
const TIDY = { kind: "classer", list: [], max: 60, demo: false, done: new Set() };   // demo : aperçu sans compte (__cs.demoTidy), rien n'est envoyé
const tidyAcc = () => TIDY.demo || accOn();
const tidyHas = () => tidyAcc() && ACC.rows && ACC.ci;
function toClassify() {
  if (!tidyHas()) return [];
  const have = new Set(ACC.rows.map((r) => r.id)), done = ACC.ci.doneSessions(ACC.rows), out = [];
  for (const s of sessions) {
    if (done.has(s.id)) continue;   // session déjà rangée en entier
    for (const it of s.items) if (it.id && (it.key || it.code) && !it.classed && !TIDY.done.has(it.id) && !have.has(it.id) && !(it.ci && have.has(it.ci))) out.push({ it, s });
  }
  return out;
}
function toShelve() { return tidyHas() ? ACC.rows.filter((r) => r.status !== "vendu" && !r.deleted && r.qty > 0 && !r.location_id && locOf(r.comment)?.type !== "defined") : []; }
const nCards = (n) => _t("app.nCartes", n, n > 1 ? "s" : "");
/* ----- Listes › choix : Ma collection, Mise en vente, À ranger, sessions récentes, recherche partout ----- */
function renderListHub() {
  const coll = collection(), n = coll.reduce((t, x) => t + x.qty, 0);
  let v = 0; if (accOn()) v = accTotals().v; else for (const s of sessions) v += sessionStats(s).v;
  $("hubCollN").innerHTML = `${n}<small>${v ? esc(eur(v)) : ""}</small>`;
  const done = tidyHas() ? ACC.ci.doneSessions(ACC.rows) : null, left = new Map();
  if (done) for (const { it, s } of toClassify()) left.set(s.id, (left.get(s.id) || 0) + it.qty);
  const fmt = (t) => new Date(t || Date.now()).toLocaleDateString(LOCALE, { weekday: "short", day: "numeric", month: "short" });
  const list = [...sessions].sort((a, b) => (b === current) - (a === current) || (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0)).slice(0, 4);
  $("hubSes").innerHTML = list.map((s) => {
    const st = sessionStats(s), cur = s === current, k = left.get(s.id) || 0;
    const state = cur ? _t("app.enCours4") : fmt(s.updatedAt || s.createdAt);
    const extra = done ? (k ? _t("app.classer3", k) : done.has(s.id) ? _t("app.rangee2") : "") : "";
    return `<button class="hub-se${cur ? " on" : ""}" type="button" data-sid="${esc(s.id)}"><i class="dot"></i><span><b>${esc(s.name || _t("app.sessionSansNom"))}</b><small>${state} · ${nCards(st.n)}${extra}</small></span><em>${st.v ? esc(eur(st.v)) : ""}</em></button>`;
  }).join("") || `<p class="hub-empty">${_t("app.pasEncoreDeSessionTouche")}</p>`;
}
$("hubSes").addEventListener("click", (e) => {
  const b = e.target.closest("[data-sid]"); if (!b) return;
  const s = sessions.find((x) => x.id === b.dataset.sid); if (!s) return;
  switchSession(s); setListMode("session");
});
$("hubNewSes").addEventListener("click", () => { if (items.length) startNewSession(); setListMode("session"); });
// recherche dans toutes les listes : collection, sessions, listes de vente ; un résultat ouvre sa liste, filtrée
let hubSearchT, hubHits = [];
const normTxt = (t) => String(t || "").normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
function hubSearch(q) {
  const box = $("hubResults"), qn = normTxt(q.trim());
  $("hubBlocks").hidden = !!qn; box.hidden = !qn;
  if (!qn) return;
  const hit = (it) => normTxt(`${it.nameFR} ${it.nameEN} ${it.code} ${it.key}`).includes(qn);
  hubHits = [];
  for (const it of collection()) if (hit(it)) hubHits.push({ it, where: _t("app.maCollection"), open: { mode: "collection" } });
  for (const s of sessions) for (const it of s.items) if (hit(it)) hubHits.push({ it, where: s === current ? _t("app.enCours3", s.name) : s.name, open: { sid: s.id } });
  for (const pf of Object.keys(SALE_PF)) for (const it of saleSession(pf, false)?.items || []) if (hit(it)) hubHits.push({ it, where: _t("app.vente", SALE_PF[pf]), open: { pf } });
  box.innerHTML = hubHits.length ? hubHits.slice(0, 30).map((h, i) => `<button class="hub-hit" type="button" data-hit="${i}">${thumb(h.it)}<span><b>${esc(cardName(h.it))}</b><small><span class="code">${esc(h.it.code || "")}</span> · ${esc(h.where)}${h.it.qty > 1 ? ` · ×${h.it.qty}` : ""}</small></span><svg class="ico go"><use href="#i-chev"/></svg></button>`).join("")
    + (hubHits.length > 30 ? `<p class="hub-empty">${_t("app.autresResultatsPreciseTaRecherche", hubHits.length - 30)}</p>` : "")
    : `<p class="hub-empty">${_t("app.aucuneCarteNeCorrespond", esc(q.trim()))}</p>`;
}
$("hubSearch").addEventListener("input", (e) => { clearTimeout(hubSearchT); hubSearchT = setTimeout(() => hubSearch(e.target.value), 150); });
$("hubResults").addEventListener("click", (e) => {
  const b = e.target.closest("[data-hit]"); if (!b) return;
  const h = hubHits[+b.dataset.hit], q = $("hubSearch").value.trim(); if (!h) return;
  if (h.open.pf) openSaleList(h.open.pf);
  else if (h.open.sid) { const s = sessions.find((x) => x.id === h.open.sid); if (s) switchSession(s); setListMode("session"); }
  else setListMode("collection");
  query = q; $("listSearch").value = q; showMax = PAGE; renderList();
  $("hubSearch").value = ""; hubSearch("");
});
function renderTidySubs() {
  if (!tidyAcc()) { $("hubTidyN").textContent = ""; $("hubTidySub").textContent = _t("app.avecTonCompteClasserSans"); return; }
  const c = toClassify().reduce((t, x) => t + x.it.qty, 0), r = toShelve().reduce((t, x) => t + x.qty, 0);
  $("hubTidyN").textContent = c + r;
  $("hubTidySub").textContent = _t("app.classerSansEmplacement", c, r);
  $("tidySubClasser").textContent = c ? _t("app.niEnCollectionNiEn", nCards(c)) : _t("app.rienClasser");
  $("tidySubRanger").textContent = r ? _t("app.sansEmplacement2", nCards(r)) : _t("app.toutUnEmplacement");
}
function openTidyHub() {
  if (view !== "list") showView("list");
  setListHub(true); $("view-list").classList.add("tidy-hub"); $("view-list").scrollTop = 0;
  renderTidySubs(); accLoad();
}
function openTidy(kind) {
  setListHub(false); TIDY.kind = kind; TIDY.max = 60;
  $("view-list").classList.add("tidy"); $("view-list").scrollTop = 0;
  renderTidy(); accLoad();
}
const tidyLocOpts = (sel = "") => [...(ACC.locs || new Map())].sort((a, b) => a[1].localeCompare(b[1], "fr")).map(([id, n]) => `<option value="${esc(id)}"${id === sel ? " selected" : ""}>${esc(n)}</option>`).join("");
function tidyMeta(it) {
  return `<span class="code">${esc(it.code || it.key || "")}</span>${it.condition ? `<span class="lt-cond ${esc(it.condition)}">${esc(it.condition)}</span>` : ""}${flagSvg(it.lang)}${it.qty > 1 ? `<b>×${it.qty}</b>` : ""}`;
}
function renderTidy() {
  const box = $("tidyPane"), cls = TIDY.kind === "classer";
  const head = `<div class="list-back"><button class="btn small icon-only" data-tk="back" type="button" aria-label="${_t("app.retour2")}" title="${_t("app.retour2")}">${ico("back")}</button><span class="list-back-title">${cls ? _t("app.classer2") : _t("app.ranger")}</span></div>`;
  if (!tidyAcc()) { box.innerHTML = head + `<p class="tidy-empty">${_t("app.connecteToiDansReglagesCompte", cls ? _t("app.sansCompteToutesTesCartes") : _t("app.lesEmplacementsClasseursBoitesSont"), cls ? _t("app.classerTesCartes") : _t("app.lesRanger"))}</p>`; return; }
  if (!ACC.rows || !ACC.ci) { box.innerHTML = head + `<p class="tidy-empty">${_t("app.chargementDeTaCollection")}</p>`; return; }
  if (cls) {
    const L = TIDY.list = toClassify(), n = L.reduce((t, x) => t + x.it.qty, 0);
    box.innerHTML = head + (L.length ? `<p class="tidy-intro">${_t("app.scanneeQuiNeNiDans", nCards(n), n > 1 ? "s" : "", n > 1 ? "sont" : "est")}</p>
      <div class="tidy-bulk"><span>${_t("app.toutMettre")}</span><button class="chip" data-tk="all" data-to="coll" type="button">${_t("app.collection2", ico("box"))}</button>${Object.keys(SALE_PF).map((pf) => `<button class="chip pf" data-tk="all" data-to="${pf}" type="button" aria-label="${_t("app.toutEnVenteSur", SALE_PF[pf])}">${pfLogo(pf, 14)}</button>`).join("")}</div>
      <div class="tidy-list">${L.slice(0, TIDY.max).map(({ it, s }, i) => `<div class="tidy-row">${thumb(it)}<div class="tidy-main"><b>${esc(cardName(it))}</b><span class="tidy-meta">${tidyMeta(it)}</span><small>${esc(s.name || _t("app.session2"))}</small></div>
        <div class="tidy-acts"><button class="chip" data-tk="one" data-i="${i}" data-to="coll" type="button" title="${_t("app.dansMaCollection")}">${ico("box")}</button>${Object.keys(SALE_PF).map((pf) => `<button class="chip pf" data-tk="one" data-i="${i}" data-to="${pf}" type="button" title="${_t("app.enVenteSur", SALE_PF[pf])}">${pfLogo(pf, 13)}</button>`).join("")}</div></div>`).join("")}</div>
      ${L.length > TIDY.max ? `<button class="btn small tidy-more" data-tk="more" type="button">${_t("app.afficherPlus", L.length - TIDY.max)}</button>` : ""}`
      : `<p class="tidy-empty">${_t("app.toutEstClasseChaqueCarte")}</p>`);
    return;
  }
  const L = TIDY.list = toShelve(), n = L.reduce((t, x) => t + x.qty, 0), opts = tidyLocOpts();
  const add = `<form class="tidy-newloc" data-tk="newloc"><input name="loc" placeholder="${_t("app.nouvelEmplacementExClasseur3")}" aria-label="${_t("app.nouvelEmplacement")}" maxlength="40"><button class="btn small" type="submit">${_t("app.creer", ico("plus"))}</button></form>`;
  box.innerHTML = head + (L.length ? `<p class="tidy-intro">${_t("app.deTaCollectionSansEmplacement", nCards(n))}</p>
    ${opts ? `<div class="tidy-bulk"><span>${_t("app.toutRangerDans")}</span><select data-tk="allsel" aria-label="${_t("app.emplacementPourTout")}"><option value="">${_t("app.choisir2")}</option>${opts}</select><button class="chip" data-tk="allgo" type="button">${ico("check")} OK</button></div>` : `<p class="tidy-intro">${_t("app.tuAsPasEncoreEmplacement")}</p>`}
    ${add}
    <div class="tidy-list">${L.slice(0, TIDY.max).map((r, i) => { const it = accItem(r); return `<div class="tidy-row">${thumb(it)}<div class="tidy-main"><b>${esc(cardName(it))}</b><span class="tidy-meta">${tidyMeta(it)}</span>${r.comment ? `<small>${esc(r.comment)}</small>` : ""}</div>
      <div class="tidy-acts">${opts ? `<select data-tk="loc" data-i="${i}" aria-label="${_t("app.emplacement2")}"><option value="">${_t("app.rangerDans")}</option>${opts}</select>` : ""}</div></div>`; }).join("")}</div>
    ${L.length > TIDY.max ? `<button class="btn small tidy-more" data-tk="more" type="button">${_t("app.afficherPlus", L.length - TIDY.max)}</button>` : ""}`
    : `<p class="tidy-empty">${_t("app.toutEstRangeChaqueCarte")}</p>${add}`);
}
async function classToColl(list) {
  const CI = await accMod();
  const rows = list.map(({ it, s }) => ({ ...CI.fromSession(it, s.id), source: "classer:" + s.id }));
  if (TIDY.demo) { for (const { it } of list) TIDY.done.add(it.id); renderTidy(); renderTidySubs(); toast(_t("app.demoDansTaCollection", nCards(rows.length))); return; }
  for (const { it } of list) it.classed = "coll";
  persist(); renderTidy();
  try { await ciInsert(CI, rows, { uid }); toast(_t("app.dansTaCollection", nCards(rows.reduce((t, r) => t + r.qty, 0)))); }
  catch (e) { for (const { it } of list) delete it.classed; persist(); toast(_t("app.nonEnregistre") + (e.message || e)); }
  ACC.fetched = 0; await accLoad(true); renderTidy();
}
function classToSale(list, pf) {
  if (TIDY.demo) { for (const { it } of list) TIDY.done.add(it.id); renderTidy(); renderTidySubs(); toast(_t("app.demoDansLaListe", SALE_PF[pf])); return; }
  const ss = saleSession(pf);
  for (const { it } of list) {
    const copy = { ...it, id: uid(), createdAt: Date.now() }; delete copy.ci; delete copy.classed;
    ss.items.unshift(copy); it.classed = pf;
  }
  saveSession(ss); renderTidy();
  toast(_t("app.dansLaListe", nCards(list.reduce((t, x) => t + x.it.qty, 0)), SALE_PF[pf]));
}
function shelve(rows, loc) {
  const now = new Date().toISOString();
  for (const r of rows) { Object.assign(r, { location_id: loc, updated_at: now }); ACC.pending.set(r.id, { ...(ACC.pending.get(r.id) || {}), location_id: loc, updated_at: now }); }
  if (!TIDY.demo) { clearTimeout(accFlushT); accFlushT = setTimeout(accFlush, 500); accSave(); } else ACC.pending.clear();
  accChanged();
  toast(_t("app.rangee", nCards(rows.reduce((t, r) => t + r.qty, 0)), rows.length > 1 ? "s" : "", ACC.locs?.get(loc) || ""));
}
$("tidyPane").addEventListener("click", (e) => {
  const b = e.target.closest("button[data-tk]"); if (!b) return;
  const k = b.dataset.tk, to = b.dataset.to;
  if (k === "back") { openTidyHub(); return; }
  if (k === "more") { TIDY.max += 60; renderTidy(); return; }
  if (k === "allgo") { const v = $("tidyPane").querySelector('[data-tk="allsel"]').value; if (v) shelve([...TIDY.list], v); else toast(_t("app.choisisAbordUnEmplacement")); return; }
  const list = k === "all" ? [...TIDY.list] : k === "one" ? [TIDY.list[+b.dataset.i]].filter(Boolean) : [];
  if (!list.length) return;
  if (to === "coll") classToColl(list); else if (SALE_PF[to]) classToSale(list, to);
});
$("tidyPane").addEventListener("change", (e) => {
  const sel = e.target.closest('select[data-tk="loc"]'); if (!sel || !sel.value) return;
  const r = TIDY.list[+sel.dataset.i]; if (r) shelve([r], sel.value);
});
$("tidyPane").addEventListener("submit", async (e) => {
  e.preventDefault();
  const f = e.target.closest('[data-tk="newloc"]'), name = f?.loc.value.trim(); if (!name) return;
  const row = { id: uid(), name, kind: /classeur/i.test(name) ? "classeur" : "boite", comment: "", position: ACC.locs?.size || 0, updated_at: new Date().toISOString(), deleted: false };
  const { error } = TIDY.demo ? {} : await sb.from("locations").upsert(row);
  if (error) { toast(_t("app.emplacementNonCree") + error.message); return; }
  setLocRows([...(ACC.locRows || []), row]); renderTidy(); toast(_t("app.emplacementCree", name));
});
/** From "Ma collection": open the session and scroll to (and unfold) that card. */
function openCardInSession(s, key) {
  listMode = "session"; switchSession(s); setListMode("session");
  const card = key.split("|").slice(0, 2).join("|");
  const target = items.find((x) => colKey(x) === key) || items.find((x) => colKey(x).startsWith(card + "|")); if (!target) return;
  if (!visibleItems(listSource()).includes(target)) {
    query = ""; $("listSearch").value = ""; filter = "all"; $("listFilter").value = "all";
    if (listGame !== "all" && gameOf(target) !== listGame) listGame = "all";
  }
  const idx = visibleItems(listSource()).indexOf(target);
  if (idx >= showMax) showMax = Math.ceil((idx + 1) / PAGE) * PAGE;
  openId = target.id; renderList();
  const row = $("list").querySelector(`[data-id="${CSS.escape(target.id)}"]`); if (!row) return;
  // on phones a scroll made in the same frame as the re-render can be lost: do it again once laid out
  const go = () => { if (!row.isConnected) return; const sc = $("view-list"), r = row.getBoundingClientRect(); sc.scrollTop = Math.max(0, sc.scrollTop + r.top - Math.max(80, (innerHeight - r.height) / 3)); };
  go(); requestAnimationFrame(() => requestAnimationFrame(go)); setTimeout(go, 250);
  row.classList.add("flash"); setTimeout(() => row.classList.remove("flash"), 1600);
}

/* ----- product page (from "Ma collection"): one card on its own page, same edits as in a session ----- */
let cardPg = null, collScroll = 0;
function openCardPage(colId) {
  if (colId.startsWith("ci:")) { collScroll = $("view-list").scrollTop; cardPg = { ci: colId.slice(3) }; showView("card"); renderCardPage(); return; }
  const key = colId.slice(4);
  const s = sessions.find((x) => x === current && x.items.some((y) => colKey(y) === key)) || sessions.find((x) => x.items.some((y) => colKey(y) === key));
  if (!s) return;
  collScroll = $("view-list").scrollTop;
  cardPg = { sid: s.id, id: s.items.find((y) => colKey(y) === key).id, key };
  showView("card"); renderCardPage();
}
function cardCtx() { const s = sessions.concat(saleSess).find((x) => x.id === cardPg?.sid); return { s, it: s?.items.find((x) => x.id === cardPg.id) }; }
function closeCardPage() {
  cardPg = null; showView("list", true); renderList();
  const sc = $("view-list"); sc.scrollTop = collScroll; requestAnimationFrame(() => (sc.scrollTop = collScroll));
}
function renderCardPage() {
  if (cardPg?.ci) { renderAccCard(); return; }
  if (cardPg?.sale) { renderSaleCard(); return; }
  const { s, it } = cardCtx();
  if (!it) { closeCardPage(); return; }
  cardPg.key = colKey(it);
  const copies = sessions.map((x) => ({ s: x, it: x.items.find((y) => colKey(y) === cardPg.key) })).filter((x) => x.it);
  const total = copies.reduce((n, x) => n + x.it.qty, 0);
  $("cardPage").innerHTML = `
    <div class="card-hero">
      ${thumb(it, true)}
      <div class="card-hero-txt">
        <h1 class="card-name">${esc(cardName(it))}</h1>
        <span class="meta">${metaHtml(it)}</span>
        ${otherName(it) ? `<span class="muted small">${esc(otherName(it))}</span>` : ""}
        <span class="tags">${it.rarity ? `<span class="tag">${esc(it.rarity)}</span>` : `<span class="tag warn">${_t("app.rareteChoisir2")}</span>`}${gemPrice(it) ? `<span class="tag gem" title="${_t("app.pepite")}">${ico("gem")}</span>` : ""}</span>
      </div>
      ${priceHtml(it)}
    </div>
    <p class="muted small card-count">${_t("app.exemplaireDansTaCollection", total, total > 1 ? "s" : "", copies.length > 1 ? _t("app.repartiDansSessions", total > 1 ? "s" : "", copies.length) : "")}</p>
    ${copies.length > 1 ? `<div class="chips card-sess">${copies.map((o) => `<button class="chip ${o.s === s ? "on" : ""}" data-act="csess" data-sid="${o.s.id}">${esc(o.s.name)} · ×${o.it.qty}</button>`).join("")}</div>` : ""}
    ${stockSpots(it, it.ci)}
    <div class="item card-item ${it.rarity ? "" : "todo"}" data-id="${esc(it.id)}">${editPanel(it)}</div>
    <button class="btn sess-link" data-act="opensession" type="button">${ico("stack")}<span>${_t("app.session", esc(s.name))}</span>${ico("chev")}</button>`;
}
/** Run an edit in the card's own session (it may not be the current one), then save it. */
function cardEdit(fn) {
  const { s, it } = cardCtx(); if (!it) return;
  const cur = current; current = s; items = s.items;
  try { fn(it); } finally { s.items = items; current = cur; items = cur.items; }
  if (lastAdded && !items.some((x) => x.id === lastAdded.id)) lastAdded = null;
  saveSession(s); renderLast(); renderCardPage();
}
$("cardPage").addEventListener("click", (e) => {
  const b = e.target.closest("button[data-act]"); if (!b || !cardPg) return;
  if (b.dataset.act === "spot") { cardPg = { ci: b.dataset.ci }; renderCardPage(); $("view-card").scrollTop = 0; return; }
  if (cardPg.ci) { accCardClick(b); return; }
  const a = b.dataset.act, { s, it } = cardCtx(); if (!it) return;
  if (cardPg.sale && saleCardClick(a, b, s, it)) return;
  if (a === "csess") { const o = sessions.find((x) => x.id === b.dataset.sid), c = o?.items.find((y) => colKey(y) === cardPg.key); if (c) { cardPg.sid = o.id; cardPg.id = c.id; renderCardPage(); } return; }
  if (a === "photo") { openViewer(photoCache.findIndex((p) => p.id === b.dataset.photo)); return; }
  if (a === "ownphoto") { pickOwnPhoto(it, s); return; }
  if (a === "opensession") { const key = colKey(it); cardPg = null; showView("list", true); openCardInSession(s, key); return; }
  if (a === "del") { toast(_t("app.retiree", it.nameFR)); cardEdit(() => { items = items.filter((x) => x !== it); }); return; }
  cardEdit(() => {
    if (a === "plus") it.qty += 1;
    else if (a === "minus") { if (it.qty > 1) it.qty -= 1; }
    else if (a === "ed") it.firstEd = !it.firstEd;
    else if (a === "foil") it.foil = !it.foil;
  });
});
$("cardPage").addEventListener("change", (e) => {
  const f = e.target.dataset.f; if (!f || !cardPg) return;
  if (cardPg.ci) { accCardChange(f, e.target.value); return; }
  cardEdit((it) => {
    if (f === "rarity") {
      setRarity(it, e.target.value);
      if (!items.includes(it)) { const twin = items.find((x) => mergeKey(x) === mergeKey(it)); if (twin) cardPg.id = twin.id; }
    } else if (f === "ver") { if (e.target.value) it.cm = Number(e.target.value); }
    else if (f === "price") it.price = e.target.value.trim().replace(",", ".");
    else it[f] = e.target.value.trim();
  });
});
$("cardBackBtn").addEventListener("click", closeCardPage);
/* fiche d'une ligne de la collection du compte : mêmes réglages que dans une session, plus le statut de vente */
const ST_NAMES = { collection: _t("app.collection"), avendre: _t("app.vendre"), cm: _t("app.enVenteCardmarket"), ebay: _t("app.enVenteEbay"), vinted: _t("app.enVenteVinted"), vendu: _t("app.vendue") };
/* ----- Emplacements dans les commentaires (core/locations.js, même règle que le site) -----
   Les commentaires restent libres ; « A-12 » est lu comme un emplacement défini si A est le code d'un emplacement du compte,
   comme un emplacement possible si le code revient avec plusieurs pages, sinon c'est une note. */
function setLocRows(rows) {
  ACC.locRows = (rows || []).filter((l) => !l.deleted).sort((a, b) => (a.position ?? 0) - (b.position ?? 0));
  ACC.locs = new Map(ACC.locRows.map((l) => [l.id, l.name]));
  ACC.locIdx = locIndex(ACC.locRows); LOCST = null;
}
let LOCST = null;
const locChoices = () => cleanChoices(TIDY.demo ? TIDY.locChoices : user?.user_metadata?.loc_choices);
function locCtx() {
  const choices = locChoices(), fk = JSON.stringify(choices.fmt);
  if (!LOCST || LOCST.ver !== ACC.ver || LOCST.rows !== ACC.rows || LOCST.fk !== fk) LOCST = { ver: ACC.ver, rows: ACC.rows, fk, stats: commentStats(ACC.rows || [], choices.fmt) };
  return { index: ACC.locIdx || new Map(), stats: LOCST.stats, choices };
}
const locOf = (comment) => (ACC.rows ? readLocation(comment, locCtx()) : null);
async function saveLocChoices(ch) {
  ch = cleanChoices(ch); LOCST = null;
  if (TIDY.demo) { TIDY.locChoices = ch; renderLocSettings(); return; }
  if (!user || !sb) return;
  user = { ...user, user_metadata: { ...(user.user_metadata || {}), loc_choices: ch } };
  renderLocSettings(); accChanged();
  const { error } = await sb.auth.updateUser({ data: { loc_choices: ch } });
  if (error) toast(_t("app.choixNonEnregistre") + error.message);
}
async function saveLocRow(row) {
  const now = new Date().toISOString(), r = { id: row.id || uid(), name: row.name, kind: row.kind || "boite", comment: row.comment || "", position: row.position ?? (ACC.locRows?.length || 0), updated_at: now, deleted: false };
  if (!TIDY.demo) { const { error } = await sb.from("locations").upsert(r); if (error) { toast(_t("app.emplacementNonEnregistre") + error.message); return null; } }
  setLocRows([...(ACC.locRows || []).filter((l) => l.id !== r.id), r]); accChanged(); renderLocSettings();
  return r;
}
let LOCALL = false, LOCOWN = false;
function locNextSave() {
  const code = $("locNextCode")?.value || "", page = $("locNextPage")?.value || "", slot = $("locNextSlot")?.value || "";
  settings.comment = code ? formatLoc(code, page, slot, locChoices().fmt) : "";
  store.set("cs-settings", settings); $("setComment").value = settings.comment;
  renderLocSettings();
}
function renderLocSettings() {
  const box = $("locBody"); if (!box) return;
  if (!(accOn() || TIDY.demo) || !ACC.rows) { box.innerHTML = `<p class="muted small">${user ? _t("app.chargementDeTaCollection") : _t("app.connecteToiPourVoirEt")}</p>`; return; }
  const { index, stats, choices } = locCtx(), pot = potentialList(stats, index, choices);
  const nIn = (l) => { const code = String(l.comment || "").trim().toUpperCase(); let n = 0; for (const r of ACC.rows) if (r.status !== "vendu" && (r.location_id === l.id || (code && parseComment(r.comment, choices.fmt)?.key === code))) n += r.qty; return n; };
  const KIND = { classeur: _t("app.classeur3"), boite: _t("app.boite"), deck: "Deck", autre: _t("app.autre") };
  const test = box.querySelector("#locTest")?.value || "";
  const fmt = choices.fmt, fid = fmtId(fmt), sepTxt = { "-": "tiret", " ": "espace", ".": "point", "/": "barre", "_": _t("app.tiretBas"), "": _t("app.colle") };
  const ex = (f) => formatLoc("A", 12, 3, f);
  const codes = (ACC.locRows || []).filter((l) => String(l.comment || "").trim());
  const cur = parseComment(settings.comment || "", fmt), curLoc = cur && index.get(cur.key);
  box.innerHTML = `
    <p class="loc-h">${_t("app.tonFormat")} <span>${_t("app.commentTuEcrisUnEmplacement")}</span></p>
    <div class="chips loc-fmts">${FORMATS.map((f) => `<button class="chip${fid === f.id ? " on" : ""}" type="button" data-fmt="${f.id}">${esc(f.ex)}</button>`).join("")}<button class="chip${fid === "custom" ? " on" : ""}" type="button" data-fmt="custom">${_t("app.leMien")}</button></div>
    <div class="loc-fmt-own"${fid === "custom" || LOCOWN ? "" : " hidden"}><label class="field">${_t("app.ecrisUnExempleDeTon")}<input id="locOwn" type="text" placeholder="${_t("app.ex7Cm30402")}" autocomplete="off" value="${fid === "custom" ? esc(ex(fmt)) : ""}"></label><div class="loc-res" id="locOwnRes"></div></div>
    <p class="muted small loc-fmt-txt">${_t("app.exempleCodePage12Separateur", esc(ex(fmt)), fmt.slot ? _t("app.caseTrois") : "", sepTxt[fmt.sep] || fmt.sep, fmt.sep === "" ? _t("app.leCodeEstAlorsFait") : _t("app.leCodePeutContenirDes"))}</p>
    <p class="loc-h">${_t("app.prochainsAjouts")} <span>${_t("app.commentaireMisSurLesCartes")}</span></p>
    ${codes.length ? `<div class="loc-next"><select id="locNextCode" aria-label="${_t("app.emplacementDesProchainsAjouts")}"><option value="">${_t("app.aucun")}</option>${codes.map((l) => `<option value="${esc(l.comment)}"${curLoc === l ? " selected" : ""}>${esc(l.comment)} · ${esc(l.name)}</option>`).join("")}</select>
      <input id="locNextPage" type="number" inputmode="numeric" min="0" placeholder="${_t("app.page")}" value="${cur?.page ?? ""}"${curLoc ? "" : " disabled"}>${fmt.slot ? `<input id="locNextSlot" type="number" inputmode="numeric" min="0" placeholder="${_t("app.case")}" value="${cur?.slot ?? ""}"${curLoc ? "" : " disabled"}>` : ""}</div>
      <p class="muted small" id="locNextTxt">${settings.comment ? _t("app.lesCartesScanneesAurontLe", esc(settings.comment)) : _t("app.lesCartesScanneesAurontPas")}</p>`
      : `<p class="muted small">${_t("app.ajouteUnCodeUnEmplacement")}</p>`}
    <label class="field">${_t("app.testeUnCommentaire")}<input id="locTest" type="text" placeholder="${_t("app.ex12Abime")}" autocomplete="off" value="${esc(test)}"></label>
    <div class="loc-res" id="locRes"></div>
    <p class="loc-h">${_t("app.tesEmplacements")} <span>${_t("app.codeAuDebutDuCommentaire")}</span></p>
    ${ACC.locRows?.length ? ACC.locRows.map((l) => `<div class="loc-row"><input class="loc-code" data-code="${esc(l.id)}" value="${esc(l.comment || "")}" placeholder="${_t("app.code")}" maxlength="12" aria-label="${_t("app.codeDe", esc(l.name))}"><span class="loc-n"><b>${esc(l.name)}</b><small>${KIND[l.kind] || _t("app.emplacement2")} · ${nCards(nIn(l))}${l.comment ? "" : _t("app.sansCodeAjouteEnUn")}</small></span></div>`).join("") : `<p class="muted small">${_t("app.aucunEmplacementPourInstant")}</p>`}
    ${pot.on.length ? `<p class="loc-h">${_t("app.emplacementsPossibles")} <span>${_t("app.trouveDansTesCommentaires", pot.on.length, pot.on.length > 1 ? "s" : "")}</span></p>
    ${pot.on.length > 1 ? `<button class="btn small" type="button" data-loc="makeall">${_t("app.toutDefinirCommeEmplacements", pot.on.length)}</button>` : ""}
    ${pot.on.slice(0, LOCALL ? 999 : 8).map((e) => `<div class="loc-row pot"><span class="loc-tag">${esc(e.label)}</span><span class="loc-n"><b>${nCards(e.n)}</b><small>${e.pages.size ? _t("app.pageEx", e.pages.size, e.pages.size > 1 ? "s" : "", esc(e.label), [...e.pages].sort((a, b) => a - b)[0]) : _t("app.sansPage")}</small></span>
      <span class="loc-acts"><button class="btn small primary" type="button" data-loc="make" data-key="${esc(e.key)}">${_t("app.ouiEmplacement")}</button><button class="btn small" type="button" data-loc="off" data-key="${esc(e.key)}">${_t("app.nonNote")}</button></span></div>`).join("")}
    ${pot.on.length > 8 ? `<button class="link-btn" type="button" data-loc="all">${LOCALL ? _t("app.voirMoins") : _t("app.voirTout", pot.on.length)}</button>` : ""}` : ""}
    ${pot.off.length ? `<p class="loc-h">${_t("app.pasDesEmplacements")} <span>${_t("app.gardesCommeSimplesNotes")}</span></p><div class="chips">${pot.off.map((e) => `<button class="chip" type="button" data-loc="undo" data-key="${esc(e.key)}">${_t("app.retablir", esc(e.label))}</button>`).join("")}</div>` : ""}`;
  locTestShow();
}
function locTestShow() {
  const v = $("locTest")?.value || "", res = $("locRes"); if (!res) return;
  if (!v.trim()) { res.className = "loc-res"; res.innerHTML = ""; return; }
  const L = locOf(v), p = parseComment(v, locChoices().fmt), rest = p ? v.trim().slice(v.trim().toUpperCase().indexOf(p.key) + p.key.length).replace(/^\s*[-_./ ]?\s*\d{0,4}\s*[·:,-]?\s*/, "").trim() : v.trim();
  res.className = "loc-res " + (L?.type === "defined" ? "ok" : L ? "maybe" : "no");
  res.innerHTML = L?.type === "defined" ? `${ico("check")}<span>${_t("app.emplacement3", esc(L.loc.name), L.page != null ? " · page " + L.page : "", rest ? ` · note « ${esc(rest)} »` : "")}</span>`
    : L ? `${ico("box")}<span>${_t("app.emplacementPossiblePasEncoreDefini", esc(L.label), L.page != null ? " · page " + L.page : "")}</span>`
    : `<span>${_t("app.simpleNote", p && (p.page != null || /\d/.test(p.key)) ? ` · <button class="link-btn" type="button" data-loc="on" data-key="${esc(p.key)}">${_t("app.estUnEmplacement", esc(p.label))}</button>` : "")}</span>`;
}
/* ----- Réglages : un menu de rubriques, puis une rubrique à la fois (plus besoin de tout faire défiler) ----- */
function setOpen(k) {
  const v = $("view-settings"), panel = k && v.querySelector(`section.panel[data-set="${k}"]`);
  v.classList.toggle("set-open", !!panel);
  v.querySelectorAll("section.panel").forEach((p) => p.classList.toggle("on", p === panel));
  if (panel) { $("setBackTitle").textContent = v.querySelector(`.set-row[data-set="${k}"] b`)?.textContent || (k === "hist" ? _t("core.histTitre") : _t("app.reglages")); if (k === "loc") renderLocSettings(); if (k === "hist") renderHistApp(); }
  else $("setSubAccount").textContent = user ? ($("accTitle").textContent || _t("app.compte")) + " · " + ($("homeSyncTxt").textContent === _t("app.sansCompte") ? _t("app.connecte2") : _t("app.synchronise3")) : _t("app.pasConnecteTesCartesRestent");
  v.scrollTop = 0;
}
$("setHub").addEventListener("click", (e) => { const b = e.target.closest("[data-set]"); if (b) setOpen(b.dataset.set); });
$("setBackBtn").addEventListener("click", () => setOpen(null));
$("view-settings").addEventListener("input", (e) => {
  if (e.target.id === "locTest") locTestShow();
  if (e.target.id === "locOwn") {
    const f = fmtFromExample(e.target.value), res = $("locOwnRes");
    res.className = "loc-res " + (f ? "ok" : e.target.value.trim() ? "no" : "");
    res.innerHTML = f ? `${ico("check")}<span>${_t("app.comprisCodePage", esc(parseComment(e.target.value, f)?.label || ""), parseComment(e.target.value, f)?.page ?? "", f.slot ? `, case <b>${parseComment(e.target.value, f)?.slot ?? ""}</b>` : "")} <button class="link-btn" type="button" data-fmt-own="1">${_t("app.utiliserCeFormat")}</button></span>` : e.target.value.trim() ? "<span>" + _t("app.ilFautUnCodePuis") + "</span>" : "";
    res.dataset.fmt = f ? JSON.stringify(f) : "";
  }
});
$("view-settings").addEventListener("change", async (e) => {
  if (["locNextCode", "locNextPage", "locNextSlot"].includes(e.target.id)) { locNextSave(); return; }
  const id = e.target.dataset.code; if (!id) return;
  const l = ACC.locRows?.find((x) => x.id === id), code = e.target.value.trim();
  if (!l || code === (l.comment || "")) return;
  if (code && ACC.locRows.some((x) => x.id !== id && String(x.comment || "").trim().toUpperCase() === code.toUpperCase())) { toast(_t("app.leCodeEstDejaPris", code)); e.target.value = l.comment || ""; return; }
  await saveLocRow({ ...l, comment: code }); toast(code ? `${l.name} : code « ${code} »` : _t("app.sansCode", l.name));
});
$("view-settings").addEventListener("click", async (e) => {
  const fb = e.target.closest("[data-fmt],[data-fmt-own]");
  if (fb) {
    const ch = locChoices();
    if (fb.dataset.fmt === "custom") { LOCOWN = true; renderLocSettings(); $("locOwn")?.focus(); return; }
    const f = fb.dataset.fmtOwn ? JSON.parse($("locOwnRes").dataset.fmt || "null") : FORMATS.find((x) => x.id === fb.dataset.fmt);
    if (!f) return;
    LOCOWN = !!fb.dataset.fmtOwn;
    const nc = $("locNextCode")?.value || "", np = $("locNextPage")?.value || "", ns = $("locNextSlot")?.value || "";
    await saveLocChoices({ ...ch, fmt: { sep: f.sep, slot: f.slot } });
    if (nc) { settings.comment = formatLoc(nc, np, ns, f); store.set("cs-settings", settings); $("setComment").value = settings.comment; renderLocSettings(); }
    const digits = (ACC.locRows || []).map((l) => String(l.comment || "").trim()).filter((c) => /\d/.test(c));
    toast(f.sep === "" && digits.length ? _t("app.formatColleLesCodesAvec", digits.slice(0, 3).join(", ")) : _t("app.formatDesEmplacements", formatLoc("A", 12, 3, f)), 4500);
    return;
  }
  const b = e.target.closest("[data-loc]"); if (!b) return;
  const k = b.dataset.key, ch = locChoices(), st = locCtx().stats.get(k);
  if (b.dataset.loc === "off") saveLocChoices({ ...ch, on: ch.on.filter((x) => x !== k), off: [...ch.off, k] });
  else if (b.dataset.loc === "undo") saveLocChoices({ ...ch, off: ch.off.filter((x) => x !== k) });
  else if (b.dataset.loc === "on") saveLocChoices({ ...ch, on: [...ch.on, k], off: ch.off.filter((x) => x !== k) });
  else if (b.dataset.loc === "all") { LOCALL = !LOCALL; renderLocSettings(); }
  else if (b.dataset.loc === "makeall") {
    const { index, stats, choices } = locCtx(), list = potentialList(stats, index, choices).on;
    if (!confirm(_t("app.creerEmplacementsTuPourrasLes", list.length, list.slice(0, 5).map((x) => x.label).join(", "), list.length > 5 ? "…" : ""))) return;
    for (const st2 of list) await saveLocRow({ name: (st2.pages.size ? _t("app.classeur2") : "") + st2.label, kind: st2.pages.size ? "classeur" : "boite", comment: st2.label });
    toast(_t("app.emplacementsCrees", list.length));
  }
  else if (b.dataset.loc === "make") { const label = st?.label || k; const r = await saveLocRow({ name: (st?.pages.size ? _t("app.classeur2") : "") + label, kind: st?.pages.size ? "classeur" : "boite", comment: label }); if (r) toast(_t("app.estMaintenantUnEmplacement", label)); }
});

/** Où sont les exemplaires de cette carte dans le stock du compte : un bouton par ligne de la collection (même produit
    Cardmarket, sinon même code et même rareté), avec son emplacement, ou son commentaire s'il désigne un emplacement
    (nom d'emplacement, ou classeur comme « A12 »). Toucher un emplacement ouvre la fiche de cette ligne. */
function stockSpots(it, curId) {
  if (!(accOn() || TIDY.demo) || !ACC.rows || isSealed(it)) return "";   // TIDY.demo : aperçu sans compte (__cs.demoTidy)
  const g = gameOf(it), cm = typeof it.cm === "number" && it.cm ? it.cm : 0;
  const same = (r) => { if (r.status === "vendu" || r.deleted || !(r.qty > 0) || (GAMES[r.game] ? r.game : "ygo") !== g) return false;
    const x = accItem(r); return cm && x.cm === cm ? true : x.key === it.key && x.rarity === it.rarity && !!it.key; };
  const rows = ACC.rows.filter(same); if (!rows.length) return "";
  const label = (r) => {
    const loc = r.location_id && ACC.locs?.get(r.location_id), c = String(r.comment || "").trim();
    if (loc) return loc + (c ? " · " + c : "");
    const L = locOf(c);
    return L?.type === "defined" ? L.loc.name + (L.page != null ? " · p." + L.page : "") : L ? `${L.label}${L.page != null ? "-" + L.page : ""} ?` : _t("app.sansEmplacement");
  };
  const n = rows.reduce((t, r) => t + r.qty, 0);
  rows.sort((a, b) => (label(a) === _t("app.sansEmplacement")) - (label(b) === _t("app.sansEmplacement")) || ordNat.compare(label(a), label(b)));
  return `<div class="spots"><p class="spots-t">${_t("app.exemplaireEnStock", ico("box"), n, n > 1 ? "s" : "", rows.length > 1 ? _t("app.nEmplacements", rows.length) : "")}</p>
    <div class="spots-l">${rows.map((r) => `<button class="spot${r.id === curId ? " on" : ""}${label(r) === _t("app.sansEmplacement") ? " none" : label(r).endsWith(" ?") ? " maybe" : ""}" type="button" data-act="spot" data-ci="${esc(r.id)}"><b>${esc(label(r))}</b><small>×${r.qty}${r.status && r.status !== "collection" ? " · " + esc(ST_NAMES[r.status] || r.status) : ""}${r.condition ? " · " + esc(r.condition) : ""}</small></button>`).join("")}</div></div>`;
}
function renderAccCard() {
  const r = accRowOf(cardPg.ci); if (!r) { closeCardPage(); return; }
  const it = accItem(r);
  it.cands = isSealed(it) || !dataFor(gameOf(it)) ? [] : candidatesFor(it.key, gameOf(it));
  const status = `<label class="full">${_t("app.statut")}<select data-f="status">${Object.entries(ST_NAMES).map(([k, l]) => `<option value="${k}" ${k === r.status ? "selected" : ""}>${l}</option>`).join("")}</select></label>`;
  $("cardPage").innerHTML = `
    <div class="card-hero">
      ${thumb(it, true)}
      <div class="card-hero-txt">
        <h1 class="card-name">${esc(cardName(it))}</h1>
        <span class="meta">${metaHtml(it)}</span>
        ${otherName(it) ? `<span class="muted small">${esc(otherName(it))}</span>` : ""}
        <span class="tags">${it.rarity ? `<span class="tag">${esc(it.rarity)}</span>` : `<span class="tag warn">${_t("app.rareteChoisir2")}</span>`}${gemPrice(it) ? `<span class="tag gem" title="${_t("app.pepite")}">${ico("gem")}</span>` : ""}</span>
      </div>
      ${priceHtml(it)}
    </div>
    <p class="muted small card-count">${_t("app.exemplaireSurCetteLigneDe", r.qty, r.qty > 1 ? "s" : "")}</p>
    ${stockSpots(it, r.id)}
    <div class="item card-item ${it.rarity ? "" : "todo"}" data-id="${esc(it.id)}">${editPanel(it).replace('<div class="edit">', '<div class="edit">' + status)}</div>`;
}
function accCardClick(b) {
  const r = accRowOf(cardPg.ci), a = b.dataset.act; if (!r) return;
  if (a === "plus") accPatch(r, { qty: r.qty + 1 });
  else if (a === "minus") { if (r.qty > 1) accPatch(r, { qty: r.qty - 1 }); }
  else if (a === "ed") accPatch(r, { first_ed: !r.first_ed });
  else if (a === "foil") accPatch(r, { foil: !r.foil });
  else if (a === "del") { toast(_t("app.retireeDeTaCollection", accItem(r).nameFR)); accDelete([r.id]); closeCardPage(); }
  else if (a === "ownphoto") toast(_t("app.lesPhotosSePrennentDans"));
}
function accCardChange(f, v) {
  const r = accRowOf(cardPg.ci); if (!r) return;
  v = String(v ?? "").trim();
  if (f === "rarity") {
    const g = gameOf(accItem(r)), D = dataFor(g), c = candidatesFor(r.card_key, g).find((x) => x.rarity === v); if (!c || !D) return;
    const nameEN = D.cards[c.card][0], nameFR = D.cards[c.card][1] || nameEN;
    accPatch(r, { rarity: c.rarity, set_name: c.set || r.set_name, cm_id: typeof c.cm === "number" && c.cm ? c.cm : null, name: (r.lang === "French" ? nameFR : nameEN) || r.name,
      extra: { ...(r.extra || {}), card: c.card, nameEN, nameFR, cm: Array.isArray(c.cm) ? c.cm : undefined } });
  } else if (f === "ver") { if (v) accPatch(r, { cm_id: Number(v) }); }
  else if (f === "condition") accPatch(r, { condition: COND.includes(v) ? v : null });
  else if (f === "lang") { if (LANGS.includes(v)) accPatch(r, { lang: v }); }
  else if (f === "price") accPatch(r, { price: parseFloat(v.replace(",", ".")) > 0 ? Math.round(parseFloat(v.replace(",", ".")) * 100) / 100 : null });
  else if (f === "comment") accPatch(r, { comment: v });
  else if (f === "status") { if (ST_NAMES[v]) accPatch(r, { status: v }); }
}

/* ----- grouped actions ----- */
$("selectBtn").addEventListener("click", () => { selecting = !selecting; selected.clear(); openId = null; renderList(); });
/** Remove matching cards from every session (used from "Ma collection"). */
function removeFromAllSessions(match) {
  for (const s of sessions) {
    const kept = s.items.filter((it) => !match(it));
    if (kept.length !== s.items.length) { s.items = kept; s.updatedAt = Date.now(); }
  }
  items = current.items;
  if (lastAdded && !items.some((x) => x.id === lastAdded.id)) lastAdded = null;
}
/* ----- "Vider cette session" / "Tout supprimer" ----- */
let wipeArmed = 0;
$("wipeBtn").addEventListener("click", () => {
  const coll = listMode === "collection";
  if (Date.now() - wipeArmed > 4000) { wipeArmed = Date.now(); renderList(); setTimeout(() => { if (wipeArmed && Date.now() - wipeArmed >= 4000) { wipeArmed = 0; renderList(); } }, 4100); return; }
  wipeArmed = 0;
  if (coll) {
    const n = sessions.length;
    const dead = store.get("cs-deleted", []); for (const s of sessions) dead.push({ id: s.id, at: Date.now() }); store.set("cs-deleted", dead);
    sessions = [newSession()]; switchSession(sessions[0]);
    toast(_t("app.toutSupprimeSession", n, n > 1 ? "s" : ""));
  } else {
    items = []; lastAdded = null; saveItems(); renderLast(); toast(_t("app.sessionVidee"));
  }
});
$("renameBtn").addEventListener("click", () => { const i = $("sessionTitle"); i.focus(); i.select(); });
$("sessionTitle").addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); e.target.blur(); } });
$("sessionTitle").addEventListener("input", growTitle);
/** The session name wraps on as many lines as it needs (never cut). */
function growTitle() { const t = $("sessionTitle"); t.style.height = "auto"; if (t.scrollHeight) t.style.height = t.scrollHeight + 2 + "px"; } // + its 1px borders
/** Numbers that cannot wrap (stat boxes): shrink the font until they fit their box. */
function fitText() {
  for (const el of document.querySelectorAll(".stat-v")) {
    if (!el.offsetParent) continue;
    el.style.fontSize = "";
    let fs = parseFloat(getComputedStyle(el).fontSize);
    while (el.scrollWidth > el.clientWidth + 1 && fs > 9) { fs -= 0.5; el.style.fontSize = fs + "px"; }
  }
}
window.addEventListener("resize", () => { fitText(); growTitle(); });

/* ----- Historique: every session, newest first, grouped by day ----- */
let histRename = null, histDel = null;
function dayLabel(t) {
  const d = new Date(t), today = new Date(); const day = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((day(today) - day(d)) / 86400000);
  if (diff === 0) return _t("app.aujourdHui");
  if (diff === 1) return _t("app.hier");
  return d.toLocaleDateString(LOCALE, { weekday: "long", day: "numeric", month: "long", year: d.getFullYear() === today.getFullYear() ? undefined : "numeric" });
}
function renderHistory() {
  const sorted = [...sessions].sort((a, b) => b.createdAt - a.createdAt);
  let html = `<div class="hist-actions"><button class="btn primary" data-h="new">${_t("app.nouvelleSession", ico("plus"))}</button><label class="btn" title="${_t("app.importerUnExportDeStock")}">${_t("app.importerUnCsv", ico("share"))}<input type="file" id="importCsv" accept=".csv,text/csv" hidden></label></div>`, lastDay = "";
  for (const s of sorted) {
    const day = dayLabel(s.createdAt);
    if (day !== lastDay) { html += `<h3 class="hday">${esc(day.charAt(0).toUpperCase() + day.slice(1))}</h3>`; lastDay = day; }
    const { n, v } = sessionStats(s), cur = s === current;
    const start = new Date(s.createdAt).toLocaleTimeString(LOCALE, { hour: "2-digit", minute: "2-digit" });
    const lastScan = s.items.reduce((m, x) => Math.max(m, x.createdAt || 0), 0);
    const end = lastScan && lastScan - s.createdAt > 60000 ? ` → ${new Date(lastScan).toLocaleTimeString(LOCALE, { hour: "2-digit", minute: "2-digit" })}` : "";
    const thumbs = [...s.items].sort((a, b) => unitPrice(b) - unitPrice(a)).slice(0, 3).map((it) => thumb(it)).join("");
    html += `<div class="hrow ${cur ? "on" : ""}" data-sid="${s.id}">
      ${histRename === s.id
        ? `<form class="hrename" data-h="renameform"><input value="${esc(s.name)}" maxlength="60" aria-label="${_t("app.nouveauNom")}"><button class="btn primary small" type="submit">OK</button></form>`
        : `<button class="hopen" data-h="open">
            <span class="hthumbs">${thumbs || `<span class="thumb"></span>`}</span>
            <span class="row-text"><span class="name">${esc(s.name)}</span>
              <span class="meta">${ico("clock")} ${start}${end} · ${nCards(n)}${v ? ` · ≈ ${esc(eur(v))}` : ""}</span></span>
            ${cur ? `<span class="tag qty">${_t("app.enCours2")}</span>` : ""}
          </button>
          <div class="hacts">
            <button class="icon-btn sm" data-h="rename" aria-label="${_t("app.renommer")}">${ico("pencil")}</button>
            <button class="icon-btn sm del-ico" data-h="del" aria-label="${_t("app.supprimer")}">${histDel === s.id ? "OK ?" : ico("trash")}</button>
          </div>`}
    </div>`;
  }
  $("history").innerHTML = html;
  const inp = $("history").querySelector(".hrename input"); if (inp) { inp.focus(); inp.select(); }
}
$("history").addEventListener("click", (e) => {
  const b = e.target.closest("[data-h]"); if (!b || b.tagName === "FORM") return;
  if (b.dataset.h === "new") { startNewSession(); if (!items.length) setListMode("session"); return; }
  const s = sessions.find((x) => x.id === b.closest("[data-sid]")?.dataset.sid); if (!s) return;
  if (b.dataset.h === "open") { switchSession(s); setListMode("session"); return; }
  if (b.dataset.h === "rename") { histRename = s.id; histDel = null; renderHistory(); return; }
  if (b.dataset.h === "del") {
    if (histDel !== s.id) { histDel = s.id; renderHistory(); setTimeout(() => { if (histDel === s.id) { histDel = null; renderHistory(); } }, 4000); return; }
    histDel = null; deleteSession(s); renderHistory(); toast(_t("app.sessionSupprimee2"));
  }
});
$("history").addEventListener("submit", (e) => {
  e.preventDefault();
  const s = sessions.find((x) => x.id === e.target.closest("[data-sid]")?.dataset.sid);
  const v = e.target.querySelector("input").value.trim();
  histRename = null;
  if (s && v) { s.name = v; s.updatedAt = Date.now(); saveItems(); toast(_t("app.sessionRenommee")); }
  renderHistory();
});
function renderBulkBar() {
  const on = selecting && listMode !== "history";
  $("bulkBar").hidden = !on; document.body.classList.toggle("bulk-on", on);
  if (!on) return;
  const n = selected.size, coll = listMode === "collection";
  $("bulkCount").textContent = _t("app.selectionnee", n, n > 1 ? "s" : "");
  const sale = listMode === "sale";
  $("bulkBar").querySelectorAll(".bulk-actions button").forEach((b) => { b.disabled = !n;
    b.hidden = b.classList.contains("sale-only") ? !sale : (sale && b.dataset.bulk !== "del") || (coll && b.dataset.bulk !== "del"); });
  if (!bulkDelArmed) $("bulkBar").querySelector('[data-bulk="del"] span').textContent = sale ? _t("app.retirer") : _t("app.supprimer");
  $("bulkBar").querySelector('[data-bulk="all"]').textContent = n && n === visibleItems(listSource()).length ? _t("app.aucune") : _t("app.tout");
}
const picked = () => items.filter((x) => selected.has(x.id));
function openBulk(title, html) { $("bulkTitle").textContent = title; $("bulkBody").innerHTML = html; $("bulkSheet").hidden = false; }
const closeBulk = () => ($("bulkSheet").hidden = true);
function endBulk(msg) { closeBulk(); selected.clear(); saveItems(); renderLast(); if (msg) toast(msg); }
let bulkDelArmed = 0;
$("bulkBar").addEventListener("click", (e) => {
  const b = e.target.closest("[data-bulk]"); if (!b) return;
  const n = selected.size, act = b.dataset.bulk;
  if (act === "done") { selecting = false; selected.clear(); renderList(); return; }
  if (act === "all") { const vis = visibleItems(listSource()); if (n && n === vis.length) selected.clear(); else vis.forEach((x) => selected.add(x.id)); renderList(); return; }
  if (!n) return;
  if (listMode === "sale" && saleBulk(act, b)) return;
  if (act === "cond") openBulk(_t("app.etatDeCarte", n, n > 1 ? "s" : ""), `<div class="chips big">${COND.map((c) => `<button class="chip" data-set-cond="${c}">${c}</button>`).join("")}</div>`);
  if (act === "comment") openBulk(_t("app.commentaireDeCarte", n, n > 1 ? "s" : ""), `<form id="bulkCommentForm" class="acc-form"><input id="bulkComment" placeholder="${_t("app.exCm4001VidePour")}"><button class="btn primary wide" type="submit">${_t("app.appliquer")}</button></form>`);
  if (act === "move") openBulk(_t("app.deplacerCarteVers", n, n > 1 ? "s" : ""), `<div class="slist">${sessions.filter((s) => s !== current).map((s) => `<button class="sess-link" data-move="${s.id}"><span>${esc(s.name)}</span><span class="muted small">${_t("app.nCartesPl", sessionStats(s).n)}</span>${ico("chev")}</button>`).join("")}<button class="btn primary wide" data-move="new">${_t("app.nouvelleSession", ico("plus"))}</button></div>`);
  if (act === "del") {
    if (Date.now() - bulkDelArmed > 4000) { bulkDelArmed = Date.now(); b.querySelector("span").textContent = _t("app.confirmer"); setTimeout(() => (b.querySelector("span").textContent = _t("app.supprimer")), 4000); return; }
    bulkDelArmed = 0; b.querySelector("span").textContent = listMode === "sale" ? _t("app.retirer") : _t("app.supprimer");
    if (listMode === "collection" && accOn()) { accDelete([...selected].filter((id) => id.startsWith("ci:")).map((id) => id.slice(3))); closeBulk(); selected.clear(); toast(_t("app.ligneSupprimeeDeTaCollection", n, n > 1 ? "s" : "", n > 1 ? "s" : "")); return; }
    if (listMode === "collection") removeFromAllSessions((it) => selected.has("col:" + colKey(it)));
    else items = items.filter((x) => !selected.has(x.id));
    endBulk(_t("app.ligneSupprimee", n, n > 1 ? "s" : "", n > 1 ? "s" : ""));
  }
});
$("bulkClose").addEventListener("click", closeBulk);
$("bulkSheet").addEventListener("click", (e) => {
  if (e.target === $("bulkSheet")) return closeBulk();
  if (saleSheetClick(e)) return;
  const c = e.target.closest("[data-set-cond]");
  if (c) { picked().forEach((it) => (it.condition = c.dataset.setCond)); return endBulk(_t("app.etatApplique", c.dataset.setCond)); }
  const m = e.target.closest("[data-move]");
  if (m) {
    let target = sessions.find((s) => s.id === m.dataset.move);
    if (m.dataset.move === "new") { target = newSession(); sessions.unshift(target); }
    if (!target) return;
    const moving = picked();
    for (const it of moving) {
      const twin = target.items.find((x) => mergeKey(x) === mergeKey(it));
      if (twin) { twin.qty += it.qty; mergePhotos(twin, it); } else target.items.unshift(it);
    }
    target.updatedAt = Date.now();
    items = items.filter((x) => !selected.has(x.id));
    if (lastAdded && selected.has(lastAdded.id)) lastAdded = null;
    endBulk(_t("app.carteDeplaceeVers", moving.length, moving.length > 1 ? "s" : "", moving.length > 1 ? "s" : "", target.name));
  }
});
$("bulkSheet").addEventListener("submit", (e) => {
  if (e.target.id === "salePriceForm") { e.preventDefault(); salePriceSubmit(); return; }
  if (e.target.id !== "bulkCommentForm") return;
  e.preventDefault();
  const v = $("bulkComment").value.trim();
  picked().forEach((it) => (it.comment = v));
  endBulk(v ? _t("app.commentaireApplique") : _t("app.commentairesEffaces"));
});

/* ----- import a Cardmarket / PowerTools stock export as a new session ----- */
const cleanCmName = (n) => String(n || "").replace(/\s*\(V\.\d+[^)]*\)\s*$/, "").replace(/^"+|"+$/g, "").trim();
function itemFromCsv(r) {
  const setCode = String(r.setCode || "").toUpperCase().replace(/-[A-Z]$/, ""), cn = String(r.cn || "").trim();
  const key = `${setCode}-${cn}`;
  const lang = LANGS.includes(r.language) ? r.language : settings.lang;
  const cmId = parseInt(r.cardmarketId, 10) || 0;
  const it = {
    id: uid(), createdAt: Date.parse(r.listedAt) || Date.now(), key, code: `${setCode}-${REGION_OF[lang] || "EN"}${cn}`, prefix: setCode, cn,
    lang, firstEd: String(r.isFirstEd).toLowerCase() === "true", ...(String(r.isFoil).toLowerCase() === "true" ? { foil: true } : {}), condition: COND.includes(r.condition) ? r.condition : "NM",
    comment: r.comment || "", qty: parseInt(r.quantity, 10) || 1, price: String(r.price || "").replace(",", "."), cands: [],
  };
  const cands = DATA?.prints[key] ? candidatesFor(key) : [];
  const c = cands.find((x) => (Array.isArray(x.cm) ? x.cm.includes(cmId) : x.cm === cmId) && cmId)
    || cands.find((x) => x.rarity === r.rarity) || (cands.length === 1 ? cands[0] : null);
  if (c) {
    applyCandidate(it, c);
    // the card database lacks some French names: the export has them
    if (cleanCmName(r.nameFR) && it.nameFR === it.nameEN) it.nameFR = cleanCmName(r.nameFR);
  } else { it.card = -1; it.nameEN = cleanCmName(r.name); it.nameFR = cleanCmName(r.nameFR) || it.nameEN; it.set = r.set || setCode; }
  it.rarity = r.rarity || it.rarity || "";
  if (cmId) it.cm = cmId; // the export knows the exact Cardmarket product
  return it;
}
function importListings(text) {
  const rows = parseCsv(text.replace(/^﻿/, ""));
  const head = (rows.shift() || []).map((h) => h.trim());
  if (!head.includes("cardmarketId") || !head.includes("quantity")) throw new Error("format");
  const col = (n) => head.indexOf(n), ci = { id: col("cardmarketId"), set: col("setCode"), cn: col("cn"), rar: col("rarity") };
  if (ci.set >= 0 && ci.cn >= 0 && ci.rar >= 0) learnCmIds(rows, ci);
  const its = rows.map((r) => itemFromCsv(Object.fromEntries(head.map((h, i) => [h, r[i]])))).filter((it) => it.qty > 0);
  if (!its.length) throw new Error("empty");
  const d = new Date();
  const s = { ...newSession(its), name: _t("app.importCardmarket", d.toLocaleDateString(LOCALE, { day: "numeric", month: "short" }), d.toLocaleTimeString(LOCALE, { hour: "2-digit", minute: "2-digit" })) };
  sessions.unshift(s);
  return s;
}
$("history").addEventListener("change", async (e) => {
  if (e.target.id !== "importCsv") return;
  const f = e.target.files[0]; e.target.value = ""; if (!f) return;
  if (!DATA) { toast(_t("app.laBaseDeCartesCharge")); return; }
  try {
    toast(_t("app.importEnCours"));
    const s = importListings(await f.text());
    switchSession(s); setListMode("session");
    const n = s.items.reduce((a, x) => a + x.qty, 0);
    toast(_t("app.annoncesImporteesCartes", s.items.length.toLocaleString(LOCALE), n.toLocaleString(LOCALE)));
  } catch (err) {
    console.warn(err);
    toast(err.message === "format" ? _t("app.ceFichierEstPasUn")
      : err.message === "empty" ? _t("app.aucuneCarteTrouveeDansCe") : _t("app.importImpossible") + err.message);
  }
});

/* ----- top of the session (or of the collection) ----- */
function renderInsights(src = items, coll = false) {
  const box = $("insights");
  $("insightsTitle").textContent = coll ? _t("app.topDeLaCollection") : _t("app.topDeLaSession");
  const priced = src.map((it) => ({ it, p: itemPrice(it) })).filter((x) => x.p && x.p.lo === x.p.hi);
  box.hidden = priced.length < 2;
  if (box.hidden) return;
  const top = [...priced].sort((a, b) => b.p.lo - a.p.lo).slice(0, 10);
  const bySet = new Map();
  for (const { it, p } of priced) bySet.set(it.set, (bySet.get(it.set) || 0) + p.lo * it.qty);
  const sets = [...bySet.entries()].sort((a, b) => b[1] - a[1]);
  const shownSets = sets.slice(0, 8), rest = sets.slice(8).reduce((n, [, v]) => n + v, 0);
  const max = shownSets[0]?.[1] || 1;
  $("insightsBody").innerHTML = `
    <h3 class="ins-title">${_t("app.lesCartesLesPlusCheres", top.length)}</h3>
    <ol class="top">${top.map(({ it, p }, i) => `
      <li><span class="rank">${i + 1}</span>${thumb(it)}
        <span class="row-text"><span class="name">${esc(cardName(it))}</span><span class="meta"><span class="code">${esc(it.code)}</span>${it.qty > 1 ? ` · ×${it.qty}` : ""}</span></span>
        <span class="price">${esc(eur(p.lo))}</span></li>`).join("")}
    </ol>
    <h3 class="ins-title">${_t("app.valeurParExtension")}</h3>
    <div class="bars">${shownSets.map(([s, v]) => `
      <div class="bar"><div class="bar-head"><span class="bar-name">${esc(s)}</span><span class="bar-val">${esc(eur(v))}</span></div>
        <div class="bar-track"><span style="width:${Math.max(3, (v / max) * 100).toFixed(1)}%"></span></div></div>`).join("")}
      ${rest ? `<div class="bar muted small">${_t("app.autresExtensions", sets.length - 8, esc(eur(rest)))}</div>` : ""}
    </div>
    <p class="muted small">${_t("app.calculeAvecTonPrixDe")}</p>`;
}

/* ================= sessions UI ================= */
function sessionStats(s) {
  let n = 0, v = 0; for (const x of s.items) { n += x.qty; const p = itemPrice(x); if (p && p.lo === p.hi) v += p.lo * x.qty; }
  return { n, v };
}
function renderSessionBar() {
  const pf = salePfOf(current), photo = !!pf && $("stage").classList.contains("photo-mode");
  $("sessionBar").classList.toggle("sale", !!pf); $("sessionBar").classList.toggle("photo", photo);
  $("sessionBar").setAttribute("aria-label", pf ? _t("app.voirLaListe", SALE_PF[pf]) : _t("app.voirMesSessions"));
  $("sessionPf").hidden = !pf; if (pf) $("sessionPf").innerHTML = photo ? ico("camera") : pfLogo(pf, pf === "eb" ? 12 : 16);
  if (pf) renderSalePfCounts();
  $("sessionName").textContent = pf ? _t("app.liste3", photo ? _t("app.photoAuto") : "", SALE_PF[pf]) : current.name;
  const { n } = sessionStats(current);
  $("sessionCount").textContent = n;
  if ($("drawer").classList.contains("open")) renderDrawer();
}
function deleteSession(s) {
  const dead = store.get("cs-deleted", []); dead.push({ id: s.id, at: Date.now() }); store.set("cs-deleted", dead);
  sessions = sessions.filter((x) => x !== s);
  if (!sessions.length) sessions = [newSession()];
  if (s === current) switchSession(sessions[0]); else saveItems();
}
let delArmed = null;
function renderSessions() {
  $("sessionList").innerHTML = sessions.map((s) => {
    const { n, v } = sessionStats(s);
    const d = new Date(s.updatedAt || s.createdAt).toLocaleDateString(LOCALE, { day: "numeric", month: "short", year: "numeric" });
    return `<div class="srow ${s === current ? "on" : ""}" data-sid="${s.id}">
      <button class="sopen" data-act="open"><span class="name">${esc(s.name)}</span>
        <span class="meta">${nCards(n)}${v ? ` · ≈ ${eur(v)}` : ""} · ${d}${s === current ? _t("app.enCours") : ""}</span></button>
      <button class="del" data-act="del" aria-label="${_t("app.supprimerLaSession")}">${delArmed === s.id ? _t("app.confirmer") : ico("trash")}</button>
    </div>`;
  }).join("");
}
function openSheet() { delArmed = null; renderSessions(); $("sheet").hidden = false; }
$("sessionBar").addEventListener("click", (e) => { if (salePfOf(current)) { openSaleList(salePfOf(current)); return; } if (!e.target.closest("#newSessionBtn")) openSheet(); });
$("switchSessionBtn").addEventListener("click", openSheet); // same session list, from the List page
$("newSessionBtn").addEventListener("click", startNewSession);
$("sheetNew").addEventListener("click", () => { startNewSession(); $("sheet").hidden = true; });
$("sheetClose").addEventListener("click", () => ($("sheet").hidden = true));
$("sheet").addEventListener("click", (e) => {
  if (e.target === $("sheet")) { $("sheet").hidden = true; return; }
  const b = e.target.closest("button[data-act]"); if (!b) return;
  const s = sessions.find((x) => x.id === b.closest("[data-sid]").dataset.sid); if (!s) return;
  if (b.dataset.act === "open") { switchSession(s); $("sheet").hidden = true; toast(_t("app.sessionOuverte", s.name)); return; }
  if (delArmed !== s.id) { delArmed = s.id; renderSessions(); setTimeout(() => { if (delArmed === s.id) { delArmed = null; renderSessions(); } }, 4000); return; }
  delArmed = null; deleteSession(s); renderSessions(); toast(_t("app.sessionSupprimee2"));
});
$("sessionTitle").addEventListener("change", (e) => {
  const v = e.target.value.trim(); if (!v) { e.target.value = current.name; return; }
  current.name = v; saveItems();
});

/* ================= export ================= */
const HEAD = ["cardmarketId", "quantity", "name", "set", "setCode", "cn", "condition", "language", "isFirstEd", "isSigned", "price", "comment", "nameDE", "nameES", "nameFR", "nameIT", "rarity", "listedAt", "idExpansion"];
const q = (v) => '"' + String(v ?? "").replace(/"/g, '""') + '"';
/** The Cardmarket product id of an item, or "" when it is not known. With the rarity chosen, the current
    database is asked again: cards saved before it could tell the versions apart get their id at export. */
function cmIdOf(it) {
  if (typeof it.cm === "number" && it.cm) return it.cm;
  if (Array.isArray(it.cm) && it.cm.length === 1) return it.cm[0];
  if (!it.rarity || isSealed(it)) return "";
  const D = dataFor(gameOf(it)), rows = D?.prints?.[it.key] || [];
  // same card and rarity; else the rarity alone when a single row has it (card number saved by older data)
  const sameRar = rows.filter((r) => r[2] === it.rarity);
  const row = rows.find((r) => r[0] === it.card && r[2] === it.rarity) || (sameRar.length === 1 ? sameRar[0] : undefined);
  if (row && typeof row[3] === "number" && row[3]) { it.cm = row[3]; return row[3]; }
  if (row && Array.isArray(row[3]) && row[3].length === 1) return row[3][0];
  // version not chosen (original / reprint, alternate artworks): the default edition setting
  if (versionRow(it)) {
    const ids = row[3];
    if (Array.isArray(row[5]) && row[5][0] === "normale") return ids[0];   // Pokémon JP: the normal card, not a Poké Ball / Master Ball pattern
    if (settings.edition === "cheapest") { const lo = (i) => cmPrice(i)?.lo ?? Infinity; return ids.reduce((a, b) => (lo(b) < lo(a) ? b : a)); }
    return Math.max(...ids);
  }
  // learned from an imported Cardmarket export (same set code, number and rarity), and one of the products
  // the database lists for this print
  const sk = stockKey(it.prefix, it.cn, it.rarity), learned = (accOn() && ACC.stock?.ids[sk]) || CMIDS[sk];
  if (learned && (!row || !Array.isArray(row[3]) || row[3].includes(learned) || row[4] > row[3].length)) { it.cm = learned; return learned; }
  return "";
}
function buildCsv(list = listSource()) {
  const rows = new Map();
  for (const it of list) {
    if (!it.rarity) continue;
    const id = cmIdOf(it);
    let price = it.price;
    if (!price && settings.priceTrend && id) price = shownPrice(priceRow(id)) ?? "";
    const k = [id || it.key, it.rarity, it.lang, it.firstEd, !!it.foil, it.condition, price, it.comment].join("|");
    const r = rows.get(k);
    if (r) r.qty += it.qty; else rows.set(k, { it, id, price, qty: it.qty });
  }
  // cards Cardmarket cannot recognise (no product id): counted, so the export can warn about them
  const missing = [...rows.values()].filter((r) => !r.id && !isSealed(r.it)).reduce((n, r) => n + r.qty, 0);
  // Same columns as Cardmarket's own export of each game: Riftbound and Magic have "isFoil", One Piece has
  // neither "isFoil" nor "isFirstEd" (no such box on Cardmarket), the others "isFirstEd"
  const g0 = list.length ? gameOf(list[0]) : "ygo", one = list.every((it) => gameOf(it) === g0);
  const flag = !one ? "isFirstEd" : FOIL_GAMES.includes(g0) ? "isFoil" : g0 === "op" ? "" : "isFirstEd";
  const head = flag ? HEAD.map((h) => (h === "isFirstEd" ? flag : h)) : HEAD.filter((h) => h !== "isFirstEd");
  const lines = [head.map(q).join(",")];
  for (const { it, id, price, qty } of rows.values()) {
    const cells = [id, qty, it.nameEN, it.set, it.prefix, it.cn, it.condition, it.lang, (flag === "isFoil" ? it.foil : it.firstEd) ? "true" : "", "", price, it.comment, "", "", it.nameFR, "", isSealed(it) ? "" : it.rarity, "",
      // Cardmarket expansion of the product (One Piece data): the listing tool opens it directly, whatever the set name
      (id && dataFor(gameOf(it))?.exp?.[id]) || ""];
    if (!flag) cells.splice(HEAD.indexOf("isFirstEd"), 1);
    lines.push(cells.map(q).join(","));
  }
  return { csv: lines.join("\r\n") + "\r\n", count: rows.size, missing };
}
$("exportBtn").addEventListener("click", async () => {
  if (listMode === "sale" && salePfOf(current) !== "cm") { salePublish(visibleItems(listSource())); return; }
  if (listMode === "sale") saleLink(visibleItems(listSource()).filter((it) => it.rarity), "cm").catch((e) => console.warn(e));   // Cardmarket : en vente dans la collection
  // a Cardmarket export holds one game: with "Tous" and several games in the list, ask which one
  const games = new Set(listSource().map(gameOf));
  if (games.size > 1) { toast(_t("app.cetteListeMelangePlusieursJeux")); bump($("listGames")); return; }
  const { csv, count, missing } = buildCsv();
  if (!count) { toast(_t("app.rienExporterChoisisLaRarete")); return; }
  if (missing && !confirm(_t("app.sansIdentifiantCardmarketEllesNe", missing, (missing) > 1 ? _t("app.motCartePl") : _t("app.motCarte")))) return;
  const slug = (listMode === "collection" ? _t("app.maCollection2") : current.name).normalize("NFD").replace(/\p{M}/gu, "").replace(/[^A-Za-z0-9]+/g, "-").replace(/^-|-$/g, "").toLowerCase();
  const gname = games.size === 1 ? GAMES[[...games][0]].name.normalize("NFD").replace(/\p{M}/gu, "").replace(/[^A-Za-z0-9]+/g, "-").toLowerCase() + "-" : "";
  const name = `cardmarket-${gname}${slug || "scan"}.csv`;
  const file = new File(["﻿" + csv], name, { type: "text/csv" });
  // phone: share sheet (Save to Files, AirDrop…); computer: the folder chosen once, else a plain download
  try {
    if (isPhone && navigator.canShare?.({ files: [file] })) { await navigator.share({ files: [file], title: name }); return; }
  } catch (e) { if (e?.name === "AbortError") return; }
  if (!isPhone && window.showDirectoryPicker) {
    const r = await saveInExportDir(file, name);
    if (r !== "fallback") return;
  }
  toast(_t("app.fichierTelecharge", name));
  const a = document.createElement("a"); a.href = URL.createObjectURL(file); a.download = name;
  document.body.append(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 2000);
});

/* ----- computer: CSV exports go to a folder chosen once (Chrome / Edge), remembered on this computer ----- */
const isPhone = /iPhone|iPad|iPod|Android/i.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && /Macintosh/.test(navigator.userAgent));
async function pickExportDir() {
  const dir = await window.showDirectoryPicker({ id: "card-scanner-csv", mode: "readwrite", startIn: "documents" });
  await idb.set("exportDir", dir); renderExportDir();
  return dir;
}
/** "ok", "cancel" (the person closed the folder chooser) or "fallback" (no folder possible: normal download). */
async function saveInExportDir(file, name) {
  try {
    let dir = await idb.get("exportDir").catch(() => null);
    if (!dir) { toast(_t("app.choisisLeDossierOuRanger")); dir = await pickExportDir(); }
    let perm = await dir.queryPermission({ mode: "readwrite" });
    if (perm !== "granted") perm = await dir.requestPermission({ mode: "readwrite" });
    if (perm !== "granted") return "fallback";
    const w = await (await dir.getFileHandle(name, { create: true })).createWritable();
    await w.write(file); await w.close();
    toast(_t("app.enregistreDans", dir.name, name));
    return "ok";
  } catch (e) {
    if (e?.name === "AbortError") return "cancel";
    console.warn(e); return "fallback";
  }
}
async function renderExportDir() {
  const row = $("exportDirRow"); row.hidden = isPhone || !window.showDirectoryPicker;
  if (row.hidden) return;
  const dir = await idb.get("exportDir").catch(() => null);
  $("exportDirName").textContent = dir ? `« ${dir.name} »` : _t("app.pasEncoreChoisiIlSera");
  $("exportDirBtn").textContent = dir ? _t("app.changer") : _t("app.choisir");
}
$("exportDirBtn").addEventListener("click", async () => { try { const d = await pickExportDir(); toast(_t("app.lesExportsIrontDans", d.name)); } catch (e) { if (e?.name !== "AbortError") console.warn(e); } });
renderExportDir();
/* ================= settings & navigation ================= */
function bindSettings() {
  $("setCond").value = settings.cond; $("setLang").value = settings.lang; $("setComment").value = settings.comment; $("setEdition").value = settings.edition;
  $("setSaleAsk").checked = !Object.values(settings.saleNoAsk || {}).some(Boolean);
  $("setPriceTrend").checked = settings.priceTrend; $("setSound").checked = settings.sound; $("setDebug").checked = settings.debug;
  $("setGem").value = settings.gem;
  $("setGemMsg").value = settings.gemMsg || ""; $("setGemSound").value = settings.gemSound || "chime";
  const save = () => {
    const gem = Math.max(0, Number(String($("setGem").value).replace(",", ".")) || 0);
    Object.assign(settings, { cond: $("setCond").value, lang: $("setLang").value, edition: $("setEdition").value, comment: $("setComment").value.trim(), priceTrend: $("setPriceTrend").checked, sound: $("setSound").checked, debug: $("setDebug").checked, gem,
      gemMsg: $("setGemMsg").value.trim(), gemSound: $("setGemSound").value });
    store.set("cs-settings", settings);
    if (!settings.debug) $("debug").hidden = true;
    renderList();
  };
  ["setCond", "setLang", "setEdition", "setComment", "setPriceTrend", "setSound", "setDebug", "setGem", "setGemMsg", "setGemSound"].forEach((id) => $(id).addEventListener("change", save));
  gemSoundInfo();
}
/* son de la pépite : écouter, enregistrer au micro (3 s au plus), importer un fichier */
function ensureAudio() { if (!audioCtx) { const AC = window.AudioContext || window.webkitAudioContext; if (AC) audioCtx = new AC(); } audioCtx?.resume?.(); return audioCtx; }
async function gemSoundInfo() {
  const b = await idb.get("gem-sound").catch(() => null);
  $("setGemSound").querySelector('[value="custom"]').textContent = b ? _t("app.monSon") : _t("app.monSonEnregistrer");
  if (b && settings.gemSound === "custom") $("gemSoundInfo").textContent = _t("app.tonSonKoEnregistreOu", (b.size / 1024).toFixed(0));
}
async function saveGemSound(blob) {
  if (!blob || !blob.size) { toast(_t("app.sonVideReessaie")); return; }
  if (blob.size > 1.5e6) { toast(_t("app.sonTropLongGardeLe")); return; }
  await idb.set("gem-sound", blob); gemBuf = null; gemBufFor = null;
  settings.gemSound = "custom"; store.set("cs-settings", settings); $("setGemSound").value = "custom";
  await gemSoundInfo(); ensureAudio(); chime(true); toast(_t("app.sonDeLaPepiteEnregistre"));
}
$("gemPlay").addEventListener("click", async () => {
  ensureAudio();
  if ($("setGemSound").value === "custom" && !(await idb.get("gem-sound").catch(() => null))) { toast(_t("app.enregistreOuImporteAbordTon")); return; }
  chime(true);
});
$("gemFile").addEventListener("change", (e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) saveGemSound(f); });
let gemRec = null;
$("gemRec").addEventListener("click", async () => {
  const lbl = $("gemRec").querySelector("span:last-child");
  if (gemRec) { gemRec.stop(); return; }
  if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) { toast(_t("app.enregistrementImpossibleSurCeNavigateur")); return; }
  let mic;
  try { mic = await navigator.mediaDevices.getUserMedia({ audio: true }); } catch { toast(_t("app.microRefuseAutoriseLeDans")); return; }
  const type = ["audio/mp4", "audio/webm;codecs=opus", "audio/webm"].find((t) => MediaRecorder.isTypeSupported?.(t)) || "";
  const chunks = []; const rec = gemRec = new MediaRecorder(mic, type ? { mimeType: type } : undefined);
  rec.ondataavailable = (ev) => { if (ev.data?.size) chunks.push(ev.data); };
  rec.onstop = () => {
    clearTimeout(rec.t); mic.getTracks().forEach((t) => t.stop()); gemRec = null;
    $("gemRec").classList.remove("on"); lbl.textContent = _t("app.enregistrer");
    saveGemSound(new Blob(chunks, { type: rec.mimeType || type || "audio/webm" }));
  };
  rec.start(); rec.t = setTimeout(() => rec.state !== "inactive" && rec.stop(), 3000);
  $("gemRec").classList.add("on"); lbl.textContent = _t("app.arreter3Max");
});
let clearArmed = 0;
$("clearBtn").addEventListener("click", () => {
  const idle = _t("app.supprimer2", ico("trash"));
  if (Date.now() - clearArmed > 4000) { clearArmed = Date.now(); $("clearBtn").innerHTML = _t("app.confirmer5", ico("trash")); setTimeout(() => ($("clearBtn").innerHTML = idle), 4000); return; }
  clearArmed = 0; deleteSession(current); $("clearBtn").innerHTML = idle; toast(_t("app.sessionSupprimee2"));
});
/* ================= Mise en vente (maquette app/web/maquette-appli-mise-en-vente.html) =================
   Scanner : interrupteur Session | Mise en vente, plateforme dans le tiroir, photo auto proposée pour eBay et Vinted.
   Listes : bande « Mise en vente » → trois plateformes → la liste (vue Liste de l'appli) → fiche d'annonce.
   eBay : publication par la fonction Supabase « ebay » (même compte que le site) ; offres en cours par la Browse API
   (les ventes réussies ne sont pas dans l'API publique d'eBay : Marketplace Insights, accès restreint). */
function saleSession(pf, create = true) {
  let s = saleSess.filter((x) => salePfOf(x) === pf).sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0) || (a.id < b.id ? -1 : 1))[0];
  if (!s && create) { s = { id: `sale-${pf}-${uid()}`, name: _t("app.miseEnVente", SALE_PF[pf]), items: [], createdAt: Date.now(), updatedAt: Date.now() }; saleSess.push(s); }
  return s;
}
/** Deux téléphones ont pu créer chacun leur liste pour la même plateforme : réunies dans la plus ancienne. */
function mergeSaleDupes() {
  const gone = [];
  for (const pf of Object.keys(SALE_PF)) {
    const main = saleSession(pf, false); if (!main) continue;
    for (const o of saleSess.filter((x) => salePfOf(x) === pf && x !== main)) {
      for (const it of o.items) if (!main.items.some((x) => x.id === it.id)) main.items.push(it);
      main.updatedAt = Date.now(); gone.push(o);
    }
  }
  if (gone.length) {
    saleSess = saleSess.filter((x) => !gone.includes(x));
    const dead = store.get("cs-deleted", []); for (const g of gone) dead.push({ id: g.id, at: Date.now() }); store.set("cs-deleted", dead);
    if (gone.includes(current)) { current = saleSession(salePfOf(current)); items = current.items; lastAdded = null; }
  }
  return gone;
}
/** Change la session de travail (normale ou liste de vente) ; la dernière carte de chacune est retenue. */
function useSession(s) {
  if (!s || s === current) return;
  lastBy.set(current.id, lastAdded);
  current = s; items = s.items; lastAdded = lastBy.get(s.id) || null;
  if (lastAdded && !items.some((x) => x.id === lastAdded.id)) lastAdded = null;
  $("pick").hidden = true;
  persist(); renderSessionBar(); renderLast(); updateTabCount();
}
function useRegular() { if (isSaleId(current.id)) useSession(sessions.find((x) => x.id === store.get("cs-current", "")) || sessions[0]); }
function saleOn() { return !!settings.saleMode; }
function salePf() { return SALE_PF[settings.salePf] ? settings.salePf : "eb"; }
function saleCount(pf) { return (saleSession(pf, false)?.items || []).reduce((n, x) => n + x.qty, 0); }
/** Logo de plateforme ; celui d'eBay garde sa forme (viewBox 60 × 24). */
function pfLogo(pf, h = 15) {
  return pf === "eb" ? `<svg class="ebay-logo" viewBox="0 0 60 24" style="width:${Math.round(h * 2.5)}px;height:${h}px" aria-label="eBay"><use href="#logo-ebay"/></svg>`
    : `<img src="icons/brands/${pf === "cm" ? "cardmarket" : "vinted"}.png" alt="${SALE_PF[pf]}" width="${h}" height="${h}">`;
}
function renderSalePfCounts() {
  $("salePf").querySelectorAll("[data-spf]").forEach((b) => { b.classList.toggle("on", b.dataset.spf === salePf()); b.querySelector(".pf-n").textContent = saleCount(b.dataset.spf); });
}
function renderScanMode() {
  const on = saleOn();
  $("scanModes").querySelectorAll("[data-smode]").forEach((b) => { const m = (b.dataset.smode === "sale") === on; b.classList.toggle("on", m); b.setAttribute("aria-selected", String(m)); });
  $("view-scan").classList.toggle("sale", on);
  $("salePf").hidden = !on;
  renderSalePfCounts();
}
function applyScanMode() { if (saleOn()) useSession(saleSession(salePf())); else useRegular(); renderScanMode(); renderSessionBar(); renderRack(); }
$("scanModes").addEventListener("click", (e) => {
  const b = e.target.closest("[data-smode]"); if (!b) return;
  const on = b.dataset.smode === "sale"; if (on === saleOn()) return;
  settings.saleMode = on; store.set("cs-settings", settings);
  applyScanMode();
  if (on) { toast(_t("app.miseEnVenteChaqueCarte", SALE_PF[salePf()])); askSalePhotos(salePf()); }
  else { salePhotoOff(); toast(_t("app.sessionLesCartesVontDans")); }
});
$("salePf").addEventListener("click", (e) => {
  const b = e.target.closest("[data-spf]"); if (!b || b.dataset.spf === salePf()) return;
  settings.salePf = b.dataset.spf; store.set("cs-settings", settings);
  applyScanMode(); askSalePhotos(salePf());
});
/* ----- photo auto pour les annonces (eBay, Vinted) : le mode Photo du scanner, en Auto ----- */
function setCam(mode) {
  if (camMode === mode) return;
  camMode = mode; settings.camMode = mode; store.set("cs-settings", settings);
  renderCamMode();
  if (mode === "photo") enterPhotoMode(); else setStatus(scanning ? _t("app.placeUneCarteDansLe") : _t("app.toucheIciPourLancerLa"));
}
function salePhotoOn() { settings.photoMode = "auto"; settings.salePhotoSet = true; store.set("cs-settings", settings); setCam("photo"); renderDrawer(); enterPhotoMode(); renderSessionBar(); }
function salePhotoOff() { if (!settings.salePhotoSet) return; settings.salePhotoSet = false; store.set("cs-settings", settings); setCam("scan"); renderSessionBar(); }
function askSalePhotos(pf) {
  if (pf === "cm") { salePhotoOff(); return; }
  const pref = settings.salePhoto?.[pf];
  if (pref != null && settings.saleNoAsk?.[pf]) { if (pref) salePhotoOn(); else salePhotoOff(); return; }
  openSaleAsk(pf);
}
function openSaleAsk(pf) {
  $("saleAsk")?.remove();
  let remember = true;
  const it = lastAdded && items.find((x) => x.id === lastAdded.id);
  const ov = document.createElement("div"); ov.className = "sale-ask"; ov.id = "saleAsk";
  const check = `<svg class="ico" viewBox="0 0 24 24"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg>`;
  ov.innerHTML = `<div class="sale-dlg" role="dialog" aria-modal="true" aria-labelledby="saleAskT">
    <div class="sale-hd"><span class="sale-lgb">${pfLogo(pf, pf === "eb" ? 18 : 30)}</span><h2 id="saleAskT">${_t("app.photosPourLesAnnonces", SALE_PF[pf])}</h2></div>
    <p>${_t("app.leScannerPeutPrendreUne2", SALE_PF[pf])}</p>
    ${it ? `<div class="sale-ill">${thumb(it, true)}${ico("chev")}<span class="sale-ill-ph">${thumb(it, true)}<i class="cam-dot">${ico("camera")}</i></span></div>` : ""}
    <div class="sale-acts"><button class="fin-btn pri" data-ask="1" type="button">${_t("app.ouiPhotoAutoChaqueCarte", ico("camera"))}</button><button class="fin-btn" data-ask="0" type="button">${_t("app.nonJusteLaListe")}</button></div>
    <button class="sale-rem" type="button" data-ask="rem" role="checkbox" aria-checked="true"><span class="sale-box on">${check}</span>${_t("app.nePlusDemanderPourModifiable", SALE_PF[pf])}</button></div>`;
  ov.addEventListener("click", (e) => {
    const b = e.target.closest("[data-ask]");
    if (!b) { if (e.target === ov) ov.remove(); return; }
    if (b.dataset.ask === "rem") {   // la case se coche sur place, la fenêtre reste
      remember = !remember; b.setAttribute("aria-checked", String(remember));
      const bx = b.querySelector(".sale-box"); bx.classList.toggle("on", remember); bx.innerHTML = remember ? check : ""; return;
    }
    const yes = b.dataset.ask === "1";
    settings.salePhoto = { ...(settings.salePhoto || {}), [pf]: yes }; settings.saleNoAsk = { ...(settings.saleNoAsk || {}), [pf]: remember };
    store.set("cs-settings", settings); ov.remove();
    if (yes) { salePhotoOn(); toast(_t("app.modePhotoAutoUnePhoto")); } else { salePhotoOff(); toast(_t("app.listeSansPhoto", SALE_PF[pf])); }
  });
  document.body.appendChild(ov);
}
$("setSaleAsk").addEventListener("change", (e) => { settings.saleNoAsk = e.target.checked ? {} : { eb: true, vt: true }; store.set("cs-settings", settings); });

/* ----- Listes : bande « Mise en vente », puis les trois plateformes ----- */
const saleVal = (it) => { const p = itemPrice(it); return p && p.lo === p.hi ? p.lo : 0; };
function saleSummary(pf) {
  const l = saleSession(pf, false)?.items || [];
  return { n: l.reduce((t, x) => t + x.qty, 0), v: l.reduce((t, x) => t + saleVal(x) * x.qty, 0), ph: l.filter((x) => x.photos?.length).length, on: l.filter(salePublished).length };
}
function renderSaleHubSubs() {
  const all = Object.keys(SALE_PF).map(saleSummary), n = all.reduce((t, x) => t + x.n, 0);
  $("hubSaleN").textContent = n;
  for (const pf of Object.keys(SALE_PF)) $("hubBlocks").querySelector(`[data-pfn="${pf}"]`).textContent = saleSummary(pf).n;
  for (const pf of Object.keys(SALE_PF)) {
    const s = saleSummary(pf);
    $("listHub").querySelector(`[data-pf-sub="${pf}"]`).textContent = s.n ? `${nCards(s.n)} · ${eur(s.v)}${s.ph ? ` · ${s.ph} photo${s.ph > 1 ? "s" : ""}` : ""}${s.on ? _t("app.enLigne2", s.on) : ""}` : _t("app.listeVide");
  }
}
function openSaleHub() {
  if (view !== "list") showView("list");
  setListHub(true); $("view-list").classList.add("sale-hub"); $("view-list").scrollTop = 0;
}
function openSaleList(pf) {
  if (!SALE_PF[pf]) return;
  listMode = "sale";
  if (view !== "list") showView("list", true);
  openId = null; selecting = false; selected.clear(); showMax = PAGE;
  setListHub(false);
  useSession(saleSession(pf));
  renderList(); $("view-list").scrollTop = 0;
  accLoad();
  if (pf === "eb") saleEbaySales();
}
const EXPORT_HTML = $("exportBtn").innerHTML;
function salePublished(it) { return !!(it.ebay?.listing || it.vtAt); }
/** Emplacement (ligne liée de la collection) et commentaire, sous le code dans la liste de vente. */
function saleNote(it) {
  const r = it.ci && accOn() && accRowOf(it.ci), loc = r?.location_id && ACC.locs?.get(r.location_id), c = it.comment || r?.comment || "";
  return loc || c ? `<span class="sale-note">${loc ? `<b>${ico("box")}${esc(loc)}</b>` : ""}${c ? `<i>${esc(c)}</i>` : ""}</span>` : "";
}
function saleTag(it) { const v = saleSold(it); return !v && it.soldN ? `<span class="tag sold">${_t("app.nVendue", it.soldN, it.soldN > 1 ? "s" : "")}</span>${it.ebay?.listing ? `<span class="tag pub">${_t("app.enLigne")}</span>` : ""}` : v ? `<span class="tag sold">${_t("app.vendueTag")}${v.sold_price != null ? " " + eur(+v.sold_price) : ""}</span>` : it.ebay?.listing ? `<span class="tag pub">${_t("app.enLigne")}</span>` : it.vtAt ? `<span class="tag pub">${_t("app.preparee")}</span>` : ""; }
/** Haut de la liste d'une plateforme : plateformes, titre, stats, « Publier ». */
function renderSaleChrome() {
  const sale = listMode === "sale", pf = salePfOf(current);
  $("view-list").classList.toggle("sale", sale);
  $("salePfSeg").hidden = !sale;
  if (!sale || !pf) {
    $("saleSoldBtn").hidden = true;
    if ($("exportBtn").dataset.sale) { $("exportBtn").innerHTML = EXPORT_HTML; delete $("exportBtn").dataset.sale; $("collTitle").textContent = _t("app.maCollection"); $("statTodoBox").querySelector(".stat-l").textContent = _t("app.verifier"); }
    return;
  }
  const src = listSource(), n = src.reduce((t, x) => t + x.qty, 0), on = src.filter(salePublished).length;
  $("listModeName").textContent = _t("app.miseEnVente", SALE_PF[pf]);
  $("listGames").hidden = true;
  $("sessionTitle").closest(".title-box").hidden = true; $("collTitle").hidden = false; $("collTitle").textContent = _t("app.liste2", SALE_PF[pf]);
  $("sessionDates").hidden = false;
  $("sessionDates").textContent = _t("app.cartesScanneesEnModeMise", on ? ` · ${on} ${pf === "eb" ? _t("app.enLigne") : _t("app.preparee") + (on > 1 ? "s" : "")}` : "");
  $("salePfSeg").querySelectorAll("[data-spf]").forEach((b) => { b.classList.toggle("on", b.dataset.spf === pf); b.querySelector(".pf-n").textContent = saleCount(b.dataset.spf); });
  $("statValueL").textContent = pf === "cm" ? _t("app.coteCardmarket") : _t("app.prixDeVente");
  if (pf !== "cm") { const noPh = src.filter((x) => !x.photos?.length).length; $("statTodo").textContent = noPh; $("statTodoBox").classList.toggle("has", noPh > 0); $("statTodoBox").querySelector(".stat-l").textContent = _t("app.sansPhoto2"); }
  else $("statTodoBox").querySelector(".stat-l").textContent = _t("app.verifier");
  $("exportBtn").dataset.sale = "1";
  $("exportBtn").innerHTML = `${ico("tag")} ${pf === "cm" ? _t("app.exporterCsv") : _t("app.publier")}${n ? " " + n : ""}`;
  $("empty").querySelector("p").textContent = _t("app.listeVidePasseLeScanner", SALE_PF[pf]);
  const sold = src.filter(saleSold).length;
  $("saleSoldBtn").hidden = !sold; $("saleSoldBtn").querySelector("span").textContent = _t("app.retirerLesVendues", sold);
  const w = $("wipeBtn").querySelector("span"); w.textContent = w.textContent.replace(_t("app.cetteSession"), _t("app.cetteListe")).replace(_t("app.viderLaSession"), _t("app.viderLaListe"));
}
$("saleSoldBtn").addEventListener("click", () => {
  const n = items.filter(saleSold).length; if (!n) return;
  items = items.filter((it) => !saleSold(it)); lastAdded = lastAdded && items.some((x) => x.id === lastAdded.id) ? lastAdded : null;
  saveItems(); renderLast(); toast(_t("app.carteVendueRetireeDeLa", n, n > 1 ? "s" : "", n > 1 ? "s" : "", n > 1 ? "s" : ""));
});
$("salePfSeg").addEventListener("click", (e) => { const b = e.target.closest("[data-spf]"); if (b && b.dataset.spf !== salePfOf(current)) openSaleList(b.dataset.spf); });

/* ----- Sélectionner : Publier, Prix, Plateforme, Retirer ----- */
function saleBulk(act) {
  const n = selected.size, pf = salePfOf(current);
  if (act === "pub") { salePublish(picked()); return true; }
  if (act === "del" && picked().some((it) => it.ebay?.listing || it.ci)) { saleWithdraw(picked(), current, true); return true; }
  if (act === "price") {
    openBulk(_t("app.prixDeCarte", n, n > 1 ? "s" : ""), `<div class="chips big">${[["1", _t("app.cote")], ["1.1", _t("app.cote102")], ["1.2", _t("app.cote20")], ["0.9", _t("app.cote10")], ["0", _t("app.effacer")]].map(([f, l]) => `<button class="chip" data-sale-price="${f}">${l}</button>`).join("")}</div>
      <form id="salePriceForm" class="acc-form"><input id="salePriceIn" inputmode="decimal" placeholder="${_t("app.prixPourChaqueCarte")}"><button class="btn primary wide" type="submit">${_t("app.appliquer")}</button></form>
      <p class="muted small">${_t("app.cotePrixMoyen1Jour", pf === "eb" ? _t("app.lesVentesReussiesEbayNe") : "")}</p>`);
    return true;
  }
  if (act === "pf") {
    openBulk(_t("app.deplacerCarteVers", n, n > 1 ? "s" : ""), `<div class="slist">${Object.keys(SALE_PF).filter((k) => k !== pf).map((k) => `<button class="sess-link" data-move-pf="${k}"><span class="pf-lg">${pfLogo(k, k === "eb" ? 12 : 18)}</span><span>${_t("app.liste2", SALE_PF[k])}</span><span class="muted small">${_t("app.nCartesPl", saleCount(k))}</span>${ico("chev")}</button>`).join("")}</div>`);
    return true;
  }
  return false;
}
function saleSheetClick(e) {
  const pr = e.target.closest("[data-sale-price]");
  if (pr) {
    const f = Number(pr.dataset.salePrice); let k = 0;
    for (const it of picked()) { if (!f) { it.price = ""; k++; continue; } const p = cmPrice(it.cm); if (p && p.lo === p.hi) { it.price = (Math.round(p.lo * f * 100) / 100).toFixed(2); k++; } }
    endBulk(f ? _t("app.prixPoseSurCarte", k, k > 1 ? "s" : "") : _t("app.prixEffacesLaCoteApplique")); return true;
  }
  const mv = e.target.closest("[data-move-pf]");
  if (mv) {
    const target = saleSession(mv.dataset.movePf), moving = picked();
    for (const it of moving) { const twin = target.items.find((x) => mergeKey(x) === mergeKey(it)); if (twin) { twin.qty += it.qty; mergePhotos(twin, it); } else target.items.unshift(it); }
    target.updatedAt = Date.now();
    items = items.filter((x) => !selected.has(x.id));
    if (lastAdded && selected.has(lastAdded.id)) lastAdded = null;
    endBulk(_t("app.carteDeplaceeVersLaListe", moving.length, moving.length > 1 ? "s" : "", moving.length > 1 ? "s" : "", SALE_PF[mv.dataset.movePf])); return true;
  }
  return false;
}
function salePriceSubmit() {
  const v = parseFloat(String($("salePriceIn").value).replace(",", "."));
  if (!(v > 0)) { toast(_t("app.prixInvalide")); return; }
  picked().forEach((it) => (it.price = v.toFixed(2)));
  endBulk(_t("app.prixApplique", eur(v)));
}

/* ----- fiche d'annonce : la fiche carte, avec les photos et le texte de la plateforme ----- */
function openSaleCard(id) {
  collScroll = $("view-list").scrollTop;
  cardPg = { sale: salePfOf(current), sid: current.id, id };
  showView("card"); renderCardPage();
}
const saleName = (it) => cardName(it);   // carte française : nom français
const LANG_WORD_FR = { French: "Français", English: "Anglais", German: "Allemand", Italian: "Italien", Spanish: "Espagnol", Portuguese: "Portugais", Japanese: "Japonais" };
const COND_TXT = { MT: "Mint", NM: "Near Mint", EX: "Excellent", GD: "Good", LP: "Light Played", PL: "Played", PO: "Poor" };
function autoEbTitle(it) {
  const tail = [it.code, it.rarity, LANG_SHORT[it.lang] || "", it.condition, it.firstEd ? "1st" : ""].filter(Boolean).join(" ");
  const nm = saleName(it), room = 80 - tail.length - 1, name = nm.length > room ? nm.slice(0, Math.max(10, room - 1)).trimEnd() + "…" : nm;
  return (name + " " + tail).slice(0, 80);
}
const ebTitle = (it) => it.ebTitle || autoEbTitle(it);
const vtDesc = (it) => it.vtDesc || `${saleName(it)} – ${it.code}${it.set ? ` (${it.set})` : ""}${it.rarity ? `, ${it.rarity}` : ""}. Langue : ${LANG_WORD_FR[it.lang] || it.lang}. État : ${COND_TXT[it.condition] || it.condition}${it.firstEd ? ", 1re édition" : ""}. Envoi sous sleeve + toploader.`;
/** Image officielle de la carte (lien complet, pour eBay). */
function officialImg(it) {
  if (gameOf(it) === "ygo") { const id = cardImgId(it); return id ? `https://images.ygoprodeck.com/images/cards/${id}.jpg` : ""; }
  const u = rbImg(it); return u ? new URL(u, location.href).href : "";
}
const salePrice = (it, pf) => { const o = ownPrice(it); if (o != null) return o; const v = saleVal(it); return v ? Math.round(v * (pf === "eb" ? ebCoef() : 1) * 100) / 100 : null; };
function renderSaleCard() {
  const { s, it } = cardCtx(); if (!it) { closeCardPage(); return; }
  const pf = salePfOf(s), ps = (it.photos || []).map((id) => photoCache?.find((p) => p.id === id)).filter(Boolean), off = officialImg(it);
  refreshCands(it);
  const extra = pf === "eb" ? `<label class="full">${_t("app.titreDeAnnonceEbay80")}<input data-f="ebTitle" maxlength="80" value="${esc(ebTitle(it))}"></label>`
    : pf === "vt" ? `<label class="full">${_t("app.descriptionVinted")}<textarea data-f="vtDesc" rows="3">${esc(vtDesc(it))}</textarea></label>` : "";
  const panel = editPanel(it).replace('<div class="edit">', '<div class="edit">' + extra).replace(">Commentaire<input", pf === "cm" ? ">Commentaire Cardmarket<input" : ">Note<input");
  const price = salePrice(it, pf);
  const pubTxt = pf === "eb" ? (it.ebay?.listing ? _t("app.mettreJourSurEbay") : _t("app.publierSurEbay")) : pf === "vt" ? _t("app.preparerAnnonceVinted") : _t("app.exporterPourCardmarketCsv");
  $("cardPage").innerHTML = `
    <div class="card-hero">
      ${thumb(it, true)}
      <div class="card-hero-txt">
        <h1 class="card-name">${esc(cardName(it))}</h1>
        <span class="meta">${metaHtml(it)}</span>
        <span class="tags">${it.rarity ? `<span class="tag">${esc(it.rarity)}</span>` : `<span class="tag warn">${_t("app.rareteChoisir2")}</span>`}${ps.length ? `<span class="tag ph">${_t("app.photoDuScan2")}</span>` : ""}${saleTag(it)}</span>
        <span class="muted small sale-of">${_t("app.annonce", pfLogo(pf, pf === "eb" ? 11 : 16), SALE_PF[pf])}</span>
      </div>
      ${priceHtml(it)}
    </div>
    <div class="sale-gal">${ps.map((p) => `<button type="button" data-act="photo" data-photo="${p.id}" aria-label="${_t("app.photoDuScan")}"><img src="${blobUrl(p)}" alt=""></button>`).join("")}${off ? `<span class="sg-off" title="${_t("app.imageOfficielle")}"><img src="${esc(off)}" alt="${_t("app.imageOfficielle")}" referrerpolicy="no-referrer" onerror="this.parentNode.remove()"></span>` : ""}<button type="button" data-act="ownphoto" aria-label="${_t("app.ajouterUnePhoto")}">${ico("camera")}</button></div>
    <p class="muted small card-count">${_t("app.cesReglagesValentPourAnnonce", SALE_PF[pf])}</p>
    <div class="item card-item ${it.rarity ? "" : "todo"}" data-id="${esc(it.id)}">${panel}</div>
    ${pf === "eb" ? `<div class="sale-panel" id="ebLive"></div>` : ""}
    ${it.ebay?.listing ? `<div class="sale-live"><a class="btn" href="${esc(ebListingUrl(it.ebay))}" target="_blank" rel="noopener">${_t("app.voirMonAnnonce", ico("ext"))}</a><button class="btn danger" data-act="ebdel" type="button">${_t("app.retirerEbay")}</button></div>` : ""}
    <button class="btn primary wide sale-pub" data-act="salepub" type="button">${ico("tag")} ${pubTxt}${price ? ` · ${eur(price)}` : ""}</button>`;
  if (pf === "eb") renderEbayLive(it);
}
function saleCardClick(a, b, s, it) {
  if (a === "salepub") { salePublish([it], s); return true; }
  if (a === "ebdel") { saleWithdraw([it], s, false); return true; }
  if (a === "del" && (it.ebay?.listing || it.ci)) { saleWithdraw([it], s, true); return true; }   // retirée de la liste : l'annonce aussi, et la collection revient à « Collection »
  if (a === "ebtab") { ebTab = b.dataset.tab; renderEbayLive(it); return true; }
  return false;
}

/* ----- eBay : fonction Supabase « ebay » (le Cert ID et les jetons restent chez Supabase) ----- */
async function ebayCall(route, body, method = "POST") {
  const { data, error } = await sb.functions.invoke("ebay/" + route, { method, body });
  if (error) {
    let m = error.message, j = null;
    try { j = await error.context.json(); const e = j.errors?.[0]; m = j.error || (e && (e.longMessage || e.message)) || m; } catch { /* réponse sans détail */ }
    throw Object.assign(new Error(m), { status: error.context?.status, ebay: j?.errors || [], reconnect: !!j?.reconnect });
  }
  return data;
}
const ebayApi = (method, path, opts = {}) => ebayCall("api", { method, path, ...opts });
let EB_ENV = "production";
const ebCfg = () => { try { return JSON.parse(localStorage.getItem("skanr-ebay-" + EB_ENV)) || {}; } catch { return {}; } };   // réglages du site (même adresse)
const ebCoef = () => (ebCfg().coef > 0 ? ebCfg().coef : 1);
const ebListingUrl = (e) => `https://www.${e.env === "sandbox" ? "sandbox.ebay.com" : "ebay.fr"}/itm/${e.listing}`;
/* offres en cours (Browse API) : gardées 10 minutes par recherche */
const ebLive = new Map(); let ebTab = "live";
async function renderEbayLive(it) {
  const box = $("ebLive"); if (!box) return;
  const q = ebayQuery(it), host = ebayHost(it);
  const head = `<h3>${_t("app.surEbay", pfLogo("eb", 15))} <small id="ebLiveAt"></small></h3>`;
  const links = `<div class="chips"><a class="chip" href="${esc(ebayUrl(host, q))}" target="_blank" rel="noopener">${_t("app.annonces", ico("ext"))}</a><a class="chip" href="${esc(ebayUrl(host, q, true))}" target="_blank" rel="noopener">${_t("app.ventesReussies2", ico("ext"))}</a></div>`;
  const tabs = `<div class="segmented" role="tablist"><button class="seg${ebTab === "live" ? " on" : ""}" data-act="ebtab" data-tab="live" type="button">${_t("app.offresEnCours")}</button><button class="seg${ebTab === "sold" ? " on" : ""}" data-act="ebtab" data-tab="sold" type="button">${_t("app.ventesReussies")}</button></div>`;
  if (ebTab === "sold") { box.innerHTML = head + tabs + `<p class="muted small">${_t("app.lesVentesReussiesNeSont")}</p>` + links; return; }
  if (!sb || !user) { box.innerHTML = head + tabs + `<p class="muted small">${_t("app.connecteToiReglagesComptePour4")}</p>` + links; return; }
  let r = ebLive.get(q);
  if (!r || Date.now() - r.at > 600e3) {
    box.innerHTML = head + tabs + `<p class="muted small">${_t("app.lectureDesOffresEnCours")}</p>`;
    try { r = { at: Date.now(), d: await ebayApi("GET", "/buy/browse/v1/item_summary/search", { query: { q, limit: "50", sort: "price" } }) }; ebLive.set(q, r); }
    catch (e) {
      if ($("ebLive") !== box) return;
      box.innerHTML = head + tabs + `<p class="muted small">${/refus/i.test(e.message) ? _t("app.offresEnCoursLaFonction") : _t("app.ebayIndisponible") + esc(e.message)}</p>` + links; return;
    }
    if ($("ebLive") !== box || cardPg?.id !== it.id || ebTab !== "live") return;
  }
  const list = (r.d.itemSummaries || []).filter((x) => x.price?.currency === "EUR"), pr = list.map((x) => +x.price.value).sort((a, b) => a - b);
  const med = pr.length ? pr[Math.floor(pr.length / 2)] : null;
  box.innerHTML = head + `<div class="sale-kpis"><div>${_t("app.annoncesEnLigne2", r.d.total ?? list.length)}</div><div>${_t("app.moinsChere2", pr.length ? eur(pr[0]) : "—")}</div><div>${_t("app.prixMedian2", med != null ? eur(med) : "—")}</div></div>`
    + tabs + (list.length ? list.slice(0, 6).map((x) => `<a class="sale-row" href="${esc(x.itemWebUrl || "#")}" target="_blank" rel="noopener"><b>${eur(+x.price.value)}</b><span>${esc(x.title || "")}</span><small>${esc([x.condition, x.itemLocation?.country].filter(Boolean).join(" · "))}</small></a>`).join("") : `<p class="muted small">${_t("app.aucuneOffreEnCoursPour", esc(q))}</p>`) + links;
  $("ebLiveAt").textContent = _t("app.relu", new Date(r.at).toLocaleTimeString(LOCALE, { hour: "2-digit", minute: "2-digit" }));
}
/* publication : même annonce que le site (catégorie 183454, état « Non gradée » + état de la carte, SKU SKANR-<id>) */
const EB_JEU = { ygo: "Yu-Gi-Oh!", pk: "Pokémon JCC", pj: "Pokémon JCC", op: "One Piece (JCC)", rb: "Riftbound: League of Legends TCG", nm: "Naruto (JCC)", mg: "Magic : l'assemblée (MTG)" };
const EB_COND = { MT: "400010", NM: "400010", EX: "400015", GD: "400016", LP: "400016", PL: "400017", PO: "400017" };
async function ebSeller() {
  const st = await ebayCall("status", undefined, "GET");
  if (!st.connected) throw new Error(_t("app.relieAbordTonCompteEbay"));
  EB_ENV = st.env || "production";
  const get = (p, q) => ebayApi("GET", p, { query: q }).catch(() => ({}));
  const [loc, fp, pp, rp] = await Promise.all([get("/sell/inventory/v1/location/SKANR"), get("/sell/account/v1/fulfillment_policy", { marketplace_id: "EBAY_FR" }),
    get("/sell/account/v1/payment_policy", { marketplace_id: "EBAY_FR" }), get("/sell/account/v1/return_policy", { marketplace_id: "EBAY_FR" })]);
  const cfg = ebCfg(), pick = (l, k, id) => ((l || []).find((p) => p[id] === cfg[k]) || (l || []).find((p) => /^SkanR/i.test(p.name)) || (l || [])[0])?.[id];
  const pol = { fulfillmentPolicyId: pick(fp.fulfillmentPolicies, "fulfillment", "fulfillmentPolicyId"), paymentPolicyId: pick(pp.paymentPolicies, "payment", "paymentPolicyId"), returnPolicyId: pick(rp.returnPolicies, "return", "returnPolicyId") };
  if (!loc.location || !pol.fulfillmentPolicyId || !pol.paymentPolicyId || !pol.returnPolicyId) throw new Error(_t("app.prepareTonCompteVendeurEbay"));
  return { env: EB_ENV, pol };
}
/** Photos de la carte hébergées chez eBay : envoyées au site si besoin, puis copiées par eBay depuis un lien signé. */
async function ebPhotoUrls(it) {
  const ps = (it.photos || []).map((id) => photoCache?.find((p) => p.id === id)).filter(Boolean).slice(0, 12);
  if (!ps.length) return [];
  const unsent = ps.filter((p) => !p.sent);
  if (unsent.length) { await sendPhotos(unsent); if (unsent.some((p) => !p.sent)) throw new Error(_t("app.photosNonEnvoyeesAuSite")); }
  const out = [];
  for (const p of ps) {
    if (p.eps?.u && p.eps.e > Date.now() + 2 * 864e5) { out.push(p.eps.u); continue; }
    const { data, error } = await sb.storage.from("card-photos").createSignedUrl(`${user.id}/${p.id}.jpg`, 3600);
    if (error || !data?.signedUrl) throw new Error(_t("app.photoIntrouvableSurLeSite"));
    const r = await ebayApi("POST", "/commerce/media/v1_beta/image/create_image_from_url", { body: { imageUrl: data.signedUrl } });
    if (!/^https:\/\//.test(r?.imageUrl || "")) throw new Error(_t("app.photoRefuseeParEbay"));
    p.eps = { u: r.imageUrl, e: Date.parse(r.expirationDate) || Date.now() + 30 * 864e5 }; await idb.putPhoto(p).catch(() => {}); out.push(r.imageUrl);
  }
  return out;
}
function ebBlockers(it) {
  const b = [], p = salePrice(it, "eb");
  if (!it.rarity && !isSealed(it)) b.push(_t("app.rareteChoisir"));
  if (!(p > 0)) b.push(_t("app.pasDePrix")); else if (p < 1) b.push(_t("app.prixSous1"));
  if (!EB_JEU[gameOf(it)] || isSealed(it)) b.push(_t("app.pasVendueSurEbayDepuis"));
  if (!it.photos?.length && !officialImg(it)) b.push(_t("app.pasImage"));
  return b;
}
async function ebPublishOne(it, st, sku = "SKANR-" + (it.ci || it.id)) {
  const lang = LANG_WORD_FR[it.lang] || it.lang, nm = saleName(it), urls = [...await ebPhotoUrls(it), officialImg(it)].filter((u) => /^https:\/\//.test(u) && u.length <= 500).slice(0, 24);
  const aspects = { "Jeu": [EB_JEU[gameOf(it)]], "Nom de la carte": [nm.slice(0, 65)], "Langue": [lang] };
  if (it.code) aspects["Numéro de carte"] = [it.code];
  if (it.rarity) aspects["Rareté"] = [it.rarity.slice(0, 65)];
  if (it.set) aspects["Set"] = [it.set.slice(0, 65)];
  if (it.foil) aspects["Finition"] = ["Holo"];
  if (it.firstEd) aspects["Caractéristiques"] = ["1ère édition"];
  const h = (x) => esc(String(x ?? ""));
  const description = `<p><b>${h(nm)}</b></p><ul><li>Jeu : ${h(EB_JEU[gameOf(it)])}</li><li>Extension : ${h(it.set)} (${h(it.code)})</li>${it.rarity ? `<li>Rareté : ${h(it.rarity)}</li>` : ""}<li>Langue : ${h(lang)}</li><li>État : ${h(COND_TXT[it.condition] || it.condition)} (barème Cardmarket)</li>${it.firstEd ? "<li>1re édition</li>" : ""}</ul>
    <p>${it.photos?.length ? "Photos : la carte envoyée (exemplaire réel), puis l'illustration officielle." : "Photo d'illustration : la carte envoyée est celle décrite ci-dessus."} Envoi soigné sous pochette et protection rigide.</p>`;
  const price = { value: salePrice(it, "eb").toFixed(2), currency: "EUR" };
  await ebayApi("PUT", `/sell/inventory/v1/inventory_item/${sku}`, { body: { availability: { shipToLocationAvailability: { quantity: it.qty } }, condition: "USED_VERY_GOOD",
    conditionDescriptors: [{ name: "40001", values: [EB_COND[it.condition] || "400010"] }], product: { title: ebTitle(it), description, aspects, imageUrls: urls } } });
  const offer = { availableQuantity: it.qty, categoryId: "183454", listingDescription: description, merchantLocationKey: "SKANR", listingPolicies: st.pol, pricingSummary: { price } };
  let offerId = it.ebay?.offer, fresh = false;
  if (!offerId) {
    try { offerId = (await ebayApi("POST", "/sell/inventory/v1/offer", { body: { sku, marketplaceId: "EBAY_FR", format: "FIXED_PRICE", ...offer } })).offerId; fresh = true; }
    catch (e) {   // offre déjà créée pour ce SKU (essai précédent) : on la reprend
      offerId = e.ebay?.[0]?.parameters?.find((p) => p.name === "offerId")?.value || (await ebayApi("GET", "/sell/inventory/v1/offer", { query: { sku, marketplace_id: "EBAY_FR" } }).catch(() => ({}))).offers?.[0]?.offerId;
      if (!offerId) throw e;
    }
  }
  if (!fresh) await ebayApi("PUT", `/sell/inventory/v1/offer/${offerId}`, { body: offer });
  const pub = await ebayApi("POST", `/sell/inventory/v1/offer/${offerId}/publish`, { body: {} });
  it.ebay = { sku, offer: offerId, listing: pub.listingId || it.ebay?.listing, env: st.env, price: +price.value, at: new Date().toISOString() };
}
const exportCsvNow = () => $("exportBtn").click();   // dans une liste Cardmarket, le bouton garde l'export CSV
/* ----- lien avec la collection du compte (collection_items, comme le site) -----
   Publier (eBay), préparer (Vinted) ou exporter (Cardmarket) une carte d'une liste de vente la met « En vente » dans la
   collection : la même carte y est retrouvée (même version, langue, édition, foil, état ; statut Collection ou À vendre),
   coupée si la ligne en compte plus ; sinon une ligne est créée (id = celui de la carte de la liste). La ligne liée
   est gardée dans it.ci. Le SKU eBay est celui de cette ligne (SKANR-<id>) : le relevé des ventes du site la passe en
   « Vendue », et la liste de vente le montre. */
const PF_STATUS = { cm: "cm", eb: "ebay", vt: "vinted" };
/** Ligne de la collection qui correspond à la carte (pure : testée à part). */
function saleMatch(rows, it, want) {
  return rows.find((x) => !x.deleted && (x.status === "collection" || x.status === "avendre") && x.qty > 0 && x.game === want.game
    && x.card_key === want.card_key && (x.rarity || "") === want.rarity && x.lang === want.lang && !!x.first_ed === want.first_ed && !!x.foil === want.foil
    && (!x.condition || !want.condition || x.condition === want.condition) && !x.extra?.ebay?.listing) || null;
}
async function saleLink(list, pf, sess = current) {
  if (!sb || !user || !list.length) return 0;
  await accLoad(true); if (!accOn()) return 0;
  const CI = await accMod(), st = PF_STATUS[pf], fresh = [];
  let n = 0;
  for (const it of list) {
    let r = it.ci && accRowOf(it.ci);
    if (r && r.status === "vendu") continue;   // déjà vendue : on n'y touche plus
    const want = { ...CI.fromSession(it, sess.id), source: "vente:" + pf };
    if (!r) {
      const m = saleMatch(ACC.rows, it, want);
      if (m && m.qty > it.qty) {   // la ligne en a plus : on en détache les exemplaires vendus
        accPatch(m, { qty: m.qty - it.qty });
        fresh.push({ ...want, location_id: m.location_id || null, buy_price: m.buy_price ?? null, tags: m.tags || [], source: m.source || want.source, status: st }); it.ci = it.id;
      } else if (m) { it.ci = m.id; r = m; }
      else { fresh.push({ ...want, status: st }); it.ci = it.id; }
    }
    if (r) accPatch(r, { status: st, qty: it.qty, condition: want.condition || r.condition, ...(want.price != null ? { price: want.price } : {}), ...(want.comment ? { comment: want.comment } : {}) });
    n++;
  }
  if (fresh.length) {
    const rows = await ciInsert(CI, fresh, { ignoreDuplicates: false });
    ACC.rows = [...rows, ...ACC.rows.filter((r) => !rows.some((x) => x.id === r.id))]; accSave(); accChanged();
  }
  saveSession(sess);
  return n;
}
/** Une fois l'annonce eBay en ligne : elle est notée sur la ligne de la collection (même forme que le site). */
function saleLinkEbay(it) {
  const r = it.ci && accRowOf(it.ci); if (!r || !it.ebay) return;
  accPatch(r, { status: "ebay", extra: { ...(r.extra || {}), ebay: { sku: it.ebay.sku, offer: it.ebay.offer, listing: it.ebay.listing, env: it.ebay.env, at: it.ebay.at, qty: it.qty, price: it.ebay.price } } });
}
/** Ligne de la collection vendue (relevé eBay ou « Vendue » sur le site). */
function saleSold(it) { const r = it.ci && accOn() && accRowOf(it.ci); return r && r.status === "vendu" ? r : null; }
/* ----- retrait d'eBay : la fiche du SKU est supprimée (comme le site : le simple « withdraw » laisse l'annonce active) -----
   drop = false : la carte reste dans la liste eBay, hors ligne (collection : « À vendre ») ;
   drop = true  : la carte quitte aussi la liste de vente (collection : « Collection »). */
async function saleWithdraw(list, sess = current, drop = false) {
  const live = list.filter((it) => it.ebay?.listing && !saleSold(it));
  if (live.length && !(sb && user)) { toast(_t("app.connecteToiReglagesComptePour3")); return; }
  if (!confirm(drop ? _t("app.retirerCarteDeLaListe", list.length, list.length > 1 ? "s" : "", live.length ? _t("app.etTerminerAnnonceEbayEn", live.length, live.length > 1 ? "s" : "") : "")
    : _t("app.terminerSurEbayLaCarte", live.length > 1 ? _t("app.lesAnnonces", live.length) : _t("app.lAnnonce")))) return;
  let done = 0, fail = "";
  if (live.length) await accLoad(true);
  for (const it of live) {
    try {
      await ebayApi("DELETE", `/sell/inventory/v1/inventory_item/${it.ebay.sku}`).catch((e) => { if (e.status !== 404) throw e; });
      it.ebay = undefined; done++;
    } catch (e) { console.warn(e); fail = `${it.nameFR} : ${e.message}`; break; }
  }
  const ok = list.filter((it) => !it.ebay?.listing);
  for (const it of ok) {
    const r = it.ci && accOn() && accRowOf(it.ci);
    if (r && r.status !== "vendu") { const { ebay, ...extra } = r.extra || {}; accPatch(r, { status: drop ? "collection" : "avendre", extra }); }
  }
  if (drop) {
    const gone = new Set(ok.map((it) => it.id));
    sess.items = sess.items.filter((x) => !gone.has(x.id));
    if (sess === current) { items = sess.items; selected.clear(); if (lastAdded && gone.has(lastAdded.id)) lastAdded = null; }
  }
  saveSession(sess); renderLast();
  if (view === "card") { if (drop) closeCardPage(); else renderCardPage(); } else renderList();
  toast(fail ? _t("app.retireeArret", done, done > 1 ? "s" : "", fail) : drop ? _t("app.carteRetireeDeLaListe", ok.length, ok.length > 1 ? "s" : "", ok.length > 1 ? "s" : "", done ? _t("app.annonceEbayTerminee", done, done > 1 ? "s" : "", done > 1 ? "s" : "") : "") : _t("app.annonceTermineeSurEbay"), fail ? 7000 : 3500);
}
/* ----- ventes eBay relevées depuis l'appli (même règle que la page Ventes du site) : chaque ligne de commande
   d'une carte SkanR est notée une fois (extra.ebay_line) ; une vente partielle détache les exemplaires vendus. */
let ebSalesAt = 0;
async function saleEbaySales(force = false) {
  const sess = saleSession("eb", false);
  if (!sb || !user || !sess?.items.some((it) => it.ebay?.listing)) return;
  if (!force && Date.now() - ebSalesAt < 5 * 60e3) return; ebSalesAt = Date.now();
  let lines = [];
  try {
    if (!(await ebayCall("status", undefined, "GET")).connected) return;
    const from = new Date(Date.now() - 90 * 864e5).toISOString().replace(/\.\d+Z$/, ".000Z");
    for (let offset = 0; offset < 1000; offset += 200) {
      const r = await ebayApi("GET", "/sell/fulfillment/v1/order", { query: { filter: `creationdate:[${from}..]`, limit: "200", offset: String(offset) } });
      for (const o of r.orders || []) for (const l of o.lineItems || []) if ((l.sku || "").startsWith("SKANR-"))
        lines.push({ id: l.sku.slice(6), line: l.lineItemId, order: o.orderId, qty: l.quantity, price: +(l.lineItemCost?.value || 0) / (l.quantity || 1), at: o.creationDate, cancelled: o.cancelStatus?.cancelState === "CANCELED" });
      if (!r.next || !(r.orders || []).length) break;
    }
    await accLoad(true);
  } catch (e) { console.warn("ventes eBay", e); return; }
  if (!accOn()) return;
  const CI = await accMod(), seen = new Set(ACC.rows.map((r) => r.extra?.ebay_line).filter(Boolean));
  let n = 0;
  for (const l of lines) {
    if (l.cancelled || seen.has(l.line)) continue;
    const r = ACC.rows.find((x) => x.id === l.id && x.status !== "vendu"); if (!r) continue;
    const it = sess.items.find((x) => x.ci === r.id);
    const q = Math.min(r.qty, l.qty), ch = { status: "vendu", sold_price: Math.round(l.price * 100) / 100, sold_at: l.at, extra: { ...(r.extra || {}), sold_on: "ebay", ebay_line: l.line, ebay_order: l.order } };
    try {
      if (q < r.qty) {   // vente partielle : eBay a déjà baissé la quantité en ligne
        const { id, created_at, updated_at, ...rest } = r;
        const [row] = await ciInsert(CI, [{ ...rest, ...ch, id: uid(), qty: q }], { ignoreDuplicates: false }); ACC.rows.unshift(row);
        accPatch(r, { qty: r.qty - q, extra: { ...(r.extra || {}), ebay: r.extra?.ebay && { ...r.extra.ebay, qty: r.qty - q } } });
        if (it) { it.qty = Math.max(1, it.qty - q); it.soldN = (it.soldN || 0) + q; if (it.ebay) it.ebay.qty = it.qty; }
      } else accPatch(r, ch);
      seen.add(l.line); n++;
    } catch (e) { console.warn("vente eBay", e); }
  }
  if (n) { saveSession(sess); accChanged(); if (view === "list" && listMode === "sale") renderList(); toast(_t("app.venteEbayNotee", n, n > 1 ? "s" : "", n > 1 ? "s" : "")); }
}
let salePublishing = false;
async function salePublish(list, sess = current) {
  const pf = salePfOf(sess);
  if (!pf) return;
  if (!list.length) { toast(_t("app.rienPublier")); return; }
  if (pf === "cm") {   // Cardmarket : l'export CSV habituel (à importer sur Cardmarket ou avec l'extension)
    if (view === "card") closeCardPage();
    exportCsvNow(); return;
  }
  if (pf === "vt") {   // Vinted n'a pas d'API : la description est copiée, les photos partagées vers l'appli Vinted
    try { await navigator.clipboard.writeText(list.map(vtDesc).join("\n\n")); } catch { /* presse-papiers refusé */ }
    const ps = list.flatMap((it) => (it.photos || []).map((id) => photoCache?.find((p) => p.id === id)).filter(Boolean));
    if (ps.length) await sharePhotos(ps);
    for (const it of list) it.vtAt = Date.now();
    saleLink(list, "vt", sess).catch((e) => console.warn(e));
    saveSession(sess); if (view === "card") renderCardPage();
    toast(_t("app.descriptionCopieeColleLaDans", ps.length ? _t("app.photoPartagee", ps.length, ps.length > 1 ? "s" : "", ps.length > 1 ? "s" : "") : ""), 5000); return;
  }
  if (!sb || !user) { toast(_t("app.connecteToiReglagesComptePour2")); return; }
  if (salePublishing) return;
  const bad = list.map((it) => [it, ebBlockers(it)]).filter(([, b]) => b.length), ok = list.filter((it) => !bad.some(([x]) => x === it));
  if (!ok.length) { toast(_t("app.impossibleDePublier", bad[0][0].nameFR, bad[0][1].join(", ")), 5000); return; }
  if (!confirm(_t("app.publierAnnonceSurEbay", ok.length, ok.length > 1 ? "s" : "", eur(ok.reduce((t, it) => t + salePrice(it, "eb") * it.qty, 0)), bad.length ? _t("app.carteMiseDeCote", bad.length, bad.length > 1 ? "s" : "", bad.length > 1 ? "s" : "", bad[0][1][0]) : ""))) return;
  salePublishing = true; let done = 0, fail = "";
  try {
    toast(_t("app.connexionEbay"));
    const st = await ebSeller();
    await saleLink(ok, "eb", sess).catch((e) => { console.warn(e); toast(_t("app.collectionNonMiseJour") + (e.message || e)); });
    for (const it of ok) {
      toast(_t("app.publication", done + 1, ok.length));
      try { await ebPublishOne(it, st); saleLinkEbay(it); done++; saveSession(sess); } catch (e) { console.warn(e); fail = `${it.nameFR} : ${e.message}`; break; }
    }
  } catch (e) { fail = e.message; }
  salePublishing = false;
  if (view === "card") renderCardPage(); else renderList();
  toast(fail ? _t("app.publieeArret", done, done > 1 ? "s" : "", fail) : _t("app.annonceEnLigneSurEbay", done, done > 1 ? "s" : ""), fail ? 7000 : 4000);
}

/* ----- pages: auth → home → scanner / lists / settings ----- */
const VIEWS = ["auth", "home", "scan", "list", "settings", "photos", "card", "orders", "grade"];
let view = null;
/** keepList: back to the list as it was (from a product page), not to the 3-button "Liste" page. */
function showView(v, keepList = false) {
  if (v === "home") setTimeout(caleAccueil, 0);
  if (hubLeaving) { clearTimeout(hubLeaving); hubLeaving = 0; $("view-home").classList.remove("leaving"); }
  view = v;
  if (v !== "card") cardPg = null;
  // Mise en vente : le scanner (et la liste de vente ouverte) travaillent dans la liste de la plateforme
  if (v === "scan") applyScanMode();
  else if (!(listMode === "sale" && (v === "card" || (v === "list" && keepList)))) useRegular();
  for (const n of VIEWS) $("view-" + n).hidden = v !== n;
  $("tabs").hidden = v === "auth";
  document.querySelectorAll(".tab").forEach((t) => t.classList.toggle("on", t.dataset.view === (v === "card" ? "list" : v)));
  $("view-" + v).scrollTop = 0; // each page scrolls inside itself, never the whole app
  if (v !== "scan" && (scanning || (camMode === "photo" && liveTrack()))) pauseScan();
  else if (v !== "scan" && visualWarmup) releaseVisualScanner();
  if (v === "scan") warmVisualScanner();
  if (v === "photos") renderPhotos();
  if (v === "orders") { renderOrders(); loadOrders(); }
  if (v === "scan") autoStartCamera(); // the camera starts by itself when the Scanner opens
  if (v === "scan" && !store.get("cs-offline-asked", false)) { // first visit: which games to keep on the phone
    store.set("cs-offline-asked", true);
    offline.open(_t("app.choisisLesJeuxGarderSur"));
  }
  if (v === "settings") { offline.summary().then((t) => { $("offlineInfo").textContent = t; }); accLoad(); renderLocSettings(); setOpen(null); }
  if (v === "home") renderHome();
  if (v === "grade") import("./grade.js?v=6").then((m) => m.open($("view-grade"))).catch((e) => { console.error(e); toast(_t("app.preGradingIndisponibleVerifieTa")); });
  if (v === "list") { if (keepList) setListHub(false); else setListHub(true); growTitle(); }
  fitText();
}
$("scanBackBtn").addEventListener("click", () => showView("home"));
$("tabs").addEventListener("click", (e) => { const b = e.target.closest(".tab"); if (b) showView(b.dataset.view); });
/* iOS 26, app on the home screen: the page can believe the screen is shorter by the status bar height, which
   leaves an empty strip under the bottom bar. Only in that case (installed app, portrait, gap of a status bar),
   the fixed frame and the bottom bar are pushed down by the missing height. */
function fixIosViewport() {
  // iPhone/iPad only (navigator.standalone exists only there): on Android screen.height also counts the system
  // bars, so the same difference is normal and must not move anything
  const iosApp = navigator.standalone === true && /iPhone|iPad|iPod/.test(navigator.userAgent);
  const gap = iosApp && innerWidth < innerHeight ? screen.height - innerHeight : 0;
  document.documentElement.style.setProperty("--vp-gap", (gap >= 15 && gap <= 80 ? gap : 0) + "px");
}
fixIosViewport(); addEventListener("resize", fixIosViewport); visualViewport?.addEventListener("resize", fixIosViewport);
/* Screen diagnostic: tap the logo of the home page 5 times, take a screenshot, send it. */
let logoTaps = 0, logoT = 0;
document.querySelector("#view-home .hub-head .logo")?.addEventListener("click", () => {
  clearTimeout(logoT); logoT = setTimeout(() => (logoTaps = 0), 1500);
  if (++logoTaps < 5) return; logoTaps = 0;
  const probe = (css) => { const d = document.createElement("div"); d.style.cssText = `position:fixed;top:0;left:0;width:1px;visibility:hidden;${css}`; document.body.appendChild(d); const h = d.getBoundingClientRect().height; d.remove(); return Math.round(h); };
  const tb = $("tabs").getBoundingClientRect(), vv = window.visualViewport;
  const lines = [
    `écran ${screen.width}×${screen.height} · fenêtre ${innerWidth}×${innerHeight} · outer ${outerHeight}`,
    `html ${document.documentElement.clientHeight} · visualViewport ${vv ? Math.round(vv.height) + " (décalage " + Math.round(vv.offsetTop) + ")" : "—"}`,
    `100vh ${probe("height:100vh")} · 100lvh ${probe("height:100lvh")} · 100svh ${probe("height:100svh")} · 100dvh ${probe("height:100dvh")}`,
    `zone sûre haut ${probe("height:env(safe-area-inset-top)")} · bas ${probe("height:env(safe-area-inset-bottom)")}`,
    `barre du bas ${Math.round(tb.top)} → ${Math.round(tb.bottom)} · compensation ${getComputedStyle(document.documentElement).getPropertyValue("--vp-gap") || "0"}`,
    `installée ${navigator.standalone ? "oui" : "non"} · ${navigator.userAgent.match(/OS [\d_]+/)?.[0] || ""}`,
  ];
  const box = document.createElement("pre");
  box.style.cssText = "position:fixed;left:8px;right:8px;top:calc(env(safe-area-inset-top) + 8px);z-index:99;margin:0;padding:12px;background:#0e1522;color:#eef3fa;border:1px solid #2fd3ff;border-radius:6px;font:12px/1.5 ui-monospace,monospace;white-space:pre-wrap";
  box.textContent = lines.join("\n") + "\n\n(touche pour fermer)";
  box.onclick = () => box.remove(); document.body.appendChild(box);
});
/* Home hub: the bands slide back to their side, then the chosen page fades in. */
/* bandeau d'accueil fixe (style.css) : le contenu de l'accueil commence juste sous lui (--home-head) */
function caleAccueil() {
  const h = document.querySelector("#view-home .hub-head"), main = document.querySelector("main");
  if (h?.offsetHeight && main) document.documentElement.style.setProperty("--home-head", (h.offsetHeight - (parseFloat(getComputedStyle(main).paddingTop) || 0) + 12) + "px");
}
{ const h = document.querySelector("#view-home .hub-head"); if (h) new ResizeObserver(caleAccueil).observe(h); addEventListener("resize", caleAccueil); setTimeout(caleAccueil, 300); setTimeout(caleAccueil, 1500); }
var hubLeaving = 0; // var: showView may run before this line
$("view-home").addEventListener("click", (e) => {
  const b = e.target.closest("[data-go]"); if (!b || hubLeaving) return;
  const go = () => { $("view-home").classList.remove("leaving"); hubLeaving = 0; showView(b.dataset.go); if (b.dataset.set) setOpen(b.dataset.set); if (b.dataset.mode) setListMode(b.dataset.mode); if (b.hasAttribute("data-sale-hub")) openSaleHub(); };
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) { go(); return; }
  $("view-home").classList.add("leaving"); hubLeaving = setTimeout(go, 560);
});
/* conseil d'installation sur l'écran d'accueil du téléphone (masqué une fois installée ou refermé) */
let installEvt = null;
window.addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); installEvt = e; renderInstallTip(); });
window.addEventListener("appinstalled", () => { installEvt = null; store.set("cs-install-tip", "done"); renderInstallTip(); });
function renderInstallTip() {
  const tip = $("installTip"); if (!tip) return;
  const installed = matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent), phone = ios || /Android/.test(navigator.userAgent);
  tip.hidden = installed || !phone || store.get("cs-install-tip", "") !== "" || (!ios && !installEvt);
  if (tip.hidden) return;
  $("installTxt").textContent = ios ? _t("app.dansSafariBoutonPartagerCarre") : _t("app.elleOuvriraCommeUneVraie");
  $("installBtn").hidden = !installEvt;
}
$("installBtn").addEventListener("click", async () => { if (!installEvt) return; installEvt.prompt(); const r = await installEvt.userChoice; installEvt = null; if (r.outcome === "accepted") store.set("cs-install-tip", "done"); renderInstallTip(); });
$("installX").addEventListener("click", () => { store.set("cs-install-tip", "hidden"); renderInstallTip(); });
/* ================= Commandes : commandes Cardmarket payées, à préparer =================
   La relève (export des commandes payées, lu par l'extension BetterCardMarket sur l'ordinateur) est copiée sur le
   compte par le site (table releves, une ligne par compte). Ici : lue à l'ouverture de la page (une petite requête),
   jamais pendant un scan. Les cartes prélevées sont cochées sur ce téléphone. */
const ORD = { rel: null, err: "", loading: false, loaded: 0, view: store.get("cs-ord-view", "loc"), suivis: {}, open: new Set() };
const REMOTE = { state: "", msg: "", req: 0, t: 0 };   // « Relever sur le PC » (voir askRemoteReleve)
const ORD_PICK = "cs-picked";
/* Suivis scannés gardés sur ce téléphone (« à confirmer ») : ils ne partent sur le compte, et donc vers le site et
   Cardmarket, qu'avec le bouton « Confirmer les suivis » en haut de la liste des commandes. */
const ORD_DRAFT = "cs-track-drafts";
const trackDrafts = () => store.get(ORD_DRAFT, {}) || {};
const trackOf = (id) => trackDrafts()[id] || ORD.suivis[id];
const ordPicked = () => new Set(store.get(ORD_PICK, []));
async function loadOrders() {
  if (!user || !sb) { ORD.err = "compte"; ORD.rel = null; renderOrders(); return; }
  if (ORD.loading) return;
  ORD.loading = true; renderOrders();
  try {
    const { data, error } = await sb.from("releves").select("at,data").maybeSingle();
    if (error) throw error;
    ORD.rel = data?.data || null; ORD.err = data ? "" : "vide";
    // numéros de suivi déjà scannés (table suivis) : un par commande
    const s = await sb.from("suivis").select("order_id,tracking,carrier,sent_at");
    if (!s.error) ORD.suivis = Object.fromEntries((s.data || []).map((r) => [r.order_id, r]));
  } catch (e) { console.warn(e); ORD.err = "erreur"; }
  ORD.loading = false; ORD.loaded = Date.now();
  renderOrders();
}
/* Code de l'extension d'une carte vendue (ex. JUSH), d'après son produit Cardmarket et la base Yu-Gi-Oh ; sinon le nom
   de l'extension donné par l'export. */
let ordSetCodes = null;
function ordExt(l) {
  if (!ordSetCodes && DATA?.prints) {
    ordSetCodes = new Map();
    for (const [k, rows] of Object.entries(DATA.prints)) for (const r of rows) for (const id of [].concat(r[3] || [])) if (id && !ordSetCodes.has(id)) ordSetCodes.set(id, k.slice(0, k.indexOf("-")));
  }
  const code = (l.game || "ygo") === "ygo" ? ordSetCodes?.get(l.pid) : "";
  return `<span class="code"${l.set ? ` title="${esc(l.set)}"` : ""}>${esc(code || l.set || "")}${l.cn ? ` #${esc(l.cn)}` : ""}</span>`;
}
const ordNat = new Intl.Collator("fr", { numeric: true, sensitivity: "base" });
const ordBinder = (c) => (String(c || "").match(/^([A-Za-zÀ-ÿ]+\d*)/) || [])[1] || "";
/** En-tête d'une commande (vue « Par commande ») : toucher pour déplier ; son numéro de suivi, ou le bouton pour le scanner. */
function ordHead(l, { open = false, n = 0, amt = 0, got = 0 } = {}) {
  const s = trackOf(l.orderId), pos = esc(String(l.pos || ""));
  // mode d'envoi (relevé sur Cardmarket par l'extension, envoyé sans l'adresse) : « Ajouter le suivi » seulement si l'envoi
  // est suivi ; mode pas encore connu : le bouton reste, au cas où
  const m = ORD.rel?.modes?.[l.orderId], nonSuivi = m && !m.suivi;
  const right = s ? `<button class="btn small ord-trackbtn${s.draft ? " draft" : s.sent_at ? " sent" : ""}" type="button" data-trackinfo="${esc(l.orderId)}" data-pos="${pos}" title="${_t("app.changerOuSupprimerLeNumero")}"><span>${esc(s.tracking)}</span><small>${esc(CARRIER_NAME[s.carrier] || "")}${s.draft ? _t("app.confirmer4") : s.sent_at ? _t("app.surCardmarket") : _t("app.enAttente")}</small></button>`
    : nonSuivi ? `<span class="ord-nontrack">${_t("app.pasDeSuivi")}</span>`
    : `<button class="btn small ord-addtrack" type="button" data-track="${esc(l.orderId)}" data-pos="${pos}"><svg class="ico sm"><use href="#i-scan"/></svg> ${_t("app.ajouterLeSuivi")}</button>`;
  return `<div class="ord-ohead" data-otog="${esc(l.orderId)}" role="button" tabindex="0" aria-expanded="${open}"><svg class="ico sm ord-chev"><use href="#i-chev"/></svg>
    <span class="ord-otxt">${_t("app.commandeCarte2", pos, n, n > 1 ? "s" : "", esc(eur(amt)), got ? ` · ${got === n ? _t("app.prete") : _t("app.nPrelevee", got, n, got > 1 ? "s" : "")}` : "", m ? `<small class="ord-mode${m.suivi ? " suivi" : ""}">${esc(m.methode || _t("app.envoi2"))} · ${m.suivi ? _t("app.suiviMot") : _t("app.nonSuivi")}</small>` : "")}</span>${right}</div>`;
}
function ordAgo(t) {
  t = typeof t === "number" ? t : Date.parse(t || "") || 0;   // la relève est datée en texte (ISO) par le programme local
  const m = Math.round((Date.now() - t) / 60000);
  return m < 1 ? _t("app.instant") : m < 60 ? _t("app.ilMin", m) : m < 1440 ? _t("app.il", Math.round(m / 60)) : new Date(t).toLocaleDateString(LOCALE, { weekday: "short", day: "numeric", month: "short" });
}
function renderOrders() {
  const box = $("ordersBody"), L = ORD.rel ? releveLines(ORD.rel) : [];
  $("ordersReload").hidden = !user;   // sans compte : rien à relire
  renderNotifs();
  // badge de l'onglet et sous-titre de l'accueil : commandes à expédier
  const orders = new Map(); for (const l of L) { if (!orders.has(l.orderId)) orders.set(l.orderId, []); orders.get(l.orderId).push(l); }
  $("ordersCount").textContent = orders.size; $("ordersCount").classList.toggle("zero", !orders.size);
  ORD.n = orders.size; ORD.cards = L.reduce((t, l) => t + (+l.qty || 1), 0);
  if (view === "home") renderHomeTodo();
  if (view !== "orders") return;
  const empty = (t, s, btn = "") => `<div class="empty ord-empty"><svg class="ico xl" aria-hidden="true"><use href="#i-box"/></svg><p>${t}</p><p class="muted small">${s}</p>${btn}</div>`;
  if (ORD.err === "compte") { box.innerHTML = empty(_t("app.connecteToiPourVoirTes"), _t("app.lesCommandesViennentDeTon"), `<button class="btn primary" type="button" data-ord="auth">${_t("app.seConnecter")}</button>`); return; }
  if (ORD.loading && !ORD.rel) { box.innerHTML = `<p class="muted center">${_t("app.lectureDesCommandes")}</p>`; return; }
  if (ORD.err === "erreur") { box.innerHTML = empty(_t("app.commandesIndisponibles"), _t("app.pasDeReseauOuLa")); return; }
  if (ORD.err === "vide" || !ORD.rel?.at) { box.innerHTML = empty(_t("app.pasEncoreDeCommandesIci"), _t("app.ouvreSkanrSurTonOrdinateur")); return; }
  // cases cochées : on oublie celles des commandes expédiées depuis
  const pk = ordPicked(), keys = new Set(L.map((l) => l.key));
  if ([...pk].some((k) => !keys.has(k))) { for (const k of [...pk]) if (!keys.has(k)) pk.delete(k); store.set(ORD_PICK, [...pk]); }
  const rel = ORD.rel, arts = L.reduce((s, l) => s + l.qty, 0), tot = L.reduce((s, l) => s + (l.price || 0) * l.qty, 0);
  const done = L.filter((l) => pk.has(l.key)).reduce((s, l) => s + l.qty, 0);
  const blocked = "";   // l'erreur de relève est dans les notifications de l'Accueil (cloche), plus en bandeau
  const byLoc = (x, y) => (!ordBinder(x.comment)) - (!ordBinder(y.comment)) || ordNat.compare(x.comment || "", y.comment || "");
  const list = [...L].sort(ORD.view === "order" ? (x, y) => x.pos - y.pos || byLoc(x, y) : byLoc);
  const group = (l) => ORD.view === "order" ? _t("app.commande", l.pos || "") : ordBinder(l.comment) ? _t("app.classeur", ordBinder(l.comment)) : _t("app.sansEmplacement");
  const row = (l) => {
    const on = pk.has(l.key), name = l.nameOther || l.name;
    return `<label class="ord-it${on ? " done" : ""}" data-key="${esc(l.key)}"><input type="checkbox"${on ? " checked" : ""} aria-label="${_t("app.cartePreleveeCommande", esc(String(l.pos || "")))}">${ORD.view === "order" ? `<span class="ord-th" aria-hidden="true">${thumb({ game: l.game || "ygo", cm: l.pid, name: l.name, nameEN: l.name, nameFR: l.nameOther, rarity: l.rarity, qty: l.qty })}<i class="ord-ok"><svg class="ico"><use href="#i-check"/></svg></i></span>` : `<span class="ord-num" aria-hidden="true">${esc(String(l.pos || "—"))}</span>`}
      <span class="ord-main"><b>${l.qty > 1 ? `<em class="ord-q">×${l.qty}</em> ` : ""}${esc(name)}</b>
        <small>${ordExt(l)}${l.rarity && ORD.view !== "order" ? rarIcon(l.rarity, l.game || "ygo") : ""}${l.cond ? `<span class="ord-cond ${esc(l.cond)}">${esc(l.cond)}</span>` : ""}<span class="ord-lang">${esc(LANG_SHORT[l.lang] || l.lang || "")}</span>${l.first ? `<span class="ord-lang">1re</span>` : ""}</small></span>
      <span class="ord-side"><b class="ord-loc">${esc(l.comment || "—")}</b><span class="price">${esc(eur(l.price))}</span></span></label>`;
  };
  let rows = "";
  if (ORD.view === "order") {
    // une commande = un bloc qu'on déplie (toucher son en-tête) : cartes, total, suivi
    rows = [...orders.entries()].sort((a, b) => (a[1][0].pos || 0) - (b[1][0].pos || 0)).map(([id, ls]) => {
      const open = ORD.open.has(id), n = ls.reduce((s, l) => s + l.qty, 0), amt = ls.reduce((s, l) => s + (l.price || 0) * l.qty, 0);
      const got = ls.filter((l) => pk.has(l.key)).reduce((s, l) => s + l.qty, 0);
      const tr = trackOf(id), md = ORD.rel?.modes?.[id], st = got === n ? "ready" : tr?.draft ? "draft" : md && !md.suivi ? "notrack" : "todo";
      return `<div class="ord-box${open ? " open" : ""}${got === n ? " ready" : ""} st-${st}">${ordHead(ls[0], { open, n, amt, got })}${open ? `<div class="ord-lines">${[...ls].sort(byLoc).map(row).join("")}</div>` : ""}</div>`;
    }).join("");
  } else {
    let last = ""; const per = {}; for (const l of list) per[group(l)] = (per[group(l)] || 0) + l.qty;
    rows = list.map((l) => { const g = group(l), head = g === last ? "" : `<h3 class="ord-group ord-gt">${esc(g)}<span>${nCards(per[g])}</span></h3>`; last = g; return head + row(l); }).join("");
  }
  const nTrack = [...orders.keys()].filter((id) => trackOf(id)).length;
  // suivis à confirmer : ceux des commandes parties depuis sont oubliés
  const dr = trackDrafts(); if (Object.keys(dr).some((id) => !orders.has(id))) { for (const id of Object.keys(dr)) if (!orders.has(id)) delete dr[id]; store.set(ORD_DRAFT, dr); }
  const nDraft = Object.keys(dr).length;
  const confirm = nDraft ? `<div class="ord-confirm"><span>${_t("app.suiviConfirmerSurCardmarketUne", nDraft, nDraft > 1 ? "s" : "", nDraft > 1 ? _t("app.ilsPartent") : _t("app.ilPart"), nDraft > 1 ? "s" : "")}</span><button class="btn primary small" type="button" data-ord="confirm">${_t("app.confirmer3")}</button></div>` : "";
  box.innerHTML = `<div class="ord-when-row"><p class="muted small ord-when">${_t("app.releve", esc(ordAgo(rel.at)), ORD.loading ? " · lecture…" : "")}</p>
      <button class="ord-remote${REMOTE.state === "wait" ? " busy" : ""}" type="button" data-ord="remote"${REMOTE.state === "wait" ? " disabled" : ""}><svg class="ico sm"><use href="#i-refresh"/></svg> ${_t("app.releverSurLePc")}</button></div>
    ${REMOTE.state ? `<p class="ord-remote-st ${REMOTE.state}">${esc(REMOTE.msg)}</p>` : ""}${blocked}
    <div class="ord-kpis"><div class="tile b-sale"><span class="tile-t"><strong>${orders.size}</strong><span>${_t("app.commande2", orders.size > 1 ? "s" : "")}</span></span></div><div class="tile b-lists"><span class="tile-t"><strong>${arts}</strong><span>${_t("app.article", arts > 1 ? "s" : "")}</span></span></div><div class="tile b-coll"><span class="tile-t"><strong>${esc(eur(Math.round(tot)).replace(/,00/, ""))}</strong><span>${_t("app.montant")}</span></span></div></div>
    ${L.length ? `<div class="segmented ord-view" role="tablist"><button class="seg${ORD.view === "loc" ? " on" : ""}" type="button" data-ov="loc">${_t("app.parEmplacement")}</button><button class="seg${ORD.view === "order" ? " on" : ""}" type="button" data-ov="order">${_t("app.parCommande")}</button></div>
    <p class="muted small ord-tracks">${_t("app.suivis2", nTrack, orders.size, ORD.view === "order" ? "" : _t("app.ajouteLesDansParCommande"))}</p>
    <div class="ord-prog"><span><b>${done}</b> / ${_t("app.nCartePrelevee", arts, arts > 1 ? "s" : "", done > 1 ? "s" : "")}</span><i><i style="width:${arts ? (done / arts) * 100 : 0}%"></i></i>${done ? `<button class="link-btn" type="button" data-ord="reset">${_t("app.toutDecocher")}</button>` : ""}</div>
    ${confirm}<div class="ord-list">${rows}</div>` : `<div class="empty ord-empty"><p>${_t("app.aucuneCommandePayeeEnAttente")}</p><p class="muted small">${_t("app.toutEstExpedie")}</p></div>`}`;
}
$("ordersBody").addEventListener("change", (e) => {
  const row = e.target.closest(".ord-it"); if (!row) return;
  const pk = ordPicked(); e.target.checked ? pk.add(row.dataset.key) : pk.delete(row.dataset.key);
  store.set(ORD_PICK, [...pk]); renderOrders();
});
$("ordersBody").addEventListener("click", (e) => {
  const v = e.target.closest("[data-ov]"); if (v) { ORD.view = v.dataset.ov; store.set("cs-ord-view", ORD.view); renderOrders(); return; }
  const t = e.target.closest("[data-track]"); if (t) { openTrack(t.dataset.track, t.dataset.pos); return; }
  const ti = e.target.closest("[data-trackinfo]"); if (ti) { openTrackSheet(ti.dataset.trackinfo, ti.dataset.pos); return; }
  const o = e.target.closest("[data-otog]"); if (o) { const id = o.dataset.otog; ORD.open.has(id) ? ORD.open.delete(id) : ORD.open.add(id); renderOrders(); return; }
  const a = e.target.closest("[data-ord]")?.dataset.ord;
  if (a === "auth") showView("auth");
  if (a === "reset") { store.set(ORD_PICK, []); renderOrders(); }
  if (a === "remote") askRemoteReleve();
  if (a === "confirm") confirmTracks(e.target.closest("[data-ord]"));
});
$("ordersReload").addEventListener("click", () => loadOrders());
/* « Relever sur le PC » : la demande est notée sur le compte (données du compte, user_metadata.releve_req) ; le site SkanR
   ouvert sur l'ordinateur la passe à l'extension, qui relève dans l'onglet Cardmarket déjà ouvert, et répond sur le compte
   (releve_ack). Ici : on suit la réponse, puis l'arrivée de la nouvelle relève (4 min au plus). */
function remoteSet(state, msg) { REMOTE.state = state; REMOTE.msg = msg; renderOrders(); }
async function askRemoteReleve() {
  if (!user || !sb) { toast(_t("app.connecteToiPourReleverDepuis")); return; }
  const req = Date.now();
  const { error } = await sb.auth.updateUser({ data: { releve_req: req } }).catch((e) => ({ error: e }));
  if (error) { remoteSet("err", _t("app.demandeNonEnvoyeeReseau")); return; }
  Object.assign(REMOTE, { req }); remoteSet("wait", _t("app.demandeEnvoyeeLeSiteSkanr"));
  clearTimeout(REMOTE.t);
  const tick = async (n) => {
    if (REMOTE.req !== req) return;
    if (n > 24) { remoteSet("err", _t("app.pasDeReponseDeOrdinateur")); return; }
    const { data } = await sb.auth.getUser().catch(() => ({ data: null }));
    const ack = data?.user?.user_metadata?.releve_ack;
    if (ack?.req === req && !ack.ok) { remoteSet("err", _t("app.ordinateurNePeutPasRelever", ack.message)); return; }
    if (ack?.req === req && REMOTE.state === "wait" && !/relève en cours/.test(REMOTE.msg)) remoteSet("wait", _t("app.releveEnCoursSurOrdinateur"));
    if (ack?.req === req) {
      await loadOrders();
      if (Date.parse(ORD.rel?.at || "") > req) { remoteSet("ok", _t("app.releveFaite")); toast(_t("app.commandesJour")); return; }
    }
    REMOTE.t = setTimeout(() => tick(n + 1), 10000);
  };
  REMOTE.t = setTimeout(() => tick(1), 8000);
}
/* ================= Numéro de suivi : scan de l'étiquette (page Commandes) =================
   Caméra et lecteur ouverts seulement pendant ce scan. Code-barres d'abord (si le téléphone sait le lire), sinon le
   texte de l'étiquette avec le lecteur de codes de l'appli ; s'il n'était pas déjà chargé (scan de cartes), il est
   libéré à la fermeture. Un numéro n'est retenu que s'il passe le chiffre de contrôle (format international) ou s'il
   est lu deux fois de suite à l'identique ; on le vérifie et on le valide avant qu'il parte sur le compte. */
const TRACK = { order: null, pos: "", stream: null, loop: 0, last: "", det: null, hadEngine: false };
const CARRIER_NAME = { colissimo: _t("app.colissimo"), laposte: _t("app.laPoste"), mondialrelay: _t("app.mondialRelay"), autre: _t("app.autre") };
/** Format international (UPU S10, ex. LA123456785FR) : chiffre de contrôle. */
function s10ok(s) {
  const m = s.match(/^[A-Z]{2}(\d{8})(\d)[A-Z]{2}$/); if (!m) return false;
  const w = [8, 6, 4, 2, 3, 5, 9, 7]; let t = 0; for (let i = 0; i < 8; i++) t += +m[1][i] * w[i];
  let c = 11 - (t % 11); if (c === 10) c = 0; if (c === 11) c = 5;
  return c === +m[2];
}
/** Numéros de suivi dans une ligne lue : [{ num, carrier, sure }]. mr = l'étiquette parle de Mondial Relay. */
function trackFind(line, mr = false) {
  const t = String(line).toUpperCase().replace(/[^A-Z0-9]/g, ""), out = [];
  for (const m of t.matchAll(/[A-Z]{2}\d{9}[A-Z]{2}/g)) if (s10ok(m[0])) out.push({ num: m[0], carrier: m[0][0] === "C" ? "colissimo" : "laposte", sure: true });
  // La Poste / Colissimo en France : 13 caractères, un chiffre puis une lettre (6A…, 8R… Colissimo ; 1L… Lettre suivie)
  for (const m of t.matchAll(/(?<![0-9])\d[A-Z]\d{11}(?![0-9])/g)) out.push({ num: m[0], carrier: m[0][0] === "1" ? "laposte" : "colissimo", sure: false });
  // Sticker suivi La Poste : « SD : 880001568245758 », 14 chiffres puis un chiffre ou une lettre (le numéro sans « SD »)
  for (const m of t.matchAll(/[S5]D(\d{14}[0-9A-Z])(?![0-9])/g)) out.push({ num: m[1], carrier: "laposte", sure: false });
  if (mr) for (const m of t.matchAll(/(?<![0-9])\d{8}(?![0-9])/g)) out.push({ num: m[0], carrier: "mondialrelay", sure: false });
  return out;
}
/** Morceaux de texte d'une même ligne (même hauteur, côte à côte) réunis en une seule boîte. */
function trackLines(boxes) {
  const lines = [];
  for (const b of [...boxes].filter((b) => b.h > 6).sort((a, b) => a.x - b.x)) {
    const cy = b.y + b.h / 2;
    const l = lines.find((l) => Math.abs(l.y + l.h / 2 - cy) < Math.min(l.h, b.h) * 0.35 && Math.abs(l.h - b.h) < Math.max(l.h, b.h) * 0.45 && b.x - (l.x + l.w) < Math.max(l.h, b.h) * 2.5);
    if (!l) { lines.push({ ...b }); continue; }
    const x1 = Math.max(l.x + l.w, b.x + b.w), y0 = Math.min(l.y, b.y), y1 = Math.max(l.y + l.h, b.y + b.h);
    l.w = x1 - l.x; l.y = y0; l.h = y1 - y0;
  }
  return lines;
}
/** Rectangle du viseur, en pixels de la vidéo (affichée en plein écran, object-fit: cover). */
function trackRect(v) {
  const g = $("trackGuide").getBoundingClientRect(), r = v.getBoundingClientRect();
  const sc = Math.max(r.width / v.videoWidth, r.height / v.videoHeight), dx = r.left + (r.width - v.videoWidth * sc) / 2, dy = r.top + (r.height - v.videoHeight * sc) / 2;
  const x = Math.max(0, (g.left - dx) / sc), y = Math.max(0, (g.top - dy) / sc);
  return { x, y, w: Math.min(v.videoWidth - x, g.width / sc), h: Math.min(v.videoHeight - y, g.height / sc) };
}
/** Transporteur attendu d'après le mode d'envoi de la commande (relève) : on ne cherche que ses numéros. */
function trackKind(orderId) {
  const m = String(ORD.rel?.modes?.[orderId]?.methode || "");
  if (!m) return null;
  if (/mondial|relay|relais/i.test(m)) return "mondialrelay";
  if (/colis/i.test(m)) return "colissimo";
  if (/lettre|suivi|sticker|recommand|letter|tracked/i.test(m)) return "laposte";
  return null;
}
/** Le numéro va-t-il avec le mode d'envoi ? (sans mode connu : tous les formats) */
function trackFits(f) {
  const k = TRACK.kind; if (!k) return true;
  if (k === "mondialrelay") return f.carrier === "mondialrelay";
  return f.carrier !== "mondialrelay";   // La Poste et Colissimo partagent des formats (13 caractères, international)
}
/* Suivis en chaîne : les commandes à suivre (mode d'envoi suivi, ou pas encore connu), dans l'ordre des commandes.
   On passe de l'une à l'autre sans fermer la caméra ; après « Valider », la suivante sans numéro s'ouvre seule. */
function trackOrders() {
  const m = new Map();
  for (const l of ORD.rel ? releveLines(ORD.rel) : []) { if (!m.has(l.orderId)) m.set(l.orderId, []); m.get(l.orderId).push(l); }
  return [...m.entries()].filter(([id]) => { const md = ORD.rel?.modes?.[id]; return !md || md.suivi; })
    .map(([id, ls]) => ({ id, pos: ls[0].pos || "", ls })).sort((a, b) => (a.pos || 0) - (b.pos || 0));
}
function trackSet(orderId, pos) {
  TRACK.order = orderId; TRACK.pos = pos || ""; TRACK.last = ""; TRACK.kind = trackKind(orderId); TRACK.menu = false;
  $("trackTitle").textContent = _t("app.suiviCommande", TRACK.pos || orderId);
  $("trackRes").hidden = true; $("trackCam").classList.remove("res");
  renderTrackOrd();
}
/** Lecture de l'étiquette (le lecteur est chargé une fois, puis gardé jusqu'à la fermeture). */
function trackGo() {
  const tok = ++TRACK.loop;
  if (!TRACK.ready) $("trackInfo").textContent = _t("app.chargementDuLecteur");
  getEngine().then(() => {
    TRACK.ready = true; if (tok !== TRACK.loop) return;
    $("trackInfo").textContent = _t("app.viseLeNumeroDeEtiquette", TRACK.kind ? ` · ${CARRIER_NAME[TRACK.kind]}` : "");
    TRACK.how = visualScanner?.engine === "gpu" && visualScanner.ocr ? _t("app.moteurGpu") : _t("app.moteurCpu"); trackTick(tok);
  }).catch((e) => { console.warn(e); $("trackInfo").textContent = _t("app.lecteurIndisponibleSaisisLeNumero"); });
}
/** Récapitulatif de la commande sous le cadre : cartes à mettre dans le colis ; menu pour choisir une autre commande. */
function renderTrackOrd() {
  const box = $("trackOrd"), all = trackOrders(), i = all.findIndex((o) => o.id === TRACK.order), o = all[i];
  if (!o) { box.hidden = true; return; }
  box.hidden = false;
  const n = o.ls.reduce((t, l) => t + l.qty, 0), amt = o.ls.reduce((t, l) => t + (l.price || 0) * l.qty, 0), md = ORD.rel?.modes?.[o.id], s = trackOf(o.id);
  const left = all.filter((x) => !trackOf(x.id)).length;
  const head = `<div class="to-head"><button class="to-nav" type="button" data-tnav="-1" aria-label="${_t("app.commandePrecedente")}"${i > 0 ? "" : " disabled"}><svg class="ico"><use href="#i-chev"/></svg></button>
    <button class="to-pick" type="button" data-tmenu aria-expanded="${!!TRACK.menu}">${_t("app.commande3", esc(String(o.pos)))} <svg class="ico sm"><use href="#i-chev"/></svg></b><small>${nCards(n)} · ${esc(eur(amt))}${md?.methode ? ` · ${esc(md.methode)}` : ""}</small></button>
    <button class="to-nav" type="button" data-tnav="1" aria-label="${_t("app.commandeSuivante")}"${i < all.length - 1 ? "" : " disabled"}><svg class="ico"><use href="#i-chev"/></svg></button></div>`;
  const state = `<p class="to-state">${s ? _t("app.suiviUnNouveauScanLe", s.draft ? _t("app.confirmer2") : _t("app.dejaSaisi"), esc(s.tracking)) : `${i + 1} / ${all.length} · ${left ? _t("app.sansSuivi2", left) : _t("app.tousLesSuivisSontSaisis")}`}</p>`;
  const body = TRACK.menu
    ? `<div class="to-list">${all.map((x) => { const sx = trackOf(x.id), nx = x.ls.reduce((t, l) => t + l.qty, 0);
        return `<button class="to-row${x.id === o.id ? " on" : ""}" type="button" data-tgo="${esc(x.id)}">${_t("app.commandeCarte", esc(String(x.pos)), nx, nx > 1 ? "s" : "")}<span class="${sx ? "ok" : ""}">${sx ? esc(sx.tracking) : _t("app.sansSuivi")}</span></button>`; }).join("")}</div>`
    : `<div class="to-list">${[...o.ls].sort((a, b) => ordNat.compare(a.comment || "", b.comment || "")).map((l) => `<div class="to-card">${l.qty > 1 ? `<em>×${l.qty}</em>` : ""}<span><b>${esc(l.nameOther || l.name)}</b><small>${ordExt(l)}${l.rarity ? rarIcon(l.rarity, l.game || "ygo") : ""}${l.cond ? `<span class="ord-cond ${esc(l.cond)}">${esc(l.cond)}</span>` : ""}</small></span><i>${esc(l.comment || "—")}</i></div>`).join("")}</div>`;
  box.innerHTML = head + state + body;
}
function trackSwitch(id) {
  const o = trackOrders().find((x) => x.id === id); if (!o) return;
  trackSet(o.id, o.pos); trackGo();
}
$("trackOrd").addEventListener("click", (e) => {
  const nav = e.target.closest("[data-tnav]");
  if (nav) { const all = trackOrders(), i = all.findIndex((o) => o.id === TRACK.order), o = all[i + +nav.dataset.tnav]; if (o) trackSwitch(o.id); return; }
  if (e.target.closest("[data-tmenu]")) { TRACK.menu = !TRACK.menu; renderTrackOrd(); return; }
  const go = e.target.closest("[data-tgo]"); if (go) trackSwitch(go.dataset.tgo);
});
async function openTrack(orderId, pos) {
  trackSet(orderId, pos); TRACK.ready = false;
  $("trackCam").hidden = false; $("trackInfo").textContent = _t("app.ouvertureDeLaCamera");
  TRACK.hadEngine = !!engineP;   // déjà chargé pour le scan de cartes : on le garde à la fermeture
  try {
    TRACK.stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: "environment" }, width: { ideal: 1920 }, height: { ideal: 1080 } } });
    const v = $("trackVideo"); v.srcObject = TRACK.stream; await v.play(); await waitForVideo(v);
  } catch (e) {
    console.warn(e); closeTrack();
    toast(e && e.name === "NotAllowedError" ? _t("app.accesLaCameraRefuseReglages") : _t("app.laCameraNeRepondPas"));
    return;
  }
  if ("BarcodeDetector" in window) {
    try { const f = await BarcodeDetector.getSupportedFormats(); const want = ["code_128", "data_matrix", "qr_code"].filter((x) => f.includes(x)); if (want.length) TRACK.det = new BarcodeDetector({ formats: want }); } catch {}
  }
  trackGo();
}
async function trackTick(tok) {
  if (tok !== TRACK.loop || $("trackCam").hidden || !$("trackRes").hidden) return;
  const v = $("trackVideo");
  if (v.videoWidth) {
    try {
      let found = [];
      if (TRACK.det) for (const c of await TRACK.det.detect(v)) found.push(...trackFind(c.rawValue, true).filter(trackFits).map((x) => ({ ...x, sure: true })));
      if (!found.length) {
        const r = trackRect(v), c = grab(v, r.x, r.y, r.w, r.h, 1280);
        const raw = await detectText(c, 960);
        // un numéro imprimé par groupes (« 6A 123 456 789 01 ») sort en plusieurs morceaux : ils sont lus ensemble
        const boxes = trackLines(raw).filter((b) => b.w > b.h * 2.5).sort((a, b) => b.h - a.h).slice(0, 12);
        const texts = []; for (const b of boxes) { if (tok !== TRACK.loop) return; texts.push(await recognize(c, b)); }
        const mr = TRACK.kind ? TRACK.kind === "mondialrelay" : texts.some((s) => /MONDIAL|RELAY/i.test(s));
        for (const s of texts) found.push(...trackFind(s, mr).filter(trackFits));
        // ce que le lecteur voit, affiché sous le titre : aide à viser (et à comprendre une étiquette qui ne passe pas)
        const seen = texts.map((s) => s.replace(/\s+/g, "")).filter((s) => /\d{4}/.test(s)).sort((a, b) => b.length - a.length)[0];
        if (!found.length) $("trackInfo").textContent = raw.length ? `Lu : ${seen || _t("app.pasDeNumero")} · ${TRACK.how}` : _t("app.aucunTexteVu", TRACK.how);
      }
      const best = found.find((f) => f.sure) || found[0];
      if (best && tok === TRACK.loop) {
        if (best.sure || best.num === TRACK.last) { trackShow(best); return; }
        TRACK.last = best.num; $("trackInfo").textContent = _t("app.numeroTrouveGardeEtiquetteImmobile");
      }
    } catch (e) { console.warn(e); if (tok === TRACK.loop) $("trackInfo").textContent = _t("app.erreurDuLecteur", String(e?.message || e).slice(0, 60)); }
  }
  setTimeout(() => trackTick(tok), 150);
}
function trackShow(f) {
  TRACK.loop++;   // la lecture s'arrête
  $("trackInfo").textContent = f ? _t("app.numeroLu") : _t("app.saisieLaMain");
  $("trackNum").value = f?.num || "";
  const car = TRACK.kind || f?.carrier || "colissimo";
  $("trackCarrier").querySelectorAll("[data-carrier]").forEach((b) => b.classList.toggle("on", b.dataset.carrier === car));
  $("trackHint").textContent = f ? _t("app.verifieLeNumeroAcheteurLe") : _t("app.tapeLeNumeroTelQu");
  $("trackRes").hidden = false; $("trackCam").classList.add("res");
  if (!f) $("trackNum").focus();
}
function closeTrack() {
  TRACK.loop++; TRACK.det = null;
  TRACK.stream?.getTracks().forEach((t) => t.stop()); TRACK.stream = null;
  $("trackVideo").srcObject = null; $("trackCam").hidden = true;
  if (!TRACK.hadEngine) releaseOcrEngine();
}
/** Libère le lecteur de codes chargé seulement pour le scan du suivi (le scan de cartes le rechargera s'il en a besoin). */
async function releaseOcrEngine() {
  const own = ownEngineP; engineP = null; ownEngineP = null;
  try { const e = await own; await e?.det?.release?.(); await e?.rec?.release?.(); } catch {}
}
async function saveTrack() {
  const num = $("trackNum").value.toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (num.length < 8) { toast(_t("app.numeroTropCourt")); return; }
  const carrier = $("trackCarrier").querySelector(".on")?.dataset.carrier || "autre";
  // gardé sur le téléphone : il partira avec « Confirmer les suivis »
  const dr = trackDrafts(); dr[TRACK.order] = { order_id: TRACK.order, tracking: num, carrier, draft: true }; store.set(ORD_DRAFT, dr);
  renderOrders();
  const all = trackOrders(), i = all.findIndex((o) => o.id === TRACK.order);
  const next = [...all.slice(i + 1), ...all.slice(0, Math.max(0, i))].find((o) => !trackOf(o.id));
  if (next) { toast(_t("app.suiviNoteCommande", num, next.pos)); trackSet(next.id, next.pos); trackGo(); }
  else { closeTrack(); toast(_t("app.tousLesSuivisSontNotes")); }
}
/** Envoie les suivis à confirmer sur le compte : le site les donnera à l'extension, qui les saisira sur Cardmarket. */
async function confirmTracks(btn) {
  const dr = trackDrafts(), rows = Object.values(dr); if (!rows.length) return;
  if (!user || !sb) { toast(_t("app.connecteToiPourConfirmerLes")); return; }
  if (btn) btn.disabled = true;
  try {
    const at = new Date().toISOString();
    const { error } = await sb.from("suivis").upsert(rows.map((r) => ({ user_id: user.id, order_id: r.order_id, tracking: r.tracking, carrier: r.carrier, updated_at: at, sent_at: null })));
    if (error) throw error;
    for (const r of rows) ORD.suivis[r.order_id] = { order_id: r.order_id, tracking: r.tracking, carrier: r.carrier, sent_at: null };
    store.set(ORD_DRAFT, {}); renderOrders();
    toast(_t("app.suiviConfirmeLeSiteLes", rows.length, rows.length > 1 ? "s" : "", rows.length > 1 ? "s" : ""));
  } catch (e) { console.warn(e); toast(_t("app.suivisNonEnvoyesReseauReessaie")); if (btn) btn.disabled = false; }
}
/* Feuille d'un suivi déjà enregistré : le changer (nouveau scan) ou le supprimer du compte. Supprimer ici ne l'enlève pas de
   Cardmarket s'il y a déjà été saisi : à retirer à la main sur la commande. */
let trackSheetId = null, trackDelArmed = 0;
function openTrackSheet(id, pos) {
  const s = trackOf(id); if (!s) return;
  trackSheetId = id; trackDelArmed = 0;
  $("trackSheetTitle").textContent = _t("app.suiviCommande", pos || id);
  $("trackSheetBody").innerHTML = `<div class="ts-num">${esc(s.tracking)}</div>
    <p class="muted small">${esc(CARRIER_NAME[s.carrier] || _t("app.transporteurInconnu"))} · ${s.draft ? _t("app.confirmerPasEncoreEnvoyeBouton") : s.sent_at ? _t("app.saisiSurCardmarket") : _t("app.enAttenteExtensionLeSaisira")}</p>
    ${s.sent_at ? `<p class="ts-warn small">${_t("app.dejaSaisiSurCardmarketLe")}</p>` : ""}
    <div class="ts-acts"><button class="btn" type="button" data-ts="change"><svg class="ico sm"><use href="#i-scan"/></svg> ${_t("app.changer")}</button><button class="btn danger" type="button" data-ts="del"><svg class="ico sm"><use href="#i-trash"/></svg> <span>${_t("app.supprimer")}</span></button></div>`;
  $("trackSheet").hidden = false;
}
const closeTrackSheet = () => { $("trackSheet").hidden = true; trackSheetId = null; };
$("trackSheetClose").addEventListener("click", closeTrackSheet);
$("trackSheet").addEventListener("click", async (e) => {
  if (e.target === $("trackSheet")) { closeTrackSheet(); return; }
  const a = e.target.closest("[data-ts]")?.dataset.ts, id = trackSheetId; if (!a || !id) return;
  if (a === "change") { const pos = ($("trackSheetTitle").textContent.match(/commande (.+)$/) || [])[1]; closeTrackSheet(); openTrack(id, pos); return; }
  if (a === "del") {
    const b = e.target.closest("[data-ts]");
    if (Date.now() - trackDelArmed > 4000) { trackDelArmed = Date.now(); b.querySelector("span").textContent = _t("app.confirmer"); setTimeout(() => { if (b.isConnected) b.querySelector("span").textContent = _t("app.supprimer"); }, 4000); return; }
    const dr = trackDrafts();
    if (dr[id]) { delete dr[id]; store.set(ORD_DRAFT, dr); closeTrackSheet(); renderOrders(); toast(_t("app.suiviRetire")); return; }   // pas encore envoyé : rien sur le compte
    if (!user || !sb) { toast(_t("app.connecteToiPourSupprimerLe")); return; }
    try {
      const { error } = await sb.from("suivis").delete().eq("user_id", user.id).eq("order_id", id);
      if (error) throw error;
      delete ORD.suivis[id]; closeTrackSheet(); renderOrders(); toast(_t("app.suiviSupprime"));
    } catch (er) { console.warn(er); toast(_t("app.suiviNonSupprimeReseau")); }
  }
});
$("trackClose").addEventListener("click", closeTrack);
$("trackManual").addEventListener("click", () => trackShow(null));
$("trackAgain").addEventListener("click", () => { $("trackRes").hidden = true; $("trackCam").classList.remove("res"); TRACK.last = ""; trackGo(); });
$("trackOk").addEventListener("click", saveTrack);
$("trackCarrier").addEventListener("click", (e) => { const b = e.target.closest("[data-carrier]"); if (!b) return; $("trackCarrier").querySelectorAll("[data-carrier]").forEach((x) => x.classList.toggle("on", x === b)); });
/** Listes › choix : même en-tête que l'accueil (logo, bonjour, synchro, total), copié sans les identifiants. */
function renderHome() {
  renderInstallTip();
  const md = user?.user_metadata || {};
  const name = (md.full_name || md.name || md.custom_claims?.global_name || "").split(" ")[0] || (user?.email ? user.email.split("@")[0] : "");
  HOME_NAME = name;
  const { n, v } = sessionStats(current);
  $("homeScanSub").textContent = n ? _t("app.reprendre", current.name) : _t("app.session", current.name);
  $("homeScanVal").textContent = n ? `${nCards(n)}${v ? " · " + eur(v) : ""}` : _t("app.aucuneCartePourInstant");
  $("homeListN").textContent = sessions.length;
  let cards = 0, val = 0, own = 0;
  if (accOn()) ({ n: cards, v: val } = accTotals());   // collection du compte : mêmes totaux que le site (cote du jour)
  else for (const s of sessions) { const st = sessionStats(s); cards += st.n; val += st.v; for (const x of s.items) if (ownPrice(x) != null) own += x.qty; }
  $("homeCards").textContent = cards; $("homeCardsL").textContent = cards > 1 ? _t("app.motCartePl") : _t("app.motCarte"); $("homeCollN").textContent = cards;
  $("homeStats").hidden = !cards; $("homeStatsEmpty").hidden = !!cards;   // collection vide : une phrase au lieu de « 0 cartes · — »
  $("homeValue").textContent = val ? eur(val) : "—";
  $("homeCollSub").textContent = val ? _t("app.deCote", eur(val)) : _t("app.toutesTesCartes");
  const sale = Object.keys(SALE_PF).map((pf) => [pf, saleSummary(pf).n]);
  $("homeSaleN").textContent = sale.reduce((t, x) => t + x[1], 0);
  $("homeSaleSub").textContent = sale.map(([pf, k]) => `${pf === "cm" ? "CM" : SALE_PF[pf]} ${k}`).join(" · ");
  // même règle que l'écran Ma collection : surtout tes prix → « valeur (tes prix) », sinon la cote
  $("homeValueL").textContent = own && own >= cards * 0.5 ? _t("app.deValeurTesPrix") : _t("app.deCoteEstimee");
  renderRanger(); accLoad();
  fitText();
  updateHomeSync();
  renderHomeTodo(); renderNotifs();
  if (user && !ORD.loaded && !ORD.loading) loadOrders();   // une fois : badge de l'onglet Commandes   // le choix de Listes montre le même en-tête, à jour
}
let HOME_NAME = "";
/* Notifications de l'Accueil (cloche) : alertes passagères, au lieu de bandeaux sur les pages ; fenêtre centrée, rangée par sorte.
   Chaque alerte a un id ; ouvrir la fenêtre les marque lues (pastille rouge = non lues), « ✕ » l'efface pour de bon. */
const NOTIF_KEY = "cs-notifs";
const NOTIF_KINDS = [   // ordre d'affichage
  { k: "err", t: _t("app.erreursCardmarket"), c: "warn" },
  { k: "order", t: _t("app.nouvellesCommandes"), c: "ok" }];
const notifState = () => { const s = store.get(NOTIF_KEY, null) || {}; s.seen = s.seen || []; s.gone = s.gone || []; s.fresh = s.fresh || {}; return s; };
const notifSave = (st) => { st.seen = st.seen.slice(-80); st.gone = st.gone.slice(-80); store.set(NOTIF_KEY, st); };
/* commandes apparues depuis la dernière relève lue : la première fois, on retient celles qui sont là sans rien signaler */
function notifTrackOrders() {
  if (!ORD.rel?.at) return;
  const st = notifState(), ids = new Set(releveLines(ORD.rel).map((l) => l.orderId));
  if (!st.orders) { st.orders = [...ids]; notifSave(st); return; }
  const known = new Set(st.orders); let ch = false;
  for (const id of ids) if (!known.has(id)) { st.fresh[id] = ORD.rel.at; ch = true; }
  for (const id of Object.keys(st.fresh)) if (!ids.has(id)) { delete st.fresh[id]; ch = true; }   // expédiée : l'alerte s'en va
  if (ch || st.orders.length !== ids.size) { st.orders = [...ids]; notifSave(st); }
}
function notifList() {
  const out = [], rel = ORD.rel, st = notifState();
  if (rel?.erreur && Date.parse(rel.erreur_at || "") > Date.parse(rel.at || "")) out.push({
    id: "rel:" + rel.erreur_at, kind: "err", t: rel.erreur_at, title: _t("app.releveDesCommandesArretee"),
    text: _t("app.causeDerniereReleveReussieRelance", rel.erreur, ordAgo(rel.at)), go: "orders", act: _t("app.commandes") });
  if (rel) {
    const by = new Map(); for (const l of releveLines(rel)) { if (!st.fresh[l.orderId]) continue; const o = by.get(l.orderId) || { n: 0, v: 0, pos: l.pos }; o.n += l.qty; o.v += (l.price || 0) * l.qty; by.set(l.orderId, o); }
    for (const [id, o] of by) out.push({ id: "cmd:" + id, kind: "order", t: st.fresh[id], title: _t("app.commande", o.pos ? "n° " + o.pos : id),
      text: _t("app.cartePreparer", o.n, o.n > 1 ? "s" : "", o.v ? " · " + eur(o.v) : ""), go: "orders", act: _t("app.preparer2") });
  }
  return out.filter((n) => !st.gone.includes(n.id)).sort((a, b) => (Date.parse(b.t || "") || 0) - (Date.parse(a.t || "") || 0));
}
function renderNotifs() {
  notifTrackOrders();
  const L = notifList(), st = notifState(), unread = L.filter((n) => !st.seen.includes(n.id)).length;
  $("notifN").hidden = !unread; $("notifN").textContent = unread;
  $("notifBtn").classList.toggle("has", !!L.length);
  $("notifClear").hidden = !L.length;
  const item = (n, c) => `<div class="notif-it ${c}${st.seen.includes(n.id) ? "" : " new"}"><i class="notif-dot" aria-hidden="true"></i>
      <div class="notif-tx"><b>${esc(n.title)}</b><span>${esc(n.text)}</span><small>${esc(ordAgo(n.t))}</small>${n.go ? `<button class="notif-go" type="button" data-ngo="${esc(n.go)}">${esc(n.act || _t("app.voir"))}</button>` : ""}</div>
      <button class="notif-x" type="button" data-nx="${esc(n.id)}" aria-label="${_t("app.effacerCetteNotification")}"><svg class="ico sm"><use href="#i-x"/></svg></button></div>`;
  $("notifList").innerHTML = L.length ? NOTIF_KINDS.map((g) => { const G = L.filter((n) => n.kind === g.k); return G.length ? `<section class="notif-grp"><h3>${g.t}<em>${G.length}</em></h3>${G.map((n) => item(n, g.c)).join("")}</section>` : ""; }).join("")
    : `<div class="notif-empty"><svg class="ico"><use href="#i-bell"/></svg><p>${_t("app.rienDeNouveau")}</p>${_t("app.lesNouvellesCommandesEtLes2")}</div>`;
}
function notifOpen(open) {
  renderNotifs();   // affichée avant de marquer lues : les nouvelles gardent leur point
  $("notifPop").hidden = !open; $("notifBtn").setAttribute("aria-expanded", String(open));
  if (open) { const st = notifState(); st.seen = [...new Set([...st.seen, ...notifList().map((n) => n.id)])]; notifSave(st); $("notifN").hidden = true; $("notifClose").focus(); $("notifList").scrollTop = 0; notifFade(); }
  else renderNotifs();
}
$("notifBtn").addEventListener("click", () => notifOpen(true));
$("notifPop").addEventListener("click", (e) => {
  if (e.target === $("notifPop") || e.target.closest("#notifClose")) { notifOpen(false); return; }   // fond ou croix
  const st = notifState(), x = e.target.closest("[data-nx]"), g = e.target.closest("[data-ngo]");
  if (x) { st.gone.push(x.dataset.nx); notifSave(st); renderNotifs(); notifFade(); return; }
  if (e.target.closest("#notifClear")) { st.gone.push(...notifList().map((n) => n.id)); notifSave(st); renderNotifs(); return; }
  if (g) { notifOpen(false); showView(g.dataset.ngo); }
});
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !$("notifPop").hidden) notifOpen(false); });
/* Dégradés « il y a encore à voir » : sur téléphone la barre de défilement n'apparaît qu'en faisant défiler.
   - pages (.view) : un voile fixe au-dessus de la barre d'onglets, tant que la page n'est pas en bas ;
   - listes dans les fenêtres (FADE_BOX) : fondu en bas / en haut de la liste (masque). Rien pendant le scan. */
const FADE_BOX = ".notif-body,.slist,.bulk-body";
const pageFadeEl = document.body.appendChild(Object.assign(document.createElement("div"), { id: "pageFade", className: "page-fade" }));
function fadeBox(b) { b.classList.toggle("more-down", b.scrollHeight - b.scrollTop - b.clientHeight > 4); b.classList.toggle("more-up", b.scrollTop > 4); }
function pageFade() {
  const v = document.querySelector(".view:not([hidden]):not(#view-scan)"), tabs = $("tabs");
  const more = !!v && v.scrollHeight - v.scrollTop - v.clientHeight > 4;
  if (more) { const tr = tabs && !tabs.hidden ? tabs.getBoundingClientRect() : null; /* barre fixe : offsetParent toujours nul */ pageFadeEl.style.bottom = (tr && tr.height ? innerHeight - tr.top : 0) + "px"; }
  pageFadeEl.classList.toggle("on", more);
}
function fadeAll() { if (!$("view-scan").hidden) { pageFadeEl.classList.remove("on"); return; } pageFade(); document.querySelectorAll(FADE_BOX).forEach((b) => { if (b.offsetParent !== null) fadeBox(b); }); }
document.addEventListener("scroll", (e) => { const t = e.target; if (t.matches?.(FADE_BOX)) fadeBox(t); else if (t.classList?.contains("view")) pageFade(); }, { capture: true, passive: true });
let fadeRaf = 0; const fadeSoon = () => { if (!fadeRaf) fadeRaf = requestAnimationFrame(() => { fadeRaf = 0; fadeAll(); }); };
new MutationObserver(() => { if ($("view-scan").hidden) fadeSoon(); else if (pageFadeEl.classList.contains("on")) fadeSoon(); }).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["hidden", "open"] });
addEventListener("resize", fadeSoon);
const notifFade = () => fadeBox($("notifList"));
function updateHomeSync(state) {
  const pill = $("homeSync");
  pill.className = "sync-pill " + (user ? (state || (lastSync ? "ok" : "")) : "");
  $("homeSyncTxt").textContent = !user ? _t("app.sansCompte") : state === "busy" ? _t("app.synchro") : state === "err" ? _t("app.synchroEnEchec") : HOME_NAME || _t("app.synchronise2");
  pill.title = !user ? _t("app.tesCartesRestentSurCe") : state === "err" ? _t("app.synchroEnEchec") : _t("app.synchroniseAvecTonCompte");
}
/** Accueil › « À faire » : seulement ce qui attend (commandes, cartes à classer, annonces sans photo) ; chaque ligne ouvre la bonne liste. */
function renderHomeTodo() {
  const rows = [], pl = (k, a, b) => `${k} ${k > 1 ? b : a}`;
  if (ORD.n) rows.push({ go: "orders", k: "#1f6fff", ico: "box", t: _t("app.expedier", pl(ORD.n, _t("app.motCommande"), _t("app.motCommandePl"))), s: _t("app.preparer", pl(ORD.cards, _t("app.motCarte"), _t("app.motCartePl"))) });
  if (tidyHas()) { const c = toClassify().reduce((t, x) => t + x.it.qty, 0); if (c) rows.push({ go: "tidy", k: "#8f4dff", ico: "stack", t: _t("app.classer", pl(c, _t("app.motCarte"), _t("app.motCartePl"))), s: _t("app.collectionOuMiseEnVente") }); }
  for (const pf of ["eb", "vt"]) {
    const l = saleSession(pf, false)?.items || [], miss = l.filter((x) => !x.photos?.length && !salePublished(x)).length;
    if (miss) rows.push({ go: "sale:" + pf, k: "#ff5b3a", ico: "camera", t: _t("app.sansPhoto", pl(miss, _t("app.motAnnonce"), _t("app.motAnnoncePl")), SALE_PF[pf]), s: _t("app.liste", SALE_PF[pf], pl(l.reduce((t, x) => t + x.qty, 0), _t("app.motCarte"), _t("app.motCartePl"))) });
  }
  $("homeTodoT").hidden = $("homeTodo").hidden = !rows.length;
  $("homeTodo").innerHTML = rows.map((r) => `<button class="todo-row" type="button" data-todo="${r.go}" style="--k:${r.k}">${ico(r.ico)}<span><b>${esc(r.t)}</b><small>${esc(r.s)}</small></span><svg class="ico go"><use href="#i-chev"/></svg></button>`).join("");
}
$("homeTodo").addEventListener("click", (e) => {
  const b = e.target.closest("[data-todo]"); if (!b) return;
  const t = b.dataset.todo;
  if (t === "orders") showView("orders");
  else if (t === "tidy") { showView("list"); openTidy("classer"); }
  else if (t.startsWith("sale:")) openSaleList(t.slice(5));
});
$("homeNewSes").addEventListener("click", () => { if (items.length) startNewSession(); showView("scan"); });
$("homeSaleScan").addEventListener("click", () => { showView("scan"); if (!saleOn()) $("scanModes").querySelector('[data-smode="sale"]').click(); });
document.addEventListener("visibilitychange", () => {
  if (document.hidden && (scanning || stream)) stopCamera(true); // app in the background: release the camera
  if (document.hidden) gpuLive(false);
  if (document.hidden && visualWarmup) releaseVisualScanner(true);
  else if (!document.hidden && wantScan && !scanning && !$("view-scan").hidden) startCamera();
  else if (!document.hidden && view === "scan") warmVisualScanner();
});
$("startBtn").addEventListener("click", () => {
  scanning ? stopCamera() : startCamera();
});
function autoStartCamera() {
  if (view !== "scan" || scanning || starting) return;
  if (!DATA) { setTimeout(autoStartCamera, 500); return; } // card database still loading
  startCamera();
}
// the audio context cannot start without a touch (iPhone): resume it on the first one
document.addEventListener("pointerdown", () => audioCtx?.resume?.(), { passive: true });
// camera refused or lost: touching the status line tries again
$("status").addEventListener("click", () => { if (!scanning && !starting && view === "scan") startCamera(); });

/* ================= photo mode: pictures of cards for listings ================= */
function renderGame() {
  $("gameMode").querySelectorAll(".seg").forEach((b) => b.classList.toggle("on", b.dataset.game === game));
  $("manualCode").placeholder = game === "rb" ? _t("app.codeExVen136a") : game === "op" ? _t("app.codeExOp12118") : game === "pk" ? _t("app.numeroEx21149Ou") : game === "pj" ? _t("app.numeroExSv4a360Ou") : game === "nm" ? _t("app.numeroEx108130") : game === "mg" ? _t("app.codeExFdn0526Ou") : _t("app.codeOuNomDeCarte");
  $("sealedWrap").hidden = !SEALED_GAMES.includes(game);
  $("binderBtn").hidden = game !== "ygo";
  $("foilBtn").hidden = !FOIL_GAMES.includes(game);
  $("foilBtn").classList.toggle("on", scanFoil); $("foilBtn").setAttribute("aria-pressed", scanFoil);
  renderLangBtns();
  $("gameBtnImg").src = GAME_LOGO[game] || GAME_LOGO.ygo; $("gameBtn").setAttribute("aria-label", _t("app.jeuChanger", GAME_NAME[game] || ""));
  $("railBinder").hidden = game !== "ygo";
  $("sealedSummary").textContent = _t("app.ajouterUnProduitScelle", GAME_NAME[game] || "");
  $("sealedQuery").placeholder = game === "op" ? _t("app.exDisplayOp05Starter") : _t("app.exDisplayRegneDeGlace");
  if (SEALED_GAMES.includes(game) && $("sealedWrap").open) ensureSealed(game);
  ensureGame(game);
}
const US_FLAG = `<svg class="flag" viewBox="0 0 19 10" aria-hidden="true"><path fill="#b22234" d="M0 0h19v10H0z"/><path stroke="#fff" stroke-width=".77" d="M0 1.15h19M0 2.7h19M0 4.23h19M0 5.77h19M0 7.3h19M0 8.85h19"/><path fill="#3c3b6e" d="M0 0h7.6v5.38H0z"/></svg>`;
function renderLangBtns() {
  const lb = $("langBtn"), us = $("usBtn");
  lb.hidden = !LANG_BTN_GAMES.includes(game);
  if (!lb.hidden) {
    const l = scanLangOf(game) === "English" ? "English" : "French";
    lb.innerHTML = `<span class="fin-btn on">${flagSvg(l)}</span>${l === "English" ? "EN" : "FR"}`;
    lb.setAttribute("aria-label", _t("app.langueDesCartesScanneesChanger", l === "English" ? "anglais" : _t("app.francais")));
    lb.title = _t("app.langueDesCartesScannees");
  }
  us.hidden = game !== "ygo";
  us.innerHTML = `<span class="fin-btn ${scanUS ? "on" : ""}">${US_FLAG}</span>US`;
  us.classList.toggle("on", scanUS); us.setAttribute("aria-pressed", scanUS);
}
$("langBtn").addEventListener("click", () => {
  const l = scanLangOf(game) === "English" ? "French" : "English";
  settings.scanLang = { ...(settings.scanLang || {}), [game]: l }; store.set("cs-settings", settings);
  renderLangBtns();
  toast(_t("app.cartesScanneesEn", GAME_NAME[game] || "", l === "English" ? "anglais" : _t("app.francais")));
});
$("usBtn").addEventListener("click", () => {
  scanUS = !scanUS; renderLangBtns();
  toast(scanUS ? _t("app.americanActiveCommentaire", withUS(settings.comment)) : _t("app.americanDesactive"));
});
$("foilBtn").addEventListener("click", () => {
  scanFoil = !scanFoil;
  $("foilBtn").classList.toggle("on", scanFoil); $("foilBtn").setAttribute("aria-pressed", scanFoil);
  toast(scanFoil ? _t("app.foilActiveLesCartesScannees") : _t("app.foilDesactive"));
});
$("gameMode").addEventListener("click", (e) => {
  const b = e.target.closest("[data-game]"); if (!b || b.dataset.game === game) return;
  game = b.dataset.game; settings.game = game; store.set("cs-settings", settings);
  releaseVisualScanner(true, true); // the Yu-Gi-Oh visual engine never keeps running for another game
  if (view === "scan") warmVisualScanner(); // no-op unless the new game is Yu-Gi-Oh
  reads = []; last = null; changed = true; failStreak = 0; showHint(null);
  renderGame();
  toast(_t("app.jeu", GAME_NAME[game]));
  offerOffline(game);
  if (!scanning) setStatus(_t("app.toucheIciPourLancerLa2", GAME_NAME[game]));
});
let camMode = settings.camMode === "photo" ? "photo" : "scan";
/* Mode Photo : « Auto » = chaque carte reconnue est photographiée ; « Manuel » = la carte est scannée, puis le
   déclencheur du tiroir la photographie et range la photo avec elle. */
const autoShot = () => camMode === "photo" && settings.photoMode !== "manuel";
function renderCamMode() {
  $("camMode").querySelectorAll(".seg").forEach((b) => b.classList.toggle("on", b.dataset.cam === camMode));
  $("stage").classList.toggle("photo-mode", camMode === "photo");
  $("importPhotoBtn").hidden = camMode === "photo";
  $("railCamIco").innerHTML = `<use href="#i-${camMode === "photo" ? "camera" : "scan"}"/>`;
  $("railCamTxt").textContent = camMode === "photo" ? _t("app.photo") : _t("app.scan");
  $("railCam").classList.toggle("on", camMode === "photo");
  renderDrawer();
}
function enterPhotoMode() {
  setStatus(!scanning ? _t("app.modePhotoToucheIciPour")
    : settings.photoMode === "manuel" ? _t("app.photoManuelleScanneLaCarte")
    : _t("app.modePhotoChaqueCarteReconnue"));
}
$("camMode").addEventListener("click", (e) => {
  const b = e.target.closest("[data-cam]"); if (!b || b.dataset.cam === camMode) return;
  camMode = b.dataset.cam; settings.camMode = camMode; store.set("cs-settings", settings);
  renderCamMode();
  if (camMode === "photo") enterPhotoMode();
  else setStatus(scanning ? _t("app.placeUneCarteDansLe") : _t("app.toucheIciPourLancerLa"));
});
/* ===== Scanner « rail + tiroir » : menu des jeux, rail à droite, tiroir en bas (replié / déplié) ===== */
const GAME_LOGO = { ygo: "icons/games/yugioh-cut.png", rb: "icons/games/riftbound.svg", op: "icons/games/onepiece-cut.png", pk: "icons/games/pokemon.png", pj: "icons/games/pokemon-jp.png", nm: "icons/games/mythos.png", mg: "icons/games/magic.svg" };
const drawerIsOpen = () => $("drawer").classList.contains("open");
function setGamePop(open) { $("gamePop").hidden = !open; $("gameBtn").setAttribute("aria-expanded", String(open)); }
$("gameBtn").addEventListener("click", () => setGamePop($("gamePop").hidden));
$("gameMode").addEventListener("click", (e) => { if (e.target.closest("[data-game]")) setGamePop(false); });
$("offlineScanBtn").addEventListener("click", () => setGamePop(false));
document.addEventListener("click", (e) => { if (!$("gamePop").hidden && !e.target.closest("#gamePop,#gameBtn")) setGamePop(false); });
function setDrawer(open) { $("drawer").classList.toggle("open", open); if (!open) $("manualCode").blur(); renderDrawer(); }
$("drawerGrab").addEventListener("click", () => setDrawer(!drawerIsOpen()));
$("drawerClose").addEventListener("click", () => setDrawer(false));
$("railManual").addEventListener("click", () => { setDrawer(true); $("manualCode").focus(); });
$("railBinder").addEventListener("click", () => openBinderCam());
$("railCam").addEventListener("click", () => $("camMode").querySelector(`[data-cam="${camMode === "scan" ? "photo" : "scan"}"]`).click());
$("photoPm").addEventListener("click", (e) => {
  const b = e.target.closest("[data-pm]"); if (!b) return;
  settings.photoMode = b.dataset.pm; store.set("cs-settings", settings);
  renderDrawer(); enterPhotoMode();
});
$("shotBtn").addEventListener("click", () => {
  const it = lastAdded && items.find((x) => x.id === lastAdded.id);
  if (!it) { toast(_t("app.scanneAbordUneCarte")); return; }
  if (!scanning) { toast(_t("app.lanceAbordLaCamera")); return; }
  attachPhoto(capturePhoto(), it, it.id);
  toast(_t("app.photoRangeeAvec", it.nameFR));
});
// le rail reste juste au-dessus du tiroir, quelle que soit sa hauteur
if (window.ResizeObserver) new ResizeObserver(() => { $("scanRail").style.bottom = `calc(var(--safe-b) + ${$("drawer").offsetHeight + 22}px)`; }).observe($("drawer"));
/** État du tiroir : mode photo, déclencheur manuel, partie dépliée (session, ajout à la main, liste, outils). */
function renderDrawer() {
  const open = $("drawer").classList.contains("open"), photo = $("stage").classList.contains("photo-mode"), manual = photo && settings.photoMode === "manuel";
  // menus ouverts : opaques ; tiroir replié : transparent comme les autres boutons du scan
  $("drawer").classList.toggle("solid", open || $("last").classList.contains("full"));
  $("drawerMore").hidden = !open;
  $("drawerGrab").setAttribute("aria-expanded", String(open));
  $("drawerGrab").setAttribute("aria-label", open ? _t("app.replierLeTiroir") : _t("app.deplierLeTiroir"));
  $("scanRail").hidden = open;
  $("photoPm").hidden = !photo;
  $("photoPm").querySelectorAll("[data-pm]").forEach((b) => b.classList.toggle("on", b.dataset.pm === (manual ? "manuel" : "auto")));
  const it = lastAdded && items.find((x) => x.id === lastAdded.id);
  $("shotWrap").hidden = !manual || open;   // tiroir déplié : pas de déclencheur
  $("shotLbl").textContent = it ? _t("app.photographier", it.nameFR) : _t("app.scanneAbordUneCarte");
  if (!open) return;
  const { n, v } = sessionStats(current);
  $("drName").textContent = current.name; $("drCount").textContent = n; $("drVal").textContent = v ? eur(v) : "";
  $("drList").innerHTML = items.length ? items.slice(0, 40).map((x) => `<div class="dr-it ${lastAdded?.id === x.id ? "sel" : ""}" data-id="${esc(x.id)}">
      <button class="dr-pick" type="button" aria-label="${_t("app.voirLaFiche")}">${thumb(x)}<span class="dr-txt"><b>${esc(cardName(x))}</b><small>${metaHtml(x)}</small></span></button>
      <span class="dr-qty"><button type="button" data-q="-1" aria-label="${_t("app.unDeMoins")}">${ico("minus")}</button><b>${x.qty}</b><button type="button" data-q="1" aria-label="${_t("app.unDePlus")}">${ico("plus")}</button></span>
      ${priceHtml(x)}</div>`).join("") + (items.length > 40 ? `<p class="muted small dr-more">${_t("app.etAutresLignesDansListes", items.length - 40)}</p>` : "")
    : `<p class="muted small dr-more">${_t("app.sessionVideScanneUneCarte")}</p>`;
}
$("drList").addEventListener("click", (e) => {
  const row = e.target.closest(".dr-it"); if (!row) return;
  const it = items.find((x) => x.id === row.dataset.id); if (!it) return;
  const q = e.target.closest("[data-q]");
  if (q) {
    it.qty += Number(q.dataset.q);
    if (it.qty <= 0) { items = items.filter((x) => x !== it); if (lastAdded?.id === it.id) lastAdded = null; }
    saveItems(); renderLast(); return;
  }
  // toucher une ligne : elle devient la carte du bas, fiche dépliée, pour la corriger
  lastAdded = { id: it.id, merged: it.qty > 1 };
  setDrawer(false); $("last").classList.add("full"); $("last").dataset.fid = it.id; renderLast();
});
let photoCache = null; // [{id, createdAt, thumb, blob, w, h, code, name, key}]
async function loadPhotos() {
  try { photoCache = (await idb.photos()).sort((a, b) => b.createdAt - a.createdAt); } catch (e) { console.warn(e); photoCache = []; }
  updatePhotoBadge(); renderList(); renderLast(); // card lines can now show their own photos
}
const objUrls = new Map();
const blobUrl = (p, which = "thumb") => { const k = p.id + which; if (!objUrls.has(k)) objUrls.set(k, URL.createObjectURL(p[which])); return objUrls.get(k); };
function dropUrls(id) { for (const w of ["thumb", "blob"]) { const k = id + w; if (objUrls.has(k)) { URL.revokeObjectURL(objUrls.get(k)); objUrls.delete(k); } } }
function updatePhotoBadge() {
  const n = photoCache?.length || 0;
  $("photoCount").textContent = n; $("photoCount").classList.toggle("zero", !n);
  const latest = photoCache?.[0];
  $("galleryThumb").hidden = !latest; $("galleryIco").style.display = latest ? "none" : ""; // (svg has no "hidden" property)
  if (latest) $("galleryThumb").src = blobUrl(latest);
  $("homePhotoN").textContent = n;
}
const toBlob = (c, q = 0.92) => new Promise((res) => c.toBlob(res, "image/jpeg", q));
/** Picture of the card in the frame (small margin, full camera resolution), grabbed right now. */
function capturePhoto(r = guideInVideo(), source = cam) {
  const m = 0.05;
  const x = Math.max(0, r.x - r.w * m), y = Math.max(0, r.y - r.h * m);
  const w = Math.min((source.videoWidth || source.width) - x, r.w * (1 + 2 * m)), h = Math.min((source.videoHeight || source.height) - y, r.h * (1 + 2 * m));
  const full = grab(source, x, y, w, h, 2400);
  // shutter flash, driven by timers so it never stays white
  const snap = $("snap"); snap.style.transition = "none"; snap.style.opacity = "0.85";
  setTimeout(() => { snap.style.transition = "opacity .3s ease-out"; snap.style.opacity = "0"; }, 60);
  setTimeout(() => { snap.style.transition = "none"; snap.style.opacity = "0"; }, 450);
  return full;
}
/** Store the picture and link it to the card line it was taken for. */
async function attachPhoto(full, it, itemId, sess = current) {
  try {
    const thumbC = grab(full, 0, 0, full.width, full.height, 360);
    const p = { id: uid(), createdAt: Date.now(), w: full.width, h: full.height, blob: await toBlob(full, 0.92), thumb: await toBlob(thumbC, 0.8),
      code: it.code, name: it.nameFR || it.nameEN || "", key: it.key, itemId: itemId || "", sessionId: sess.id };
    await idb.putPhoto(p);
    photoCache = [p, ...(photoCache || [])]; updatePhotoBadge(); bump($("galleryBtn"));
    const line = sess.items.find((x) => x.id === itemId);
    if (line) { line.photos = [...(line.photos || []), p.id]; saveSession(sess); renderLast(); }
    if (view === "photos") renderPhotos();
  } catch (e) { console.warn(e); toast(_t("app.photoNonEnregistreeMemoireDu")); }
}
$("galleryBtn").addEventListener("click", () => showView("photos"));
/** Own picture of a sealed product (camera or gallery): stored on this phone, shown first in the list. */
function pickOwnPhoto(it, sess = current) {
  // Recent Android shows only the photo picker for accept="image/*" (no camera): ask first, then use capture for the camera.
  const ov = document.createElement("div"); ov.className = "vpick photo-src";
  ov.innerHTML = `<div class="pick-card" role="dialog" aria-label="${_t("app.ajouterUnePhoto")}">
    <p class="pick-title">${_t("app.ajouterUnePhoto")}</p>
    <div class="pick-list"><button type="button" class="pick-opt" data-src="cam">${ico("camera")}<span class="pick-rar">${_t("app.prendreUnePhoto")}</span></button>
    <button type="button" class="pick-opt" data-src="gal">${ico("image")}<span class="pick-rar">${_t("app.choisirDansLaGalerie")}</span></button></div>
    <button type="button" class="pick-later" data-src="no">${_t("app.annuler")}</button></div>`;
  ov.addEventListener("click", (e) => {
    const b = e.target.closest("[data-src]"); if (!b && e.target !== ov) return;
    ov.remove(); if (b && b.dataset.src !== "no") openOwnPhotoInput(it, sess, b.dataset.src === "cam");
  });
  document.body.appendChild(ov);
}
function openOwnPhotoInput(it, sess, camera) {
  const inp = document.createElement("input"); inp.type = "file"; inp.accept = "image/*";
  if (camera) inp.setAttribute("capture", "environment");
  inp.addEventListener("change", async () => {
    const f = inp.files?.[0]; if (!f) return;
    try {
      const bmp = await createImageBitmap(f, { imageOrientation: "from-image" });
      const full = grab(bmp, 0, 0, bmp.width, bmp.height, 1600); bmp.close?.();
      const before = it.photos || [];
      await attachPhoto(full, it, it.id, sess);
      const line = sess.items.find((x) => x.id === it.id);
      if (line?.photos?.length > before.length) { const id = line.photos[line.photos.length - 1]; line.photos = [id, ...before]; saveSession(sess); renderLast(); }
      if (cardPg) renderCardPage();
      toast(_t("app.photoAjoutee"));
    } catch (e) { console.warn(e); toast(_t("app.cetteImagePasPuEtre")); }
  });
  inp.click();
}

/* ----- "Mes photos" ----- */
let photoSelecting = false; const photoSel = new Set(); let viewerIdx = -1;
async function renderPhotos() {
  if (!photoCache) await loadPhotos();
  const ps = photoCache;
  $("photoEmpty").hidden = ps.length > 0;
  const bytes = ps.reduce((n, p) => n + (p.blob?.size || 0) + (p.thumb?.size || 0), 0);
  const size = bytes >= 1e6 ? `${(bytes / 1e6).toFixed(bytes >= 1e8 ? 0 : 1).replace(".", ",")} Mo` : `${Math.max(1, Math.round(bytes / 1e3))} Ko`;
  $("photoClearBtn").hidden = !ps.length;
  $("photoInfo").textContent = ps.length ? _t("app.photoSurCeTelephoneNon", ps.length, ps.length > 1 ? "s" : "", size) : "";
  $("photoSelectBtn").hidden = !ps.length;
  $("photoSelectBtn").querySelector("span").textContent = photoSelecting ? _t("app.terminer") : _t("app.selectionner");
  $("view-photos").classList.toggle("selecting", photoSelecting);
  $("photoActions").hidden = !photoSelecting;
  $("photoSelCount").textContent = _t("app.selectionnee", photoSel.size, photoSel.size > 1 ? "s" : "");
  $("photoActions").querySelectorAll('[data-pa="share"],[data-pa="del"],[data-pa="send"]').forEach((b) => (b.disabled = !photoSel.size));
  $("photoGrid").innerHTML = ps.map((p) => `
    <button class="ph ${photoSel.has(p.id) ? "selected" : ""}" data-pid="${p.id}" aria-label="${esc(p.name || p.code || _t("app.photo"))}">
      <img src="${blobUrl(p)}" alt="" loading="lazy">
      ${photoSelecting ? `<span class="pick">${photoSel.has(p.id) ? ico("check") : ""}</span>` : ""}
      ${p.code ? `<span class="ph-code">${esc(p.code)}</span>` : ""}
      ${p.sent && !photoSelecting ? `<span class="ph-sent" title="${_t("app.surLeSite2")}">${ico("cloud")}</span>` : ""}
    </button>`).join("");
}
$("photoSelectBtn").addEventListener("click", () => { photoSelecting = !photoSelecting; photoSel.clear(); renderPhotos(); });
$("view-photos").addEventListener("click", (e) => {
  if (e.target.closest("[data-go-photo]")) { camMode = "photo"; settings.camMode = "photo"; store.set("cs-settings", settings); renderCamMode(); enterPhotoMode(); showView("scan"); return; }
  const t = e.target.closest("[data-pid]"); if (!t) return;
  const id = t.dataset.pid;
  if (photoSelecting) { photoSel.has(id) ? photoSel.delete(id) : photoSel.add(id); renderPhotos(); return; }
  openViewer(photoCache.findIndex((p) => p.id === id));
});
const photoFile = (p, i = 0) => new File([p.blob], `${(p.code || "carte").replace(/[^\w-]+/g, "")}${p.name ? "-" + p.name.normalize("NFD").replace(/\p{M}/gu, "").replace(/[^\w]+/g, "-").slice(0, 40) : ""}${i ? "-" + i : ""}.jpg`, { type: "image/jpeg" });
async function sharePhotos(list) {
  const files = list.map((p, i) => photoFile(p, list.length > 1 ? i + 1 : 0));
  try {
    if (navigator.canShare?.({ files })) { await navigator.share({ files }); return; }
  } catch (e) { if (e?.name === "AbortError") return; }
  for (const f of files) { const a = document.createElement("a"); a.href = URL.createObjectURL(f); a.download = f.name; document.body.append(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 2000); }
}
/** « Envoyer au site » : image réduite (1600 px) + vignette dans le stockage privé du compte (card-photos/<compte>/…),
    fiche dans card_photos (supabase/schema-photos.sql). La photo reste aussi sur le téléphone ; p.sent la marque envoyée. */
let sendingPhotos = false; const PHOTO_MAX = 200;
async function sendPhotos(list, btn) {
  if (!sb || !user) { toast(_t("app.connecteToiReglagesComptePour")); return; }
  if (sendingPhotos) return;
  // 200 photos au plus par compte sur le site (aussi vérifié par Supabase) ; une photo déjà là est renvoyée quand même
  const { data: there, error: ec } = await sb.from("card_photos").select("id").eq("deleted", false);
  if (ec) { toast(_t("app.envoiImpossible") + ec.message); return; }
  const on = new Set((there || []).map((r) => r.id)), fresh = list.filter((p) => !on.has(p.id)), room = Math.max(0, PHOTO_MAX - on.size);
  const todo = [...list.filter((p) => on.has(p.id)), ...fresh.slice(0, room)], over = fresh.length - Math.min(fresh.length, room);
  if (!todo.length) { toast(_t("app.limiteDePhotosSurLe", PHOTO_MAX)); return; }
  sendingPhotos = true; const span = btn?.querySelector("span"), label = span?.textContent;
  let ok = 0, fail = "";
  for (const p of todo) {
    if (span) span.textContent = _t("app.envoi", ok + 1, todo.length);
    try {
      const bmp = await createImageBitmap(p.blob), c = grab(bmp, 0, 0, bmp.width, bmp.height, 1600); bmp.close?.();
      const big = await toBlob(c, 0.85), path = `${user.id}/${p.id}.jpg`, thumbPath = `${user.id}/${p.id}-t.jpg`;
      for (const [k, b] of [[path, big], [thumbPath, p.thumb]]) {
        const { error } = await sb.storage.from("card-photos").upload(k, b, { contentType: "image/jpeg", upsert: true });
        if (error) throw error;
      }
      const line = sessions.concat(saleSess).flatMap((s) => s.items || []).find((x) => x.id === p.itemId);
      const now = new Date().toISOString();
      const { error } = await sb.from("card_photos").upsert({ id: p.id, item_id: p.itemId || "", session_id: p.sessionId || "", game: line?.game || "ygo", card_key: p.key || "", code: p.code || "",
        name: p.name || "", w: c.width, h: c.height, bytes: big.size + (p.thumb?.size || 0), path, thumb_path: thumbPath, taken_at: new Date(p.createdAt).toISOString(), updated_at: now, deleted: false });
      if (error) throw error;
      p.sent = Date.now(); await idb.putPhoto(p); ok++;
    } catch (e) { console.warn(e); fail = e?.message || String(e); break; }
  }
  sendingPhotos = false; if (span) span.textContent = label;
  if (view === "photos") renderPhotos();
  toast(fail ? _t("app.envoyeeEnvoiInterrompu", ok, ok > 1 ? "s" : "", fail)
    : _t("app.photoEnvoyeeAuSite", ok, ok > 1 ? "s" : "", ok > 1 ? "s" : "", over ? _t("app.nonEnvoyeeLimiteDePhotos", over, over > 1 ? "s" : "", PHOTO_MAX) : ""), over ? 6000 : undefined);
}
async function deletePhotos(ids) {
  for (const id of ids) { try { await idb.delPhoto(id); } catch {} dropUrls(id); }
  photoCache = photoCache.filter((p) => !ids.includes(p.id)); updatePhotoBadge();
}
/** Free the space: delete every picture, keep every card, quantity and session (only the links to the pictures go). */
let photoClearArmed = 0;
$("photoClearBtn").addEventListener("click", async (e) => {
  const b = e.currentTarget, label = _t("app.viderToutesLesPhotos");
  if (Date.now() - photoClearArmed > 4000) {
    photoClearArmed = Date.now(); b.textContent = _t("app.confirmerTesCartesEtListes");
    setTimeout(() => (b.textContent = label), 4000); return;
  }
  photoClearArmed = 0; b.textContent = label;
  const ids = (photoCache || []).map((p) => p.id), gone = new Set(ids);
  await deletePhotos(ids);
  for (const s of sessions) {
    let touched = false;
    for (const it of s.items || []) if (it.photos?.some((id) => gone.has(id))) { it.photos = it.photos.filter((id) => !gone.has(id)); touched = true; }
    if (touched) saveSession(s);
  }
  photoSel.clear(); photoSelecting = false; renderPhotos(); renderLast();
  toast(_t("app.photoSupprimeeTesCartesSont", ids.length, ids.length > 1 ? "s" : "", ids.length > 1 ? "s" : ""));
});
let photoDelArmed = 0;
$("photoActions").addEventListener("click", async (e) => {
  const b = e.target.closest("[data-pa]"); if (!b) return;
  if (b.dataset.pa === "all") { if (photoSel.size === photoCache.length) photoSel.clear(); else photoCache.forEach((p) => photoSel.add(p.id)); renderPhotos(); return; }
  const list = photoCache.filter((p) => photoSel.has(p.id)); if (!list.length) return;
  if (b.dataset.pa === "share") return sharePhotos(list);
  if (b.dataset.pa === "send") return sendPhotos(list, b);
  if (b.dataset.pa === "del") {
    if (Date.now() - photoDelArmed > 4000) { photoDelArmed = Date.now(); b.querySelector("span").textContent = _t("app.confirmer"); setTimeout(() => (b.querySelector("span").textContent = _t("app.supprimer")), 4000); return; }
    photoDelArmed = 0; await deletePhotos(list.map((p) => p.id)); photoSel.clear(); photoSelecting = false; renderPhotos(); toast(_t("app.photoSupprimee", list.length, list.length > 1 ? "s" : "", list.length > 1 ? "s" : ""));
  }
});
function openViewer(i) {
  if (i < 0 || !photoCache[i]) return;
  viewerIdx = i; const p = photoCache[i];
  $("viewerImg").src = blobUrl(p, "blob");
  $("viewerPos").textContent = `${i + 1} / ${photoCache.length}`;
  const d = new Date(p.createdAt);
  const fake = { code: p.code, nameFR: p.name, nameEN: p.name, lang: REGION[(p.code.split("-")[1] || "").replace(/\d.*$/, "")] || "French", cm: 0 };
  $("viewerInfo").innerHTML = `<strong>${esc(p.name || _t("app.carteNonIdentifiee"))}</strong>
    <span class="muted small">${p.code ? `<span class="code">${esc(p.code)}</span> · ` : ""}${_t("app.dateA", d.toLocaleDateString(LOCALE), d.toLocaleTimeString(LOCALE, { hour: "2-digit", minute: "2-digit" }))} · ${p.w}×${p.h}${p.sent ? _t("app.surLeSite") : ""}</span>
    ${p.code ? `<div class="edit-row">${marketLinks(fake)}</div>` : ""}`;
  $("viewer").hidden = false;
}
let viewerDelArmed = 0;
$("viewer").addEventListener("click", async (e) => {
  const b = e.target.closest("[data-v]"); if (!b) return;
  const a = b.dataset.v;
  if (a === "close") { $("viewer").hidden = true; renderPhotos(); return; }
  if (a === "prev") return openViewer(viewerIdx > 0 ? viewerIdx - 1 : photoCache.length - 1);
  if (a === "next") return openViewer(viewerIdx < photoCache.length - 1 ? viewerIdx + 1 : 0);
  if (a === "share") return sharePhotos([photoCache[viewerIdx]]);
  if (a === "send") { await sendPhotos([photoCache[viewerIdx]]); return openViewer(viewerIdx); }
  if (a === "del") {
    if (Date.now() - viewerDelArmed > 4000) { viewerDelArmed = Date.now(); toast(_t("app.appuieEncoreSurLaCorbeille")); return; }
    viewerDelArmed = 0; await deletePhotos([photoCache[viewerIdx].id]);
    if (!photoCache.length) { $("viewer").hidden = true; renderPhotos(); return; }
    openViewer(Math.min(viewerIdx, photoCache.length - 1));
  }
});
// swipe between photos
let swipeX = null;
$("viewer").addEventListener("touchstart", (e) => { swipeX = e.touches[0].clientX; }, { passive: true });
$("viewer").addEventListener("touchend", (e) => {
  if (swipeX == null) return; const dx = e.changedTouches[0].clientX - swipeX; swipeX = null;
  if (Math.abs(dx) > 60) openViewer(dx < 0 ? (viewerIdx + 1) % photoCache.length : (viewerIdx - 1 + photoCache.length) % photoCache.length);
});
renderCamMode(); renderGame(); loadPhotos();
$("photoInput").addEventListener("change", (e) => { const f = e.target.files[0]; e.target.value = ""; if (f) scanPhoto(f); });
/* ----- manual add: by set code, or by name with suggestions ----- */
const REGION_OF = { French: "FR", English: "EN", German: "DE", Italian: "IT", Spanish: "SP", Portuguese: "PT" };
let nameIdx = null, cardPrints = null;
function buildNameIndex() {
  if (nameIdx || !DATA) return;
  nameIdx = DATA.cards.map((c, i) => ({ i, fr: fold(c[1]), en: fold(c[0]) }));
  cardPrints = new Map();
  for (const [key, list] of Object.entries(DATA.prints))
    for (const e of list) { if (!cardPrints.has(e[0])) cardPrints.set(e[0], []); cardPrints.get(e[0]).push({ key, set: DATA.sets[e[1]], rarity: e[2] }); }
}
const looksLikeCode = (s) => /^[a-z0-9]{2,5}-[a-z]{0,2}\d/i.test(s.trim());
function searchNames(q) {
  buildNameIndex();
  const f = fold(q); if (f.length < 3) return [];
  const starts = [], inside = [];
  for (const n of nameIdx) {
    if (n.fr.startsWith(f) || n.en.startsWith(f)) starts.push(n);
    else if (n.fr.includes(f) || n.en.includes(f)) inside.push(n);
  }
  // exact name first, then the shortest names (the "base" card before its variants)
  const score = (n) => (n.fr === f || n.en === f ? -1000 : 0) + Math.min(n.fr.length || 999, n.en.length);
  starts.sort((a, b) => score(a) - score(b)); inside.sort((a, b) => score(a) - score(b));
  return [...starts, ...inside].slice(0, 8).map((n) => n.i);
}
function showSuggest(html) { $("suggest").innerHTML = html; $("suggest").hidden = !html; }
function suggestCards(q) {
  if (!DATA || game !== "ygo" || looksLikeCode(q)) return showSuggest("");
  const hits = searchNames(q);
  showSuggest(hits.length ? hits.map((i) => {
    const [en, fr, id] = DATA.cards[i];
    return `<button type="button" class="sug" data-card="${i}">
      <span class="thumb sm">${id ? `<img src="img/${id}.webp" alt="" loading="lazy" onerror="this.remove()">` : ""}</span>
      <span class="row-text"><span class="name">${esc(fr || en)}</span>${fr && fr !== en ? `<span class="meta">${esc(en)}</span>` : ""}</span>
      <span class="muted small">${(cardPrints.get(i) || []).length} version${(cardPrints.get(i) || []).length > 1 ? "s" : ""}</span></button>`;
  }).join("") : `<p class="muted small sug-empty">${_t("app.aucuneCarteTrouveePour", esc(q))}</p>`);
}
function suggestPrints(i) {
  const [en, fr] = DATA.cards[i];
  const prints = (cardPrints.get(i) || []).slice().sort((a, b) => a.set.localeCompare(b.set, "fr"));
  showSuggest(`<p class="sug-head"><button type="button" class="link-btn" data-back="1">${_t("app.retour")}</button>${_t("app.choisisLaVersion2", esc(fr || en))}</p>
    ${prints.map((p) => `<button type="button" class="sug" data-key="${esc(p.key)}" data-rar="${esc(p.rarity)}" data-cardidx="${i}">
      ${rarBadge(p.rarity, game)}<span class="row-text"><span class="name code">${esc(p.key.replace("-", `-${REGION_OF[settings.lang] || "FR"}`))}</span><span class="meta">${esc(p.set)}</span></span></button>`).join("")}`);
}
let sugT;
$("manualCode").addEventListener("input", (e) => { clearTimeout(sugT); sugT = setTimeout(() => suggestCards(e.target.value), 150); });
$("suggest").addEventListener("click", (e) => {
  const b = e.target.closest("button"); if (!b) return;
  if (b.dataset.back) return suggestCards($("manualCode").value);
  if (b.dataset.card) return suggestPrints(Number(b.dataset.card));
  if (b.dataset.key) {
    const region = REGION_OF[settings.lang] || "FR", [pre, num] = b.dataset.key.split("-");
    const it = makeItem({ key: b.dataset.key, code: `${pre}-${region}${num}`, region });
    const c = it.cands.find((x) => x.rarity === b.dataset.rar && x.card === Number(b.dataset.cardidx)) || it.cands.find((x) => x.rarity === b.dataset.rar);
    if (c) applyCandidate(it, c);
    $("manualCode").value = ""; showSuggest(""); commit(it, "manual");
  }
});
$("manualForm").addEventListener("submit", (e) => {
  e.preventDefault(); if (!DATA) return;
  const v = $("manualCode").value;
  const m = matchManual(v);
  if (m) { $("manualCode").value = ""; showSuggest(""); commit(makeItem(m), "manual"); return; }
  if (game === "rb") { toast(_t("app.codeRiftboundNonReconnuExemple")); return; }
  if (game === "op") { toast(_t("app.codeOnePieceNonReconnu")); return; }
  if (game === "pk") { toast(_t("app.numeroPokemonNonReconnuExemple")); return; }
  if (game === "pj") { toast(_t("app.numeroPokemonJpNonReconnu")); return; }
  if (game === "nm") { toast(_t("app.numeroNarutoMythosNonReconnu")); return; }
  if (game === "mg") { toast(_t("app.codeMagicNonReconnuExemple")); return; }
  const hits = looksLikeCode(v) ? [] : searchNames(v);
  if (hits.length === 1) return suggestPrints(hits[0]);
  if (hits.length) return suggestCards(v);
  toast(_t("app.niCodeNiNomReconnu"));
});
let sealedT;
$("sealedWrap").addEventListener("toggle", () => { if ($("sealedWrap").open) { ensureSealed(game); $("sealedQuery").focus(); } });
$("sealedQuery").addEventListener("input", (e) => { clearTimeout(sealedT); sealedT = setTimeout(() => suggestSealed(e.target.value), 150); });
$("sealedForm").addEventListener("submit", (e) => { e.preventDefault(); clearTimeout(sealedT); suggestSealed($("sealedQuery").value); $("sealedQuery").blur(); });
$("sealedSuggest").addEventListener("click", (e) => {
  const b = e.target.closest("[data-sealed]"); if (!b || !SEALED[game]) return;
  const it = makeSealed(game, Number(b.dataset.sealed));
  $("sealedQuery").value = ""; $("sealedSuggest").hidden = true; $("sealedSuggest").innerHTML = "";
  commit(it, "manual");
});
/* "+ Item scellé" in the list: search sheet, the product goes to the current session (and so to the collection) */
let sheetGame = "pk";
function openSealedSheet() {
  sheetGame = SEALED_GAMES.includes(listGame) ? listGame : SEALED_GAMES.includes(game) ? game : sheetGame;
  openBulk(_t("app.ajouterUnItemScelle"), `
    <div class="segmented" id="sealedGames" role="tablist">${SEALED_GAMES.map((g) => `<button type="button" class="seg ${g === sheetGame ? "on" : ""}" data-sgame="${g}">${GAME_NAME[g]}</button>`).join("")}</div>
    <form class="manual" id="sheetSealedForm" autocomplete="off"><input id="sheetSealedQuery" type="search" placeholder="${_t("app.exDisplayRegneDeGlace")}" aria-label="${_t("app.rechercherUnProduitScelle")}" autocapitalize="off" spellcheck="false"></form>
    <p class="muted small">${_t("app.ajouteLaSessionDoncTa", esc(current.name))}</p>
    <div class="suggest" id="sheetSealedSuggest" hidden></div>`);
  ensureSealed(sheetGame);
  setTimeout(() => $("sheetSealedQuery")?.focus(), 50);
}
$("addSealedBtn").addEventListener("click", openSealedSheet);
$("bulkBody").addEventListener("input", (e) => {
  if (e.target.id !== "sheetSealedQuery") return;
  clearTimeout(sealedT); sealedT = setTimeout(() => suggestSealed(e.target.value, sheetGame, $("sheetSealedSuggest")), 150);
});
$("bulkBody").addEventListener("submit", (e) => { if (e.target.id === "sheetSealedForm") { e.preventDefault(); $("sheetSealedQuery").blur(); } });
$("bulkBody").addEventListener("click", (e) => {
  const sg = e.target.closest("[data-sgame]");
  if (sg) {
    sheetGame = sg.dataset.sgame; ensureSealed(sheetGame);
    $("sealedGames").querySelectorAll(".seg").forEach((b) => b.classList.toggle("on", b === sg));
    $("sheetSealedQuery").placeholder = sheetGame === "op" ? _t("app.exDisplayOp05Starter") : _t("app.exDisplayRegneDeGlace");
    suggestSealed($("sheetSealedQuery").value, sheetGame, $("sheetSealedSuggest")); return;
  }
  const b = e.target.closest("[data-sealed]"); if (!b || !SEALED[b.dataset.sg]) return;
  const it = makeSealed(b.dataset.sg, Number(b.dataset.sealed));
  closeBulk();
  if (listMode === "history") setListMode("session");
  commit(it, "manual");
  openId = lastAdded?.id || null; renderList();
});
/* "+ Singles" in the list: add a card by hand, without scanning (set code or name, any game). It goes to the
   current session and its detail panel opens, to set language, condition, price, Cardmarket comment… */
const SINGLE_GAMES = ["ygo", "pk", "pj", "op", "rb", "nm", "mg"];
let singleGame = "ygo", singleT, singleHits = [], singleGroups = [];
const singleIdx = {};
/** Per game: names grouped (same name = one result) and every version of each card. */
function singleIndex(g) {
  if (singleIdx[g]) return singleIdx[g];
  const D = dataFor(g); if (!D) return null;
  const groups = new Map(), prints = new Map(), seen = new Set();
  D.cards.forEach((c, i) => {
    const k = fold(c[1] || c[0]) + "|" + fold(c[0]);
    let gr = groups.get(k); if (!gr) groups.set(k, (gr = { fr: fold(c[1]), en: fold(c[0]), cards: [] }));
    gr.cards.push(i);
  });
  const keys = Object.keys(D.prints);
  if (isPokemon(g)) keys.sort((a, b) => b.includes("-") - a.includes("-")); // "PBL-071" before "21/149"
  for (const key of keys) for (const e of D.prints[key]) {
    const id = `${e[0]}|${e[1]}|${e[2]}|${e[3]}`; if (seen.has(id)) continue; seen.add(id);
    if (!prints.has(e[0])) prints.set(e[0], []);
    prints.get(e[0]).push({ key, card: e[0], set: D.sets[e[1]], rarity: e[2], cm: e[3] || 0 });
  }
  return (singleIdx[g] = { groups: [...groups.values()], prints });
}
/** Code printed on the card, from a database key. */
function singleCode(g, key) {
  const [pre, num] = g === "pj" && key.includes("-") ? [key.slice(0, key.lastIndexOf("-")), key.slice(key.lastIndexOf("-") + 1)] : key.split("-");
  if (g === "ygo") return `${pre}-${REGION_OF[settings.lang] || "FR"}${num}`;
  if (isPokemon(g)) { if (num) return `${pre} ${num}`; const [n, t] = key.split("/"); return `${n.padStart(t.length, "0")}/${t}`; }
  if (g === "rb") return `${pre}-${(num || "").toLowerCase().replace(/^(sp|r|t)/, (x) => x.toUpperCase())}`;
  return key;
}
const singleImg = (g, card) => {
  const D = dataFor(g), f = D?.cards[card]?.[2]; if (!f) return "";
  const src = g === "ygo" ? `img/${f}.webp` : GAMES[g].img(D.img + f), a = altImgOf(g, D.cards[card]);
  return `<img src="${esc(src)}" alt="" loading="lazy" referrerpolicy="no-referrer"${a ? ` data-alt="${esc(a)}"` : ""} ${IMG_FALLBACK}>`;
};
function singleShow(html) { const box = $("singleSuggest"); if (box) { box.innerHTML = html; box.hidden = !html; } }
function singleVersions(hits, head) {
  singleHits = hits.slice(0, 150);
  const D = dataFor(singleGame);
  singleShow(head + (singleHits.length ? singleHits.map((h, i) => {
    const p = cmPrice(h.cm), nm = D.cards[h.card];
    return `<button type="button" class="sug" data-single="${i}"><span class="thumb sm">${singleImg(singleGame, h.card)}</span>
      <span class="row-text"><span class="name">${esc(nm[1] || nm[0])}</span><span class="meta"><span class="code">${esc(singleCode(singleGame, h.key))}</span> · ${esc(h.set)}</span><span class="meta">${rarBadge(h.rarity, singleGame)} ${esc(h.rarity)}</span></span>
      ${p ? `<span class="sug-price">${esc(pricePlain(p))}</span>` : ""}</button>`;
  }).join("") + (hits.length > singleHits.length ? `<p class="muted small sug-empty">${_t("app.autresVersionsPreciseAvecLe", hits.length - singleHits.length)}</p>` : "")
    : `<p class="muted small sug-empty">${_t("app.aucuneVersionTrouvee")}</p>`));
}
/** Versions of one name (all cards bearing it), newest sets last as in the database. */
function singleGroup(i) {
  const gr = singleGroups[i], S = singleIndex(singleGame); if (!gr || !S) return;
  const D = dataFor(singleGame), nm = D.cards[gr.cards[0]];
  const hits = gr.cards.flatMap((c) => S.prints.get(c) || []).sort((a, b) => a.set.localeCompare(b.set, "fr") || a.key.localeCompare(b.key));
  singleVersions(hits, `<p class="sug-head"><button type="button" class="link-btn" data-sback="1">${_t("app.retour")}</button>${_t("app.choisisLaVersion2", esc(nm[1] || nm[0]))}</p>`);
}
/** Versions matching a set code: exact code first, otherwise every code starting with what was typed. */
function singleByCode(q) {
  const g = singleGame, D = dataFor(g), S = singleIndex(g), prev = game;
  let m = null; game = g;
  // Yu-Gi-Oh "MP20-FR16" is still being typed: list MP20-FR160…169 rather than MP20-FR016
  if (g !== "ygo" || /\d{3}\s*$/.test(q)) try { m = matchManual(q); } catch { m = null; } finally { game = prev; }
  game = prev;
  if (m && D.prints[m.key]) return candidatesFor(m.key, g).map((c) => ({ ...c, key: m.key }));
  const norm = (s) => s.toUpperCase().replace(/[^A-Z0-9]/g, "");
  const n = norm(q), n2 = g === "ygo" ? norm(q.replace(/^([A-Z0-9]{2,5})[- ]?(FR|EN|DE|IT|SP|PT)(?=\d)/i, "$1")) : n;
  if (n.length < 3) return [];
  const keys = Object.keys(D.prints).filter((k) => { const x = norm(k); return x.startsWith(n) || x.startsWith(n2); }).sort().slice(0, 40);
  return keys.flatMap((key) => candidatesFor(key, g).map((c) => ({ ...c, key })));
}
async function singleSearch() {
  const q = ($("singleQuery")?.value || "").trim(), g = singleGame;
  if (!q) return singleShow("");
  if (!dataFor(g)) { singleShow(`<p class="muted small sug-empty">${_t("app.chargementDeLaBase", esc(GAME_NAME[g]))}</p>`); await (g === "ygo" ? null : ensureGame(g)); if (g !== singleGame || !dataFor(g)) return; }
  const S = singleIndex(g); if (!S) return;
  if (/\d/.test(q)) {
    const hits = singleByCode(q);
    if (hits.length) return singleVersions(hits, "");
  }
  const f = fold(q); if (f.length < 2) return singleShow("");
  const starts = [], inside = [];
  for (const gr of S.groups) {
    if (gr.fr.startsWith(f) || gr.en.startsWith(f)) starts.push(gr);
    else if (f.length >= 3 && (gr.fr.includes(f) || gr.en.includes(f))) inside.push(gr);
  }
  const score = (n) => (n.fr === f || n.en === f ? -1000 : 0) + Math.min(n.fr.length || 999, n.en.length);
  starts.sort((a, b) => score(a) - score(b)); inside.sort((a, b) => score(a) - score(b));
  singleGroups = [...starts, ...inside].slice(0, 12);
  if (singleGroups.length === 1) return singleGroup(0);
  const D = dataFor(g);
  singleShow(singleGroups.length ? singleGroups.map((gr, i) => {
    const [en, fr] = D.cards[gr.cards[0]], nv = gr.cards.reduce((s, c) => s + (S.prints.get(c) || []).length, 0);
    return `<button type="button" class="sug" data-sgroup="${i}"><span class="thumb sm">${singleImg(g, gr.cards[0])}</span>
      <span class="row-text"><span class="name">${esc(fr || en)}</span>${fr && fr !== en ? `<span class="meta">${esc(en)}</span>` : ""}</span>
      <span class="muted small">${nv} version${nv > 1 ? "s" : ""}</span></button>`;
  }).join("") : `<p class="muted small sug-empty">${_t("app.aucuneCarteTrouveePour", esc(q))}</p>`);
}
const SINGLE_PH = { ygo: _t("app.exMp20Fr167OuGalant"), pk: _t("app.exPbl07121149"), pj: _t("app.exSv4a360021100"), op: _t("app.exOp05119OuLuffy"), rb: _t("app.exVen136OuJinx"), nm: _t("app.ex108130OuNaruto") };
function openSinglesSheet() {
  singleGame = SINGLE_GAMES.includes(listGame) ? listGame : SINGLE_GAMES.includes(game) ? game : "ygo";
  openBulk(_t("app.ajouterDesCartesUnite"), `
    <div class="segmented" id="singleGames" role="tablist">${SINGLE_GAMES.map((g) => `<button type="button" class="seg ${g === singleGame ? "on" : ""}" data-singlegame="${g}">${GAME_NAME[g]}</button>`).join("")}</div>
    <form class="manual" id="singleForm" autocomplete="off"><input id="singleQuery" type="search" placeholder="${esc(SINGLE_PH[singleGame])}" aria-label="${_t("app.codeExtensionOuNomDe")}" autocapitalize="off" spellcheck="false"></form>
    <p class="muted small">${_t("app.ajouteeLaSessionTuRegles", esc(current.name))}</p>
    <div class="suggest" id="singleSuggest" hidden></div>`);
  if (singleGame !== "ygo") ensureGame(singleGame);
  setTimeout(() => $("singleQuery")?.focus(), 50);
}
$("addSinglesBtn").addEventListener("click", openSinglesSheet);
$("bulkBody").addEventListener("input", (e) => {
  if (e.target.id !== "singleQuery") return;
  clearTimeout(singleT); singleT = setTimeout(singleSearch, 150);
});
$("bulkBody").addEventListener("submit", (e) => { if (e.target.id === "singleForm") { e.preventDefault(); clearTimeout(singleT); singleSearch(); $("singleQuery").blur(); } });
$("bulkBody").addEventListener("click", (e) => {
  const sg = e.target.closest("[data-singlegame]");
  if (sg) {
    singleGame = sg.dataset.singlegame;
    $("singleGames").querySelectorAll(".seg").forEach((b) => b.classList.toggle("on", b === sg));
    $("singleQuery").placeholder = SINGLE_PH[singleGame];
    if (singleGame !== "ygo") ensureGame(singleGame);
    singleSearch(); return;
  }
  if (e.target.closest("[data-sback]")) return singleSearch();
  const gb = e.target.closest("[data-sgroup]"); if (gb) return singleGroup(Number(gb.dataset.sgroup));
  const b = e.target.closest("[data-single]"); if (!b) return;
  const h = singleHits[Number(b.dataset.single)], g = singleGame; if (!h) return;
  const it = makeItem({ key: h.key, code: singleCode(g, h.key), region: g === "ygo" ? REGION_OF[settings.lang] || "FR" : "", game: g });
  const c = it.cands.find((x) => x.card === h.card && x.rarity === h.rarity && x.cm === h.cm) || it.cands.find((x) => x.card === h.card && x.rarity === h.rarity);
  if (c) applyCandidate(it, c);
  closeBulk();
  if (listMode !== "session") setListMode("session");
  if (listGame !== "all" && listGame !== g) listGame = "all";
  commit(it, "manual");
  openId = lastAdded?.id || null; renderList();
});
let toastT;
function toast(msg, ms = 2800) { const t = $("toast"); t.textContent = msg; t.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => (t.hidden = true), ms); }

/* ================= account & sync (Supabase) ================= */
// Public project address and publishable key: safe in the app, the table's row-level security
// only lets each signed-in account read and write its own sessions.
const SUPA_URL = "https://rolyrskjpqlbsiirskko.supabase.co";
const SUPA_KEY = "sb_publishable_k30We2l_8JEPLvNjlxihgg_8lt2vdAd";
const sb = window.supabase?.createClient(SUPA_URL, SUPA_KEY, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false, flowType: "implicit", storageKey: "cs-auth" } }) || null;
// Back from Google / Discord: the access comes in the address (#access_token=…), read it once and clean the address.
const oauthReturn = (() => {
  const h = new URLSearchParams(location.hash.slice(1)), q = new URLSearchParams(location.search);
  const r = { at: h.get("access_token"), rt: h.get("refresh_token"), err: h.get("error_description") || q.get("error_description"), recovery: h.get("type") === "recovery" };
  if (r.at || r.err) history.replaceState(null, "", location.pathname);
  return r;
})();
let user = null, syncing = false, syncAgain = false, syncTimer = null, lastSync = store.get("cs-lastsync", 0);

function scheduleSync(ms = 2500) { if (!user) return; clearTimeout(syncTimer); syncTimer = setTimeout(sync, ms); }
const iso = (t) => new Date(Number.isFinite(t) ? t : Date.now()).toISOString();
const toRow = (s) => ({ id: s.id, name: s.name, items: s.items, created_at: iso(s.createdAt || s.updatedAt), updated_at: iso(s.updatedAt || s.createdAt), deleted: false });
const isAuthError = (e) => /jwt|token|401|PGRST30/i.test(`${e?.code} ${e?.message} ${e?.status}`);
async function sync() {
  if (!sb || !user || !navigator.onLine || !dataReady) return;
  if (syncing) { syncAgain = true; return; }
  syncing = true; setCloud("busy");
  let skipped = [];
  try {
    // Light first pass: only names and dates. The cards of a session are downloaded only when it changed elsewhere.
    const HEAD = "id,name,created_at,updated_at,deleted";
    let { data: remote, error } = await sb.from("scan_sessions").select(HEAD);
    if (error && isAuthError(error)) {
      // access expired while the app was closed: renew it once, then retry
      const { error: re } = await sb.auth.refreshSession();
      if (re) throw re;
      ({ data: remote, error } = await sb.from("scan_sessions").select(HEAD));
    }
    if (error) throw error;
    const dead = store.get("cs-deleted", []);
    const byId = new Map(remote.map((r) => [r.id, r]));
    const all = () => sessions.concat(saleSess);   // sessions + listes de vente (même table)
    const needItems = remote.filter((r) => {
      if (r.deleted || dead.some((d) => d.id === r.id && d.at >= Date.parse(r.updated_at))) return false;
      const l = all().find((s) => s.id === r.id);
      return !l || Date.parse(r.updated_at) > (l.updatedAt || 0);
    }).map((r) => r.id);
    const remoteItems = new Map();
    for (let i = 0; i < needItems.length; i += 10) {
      const { data, error: ei } = await sb.from("scan_sessions").select("id,items").in("id", needItems.slice(i, i + 10));
      if (ei) throw ei;
      for (const r of data) remoteItems.set(r.id, r.items || []);
    }
    let changedLocal = false;
    // 1. bring remote changes in
    for (const r of remote) {
      const rt = Date.parse(r.updated_at), l = all().find((s) => s.id === r.id);
      if (r.deleted) { if (l && (l.updatedAt || 0) <= rt) { sessions = sessions.filter((s) => s !== l); saleSess = saleSess.filter((s) => s !== l); changedLocal = true; } continue; }
      if (!remoteItems.has(r.id)) continue;
      fixItems(remoteItems.get(r.id));
      if (!l) { (isSaleId(r.id) ? saleSess : sessions).push({ id: r.id, name: r.name, items: remoteItems.get(r.id), createdAt: Date.parse(r.created_at), updatedAt: rt }); changedLocal = true; }
      else { l.name = r.name; l.items = remoteItems.get(r.id); l.updatedAt = rt; changedLocal = true; }
    }
    // 2. send local changes and deletions out
    // (a brand-new empty session stays local until it holds a card, so devices don't pile up empty lists)
    const goneSale = changedLocal ? mergeSaleDupes() : [];
    const up = all().filter((s) => { const r = byId.get(s.id); return r ? (s.updatedAt || 0) > Date.parse(r.updated_at) : s.items.length > 0; }).map(toRow);
    // Deleted sessions are sent as "deleted" rows with every column filled: in a batch, a missing
    // column is sent as null, and created_at may not be null.
    for (const d of dead) if (!byId.get(d.id)?.deleted) {
      const r = byId.get(d.id);
      up.push({ id: d.id, name: r?.name || "", items: [], created_at: r?.created_at || iso(d.at), updated_at: iso(d.at), deleted: true });
    }
    for (const g of goneSale) if (byId.has(g.id)) up.push({ ...toRow(g), items: [], updated_at: iso(Date.now()), deleted: true });
    if (up.length) {
      const { error: e2 } = await sb.from("scan_sessions").upsert(up, { defaultToNull: false });
      if (e2) {
        if (isAuthError(e2)) throw e2;
        // One bad session must not block the others: send them one by one and set aside the ones refused.
        for (const row of up) {
          const { error: e3 } = await sb.from("scan_sessions").upsert([row], { defaultToNull: false });
          if (e3) { console.warn("session refused", row.id, e3); skipped.push({ row, e: e3 }); }
        }
      }
    }
    store.set("cs-deleted", []);
    if (changedLocal) {
      if (!sessions.length) sessions = [newSession()];
      sessions.sort((a, b) => (b.updatedAt || b.createdAt) - (a.updatedAt || a.createdAt));
      if (!sessions.includes(current) && !saleSess.includes(current)) { current = isSaleId(current.id) && saleSession(salePfOf(current)) || sessions[0]; lastAdded = null; }
      else items = current.items;
      items = current.items;
      persist(); renderList(); renderSessionBar(); renderLast();
      if (!$("sheet").hidden) renderSessions();
    }
    lastSync = Date.now(); store.set("cs-lastsync", lastSync);
    if (skipped.length) {
      const e = skipped[0].e, name = skipped[0].row.name || _t("app.sessionSupprimee");
      setCloud("err", _t("app.nonEnvoyeeDontLesAutres", skipped.length, (skipped.length) > 1 ? "sessions" : "session", name, [e.code, e.message].filter(Boolean).join(" · ").slice(0, 140)));
    } else setCloud("ok");
  } catch (e) {
    console.warn(e);
    const detail = [e?.code, e?.message || String(e)].filter(Boolean).join(" · ").slice(0, 160);
    setCloud("err", _t("app.laSynchronisationEchoueNouvelEssai", detail));
  } finally {
    syncing = false;
    if (syncAgain) { syncAgain = false; scheduleSync(500); }
  }
}
function setCloud(state, msg) {
  $("cloudDot").className = "cloud " + (state || "");
  if (!user) return;
  updateHomeSync(state);
  if (view === "home" && state === "ok") renderHome();
  $("accStatus").textContent = msg || (state === "busy" ? _t("app.synchronisation") : lastSync ? _t("app.synchronise", new Date(lastSync).toLocaleTimeString(LOCALE, { hour: "2-digit", minute: "2-digit" })) : _t("app.connecte"));
}
function renderAccount() {
  const on = !!user;
  $("accTitle").textContent = on ? (user.email || user.user_metadata?.full_name || _t("app.compteConnecte")) : _t("app.compte");
  $("accGuest").hidden = on; $("accActions").hidden = !on; $("accPw").hidden = !on;
  if (on) $("pwBtn").textContent = hasPassword() ? _t("app.changerMonMotDePasse") : _t("app.ajouterUnMotDePasse");
  if (on) setCloud(lastSync ? "ok" : "");
  else { $("cloudDot").className = "cloud"; $("accStatus").textContent = _t("app.sansCompteTesSessionsRestent"); }
  updateHomeSync();
}
let authMode = "in";
$("authMode").addEventListener("click", (e) => {
  const b = e.target.closest("[data-mode]"); if (!b) return;
  authMode = b.dataset.mode;
  $("authMode").querySelectorAll(".seg").forEach((s) => s.classList.toggle("on", s === b));
  $("authSubmit").textContent = authMode === "up" ? _t("app.creerMonCompte") : _t("app.seConnecter");
  $("forgotBtn").hidden = authMode === "up";
  $("loginPass").setAttribute("autocomplete", authMode === "up" ? "new-password" : "current-password");
});
$("guestBtn").addEventListener("click", () => { store.set("cs-guest", true); showView("home"); });
$("toAuthBtn").addEventListener("click", () => showView("auth"));
// E-mail + password: works without an e-mail sending service (Supabase "Confirm email" turned off).
function authError(m = "") {
  if (/invalid login credentials/i.test(m)) return _t("app.mailOuMotDePasse");
  if (/already registered|already exists/i.test(m)) return _t("app.ceCompteExisteDejaUtilise");
  if (/password should be|at least/i.test(m)) return _t("app.motDePasseTropCourt");
  if (/email not confirmed/i.test(m)) return _t("app.compteNonConfirmeDesactiveConfirm");
  if (/rate limit|too many/i.test(m)) return _t("app.tropDeTentativesReessaieDans");
  if (/link is invalid|has expired|otp_expired/i.test(m)) return _t("app.ceLienEstPlusValable");
  if (/different from the old/i.test(m)) return _t("app.estDejaTonMotDe");
  if (/reauthenticat/i.test(m)) return _t("app.parSecuriteDeconnecteToiPuis");
  if (/weak|pwned|leaked/i.test(m)) return _t("app.motDePasseTropFacile");
  if (/fetch|network/i.test(m)) return _t("app.pasDeConnexionInternet");
  if (/provider is not enabled|unsupported provider/i.test(m)) return _t("app.ceModeDeConnexionEst");
  if (/access_denied|denied|cancel/i.test(m)) return _t("app.connexionAnnulee");
  return _t("app.connexionImpossible") + m;
}
$("loginForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!sb) { toast(_t("app.connexionIndisponiblePourLeMoment")); return; }
  const email = $("loginEmail").value.trim(), password = $("loginPass").value;
  if (!email || password.length < 8) { toast(_t("app.entreTonMailEtUn")); return; }
  const signup = authMode === "up";
  $("authSubmit").disabled = true; $("authSubmit").textContent = signup ? _t("app.creation") : _t("app.connexion");
  const { data, error } = signup ? await sb.auth.signUp({ email, password }) : await sb.auth.signInWithPassword({ email, password });
  $("authSubmit").disabled = false; $("authSubmit").textContent = signup ? _t("app.creerMonCompte") : _t("app.seConnecter");
  if (error) { toast(authError(error.message)); return; }
  if (signup && !data.session) { toast(authError("email not confirmed")); return; }
  user = data.session.user; store.set("cs-guest", false);
  $("loginPass").value = ""; renderAccount(); showView("home");
  toast(signup ? _t("app.compteCreeBienvenue") : _t("app.connecte"));
});
// Google / Discord: shown only once turned on in Supabase (Authentication → Providers).
async function showOAuthButtons() {
  try {
    const r = await fetch(`${SUPA_URL}/auth/v1/settings`, { headers: { apikey: SUPA_KEY }, cache: "no-store" });
    const ext = (await r.json()).external || {};
    let any = false;
    for (const b of document.querySelectorAll("[data-provider]")) { b.hidden = !ext[b.dataset.provider]; any ||= !b.hidden; }
    $("oauthBox").hidden = !any;
  } catch { /* offline: e-mail only */ }
}
$("oauthBox").addEventListener("click", async (e) => {
  const b = e.target.closest("[data-provider]"); if (!b) return;
  if (!sb || !navigator.onLine) { toast(_t("app.pasDeConnexionInternet")); return; }
  b.disabled = true;
  const { error } = await sb.auth.signInWithOAuth({ provider: b.dataset.provider, options: { redirectTo: location.origin + location.pathname } });
  if (error) { b.disabled = false; toast(authError(error.message)); }
  setTimeout(() => { b.disabled = false; }, 8000); // came back without signing in
});
if (sb) showOAuthButtons();
if (sb && oauthReturn.at) {
  store.set("cs-guest", false);
  sb.auth.setSession({ access_token: oauthReturn.at, refresh_token: oauthReturn.rt || "" })
    .then(({ data, error }) => {
      if (error) { toast(authError(error.message)); return; }
      // Back from the "forgot password" e-mail: signed in, now choose the new password.
      if (oauthReturn.recovery) { user = data.session?.user || user; openPw(true); } else toast(_t("app.connecte"));
    });
} else if (oauthReturn.err) setTimeout(() => toast(authError(oauthReturn.err)), 600);
$("syncBtn").addEventListener("click", () => sync());
$("logoutBtn").addEventListener("click", async () => {
  await sb.auth.signOut(); store.set("cs-guest", false);
  showView("auth"); toast(_t("app.deconnecteTesSessionsRestentSur"));
});
// Forgot password: Supabase e-mails a link that brings the person back here signed in (#…&type=recovery),
// then the new-password sheet opens. Needs an e-mail sender in Supabase (Authentication → SMTP).
$("forgotBtn").addEventListener("click", async () => {
  if (!sb || !navigator.onLine) { toast(_t("app.pasDeConnexionInternet")); return; }
  const email = $("loginEmail").value.trim();
  if (!/^\S+@\S+\.\S+$/.test(email)) { toast(_t("app.ecrisTonMailCiDessus")); $("loginEmail").focus(); return; }
  const b = $("forgotBtn"); b.disabled = true;
  const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: location.origin + location.pathname });
  b.disabled = false;
  toast(error ? authError(error.message) : _t("app.siUnCompteExistePour"));
});
// Accounts made with Google / Discord have no password yet: the same sheet adds one.
const hasPassword = () => (user?.app_metadata?.providers || [user?.app_metadata?.provider]).includes("email");
function openPw(recovery = false) {
  const add = !recovery && !hasPassword();
  $("pwTitle").textContent = add ? _t("app.ajouterUnMotDePasse") : _t("app.nouveauMotDePasse");
  $("pwHint").textContent = recovery ? _t("app.choisisUnNouveauMotDe", user?.email || _t("app.tonCompte"))
    : add ? _t("app.tuPourrasAussiTeConnecter")
    : _t("app.ilRemplaceraAncienSurTous");
  $("pwUser").value = user?.email || "";
  $("pwNew").value = $("pwNew2").value = "";
  $("pwSheet").hidden = false;
  setTimeout(() => $("pwNew").focus(), 300);
}
$("pwBtn").addEventListener("click", () => openPw(false));
$("pwClose").addEventListener("click", () => ($("pwSheet").hidden = true));
$("pwForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const password = $("pwNew").value;
  if (password.length < 8) { toast(_t("app.motDePasseTropCourt")); return; }
  if (password !== $("pwNew2").value) { toast(_t("app.lesDeuxMotsDePasse")); return; }
  if (!sb || !navigator.onLine) { toast(_t("app.pasDeConnexionInternet")); return; }
  const b = $("pwSubmit"); b.disabled = true; b.textContent = _t("app.enregistrement");
  const { data, error } = await sb.auth.updateUser({ password });
  b.disabled = false; b.textContent = _t("app.enregistrer");
  if (error) { toast(authError(error.message)); return; }
  if (data?.user) user = data.user;
  $("pwNew").value = $("pwNew2").value = ""; $("pwSheet").hidden = true;
  renderAccount(); toast(_t("app.motDePasseEnregistre"));
});
// First screen: the home page when signed in (or when the person chose to go on without an account), else sign-in.
let routed = false;
// A session saved on this phone counts as signed in right away: confirming it with Supabase can take
// several seconds after a long pause (the access token is renewed first), and we must not show the
// sign-in screen meanwhile. If the session really is invalid, Supabase sends SIGNED_OUT and we go back.
const hasStoredSession = () => { try { return !!localStorage.getItem("cs-auth"); } catch { return false; } };
function route() {
  if (routed) return; routed = true;
  showView(user || hasStoredSession() || oauthReturn.at || store.get("cs-guest", false) ? "home" : "auth");
  $("splash").hidden = true;
}
/* ----- Langue de l'interface (FR / EN) : gardée sur le téléphone et dans le compte (user_metadata.ui_lang) ----- */
$("setUiLang").value = LANG;
$("setUiLang").addEventListener("change", async (e) => {
  const v = e.target.value;
  if (user && sb) await sb.auth.updateUser({ data: { ui_lang: v } }).catch(() => {});
  setLang(v);
});
/** À la connexion : le compte donne la langue si ce téléphone n'en a pas encore choisi ; sinon le choix du téléphone va dans le compte. */
function syncUiLang() {
  const acc = user?.user_metadata?.ui_lang;
  if (acc && acc !== LANG && !langChosen()) setLang(acc);
  else if (langChosen() && acc !== LANG && sb) sb.auth.updateUser({ data: { ui_lang: LANG } }).catch(() => {});
}
setTimeout(route, 2500); // never stay on the splash (no network, auth library missing…)
if (sb) {
  sb.auth.onAuthStateChange((ev, session) => {
    const was = user?.id; user = session?.user || null; renderAccount();
    if (user && user.id !== was) syncUiLang();
    if (user && user.id !== was) { scheduleSync(200); setTimeout(() => accLoad(), 1500); }
    if (!user && was) { accReset(); renderList(); }
    renderStockInfo(); renderRanger();
    if (ev === "INITIAL_SESSION") route();
    if (user && view === "auth" && ev !== "SIGNED_OUT") showView("home"); // session confirmed after a slow start
    if (ev === "SIGNED_OUT" && view && view !== "auth") showView("auth");
    if (view === "home") renderHome();
  });
  window.addEventListener("online", () => scheduleSync(500));
  document.addEventListener("visibilitychange", () => { if (!document.hidden) scheduleSync(800); });
  setInterval(() => { if (!document.hidden) scheduleSync(0); }, 60000);
}

/* ================= boot ================= */
bindSettings(); renderList(); renderSessionBar(); renderLast(); renderAccount(); renderStockInfo(); loadData(); loadSessions();
if (!sb) route();
if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js", { updateViaCache: "none" }).catch(() => {});
window.__cs = { // debug helpers
  rackStep, rack, scanComment,   // tests du mode Rack
  async demoTidy() {   // aperçu : « À ranger » avec une fausse collection (cartes des sessions à moitié rangées, deux emplacements)
    await accMod(); TIDY.demo = true;
    // collection : une copie (autre id) de chaque carte des sessions, sans emplacement ; les cartes des sessions restent à classer
    // + deux autres exemplaires de chaque carte, rangés ailleurs (classeur, commentaire « A12 ») : fiche carte › « en stock »
    let i = 0;
    ACC.rows = sessions.flatMap((x) => x.items.flatMap((it) => (i++, [
      { ...ACC.ci.fromSession(it, x.id), id: "demo-" + it.id, source: "demo", location_id: null },
      { ...ACC.ci.fromSession(it, x.id), id: "demo2-" + it.id, source: "demo", location_id: null, qty: 2, comment: _t("app.c1Abime", i + 3) },
      { ...ACC.ci.fromSession(it, x.id), id: "demo3-" + it.id, source: "demo", location_id: null, qty: 1, comment: `CM1-0${i + 10}`, status: "cm" },
      { ...ACC.ci.fromSession(it, x.id), id: "demo4-" + it.id, source: "demo", location_id: null, qty: 1, comment: "pour Lucas" }])));
    setLocRows([{ id: "demo-a", name: _t("app.classeur1"), kind: "classeur", comment: "C1" }, { id: "demo-b", name: _t("app.boiteDesDoubles"), kind: "boite", comment: "BX" }]);
    accChanged(); openTidyHub();
  },
  demoOrders(rel, suivis = {}) { ORD.rel = rel; ORD.err = ""; ORD.loaded = Date.now(); ORD.suivis = suivis; renderOrders(); },
  trackFind, s10ok, openTrack,   // aperçu : commandes d'exemple
  binderCards, binderReadCard, scanBinderPages, setCam(c) { cam = c; }, useScanner(s) { visualScanner = s; engineP = null; }, /* tests: replays use their own scanner, the code reader follows it */ getEngine, readCodeArea, askVisualCard, askVersion, replayVisualSession, get rec() { return rec; }, enhance, turnedStrip, readCodeStrip, replayFrame, passcodeIn, byPasscode, matchAll, matchManual, matchRiftbound, matchOnePiece, matchPokemon, matchMagicLines, mgArtKeys, pickByName, readOnePieceLang, guideInVideo, get EXTRA() { return EXTRA; }, makeItem, commit, get RB() { return RB; }, buildCsv, grab, detectText, recognize, readCodes, celebrate, get items() { return items; }, get DATA() { return DATA; },
  async testStream(s) { stream = s; video.srcObject = s; await video.play(); await getEngine(); scanning = wantScan = true; reads = []; changed = true; loop(); },
};
