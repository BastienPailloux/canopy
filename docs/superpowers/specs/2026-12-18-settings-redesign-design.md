# Refonte des Réglages

## Intention

Le dialogue « Réglages » (`src/renderer/shell/Settings.tsx`) empile tout dans un seul bloc serré : clé API, dépôts approuvés, Linear, tickets et « Tester la PR » se suivent sans structure, réglages globaux et réglages du dépôt mélangés, avec trois façons d'enregistrer (bouton du bas pour la seule clé API, préfixe à la sortie du champ, bouton propre à « Tester la PR »). L'utilisateur le trouve peu lisible et peu intuitif.

S'y ajoute un bug : la section « Tester la PR » s'ouvre vide quand aucun réglage n'est enregistré, même si le dépôt a un `.canopy/config.json`. On ne peut donc pas modifier le script existant, seulement le retaper. Cause : `terminal:launchConfig` (`src/main/terminal/terminalIpc.ts`) ne renvoie que `store.launchConfig(root)`, jamais le fichier.

## Objectifs

- Dialogue modal plus grand (~860 px de large, hauteur fixe ~560 px, bornée par la fenêtre) avec une barre latérale à gauche et une page à droite, façon Réglages macOS (maquette A validée).
- Barre latérale en deux groupes :
  - **Application** : « Compte Claude » (clé API), « Linear », « Dépôts approuvés ».
  - **Dépôt `<nom>`** (nom du dossier du checkout principal, chemin complet en `title`) : « Tickets », « Tester la PR ». Groupe absent si aucun dépôt n'est ouvert.
- Chaque page : titre, phrase d'introduction (à quoi ça sert, sur quoi ça s'applique), contenu en carte(s) avec lignes « libellé + aide courte | contrôle ». Plus d'espace qu'aujourd'hui, une hiérarchie claire.
- Un modèle d'enregistrement unique : **un bouton « Enregistrer » par page** quand la page a des champs, actif seulement s'il y a une modification, avec « Annuler » qui revient à l'état enregistré. Changer de page ou fermer (✕, Échap, clic hors du dialogue) avec des modifications en attente demande confirmation (« Abandonner les modifications ? » : Abandonner / Rester).
- Les actions immédiates restent immédiates : Connecter / Déconnecter Linear, Révoquer un dépôt, Supprimer la clé, « Revenir au fichier ». Elles ne passent pas par « Enregistrer ».
- Ouverture sur la première page (« Compte Claude ») ; la page choisie n'est pas mémorisée.
- **Correctif du bug** : sans réglage enregistré, « Tester la PR » est prérempli avec le `.canopy/config.json` du checkout principal, sous un bandeau « Repris de .canopy/config.json. Enregistrer crée un réglage qui le remplace pour tous les worktrees du dépôt. » Avec un réglage, le bandeau dit qu'il remplace le fichier et propose « Revenir au fichier ».

## Non-objectifs

