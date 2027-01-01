# API : porte et téléphone

Chemins relatifs à `API/`. Sommaire : [CLAUDE.md](../CLAUDE.md).

- Porte : `src/models/porte.model.js` ; `src/serrures/simule.js` décrit et simule la serrure (`read`, `unlock`, `lock`). Ouvrir, dans l'ordre :
  1. `POST /voix/ordre`, voix reconnue d'un **administrateur** qui a un téléphone enregistré → `Porte.request`, un défi valable 60 s, en mémoire ;
  2. `POST /porte/confirm`, ce défi signé par le téléphone de **ce** compte (WebAuthn, `src/helpers/passkey.js`, sans bibliothèque) ;
  3. l'ouverture est écrite en base (`ouvertures`), puis la serrure ouvre. Base en panne : elle n'ouvre pas.
  - Verrouillage automatique : une échéance (`due`), en mémoire et en base (`portes`, recopiée par `load`), tenue par `Porte.run()`, que `server.js`
    appelle chaque seconde : jamais par les échanges des cartes, une carte débranchée laisserait la porte ouverte. `confirm` la pose avant d'ouvrir ;
    `Absence.set` appelle `Porte.leave()` au départ. Une échéance n'est effacée que par le verrouillage commencé après elle (`settle` compare l'objet).
    « Jamais » (`lockAfterMinutes: null`) ne vaut pas pendant une absence. `porte.model.js` ne connaît pas l'absence (`isAway` vient du contrôleur) : pas de boucle d'imports.
  - Règles à ne pas casser : aucune route n'ouvre sans ces étapes ; pas de « garder la connexion » ni de réglage qui les saute ; un téléphone par
    compte, jamais remplacé sans la signature de l'ancien ou `npm run oublier-telephone` sur le serveur ; la personne vérifiée (`USER_VERIFIED`) ;
    un compte simple n'ouvre pas (l'administrateur automatique pourrait sinon créer un compte, lui apprendre sa voix et son téléphone).
  - Avant que l'administrateur ait enregistré son téléphone, le premier venu peut le faire à sa place : l'enregistrer dès la mise en service.
  - L'adresse de l'application est retenue à l'enregistrement (`origin`), rien à configurer. En changer (nom, port) : réenregistrer le téléphone.
