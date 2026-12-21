/* SkanR — connecteur IA : bases de cartes (data/*.json du site, reconstruites chaque nuit) et règles de lecture.
   Mêmes règles que le site : core/games.js (cote), core/locations.js (emplacements dans les commentaires),
   core/collection.js (rangement des sessions), pc/listes.js (decks). Si l'une change là-bas, la changer ici. */
export const SITE = "https://skanr-tcg.github.io/";
export const JEUX: Record<string, { nom: string; fichier: string; langue: string }> = {
  ygo: { nom: "Yu-Gi-Oh", fichier: "cards.json", langue: "French" },
  pk: { nom: "Pokémon", fichier: "pokemon.json", langue: "French" },
  pj: { nom: "Pokémon JP", fichier: "pokemon_jp.json", langue: "Japanese" },
  op: { nom: "One Piece", fichier: "onepiece.json", langue: "English" },
  rb: { nom: "Riftbound", fichier: "riftbound.json", langue: "English" },
  mg: { nom: "Magic", fichier: "magic.json", langue: "French" },
  nm: { nom: "Naruto Mythos", fichier: "mythos.json", langue: "French" },
};
export type Base = { cards: any[][]; sets: string[]; prints: Record<string, any[][]>; prices: Record<string, number[]>; noms?: Map<string, number>; parCarte?: Map<number, any[]>; pass?: Map<string, number> };

/* une seule base gardée en mémoire : la fonction n'a que 256 Mo, et Magic ou Pokémon JP en prennent beaucoup */
const cache = new Map<string, { at: number; p: Promise<Base> }>();
export function charger(g: string): Promise<Base> {
  if (!JEUX[g]) return Promise.reject(new Error(`Jeu inconnu : ${g}`));
  const c = cache.get(g);
  if (c && Date.now() - c.at < 6 * 3600e3) { cache.delete(g); cache.set(g, c); return c.p; }
  cache.delete(g); cache.clear();
  const p = fetch(`${SITE}data/${JEUX[g].fichier}`).then(async (r) => {
    if (!r.ok) throw new Error(`Base ${JEUX[g].nom} indisponible, réessaie dans un instant.`);
    const D = await r.json(); return { cards: D.cards, sets: D.sets, prints: D.prints, prices: D.prices || {} } as Base;
  });
  cache.set(g, { at: Date.now(), p }); p.catch(() => cache.delete(g));
  return p;
}
export const rar = (r: string) => String(r || "").replace(/\bPLatinum\b/g, "Platinum");
export const low = (s: unknown) => String(s ?? "").trim().toLowerCase();
export const sansAccent = (s: unknown) => low(s).normalize("NFD").replace(/[\u0300-\u036f]/g, "");

/** Cote : moyenne du jour sur Cardmarket, sinon tendance ; la plus basse des versions possibles. Toutes langues et tous états. */
export function coteCm(D: Base, cm: unknown): number | null {
  const t = (Array.isArray(cm) ? cm : cm ? [cm] : []).map((i) => D.prices[i]).filter(Boolean).map((r) => r[3] ?? r[0]).filter((x) => x != null);
  return t.length ? Math.min(...t) : null;
}
export type Version = { carte: number; extension: string; rarete: string; cm: any };
export function versions(D: Base, cle: string): Version[] {
  const vu = new Set<string>(), out: Version[] = [];
  for (const e of D.prints[cle] || []) { const k = e[0] + "|" + e[2]; if (vu.has(k)) continue; vu.add(k); out.push({ carte: e[0], extension: D.sets[e[1]] || "", rarete: rar(e[2]), cm: e[3] || 0 }); }
  return out;
}
export function coteLigne(D: Base, it: any): number | null {
  if (it.cm_id) return coteCm(D, it.cm_id);
  if (it.cm) return coteCm(D, it.cm);
  const v = versions(D, it.card_key), x = v.find((y) => y.rarete === it.rarity) || v[0];
  return x ? coteCm(D, x.cm) : null;
}
/** Code imprimé (« MP24-FR001 », « mp24-001 ») → clé de la base (« MP24-001 ») ; null si inconnu. */
export function cleDe(D: Base, code: string): string | null {
  const c = code.trim().toUpperCase().replace(/\s+/g, "");
  const s = c.replace(/-(?:FR|EN|DE|IT|SP|ES|PT|JP|JA|KR|AE|[EFGISP])(?=[A-Z]{0,3}\d)/, "-");
  for (const x of [c, s]) {
    if (D.prints[x]) return x;
    const m = /^(.*-)0*(\d+)([A-Z]?)$/.exec(x); if (!m) continue;
    for (const n of [m[2].padStart(3, "0"), m[2]]) if (D.prints[m[1] + n + m[3]]) return m[1] + n + m[3];
  }
  return null;
}
export function index(D: Base) {
  if (!D.noms) {
    D.noms = new Map(); D.pass = new Map(); D.parCarte = new Map();
    D.cards.forEach((c, i) => { for (const n of [c[0], c[1]]) if (n && !D.noms!.has(low(n))) D.noms!.set(low(n), i); if (typeof c[2] === "number") D.pass!.set(String(c[2]), i); });
    for (const [k, l] of Object.entries(D.prints)) for (const x of l) { let a = D.parCarte.get(x[0]); if (!a) D.parCarte.set(x[0], a = []); a.push([k, x]); }
  }
  return D as Required<Base>;
}
export const moinsChere = (D: Base, carte: number) => { const p = (index(D).parCarte.get(carte) || []).map(([, x]: any) => coteCm(D, x[3])).filter((v: any) => v != null) as number[]; return p.length ? Math.min(...p) : null; };

