/* SkanR — connecteur IA : les outils proposés à l'IA. Toutes les lectures et écritures passent par le jeton de l'utilisateur :
   les règles de la base (supabase/schema-ia.sql) décident, ce fichier ne fait que les rendre pratiques.
   Écritures sur la collection en deux temps : 1er appel = aperçu + code de confirmation, rien n'est changé ;
   2e appel avec ce code = appliqué, si les cartes n'ont pas bougé entre-temps. Tout est noté dans l'historique (annulable). */
import { z } from "npm:zod@^4.3.6";
import { AIDE } from "./aide.ts";
import { type Base, charger, cleDe, coteCm, coteLigne, depuisSession, ETATS, index, JEUX, lecteurEmplacements, lireDeck, low, moinsChere, rar, sansAccent, SITE, versions } from "./base.ts";

export type Ctx = { sb: any; uid: string; client: string; nomIA: string; mode: "lecture" | "modif"; choix: any; secret: string };
type Outil = { nom: string; titre: [string, string]; desc: string; entree: any; ecrit?: boolean; direct?: boolean; faire: (c: Ctx, a: any) => Promise<unknown> };

const PC = SITE + "pc/";
const r2 = (n: number) => Math.round(n * 100) / 100;
const somme = <T>(l: T[], f: (x: T) => number) => l.reduce((s, x) => s + f(x), 0);
const ok = (r: any) => { if (r.error) throw new Error(traduire(r.error)); return r.data; };
const traduire = (e: any) => /row-level security/i.test(e.message || "") ? "Refusé : cet accès est en lecture seule." : /game_check/.test(e.message || "") ? "Ce jeu n'est pas encore accepté par la collection en ligne." : `Base SkanR : ${e.message || e}`;

/* ---------- lecture de la collection ---------- */
const COLS = "id,game,card_key,code,cm_id,name,set_name,rarity,lang,condition,first_ed,signed,foil,qty,price,buy_price,status,location_id,comment,tags,source,sold_price,sold_at,created_at,updated_at,nameEN:extra->>nameEN,nameFR:extra->>nameFR,cm:extra->cm,sold_on:extra->>sold_on";
/* copie gardée 60 s dans cette instance (une conversation enchaîne les questions) ; vidée à chaque écriture */
const memo = new Map<string, { at: number; l: any[] }>();
const oublier = (c: Ctx) => memo.delete(c.uid + c.client);
async function lignes(c: Ctx): Promise<any[]> {
  const k = c.uid + c.client, m = memo.get(k);
  if (m && Date.now() - m.at < 60e3) return m.l;
  const q = (o?: any) => c.sb.from("collection_items").select(o ? "id" : COLS, o).eq("deleted", false);
  const t = await q({ count: "exact", head: true }); if (t.error) throw new Error(traduire(t.error));
  const n = Math.ceil((t.count || 0) / 1000), l: any[] = [];
  for (let i = 0; i < n; i += 4) for (const r of await Promise.all(Array.from({ length: Math.min(4, n - i) }, (_, j) => q().order("id").range((i + j) * 1000, (i + j) * 1000 + 999)))) l.push(...ok(r));
  memo.clear(); memo.set(k, { at: Date.now(), l });
  return l;
}
const emplacements = async (c: Ctx) => ok(await c.sb.from("locations").select("id,name,kind,comment,position").eq("deleted", false).order("position")) as any[];
const STATUTS = ["collection", "avendre", "cm", "ebay", "vinted", "vendu"] as const;
const nom = (it: any) => (it.lang === "French" ? it.nameFR || it.nameEN : it.nameEN || it.nameFR) || it.name || it.card_key;
const montrer = (it: any, cote: number | null, ou: any) => ({
  id: it.id, nom: nom(it), ...(it.nameEN && it.nameEN !== nom(it) ? { nom_anglais: it.nameEN } : {}), jeu: it.game, code: it.code || it.card_key, extension: it.set_name || undefined, rarete: it.rarity || undefined,
  langue: it.lang, etat: it.condition || "non choisi", quantite: it.qty, statut: it.status, mon_prix: it.price ?? undefined, cote: cote ?? undefined, prix_achat: it.buy_price ?? undefined,
  ...(it.first_ed ? { premiere_edition: true } : {}), ...(it.foil ? { foil: true } : {}), ...(it.signed ? { signee: true } : {}),
  emplacement: ou ? ou.nom + (ou.page != null ? `, page ${ou.page}` : "") : undefined, commentaire: it.comment || undefined, tags: it.tags?.length ? it.tags : undefined,
  ...(it.status === "vendu" ? { vendue_a: it.sold_price ?? undefined, vendue_le: it.sold_at?.slice(0, 10), plateforme: it.sold_on || undefined } : {}),
});
/** cote de chaque ligne, un jeu après l'autre (mémoire limitée) ; gardée avec la ligne tant que celle-ci est en mémoire */
const DEJA = new WeakMap<object, number | null>();
async function cotes(l: any[]) {
  const m = new Map<string, number | null>(), manque: string[] = [], afaire = new Map<string, any[]>();
  for (const i of l) if (DEJA.has(i)) m.set(i.id, DEJA.get(i)!); else if (JEUX[i.game]) { const x = afaire.get(i.game); x ? x.push(i) : afaire.set(i.game, [i]); }
  for (const [g, x] of afaire) {
    try { const D = await charger(g); for (const i of x) { const k = coteLigne(D, i); DEJA.set(i, k); m.set(i.id, k); } } catch { manque.push(JEUX[g].nom); }
  }
  return { m, note: manque.length ? `Cotes indisponibles pour l'instant : ${manque.join(", ")}.` : undefined };
}
const COTE = "Cote = prix Cardmarket du jour, toutes langues et tous états confondus : ce n'est pas le prix exact d'une carte française ou abîmée.";

