# Recherche dans la conversation (⌘F)

## Intention

Retrouver vite un passage d'une longue discussion avec Claude (une décision, un nom de fichier cité, une réponse donnée plus tôt) sans remonter à la main.

## Objectifs

- ⌘F dans l'écran Sessions ouvre une barre de recherche sur la conversation de l'onglet actif.
- Cherche dans le texte des messages utilisateur et assistant, sans tenir compte de la casse ni des accents (même `fold` que les tickets).
- Compteur « 3 / 12 » (« Aucun résultat » sinon), ↵ suivant, ⇧↵ précédent, en boucle ; Échap ferme et rend le focus au compositeur.
- L'occurrence courante est amenée à l'écran ; toutes les occurrences visibles sont surlignées, la courante plus fort.

## Non-objectifs

- Contenu des cartes d'outils (commandes, diffs, sorties) : choix A, écarté pour éviter les résultats parasites et le dépliage des cartes.
- Notices, recherche entre sessions, regex, mot entier.

## Anti-objectifs

- Casser le suivi automatique du bas de la conversation une fois la barre fermée.
- Voler ⌘F à Monaco (Code) ou à la recherche de Tickets.

## Contraintes

- La conversation est virtualisée (`@tanstack/react-virtual`, `Conversation.tsx`) : les lignes hors écran n'existent pas dans le DOM, donc `webContents.findInPage` est inutilisable. La recherche porte sur les données du transcript, puis `scrollToIndex` amène la ligne.
- ⌘F reste un écouteur `keydown` local à l'écran (comme `TicketsScreen`), pas une entrée de menu, ignoré si une modale est ouverte (`[aria-modal="true"]`).

## Approches considérées

1. **Recherche sur les données + surlignage CSS Custom Highlight API** (retenue) : fonction pure qui liste les occurrences `(index de ligne, rang dans la ligne)`, défilement via le virtualiseur, surlignage par `Range` sur les nœuds texte de la ligne rendue, enregistrés dans `CSS.highlights`. Aucune modification du rendu Markdown.
2. `findInPage` d'Electron : ne voit que les lignes montées, compteur faux. Écartée.
3. Injection de `<mark>` dans le rendu Markdown : touche à `Markdown.tsx` et aux composants mémoïsés, fragile. Écartée.

## Conception

- `src/renderer/sessions/conversationSearch.ts` (pur, testé Vitest) : `findMatches(items, query): { index: number; nth: number }[]` sur les items `user` et `assistant`, et la fonction qui trouve les plages d'une requête dans un texte plié.
- `Conversation.tsx` : état de la barre (ouverte, requête, occurrence courante). Pendant la navigation, `following` passe à faux ; `scrollToIndex(index, { align: 'center' })`.
- Surlignage : après chaque rendu, parcourir les lignes montées (`data-index`), créer les `Range` des occurrences, alimenter deux highlights (`conversation-match`, `conversation-match-current`) stylés dans `sessions.css` ; vidés à la fermeture.
- Composant `ConversationSearch` : barre flottante en haut à droite de la conversation (champ, compteur, boutons ↑ ↓ ✕, libellés en français).
- Aide ⇧⌘H : ligne « ⌘F Rechercher dans la conversation (Sessions) ».
- Tests : Vitest pour la logique pure ; E2E dans `tests/e2e/sessions.spec.ts` (⌘F, compteur, ↵ défile jusqu'à un message hors écran, Échap ferme).

## Laissé au builder

- Le texte assistant est cherché dans sa source Markdown alors que le surlignage porte sur le texte rendu : les syntaxes invisibles (`**`, URL des liens) peuvent faire diverger légèrement le compte. Acceptable ; le builder peut retirer la syntaxe Markdown évidente avant la recherche s'il le juge simple.
- Requête vide = aucune occurrence ; une requête qui change ramène sur la première occurrence la plus proche du bas.
