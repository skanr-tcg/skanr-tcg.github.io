/* Langue de l'interface (FR / EN). Choix gardé dans localStorage « skanr-lang » (commun à l'appli et au site),
   sinon langue du navigateur. t("clé", a, b) renvoie le texte avec {0}, {1} remplacés.
   En français, la page n'est pas retouchée : les textes du HTML sont déjà ceux de fr.js. */
const KEY = "skanr-lang";
const pick = () => {
  try { const v = localStorage.getItem(KEY); if (v === "fr" || v === "en") return v; } catch {}
  const nav = (navigator.languages && navigator.languages[0]) || navigator.language || "fr";
  return /^fr\b/i.test(nav) ? "fr" : "en";
};
export const LANG = pick();
export const LOCALE = LANG === "fr" ? "fr-FR" : "en-GB";
document.documentElement.lang = LANG;

const V = "?v=6";
const base = new URL(".", import.meta.url).href;
const load = (name) => import(base + name + V).then((m) => m.default).catch(() => ({}));
const packs = {};
/** Charge les textes d'un module (« » : appli et core, « pc. » : site). */
async function loadTexts(prefix = "") {
  const [fr, en] = await Promise.all([load(prefix + "fr.js"), LANG === "fr" ? null : load(prefix + "en.js")]);
  Object.assign(packs, { fr: Object.assign(packs.fr || {}, fr), en: Object.assign(packs.en || {}, en || {}) });
}

// Textes chargés avant que les modules de l'appli s'exécutent (attente au niveau du module).
await loadTexts("");
if (/\/pc\//.test(location.pathname)) await loadTexts("pc.");

export function t(key, ...args) {
  let s = (LANG === "fr" ? packs.fr[key] : packs.en[key] ?? packs.fr[key]) ?? key;
  if (args.length) s = s.replace(/\{(\d+)\}/g, (m, i) => (args[i] ?? ""));
  return s;
}

/** Alias utilisé dans le code (un « t » local ne peut pas le masquer). */
export const _t = t;

/** Remplit les éléments marqués data-i18n / data-i18n-html / data-i18n-attr (seulement hors français). */
export function applyI18n(root = document) {
  if (LANG === "fr") return;
  const all = [root, ...root.querySelectorAll("template")].flatMap((r) => [...(r.content || r).querySelectorAll("[data-i18n],[data-i18n-html],[data-i18n-attr]")]);
  for (const el of all) {
    const h = el.getAttribute("data-i18n-html");
    if (h) el.innerHTML = t(h);
    const k = el.getAttribute("data-i18n");
    if (k) {
      const keys = k.split("|");
      const nodes = [...el.childNodes].filter((n) => n.nodeType === 3 && n.nodeValue.trim());
      keys.forEach((key, i) => {
        const n = nodes[i];
        if (!n || key === "-") return;
        const v = n.nodeValue, lead = v.match(/^\s*/)[0], trail = v.match(/\s*$/)[0];
        n.nodeValue = lead + t(key) + trail;
      });
    }
    const at = el.getAttribute("data-i18n-attr");
    if (at) for (const pair of at.split(";")) { const [a, key] = pair.split(":"); el.setAttribute(a, t(key)); }
  }
}

/** Change la langue (garde le choix et recharge la page). */
export function setLang(l) {
  try { localStorage.setItem(KEY, l); } catch {}
  location.reload();
}
export const langChosen = () => { try { return !!localStorage.getItem(KEY); } catch { return false; } };

// Textes du HTML de la page, dès le chargement.
applyI18n();
