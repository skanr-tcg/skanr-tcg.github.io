/* SkanR sur ordinateur — compte et données (Supabase), partagés par toutes les pages du site.
   Tables : collection_items et locations (supabase/schema-site.sql) ; scan_sessions de l'appli en lecture seule. */
import { pickCard } from "../core/cardpick.js";
import { GAMES, loadGame, dataFor, candidatesFor, cmPrice, cardImage, cardImageAlt } from "../core/games.js";

const SUPA_URL = "https://rolyrskjpqlbsiirskko.supabase.co";
const SUPA_KEY = "sb_publishable_k30We2l_8JEPLvNjlxihgg_8lt2vdAd";   // clé publique : la sécurité vient des règles de chaque table
export const sb = window.supabase.createClient(SUPA_URL, SUPA_KEY, {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, flowType: "implicit", storageKey: "cs-auth" },   // même session que l'appli
});

/* ---------- petits outils communs ---------- */
export const $ = (id) => document.getElementById(id);
export const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
export const eur = (v) => v == null || isNaN(v) ? "—" : Number(v).toLocaleString("fr-FR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + " €";
export const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
let tt; export const toast = (h, ms) => { const t = $("toast"); t.innerHTML = h; t.classList.add("show"); clearTimeout(tt); tt = setTimeout(() => t.classList.remove("show"), ms || (/<a |<button/.test(h) ? 8000 : 2800)); };   // plus long quand il y a un lien
/* fenêtre de confirmation au style du site (remplace confirm / prompt du navigateur).
   ask(texte) → true / false ; ask(texte, { input: "valeur" }) → le texte saisi, ou null si annulé. */
export const ask = (msg, { ok = "Confirmer", cancel = "Annuler", danger = false, input = null } = {}) => new Promise((resolve) => {
  let m = $("mAsk"); if (!m) { m = document.createElement("div"); m.className = "modal"; m.id = "mAsk"; document.body.append(m); }
  m.innerHTML = `<div class="mbox askbox" role="dialog" aria-modal="true"><p class="askmsg">${esc(msg)}</p>${input !== null ? `<input class="in2" id="askIn" value="${esc(input)}" style="width:100%;margin:0 0 14px">` : ""}
    <div class="mfoot"><button class="btn ghost sm" data-ask="0">${esc(cancel)}</button><button class="btn ${danger ? "danger" : "primary"} sm" data-ask="1">${esc(ok)}</button></div></div>`;
  const prev = document.activeElement, field = $("askIn");
  const done = (yes) => { m.classList.remove("show"); m.onclick = null; document.removeEventListener("keydown", key, true); prev?.focus?.();
    resolve(input !== null ? (yes ? field.value : null) : yes); };
  const key = (e) => { if (e.key === "Escape") { e.preventDefault(); done(false); } else if (e.key === "Enter") { e.preventDefault(); done(true); } };
  m.onclick = (e) => { if (e.target === m) return done(false); const b = e.target.closest("[data-ask]"); if (b) done(b.dataset.ask === "1"); };
  document.addEventListener("keydown", key, true);
  m.classList.add("show"); (field || m.querySelector('[data-ask="1"]')).focus(); field?.select();
});
export const ST = { collection: "Collection", avendre: "À vendre", cm: "Cardmarket", ebay: "eBay", vinted: "Vinted", vendu: "Vendue" };
export const SALE = ["cm", "ebay", "vinted"];
export const COND_N = { MT: "Mint", NM: "Near Mint", EX: "Excellent", GD: "Good", LP: "Light Played", PL: "Played", PO: "Poor" };
export const condBadge = (k) => k ? `<span class="cmc cmc-${k}" title="${COND_N[k] || k}">${k}</span>` : '<span class="nocond" title="État pas encore choisi">—</span>';

/* badges de rareté (pastille pleine) : même sigle et mêmes couleurs que sur Cardmarket, dessinés par SkanR.
   [texte, couleur, couleur de droite (badge coupé en diagonale), bord] ; « mg: » = Magic (rond cerclé de blanc) */
const RB = {
  C: ["C", "#cc7e32"], R: ["R", "#1e1cc3", "#007fff"], SR: ["SR", "#0d72b9", "#28aae1"], UR: ["UR", "#db2fff", "#6570ff"], SE: ["SE", "#c0272d", "#ec1e27"],
  GR: ["GR", "#8c6339", "#dfa023"], MR: ["MR", "#c41676"], "Platinum Secret Rare": ["PSE", "#28aae1"], "Collectors Rare": ["CR", "#8c6339", "#dfa023"],
  "Ultimate Rare": ["UMR", "#92288c", "#db2fff"], "Quarter Century Secret Rare": ["25", "#cb0017"], "Parallel Rare": ["P", "#a531ff", "#c54ffc"],
  "Starlight Rare": ["ST", "#6a4196", "#a531ff"], "Grand Master Rare": ["GMR", "#1a0833", "#9671eb", "#9671eb"], "Premium Gold Rare": ["PGR", "#8c6339", "", "#dfa023"],
  "Starfoil Rare": ["STF", "#1e1cc3"], Shatterfoil: ["SH", "#03d89b"], "Holographic Rare": ["HR", "#54a3da"], "Ghost Rare": ["GH", "#989898", "#6fcbdc"],
  Special: ["✦", "#333"], "Gold Secret Rare": ["GSE", "#8c6339", "#dfa023"], "Platinum Rare": ["PL", "#00c2e2"],
  "mg:Common": ["", "#2b2728"], "mg:Uncommon": ["", "#cecece"], "mg:Rare": ["", "#ccb473"], "mg:Mythic": ["", "#b94421"], "mg:Land": ["", "#603a1e"],
  "mg:Special": ["S", "#2b2728"], "mg:Token": ["T", "#2b2728"], "mg:Time Shifted": ["", "#a97eb2"], "mg:Masterpiece": ["", "#057535"]
};
const RAR_KEY = { "Common": "C", "Short Print": "C", "Super Short Print": "C", "Reprint": "C", "Rare": "R", "Super Rare": "SR", "Ultra Rare": "UR", "Ultra Rare (Pharaoh's Rare)": "UR",
  "Secret Rare": "SE", "Prismatic Secret Rare": "SE", "Gold Rare": "GR", "Mosaic Rare": "MR", "Collector's Rare": "Collectors Rare", "Shatterfoil Rare": "Shatterfoil", "Starfoil": "Starfoil Rare" };
/* Magic : icônes à part (« mg: »), noms anglais ou français de la base */
const MG_KEY = { Common: "Common", Commune: "Common", Uncommon: "Uncommon", "Peu commune": "Uncommon", Rare: "Rare", Mythic: "Mythic", Mythique: "Mythic",
  Special: "Special", "Spéciale": "Special", Land: "Land", Terrain: "Land", "Basic Land": "Land", Token: "Token", Jeton: "Token",
  "Time Shifted": "Time Shifted", Timeshifted: "Time Shifted", Masterpiece: "Masterpiece" };
const MG_ONLY = new Set(["Commune", "Peu commune", "Mythique", "Mythic", "Spéciale", "Uncommon", "Land", "Terrain", "Token", "Jeton", "Time Shifted", "Timeshifted", "Masterpiece"]);
/* Yu-Gi-Oh : raretés relevées sur Cardmarket le 7 décembre 2026 */
Object.assign(RB, { "Extra Secret Rare": ["ESE", "#c0272d", "#ec1e27"], "Secret Parallel Rare": ["P+SE", "#9a6ece"], "Ultra Parallel Rare": ["P+UR", "#9a6ece"],
  "Super Parallel Rare": ["P+SR", "#9a6ece"] });
Object.assign(RAR_KEY, { "Ghost/Gold Rare": "Ghost Rare", "Ultra Secret Rare": "Special", "Extra Secret": "Extra Secret Rare", "Super Parallel Rare": "Super Parallel Rare", "Duel Terminal Super Parallel Rare": "Super Parallel Rare",
  "Ultra Parallel Rare": "Ultra Parallel Rare", "Duel Terminal Ultra Parallel Rare": "Ultra Parallel Rare" });

/* One Piece (Cardmarket) : pastille blanche, bord et sigle gris foncé ; TR en négatif. Une version (parallèle, manga, SP) a son propre badge. */
const OPB = { C: "C", UC: "UC", R: "R", SR: "SR", SEC: "SEC", L: "L", SP: "SP", TR: "TR", PR: "P" };
const opBadge = (r) => {
  if (/^(Version|Autre version) ·/.test(r)) return "P";
  const w0 = r.split(" ")[0]; if (!OPB[w0]) return null;
  return /Manga/.test(r) ? "M" : / SP\b/.test(r) || w0 === "SP" ? "SP" : /Parallèle|Illustration alternative/.test(r) ? "AA" : OPB[w0];
};

/* Pokémon (Cardmarket) : carré blanc, symbole noir (rond, losange, étoiles), étoiles dorées pour les illustrations, lettre sur étoile grise.
   Dessins refaits par SkanR (formes simples), dans le même repère 16 × 16. */
const star = (cx, cy, R, fill, stroke) => `<polygon points="${Array.from({ length: 10 }, (_, i) => { const a = (-90 + i * 36) * Math.PI / 180, q = i % 2 ? R * .45 : R;
  return `${(cx + q * Math.cos(a)).toFixed(2)},${(cy + q * Math.sin(a)).toFixed(2)}`; }).join(" ")}" fill="${stroke ? "none" : fill}"${stroke ? ` stroke="${fill}" stroke-width="1" stroke-linejoin="round"` : ""}/>`;
const lt = (t, s = 10) => `<text x="8" y="8.6" text-anchor="middle" dominant-baseline="middle" font-family="Arial,sans-serif" font-weight="900" font-size="${s}" fill="#000">${t}</text>`;
const PKS = {
  circle: '<circle cx="8" cy="8" r="4.3" fill="#000"/>', diamond: '<polygon points="8,2.8 13.2,8 8,13.2 2.8,8" fill="#000"/>', star: star(8, 8.4, 6, "#000"),
  star2: star(5, 6, 3.6, "#000") + star(11.2, 9.4, 3.6, "#000"), gold: star(8, 8.4, 6.2, "#f7b000"), gold2: star(5, 6, 3.6, "#f7b000") + star(11.2, 9.4, 3.6, "#f7b000"),
  shiny: star(8, 8.4, 5.8, "#f7b000", 1), shiny2: star(5, 7.6, 3.4, "#f7b000", 1) + star(11.2, 7.6, 3.4, "#f7b000", 1), ace: star(8, 8.4, 6.2, "#e5007a"),
  H: star(8, 8.4, 7, "#d1d3d4") + lt("H"), U: star(8, 8.4, 7, "#d1d3d4") + lt("U"), S: star(8, 8.4, 7, "#d1d3d4") + lt("S"), K: lt("K", 11), P: lt("P", 11),
  bolt: '<polygon points="9.4,2.5 4.3,9 7.6,9 6.4,13.5 11.7,6.8 8.4,6.8" fill="#000"/>',
  amazing: ["#e60123", "#dc4508", "#ffe103", "#02a45b", "#0198d9", "#8e4997", "#e84090"].map((c, i, a) => { const p = (k) => { const t = (k / a.length) * 2 * Math.PI - Math.PI / 2;
    return `${(8 + 6.4 * Math.cos(t)).toFixed(2)},${(8 + 6.4 * Math.sin(t)).toFixed(2)}`; }; return `<polygon points="8,8 ${p(i)} ${p(i + 1)}" fill="${c}"/>`; }).join("")
    + '<text x="8" y="8.8" text-anchor="middle" dominant-baseline="middle" font-family="Arial,sans-serif" font-weight="900" font-size="8" fill="#fff">A</text>'
};
const PKB = { "Commune": "circle", "Peu commune": "diamond", "Rare": "star", "Holo Rare": "H", "Rare Holo": "H", "Double rare": "star2",
  "Ultra Rare": "U", "Holo Rare V": "U", "Holo Rare VMAX": "U", "Holo Rare VSTAR": "U", "Rare Holo LV.X": "U", "Rare PRIME": "U", "LEGEND": "U", "Full Art Trainer": "U",
  "Illustration rare": "gold", "Special illustration rare": "gold2", "Secret Rare": "S", "Hyper rare": "S", "Mega Hyper Rare": "S",
  "Shiny rare": "shiny", "Shiny rare V": "shiny", "Shiny rare VMAX": "shiny", "Shiny Ultra Rare": "shiny2", "ACE SPEC Rare": "ace", "Radiant Rare": "K",
  "Amazing Rare": "amazing", "Pikachu Rare": "bolt", "Promo": "P" };

/* Riftbound (Cardmarket) : gemmes — rond gris, triangle turquoise, losange rose, pentagone orange, hexagone doré. Formes simples refaites par SkanR :
   la gemme entière en couleur foncée, sa moitié gauche plus claire. */
const gem = (pts, dark, light) => { const P = pts.split(" ").map((p) => p.split(",").map(Number));
  const left = P.map(([x, y]) => `${Math.min(x, 8)},${y}`).join(" ");
  return `<polygon points="${pts}" fill="${dark}"/><polygon points="${left}" fill="${light}"/><polygon points="${pts}" fill="none" stroke="#fff" stroke-opacity=".55" stroke-width=".6"/>`; };
const RBG = {
  Common: '<circle cx="8" cy="8" r="6.2" fill="#8c98a4"/><circle cx="8" cy="8" r="4.6" fill="#bec3c6"/><circle cx="8" cy="8" r="6.2" fill="none" stroke="#fffffc" stroke-width=".7"/>',
  Uncommon: gem("8,1.8 14.6,13.6 1.4,13.6", "#18858c", "#69c3be"), Rare: gem("8,1.2 14.4,8 8,14.8 1.6,8", "#a62e85", "#e14c96"),
  Epic: gem("8,1.4 14.6,6.2 12.1,14 3.9,14 1.4,6.2", "#c43732", "#ed7024"), Showcase: gem("8,1.2 14.2,4.6 14.2,11.4 8,14.8 1.8,11.4 1.8,4.6", "#d09b2a", "#ffc808")
};
RBG["Signed Showcase"] = RBG.Showcase + '<text x="8" y="8.8" text-anchor="middle" dominant-baseline="middle" font-family="Georgia,serif" font-style="italic" font-weight="700" font-size="9" fill="#212529">S</text>';
const svgIcon = (r, body, bg) => `<svg class="rari" viewBox="0 0 16 16" role="img" aria-label="${esc(r)}"><title>${esc(r)}</title>${bg ? '<rect x=".5" y=".5" width="15" height="15" rx="2.6" fill="#fff"/>' : ""}${body}</svg>`;

/* Naruto Mythos : pas de cartes à l'unité sur Cardmarket (vérifié le 7 décembre 2026), donc pas de badge à reprendre.
   Pastilles SkanR : sigles de la base, couleurs de la palette des badges Cardmarket par niveau. Sert aussi de secours aux autres jeux. */
const TIER = { c: ["#cc7e32"], u: ["#7d8796", "#a9b4c4"], r: ["#1e1cc3", "#007fff"], sr: ["#0d72b9", "#28aae1"], ur: ["#db2fff", "#6570ff"],
  se: ["#c0272d", "#ec1e27"], st: ["#6a4196", "#a531ff"], gold: ["#8c6339", "#dfa023"], pr: ["#333"] };
const GR = {
  pk: { "Commune": ["C", "c"], "Peu commune": ["UC", "u"], "Rare": ["R", "r"], "Holo Rare": ["RH", "sr"], "Rare Holo": ["RH", "sr"], "Double rare": ["RR", "sr"],
    "Holo Rare V": ["V", "sr"], "Holo Rare VMAX": ["VMAX", "ur"], "Holo Rare VSTAR": ["VSTAR", "ur"], "Rare Holo LV.X": ["LV.X", "ur"], "Rare PRIME": ["PRIME", "ur"],
    "Ultra Rare": ["UR", "ur"], "Radiant Rare": ["RAD", "ur"], "Mega Attack Rare": ["MAR", "ur"], "Full Art Trainer": ["FA", "ur"],
    "Shiny rare": ["SH", "sr"], "Shiny rare V": ["SHV", "sr"], "Shiny rare VMAX": ["SHVM", "ur"], "Illustration rare": ["IR", "se"], "Special illustration rare": ["SIR", "se"],
    "Secret Rare": ["SR", "se"], "Amazing Rare": ["AR", "st"], "Black White Rare": ["BWR", "st"], "RGB Rare": ["RGB", "st"], "Futuristic Rare": ["FUT", "st"],
    "Hyper rare": ["HR", "gold"], "Mega Hyper Rare": ["MHR", "gold"], "Shiny Ultra Rare": ["SUR", "gold"], "ACE SPEC Rare": ["ACE", "gold"], "Pikachu Rare": ["PIKA", "gold"],
    "LEGEND": ["LEG", "gold"], "Classic Collection": ["CC", "gold"], "Promo": ["PR", "pr"] },
  op: { C: ["C", "c"], UC: ["UC", "u"], R: ["R", "r"], SR: ["SR", "sr"], L: ["L", "ur"], SEC: ["SEC", "se"], SP: ["SP", "st"], TR: ["TR", "gold"], PR: ["PR", "pr"] },
  rb: { Common: ["C", "c"], Uncommon: ["U", "u"], Rare: ["R", "r"], Epic: ["E", "ur"], Showcase: ["SH", "gold"] },
  nm: { C: ["C", "c"], UC: ["UC", "u"], R: ["R", "r"], RA: ["RA", "sr"], CHIBI: ["CHIBI", "sr"], M: ["M", "ur"], S: ["S", "se"], SP: ["SP", "st"], SV: ["SV", "st"],
    Shinobi: ["SHI", "gold"], L: ["L", "gold"], POP: ["POP", "pr"] }
};
const gameBadge = (r, g) => {
  const T = GR[g]; if (!T) return null;
  if (T[r]) { const [t, k] = T[r]; return [t, ...TIER[k]]; }
  if (g !== "op") return null;
  // One Piece : « Version · Promos n°2 » = promo ; « SR Parallèle », « SEC Manga n°1 »… = rareté de base + marque de la version
  if (/^(Version|Autre version) ·/.test(r)) return ["PR", ...TIER.pr];
  const w0 = r.split(" ")[0]; if (!T[w0]) return null;
  const [t, k] = T[w0], m = /Manga/.test(r) ? "M" : / SP\b/.test(r) ? "SP" : /Réimpression/.test(r) ? "↺" : /Parallèle|Illustration alternative/.test(r) ? "★" : "";
  const [c, c2 = ""] = /Gold/.test(r) ? TIER.gold : TIER[k];
  return [t, c, c2, "", m];
};
export const rarIcon = (r, g) => { if (!r) return ""; const mg = (g === "mg" || (!g && MG_ONLY.has(r))) && MG_KEY[r];
  // badges Yu-Gi-Oh seulement pour Yu-Gi-Oh (un « Rare » Pokémon ou One Piece n'a pas ce badge sur Cardmarket)
  if (g === "pk" && PKB[r]) return svgIcon(r, PKS[PKB[r]], true);
  if (g === "rb" && RBG[r]) return svgIcon(r, RBG[r]);
  if (g === "op") { const t = opBadge(r); if (t) return `<span class="rari rpb rpo${t === "TR" ? " inv" : ""}" role="img" aria-label="${esc(r)}" title="${esc(r)}">${t}</span>`; }
  const k = mg ? "mg:" + mg : g && g !== "ygo" ? "" : RAR_KEY[r] ? RAR_KEY[r] : /Parallel Rare/.test(r) ? "Parallel Rare" : r, d = RB[k] || (g && gameBadge(r, g));
  if (!d) return `<small class="rartxt" title="${esc(r)}">${esc(rarShort(r))}</small>`;
  const [t, c, c2, bd, m] = d, bg = c2 ? `linear-gradient(135deg,${c} 50%,${c2} 50%)` : c;
  return `<span class="rari rpb${mg ? " mgc" : ""}" role="img" aria-label="${esc(r)}" title="${esc(r)}" style="background:${bg}${bd ? `;box-shadow:inset 0 0 0 1.5px ${bd}` : ""}">${t}${m ? `<i class="rpm">${m}</i>` : ""}</span>`; };
/* rareté sans icône Cardmarket (Magic, Pokémon, One Piece…) : initiales, le nom complet au survol */
const rarShort = (r) => /^[A-Z0-9]{1,4}$/.test(r) ? r : r.split(/[\s-]+/).filter(Boolean).map((w) => w[0].toUpperCase()).join("").slice(0, 3);

/* ---------- état partagé ---------- */
export const S = { user: null, items: [], locations: [], sessions: [] };
const subs = new Set();
export const onChange = (f) => subs.add(f);
export const changed = () => subs.forEach((f) => f());
const setSync = (t) => { const e = $("syncTxt"); if (e) e.textContent = t; };

/* copie locale de la collection (IndexedDB, ce navigateur) : le site s'affiche tout de suite,
   puis ne relit que les lignes modifiées depuis (updated_at, suppressions douces comprises) */
let idb;
const db = () => idb || (idb = new Promise((res, rej) => { const r = indexedDB.open("skanr-pc", 1); r.onupgradeneeded = () => r.result.createObjectStore("kv"); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); }));
const kv = async (mode, k, v) => { try { const d = await db(); return await new Promise((res, rej) => { const t = d.transaction("kv", mode), st = t.objectStore("kv"), q = v === undefined ? st.get(k) : st.put(v, k); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); }); } catch { return null; } };
const PAGE = 1000;
async function fetchAll(where) {   // toutes les lignes de collection_items qui passent le filtre, par paquets de 1000 lus en parallèle
  const q = (cols, opt) => where(sb.from("collection_items").select(cols, opt));
  const { count, error } = await q("id", { count: "exact", head: true });
  if (error) throw error;
  const n = Math.ceil((count || 0) / PAGE), out = [];
  for (let i = 0; i < n; i += 4) {
    const part = await Promise.all(Array.from({ length: Math.min(4, n - i) }, (_, j) => q("*").order("id").range((i + j) * PAGE, (i + j) * PAGE + PAGE - 1)));
    for (const r of part) { if (r.error) throw r.error; out.push(...r.data); }
  }
  return out;
}
const newest = (l) => l.reduce((m, i) => (i.updated_at > m ? i.updated_at : m), "");
let loadingP = null;
/** vrai pendant un chargement (les lignes affichées peuvent encore être celles de la copie locale) */
export const isLoading = () => !!loadingP;
/** full : tout relire (bouton ↻) ; sinon copie locale + changements depuis la dernière lecture. */
export function loadAll({ full = false } = {}) { return loadingP || (loadingP = doLoad(full).finally(() => { loadingP = null; })); }
async function doLoad(full) {
  setSync("Chargement…"); $("loadbar").hidden = false;
  const key = "items:" + S.user.id, cached = full ? null : await kv("readonly", key);
  const side = Promise.all([
    sb.from("locations").select("*").eq("deleted", false).order("position"),
    sb.from("scan_sessions").select("id,name,created_at,updated_at,deleted").eq("deleted", false).order("updated_at", { ascending: false }),
  ]);
  try {
    if (cached?.items?.length && !S.items.length) {   // affichage immédiat depuis la copie locale
      S.items = cached.items;
      await Promise.all([...new Set(S.items.map((i) => i.game))].map((g) => loadGame(g).catch(() => null)));
      changed();
    }
    if (cached?.at) {
      const since = new Date(new Date(cached.at).getTime() - 5 * 60 * 1000).toISOString();   // marge : horloges des appareils
      const delta = await fetchAll((q) => q.gte("updated_at", since));
      const m = new Map(S.items.map((i) => [i.id, i]));
      for (const r of delta) { if (r.deleted) m.delete(r.id); else m.set(r.id, r); }
      S.items = [...m.values()].sort((a, b) => b.created_at.localeCompare(a.created_at));
    } else {
      S.items = (await fetchAll((q) => q.eq("deleted", false))).sort((a, b) => b.created_at.localeCompare(a.created_at));
    }
    kv("readwrite", key, { items: S.items, at: newest(S.items) || cached?.at || new Date().toISOString() });
  } catch (e) { toast("Collection indisponible : " + esc(e.message || e)); }
  const [{ data: locs }, { data: ss }] = await side;
  S.locations = locs || []; S.sessions = ss || [];
  await Promise.all([...new Set(S.items.map((i) => i.game))].map((g) => loadGame(g).catch(() => null)));
  $("loadbar").hidden = true; setSync(`Synchronisé · ${new Date().toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })}`);
  changed();
}

