import { _t, LOCALE } from "../i18n/i18n.js?v=1";
/* SkanR sur ordinateur — vendre sur eBay : préparation du compte vendeur (entrepôt, politiques), annonces
   (une carte de la collection = un SKU « SKANR-<id> » = une offre à prix fixe), retrait, relève des commandes.
   Catégorie « JCC : cartes à l'unité » (183454) ; état « Non gradée » (4000) + état de la carte (descripteur 40001).
   Ce module ne touche pas à la collection : il rend des résultats, la page Ventes les enregistre. */
import { ebayApi, ebayStatus } from "./ebay.js";
import { imgHd, cote, GAMES, nameIn } from "./store.js";
import { photosOf, listingPhotoUrls } from "./photos.js";
import { LANG_SHORT } from "../core/games.js";

export const MK = "EBAY_FR";
const CAT = "183454", LOC = "SKANR", ALL = [{ name: "ALL_EXCLUDING_MOTORS_VEHICLES" }];
const INV = "/sell/inventory/v1", ACC = "/sell/account/v1";
const JEU = { ygo: "Yu-Gi-Oh!", pk: "Pokémon JCC", pj: "Pokémon JCC", op: "One Piece (JCC)", rb: "Riftbound: League of Legends TCG", nm: "Naruto (JCC)", mg: "Magic : l'assemblée (MTG)", lo: "Disney Lorcana TCG" };
const LANGUE = { French: "Français", English: "Anglais", German: "Allemand", Italian: "Italien", Spanish: "Espagnol", Portuguese: "Portugais",
  Japanese: "Japonais", Korean: "Coréen", "Simplified Chinese": "Chinois", "Traditional Chinese": "Chinois", Russian: "Russe", Dutch: "Néerlandais", Polish: "Polonais" };
/* barème Cardmarket → « État de la carte » d'eBay (Quasi neuf ou mieux, Légers défauts, État moyen, Très abîmée) */
const COND = { MT: "400010", NM: "400010", EX: "400015", GD: "400016", LP: "400016", PL: "400017", PO: "400017" };
const COND_TXT = { MT: "Mint", NM: "Near Mint", EX: "Excellent", GD: "Good", LP: "Light Played", PL: "Played", PO: "Poor" };
export const SHIP = { FR_PostOfficeLetterFollowed: "Lettre suivie", FR_Ecopli: "Lettre verte", FR_ColiposteColissimo: "Colissimo", FR_LivraisonEnRelaisMondialRelay: "Mondial Relay" };

export const skuOf = (it) => "SKANR-" + it.id;
export const listingUrl = (id, env) => `https://www.${env === "sandbox" ? "sandbox.ebay.com" : "ebay.fr"}/itm/${id}`;
const money = (v) => ({ value: (Math.round(v * 100) / 100).toFixed(2), currency: "EUR" });
const html = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

/* ---------- compte vendeur : entrepôt + politiques ---------- */
const CFG_KEY = (env) => "skanr-ebay-" + env;
export const loadCfg = (env) => { try { return JSON.parse(localStorage.getItem(CFG_KEY(env))) || {}; } catch { return {}; } };
export const saveCfg = (env, c) => localStorage.setItem(CFG_KEY(env), JSON.stringify(c));

/** état du compte vendeur : entrepôt SkanR, politiques existantes, choix retenus (ceux de SkanR d'abord) */
export async function sellerState() {
  const s = await ebayStatus();
  if (!s.connected) return { connected: false, env: s.env };
  const get = (p, q) => ebayApi("GET", p, { query: q }).catch((e) => ({ error: e.message }));
  const [loc, fp, pp, rp, prog] = await Promise.all([get(`${INV}/location/${LOC}`), get(`${ACC}/fulfillment_policy`, { marketplace_id: MK }),
    get(`${ACC}/payment_policy`, { marketplace_id: MK }), get(`${ACC}/return_policy`, { marketplace_id: MK }), get(`${ACC}/program/get_opted_in_programs`)]);
  const pol = { fulfillment: fp.fulfillmentPolicies || [], payment: pp.paymentPolicies || [], return: rp.returnPolicies || [] };
  const id = { fulfillment: "fulfillmentPolicyId", payment: "paymentPolicyId", return: "returnPolicyId" };
  const cfg = loadCfg(s.env), pick = {};
  PC = { ...PRICE_DEF, ...(cfg.priceMode ? { priceMode: cfg.priceMode } : {}), ...(cfg.coef > 0 ? { coef: cfg.coef } : {}) };
  for (const k in pol) { const l = pol[k], keep = l.find((p) => p[id[k]] === cfg[k]);
    pick[k] = (keep || l.find((p) => /^SkanR/i.test(p.name)) || l[0])?.[id[k]] || null; }
  const addr = loc.location?.address;
  return { connected: true, env: s.env, username: s.username, pol, id, pick,
    optedIn: (prog.programs || []).some((p) => p.programType === "SELLING_POLICY_MANAGEMENT"),
    location: addr ? { postalCode: addr.postalCode || "", city: addr.city || "" } : null,
    ready: !!(addr && pick.fulfillment && pick.payment && pick.return) };
}

