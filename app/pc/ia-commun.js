/* SkanR — connecteur IA : adresse (supabase/functions/skanr) et état, communs au guide et aux réglages. */
export const CONNECTEUR = "https://rolyrskjpqlbsiirskko.supabase.co/functions/v1/skanr";
/** Le connecteur est-il en ligne ? (sa fiche publique répond) */
export const enLigne = () => fetch(CONNECTEUR + "/oauth-protected-resource", { signal: AbortSignal.timeout(8000) }).then((r) => r.ok, () => false);
