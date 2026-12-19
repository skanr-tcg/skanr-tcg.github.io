import { _t, LOCALE } from "../i18n/i18n.js?v=1";
/* SkanR sur ordinateur — « Cartes du CSV » : la grille des cartes d'un fichier importé ou exporté,
   comme le menu du même nom de l'extension BetterCardMarket (grille paginée 24/48/96, filtres extension / état /
   langue / statut / prix / commentaire, tris, lien vers la fiche Cardmarket déjà filtrée). Consultation seule. */
import { $, esc, eur, condBadge, rarIcon, foilIcon, imgTag, nameIn } from "./store.js";
import { LANG_SHORT, langView } from "../core/games.js";
import { cmLink } from "./collection.js";

const nat = new Intl.Collator("fr", { numeric: true, sensitivity: "base" });
const low = (s) => String(s || "").toLowerCase();
let V = null;   // { title, sub, rows: [{ it, tags: [] }], page }

/** Ouvre la fenêtre. rows : [{ it (ligne au format collection_items), tags: ["Inconnue", …] }] */
export function openCsvCards({ title, sub = "", rows }) {
  let el = $("csvc");
  if (!el) { el = document.createElement("div"); el.id = "csvc"; el.className = "csvc"; document.body.append(el); mount(el); }
  V = { title, sub, rows: rows.map((r, i) => ({ ...r, i })), page: 1 };
  const uniq = (f) => [...new Set(V.rows.map(f).filter(Boolean))].sort(nat.compare);
  const opt = (all, vals, lab = (v) => v) => `<option value="">${all}</option>` + vals.map((v) => `<option value="${esc(v)}">${esc(lab(v))}</option>`).join("");
  el.innerHTML = `<div class="cv-fond" data-x></div><div class="cv-box" role="dialog" aria-label="${_t("pc.cartesDuCsv")}">
    <header><span><b>${esc(title)}</b> <small id="cvCnt"></small>${sub ? `<small class="cv-sub">${esc(sub)}</small>` : ""}</span><button class="btn ghost sm" data-x>${_t("pc.fermer")}</button></header>
    <div class="cv-bar">
      <label class="find"><svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="7"/><path d="M21 21l-4.3-4.3"/></svg><input type="search" id="cvQ" placeholder="${_t("pc.nomDeCarteCode")}"></label>
      <select class="tsel" id="cvSet">${opt(_t("pc.toutesLesExtensions"), uniq((r) => r.it.set_name))}</select>
      <select class="tsel" id="cvCond">${opt(_t("pc.tousLesEtats"), uniq((r) => r.it.condition || "—"))}</select>
      <select class="tsel" id="cvLang">${opt(_t("pc.toutesLesLangues"), uniq((r) => langView(r.it)), (v) => LANG_SHORT[v] || v)}</select>
      ${V.rows.some((r) => r.tags?.length) ? `<select class="tsel" id="cvTag">${opt(_t("pc.tousLesStatuts"), [...new Set(V.rows.flatMap((r) => r.tags || []))].sort(nat.compare), (v) => TAG_TXT[v] || v)}<option value="__ok">${_t("pc.sansRemarque")}</option></select>` : ""}
      <select class="tsel" id="cvPrice"><option value="">${_t("pc.tousLesPrix")}</option><option value="sans">${_t("pc.sansPrix2")}</option><option value="avec">${_t("pc.avecPrix")}</option></select>
      <label class="find comf"><svg viewBox="0 0 24 24"><path d="M3 12V4h8l10 10-8 8z"/><circle cx="7.5" cy="8" r="1.5"/></svg><input id="cvCom" list="cvComL" placeholder="${_t("pc.commentaire3")}"></label><datalist id="cvComL">${uniq((r) => r.it.comment).map((c) => `<option value="${esc(c)}">`).join("")}</datalist>
      <select class="tsel" id="cvSort"><option value="csv">${_t("pc.ordreDuCsv")}</option><option value="name">${_t("pc.nom")}</option><option value="com">${_t("pc.commentaire2")}</option><option value="set">${_t("pc.extension2")}</option><option value="pa">${_t("pc.prixCroissant")}</option><option value="pd">${_t("pc.prixDecroissant")}</option><option value="qd">${_t("pc.quantiteDecroissante")}</option></select>
    </div>
    <div class="cv-grid" id="cvGrid"></div>
    <footer><span class="faint" id="cvInfo"></span>
      <div class="cv-pg"><button class="btn ghost sm" data-pg="first" title="${_t("pc.premierePage")}">«</button><button class="btn ghost sm" data-pg="-1">${_t("pc.precedente")}</button>
        ${_t("pc.page3")} <input id="cvPn" type="number" min="1" value="1"> <span id="cvPt" class="faint"></span>
        <button class="btn ghost sm" data-pg="1">${_t("pc.suivante")}</button><button class="btn ghost sm" data-pg="last" title="${_t("pc.dernierePage")}">»</button></div>
      <label class="faint">${_t("pc.parPage")} <select class="tsel" id="cvPer"><option>24</option><option selected>48</option><option>96</option></select></label></footer></div>`;
  el.hidden = false; void el.offsetWidth; el.classList.add("on");
  draw(); $("cvQ").focus();
}
export const csvCardsOpen = () => !!$("csvc") && !$("csvc").hidden;
function close() { const el = $("csvc"); if (!el) return; el.classList.remove("on"); setTimeout(() => { if (!el.classList.contains("on")) el.hidden = true; }, 220); }