/** .ydk ou liste collée (« 3 Nom », « Nom x3 ») → { main, extra, side : [[carte, n]], unknown } (format de la table lists). */
export function lireDeck(D: Base, texte: string) {
  const ix = index(D), out: any = { main: [], extra: [], side: [] }, unknown: string[] = []; let part = "main";
  const add = (c: number, n: number) => { const e = out[part].find((x: any) => x[0] === c); if (e) e[1] += n; else out[part].push([c, n]); };
  for (let l of texte.split(/\r?\n/)) {
    l = l.trim(); if (!l || l.startsWith("//")) continue;
    const t = /^(?:#|!)?\s*(main|extra|side)(?: deck)?\s*:?$/i.exec(l); if (t) { part = t[1].toLowerCase(); continue; }
    if (/^[#!]/.test(l)) continue;
    if (/^\d{5,10}$/.test(l)) { const c = ix.pass.get(String(+l)); c != null ? add(c, 1) : unknown.push(l); continue; }
    const m = /^(\d+)\s*x?\s+(.+)$/i.exec(l), f = m ? null : /^(.+?)\s+x(\d+)$/i.exec(l) || /^(.+?)\s+(\d+)$/.exec(l);
    // le nom entier d'abord : certaines cartes finissent ou commencent par un nombre
    const entier = ix.noms.get(low(l)); if (entier != null) { add(entier, 1); continue; }
    const [n, nom] = m ? [+m[1], m[2]] : f ? [+f[2], f[1]] : [1, l];
    const c = ix.noms.get(low(nom)); c != null && n > 0 && n < 100 ? add(c, n) : unknown.push(l);
  }
  return { ...out, unknown };
}

/* ---------- emplacements : choisis dans la fiche (location_id) ou écrits au début du commentaire (« CM1-40 ») ---------- */
const RE = /^\s*(classeur\s+[a-z0-9]+|[a-z]+(?:\.[a-z]+)*\d*)(?:\s*[-_./ ]\s*0*(\d{1,4})\b(?!\s*%)(?:\s*[-_./ ]\s*0*(\d{1,3})\b)?)?/i;
const COLLE = /^\s*([a-z]+(?:\.[a-z]+)*)0*(\d{1,4})\b(?:\s*[-_./ ]\s*0*(\d{1,3})\b)?/i;
export function lireCommentaire(c: string, fmt: any) {
  const m = (fmt?.sep === "" && COLLE.exec(c || "")) || RE.exec(c || ""); if (!m) return null;
  const label = m[1].replace(/\s+/g, " "); return { cle: label.toUpperCase(), label, page: m[2] ? +m[2] : null, case: m[3] ? +m[3] : null };
}
export function lecteurEmplacements(lignes: any[], locs: any[], choix: any) {
  const ids = new Map(locs.map((l) => [l.id, l])), idx = new Map<string, any>(), pages = new Map<string, Set<number>>();
  for (const l of locs) for (const k of [l.comment, l.name]) { const u = String(k || "").trim().toUpperCase(); if (u && !idx.has(u)) idx.set(u, l); }
  for (const it of lignes) { const p = lireCommentaire(it.comment, choix?.fmt); if (p?.page != null) { let s = pages.get(p.cle); if (!s) pages.set(p.cle, s = new Set()); s.add(p.page); } }
  const maj = (l: any) => (l || []).map((x: any) => String(x).toUpperCase()), on = maj(choix?.on), off = maj(choix?.off);
  return (it: any): { nom: string; id?: string; page?: number | null } | null => {
    const p = lireCommentaire(it.comment, choix?.fmt), l = ids.get(it.location_id) || (p && idx.get(p.cle));
    if (l) return { nom: l.name || l.comment, id: l.id, page: p && idx.get(p.cle) === l ? p.page : null };
    if (p && !off.includes(p.cle) && (on.includes(p.cle) || (pages.get(p.cle)?.size || 0) >= 2)) return { nom: p.label, page: p.page };
    return null;
  };
}

export const ETATS = ["MT", "NM", "EX", "GD", "LP", "PL", "PO"] as const;
/** Carte scannée (scan_sessions.items) → ligne de collection_items : même règle que fromSession (core/collection.js). */
export const depuisSession = (it: any, sid: string) => ({
  id: it.id, game: JEUX[it.game] ? it.game : "ygo", card_key: it.key || it.code || "?", code: it.code || "",
  cm_id: typeof it.cm === "number" && it.cm ? it.cm : null,
  name: (it.lang === "French" ? it.nameFR || it.nameEN : it.nameEN || it.nameFR) || "", set_name: it.set || "", rarity: it.rarity || "",
  lang: it.lang || "French", condition: (ETATS as readonly string[]).includes(it.condition) ? it.condition : null,
  first_ed: !!it.firstEd, signed: !!it.signed, foil: !!it.foil, qty: Math.max(0, +it.qty || 1),
  price: parseFloat(String(it.price || "").replace(",", ".")) || null, comment: it.comment || "", status: "collection",
  source: "session:" + sid, extra: { card: it.card ?? null, nameEN: it.nameEN || "", nameFR: it.nameFR || "", cm: Array.isArray(it.cm) ? it.cm : undefined, sealed: it.sealed || undefined },
  created_at: new Date(it.createdAt || Date.now()).toISOString(),
});
