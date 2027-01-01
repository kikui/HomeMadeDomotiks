# API : les réglages dans un fichier

Chemins relatifs à `API/`. À lire aussi avant d'ajouter un réglage à un modèle. Sommaire : [CLAUDE.md](../CLAUDE.md).

- Réglages dans un fichier : `src/models/reglages.model.js` (`/reglages`, administrateur). Chaque champ y est nommé (`fields`), exprès : rien d'un compte, d'un téléphone, d'une voix ni la position ne doit pouvoir y entrer.
  `plan` vérifie tout le fichier avec le `read` de chaque modèle, puis compare ; `applyAll` n'écrit qu'après, par `create`, `replace` et `remove`, pour que tout ce qui dépend d'eux suive. Horaires : le nom de l'ambiance, pas son identifiant.
  - `replace` et `remove` y reçoivent `{ isRestored: true }` : sur une page, quelqu'un vient de choisir cette chose-là et regarde sa lampe, qui reste comme elle est ; un fichier change tout d'un coup, la
    maison finit donc ce qu'elle a commencé. Règles : `owed` (en base), les règles changées ou retirées depuis qu'une lampe de `lit` brille ; elles l'éteignent s'il n'en reste aucune active pour elle. Réveils : même
    heure, `climb` continue ; sinon `putOut`, et `handled` ne bouge pas. Horaires : `late` reste, et ce qui est dû à la même heure part encore.
  - Partout, fichier ou page : un horaire changé garde le plus grand `handled` (et `launching`), sinon il repartirait s'il se lance pendant l'enregistrement ou à l'heure d'hiver. Réveil arrêté carte muette :
    `borrowed.offUntil`, éteint au retour (`putOutLate`) ; supprimé, ce qu'il doit rendre à sa lampe va dans `reveilsrestes`.
  - Un réglage de plus dans un modèle : l'ajouter à `fields`, sinon il se perd en silence. Une sorte de réglage de plus : `LISTS` (`read` et `MAX` exportés par le modèle), `findCurrent`, `applyAll`, `Part` et
    `changements.ts` côté back-office ; l'accepter absente du fichier, sinon ceux d'avant seraient refusés. `test/reglages.test.js` : `meubler()` en pose un de chaque sorte.
  - Sa route est montée avant `express.json()` dans `app.js` : 1 Mo permis, lu une fois l'administrateur reconnu.
