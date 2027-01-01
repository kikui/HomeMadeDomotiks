# API : lampes, prises et leurs règles, minuteries

Chemins relatifs à `API/`. L'échange avec la carte : `API/PROTOCOLE-CARTE.md`. Sommaire : [CLAUDE.md](../CLAUDE.md).

- Lampes : `src/models/lumos.model.js`, en mémoire et pas en base, car la carte fait foi et redonne tout chaque seconde.
  C'est toujours la carte qui appelle l'API (`POST /card/sync`) ; un `PUT /lumos/:card/:id` dépose un ordre, confirmé quand la
  carte annonce l'état voulu. Réglages (`isActive`, `color`, `brightness`) : tous décrits dans `SETTINGS`, chacun confirmé ou
  oublié séparément ; `wanted` est un objet partiel ou `null`. Changer un échange : `PROTOCOLE-CARTE.md`, le modèle, `scripts/carte-simulee.js` et leurs tests ensemble.
- Prises (ventilateur, déshumidificateur) : `src/models/prise.model.js`, en mémoire comme les lampes, mais à part, exprès : tout ce qui commande des lampes (« tout allumer », lampes d'une ambiance, minuteries,
  présence simulée) lancerait sinon un appareil. `plugs` et `plugOrders` dans l'échange, `prises` dans `GET /lumos`. `KINDS` : ce qu'une prise peut porter et les mesures qui la lancent ; **jamais un chauffage**.
  Une carte qui n'a que des prises prévient aussi quand elle se tait (`carte.model.js` les range à la suite des lampes).
- Règles des prises : `src/models/air.model.js` (`/air`, lues dans `GET /regles`), en base, `Air.run(absence)` chaque seconde par `horloge.js`, pas par les échanges : le capteur peut se taire et la prise tourner. `calls` : la
  pièce passe le seuil (`HOLD_MINUTES`, puis `back` pour cesser ; `LOST_MINUTES` sans mesure : éteindre). `settle` décide prise par prise : `lit` (à la règle), `refused` (éteinte par quelqu'un), `leaving` (extinction
  en cours), `left` (déjà éteinte depuis le départ), en base (`remembered`) ; `shining` non, exprès : une prise revenue éteinte d'une coupure de courant repart. Au départ, toutes les prises s'éteignent, une fois.
  `air.model.js` n'importe ni `regle.model.js`, qui l'importe pour les pauses (`findRooms`), ni `absence.model.js`.
  - Pour allumer, il faut `isHeard` : la mesure le dit à l'instant. Le souvenir d'avant une panne (`isCalling`) ne sert qu'à laisser tourner. Un ordre d'éteindre venu de quelqu'un peut se perdre : `lit` et `left` n'en tiennent compte
    qu'une fois la prise vraiment éteinte, sinon plus personne ne l'éteindrait. `silentSince` : un capteur muet depuis plus d'une minute, en base, sinon chaque redémarrage redonnerait dix minutes.
    `rooms` : la pièce de chaque capteur, en base aussi, pour que sa pause tienne tant qu'il n'a pas été réentendu.
  - Pourquoi elle tourne (`explain`, le champ `running` de chaque prise) : à une règle si elle est dans `lit`, sinon à qui l'a allumée. `running` (en base) ne retient que depuis quand et `hand` ou `voice` ; la règle et sa pièce se lisent à l'instant.
    Allumée sans que l'API l'ait vue éteinte juste avant (`resting`) : `minutes: null`, jamais une durée inventée. Une autre façon d'allumer une prise : la dire en dernier argument de `Prise.order`, puis dans `pourquoi.ts` et `src/voix/expliquer.js`.
- Minuteries (« dans 30 min ») : `src/models/minuterie.model.js`, éteindre une lampe, une pièce ou une prise, une par cible, en base et recopiées en mémoire (`load`). `run()` est
  appelé chaque seconde par `server.js` et n'attend jamais la base ; ce qui est fini s'efface par `flush`, réessayé. Elles se lisent dans `GET /lumos` (`minuteries`).
  - Tout éteint avant l'heure : elle s'en va. Chaque lampe est éteinte une seule fois (`done`) : rallumée, elle le reste. Retard de 10 min au plus (`LATE_MS`), même si les cartes répondent.
  - Une prise (`plug`) se suit à part (`followPlug`), exprès : `room`, ce sont les lampes, un appareil se nomme. Rien n'y vaut avant d'être vu : elle s'en va prise vraiment à l'arrêt, et l'ordre perdu repart (`askedAt`) ; un autre
    ordre à la place du sien, c'est quelqu'un qui la rallume. Pour `air.model.js`, son arrêt est un geste (`refused`) : ne rien y ajouter. Une cible de plus : `isSameTarget`, `nameOf`, et `cibleDe` dans la semaine.
  - Allumer pour un temps (`turnsOn`, une prise seulement) : en base d'abord, puis l'ordre, sinon un arrêt de l'API entre les deux la laisserait tourner. `orderedUntil` : une carte qui prend l'ordre et se tait paraît à l'arrêt ;
    ne la croire (`Prise.heardAt`) qu'une fois l'ordre expiré, sinon la minuterie s'en va et la prise tourne sans fin.
  - `stopsOf` (`plugStops` dans l'échange, pour toute minuterie de prise) : la carte coupe seule 10 s après l'heure si l'API n'a pas pu. À son retour, `followPlug` redemande l'arrêt d'une prise déjà arrêtée, exprès : `air.model.js` y voit un geste, sinon la règle la relancerait.
    Pour la même raison, une prise se suit dès qu'elle est entendue, sans attendre les 7 s ci-dessous.
  - Après un démarrage, rien pendant 7 s (`Lumos.WAIT_CARDS_MS`, les horaires aussi ; une carte réessaie toutes les 5 s) : tant que toutes les cartes ne sont pas revenues, une pièce paraît éteinte ou vide.