/* ---------- aperçu puis confirmation ---------- */
const stable = (o: any): string => JSON.stringify(o, (_, v) => v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a < b ? -1 : 1)) : v);
async function signer(c: Ctx, t: string) {
  const e = new TextEncoder(), k = await crypto.subtle.importKey("raw", e.encode(c.secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return [...new Uint8Array(await crypto.subtle.sign("HMAC", k, e.encode(t)))].slice(0, 8).map((x) => x.toString(16).padStart(2, "0")).join("");
}
/** faire(code) reçoit le code : il sert d'identifiant aux lignes créées, un même code appliqué deux fois n'ajoute rien de plus. */
async function deuxTemps(c: Ctx, outil: string, a: any, etat: unknown, apercu: unknown, faire: (code: string) => Promise<unknown>) {
  const { confirmation, ...args } = a, sceau = (n: string) => signer(c, stable([c.uid, c.client, outil, args, etat, n]));
  if (!confirmation) {
    const n = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    return { rien_change_pour_l_instant: true, apercu, confirmation: `${n}-${await sceau(n)}`, a_faire: "Montre cet aperçu à l'utilisateur et demande-lui son accord. S'il accepte, rappelle le même outil avec les mêmes paramètres et ce code « confirmation » (valable 30 minutes)." };
  }
  const [n, s] = String(confirmation).split("-"), age = Date.now() - parseInt(n.slice(0, -4), 36);
  if (!s || s !== await sceau(n) || !(age >= 0 && age < 30 * 60e3)) throw new Error("Confirmation refusée : code expiré, paramètres différents de l'aperçu, ou cartes modifiées entre-temps. Rien n'a été changé. Refais un aperçu (sans « confirmation »).");
  const r = await faire(confirmation); oublier(c); return r;
}
const confirmation = z.string().max(60).optional().describe("Code rendu par l'aperçu. À ne donner qu'après l'accord de l'utilisateur. Absent : aperçu seulement, rien n'est changé.");
async function noter(c: Ctx, code: string, label: string, ops: any[]) {
  const r = await c.sb.from("historique").upsert({ id: "ia" + code, at: new Date().toISOString(), source: "ia", label: `${c.nomIA} (IA) : ${label}`.slice(0, 300), ops }, { onConflict: "id", ignoreDuplicates: true });
  return r.error ? "Fait, mais pas noté dans l'historique : pas d'annulation en un clic." : `Fait. Annulable dans l'historique : ${PC}#historique`;
}
const maj = async (c: Ctx, ch: any, ids: string[]) => { let n = 0; for (let i = 0; i < ids.length; i += 200) n += ok(await c.sb.from("collection_items").update({ ...ch, updated_at: new Date().toISOString() }).in("id", ids.slice(i, i + 200)).select("id")).length; return n; };
async function parIds(c: Ctx, ids: string[]) {
  const l: any[] = [], u = [...new Set(ids)];
  for (let i = 0; i < u.length; i += 200) l.push(...ok(await c.sb.from("collection_items").select("*").eq("deleted", false).in("id", u.slice(i, i + 200)).order("id")));
  const vus = new Set(l.map((x) => x.id)), absents = u.filter((x) => !vus.has(x));
  if (absents.length) throw new Error(`Cartes introuvables dans la collection : ${absents.slice(0, 5).join(", ")}. Utilise les « id » rendus par chercher_collection.`);
  return l;
}
const etatDe = (l: any[]) => l.map((i) => [i.id, i.updated_at]);
const plat = (i: any) => ({ ...i, nameEN: i.extra?.nameEN, nameFR: i.extra?.nameFR, cm: i.extra?.cm, sold_on: i.extra?.sold_on });
async function trouverEmplacement(c: Ctx, t: string) {
  const l = await emplacements(c), u = low(t), x = l.find((e) => e.id === t) || l.find((e) => low(e.name) === u || low(e.comment) === u);
  if (!x) throw new Error(`Emplacement « ${t} » inconnu. Existants : ${l.map((e) => e.name).join(", ") || "aucun"}. creer_emplacement peut l'ajouter.`);
  return x;
}

/* ---------- paramètres communs ---------- */
const jeu = z.enum(Object.keys(JEUX) as [string, ...string[]]).describe("ygo Yu-Gi-Oh, pk Pokémon, pj Pokémon japonais, op One Piece, rb Riftbound, mg Magic, nm Naruto Mythos");
const etat = z.enum(ETATS).describe("MT Mint, NM Near Mint, EX Excellent, GD Good, LP Light Played, PL Played, PO Poor");
const langue = z.enum(["French", "English", "German", "Italian", "Spanish", "Portuguese", "Japanese", "Korean"]);
const prix = z.number().min(0).max(99999999);
const ids = z.array(z.string().min(1).max(80)).min(1).max(200).describe("Les « id » rendus par chercher_collection");
const jour = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).describe("AAAA-MM-JJ");

const filtres = {
  texte: z.string().max(120).optional().describe("Nom (français ou anglais), code, extension ou commentaire ; tous les mots doivent y être"),
  jeu: jeu.optional(), statut: z.array(z.enum(STATUTS)).optional().describe("Par défaut : tout sauf « vendu »"),
  langue: langue.optional(), etat: z.array(etat).optional(), rarete: z.string().max(60).optional(), code_extension: z.string().max(20).optional().describe("Ex. MP24"),
  emplacement: z.string().max(80).optional().describe("Nom ou code d'un emplacement"), prix_min: prix.optional().describe("Sur mon prix, sinon la cote"), prix_max: prix.optional(),
  sans: z.array(z.enum(["emplacement", "prix", "etat", "identifiant_cardmarket", "prix_achat"])).optional().describe("Cartes auxquelles il manque ces informations"),
  foil: z.boolean().optional(), premiere_edition: z.boolean().optional(), ajoutee_depuis: jour.optional(),
};
async function filtrer(c: Ctx, a: any) {
  const [tout, locs] = await Promise.all([lignes(c), emplacements(c)]), ou = lecteurEmplacements(tout, locs, c.choix), mots = sansAccent(a.texte).split(/\s+/).filter(Boolean), st = a.statut?.length ? a.statut : STATUTS.filter((s) => s !== "vendu");
  const dans = (it: any) => { const e = ou(it), u = low(a.emplacement); if (!e) return false; if (low(e.nom) === u) return true; const l = locs.find((x) => x.id === e.id); return !!l && (low(l.comment) === u || l.id === a.emplacement); };
  let l = tout.filter((i) => st.includes(i.status) && (!a.jeu || i.game === a.jeu) && (!a.langue || i.lang === a.langue) && (!a.etat?.length || a.etat.includes(i.condition)) && (!a.rarete || low(i.rarity).includes(low(a.rarete)))
    && (!a.code_extension || low(i.card_key).startsWith(low(a.code_extension) + "-")) && (a.foil == null || i.foil === a.foil) && (a.premiere_edition == null || i.first_ed === a.premiere_edition) && (!a.ajoutee_depuis || i.created_at >= a.ajoutee_depuis)
    && (!mots.length || (() => { const t = sansAccent([i.name, i.nameEN, i.nameFR, i.code, i.card_key, i.set_name, i.comment].join(" ")); return mots.every((m) => t.includes(m)); })()) && (!a.emplacement || dans(i)));
  for (const s of a.sans || []) l = l.filter((i) => s === "emplacement" ? !ou(i) : s === "prix" ? i.price == null : s === "etat" ? !i.condition : s === "prix_achat" ? i.buy_price == null : i.game !== "nm" && !i.cm_id && !(Array.isArray(i.cm) && i.cm.length === 1));
  const { m, note } = await cotes(l);
  if (a.prix_min != null || a.prix_max != null) l = l.filter((i) => { const p = i.price ?? m.get(i.id); return p != null && p >= (a.prix_min ?? 0) && p <= (a.prix_max ?? Infinity); });
  return { l, m, ou, note };
}

/* ---------- outils ---------- */
export const OUTILS: Outil[] = [
  { nom: "aide_skanr", titre: ["Mode d'emploi de SkanR", "SkanR how-to guide"], desc: "Mode d'emploi officiel de SkanR, avec le lien de la bonne page. À lire AVANT d'expliquer comment faire quelque chose dans SkanR : n'invente ni menu ni bouton.",
    entree: { theme: z.enum(Object.keys(AIDE) as [string, ...string[]]) }, faire: async (_, a) => AIDE[a.theme] },

  { nom: "resume_collection", titre: ["Résumé de la collection", "Collection summary"], desc: "Vue d'ensemble : nombre de cartes et valeur par jeu et par statut, cartes les plus chères, et ce qui reste à compléter (états, prix, emplacements). Bon point de départ.",
    entree: { jeu: jeu.optional() }, faire: async (c, a) => {
      const { l, m, ou, note } = await filtrer(c, { jeu: a.jeu }), v = (i: any) => (m.get(i.id) || 0) * i.qty;
      const par = (k: string) => Object.fromEntries([...new Set(l.map((i) => i[k]))].map((x) => { const s = l.filter((i) => i[k] === x); return [k === "game" ? JEUX[x]?.nom || x : x, { cartes: somme(s, (i) => i.qty), valeur_cote: r2(somme(s, v)) }]; }));
      return { cartes: somme(l, (i) => i.qty), lignes: l.length, valeur_cote: r2(somme(l, v)), total_mes_prix: r2(somme(l, (i) => (i.price || 0) * i.qty)), par_jeu: par("game"), par_statut: par("status"), par_langue: par("lang"),
        a_completer: { sans_etat: l.filter((i) => !i.condition).length, sans_mon_prix: l.filter((i) => i.price == null).length, sans_emplacement: l.filter((i) => !ou(i)).length, sans_identifiant_cardmarket: l.filter((i) => i.game !== "nm" && !i.cm_id && !(Array.isArray(i.cm) && i.cm.length === 1)).length },
        plus_cheres: [...l].sort((x, y) => (m.get(y.id) || 0) - (m.get(x.id) || 0)).slice(0, 10).map((i) => montrer(i, m.get(i.id) ?? null, ou(i))), hors: "Cartes vendues non comptées.", cote: COTE, note, lien: PC + "#collection" };
    } },

  { nom: "chercher_collection", titre: ["Chercher dans la collection", "Search the collection"], desc: "Cherche les cartes que l'utilisateur possède, avec filtres. Rend les « id » demandés par les outils qui modifient. Donne aussi le total de tout ce qui correspond, même au-delà de la page affichée.",
    entree: { ...filtres, tri: z.enum(["cote", "mon_prix", "nom", "ajout_recent", "quantite", "code"]).default("cote"), limite: z.number().int().min(1).max(200).default(30), debut: z.number().int().min(0).default(0).describe("Pour la page suivante") },
    faire: async (c, a) => {
      const { l, m, ou, note } = await filtrer(c, a), num = new Intl.Collator("fr", { numeric: true }).compare;
      const t: Record<string, (x: any, y: any) => number> = { cote: (x, y) => (m.get(y.id) ?? -1) - (m.get(x.id) ?? -1), mon_prix: (x, y) => (y.price ?? -1) - (x.price ?? -1), nom: (x, y) => num(nom(x), nom(y)), ajout_recent: (x, y) => y.created_at.localeCompare(x.created_at), quantite: (x, y) => y.qty - x.qty, code: (x, y) => num(x.card_key, y.card_key) };
      l.sort((x, y) => t[a.tri](x, y) || (x.id < y.id ? -1 : 1));
      const p = l.slice(a.debut, a.debut + a.limite);
      return { total: { lignes: l.length, cartes: somme(l, (i) => i.qty), valeur_cote: r2(somme(l, (i) => (m.get(i.id) || 0) * i.qty)), total_mes_prix: r2(somme(l, (i) => (i.price || 0) * i.qty)) }, affichees: `${p.length ? a.debut + 1 : 0} à ${a.debut + p.length}`, cartes: p.map((i) => montrer(i, m.get(i.id) ?? null, ou(i))), suite: a.debut + p.length < l.length ? { debut: a.debut + p.length } : undefined, cote: COTE, note };
    } },

  { nom: "doublons", titre: ["Doublons", "Duplicates"], desc: "Cartes possédées en trop, à vendre ou échanger. « version » compare la même version (code, rareté, langue, état) ; « carte » réunit toutes les versions du même nom.",
    entree: { jeu: jeu.optional(), garder: z.number().int().min(0).max(100).default(1).describe("Exemplaires à garder (3 pour un joueur)"), comparer: z.enum(["version", "carte"]).default("version"), valeur_min: prix.default(0), limite: z.number().int().min(1).max(100).default(30) },
    faire: async (c, a) => {
      const { l, m, ou, note } = await filtrer(c, { jeu: a.jeu }), g = new Map<string, any[]>();
      for (const i of l) { const k = a.comparer === "carte" ? i.game + "|" + low(i.nameEN || i.name || i.card_key) : [i.game, i.card_key, i.rarity, i.lang, i.condition, i.first_ed, i.foil, i.signed].join("|"); g.set(k, [...(g.get(k) || []), i]); }
      const d = [...g.values()].map((s) => { const n = somme(s, (i) => i.qty), prixs = s.flatMap((i) => Array(Math.min(i.qty, 500)).fill(m.get(i.id) || 0)).sort((x: number, y: number) => y - x); return { s, n, trop: n - a.garder, val: r2(somme(prixs.slice(a.garder), (x: number) => x)) }; }).filter((x) => x.trop > 0 && x.val >= a.valeur_min).sort((x, y) => y.val - x.val);
      return { cartes_en_trop: somme(d, (x) => x.trop), valeur_cote_en_trop: r2(somme(d, (x) => x.val)), groupes_trouves: d.length, groupes: d.slice(0, a.limite).map((x) => ({ nom: nom(x.s[0]), possedees: x.n, en_trop: x.trop, valeur_en_trop: x.val, exemplaires: x.s.slice(0, 12).map((i) => montrer(i, m.get(i.id) ?? null, ou(i))) })), regle: "Les exemplaires les plus chers sont gardés.", cote: COTE, note };
    } },

  { nom: "chercher_carte", titre: ["Chercher une carte dans la base", "Look up a card"], desc: "Cherche dans la base de toutes les cartes existantes (pas la collection) : codes, extensions, raretés et cote de chaque version. À utiliser avant d'ajouter une carte dont le code ou la rareté n'est pas sûr.",
    entree: { jeu, texte: z.string().min(2).max(120).describe("Nom français ou anglais, ou code (MP24-FR001)"), limite: z.number().int().min(1).max(60).default(25) },
    faire: async (_, a) => {
      const D = await charger(a.jeu), k = cleDe(D, a.texte), out: any[] = [];
      const pousser = (cle: string, x: any) => out.push({ code: cle, nom: D.cards[x[0]]?.[1] || D.cards[x[0]]?.[0], nom_anglais: D.cards[x[0]]?.[0], extension: D.sets[x[1]], rarete: rar(x[2]), cote: coteCm(D, x[3]) ?? undefined });
      if (k) for (const x of D.prints[k]) pousser(k, x);
      else {
        const mots = sansAccent(a.texte).split(/\s+/), t = sansAccent(a.texte), bon = new Map<number, number>();
        D.cards.forEach((x, i) => { const n = [sansAccent(x[0]), sansAccent(x[1])]; if (n.some((y) => mots.every((w) => y.includes(w)))) bon.set(i, n.includes(t) ? 0 : 1); });
        for (const [i] of [...bon].sort((x, y) => x[1] - y[1]).slice(0, 80)) for (const [cle, x] of (index(D).parCarte.get(i) || []) as any) pousser(cle, x);
      }
      return { trouvees: out.length, versions: out.slice(0, a.limite), cote: COTE };
    } },

  { nom: "lister_emplacements", titre: ["Emplacements", "Storage locations"], desc: "Boîtes, classeurs et racks, avec le nombre de cartes et la valeur de chacun.", entree: {}, faire: async (c) => {
      const locs = await emplacements(c), { l, m, ou } = await filtrer(c, {}), g = new Map<string, any>(locs.map((x) => [x.name || x.comment, { nom: x.name, type: x.kind, code: x.comment || undefined, cartes: 0, valeur_cote: 0 }])); let sans = 0;
      for (const i of l) { const e = ou(i); if (!e) { sans += i.qty; continue; } let x = g.get(e.nom); if (!x) g.set(e.nom, x = { nom: e.nom, type: "repéré dans les commentaires, pas encore créé", cartes: 0, valeur_cote: 0 }); x.cartes += i.qty; x.valeur_cote = r2(x.valeur_cote + (m.get(i.id) || 0) * i.qty); }
      return { emplacements: [...g.values()], cartes_sans_emplacement: sans, lien: PC + "#reglages/rangement" };
    } },

  { nom: "lister_sessions", titre: ["Sessions de scan", "Scan sessions"], desc: "Sessions scannées avec le téléphone, et si elles sont déjà rangées dans la collection. Avec « id » : les cartes de cette session.",
    entree: { id: z.string().max(80).optional(), a_ranger_seulement: z.boolean().default(false) }, faire: async (c, a) => {
      const faites = new Set((await lignes(c)).map((i) => i.source || "").filter((s) => s.startsWith("session:")).map((s) => s.slice(8)));
      if (a.id) { const s = ok(await c.sb.from("scan_sessions").select("id,name,updated_at,items").eq("deleted", false).eq("id", a.id).maybeSingle()); if (!s) throw new Error("Session introuvable.");
        const t = (s.items || []).filter((i: any) => i?.id && (i.key || i.code)).map((i: any) => depuisSession(i, s.id)); return { nom: s.name, rangee: faites.has(s.id), cartes: t.length, detail: t.slice(0, 200).map((i: any) => ({ nom: i.name, code: i.code || i.card_key, jeu: i.game, rarete: i.rarity, langue: i.lang, etat: i.condition || "non choisi", quantite: i.qty, prix: i.price ?? undefined })) }; }
      const l = ok(await c.sb.from("scan_sessions").select("id,name,created_at,updated_at").eq("deleted", false).not("id", "like", "sale-%").order("updated_at", { ascending: false }).limit(200));
      return { sessions: l.map((s: any) => ({ id: s.id, nom: s.name, le: s.created_at?.slice(0, 10), rangee: faites.has(s.id) })).filter((s: any) => !a.a_ranger_seulement || !s.rangee), lien: PC + "#sessions" };
    } },

  { nom: "bilan_ventes", titre: ["Bilan des ventes notées", "Recorded sales"], desc: "Chiffre d'affaires, marge, plateformes et meilleures ventes des cartes marquées « vendue » dans SkanR.",
    entree: { debut: jour.optional(), fin: jour.optional().describe("Jour inclus"), jeu: jeu.optional() }, faire: async (c, a) => {
      const le = (i: any) => (i.sold_at || i.updated_at).slice(0, 10), l = (await lignes(c)).filter((i) => i.status === "vendu" && (!a.jeu || i.game === a.jeu) && (!a.debut || le(i) >= a.debut) && (!a.fin || le(i) <= a.fin)), ca = (s: any[]) => r2(somme(s, (i) => (i.sold_price || 0) * i.qty));
      const par = (f: (i: any) => string) => Object.fromEntries([...new Set(l.map(f))].sort().map((k) => { const s = l.filter((i) => f(i) === k); return [k, { cartes: somme(s, (i) => i.qty), total: ca(s) }]; })), marge = l.filter((i) => i.sold_price != null && i.buy_price != null);
      return { cartes_vendues: somme(l, (i) => i.qty), chiffre_affaires: ca(l), marge_connue: marge.length ? { montant: r2(somme(marge, (i) => (i.sold_price - i.buy_price) * i.qty)), sur_lignes: marge.length } : "aucun prix d'achat noté", sans_prix_de_vente: l.filter((i) => i.sold_price == null).length, par_plateforme: par((i) => ({ cm: "Cardmarket", ebay: "eBay", vinted: "Vinted" } as any)[i.sold_on] || "autre"), par_mois: par((i) => le(i).slice(0, 7)),
        meilleures: [...l].sort((x, y) => (y.sold_price || 0) - (x.sold_price || 0)).slice(0, 10).map((i) => montrer(i, null, null)), attention: "Prix des cartes seuls : ni frais, ni port, ni commissions. Les commandes Cardmarket absentes de la collection ne sont pas comptées ; le bilan complet est sur le site.", lien: PC + "#ventes/bilan" };
    } },

  { nom: "analyser_deck", titre: ["Analyser un deck", "Check a deck"], desc: "Compare un deck avec la collection : cartes déjà possédées, manquantes, et coût pour le compléter (version la moins chère). Texte = une carte par ligne (« 3 Nom »), sections main / extra / side, ou contenu d'un fichier .ydk. Ou « id » d'un deck enregistré (lister_listes).",
    entree: { jeu: jeu.default("ygo"), texte: z.string().max(20000).optional(), id: z.string().max(80).optional() }, faire: async (c, a) => {
      let g = a.jeu, d: any, titre: string | undefined;
      if (a.id) { const s = ok(await c.sb.from("lists").select("name,game,kind,data").eq("deleted", false).eq("id", a.id).maybeSingle()); if (!s || s.kind !== "deck") throw new Error("Deck introuvable."); g = s.game; d = s.data; titre = s.name; }
      const D = await charger(g); if (!d) { if (!a.texte) throw new Error("Donne le texte du deck ou l'id d'un deck enregistré."); d = lireDeck(D, a.texte); }
      const ix = index(D), ai = new Map<number, number>(); for (const i of await lignes(c)) if (i.game === g && i.status !== "vendu") { const k = ix.noms.get(low(i.nameEN || i.name)); if (k != null) ai.set(k, (ai.get(k) || 0) + i.qty); }
      const besoin = new Map<number, number>(); for (const p of ["main", "extra", "side"]) for (const [k, n] of d[p] || []) besoin.set(k, (besoin.get(k) || 0) + n);
      const t = [...besoin].map(([k, n]) => { const h = ai.get(k) || 0, manque = Math.max(0, n - h), p = manque ? moinsChere(D, k) : null; return { nom: D.cards[k]?.[1] || D.cards[k]?.[0], nom_anglais: D.cards[k]?.[0], demandees: n, possedees: h, manque, ...(manque ? { cote_unitaire: p ?? "inconnue", cout: p != null ? r2(p * manque) : undefined } : {}) }; }), mq = t.filter((x) => x.manque);
      return { nom: titre, cartes: somme(t, (x) => x.demandees), deja_possedees: somme(t, (x) => x.demandees - x.manque), manquantes: somme(mq, (x) => x.manque), cout_pour_completer: r2(somme(mq, (x) => x.cout || 0)), a_acheter: mq, deja_la: t.filter((x) => !x.manque).map((x) => `${x.demandees} ${x.nom}`), lignes_non_reconnues: d.unknown?.length ? d.unknown : undefined, cote: COTE };
    } },

  { nom: "progression_extension", titre: ["Compléter une extension", "Set completion"], desc: "Avancement d'une extension : cartes possédées, manquantes et leur coût. Sans extension connue, « texte » cherche son code.",
    entree: { jeu, code_extension: z.string().max(20).optional().describe("Ex. MP24"), texte: z.string().max(80).optional(), par_version: z.boolean().default(false).describe("Compter chaque rareté séparément"), limite: z.number().int().min(1).max(300).default(100) }, faire: async (c, a) => {
      const D = await charger(a.jeu), pre = (k: string) => k.slice(0, k.lastIndexOf("-"));
      if (!a.code_extension) { const t = sansAccent(a.texte); if (!t) throw new Error("Donne un code d'extension ou un texte à chercher."); const s = new Map<string, any>(); for (const [k, x] of Object.entries(D.prints)) { const p = pre(k), n = D.sets[x[0][1]] || p; if (p && (low(p) === t || sansAccent(n).includes(t))) s.set(p, { code_extension: p, nom: n, cartes: (s.get(p)?.cartes || 0) + 1 }); } return { extensions: [...s.values()].slice(0, 40) }; }
      const p = a.code_extension.toUpperCase(), cles = Object.keys(D.prints).filter((k) => pre(k) === p); if (!cles.length) throw new Error(`Extension ${p} inconnue. Cherche son code avec « texte ».`);
      const ai = new Map<string, number>(); for (const i of await lignes(c)) if (i.game === a.jeu && i.status !== "vendu") { const k = a.par_version ? i.card_key + "|" + i.rarity : i.card_key; ai.set(k, (ai.get(k) || 0) + i.qty); }
      const t = cles.sort(new Intl.Collator("fr", { numeric: true }).compare).flatMap((k) => { const v = versions(D, k), n = (x: any) => D.cards[x.carte]?.[1] || D.cards[x.carte]?.[0]; return a.par_version ? v.map((x) => ({ code: k, nom: n(x), rarete: x.rarete, n: ai.get(k + "|" + x.rarete) || 0, cote: coteCm(D, x.cm) })) : [{ code: k, nom: n(v[0]), rarete: v.map((x) => x.rarete).join(" / "), n: ai.get(k) || 0, cote: coteCm(D, v.flatMap((x) => [].concat(x.cm || []))) }]; }), mq = t.filter((x) => !x.n);
      return { extension: D.sets[D.prints[cles[0]][0][1]], possedees: t.length - mq.length, total: t.length, cout_des_manquantes: r2(somme(mq, (x) => x.cote || 0)), manquantes: mq.slice(0, a.limite).map(({ n: _n, ...x }) => x), manquantes_non_affichees: Math.max(0, mq.length - a.limite) || undefined, cote: COTE };
    } },

  { nom: "lister_listes", titre: ["Mes listes et decks", "My lists and decks"], desc: "Decks et extensions à compléter enregistrés dans SkanR.", entree: {}, faire: async (c) => ({ listes: ok(await c.sb.from("lists").select("id,kind,name,game,prefix:data->>prefix,updated_at").eq("deleted", false).order("position")).map((l: any) => ({ id: l.id, type: l.kind === "set" ? "extension" : l.kind, nom: l.name, jeu: l.game, code_extension: l.prefix || undefined })), lien: PC + "#listes" }) },

  { nom: "historique_actions", titre: ["Historique", "History"], desc: "Dernières actions sur la collection (site, appli et IA), avec l'« id » à donner à annuler_action.", entree: { limite: z.number().int().min(1).max(100).default(20) },
    faire: async (c, a) => ({ actions: ok(await c.sb.from("historique").select("id,at,source,label,ops,annule_at").order("at", { ascending: false }).limit(a.limite)).map((e: any) => ({ id: e.id, le: e.at, depuis: e.source, action: e.label, lignes: somme(e.ops || [], (o: any) => o.ids?.length || 0), deja_annulee: !!e.annule_at })), lien: PC + "#historique" }) },

  /* ----- écritures ----- */
  { nom: "ajouter_cartes", ecrit: true, titre: ["Ajouter des cartes", "Add cards"], desc: "Ajoute des cartes à la collection. Rend d'abord un aperçu. Si une carte a plusieurs raretés, la demander à l'utilisateur. Ne devine jamais l'état ni la langue : demande-les, une fois pour tout le lot si c'est pareil.",
    entree: { cartes: z.array(z.object({ jeu, code: z.string().min(2).max(40).describe("Code imprimé, ex. MP24-FR001"), rarete: z.string().max(80).optional(), langue: langue.optional(), etat: etat.optional(), quantite: z.number().int().min(1).max(9999).default(1), prix: prix.optional().describe("Prix de vente"), prix_achat: prix.optional(), statut: z.enum(["collection", "avendre"]).default("collection"), emplacement: z.string().max(80).optional(), commentaire: z.string().max(200).default(""), foil: z.boolean().default(false), premiere_edition: z.boolean().default(false), signee: z.boolean().default(false) })).min(1).max(100), confirmation },
    faire: async (c, a) => {
      const rows: any[] = [], soucis: any[] = [], locs = new Map<string, any>();
      for (const e of new Set<string>(a.cartes.map((x: any) => x.emplacement).filter(Boolean))) locs.set(e, await trouverEmplacement(c, e));
      for (const [n, x] of [...a.cartes.entries()].sort((p: any, q: any) => p[1].jeu < q[1].jeu ? -1 : 1) as [number, any][]) {
        const D = await charger(x.jeu), k = cleDe(D, x.code); if (!k) { soucis.push({ ligne: n + 1, code: x.code, probleme: "code inconnu, cherche-le avec chercher_carte" }); continue; }
        const v = versions(D, k), exact = v.filter((y) => low(y.rarete) === low(x.rarete)), choix = x.rarete ? (exact.length ? exact : v.filter((y) => low(y.rarete).includes(low(x.rarete)))) : v;
        if (choix.length !== 1) { soucis.push({ ligne: n + 1, code: k, probleme: choix.length ? "plusieurs versions : précise la rareté" : "rareté inconnue pour ce code", raretes: v.map((y) => ({ nom: D.cards[y.carte]?.[1] || D.cards[y.carte]?.[0], rarete: y.rarete, cote: coteCm(D, y.cm) })) }); continue; }
        const y = choix[0], carte = D.cards[y.carte], lang = x.langue || JEUX[x.jeu].langue, liste = Array.isArray(y.cm);
        rows.push({ n, game: x.jeu, card_key: k, code: x.code.trim().toUpperCase() === k ? "" : x.code.trim().toUpperCase(), cm_id: liste ? (y.cm.length === 1 ? y.cm[0] : null) : y.cm || null, name: (lang === "French" ? carte[1] || carte[0] : carte[0] || carte[1]) || "", set_name: y.extension, rarity: y.rarete, lang, condition: x.etat || null,
          first_ed: x.premiere_edition, signed: x.signee, foil: x.foil, qty: x.quantite, price: x.prix ?? null, buy_price: x.prix_achat ?? null, status: x.statut, location_id: x.emplacement ? locs.get(x.emplacement).id : null, comment: x.commentaire, source: "ia", extra: { card: y.carte, nameEN: carte[0] || "", nameFR: carte[1] || "", cm: liste && y.cm.length > 1 ? y.cm : undefined }, _cote: coteCm(D, y.cm) });
      }
      if (soucis.length) return { rien_change: true, a_preciser: soucis, cartes_ok: rows.length, a_faire: "Règle ces lignes avec l'utilisateur, puis refais l'appel complet." };
      rows.sort((p, q) => p.n - q.n); const total = somme(rows, (x) => x.qty);
      const nets = rows.map(({ n: _n, _cote, ...x }) => x);
      return deuxTemps(c, "ajouter_cartes", a, nets, { cartes_a_ajouter: total, detail: rows.map((x) => ({ nom: x.name, code: x.code || x.card_key, extension: x.set_name, rarete: x.rarity, langue: x.lang + (a.cartes[x.n].langue ? "" : " (par défaut)"), etat: x.condition || "non choisi", quantite: x.qty, prix: x.price ?? undefined, cote: x._cote ?? undefined, emplacement: a.cartes[x.n].emplacement })) }, async (code) => {
        const now = new Date().toISOString(), fin = nets.map((x, i) => ({ ...x, id: `ia${code}${i}`, deleted: false, created_at: now, updated_at: now }));
        ok(await c.sb.from("collection_items").upsert(fin, { onConflict: "id", ignoreDuplicates: true }));
        return { ajoutees: total, resultat: await noter(c, code, `${total} carte${total > 1 ? "s" : ""} ajoutée${total > 1 ? "s" : ""}`, [{ t: "ajout", ids: fin.map((x) => x.id) }]), lien: PC + "#collection" };
      });
    } },

  { nom: "modifier_cartes", ecrit: true, titre: ["Modifier des cartes", "Edit cards"], desc: "Change prix, état, langue, quantité, statut, emplacement ou commentaire de cartes de la collection (200 au plus). Rend d'abord un aperçu. Ne change rien aux annonces déjà en ligne sur Cardmarket, eBay ou Vinted. Pour une vente : enregistrer_vente.",
    entree: { ids, changements: z.object({ prix: prix.nullable().optional().describe("Mon prix ; null pour l'effacer"), prix_selon_cote: z.object({ pourcentage: z.number().min(1).max(1000), minimum: prix.default(0.02), arrondi: z.number().min(0.01).max(10).default(0.01) }).optional().describe("Mon prix = cote × pourcentage. Ex. 90"), prix_achat: prix.nullable().optional(), etat: etat.optional(), langue: langue.optional(), quantite: z.number().int().min(1).max(9999).optional(), statut: z.enum(["collection", "avendre", "cm", "vinted"]).optional(), emplacement: z.string().max(80).nullable().optional().describe("Nom ou code ; null pour le retirer"), commentaire: z.string().max(200).optional(), foil: z.boolean().optional(), premiere_edition: z.boolean().optional(), signee: z.boolean().optional() }), confirmation },
    faire: async (c, a) => {
      const l = await parIds(c, a.ids), h = a.changements, ch: any = {}, loc = h.emplacement ? await trouverEmplacement(c, h.emplacement) : null;
      if (l.some((i) => i.status === "vendu")) throw new Error("Une de ces cartes est déjà vendue : modifie-la sur le site.");
      if (h.prix !== undefined && h.prix_selon_cote) throw new Error("Choisis « prix » ou « prix_selon_cote », pas les deux.");
      for (const [k, col] of Object.entries({ prix: "price", prix_achat: "buy_price", etat: "condition", langue: "lang", quantite: "qty", statut: "status", commentaire: "comment", foil: "foil", premiere_edition: "first_ed", signee: "signed" })) if (h[k] !== undefined) ch[col] = h[k];
      if (h.emplacement !== undefined) ch.location_id = loc?.id ?? null;
      const { m } = h.prix_selon_cote ? await cotes(l.map(plat)) : { m: new Map() }, sansCote: string[] = [], plan: { i: any; ap: any; av: any }[] = [];
      for (const i of l) {
        const x = { ...ch };
        if (h.prix_selon_cote) { const k = m.get(i.id), p = h.prix_selon_cote; if (k == null) sansCote.push(nom(plat(i))); else x.price = Math.max(p.minimum, r2(Math.round(r2(k * p.pourcentage / 100) / p.arrondi) * p.arrondi)); }
        const k = Object.keys(x).filter((y) => (x[y] ?? null) !== (i[y] ?? null)); if (k.length) plan.push({ i, ap: Object.fromEntries(k.map((y) => [y, x[y] ?? null])), av: Object.fromEntries(k.map((y) => [y, i[y] ?? null])) });
      }
      if (!plan.length) return { rien_change: true, raison: sansCote.length ? "Aucune cote connue pour ces cartes." : "Ces cartes ont déjà ces valeurs." };
      const enLigne = plan.filter((p) => ["cm", "ebay", "vinted"].includes(p.i.status)).length, dire = (o: any) => Object.fromEntries(Object.entries(o).map(([k, v]) => [({ price: "prix", buy_price: "prix_achat", condition: "etat", lang: "langue", qty: "quantite", status: "statut", location_id: "emplacement", comment: "commentaire", first_ed: "premiere_edition", signed: "signee" } as any)[k] || k, k === "location_id" ? (v ? (v === loc?.id ? loc.name : "un autre") : "aucun") : v ?? "vide"]));
      return deuxTemps(c, "modifier_cartes", a, [etatDe(l), plan.map((p) => p.ap)], { cartes_modifiees: plan.length, inchangees: l.length - plan.length - sansCote.length || undefined, sans_cote_donc_non_changees: sansCote.length ? sansCote : undefined, attention: enLigne ? `${enLigne} de ces cartes sont en vente : l'annonce en ligne ne change pas, il faut la modifier sur la plateforme.` : undefined, detail: plan.slice(0, 60).map((p) => ({ nom: nom(plat(p.i)), code: p.i.code || p.i.card_key, avant: dire(p.av), apres: dire(p.ap) })), non_affichees: Math.max(0, plan.length - 60) || undefined }, async (code) => {
        const g = new Map<string, any>(); for (const p of plan) { const k = stable([p.av, p.ap]); if (!g.has(k)) g.set(k, { t: "maj", ids: [], avant: p.av, apres: p.ap }); g.get(k).ids.push(p.i.id); }
        const e = new Map<string, any>(); for (const p of plan) { const k = stable(p.ap); if (!e.has(k)) e.set(k, { ap: p.ap, ids: [] }); e.get(k).ids.push(p.i.id); }
        const w = [...e.values()], faits = new Set<string>(); let n = 0, erreur = "";
        for (let i = 0; i < w.length && !erreur; i += 8) (await Promise.allSettled(w.slice(i, i + 8).map((x) => maj(c, x.ap, x.ids).then((k) => { n += k; x.ids.forEach((y: string) => faits.add(y)); })))).forEach((r) => { if (r.status === "rejected") erreur = r.reason?.message || "erreur"; });
        // seules les lignes vraiment changées vont dans l'historique
        const ops = [...g.values()].map((o) => ({ ...o, ids: o.ids.filter((x: string) => faits.has(x)) })).filter((o) => o.ids.length), res = ops.length ? await noter(c, code, `${Object.keys(dire(Object.assign({}, ...plan.map((p) => p.ap)))).join(", ").replace(/_/g, " ")} (${n} ligne${n > 1 ? "s" : ""})`, ops) : "Rien n'a été changé.";
        if (erreur) { oublier(c); throw new Error(`Interrompu : ${n} lignes changées sur ${plan.length}. ${erreur} ${res}`); }
        return { modifiees: n, resultat: res };
      });
    } },

  { nom: "enregistrer_vente", ecrit: true, titre: ["Noter une vente", "Record a sale"], desc: "Note dans SkanR qu'une carte est vendue (prix par carte, quantité, date, plateforme). Si une partie seulement est vendue, la ligne est coupée en deux. Rend d'abord un aperçu. Ne retire aucune annonce en ligne.",
    entree: { id: z.string().min(1).max(80), prix_par_carte: prix, quantite: z.number().int().min(1).optional().describe("Par défaut : toute la ligne"), date: jour.optional().describe("Par défaut : aujourd'hui"), plateforme: z.enum(["cardmarket", "ebay", "vinted", "autre"]), confirmation },
    faire: async (c, a) => {
      const [i] = await parIds(c, [a.id]); if (i.status === "vendu") throw new Error("Cette carte est déjà notée vendue.");
      const q = a.quantite ?? i.qty; if (q > i.qty || q < 1) throw new Error(`Seulement ${i.qty} exemplaire(s) sur cette ligne.`);
      const quand = a.date ? new Date(a.date + "T12:00:00Z") : null; if (quand && isNaN(+quand)) throw new Error("Date invalide.");
      const on = ({ cardmarket: "cm", autre: undefined } as any)[a.plateforme] ?? (a.plateforme === "autre" ? undefined : a.plateforme);
      return deuxTemps(c, "enregistrer_vente", a, etatDe([i]), { carte: nom(plat(i)), code: i.code || i.card_key, quantite_vendue: q, reste: i.qty - q, prix_par_carte: a.prix_par_carte, total: r2(a.prix_par_carte * q), plateforme: a.plateforme, date: a.date || "aujourd'hui", attention: ["cm", "ebay", "vinted"].includes(i.status) ? "Si elle est en ligne ailleurs, pense à retirer l'annonce." : undefined }, async (code) => {
        const ch: any = { status: "vendu", sold_price: a.prix_par_carte, sold_at: (quand || new Date()).toISOString(), extra: { ...(i.extra || {}), sold_on: on } }, ops: any[] = [];
        if (q < i.qty) {
          const { created_at: _a, updated_at: _b, user_id: _c, ...reste } = i, now = new Date().toISOString(), nid = "ia" + code;
          ok(await c.sb.from("collection_items").upsert({ ...reste, ...ch, id: nid, qty: q, created_at: now, updated_at: now }, { onConflict: "id", ignoreDuplicates: true }));
          await maj(c, { qty: i.qty - q }, [i.id]); ops.push({ t: "ajout", ids: [nid] }, { t: "maj", ids: [i.id], avant: { qty: i.qty }, apres: { qty: i.qty - q } });
        } else { await maj(c, ch, [i.id]); ops.push({ t: "maj", ids: [i.id], avant: { status: i.status, sold_price: i.sold_price, sold_at: i.sold_at, extra: i.extra }, apres: ch }); }
        return { resultat: await noter(c, code, `vente de ${q} × ${nom(plat(i))}`, ops), lien: PC + "#ventes/bilan" };
      });
    } },

  { nom: "supprimer_cartes", ecrit: true, titre: ["Supprimer des cartes", "Remove cards"], desc: "Retire des cartes de la collection (annulable par l'historique). Rend d'abord un aperçu. Une carte vendue ne se supprime pas : utilise enregistrer_vente.",
    entree: { ids, confirmation }, faire: async (c, a) => {
      const l = await parIds(c, a.ids);
      return deuxTemps(c, "supprimer_cartes", a, etatDe(l), { lignes_supprimees: l.length, cartes: somme(l, (i) => i.qty), detail: l.map((i) => `${i.qty} × ${nom(plat(i))} (${i.code || i.card_key}, ${i.lang}, ${i.condition || "état non choisi"}, ${i.status})`) }, async (code) => {
        const n = await maj(c, { deleted: true }, l.map((i) => i.id)); return { supprimees: n, resultat: await noter(c, code, `${n} ligne${n > 1 ? "s" : ""} supprimée${n > 1 ? "s" : ""}`, [{ t: "suppr", ids: l.map((i) => i.id), on: true }]) };
      });
    } },

  { nom: "ranger_sessions", ecrit: true, titre: ["Ranger des sessions de scan", "Store scan sessions"], desc: "Copie les cartes de sessions de scan dans la collection, comme le bouton « Ranger » du site. Rend d'abord un aperçu. Les sessions restent dans l'appli.",
    entree: { ids: z.array(z.string().max(80)).min(1).max(10).describe("« id » rendus par lister_sessions"), confirmation }, faire: async (c, a) => {
      const s = ok(await c.sb.from("scan_sessions").select("id,name,items,updated_at").eq("deleted", false).in("id", a.ids).order("id")) as any[]; if (s.length !== new Set(a.ids).size) throw new Error("Session introuvable.");
      const rows = s.flatMap((x) => (x.items || []).filter((i: any) => i?.id && (i.key || i.code)).map((i: any) => depuisSession(i, x.id)));
      const deja = new Set<string>(); for (let i = 0; i < rows.length; i += 200) for (const x of ok(await c.sb.from("collection_items").select("id").in("id", rows.slice(i, i + 200).map((r) => r.id)))) deja.add(x.id);
      const neuf = rows.filter((r) => !deja.has(r.id)); if (!neuf.length) return { rien_change: true, raison: "Toutes ces cartes sont déjà rangées." };
      return deuxTemps(c, "ranger_sessions", a, [etatDe(s), neuf.map((r) => r.id)], { sessions: s.map((x) => x.name), lignes_a_ranger: neuf.length, cartes: somme(neuf, (r) => r.qty), deja_rangees: deja.size || undefined, sans_etat: neuf.filter((r) => !r.condition).length || undefined }, async (code) => {
        const now = new Date().toISOString(); for (let i = 0; i < neuf.length; i += 500) ok(await c.sb.from("collection_items").upsert(neuf.slice(i, i + 500).map((r) => ({ ...r, deleted: false, updated_at: now })), { onConflict: "id", ignoreDuplicates: true }));
        return { rangees: neuf.length, resultat: await noter(c, code, `${neuf.length} carte${neuf.length > 1 ? "s" : ""} rangée${neuf.length > 1 ? "s" : ""}`, [{ t: "ajout", ids: neuf.map((r) => r.id) }]), lien: PC + "#collection" };
      });
    } },

  { nom: "creer_emplacement", ecrit: true, direct: true, titre: ["Créer un emplacement", "Create a location"], desc: "Crée une boîte, un classeur ou un rack. Demande le nom à l'utilisateur.",
    entree: { nom: z.string().trim().min(1).max(60), type: z.enum(["boite", "classeur", "rack"]), code: z.string().trim().max(20).default("").describe("Code écrit au début des commentaires, ex. CM5") }, faire: async (c, a) => {
      const l = await emplacements(c); if (l.some((e) => low(e.name) === low(a.nom) || (a.code && low(e.comment) === low(a.code)))) throw new Error("Un emplacement a déjà ce nom ou ce code.");
      ok(await c.sb.from("locations").insert({ id: "ia" + Date.now().toString(36) + Math.random().toString(36).slice(2, 8), name: a.nom, kind: a.type, comment: a.code, position: l.length })); return { cree: a.nom, lien: PC + "#reglages/rangement" };
    } },

  { nom: "creer_liste", ecrit: true, direct: true, titre: ["Créer une liste ou un deck", "Create a list or deck"], desc: "Enregistre dans Listes un deck (texte ou .ydk) ou une extension à compléter.",
    entree: { type: z.enum(["deck", "extension"]), jeu: jeu.default("ygo"), nom: z.string().trim().max(80).optional(), texte: z.string().max(20000).optional().describe("Pour un deck"), code_extension: z.string().max(20).optional(), par_version: z.boolean().default(false) }, faire: async (c, a) => {
      const D = await charger(a.jeu); let data: any, name = a.nom;
      if (a.type === "deck") { if (!a.texte || !name) throw new Error("Donne le nom et le contenu du deck."); data = { ...lireDeck(D, a.texte), source: "IA" }; if (!data.main.length && !data.extra.length && !data.side.length) throw new Error("Aucune carte reconnue dans ce deck."); }
      else { const p = (a.code_extension || "").toUpperCase(), k = Object.keys(D.prints).find((x) => p && x.slice(0, x.lastIndexOf("-")) === p); if (!k) throw new Error("Extension inconnue : cherche son code avec progression_extension."); data = { prefix: p, byVersion: a.par_version }; name ||= D.sets[D.prints[k][0][1]] || p; }
      ok(await c.sb.from("lists").insert({ id: "ia" + Date.now().toString(36) + Math.random().toString(36).slice(2, 8), kind: a.type === "deck" ? "deck" : "set", name, game: a.jeu, data })); return { creee: name, lignes_non_reconnues: data.unknown?.length ? data.unknown : undefined, lien: PC + "#listes" };
    } },

  { nom: "annuler_action", ecrit: true, titre: ["Annuler une action", "Undo an action"], desc: "Annule une action de l'historique (site, appli ou IA) et remet les valeurs d'avant. Rend d'abord un aperçu.",
    entree: { id: z.string().min(1).max(80).describe("« id » rendu par historique_actions"), confirmation }, faire: async (c, a) => {
      const e = ok(await c.sb.from("historique").select("*").eq("id", a.id).maybeSingle()); if (!e) throw new Error("Action introuvable."); if (e.annule_at) throw new Error("Cette action est déjà annulée.");
      return deuxTemps(c, "annuler_action", a, [e.id, e.annule_at], { action: e.label, le: e.at, lignes: somme(e.ops || [], (o: any) => o.ids?.length || 0), attention: "Les mêmes champs changés depuis reviendront aussi à leur ancienne valeur." }, async () => {
        let n = 0; for (const o of [...(e.ops || [])].reverse()) n += await maj(c, o.t === "maj" ? o.avant : { deleted: o.t === "ajout" ? true : !o.on }, o.ids);
        ok(await c.sb.from("historique").update({ annule_at: new Date().toISOString() }).eq("id", e.id)); return { annulee: e.label, lignes: n };
      });
    } },
];
