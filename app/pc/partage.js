import { _t, LOCALE } from "../i18n/i18n.js?v=1";
/* SkanR sur ordinateur — liens de partage en lecture seule (table shares, supabase/schema-shares.sql).
   Un partage est une copie figée des cartes (nom, code, rareté, quantité, état, langue, image, prix si choisi) :
   rien d'autre du compte. La page publique partage.html le lit par son identifiant (long et aléatoire). */
import { $, esc, eur, toast, sb, S, cote, cardOf, img, imgHd, ask } from "./store.js";
import { GAMES, LANG_SHORT, langView, cardImageAlt } from "../core/games.js";

const SITE = "https://skanr-tcg.github.io/";
const KIND = { vue: _t("pc.selection"), classeur: _t("pc.classeur3"), set: _t("pc.extensionCompleter3"), deck: "Deck" };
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
  m.innerHTML = `<div class="mbox shbox"><h3>${_t("pc.partager2", esc(KIND[kind] || kind))}</h3>
    <p>${_t("pc.unLienEnLectureSeule", note ? " " + esc(note) : "")}</p>
    <div class="fld"><label>${_t("pc.titre")}</label><input class="in2" id="shTitle" maxlength="120" value="${esc(title)}" style="width:100%"></div>
    ${withPrices ? '<label class="chk2"><input type="checkbox" id="shPrices"> ' + _t("pc.montrerLesPrixTonPrix") + '</label>' : ""}
    <div class="shres" id="shRes"></div>
    <div class="mfoot"><button class="btn ghost sm" data-shclose>${_t("pc.fermer")}</button><button class="btn primary sm" id="shGo">${_t("pc.creerLeLien")}</button></div></div>`;
  m.classList.add("show");
  m.onclick = async (e) => {
    if (e.target === m || e.target.closest("[data-shclose]")) { m.classList.remove("show"); return; }
    const cp = e.target.closest("[data-shcopy]");
    if (cp) { navigator.clipboard.writeText(cp.dataset.shcopy).then(() => toast(_t("pc.lienCopie")), () => toast(_t("pc.copieRefuseeParLeNavigateur"))); return; }
    if (e.target.id !== "shGo") return;
    const b = e.target; b.disabled = true; b.textContent = _t("pc.creation");
    try {
      const prices = !!$("shPrices")?.checked, data = { ...build(prices), prices };
      if (!data.rows?.length) throw new Error(_t("pc.aucuneCarteAPartager"));
      const id = await create(kind, $("shTitle").value.trim() || KIND[kind], data), url = shareUrl(id);
      $("shRes").innerHTML = `<div class="shlink"><input class="in2 mono" readonly value="${esc(url)}"><button class="btn primary sm" data-shcopy="${esc(url)}">${_t("pc.copier")}</button><a class="btn ghost sm" href="${esc(url)}" target="_blank" rel="noopener">${_t("pc.ouvrir")}</a></div>
        ${_t("pc.lignePartageeRetrouveEtSupprime", data.rows.length, data.rows.length > 1 ? "s" : "", data.rows.length > 1 ? "s" : "")}`;
      b.remove(); navigator.clipboard.writeText(url).then(() => toast(_t("pc.lienCreeEtCopie")), () => {});
    } catch (er) { b.disabled = false; b.textContent = _t("pc.creerLeLien"); toast(_t("pc.partageImpossible") + esc(er.message || er), 6000); }
  };
}

/* ---------- Réglages › Liens de partage ---------- */
export async function renderShares() {
  const box = $("rgShares"); if (!box) return;
  const { data, error } = await sb.from("shares").select("id,kind,title,updated_at,data->rows").order("updated_at", { ascending: false });
  if (error) { box.innerHTML = `<p class="faint">${_t("pc.liensIndisponibles", esc(error.message))}</p>`; return; }
  box.innerHTML = data.length ? `<div class="shlist">${data.map((s) => `<div class="shrow"><span class="kind2">${esc(KIND[s.kind] || s.kind)}</span><b>${esc(s.title)}</b>
      <small class="faint">${_t("pc.nLigne", (s.rows || []).length, (s.rows || []).length > 1 ? "s" : "")} · ${new Date(s.updated_at).toLocaleDateString(LOCALE)}</small>
      <span class="acts"><a class="lnk" href="${esc(shareUrl(s.id))}" target="_blank" rel="noopener">${_t("pc.ouvrir")}</a><button class="lnk" data-shcopy="${esc(shareUrl(s.id))}">${_t("pc.copierLeLien")}</button><button class="lnk del" data-shdel="${esc(s.id)}">${_t("pc.supprimer")}</button></span></div>`).join("")}</div>`
    : '<p class="faint">' + _t("pc.aucunLienPourInstantBouton") + '</p>';
}
export function mountShares() {
  $("rgShares")?.addEventListener("click", async (e) => {
    const cp = e.target.closest("[data-shcopy]"); if (cp) { navigator.clipboard.writeText(cp.dataset.shcopy).then(() => toast(_t("pc.lienCopie"))); return; }
    const d = e.target.closest("[data-shdel]"); if (!d || !(await ask(_t("pc.supprimerCeLienCeuxQui"), { ok: _t("pc.supprimer"), danger: true }))) return;
    const { error } = await sb.from("shares").delete().eq("id", d.dataset.shdel);
    if (error) toast(_t("pc.nonSupprime") + esc(error.message)); else { toast(_t("pc.lienSupprime")); renderShares(); }
  });
}
export const gameName = (g) => GAMES[g]?.name || g;