function filtered() {
  const q = low($("cvQ").value), set = $("cvSet").value, cond = $("cvCond").value, lang = $("cvLang").value, tag = $("cvTag")?.value || "", pr = $("cvPrice").value, com = low($("cvCom").value);
  let v = V.rows.filter(({ it, tags = [] }) =>
    (!q || low(it.name).includes(q) || low(it.extra?.nameEN).includes(q) || low(it.extra?.nameFR).includes(q) || low(it.code || it.card_key).includes(q)) &&
    (!set || it.set_name === set) && (!cond || (it.condition || "—") === cond) && (!lang || langView(it) === lang) &&
    (!tag || (tag === "__ok" ? !tags.length : tags.includes(tag))) && (!pr || (pr === "sans" ? !(it.price > 0) : it.price > 0)) && (!com || low(it.comment).includes(com)));
  const cmp = { name: (a, b) => nat.compare(a.it.name, b.it.name),
    com: (a, b) => (!a.it.comment) - (!b.it.comment) || nat.compare(a.it.comment || "", b.it.comment || "") || nat.compare(a.it.name, b.it.name),
    set: (a, b) => nat.compare(a.it.set_name || "", b.it.set_name || "") || nat.compare(a.it.card_key, b.it.card_key),
    pa: (a, b) => (a.it.price || 0) - (b.it.price || 0), pd: (a, b) => (b.it.price || 0) - (a.it.price || 0), qd: (a, b) => b.it.qty - a.it.qty }[$("cvSort").value];
  return cmp ? v.slice().sort(cmp) : v;
}
/* remarques en étiquettes courtes (texte complet au survol) */
/** Libellés affichés des remarques (les remarques elles-mêmes restent en français : ce sont des identifiants). */
const TAG_TXT = { "Sans identifiant Cardmarket": _t("pc.sansIdentifiantCardmarket2"), "Sans état (exportée en NM)": _t("pc.sansEtatExporteeEnNm"), "Déjà en vente ailleurs": _t("pc.dejaEnVenteAilleurs"), "Inconnue dans la base": _t("pc.inconnueDansLaBase"), "Plusieurs versions possibles": _t("pc.plusieursVersionsPossibles"), "Déjà dans ma collection": _t("pc.dejaDansMaCollection"), "Sans prix": _t("pc.sansPrix2"), "Sans état": _t("pc.sansEtat2") };
const SHORT = { "Sans identifiant Cardmarket": _t("pc.sansId"), "Sans état (exportée en NM)": _t("pc.sansEtat2"), "Déjà en vente ailleurs": _t("pc.enVenteAilleurs"), "Inconnue dans la base": _t("pc.inconnue"), "Plusieurs versions possibles": _t("pc.plusieursVersions"), "Déjà dans ma collection": _t("pc.dejaLa") };
const tile = ({ it, tags = [] }) => `<div class="cv-t">
  <a class="cv-im" href="${esc(cmLink(it))}" target="_blank" rel="noopener noreferrer" title="${_t("pc.ouvrirLaFicheCardmarketAvec")}">${imgTag(it, "", true)}
    ${it.code || it.card_key ? `<span class="b b1">${esc(it.code || it.card_key)}</span>` : ""}<span class="b b2">${it.qty}x</span>
    <span class="b b3">${condBadge(it.condition)}<i>${esc(LANG_SHORT[langView(it)] || langView(it) || "")}</i></span>
    <span class="b b4${it.price > 0 ? "" : " np"}">${it.price > 0 ? eur(it.price) : _t("pc.sansPrix")}</span>${tags.filter((t) => t !== "Sans prix").length ? `<span class="b5s">${tags.filter((t) => t !== "Sans prix").map((t) => `<span class="b5" title="${esc(TAG_TXT[t] || t)}">${esc(SHORT[t] || TAG_TXT[t] || t)}</span>`).join("")}</span>` : ""}</a>
  <div class="cv-ft"><b title="${esc(nameIn(it))}">${esc(nameIn(it) || it.card_key)}</b>
    <small>${esc(it.set_name || "")} ${rarIcon(it.rarity, it.game)}${it.first_ed ? _t("pc.1reEd") : ""}${foilIcon(it)}${it.signed ? _t("pc.signee2") : ""}</small>
    ${it.comment ? `<span class="cv-com" title="${esc(it.comment)}">${esc(it.comment)}</span>` : ""}
    ${tags.length > 1 ? `<small class="cv-tags">${tags.map((x) => esc(TAG_TXT[x] || x)).join(" · ")}</small>` : ""}</div></div>`;