/* ---------- écriture : modifications regroupées, envoyées une demi-seconde après la dernière ---------- */
const pending = new Map(); let saveT;
export function patch(it, ch) {
  const now = new Date().toISOString();
  Object.assign(it, ch, { updated_at: now });
  pending.set(it.id, { ...(pending.get(it.id) || {}), ...ch, updated_at: now });
  clearTimeout(saveT); saveT = setTimeout(flush, 500); setSync("Enregistrement…");
}
export function patchMany(list, ch) { list.forEach((it) => patch(it, ch)); }
async function flush() {
  const todo = [...pending]; pending.clear();
  // mêmes changements groupés en une requête (actions sur une sélection)
  const byCh = new Map();
  for (const [id, ch] of todo) { const k = JSON.stringify(ch); if (!byCh.has(k)) byCh.set(k, { ch, ids: [] }); byCh.get(k).ids.push(id); }
  for (const { ch, ids } of byCh.values())
    for (let i = 0; i < ids.length; i += 200) {
      const { error } = await sb.from("collection_items").update(ch).in("id", ids.slice(i, i + 200));
      if (error) { toast("Non enregistré : " + esc(error.message)); setSync("Erreur d'enregistrement"); return; }
    }
  setSync("Enregistré · synchronisé");
}
/** Ajoute des lignes (id créé ici si absent). ignoreDuplicates : une ligne déjà là n'est pas écrasée. */
export async function insertRows(rows, { ignoreDuplicates = true } = {}) {
  const now = new Date().toISOString();
  rows = rows.map((r) => ({ id: r.id || uid(), status: "collection", deleted: false, created_at: now, updated_at: now, ...r }));
  for (let k = 0; k < rows.length; k += 500) {
    const { error } = await sb.from("collection_items").upsert(rows.slice(k, k + 500), { onConflict: "id", ignoreDuplicates });
    if (error) throw error;
  }
  return rows;
}
/** Suppression douce (comme l'appli : la ligne reste, marquée supprimée, pour se propager et pouvoir être annulée). */
export async function softDelete(ids, on = true) {
  for (let i = 0; i < ids.length; i += 200) {
    const { error } = await sb.from("collection_items").update({ deleted: on, updated_at: new Date().toISOString() }).in("id", ids.slice(i, i + 200));
    if (error) throw error;
  }
}
export async function saveLocation(loc) {
  const now = new Date().toISOString(), row = { id: loc.id || uid(), name: loc.name, kind: loc.kind || "boite", comment: loc.comment || "", position: loc.position ?? S.locations.length, updated_at: now, deleted: !!loc.deleted };
  const { error } = await sb.from("locations").upsert(row);
  if (error) throw error;
  const i = S.locations.findIndex((l) => l.id === row.id);
  if (row.deleted) S.locations = S.locations.filter((l) => l.id !== row.id); else if (i >= 0) S.locations[i] = { ...S.locations[i], ...row }; else S.locations.push(row);
  return row;
}

