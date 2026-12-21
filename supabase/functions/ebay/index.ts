/* SkanR — relais eBay (fonction Supabase « ebay »).
   Garde le Cert ID d'eBay côté serveur, relie le compte eBay de chaque utilisateur du site (OAuth) et
   transmet ses appels aux API de vente (annonces, commandes) avec un jeton toujours valide.

   Routes (https://<projet>.supabase.co/functions/v1/ebay/…) :
     POST /login       (connecté au site)  → { url } : page eBay où le vendeur donne son accord
     GET  /callback    (eBay y renvoie)    → enregistre les jetons, puis retour au site (#reglages?ebay=ok)
     GET  /status      (connecté au site)  → { connected, username, env }
     POST /disconnect  (connecté au site)  → oublie le compte eBay
     POST /api         (connecté au site)  → { method, path, query, body, lang, marketplace } relayé à eBay
     GET|POST /deletion                    → avis eBay de suppression de compte (obligatoire en production)

   Secrets (Supabase › Edge Functions › Secrets) :
     EBAY_ENV                 sandbox | production
     EBAY_CLIENT_ID           App ID
     EBAY_CLIENT_SECRET       Cert ID
     EBAY_RUNAME              nom du RuName (eBay Redirect URL name)
     EBAY_STATE_SECRET        texte au hasard (signe le paramètre state) ; à défaut, le Cert ID
     EBAY_VERIFICATION_TOKEN  32 à 80 caractères, le même que dans le portail eBay (suppressions de compte)
     EBAY_DELETION_ENDPOINT   adresse exacte de /deletion, telle que déclarée chez eBay
     SITE_URL                 retour par défaut, ex. https://skanr-tcg.github.io/pc/
   SUPABASE_URL, SUPABASE_ANON_KEY et SUPABASE_SERVICE_ROLE_KEY sont fournis par Supabase.
   Dans les réglages de la fonction, décocher « Verify JWT » : /callback et /deletion sont appelés par eBay ;
   les autres routes vérifient elles-mêmes la session du site. */

const env = (k: string) => (globalThis as any).Deno?.env.get(k) ?? "";
const isProd = () => env("EBAY_ENV") === "production";
const host = (h: "auth" | "api" | "apiz" | "apim") => `https://${h}.${isProd() ? "" : "sandbox."}ebay.com`;
const envName = () => (isProd() ? "production" : "sandbox");

const SCOPE = "https://api.ebay.com/oauth/api_scope";
const SCOPES = [SCOPE, `${SCOPE}/sell.inventory`, `${SCOPE}/sell.account`, `${SCOPE}/sell.fulfillment`, `${SCOPE}/commerce.identity.readonly`];
/* API que le site peut appeler (le reste est refusé) ; « apiz » = autre domaine chez eBay */
const ALLOWED = [/^\/buy\/browse\/v1\/item_summary\/search$/,   // offres en cours (fiche d'annonce de l'appli), lecture seule
  /^\/sell\/(inventory|account|fulfillment|metadata)\/v\d/, /^\/commerce\/(taxonomy|catalog)\/v\d/, /^\/commerce\/identity\/v\d/, /^\/commerce\/media\/v1/];
const APIZ = /^\/commerce\/identity\//;
const APIM = /^\/commerce\/media\//;   // hébergement des photos chez eBay (EPS), domaine apim
const ORIGINS = ["https://skanr-tcg.github.io", "http://localhost:8766", "http://localhost:8777", "http://127.0.0.1:8766"];

/* ---------- réponses ---------- */
function cors(req: Request): Record<string, string> {
  const o = req.headers.get("origin") || "";
  return ORIGINS.includes(o) ? { "access-control-allow-origin": o, "access-control-allow-headers": "authorization, content-type, apikey, x-client-info",
    "access-control-allow-methods": "GET, POST, OPTIONS", vary: "origin" } : {};
}
const json = (req: Request, data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json", ...cors(req) } });
const redirect = (url: string) => new Response(null, { status: 302, headers: { location: url } });

/* ---------- petits outils ---------- */
const b64u = (b: Uint8Array) => btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const unb64u = (s: string) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
async function hmac(data: string) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(env("EBAY_STATE_SECRET") || env("EBAY_CLIENT_SECRET")),
    { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return b64u(new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(data))));
}
/* state = données + signature : eBay le renvoie tel quel, on sait ainsi à quel compte du site rattacher le vendeur */
export async function makeState(u: string, r: string) {
  const d = b64u(new TextEncoder().encode(JSON.stringify({ u, r, t: Date.now() })));
  return `${d}.${await hmac(d)}`;
}
export async function readState(s: string) {
  const [d, sig] = (s || "").split(".");
  if (!d || !sig || sig !== await hmac(d)) return null;
  const o = JSON.parse(new TextDecoder().decode(unb64u(d)));
  return Date.now() - o.t < 30 * 60e3 ? o : null;
}
const safeReturn = (r: string) => {
  try { const u = new URL(r); if (ORIGINS.includes(u.origin)) return u.origin + u.pathname; } catch { /* adresse invalide */ }
  return env("SITE_URL") || "https://skanr-tcg.github.io/pc/";
};