- Nouveaux réglages, recherche dans les réglages, écran plein hors dialogue, thème clair.
- Changer ce que fait chaque réglage côté main (hors lecture du fichier pour l'affichage).
- Ouvrir les Réglages sur une page précise depuis ailleurs dans l'app.

## Anti-objectifs

- Perdre une saisie en silence (changement de page ou fermeture sans confirmation).
- Afficher la clé API ou tout secret au renderer.
- Lancer quoi que ce soit en lisant le fichier : il est seulement lu et affiché.
- Casser Échap / focus piégé de `useModal`, ou laisser « Modèles de tickets… » (`TemplatesDialog`) déclencher un enregistrement des Réglages.

## Contraintes

- Le dialogue garde `useModal` et l'overlay actuel. Le formulaire racine n'est plus un `<form>` global qui soumet la clé API : chaque page gère son propre enregistrement (↵ dans un champ simple enregistre la page, pas dans un textarea).
- `TemplatesDialog` reste ouvert par-dessus, hors de l'arbre de la page (modal le plus haut répond à Échap).
- Lecture du fichier : `readConfig` du checkout principal (`mainWorktreeRoot(cwd)`), mêmes règles de validation. Fichier absent : formulaire vide comme aujourd'hui. Fichier invalide : formulaire vide et message « .canopy/config.json invalide : … » (le texte de `validateConfig`), sans bloquer la saisie.
- Sécurité : la lecture pour affichage n'exige pas l'approbation du dépôt (rien n'est exécuté). Enregistrer en fait un réglage utilisateur qui, lui, ne demande plus d'approbation : acceptable car l'utilisateur voit les commandes et clique lui-même, et le bandeau le dit. Le chemin `cwd` reste validé par `assertPath`.
- Textes en français avec « », code en anglais, pas de nouvelle dépendance, styles dans `theme.css` avec les variables existantes.
- TDD ; les E2E qui ouvrent les Réglages (`terminal.spec.ts`, `sessions.spec.ts`, `linear.spec.ts`, `ticket-templates.spec.ts`) sont adaptés à la navigation.

## Approches considérées

1. **Barre latérale dans le dialogue modal existant** (retenue) : un seul composant de navigation, une page par section en réutilisant le code actuel (`LinearSettingsView`, `LaunchSettingsView`, préfixe, dépôts approuvés), garde `useModal`.
2. Onglets « Application » / « Dépôt » (maquette B) : plus léger, mais garde le défilement et le mélange dans chaque onglet. Écarté par l'utilisateur.
3. Page unique aérée avec sommaire (maquette C) : le moins de travail, mais la fenêtre reste longue. Écarté par l'utilisateur.
4. Écran plein hors dialogue : nouvelle navigation dans l'app pour peu de gain. Écarté (mon choix).

Enregistrement : bouton par page (retenu par l'utilisateur) plutôt qu'enregistrement automatique, qui ferait échouer la validation d'un service à moitié saisi.

## Décidé

- Maquette A, groupes et pages ci-dessus.
- Bouton « Enregistrer » par page, confirmation en quittant avec des modifications.
- Préremplissage depuis `.canopy/config.json` avec bandeau.
- IPC `launchConfig(cwd)` renvoie `{ saved: CanopyConfig | null; file: CanopyConfig | null; fileError: string | null; fileTrusted: boolean }` (`fileTrusted` : ce fichier exact a été approuvé ; sinon un avertissement accompagne ses commandes, ajouté après la revue de sécurité) (type déclaré dans `src/shared/api.ts`). Seul appelant : `LaunchSettings`.

## Décisions prises lors de la relecture (mon choix)

- **Référence de « modifié » pour « Tester la PR »** : le réglage enregistré s'il existe, sinon le contenu du fichier. Prérempli depuis le fichier et non touché : « Enregistrer » grisé, pas de confirmation en quittant ; « Annuler » revient au fichier. Enregistrer le fichier tel quel n'apporterait rien : il s'applique déjà.
- **Formulaire vidé alors qu'il vient du fichier** : comme aujourd'hui, un réglage vide n'est pas gardé (sinon il désactiverait le fichier sans rien lancer). Message : « Sans commande, rien n'est enregistré : .canopy/config.json s'applique toujours. »

## Laissé au constructeur

- Découpage en fichiers (ex. `shell/settings/` avec une page par fichier), état « modifié » remonté de chaque page au dialogue pour la confirmation.
- Icônes de la barre latérale (caractères ou SVG inline, pas de dépendance), détails visuels dans l'esprit de la maquette (`.superpowers/brainstorm/.../settings-layout.html`).
- Page « Compte Claude » : la clé API suit le même modèle (champ + « Enregistrer » actif si saisi), « Supprimer la clé » reste immédiat ; statut en pastille (« Clé API » / « Login Claude »).
- Page « Dépôts approuvés » sans dépôt : message vide « Aucun dépôt approuvé ».
- Retour visuel après enregistrement (message « Enregistré. » près du bouton).