function draw() {
  const v = filtered(), per = +$("cvPer").value, pages = Math.max(1, Math.ceil(v.length / per));
  V.page = Math.min(Math.max(1, V.page), pages);
  const a = (V.page - 1) * per, part = v.slice(a, a + per);
  $("cvGrid").innerHTML = part.length ? part.map(tile).join("") : '<div class="empty">' + _t("pc.aucuneCarteNeCorrespond") + '</div>'; $("cvGrid").scrollTop = 0;
  $("cvCnt").textContent = _t("pc.ligneCartes2", v.length, v.length > 1 ? "s" : "", v.length !== V.rows.length ? " sur " + V.rows.length : "", v.reduce((s, r) => s + r.it.qty, 0));
  $("cvPn").value = V.page; $("cvPn").max = pages; $("cvPt").textContent = "/ " + pages;
  $("csvc").querySelectorAll('[data-pg="first"],[data-pg="-1"]').forEach((b) => b.disabled = V.page <= 1);
  $("csvc").querySelectorAll('[data-pg="last"],[data-pg="1"]').forEach((b) => b.disabled = V.page >= pages);
  $("cvInfo").textContent = part.length ? _t("pc.cartes", a + 1, a + part.length) : "";
}
function mount(el) {
  el.addEventListener("click", (e) => {
    if (e.target.closest("[data-x]")) { close(); return; }
    const p = e.target.closest("[data-pg]"); if (p) { const k = p.dataset.pg; V.page = k === "first" ? 1 : k === "last" ? 1e9 : V.page + +k; draw(); }
  });
  let t; el.addEventListener("input", (e) => { if (e.target.id === "cvPn") { V.page = +e.target.value || 1; clearTimeout(t); t = setTimeout(draw, 300); return; } if (e.target.closest(".cv-bar")) { V.page = 1; clearTimeout(t); t = setTimeout(draw, 150); } });
  el.addEventListener("change", (e) => { if (e.target.id === "cvPer") { V.page = 1; draw(); } });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && csvCardsOpen()) { e.stopPropagation(); close(); } }, true);
}