/** entrepôt « SkanR » (lieu d'expédition affiché aux acheteurs) : créé ou mis à jour */
export async function saveLocation({ postalCode, city }, exists) {
  const address = { postalCode, city, country: "FR" };
  if (exists) return ebayApi("POST", `${INV}/location/${LOC}/update_location_details`, { body: { location: { address }, name: "SkanR" } });
  return ebayApi("POST", `${INV}/location/${LOC}`, { body: { location: { address }, locationTypes: ["WAREHOUSE"], name: "SkanR", merchantLocationStatus: "ENABLED" } });
}

/** politiques SkanR par défaut : un mode d'envoi au tarif fixe, paiement immédiat, retours (ou non) */
export async function createPolicies({ service, cost, handling = 2, returnDays = 0 }) {
  try { await ebayApi("POST", `${ACC}/program/opt_in`, { body: { programType: "SELLING_POLICY_MANAGEMENT" } }); } catch { /* déjà inscrit */ }
  const tag = `${SHIP[service] || service} ${(+cost).toFixed(2).replace(".", ",")} €`;
  const [f, p, r] = await Promise.all([
    ebayApi("POST", `${ACC}/fulfillment_policy`, { body: { name: `SkanR - ${tag}`.slice(0, 64), marketplaceId: MK, categoryTypes: ALL, handlingTime: { value: handling, unit: "DAY" },
      shippingOptions: [{ optionType: "DOMESTIC", costType: "FLAT_RATE", shippingServices: [{ shippingServiceCode: service, shippingCost: money(cost), sortOrder: 1, freeShipping: +cost === 0 }] }] } }),
    ebayApi("POST", `${ACC}/payment_policy`, { body: { name: "SkanR - Paiement immédiat", marketplaceId: MK, categoryTypes: ALL, immediatePay: true } }),
    ebayApi("POST", `${ACC}/return_policy`, { body: returnDays
      ? { name: `SkanR - Retours ${returnDays} jours`, marketplaceId: MK, categoryTypes: ALL, returnsAccepted: true, returnPeriod: { value: returnDays, unit: "DAY" }, returnShippingCostPayer: "BUYER", refundMethod: "MONEY_BACK" }
      : { name: "SkanR - Pas de retours", marketplaceId: MK, categoryTypes: ALL, returnsAccepted: false } }),
  ].map((x) => x.catch((e) => { if (/existe|already|exists/i.test(e.message)) return null; throw e; })));
  return { fulfillment: f?.fulfillmentPolicyId, payment: p?.paymentPolicyId, return: r?.returnPolicyId };
}

/* ---------- annonces ---------- */
/* prix eBay, à part de Cardmarket (autres clients, autres frais) :
   1. le « prix eBay » saisi sur la carte (extra.ebay_price) ; sinon 2. (Mon prix, ou la cote) × coefficient.
   Mode « figé » (par défaut) : une fois en ligne, SkanR ne change plus le prix, sauf si tu changes toi-même le prix eBay de la carte.
   Mode « suivre » : le prix en ligne suit Mon prix / la cote à chaque synchronisation. */
export const PRICE_DEF = { priceMode: "frozen", coef: 1 };
let PC = { ...PRICE_DEF };
export const priceCfg = () => PC;
export function setPriceCfg(env, ch) { PC = { ...PC, ...ch }; saveCfg(env, { ...loadCfg(env), ...ch }); }
export function basePrice(it) {
  if (it.extra?.ebay_price != null) return it.extra.ebay_price;
  const b = it.price ?? cote(it); return b == null ? null : Math.round(b * (PC.coef || 1) * 100) / 100;
}
export function priceOf(it) {
  const e = it.extra?.ebay;
  if (e?.listing && e.price != null && PC.priceMode === "frozen" && it.extra?.ebay_price == null) return e.price;   // en ligne : on n'y touche pas
  return basePrice(it);
}

