/* SkanR — accord donné à une IA (autoriser.html). Supabase Auth y envoie l'utilisateur avec ?authorization_id=…
   L'utilisateur choisit les droits (table ia_acces), puis l'accord est donné à Supabase, qui renvoie vers l'IA. */
import { _t } from "../i18n/i18n.js?v=1";
import { sb, esc } from "./store.js";
import { auth } from "./ia.js";

const box = document.getElementById("iaBox"), CLE = "skanr-ia-demande";
const p = new URLSearchParams(location.search).get("authorization_id");
if (p) sessionStorage.setItem(CLE, p);
const id = p || sessionStorage.getItem(CLE);
const dire = (k, ...a) => { box.innerHTML = `<p>${_t(k, ...a.map(esc))}</p>`; };
/* adresses de retour des IA connues : sous-domaines compris */
const CONNUES = ["claude.ai", "claude.com", "chatgpt.com", "openai.com"];

function partir(u) {   // jamais d'adresse qui exécuterait du code dans la page
  let x; try { x = new URL(u); } catch { return dire("pc.iaAutExpire"); }
  if (/^(javascript|data|blob|vbscript|file):$/i.test(x.protocol)) return dire("pc.iaAutExpire");
  sessionStorage.removeItem(CLE); dire("pc.iaRenvoi"); location.assign(x.href);
}

function connexion() {
  box.innerHTML = `<p>${_t("pc.iaAutConnexion")}</p><form><label class="f">${_t("pc.iaMail")}<input class="in2" type="email" autocomplete="email" required></label><label class="f">${_t("pc.iaMdp")}<input class="in2" type="password" autocomplete="current-password" required></label>
    <div class="ia-err" role="alert"></div><button class="btn primary" style="width:100%">${_t("pc.iaSeConnecter")}</button></form><div class="ia-ou"><button class="btn ghost" data-p="google">Google</button><button class="btn ghost" data-p="discord">Discord</button></div>`;
  const f = box.querySelector("form"), [m, w] = f.querySelectorAll("input");
  f.onsubmit = async (e) => { e.preventDefault(); const b = f.querySelector("button"); b.disabled = true; const { error } = await sb.auth.signInWithPassword({ email: m.value.trim(), password: w.value }); b.disabled = false;
    if (error) f.querySelector(".ia-err").textContent = /invalid/i.test(error.message) ? _t("pc.mailOuMotDePasse") : error.message; else demande(); };
  box.querySelectorAll("[data-p]").forEach((b) => { b.onclick = () => sb.auth.signInWithOAuth({ provider: b.dataset.p, options: { redirectTo: location.origin + location.pathname } }); });
}

async function demande() {
  dire("pc.iaChargement");
  let d; try { d = await auth("GET", "oauth/authorizations/" + encodeURIComponent(id)); }
  catch (e) { return e.status === 401 ? connexion() : e.status >= 400 && e.status < 500 ? dire("pc.iaAutExpire") : dire("pc.iaAutErreur", e.message); }
  if (d.redirect_url && !d.authorization_id) return partir(d.redirect_url);   // déjà autorisée
  const nom = (d.client?.name || "IA").slice(0, 60), u = (() => { try { return new URL(d.redirect_uri); } catch { return null; } })(), hote = u?.host || u?.protocol || "?";
  const local = !!u && /^(localhost|127\.0\.0\.1|\[::1\])$/.test(u.hostname), connue = u?.protocol === "https:" && CONNUES.some((c) => u.hostname === c || u.hostname.endsWith("." + c));
  box.innerHTML = `<h1>${_t("pc.iaAutDemande", esc(nom))}</h1><p>${_t("pc.iaAutCompte", esc(d.user?.email || ""))} · <button class="lnk" id="iaAutre">${_t("pc.iaAutreCompte")}</button></p>
    <p${connue ? "" : ' class="ia-warn"'}>${local ? _t("pc.iaAutLocal") : _t(connue ? "pc.iaAutRetour" : "pc.iaAutInconnu", esc(hote))}</p>
    <label class="ia-mode"><input type="radio" name="m" value="lecture" checked><span><b>${_t("pc.iaLecture")}</b><small>${_t("pc.iaLectureAide")}</small></span></label>
    <label class="ia-mode"><input type="radio" name="m" value="modif"><span><b>${_t("pc.iaModif")}</b><small>${_t("pc.iaModifAide")}</small></span></label>
    <p style="margin-top:14px">${_t("pc.iaAutJamais")}</p><div class="ia-err" role="alert"></div>
    <div class="ia-act"><button class="btn ghost" id="iaNon">${_t("pc.iaRefuser")}</button><button class="btn primary" id="iaOui">${_t("pc.iaAutoriser")}</button></div>`;
  const non = document.getElementById("iaNon"), oui = document.getElementById("iaOui"), err = box.querySelector(".ia-err");
  document.getElementById("iaAutre").onclick = async () => { await sb.auth.signOut({ scope: "local" }); connexion(); };
  const repondre = async (action) => {
    non.disabled = oui.disabled = true; err.textContent = "";
    try {
      if (action === "approve") {
        const { error } = await sb.from("ia_acces").upsert({ client_id: d.client.id, nom, mode: box.querySelector("[name=m]:checked").value, updated_at: new Date().toISOString() }, { onConflict: "user_id,client_id" });
        if (error) throw error;
      }
      const r = await auth("POST", `oauth/authorizations/${encodeURIComponent(id)}/consent`, { action });
      partir(r.redirect_url);
    } catch (e) {
      if (action === "approve") await sb.from("ia_acces").delete().eq("client_id", d.client.id);   // pas d'accord, pas de droits
      err.textContent = _t("pc.iaAutErreur", e.message || e); non.disabled = oui.disabled = false;
    }
  };
  non.onclick = () => repondre("deny"); oui.onclick = () => repondre("approve");
}

if (window.top !== window.self) box.textContent = "";   // jamais dans le cadre d'un autre site
else if (!id || !/^[\w-]{1,200}$/.test(id)) dire("pc.iaAutRien");
else { const { data } = await sb.auth.getSession(); data.session ? demande() : connexion(); }
