# Connecteur IA : mise en ligne

L'ordre compte : les règles de la base d'abord, sinon une IA reliée verrait tout le compte.

1. **SQL Editor** : exécuter `schema-ia.sql` (peut être relancé ; à relancer après toute nouvelle table).
2. **Edge Functions** : redéployer `ebay` (refuse maintenant les jetons d'IA), puis déployer `skanr` (4 fichiers). « Verify JWT » décoché pour les deux.
3. **Publier le site** : `app/pc/autoriser.html` doit être en ligne avant l'étape 4.
4. **Authentication › OAuth Server** : activer, activer l'enregistrement dynamique, chemin de la page d'accord = celui de `autoriser.html` à la suite de la « Site URL » (`/pc/autoriser.html` si la Site URL est `https://skanr-tcg.github.io`). Ne pas changer la Site URL.
5. **Authentication › URL Configuration** : ajouter `https://skanr-tcg.github.io/pc/autoriser.html` aux Redirect URLs (connexion Google / Discord depuis cette page).

À vérifier ensuite avec un vrai compte de test :
- relier Claude en « Lecture », puis en « Lecture et modifications » ;
- avec le jeton de l'IA, les tables interdites (`suivis`, `releves`, `card_photos`…) rendent 0 ligne ;
- avec ce même jeton, `PUT /auth/v1/user` (changer e-mail ou mot de passe) doit être refusé. S'il passe, désactiver OAuth Server et ne pas ouvrir aux utilisateurs ;
- « Couper l'accès » coupe tout de suite.
- Ajouter le connecteur à la page de confidentialité.

La section « Ton IA » des Réglages reste cachée tant que la fonction `skanr` ne répond pas.