/** titre (80 caractères au plus) : nom, code, rareté, langue, état, 1re édition */
export function titleOf(it) {
  const tail = [it.code || it.card_key, it.rarity, LANG_SHORT[it.lang] || it.lang, it.condition, it.first_ed ? "1st" : ""].filter(Boolean).join(" ");
  const nm = nameIn(it), room = 80 - tail.length - 1, name = nm.length > room ? nm.slice(0, Math.max(10, room - 1)).trimEnd() + "…" : nm;
  return (name + " " + tail).slice(0, 80);
}

/** ce qui empêche de publier cette carte (vide = prête) */
export function blockers(it) {
  const b = [];
  if (!it.condition) b.push(_t("pc.etatNonChoisi"));
  const p = priceOf(it);
  if (!(p > 0)) b.push(_t("pc.pasDePrix")); else if (p < 1) b.push(_t("pc.prixSous1MinimumEbay"));
  if (!/^https:\/\//.test(imgHd(it) || "") && !photosOf(it.id).length) b.push(_t("pc.pasImage"));
  if (!JEU[it.game]) b.push(_t("pc.jeuNonVenduSurEbay"));
  if (!(it.qty > 0)) b.push(_t("pc.quantiteNulle"));
  return b;
}

/** photos : liens des vraies photos de l'exemplaire (appli SkanR), montrées avant l'illustration officielle */
function inventoryItem(it, photos = []) {
  const lang = LANGUE[it.lang] || it.lang, cond = COND_TXT[it.condition] || it.condition;
  const nm = nameIn(it);   // carte française : nom français
  const aspects = { "Jeu": [JEU[it.game]], "Nom de la carte": [nm.slice(0, 65)], "Langue": [lang] };
  if (it.code || it.card_key) aspects["Numéro de carte"] = [it.code || it.card_key];
  if (it.rarity) aspects["Rareté"] = [it.rarity.slice(0, 65)];
  if (it.set_name) aspects["Set"] = [it.set_name.slice(0, 65)];
  if (it.foil) aspects["Finition"] = ["Holo"];
  if (it.signed) aspects["Signé"] = ["Oui"];
  if (it.first_ed) aspects["Caractéristiques"] = ["1ère édition"];
  const description = `<p><b>${html(nm)}</b></p><ul>
    <li>Jeu : ${html(GAMES[it.game]?.name || JEU[it.game])}</li>
    <li>Extension : ${html(it.set_name || "")} (${html(it.code || it.card_key)})</li>${it.rarity ? `<li>Rareté : ${html(it.rarity)}</li>` : ""}
    <li>Langue : ${html(lang)}</li><li>État : ${html(cond)} (barème Cardmarket)</li>${it.first_ed ? "<li>1re édition</li>" : ""}</ul>
    <p>${photos.length ? "Photos : la carte envoyée (exemplaire réel), puis l'illustration officielle." : "Photo d'illustration : la carte envoyée est celle décrite ci-dessus."} Envoi soigné sous pochette et protection rigide.</p>`;
  const imageUrls = [...photos, imgHd(it)].filter((u) => /^https:\/\//.test(u || "") && u.length <= 500).slice(0, 24);
  return { body: { availability: { shipToLocationAvailability: { quantity: it.qty } }, condition: "USED_VERY_GOOD",
      conditionDescriptors: [{ name: "40001", values: [COND[it.condition]] }],
      product: { title: titleOf(it), description, aspects, imageUrls } }, description };
}

/** photos de l'exemplaire hébergées chez eBay (EPS, liens courts i.ebayimg.com) : un lien signé du stockage du site fait
    ~450 caractères, au-delà de ce qu'eBay accepte (500 par photo, 3975 en tout). eBay copie l'image depuis un lien signé
    valable une heure ; le lien EPS obtenu est gardé (par photo) jusqu'à sa date d'expiration. */
const EPS_KEY = "skanr-ebay-eps";
async function ebayPhotoUrls(list) {
  if (!list?.length) return [];
  let cache = {}; try { cache = JSON.parse(localStorage.getItem(EPS_KEY) || "{}"); } catch { /* cache abîmé */ }
  const out = [], soon = Date.now() + 2 * 86400e3;
  for (const p of list) {
    const c = cache[p.path];
    if (c?.u && c.e > soon) { out.push(c.u); continue; }
    const [src] = await listingPhotoUrls([p], 1 / 24);
    if (!src) throw new Error(_t("pc.photoIntrouvableStockage"));
    const r = await ebayApi("POST", "/commerce/media/v1_beta/image/create_image_from_url", { body: { imageUrl: src } })
      .catch((e) => { throw new Error(_t("pc.photoRefuseeEbay") + e.message); });
    const u = r?.imageUrl; if (!/^https:\/\//.test(u || "")) throw new Error(_t("pc.ebayPasDeLienPhoto"));
    cache[p.path] = { u, e: Date.parse(r.expirationDate) || Date.now() + 30 * 86400e3 }; out.push(u);
  }
  try { localStorage.setItem(EPS_KEY, JSON.stringify(cache)); } catch { /* stockage plein */ }
  return out;
}

/** publie (ou met à jour) l'annonce d'une carte ; rend { sku, offer, listing } */
export async function publishItem(it, st, photos) {   // photos : celles choisies (fenêtre d'annonce), sinon celles de l'exemplaire
  const urls = await ebayPhotoUrls(photos ?? photosOf(it.id));
  const sku = skuOf(it), { body, description } = inventoryItem(it, urls);
  await ebayApi("PUT", `${INV}/inventory_item/${sku}`, { body });
  const offer = { availableQuantity: it.qty, categoryId: CAT, listingDescription: description, merchantLocationKey: LOC,
    listingPolicies: { fulfillmentPolicyId: st.pick.fulfillment, paymentPolicyId: st.pick.payment, returnPolicyId: st.pick.return },
    pricingSummary: { price: money(priceOf(it)) } };
  let offerId = it.extra?.ebay?.offer, fresh = false;
  if (!offerId) {
    try { offerId = (await ebayApi("POST", `${INV}/offer`, { body: { sku, marketplaceId: MK, format: "FIXED_PRICE", ...offer } })).offerId; fresh = true; }
    catch (e) {   // offre déjà créée pour ce SKU (essai précédent) : on la reprend
      offerId = e.ebay?.[0]?.parameters?.find((p) => p.name === "offerId")?.value
        || (await ebayApi("GET", `${INV}/offer`, { query: { sku, marketplace_id: MK } }).catch(() => ({}))).offers?.[0]?.offerId;
      if (!offerId) throw e;
    }
  }
  if (!fresh) await ebayApi("PUT", `${INV}/offer/${offerId}`, { body: offer });   // offre reprise : prix, quantité, politiques à jour
  const pub = await ebayApi("POST", `${INV}/offer/${offerId}/publish`, { body: {} });
  return { sku, offer: offerId, listing: pub.listingId || it.extra?.ebay?.listing, env: st.env, at: new Date().toISOString() };
}

/** retire la carte d'eBay : la fiche du SKU est supprimée, ce qui termine l'annonce et efface l'offre
   (le simple « withdraw » répond OK mais laisse l'annonce active en Sandbox) ; republier recrée tout */
export async function withdrawItem(it) {
  if (!it.extra?.ebay) return;
  try { await ebayApi("DELETE", `${INV}/inventory_item/${skuOf(it)}`); }
  catch (e) { if (e.status !== 404) throw e; }   // déjà supprimée
}

/** met à jour la quantité en vente (après une vente ailleurs d'une partie des exemplaires) */
export async function setQuantity(it, qty) {
  const o = it.extra?.ebay?.offer; if (!o) return;
  await ebayApi("POST", `${INV}/bulk_update_price_quantity`, { body: { requests: [{ sku: skuOf(it), shipToLocationAvailability: { quantity: qty },
    offers: [{ offerId: o, availableQuantity: qty }] }] } });
}

/* ---------- ventes ---------- */
/** lignes de commandes eBay des cartes SkanR depuis `days` jours : { id (carte), line, order, qty, price, at, paid } */
export async function ebaySales(days = 90) {
  const from = new Date(Date.now() - days * 864e5).toISOString().replace(/\.\d+Z$/, ".000Z"), out = [];
  for (let offset = 0; offset < 1000; offset += 200) {
    const r = await ebayApi("GET", "/sell/fulfillment/v1/order", { query: { filter: `creationdate:[${from}..]`, limit: 200, offset } });
    for (const o of r.orders || []) for (const l of o.lineItems || []) if ((l.sku || "").startsWith("SKANR-"))
      out.push({ id: l.sku.slice(6), line: l.lineItemId, order: o.orderId, qty: l.quantity, price: +(l.lineItemCost?.value || 0) / (l.quantity || 1),
        at: o.creationDate, paid: o.orderPaymentStatus, shipped: o.orderFulfillmentStatus === "FULFILLED", cancelled: o.cancelStatus?.cancelState === "CANCELED" });
    if (!r.next || !(r.orders || []).length) break;
  }
  return out;
}
