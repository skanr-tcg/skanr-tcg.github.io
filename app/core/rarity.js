/* SkanR — badges de rareté, partagés par l'appli téléphone (app.js) et le site sur ordinateur (pc/store.js).
   rarIcon(rareté, jeu) rend le badge ; ses styles sont ajoutés une fois à la page (même hauteur partout : --rb-h). */
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const CSS = `:root{--rb-h:18px}
.rari{width:var(--rb-h)!important;height:var(--rb-h)!important;flex:none;vertical-align:middle;box-sizing:border-box}
.rpb{display:inline-flex;align-items:center;justify-content:center;width:auto!important;min-width:var(--rb-h);padding:0 5px;border-radius:3px;
  color:#fff;font:800 11px/1 "Saira",-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;font-style:italic;letter-spacing:.02em;white-space:nowrap;text-shadow:0 1px 1px rgba(0,0,0,.25)}
.rpb.rpo{background:#fff;color:#252932;box-shadow:inset 0 0 0 1.3px #252932;font:800 11px/1 Arial,sans-serif;text-shadow:none;letter-spacing:0}
.rpb.rpo.inv{background:#111;color:#fff;box-shadow:inset 0 0 0 1.3px #fff}
.rpb .rpm{font-style:normal;font-size:.72em;margin-left:2px;padding-left:2px;border-left:1px solid rgba(255,255,255,.45)}
.rpb.mgc{min-width:0;padding:0;width:var(--rb-h)!important;border-radius:50%;box-shadow:inset 0 0 0 1.5px #fff;font-style:normal;font-size:10px}
.rpb.rtx{background:#3a4660;color:#dfe6f2;font:700 10px/1 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;text-shadow:none;letter-spacing:.02em}`;
if (typeof document !== "undefined" && !document.getElementById("rarity-css")) {
  const st = document.createElement("style"); st.id = "rarity-css"; st.textContent = CSS; document.head.prepend(st);
}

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
  const T = GR[g === "pj" ? "pk" : g];   // Pokémon JP : mêmes raretés
  if (!T) return null;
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
  if ((g === "pk" || g === "pj") && PKB[r]) return svgIcon(r, PKS[PKB[r]], true);
  if (g === "rb" && RBG[r]) return svgIcon(r, RBG[r]);
  if (g === "op") { const t = opBadge(r); if (t) return `<span class="rari rpb rpo${t === "TR" ? " inv" : ""}" role="img" aria-label="${esc(r)}" title="${esc(r)}">${t}</span>`; }
  const k = mg ? "mg:" + mg : g && g !== "ygo" ? "" : RAR_KEY[r] ? RAR_KEY[r] : /Parallel Rare/.test(r) ? "Parallel Rare" : r, d = RB[k] || (g && gameBadge(r, g));
  if (!d) return `<span class="rari rpb rtx" role="img" aria-label="${esc(r)}" title="${esc(r)}">${esc(rarShort(r))}</span>`;
  const [t, c, c2, bd, m] = d, bg = c2 ? `linear-gradient(135deg,${c} 50%,${c2} 50%)` : c;
  return `<span class="rari rpb${mg ? " mgc" : ""}" role="img" aria-label="${esc(r)}" title="${esc(r)}" style="background:${bg}${bd ? `;box-shadow:inset 0 0 0 1.5px ${bd}` : ""}">${t}${m ? `<i class="rpm">${m}</i>` : ""}</span>`; };
/* rareté sans icône Cardmarket (Magic, Pokémon, One Piece…) : initiales, le nom complet au survol */
const rarShort = (r) => /^[A-Z0-9]{1,4}$/.test(r) ? r : r.split(/[\s-]+/).filter(Boolean).map((w) => w[0].toUpperCase()).join("").slice(0, 3);
