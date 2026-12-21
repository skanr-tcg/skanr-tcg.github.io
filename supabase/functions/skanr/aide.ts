/* SkanR — connecteur IA : mode d'emploi donné à l'IA pour qu'elle guide l'utilisateur. À tenir à jour avec le site.
   Uniquement ce que le site et l'appli font vraiment ; les liens mènent à la bonne page. */
const PC = "https://skanr-tcg.github.io/pc/";
export const AIDE: Record<string, { titre: string; lien: string; texte: string }> = {
  demarrer: { titre: "Bien démarrer", lien: PC, texte: `SkanR a trois parties, avec le même compte :
1. L'appli de scan, sur le téléphone : ouvrir https://skanr-tcg.github.io dans Safari ou Chrome, puis « Sur l'écran d'accueil » pour l'installer.
2. Le site sur ordinateur (${PC}) : collection, ventes, chiffres.
3. L'extension Cardmarket (${PC}extension.html), facultative : Brave, Chrome ou Edge, sous Windows ou Mac.
Parcours habituel : scanner → ranger la session dans la collection → choisir états et prix → mettre en vente → noter les ventes.
Menus du site : Accueil ; Collection (Toutes, À ranger, Listes) ; Vendre (À mettre en vente, En vente, À expédier, Photos) ; Chiffres (Bilan, Comptabilité en mode pro) ; Réglages (Compte et langue, Prix, Rangement, Connexions).` },
  scanner: { titre: "Scanner des cartes", lien: "https://skanr-tcg.github.io/", texte: `Le scan se fait dans l'appli du téléphone, pas sur le site ni par l'IA.
- Montrer une carte à la fois, code bien visible : pas de doigt, de reflet ni de protège-carte opaque dessus.
- Yu-Gi-Oh : code sous l'illustration, à droite (ex. MP20-FR167). Pokémon : numéro en bas (ex. 21/149). Riftbound et Magic : code en bas à gauche.
- Chaque jeu peut être téléchargé sur le téléphone pour scanner plus vite, même sans réseau.
- Les cartes vont dans une session ; la session se range ensuite dans la collection.` },
  ranger: { titre: "Ranger une session de scan", lien: PC + "#sessions", texte: `Collection › À ranger montre les sessions de scan pas encore rangées. « Ranger » copie leurs cartes dans la collection ; la session reste intacte dans l'appli, et une carte déjà rangée ne l'est jamais deux fois.
Outils : lister_sessions, puis ranger_sessions.` },
  collection: { titre: "Gérer la collection", lien: PC + "#collection", texte: `Collection › Toutes : vues Tableau, Grille ou Classeur, filtres (extension, rareté, état, langue, emplacement), recherche par nom ou code.
Clic sur une carte : sa fiche (version, état, langue, quantité, prix, prix d'achat, emplacement, commentaire). Plusieurs cartes sélectionnées : barre d'actions en bas.
Une carte « sans identifiant Cardmarket » doit avoir sa version (rareté) choisie dans sa fiche, sinon Cardmarket refuse la ligne à l'import du CSV. L'IA ne peut pas choisir cette version.
Importer un fichier (export Cardmarket, CSV de l'appli, PowerTools) : ${PC}#io/import` },
  emplacements: { titre: "Emplacements, classeurs et étiquettes", lien: PC + "#reglages/rangement", texte: `Réglages › Rangement : boîtes, classeurs et racks. Une carte y est rattachée de deux façons :
- l'emplacement choisi dans sa fiche ;
- le début de son commentaire : le code d'un emplacement, puis la page et parfois la case (« CM1-40 » = classeur CM1, page 40). Le reste du commentaire est une simple note.
La même page imprime des étiquettes de classeur. Le format d'écriture (A-12, A 12, A12, A-12-3) se choisit dans l'appli.` },
  prix: { titre: "Prix et cotes", lien: PC + "#io/export", texte: `- « Cote » : prix Cardmarket du jour (moyenne du jour, sinon tendance). Elle est TOUTES LANGUES ET TOUS ÉTATS confondus : le vrai prix d'une carte française, ou abîmée, peut être très différent. Le dire quand on parle de valeur.
- « Mon prix » : le prix de vente choisi par l'utilisateur.
- La règle de prix des exports (base, pourcentage, arrondi, minimum par rareté) se règle dans Vendre › À mettre en vente.
- Changer un prix dans SkanR ne change PAS une annonce déjà en ligne sur Cardmarket, eBay ou Vinted.` },
  vendre: { titre: "Mettre en vente", lien: PC + "#io/export", texte: `Vendre › À mettre en vente : exporter un CSV pour Cardmarket. Avant : chaque carte doit avoir un état (sinon elle part en NM), un prix si souhaité, et un identifiant Cardmarket. Avec l'extension, « Lister en masse » s'ouvre sur Cardmarket avec le fichier déjà chargé ; c'est toujours l'utilisateur qui valide.
eBay : relier son compte dans ${PC}#reglages/connexions, puis publier depuis Vendre › En vente.
Statuts d'une carte : collection, à vendre, en vente Cardmarket, en vente eBay, en vente Vinted, vendue. Le statut est une note dans SkanR : il ne publie et ne retire rien ailleurs.` },
  ventes: { titre: "Suivre les ventes et les envois", lien: PC + "#ventes/bilan", texte: `Vendre › À expédier : commandes Cardmarket relevées par l'extension. Chiffres › Bilan : chiffre d'affaires et marge.
Une vente à la main se note avec « Vendue… » sur la carte (ou l'outil enregistrer_vente).
Numéros de suivi : scannés dans l'appli, page Commandes ; l'extension les saisit sur Cardmarket sans marquer la commande envoyée.
L'IA n'a jamais accès aux commandes, aux acheteurs ni aux adresses.` },
  listes: { titre: "Decks et extensions à compléter", lien: PC + "#listes", texte: `Collection › Listes : une extension à compléter (cartes possédées, manquantes, coût à la cote), ou un deck Yu-Gi-Oh à partir d'un fichier .ydk ou d'une liste collée. Une liste se partage par un lien en lecture seule.
Outils : analyser_deck, progression_extension, creer_liste.` },
  historique: { titre: "Annuler une erreur", lien: PC + "#historique", texte: `La page Historique (icône en haut du site, aussi dans l'appli) garde 90 jours d'actions sur la collection, y compris celles de l'IA : chacune s'annule en un clic. Outils : historique_actions, annuler_action.` },
  photos_grading: { titre: "Photos et pré-grading", lien: PC + "#photos", texte: `Photos : dans l'appli, Mes photos › Sélectionner › « Envoyer au site » (200 photos au plus par compte).
Pré-grading (appli) : mesure le centrage d'une carte Pokémon sur une photo, repère l'usure des coins et des bords, et donne une estimation indicative PSA, BGS, CGC, PCA. Seules les sociétés de grading donnent une vraie note.` },
  extension: { titre: "Extension Cardmarket", lien: PC + "extension.html", texte: `Mise en vente de masse depuis un CSV, messages aux acheteurs, export du stock, bilan des ventes, relève des commandes vers SkanR. Elle prépare et remplit ; l'utilisateur valide toujours lui-même sur Cardmarket. Installation guidée pas à pas sur la page du lien (Windows et Mac ; pas Firefox ni Safari).` },
  connecteur: { titre: "Le connecteur IA", lien: PC + "ia.html", texte: `Il relie l'IA de l'utilisateur (Claude, ChatGPT…) à son compte SkanR. Les échanges comptent dans l'abonnement IA de l'utilisateur.
Deux modes : « Lecture » ou « Lecture et modifications ». Le changer ou couper l'accès : ${PC}#reglages/connexions
L'IA voit : collection, emplacements, listes, sessions de scan, historique, ventes notées. Jamais : commandes, acheteurs, adresses, photos, compte eBay, mot de passe.` },
};