/* ---------- base Supabase (clé de service) ---------- */
function sbHeaders(key: string, extra: Record<string, string> = {}) {
  return { apikey: key, ...(key.startsWith("eyJ") ? { authorization: `Bearer ${key}` } : {}), ...extra };
}
async function db(path: string, init: RequestInit = {}) {
  const key = env("SUPABASE_SERVICE_ROLE_KEY");
  const r = await fetch(`${env("SUPABASE_URL")}/rest/v1/${path}`, { ...init, headers: sbHeaders(key, { "content-type": "application/json", ...(init.headers as any) }) });
  if (!r.ok) throw new Error(`base : ${r.status} ${await r.text()}`);
  const t = await r.text();   // vide après un enregistrement (return=minimal) ou une suppression
  return t ? JSON.parse(t) : null;
}
const getAccount = async (uid: string) =>
  ((await db(`ebay_accounts?user_id=eq.${uid}&env=eq.${envName()}&select=*`)) as any[])[0] || null;
const saveAccount = (row: Record<string, unknown>) =>
  db("ebay_accounts?on_conflict=user_id,env", { method: "POST", headers: { prefer: "resolution=merge-duplicates,return=minimal" },
    body: JSON.stringify({ ...row, env: envName(), updated_at: new Date().toISOString() }) });
const dropAccount = (filter: string) => db(`ebay_accounts?${filter}&env=eq.${envName()}`, { method: "DELETE" });

/* utilisateur du site, d'après sa session Supabase */
async function siteUser(req: Request): Promise<string | null> {
  const jwt = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
  if (!jwt) return null;
  const r = await fetch(`${env("SUPABASE_URL")}/auth/v1/user`, { headers: { apikey: env("SUPABASE_ANON_KEY"), authorization: `Bearer ${jwt}` } });
  if (!r.ok) return null;
  // jeton d'une IA reliée au compte (connecteur « skanr », il porte un client_id) : jamais d'accès à eBay
  try { const p = jwt.split(".")[1].replace(/-/g, "+").replace(/_/g, "/"); if (JSON.parse(atob(p + "=".repeat((4 - p.length % 4) % 4))).client_id) return null; } catch { return null; }
  return (await r.json()).id || null;
}

/* ---------- jetons eBay ---------- */
async function token(params: Record<string, string>) {
  const r = await fetch(`${host("api")}/identity/v1/oauth2/token`, { method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", authorization: "Basic " + btoa(`${env("EBAY_CLIENT_ID")}:${env("EBAY_CLIENT_SECRET")}`) },
    body: new URLSearchParams(params) });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(d.error_description || d.error || `eBay ${r.status}`), { code: d.error });
  return d;
}
const until = (s: number) => new Date(Date.now() + s * 1000).toISOString();

/* jeton d'accès valide (2 h), renouvelé avec le jeton long (18 mois) quand il expire */
async function accessToken(uid: string) {
  const a = await getAccount(uid);
  if (!a) return null;
  if (a.access_token && Date.parse(a.access_expires_at) - Date.now() > 60e3) return a.access_token as string;
  try {
    const t = await token({ grant_type: "refresh_token", refresh_token: a.refresh_token, scope: a.scopes || SCOPES.join(" ") });
    await saveAccount({ user_id: uid, refresh_token: a.refresh_token, access_token: t.access_token, access_expires_at: until(t.expires_in) });
    return t.access_token as string;
  } catch (e) {
    if ((e as any).code === "invalid_grant") { await dropAccount(`user_id=eq.${uid}`); return null; }   // accord retiré chez eBay : il faudra se reconnecter
    throw e;
  }
}

/* ---------- routes ---------- */
async function login(req: Request) {
  const uid = await siteUser(req);
  if (!uid) return json(req, { error: "Connecte-toi au site d'abord." }, 401);
  const { returnTo = "" } = await req.json().catch(() => ({}));
  const q = new URLSearchParams({ client_id: env("EBAY_CLIENT_ID"), redirect_uri: env("EBAY_RUNAME"), response_type: "code",
    scope: SCOPES.join(" "), state: await makeState(uid, safeReturn(returnTo)), prompt: "login" });
  return json(req, { url: `${host("auth")}/oauth2/authorize?${q}` });
}

