/* SkanR — guide « Relie ton IA » (ia.html) : onglets, boutons Copier, connecteur en ligne ou pas. */
import { _t } from "../i18n/i18n.js?v=1";
import { CONNECTEUR, enLigne } from "./ia-commun.js";
const $$ = (s) => [...document.querySelectorAll(s)], toast = document.getElementById("toast");
$$("[data-url]").forEach((e) => { e.textContent = CONNECTEUR; });
$$("[data-cc]").forEach((e) => { e.textContent = `claude mcp add --transport http skanr ${CONNECTEUR}`; });
$$("[data-cu]").forEach((e) => { e.textContent = JSON.stringify({ mcpServers: { skanr: { url: CONNECTEUR } } }); });
let t; const copier = async (txt) => { try { await navigator.clipboard.writeText(txt); toast.textContent = _t("pc.iaCopie"); toast.classList.add("show"); clearTimeout(t); t = setTimeout(() => toast.classList.remove("show"), 1600); } catch { /* le texte reste sélectionnable */ } };
$$("[data-cp]").forEach((b) => { b.onclick = () => copier(b.previousElementSibling.textContent); });
$$("[data-q]").forEach((b) => { b.onclick = () => copier(b.textContent); });
const tabs = $$("[role=tab]");
const choisir = (b, focus) => { for (const x of tabs) { const on = x === b; x.setAttribute("aria-selected", on); x.tabIndex = on ? 0 : -1; document.getElementById(x.getAttribute("aria-controls")).hidden = !on; } if (focus) b.focus(); history.replaceState(null, "", "#" + b.id.slice(2)); };
tabs.forEach((b, i) => { b.onclick = () => choisir(b); b.onkeydown = (e) => { const d = { ArrowRight: 1, ArrowLeft: -1 }[e.key]; if (d) { e.preventDefault(); choisir(tabs[(i + d + tabs.length) % tabs.length], true); } }; });
choisir(tabs.find((b) => "#" + b.id.slice(2) === location.hash) || tabs[0]);
enLigne().then((ok) => { document.getElementById("iaOff").hidden = ok; });
