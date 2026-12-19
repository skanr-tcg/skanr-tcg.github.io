/* Langue du site (FR / EN) : même choix que l'appli (localStorage « skanr-lang »), gardé aussi dans le compte
   (user_metadata.ui_lang) pour le retrouver sur un autre appareil. */
import { LANG, setLang, langChosen } from "../i18n/i18n.js?v=1";
import { sb } from "./store.js";

const sel = document.getElementById("rgLang");
if (sel) {
  sel.value = LANG;
  sel.addEventListener("change", async () => {
    const v = sel.value;
    try { const { data } = await sb.auth.getUser(); if (data?.user) await sb.auth.updateUser({ data: { ui_lang: v } }); } catch { /* hors ligne : le choix reste sur ce navigateur */ }
    setLang(v);
  });
}
/** À la connexion : le compte donne la langue si ce navigateur n'en a pas encore choisi ; sinon le choix d'ici va dans le compte. */
sb.auth.onAuthStateChange((ev, session) => {
  const u = session?.user;
  if (!u) return;
  const acc = u.user_metadata?.ui_lang;
  if (acc && acc !== LANG && !langChosen()) setLang(acc);
  else if (langChosen() && acc !== LANG) sb.auth.updateUser({ data: { ui_lang: LANG } }).catch(() => {});
});
