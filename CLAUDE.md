# Card Scanner — mémo pour Claude

Site web mobile (PWA) pour scanner des cartes (Yu-Gi-Oh, One Piece, Pokémon, Riftbound) une par une
et exporter un CSV Cardmarket. Sans serveur : lecture du code de set sur le téléphone (PaddleOCR via
ONNX Runtime), comparaison avec la base de cartes, cotes du guide des prix Cardmarket.
Publié sur GitHub Pages (dépôt public `skanr-tcg/skanr-tcg.github.io`, workflow `.github/workflows/deploy.yml`).

**Toujours répondre en français.** L'utilisateur teste sur son téléphone et envoie des captures ;
il demande « commit » quand il valide.

## Commandes

- Données : `python tools/build_data.py` (et `build_onepiece.py`, `build_pokemon.py`, `build_riftbound.py`).
- Identifiants Cardmarket exacts (Yu-Gi-Oh) : `python tools/import_cm_catalog.py <catalogue.csv>` →
  `tools/cardmarket_ids.json` (commité, lu par `build_data.py`) ; à refaire avec un catalogue à jour de temps en temps.
- Identifiants Cardmarket Pokémon (vérifie / corrige ceux de TCGdex) : `python tools/import_pk_catalog.py <export-Pokemon.csv>` →
  `tools/pokemon_cm_ids.json` (commité, lu par `build_pokemon.py` ; éditions asiatiques écartées) ; à refaire de temps en temps.
  Images Pokémon de secours : pokemontcg.io (chaque nuit) puis `tools/pokemon_extra_images.json` (produits TCGplayer, kits du dresseur, McDonald's…, liste figée).
- **Pokémon JP** (jeu `pj`, cartes japonaises, à part de `pk`) : `python tools/build_pokemon_jp.py [--cache <dossier>]` → `app/data/pokemon_jp.json`
  (Limitless TCG depuis 2010, TCGdex `data-asia` avant, Pokellector pour les images d'avant 2010, noms EN/FR via PokeAPI).
  Produits Cardmarket : `python tools/import_pj_catalog.py <export-Pokemon.csv>` → `tools/pokemon_jp_cm_ids.json` (commité, tout le catalogue ;
  à refaire avec un catalogue à jour). Images des cartes que ces sources n'ont pas (1996-2009, promos, decks) :
  `python tools/import_pj_bulbapedia.py [--cache <dossier>]` après `build_pokemon_jp.py` (API Bulbapedia, ~30 min ; réimpression
  internationale de même niveau via pokemontcg.io) → `tools/pokemon_jp_pictures.json` (commité, relu par `build_pokemon_jp.py`), puis relancer
  `build_pokemon_jp.py`. But : toute carte japonaise du catalogue Cardmarket est dans la base, avec une image, dans l'index
  (les « Additionals » motif Poké Ball / Master Ball = versions « normale / motif 1 / motif 2 » de la carte normale, l'export prend « normale » par défaut). Index d'images : `py -3.12 tools/build_art_index.py --game pj --data app/data/pokemon_jp.json --models app/models --art <dossier> --max 30000`
  (onnxruntime n'existe pas pour Python 3.15). Import CSV : les lignes « Japanese » d'un export Pokémon vont dans `pj`.
- Index d'illustrations Riftbound / One Piece : `python tools/build_art_index.py --game rb|op --data app/data/<base>.json --models app/models --art <dossier>`
  (chaque nuit dans le workflow : remet les numéros de cartes en face de la base et ajoute les nouvelles cartes).
- Serveur local : `python -m http.server 8766 --directory app` (config `card-scanner` de
  `.claude/launch.json`), puis http://localhost:8766.
- Mode annotation (retours d'interface de l'utilisateur) : `python tools/dev_server.py` (config `skanr-annotation`,
  http://localhost:8777) ; crayon orange à droite → notes dans `feedback/ui-notes.md` (lire ce fichier, puis cocher « fait »).
  Aperçu téléphone : http://localhost:8777/__phone (cadre, fausse caméra, « Modifier en direct », suivi des notes).
  Aperçu du site (ordinateur) : http://localhost:8777/__site (fenêtre à la taille d'un écran, pages du site, suivi des notes).
  Écoute en direct : lancer `python -u tools/watch_notes.py` avec l'outil Monitor (une ligne par nouvelle note) ;
  répondre / marquer avec un POST `/__notes` `{"action":"status","id":…,"status":"en cours"|"fait","reply":"…"}` (l'envoyer avec Python : curl de Git Bash abîme les accents).
  Marche aussi sur les maquettes du site : http://localhost:8777/web/ (elles se rechargent seules quand un fichier de `app/web/` change).
  `app/web/` est un **dépôt git privé séparé** (ignoré par le dépôt public, jamais publié) : y commiter les maquettes avec le même git.
- **Pré-grading** (page « Pré-grading » de l'accueil) : `app/grade.js` (écran), `app/grade-measure.js` (mesure du centrage,
  sans modèle), `app/grade-wear.js` (blanchiment et manques des coins / bords), `app/grade-scales.js` (barèmes PSA/BGS/CGC/PCA,
  sous-notes coins / bords / surface et note finale estimée). Échantillons PSA notés : `python tools/psa_samples.py --around <cert récent>`
  (jeton dans `psa-token.txt`, secret, 100 appels/jour) → `feedback/psa-samples/` (privé). Recherche : `research_notes/pre-grading.md`.
- Retours des testeurs : `python tools/discord_feedback.py [--since AAAA-MM-JJ]` → `feedback/discord.md`.
- **Git** n'est pas dans le PATH : utiliser celui de GitHub Desktop
  `(Get-ChildItem "$env:LOCALAPPDATA\GitHubDesktop\app-*\resources\app\git\cmd\git.exe" | Select-Object -Last 1).FullName`.
  Commiter seulement les fichiers modifiés, message en français. Ne pas pousser (l'utilisateur fait « Push origin »).
- Ne jamais lire, afficher ni commiter `discord-token.txt` (secret) ; `feedback/` et
  `tools/rarity_overrides.json` restent hors du dépôt (privés).

## Économiser la limite d'usage (important)

Les fichiers de ce projet sont très gros : les lire en entier épuise vite la limite.

- `app/app.js` (~170 Ko) : **jamais en entier**. Chercher avec Grep (nom de fonction, texte affiché),
  puis lire seulement l'extrait utile (`offset` / `limit`, 50 à 150 lignes).
- `app/style.css` (~50 Ko), `app/index.html` (~30 Ko) : même règle, par extraits.
- `app/data/*.json` (jusqu'à 5 Mo) : **ne jamais les ouvrir**. Interroger avec une ligne de Python
  (`python -c "import json; d=json.load(open('app/data/cards.json')); ..."`) qui n'affiche que le résultat.
- `app/vendor/` (moteur OCR) : ne pas lire.
- `feedback/diag-*` : lire d'abord `session.json` ; ouvrir au plus 2 ou 3 images de `frames/`, celles
  qui concernent le problème. Ne jamais ouvrir les `.zip` (15 à 36 Mo).
- `feedback/discord.md` : lire seulement les sections récentes ou concernées.
- `prototype/` : ancienne version, ne pas lire sauf demande.
- Vérifier par un test ciblé (Python ou JavaScript dans la page), pas par des captures d'écran ;
  une ou deux captures au plus pour un changement visuel (préférer `get_page_text` / `read_page`).
- Pas d'audit complet sauf demande ; réponses courtes.
