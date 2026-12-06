/* SkanR sur ordinateur — page Collection (phase 0).
   Même compte et même base Supabase que l'appli (table collection_items, voir supabase/schema-site.sql).
   Les sessions de scan de l'appli (scan_sessions) ne sont jamais modifiées : on en copie les cartes à la demande. */
import { GAMES, loadGame, dataFor, cardImage, cardImageAlt, cmPrice, candidatesFor, LANG_SHORT } from "../core/games.js";

const SUPA_URL = "https://rolyrskjpqlbsiirskko.supabase.co";
const SUPA_KEY = "sb_publishable_k30We2l_8JEPLvNjlxihgg_8lt2vdAd";   // clé publique : la sécurité vient des règles de chaque table
const sb = window.supabase.createClient(SUPA_URL, SUPA_KEY, {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, flowType: "implicit", storageKey: "cs-auth" },   // même session que l'appli
});

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const eur = (v) => v == null ? "—" : v.toLocaleString("fr-FR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + " €";
let tt; const toast = (h) => { const t = $("toast"); t.innerHTML = h; t.classList.add("show"); clearTimeout(tt); tt = setTimeout(() => t.classList.remove("show"), 2600); };
const ST = { collection: "Collection", avendre: "À vendre", cm: "Cardmarket", ebay: "eBay", vinted: "Vinted", vendu: "Vendue" };
const CONDS = ["MT", "NM", "EX", "GD", "LP", "PL", "PO"];

/* icônes de rareté : celles des maquettes (dépôt privé, local) si elles sont là, sinon le nom en texte */
const RAR_KEY = { "Common": "C", "Short Print": "C", "Reprint": "C", "Rare": "R", "Super Rare": "SR", "Ultra Rare": "UR", "Secret Rare": "SE", "Prismatic Secret Rare": "SE", "Gold Rare": "GR", "Mosaic Rare": "MR", "Collector's Rare": "Collectors Rare" };
const rarIcon = (r) => { if (!r) return ""; const k = /Parallel Rare/.test(r) ? "Parallel Rare" : (RAR_KEY[r] || r), d = (window.RARETES || {})[k];
  return d ? `<svg class="rari" viewBox="0 0 16 16" role="img" aria-label="${esc(r)}"><title>${esc(r)}</title>${d.map(([f, p]) => `<path fill="${f}" d="${p}"/>`).join("")}</svg>` : `<small>${esc(r)}</small>`; };
const rs = document.createElement("script"); rs.src = "../web/maquette-raretes.js"; rs.onload = () => render(); document.head.append(rs);

let user = null, items = [], sessions = [], tab = "all", gameF = "", page = 1;
const PER = 50;

/* ================= connexion ================= */
async function start() {
  const { data } = await sb.auth.getSession();
  user = data.session?.user || null;
  $("login").hidden = !!user; $("app").hidden = !user;
  if (user) { $("who").textContent = user.email || ""; await load(); }
}
sb.auth.onAuthStateChange((ev) => { if (ev === "SIGNED_IN" || ev === "SIGNED_OUT") start(); });
$("lgForm").onsubmit = async (e) => {
  e.preventDefault(); $("lgErr").textContent = "";
  const { error } = await sb.auth.signInWithPassword({ email: $("lgMail").value.trim(), password: $("lgPass").value });
  if (error) $("lgErr").textContent = /invalid/i.test(error.message) ? "E-mail ou mot de passe incorrect." : error.message;
};
document.querySelectorAll("[data-provider]").forEach((b) => b.onclick = () => sb.auth.signInWithOAuth({ provider: b.dataset.provider, options: { redirectTo: location.origin + location.pathname } }));
$("logout").onclick = () => sb.auth.signOut();

/* ================= données ================= */
async function load() {
  $("loadbar").hidden = false; $("syncTxt").textContent = "Chargement…";
  const all = []; let from = 0;
  for (;;) {   // par paquets de 1000 (limite de Supabase)
    const { data, error } = await sb.from("collection_items").select("*").eq("deleted", false).order("created_at", { ascending: false }).range(from, from + 999);
    if (error) { toast("Collection indisponible : " + esc(error.message)); break; }
    all.push(...data); if (data.length < 1000) break; from += 1000;
  }
  items = all;
  const { data: ss } = await sb.from("scan_sessions").select("id,name,created_at,updated_at,deleted").eq("deleted", false).order("updated_at", { ascending: false });
  sessions = ss || [];
  // bases des jeux présents : images et cotes
  await Promise.all([...new Set(items.map((i) => i.game))].map((g) => loadGame(g).catch(() => null)));
  $("loadbar").hidden = true; $("syncTxt").textContent = `Synchronisé · ${new Date().toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })}`;
  banner(); render();
}
const done = () => new Set(items.map((i) => i.source).filter((s) => s.startsWith("session:")).map((s) => s.slice(8)));
function banner() {
  const left = sessions.filter((s) => !done().has(s.id));
  $("banner").hidden = !left.length;
  $("bTitle").textContent = items.length ? `${left.length} session${left.length > 1 ? "s" : ""} de scan pas encore rangée${left.length > 1 ? "s" : ""}` : "Ta collection est vide : range tes sessions de scan";
  $("bSub").textContent = "Les cartes scannées dans l'appli sont copiées ici ; les sessions restent dans l'appli.";
}

/* ---- ranger des sessions dans la collection ---- */
const toRow = (it, sid) => ({
  id: it.id, game: GAMES[it.game] ? it.game : "ygo", card_key: it.key || it.code || "?", code: it.code || "",
  cm_id: typeof it.cm === "number" && it.cm ? it.cm : null,
  name: (it.lang === "French" ? it.nameFR || it.nameEN : it.nameEN || it.nameFR) || "", set_name: it.set || "", rarity: it.rarity || "",
  lang: it.lang || "French", condition: CONDS.includes(it.condition) ? it.condition : null,
  first_ed: !!it.firstEd, signed: !!it.signed, foil: !!it.foil, qty: Math.max(0, +it.qty || 1),
  price: parseFloat(String(it.price || "").replace(",", ".")) || null, comment: it.comment || "", status: "collection",
  source: "session:" + sid, extra: { card: it.card ?? null, nameEN: it.nameEN || "", nameFR: it.nameFR || "", cm: Array.isArray(it.cm) ? it.cm : undefined, sealed: it.sealed || undefined },
  created_at: new Date(it.createdAt || Date.now()).toISOString(), updated_at: new Date().toISOString(), deleted: false,
});
$("bGo").onclick = () => {
  const d = done();
  $("sessPick").innerHTML = sessions.map((s) => `<label><input type="checkbox" value="${esc(s.id)}"${d.has(s.id) ? " disabled" : " checked"}><span><b>${esc(s.name || "Session sans nom")}</b><br><small>${new Date(s.updated_at).toLocaleDateString("fr-FR", { day: "numeric", month: "long", year: "numeric" })}</small></span>${d.has(s.id) ? '<span class="done">déjà rangée ✓</span>' : ""}</label>`).join("");
  $("mSess").classList.add("show");
};
document.querySelectorAll("[data-close]").forEach((b) => b.onclick = () => b.closest(".modal").classList.remove("show"));
$("sessGo").onclick = async () => {
  const ids = [...$("sessPick").querySelectorAll("input:checked:not(:disabled)")].map((i) => i.value);
  if (!ids.length) return;
  $("sessGo").disabled = true; $("sessGo").textContent = "Rangement…";
  let n = 0;
  try {
    for (let i = 0; i < ids.length; i += 10) {
      const { data, error } = await sb.from("scan_sessions").select("id,items").in("id", ids.slice(i, i + 10));
      if (error) throw error;
      const rows = data.flatMap((s) => (s.items || []).filter((it) => it && it.id && (it.key || it.code)).map((it) => toRow(it, s.id)));
      for (let k = 0; k < rows.length; k += 500) {
        const { error: e2 } = await sb.from("collection_items").upsert(rows.slice(k, k + 500), { onConflict: "id", ignoreDuplicates: true });
        if (e2) throw e2;
      }
      n += rows.length;
    }
    $("mSess").classList.remove("show"); toast(`${n} carte${n > 1 ? "s" : ""} rangée${n > 1 ? "s" : ""} dans ta collection`); await load();
  } catch (e) { toast("Rangement interrompu : " + esc(e.message || e)); }
  $("sessGo").disabled = false; $("sessGo").textContent = "Ranger";
};

/* ---- modifier une carte (enregistré tout de suite) ---- */
const pending = new Map(); let saveT;
function patch(it, ch) {
  Object.assign(it, ch, { updated_at: new Date().toISOString() });
  pending.set(it.id, { ...(pending.get(it.id) || {}), ...ch, updated_at: it.updated_at });
  clearTimeout(saveT); saveT = setTimeout(flush, 500); $("syncTxt").textContent = "Enregistrement…";
}
async function flush() {
  const todo = [...pending]; pending.clear();
  for (const [id, ch] of todo) { const { error } = await sb.from("collection_items").update(ch).eq("id", id); if (error) { toast("Non enregistré : " + esc(error.message)); return; } }
  $("syncTxt").textContent = "Enregistré · synchronisé";
}

/* ================= affichage ================= */
/* version de la carte dans la base du jour : par son code et sa rareté (le numéro gardé au scan peut manquer
   quand plusieurs versions étaient possibles, ou avoir changé depuis : la base est renumérotée chaque nuit) */
const VER = new Map();
function version(it) {
  const k = it.game + "|" + it.card_key + "|" + it.rarity + "|" + (it.extra?.card ?? "");
  if (VER.has(k)) return VER.get(k);
  if (!dataFor(it.game)) return null;                       // base pas encore chargée : on réessaiera
  const cs = candidatesFor(it.card_key, it.game);
  const c = cs.find((x) => x.rarity === it.rarity) || cs.find((x) => x.card === it.extra?.card) || cs[0] || null;
  VER.set(k, c); return c;
}
const cote = (it) => cmPrice(it.cm_id || it.extra?.cm || version(it)?.cm)?.lo ?? null;
const cardOf = (it) => { const c = version(it); return c ? c.card : it.extra?.card ?? null; };
const img = (it) => { const card = cardOf(it); return card != null ? cardImage(it.game, card) : ""; };
const imgAlt = (it) => { const card = cardOf(it); return card != null ? cardImageAlt(it.game, card) : ""; };
function visible() {
  const q = $("q").value.trim().toLowerCase(), cq = $("fcom").value.trim().toLowerCase();
  const r = items.filter((it) => (!gameF || it.game === gameF)
    && (tab === "all" || (tab === "sale" ? ["cm", "ebay", "vinted"].includes(it.status) : it.status === tab))
    && (!q || `${it.name} ${it.extra?.nameEN || ""} ${it.extra?.nameFR || ""} ${it.code} ${it.set_name} ${it.comment}`.toLowerCase().includes(q))
    && (!cq || it.comment.toLowerCase().includes(cq)));
  const s = $("sort").value, nat = new Intl.Collator("fr", { numeric: true });
  return r.sort({ add: (a, b) => b.created_at.localeCompare(a.created_at), trend: (a, b) => (cote(b) ?? -1) - (cote(a) ?? -1), name: (a, b) => nat.compare(a.name, b.name),
    set: (a, b) => nat.compare(a.set_name, b.set_name) || nat.compare(a.code, b.code), com: (a, b) => (!a.comment) - (!b.comment) || nat.compare(a.comment, b.comment) }[s]);
}
function render() {
  if (!user) return;
  const live = items.filter((i) => i.status !== "vendu"), n = live.reduce((s, i) => s + i.qty, 0);
  $("navCount").textContent = n.toLocaleString("fr-FR"); $("sCards").textContent = n.toLocaleString("fr-FR");
  const val = live.reduce((s, i) => s + (cote(i) || 0) * i.qty, 0); $("sValue").textContent = val ? eur(Math.round(val)) : "—";
  $("sSale").textContent = items.filter((i) => ["avendre", "cm", "ebay", "vinted"].includes(i.status)).length;
  const gs = [...new Set(items.map((i) => i.game))];
  $("games").innerHTML = [`<button class="${gameF ? "" : "on"}" data-g="">Tous</button>`, ...gs.map((g) => `<button class="${gameF === g ? "on" : ""}" data-g="${g}">${esc(GAMES[g]?.name || g)}</button>`)].join("");
  const cnt = (k) => items.filter((it) => (!gameF || it.game === gameF) && (k === "all" || (k === "sale" ? ["cm", "ebay", "vinted"].includes(it.status) : it.status === k))).length;
  $("tabs").innerHTML = [["all", "Tout"], ["collection", "Collection"], ["avendre", "À vendre"], ["sale", "En vente"], ["vendu", "Vendues"]].map(([k, l]) => `<button data-tab="${k}" class="${tab === k ? "on" : ""}">${l}<span class="c">${cnt(k)}</span></button>`).join("");
  const coms = [...new Set(items.map((i) => i.comment).filter(Boolean))].sort(); $("comlist").innerHTML = coms.map((c) => `<option value="${esc(c)}">`).join("");
  const rows = visible(), pages = Math.max(1, Math.ceil(rows.length / PER)); page = Math.min(page, pages);
  if (!items.length) { $("list").innerHTML = `<div class="empty"><b>Aucune carte pour l'instant</b>Range tes sessions de scan avec le bandeau ci-dessus, ou scanne des cartes avec l'appli.</div>`; return; }
  $("list").innerHTML = `<div class="tablewrap"><table><thead><tr><th></th><th>Carte</th><th>Extension</th><th>État · langue</th><th class="r">Qté</th><th class="r">Cote</th><th class="r">Mon prix</th><th>Statut</th><th>Rangement</th></tr></thead><tbody>
    ${rows.slice((page - 1) * PER, page * PER).map((it) => { const c = cote(it), im = img(it);
      return `<tr data-id="${esc(it.id)}"><td>${im ? `<img class="thumb" src="${esc(im)}" alt="" loading="lazy" referrerpolicy="no-referrer"${imgAlt(it) ? ` data-alt="${esc(imgAlt(it))}"` : ""} onerror="if(this.dataset.alt){this.src=this.dataset.alt;this.dataset.alt=''}else this.style.visibility='hidden'">` : '<span class="thumb"></span>'}</td>
      <td><div class="cname"><b title="${esc(it.name)}">${esc(it.name || it.card_key)}</b><small>${esc(it.code || it.card_key)}${it.first_ed ? '<span class="ed">1re</span>' : ""}</small></div></td>
      <td><div class="cname"><span class="set" title="${esc(it.set_name)}">${esc(it.set_name)}</span><span class="rar">${rarIcon(it.rarity)}</span></div></td>
      <td>${it.condition ? `<span class="cmc cmc-${it.condition}">${it.condition}</span>` : '<span class="faint" style="color:var(--faint)">—</span>'} <span class="lng">${LANG_SHORT[it.lang] || esc(it.lang)}</span></td>
      <td class="r"><span class="qty"><button data-q="-1">−</button><span>${it.qty}</span><button data-q="1">+</button></span></td>
      <td class="r">${c != null ? `<span class="trend">${eur(c)}</span>` : '<span style="color:var(--faint)">—</span>'}</td>
      <td class="r"><input class="pin" data-price value="${it.price != null ? Number(it.price).toLocaleString("fr-FR", { minimumFractionDigits: 2 }) : ""}" placeholder="—"></td>
      <td><select class="stsel" data-st>${Object.entries(ST).map(([k, l]) => `<option value="${k}"${it.status === k ? " selected" : ""}>${l}</option>`).join("")}</select></td>
      <td><div class="cname"><span class="loc${it.comment ? "" : " none"}">${it.comment ? "Comm. « " + esc(it.comment) + " »" : "Non rangée"}</span></div></td></tr>`; }).join("")}
    </tbody></table></div>
    <div class="tfoot">${rows.length} lignes · ${rows.reduce((s, i) => s + i.qty, 0)} cartes<div class="pager">${Array.from({ length: Math.min(pages, 30) }, (_, i) => `<button data-page="${i + 1}" class="${i + 1 === page ? "on" : ""}">${i + 1}</button>`).join("")}</div></div>`;
}
$("tabs").onclick = (e) => { const b = e.target.closest("[data-tab]"); if (b) { tab = b.dataset.tab; page = 1; render(); } };
$("games").onclick = (e) => { const b = e.target.closest("[data-g]"); if (b) { gameF = b.dataset.g; page = 1; render(); } };
["q", "fcom"].forEach((id) => $(id).addEventListener("input", () => { page = 1; render(); }));
$("sort").onchange = render;
$("list").addEventListener("click", (e) => {
  const pg = e.target.closest("[data-page]"); if (pg) { page = +pg.dataset.page; render(); $("content").scrollTo({ top: 0 }); return; }
  const q = e.target.closest("[data-q]"); if (!q) return;
  const it = items.find((x) => x.id === q.closest("tr").dataset.id); patch(it, { qty: Math.max(0, it.qty + +q.dataset.q) }); render();
});
$("list").addEventListener("change", (e) => {
  const tr = e.target.closest("tr[data-id]"); if (!tr) return; const it = items.find((x) => x.id === tr.dataset.id);
  if ("price" in e.target.dataset) { const v = parseFloat(e.target.value.replace(",", ".")); patch(it, { price: isNaN(v) ? null : Math.round(v * 100) / 100 }); }
  if ("st" in e.target.dataset) patch(it, { status: e.target.value });
  render();
});

start();
