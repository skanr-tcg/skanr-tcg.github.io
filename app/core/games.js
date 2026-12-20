/* SkanR — code partagé (site sur ordinateur d'abord ; l'appli téléphone y passera ensuite, après mesure de la vitesse de scan).
   Bases des jeux (data/*.json, reconstruites chaque nuit), versions d'un code de set, cotes du guide des prix Cardmarket, images.
   Les formats sont ceux de l'appli : voir app.js (« card data ») pour l'origine de chaque règle. */

export const GAMES = {
  ygo: { name: "Yu-Gi-Oh", cm: "YuGiOh", file: "cards.json", lang: "French" },
  rb: { name: "Riftbound", cm: "Riftbound", file: "riftbound.json", lang: "English", img: (u, hd) => `${u}?w=${hd ? 744 : 360}&fm=webp&accountingTag=RB` },   // 744 px = taille d'origine
  op: { name: "One Piece", cm: "OnePiece", file: "onepiece.json", lang: "English", img: (u) => u.replace(/^.*@don\//, "/op-don/").replace(/^.*@alt\//, "/op-alt/") },   // DON!! : app/op-don
  pk: { name: "Pokémon", cm: "Pokemon", file: "pokemon.json", lang: "French", img: (u) => `${u}/low.jpg` },
  // Pokémon JP : cartes japonaises, jeu à part (sa base, son index d'illustrations) ; images Limitless (« l: ») ou TCGdex (« t: »)
  pj: { name: "Pokémon JP", cm: "Pokemon", file: "pokemon_jp.json", lang: "Japanese", img: (u) => pjImg(u) },
  nm: { name: "Naruto Mythos", cm: "NarutoMythos", file: "mythos.json", lang: "French", img: (u) => u, offCardmarket: true },   // pas (encore) vendu sur Cardmarket
  mg: { name: "Magic", cm: "Magic", file: "magic.json", lang: "French", img: (u) => u.replace(/([0-9a-f])([0-9a-f])([0-9a-f-]{34})$/, "front/$1/$2/$1$2$3.jpg") },
};

/** Image Pokémon JP : « l:SV4a/SV4a_360 » (Limitless), « p:… » (Pokellector, extensions anciennes) ou « t:ja/SV/SV4a/360 » (TCGdex). */
export function pjImg(u) { return u.startsWith("l:") ? `https://limitlesstcg.nyc3.cdn.digitaloceanspaces.com/tpc/${u.slice(2)}_R_JP_SM.png` : u.startsWith("p:") ? `https://den-cards.pokellector.com/${u.slice(2)}.thumb.png` : u.startsWith("b:") ? `https://archives.bulbagarden.net/media/upload/${u.slice(2)}` : u.startsWith("g:") ? `https://images.pokemontcg.io/${u.slice(2)}.png` : u.startsWith("t:") ? `https://assets.tcgdex.net/${u.slice(2)}/low.jpg` : u; }

/** Le jeu se vend-il sur Cardmarket ? Sinon : pas d'identifiant Cardmarket ni de CSV à exiger (Naruto Mythos pour l'instant). */
export const onCardmarket = (g) => !GAMES[g]?.offCardmarket;

/* adresse des données et des vignettes : à côté du site une fois en ligne, sinon (en local) celles du site publié */
const ROOT = new URL("../", import.meta.url);
const ONLINE = /github\.io$/.test(location.hostname);
const IMG_BASE = ONLINE ? new URL("img/", ROOT).href : "https://skanr-tcg.github.io/img/";

/** « PLatinum Secret Rare » → « Platinum Secret Rare » (faute dans la base des cartes). */
export const fixRar = (r) => (typeof r === "string" ? r.replace(/\bPLatinum\b/g, "Platinum") : r);

const DB = {}, loading = {};
/** Charge la base d'un jeu une seule fois (promesse partagée). */
export function loadGame(g) {
  if (!GAMES[g]) return Promise.resolve(null);
  if (DB[g]) return Promise.resolve(DB[g]);
  // base lourde (Yu-Gi-Oh ~5 Mo) : une coupure ou une lecture interrompue ne doit pas laisser la page sans images ni cotes
  // jusqu'au prochain rechargement → 3 essais, puis l'échec n'est pas gardé (l'appel suivant réessaie)
  if (!loading[g]) loading[g] = (async () => {
    let err;
    for (let k = 0; k < 3; k++) {
      if (k) await new Promise((ok) => setTimeout(ok, 1500 * k));
      try {
        let r = await fetch(new URL("data/" + GAMES[g].file, ROOT)).catch(() => null);
        if (!r?.ok && !ONLINE) r = await fetch("https://skanr-tcg.github.io/data/" + GAMES[g].file).catch(() => null);   // en local sans bases
        if (!r?.ok) throw new Error(`Base ${GAMES[g].name} indisponible`);
        const D = await r.json();
        for (const l of Object.values(D.prints || {})) for (const e of l) e[2] = fixRar(e[2]);
        return (DB[g] = D);
      } catch (e) { err = e; }
    }
    throw err;
  })().catch((e) => { delete loading[g]; throw e; });
  return loading[g];
}
export const dataFor = (g) => DB[g] || null;

/** Versions connues d'un code de set (MP24-001) : carte, extension, rareté, produit(s) Cardmarket. */
export function candidatesFor(key, g = "ygo") {
  const D = DB[g], seen = new Set(), out = [];
  for (const e of D?.prints[key] || []) {
    const id = e[0] + "|" + e[2];
    if (seen.has(id)) continue; seen.add(id);
    out.push({ card: e[0], set: D.sets[e[1]], rarity: e[2], cm: e[3] || 0 });
  }
  return out;
}

/** Ligne du guide des prix : [tendance, « à partir de », moyenne 7 j, moyenne 1 j]. */
export const priceRow = (id) => { for (const D of Object.values(DB)) { const r = D?.prices?.[id]; if (r) return r; } return null; };
/** Cote affichée : moyenne du jour sur Cardmarket, sinon la tendance (même règle que l'appli). */
export const shownPrice = (row) => (row ? row[3] ?? row[0] : null);
/** Cote d'un produit ou d'une liste de produits possibles : {lo, hi} ou null. */
export function cmPrice(cm) {
  const ids = Array.isArray(cm) ? cm : cm ? [cm] : [];
  const t = ids.map((i) => shownPrice(priceRow(i))).filter((x) => x != null);
  return t.length ? { lo: Math.min(...t), hi: Math.max(...t) } : null;
}

/** Image d'une carte (index dans la base du jeu) ; chaîne vide si inconnue.
    hd = grande image (grille, fiche, classeur). Yu-Gi-Oh : vignette 112 px hébergée par SkanR, ou grande image de YGOPRODeck.
    À FAIRE plus tard : héberger nous-mêmes les grandes images Yu-Gi-Oh (YGOPRODeck demande de ne pas afficher ses images directement). */
/** Pokémon en français (lang « French ») : l'image française de TCGdex (« fr/ » au lieu de « en/ ») ; l'anglaise devient
    l'image de secours (cardImageAlt), et celle de pokemontcg.io / TCGplayer la seconde (cardImageAlt sans langue). */
const pkFr = (g, c, lang) => g === "pk" && lang === "French" && c?.[2] && c[2].startsWith("en/");
export function cardImage(g, card, hd = false, lang = "") {
  const D = DB[g], c = D?.cards?.[card], f = c?.[2];
  if (!f) return "";
  if (g === "ygo") return hd ? `https://images.ygoprodeck.com/images/cards/${f}.jpg` : IMG_BASE + f + ".webp";
  return GAMES[g].img((D.img || "") + (pkFr(g, c, lang) ? "fr/" + f.slice(3) : f), hd);
}

/** Image de secours (Naruto Mythos : version française, quand l'anglaise a disparu du site officiel) ; chaîne vide sinon. */
export function cardImageAlt(g, card, lang = "") {
  const D = DB[g], c = D?.cards?.[card];
  if (pkFr(g, c, lang)) return GAMES[g].img((D.img || "") + c[2]);   // l'image anglaise, si la française manque
  if (g === "pk" && c?.[3])   // pas d'image chez TCGdex : celle de pokemontcg.io ou de TCGplayer (même règle que l'appli)
    return c[3].startsWith("tcg:") ? `https://tcgplayer-cdn.tcgplayer.com/product/${c[3].slice(4)}_200w.jpg` : `https://images.pokemontcg.io/${c[3]}.png`;
  if (g === "pj" && c?.[3]) return pjImg(c[3]);   // Pokémon JP : l'autre image (TCGdex)
  const f = g === "nm" && c?.[5];
  return f ? GAMES[g].img((D.img || "") + f) : "";
}

/** Langue Cardmarket ↔ code court affiché. */
/** Langue AFFICHÉE d'une carte : « American » (US) pour une carte anglaise dont le commentaire / emplacement contient
    « American ». Purement visuel (tri, filtres, drapeaux) : la langue enregistrée, les CSV et les envois restent « English ». */
// commentaire / emplacement qui marque une carte américaine (majuscules indifférentes)
export const US_WORDS = /\bamerican\b|^\s*(?:us|us print|ami)\s*$/i;   // « American » n’importe où ; « US », « US Print », « Ami » seuls dans le commentaire (sinon « trust us », « un ami »…)
export const langView = (it) => it?.lang === "English" && US_WORDS.test(it.comment || "") ? "American" : it?.lang;
export const LANG_SHORT = { French: "FR", English: "EN", German: "DE", Italian: "IT", Spanish: "ES", Portuguese: "PT", Japanese: "JA", Korean: "KO", American: "US" };
