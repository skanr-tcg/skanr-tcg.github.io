/* SkanR sur ordinateur — Réglages › Connexions › Ton IA : les IA reliées au compte, leurs droits, couper l'accès.
   Droits : table ia_acces (supabase/schema-ia.sql) ; accord OAuth : Supabase Auth (/user/oauth/grants).
   La version de supabase-js du site n'a pas encore ces appels : ils sont faits ici directement. */
import { _t, LOCALE } from "../i18n/i18n.js?v=1";
import { $, esc, toast, sb, ask } from "./store.js";
import { enLigne } from "./ia-commun.js";

/** Appel à Supabase Auth avec la session du site ; lève une erreur { status } si refusé. */
export async function auth(methode, chemin, corps) {
  const { data } = await sb.auth.getSession(), t = data.session?.access_token;
  if (!t) throw Object.assign(new Error("session"), { status: 401 });
  const r = await fetch(`${sb.supabaseUrl}/auth/v1/${chemin}`, { method: methode, headers: { apikey: sb.supabaseKey, authorization: `Bearer ${t}`, "content-type": "application/json" }, body: corps && JSON.stringify(corps) });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(d.msg || d.error_description || d.message || String(r.status)), { status: r.status });
  return d;
}

let verifie = null;
export async function renderIa() {
  const sec = $("rgIaSec"), box = $("rgIa"); if (!sec) return;
  if (!(await (verifie ||= enLigne()))) { verifie = null; sec.hidden = true; return; }   // pas encore mis en ligne : rien à montrer
  sec.hidden = false;
  const { data, error } = await sb.from("ia_acces").select("client_id,nom,mode,created_at").order("created_at");
  const guide = `<p style="margin:12px 0 0"><a class="btn ghost sm" href="ia.html">${_t("pc.iaRgGuide")}</a></p>`;
  if (error) { box.innerHTML = `<p class="faint">${esc(_t("pc.iaRgIndispo", error.message))}</p>${guide}`; return; }
  box.innerHTML = (data.length ? `<div class="shlist">${data.map((a) => `<div class="shrow" data-ia="${esc(a.client_id)}"><b>${esc(a.nom)}</b><small class="faint">${_t("pc.iaRgDepuis", new Date(a.created_at).toLocaleDateString(LOCALE))}</small>
      <select class="tsel" aria-label="${esc(a.nom)}"><option value="lecture"${a.mode === "lecture" ? " selected" : ""}>${_t("pc.iaLecture")}</option><option value="modif"${a.mode === "modif" ? " selected" : ""}>${_t("pc.iaModif")}</option></select>
      <button class="lnk del">${_t("pc.iaRgCouper")}</button></div>`).join("")}</div>` : `<p class="faint">${_t("pc.iaRgAucune")}</p>`) + guide;
  box.querySelectorAll("[data-ia]").forEach((l) => {
    const a = data.find((x) => x.client_id === l.dataset.ia), s = l.querySelector("select");
    s.onchange = async () => {
      const { error: e } = await sb.from("ia_acces").update({ mode: s.value, updated_at: new Date().toISOString() }).eq("client_id", a.client_id);
      if (e) { toast(esc(_t("pc.iaAutErreur", e.message))); s.value = a.mode; } else { a.mode = s.value; toast(esc(_t("pc.iaRgChange", s.selectedOptions[0].textContent))); }
    };
    l.querySelector("button").onclick = async () => {
      if (!(await ask(_t("pc.iaRgCouperQ", a.nom), { ok: _t("pc.iaRgCouper"), danger: true }))) return;
      // d'abord nos droits (effet immédiat), puis l'accord OAuth
      const { error: e } = await sb.from("ia_acces").delete().eq("client_id", a.client_id);
      if (e) { toast(esc(_t("pc.iaAutErreur", e.message))); return; }
      await auth("DELETE", "user/oauth/grants?client_id=" + encodeURIComponent(a.client_id)).catch((x) => console.warn("accord OAuth :", x.message));
      toast(_t("pc.iaRgCoupe")); renderIa();
    };
  });
}