/* ---------- carte : version dans la base du jour, cote, images ---------- */
const VER = new Map();
/** Version de la carte dans la base du jour, par son code et sa rareté (le numéro gardé au scan peut manquer ou avoir changé). */
export function version(it) {
  const k = it.game + "|" + it.card_key + "|" + it.rarity + "|" + (it.extra?.card ?? "");
  if (VER.has(k)) return VER.get(k);
  if (!dataFor(it.game)) return null;
  const cs = candidatesFor(it.card_key, it.game);
  const c = cs.find((x) => x.rarity === it.rarity) || cs.find((x) => x.card === it.extra?.card) || cs[0] || null;
  VER.set(k, c); return c;
}
export const cote = (it) => cmPrice(it.cm_id || it.extra?.cm || version(it)?.cm)?.lo ?? null;
/* carte à montrer (image, nom) : même règle que l'appli, partagée dans core/cardpick.js */
export const cardOf = (it) => pickCard(dataFor(it.game), { key: it.card_key, card: it.extra?.card, cm: it.cm_id || it.extra?.cm, nameEN: it.extra?.nameEN, nameFR: it.extra?.nameFR, name: it.name, rarity: it.rarity });
export const img = (it) => { const c = cardOf(it); return c != null ? cardImage(it.game, c) : ""; };
/** image en grand (aperçu au survol, fiche) : pleine définition pour Yu-Gi-Oh, la même ailleurs */
export const imgHd = (it) => { const c = cardOf(it); return c != null ? cardImage(it.game, c, true) : ""; };
export const imgTag = (it, cls = "thumb", hd = false) => { const c = cardOf(it), u = c != null ? cardImage(it.game, c, hd) : "", a = c != null ? (hd && it.game === "ygo" ? cardImage(it.game, c) : cardImageAlt(it.game, c)) : "";
  return u ? `<img class="${cls}" src="${esc(u)}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer"${a ? ` data-alt="${esc(a)}"` : ""} onerror="if(this.dataset.alt){this.src=this.dataset.alt;this.dataset.alt=''}else this.style.visibility='hidden'">` : `<span class="${cls}"></span>`; };
export const locName = (id) => S.locations.find((l) => l.id === id)?.name || "";
export { GAMES };