async function callback(url: URL) {
  const st = await readState(url.searchParams.get("state") || "");
  const back = (r: string, v: string) => redirect(`${r}#reglages?ebay=${v}`);
  if (!st) return back(safeReturn(""), "expire");
  const code = url.searchParams.get("code");
  if (!code) return back(st.r, "refus");
  try {
    const t = await token({ grant_type: "authorization_code", code, redirect_uri: env("EBAY_RUNAME") });
    let who: any = {};
    try {
      const r = await fetch(`${host("apiz")}/commerce/identity/v1/user/`, { headers: { authorization: `Bearer ${t.access_token}` } });
      if (r.ok) who = await r.json();
    } catch { /* le nom n'est qu'un plus */ }
    await saveAccount({ user_id: st.u, ebay_user_id: who.userId || null, ebay_username: who.username || null, scopes: SCOPES.join(" "),
      access_token: t.access_token, access_expires_at: until(t.expires_in),
      refresh_token: t.refresh_token, refresh_expires_at: until(t.refresh_token_expires_in || 47304000) });
    return back(st.r, "ok");
  } catch (e) {
    console.error("callback", e);
    return back(st.r, "erreur");
  }
}

async function status(req: Request) {
  const uid = await siteUser(req);
  if (!uid) return json(req, { error: "Non connecté au site." }, 401);
  const a = await getAccount(uid);
  return json(req, { connected: !!a, username: a?.ebay_username || null, env: envName(), since: a?.created_at || null });
}

async function disconnect(req: Request) {
  const uid = await siteUser(req);
  if (!uid) return json(req, { error: "Non connecté au site." }, 401);
  await dropAccount(`user_id=eq.${uid}`);
  return json(req, { connected: false });
}

async function api(req: Request) {
  const uid = await siteUser(req);
  if (!uid) return json(req, { error: "Non connecté au site." }, 401);
  const { method = "GET", path = "", query = null, body = undefined, lang = "fr-FR", marketplace = "EBAY_FR" } = await req.json().catch(() => ({}));
  const m = String(method).toUpperCase();
  if (!["GET", "POST", "PUT", "DELETE"].includes(m) || !ALLOWED.some((re) => re.test(path)) || /\.\.|\/\/|[?#]/.test(path) || (/^\/buy\//.test(path) && m !== "GET"))
    return json(req, { error: `Appel refusé : ${m} ${path}` }, 400);
  const tok = await accessToken(uid);
  if (!tok) return json(req, { error: "Compte eBay non relié.", reconnect: true }, 401);
  const qs = query ? "?" + new URLSearchParams(query) : "";
  const r = await fetch(`${host(APIZ.test(path) ? "apiz" : APIM.test(path) ? "apim" : "api")}${path}${qs}`, { method: m,
    headers: { authorization: `Bearer ${tok}`, accept: "application/json", "content-type": "application/json",
      "content-language": lang, "accept-language": lang, "x-ebay-c-marketplace-id": marketplace },
    body: body === undefined || m === "GET" ? undefined : JSON.stringify(body) });
  const text = await r.text();   // vide pour certains appels réussis (opt_in, suppression) : on renvoie {} pour que le site puisse le lire
  return new Response(text || "{}", { status: r.status === 204 ? 200 : r.status,
    headers: { "content-type": text ? r.headers.get("content-type") || "application/json" : "application/json", ...cors(req) } });
}

/* avis eBay : vérification de l'adresse (GET) puis suppression des données d'un compte eBay fermé (POST) */
async function deletion(req: Request, url: URL) {
  if (req.method === "GET") {
    const c = url.searchParams.get("challenge_code") || "";
    const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(c + env("EBAY_VERIFICATION_TOKEN") + env("EBAY_DELETION_ENDPOINT")));
    return new Response(JSON.stringify({ challengeResponse: hex(d) }), { headers: { "content-type": "application/json" } });
  }
  const n = await req.json().catch(() => ({}));
  const id = n?.notification?.data?.userId;
  if (id) await db(`ebay_accounts?ebay_user_id=eq.${encodeURIComponent(id)}`, { method: "DELETE" });   // tous environnements
  return new Response(null, { status: 204 });
}

export async function handle(req: Request): Promise<Response> {
  const url = new URL(req.url);
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors(req) });
  const seg = url.pathname.split("/").filter(Boolean), route = seg[seg.lastIndexOf("ebay") + 1] || "";
  try {
    if (route === "callback" && req.method === "GET") return await callback(url);
    if (route === "deletion") return await deletion(req, url);
    if (route === "login" && req.method === "POST") return await login(req);
    if (route === "status") return await status(req);
    if (route === "disconnect" && req.method === "POST") return await disconnect(req);
    if (route === "api" && req.method === "POST") return await api(req);
    return json(req, { error: "Route inconnue." }, 404);
  } catch (e) {
    console.error(route, e);
    return json(req, { error: (e as Error).message }, 500);
  }
}

if ((globalThis as any).Deno?.serve && !(globalThis as any).__EBAY_TEST__) (globalThis as any).Deno.serve(handle);
