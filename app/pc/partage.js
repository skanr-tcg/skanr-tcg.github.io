/* SkanR sur ordinateur — liens de partage en lecture seule (table shares, supabase/schema-shares.sql).
   Un partage est une copie figée des cartes (nom, code, rareté, quantité, état, langue, image, prix si choisi) :
   rien d'autre du compte. La page publique partage.html le lit par son identifiant (long et aléatoire). */
import { $, esc, eur, toast, sb, S, cote, cardOf, img, imgHd, ask } from "./store.js";
import { GAMES, LANG_SHORT, langView, cardImageAlt } from "../core/games.js";

const SITE = "https://skanr-tcg.github.io/";
const KIND = { vue: "Sélection", classeur: "Classeur", set: "Extension à compléter", deck: "Deck" };
export const shareUrl = (id) => `${SITE}pc/partage.html?id=${id}`;
/** adresse d'image utilisable par n'importe qui : les images du site local pointent vers le site en ligne */
const abs = (u) => { if (!u) return ""; const x = new URL(u, location.href).href; return x.replace(/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?\//, SITE); };
export const absImg = abs;
const token = () => btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(18)))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

/** une carte de la collection → ligne du partage (grande image, miniature en secours) */
export function rowOf(it, prices) {
  const c = cardOf(it);
  return { n: it.name || it.card_key, c: it.code || it.card_key, r: it.rarity || "", q: it.qty, e: it.condition || "", l: LANG_SHORT[langView(it)] || it.lang || "",
    f: it.first_ed ? 1 : 0, g: it.game, i: abs(imgHd(it)), a: abs(img(it)) || (c != null ? abs(cardImageAlt(it.game, c)) : ""), ...(prices ? { p: it.price ?? cote(it) ?? null } : {}) };
}

async function create(kind, title, data) {
  const id = token();
  const { error } = await sb.from("shares").insert({ id, kind, title: title.slice(0, 120), data });
  if (error) throw error;
  return id;
}

/**
 * Fenêtre « Partager » : titre, prix montrés ou non, puis lien à copier.
 * build(prices) rend { rows, ...autres données } ; withPrices : proposer la case « montrer les prix ».
 */
export function openShare({ kind, title, build, withPrices = true, note = "" }) {
  let m = $("mShare"); if (!m) { m = document.createElement("div"); m.className = "modal"; m.id = "mShare"; document.body.append(m); }
  m.innerHTML = `<div class="mbox shbox"><h3>Partager · ${esc(KIND[kind] || kind)}</h3>
    <p>Un lien en lecture seule, que tu peux envoyer à qui tu veux : il montre une copie de ces cartes telle qu'elle est maintenant, sans ton compte ni le reste de ta collection.${note ? " " + esc(note) : ""}</p>
    <div class="fld"><label>Titre</label><input class="in2" id="shTitle" maxlength="120" value="${esc(title)}" style="width:100%"></div>
    ${withPrices ? '<label class="chk2"><input type="checkbox" id="shPrices"> Montrer les prix (ton prix, sinon la cote Cardmarket)</label>' : ""}
    <div class="shres" id="shRes"></div>
    <div class="mfoot"><button class="btn ghost sm" data-shclose>Fermer</button><button class="btn primary sm" id="shGo">Créer le lien</button></div></div>`;
  m.classList.add("show");
  m.onclick = async (e) => {
    if (e.target === m || e.target.closest("[data-shclose]")) { m.classList.remove("show"); return; }
    const cp = e.target.closest("[data-shcopy]");
    if (cp) { navigator.clipboard.writeText(cp.dataset.shcopy).then(() => toast("Lien copié"), () => toast("Copie refusée par le navigateur")); return; }
    if (e.target.id !== "shGo") return;
    const b = e.target; b.disabled = true; b.textContent = "Création…";
    try {
      const prices = !!$("shPrices")?.checked, data = { ...build(prices), prices };
      if (!data.rows?.length) throw new Error("aucune carte à partager");
      const id = await create(kind, $("shTitle").value.trim() || KIND[kind], data), url = shareUrl(id);
      $("shRes").innerHTML = `<div class="shlink"><input class="in2 mono" readonly value="${esc(url)}"><button class="btn primary sm" data-shcopy="${esc(url)}">Copier</button><a class="btn ghost sm" href="${esc(url)}" target="_blank" rel="noopener">Ouvrir ↗</a></div>
        <small class="faint">${data.rows.length} ligne${data.rows.length > 1 ? "s" : ""} partagée${data.rows.length > 1 ? "s" : ""}. Retrouve et supprime tes liens dans Réglages › Liens de partage.</small>`;
      b.remove(); navigator.clipboard.writeText(url).then(() => toast("Lien créé et copié"), () => {});
    } catch (er) { b.disabled = false; b.textContent = "Créer le lien"; toast("Partage impossible : " + esc(er.message || er), 6000); }
  };
}

/* ---------- Réglages › Liens de partage ---------- */
export async function renderShares() {
  const box = $("rgShares"); if (!box) return;
  const { data, error } = await sb.from("shares").select("id,kind,title,updated_at,data->rows").order("updated_at", { ascending: false });
  if (error) { box.innerHTML = `<p class="faint">Liens indisponibles (${esc(error.message)}).</p>`; return; }
  box.innerHTML = data.length ? `<div class="shlist">${data.map((s) => `<div class="shrow"><span class="kind2">${esc(KIND[s.kind] || s.kind)}</span><b>${esc(s.title)}</b>
      <small class="faint">${(s.rows || []).length} ligne${(s.rows || []).length > 1 ? "s" : ""} · ${new Date(s.updated_at).toLocaleDateString("fr-FR")}</small>
      <span class="acts"><a class="lnk" href="${esc(shareUrl(s.id))}" target="_blank" rel="noopener">Ouvrir ↗</a><button class="lnk" data-shcopy="${esc(shareUrl(s.id))}">Copier le lien</button><button class="lnk del" data-shdel="${esc(s.id)}">Supprimer</button></span></div>`).join("")}</div>`
    : '<p class="faint">Aucun lien pour l\'instant : bouton « Partager » de la Collection (vue Tableau, Grille ou Classeur) ou d\'une liste.</p>';
}
export function mountShares() {
  $("rgShares")?.addEventListener("click", async (e) => {
    const cp = e.target.closest("[data-shcopy]"); if (cp) { navigator.clipboard.writeText(cp.dataset.shcopy).then(() => toast("Lien copié")); return; }
    const d = e.target.closest("[data-shdel]"); if (!d || !(await ask("Supprimer ce lien ? Ceux qui l'ont ne pourront plus l'ouvrir.", { ok: "Supprimer", danger: true }))) return;
    const { error } = await sb.from("shares").delete().eq("id", d.dataset.shdel);
    if (error) toast("Non supprimé : " + esc(error.message)); else { toast("Lien supprimé"); renderShares(); }
  });
}
export const gameName = (g) => GAMES[g]?.name || g;
