# SkanR TCG

Appli web (PWA) pour scanner des cartes à collectionner au téléphone, une par une ou par page de classeur :
Yu-Gi-Oh, Pokémon, One Piece, Riftbound, Magic et Naruto Mythos. Elle range la collection avec les cotes du guide
des prix Cardmarket et prépare les ventes (CSV Cardmarket, annonces eBay et Vinted).

Publiée sur https://skanr-tcg.github.io (dépôt public `skanr-tcg/skanr-tcg.github.io`).

La reconnaissance se fait entièrement sur le téléphone, sans serveur :
- lecture du code de set (PaddleOCR via ONNX Runtime) ;
- reconnaissance de l'illustration (index d'empreintes par jeu, `app/models/`) ;
- comparaison avec les cartes qui existent vraiment (bases reconstruites chaque nuit).

## Les trois parties

| Partie | Où | Rôle |
|---|---|---|
| Appli téléphone | `app/` (`index.html`, `app.js`, `style.css`, `theme-skanr.css`, `sw.js`) | Scan, sessions, listes, photos, export, hors ligne |
| Site sur ordinateur | `app/pc/` | Collection, import / export, ventes, commandes à expédier, listes, liens de partage |
| Extension Cardmarket | hors de ce dépôt (installateur dans les releases GitHub) | Messages aux acheteurs, étiquettes, mise en vente en masse, relevé des commandes et du stock |

Le compte (facultatif) et la synchronisation passent par Supabase (`supabase/` : schémas SQL et fonction `ebay`).

## Contenu

| Dossier / fichier | Rôle |
|---|---|
| `app/core/` | Code partagé par l'appli et le site (jeux, CSV, choix de carte) |
| `app/vendor/` | Moteurs embarqués : ONNX Runtime, PaddleOCR, Supabase |
| `app/models/`, `app/visual-scan/` | Reconnaissance par l'illustration |
| `app/icons/`, `app/fonts/` | Icônes de l'appli, des jeux et des plateformes ; police Saira (titres) |
| `app/privacy.html`, `app/terms.html` | Règles de confidentialité et conditions d'utilisation |
| `tools/build_*.py` | Construisent les bases de cartes `app/data/*.json` (cartes, codes, identifiants et cotes Cardmarket) |
| `tools/build_art_index.py` | Index d'illustrations (Riftbound, One Piece…) |
| `.github/workflows/deploy.yml` | Chaque nuit : reconstruit les données et les index, puis republie le site sur GitHub Pages |
| `prototype/` | Toute première version, gardée pour référence |

## Mettre à jour

Les cotes et les bases de cartes se mettent à jour seules chaque nuit. Pour publier une modification du code :
GitHub Desktop › *Commit to main* › *Push origin*.

## Tester sur le PC

```powershell
python tools/build_data.py
python -m http.server 8766 --directory app
```
Puis ouvrir http://localhost:8766 pour l'appli, http://localhost:8766/pc/ pour le site (la caméra marche sur `localhost`).

## Installer sur iPhone

Ouvre l'adresse dans **Safari** › bouton Partager › **Sur l'écran d'accueil**.
