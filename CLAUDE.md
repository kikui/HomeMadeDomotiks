# HomeMadeDomotiks

Domotique maison, l'application « Maison » : une API (`API/`, Node 26, Express 5, Mongoose 9) et un back-office (`BO/`, Angular 22) ;
leurs essais communs dans un vrai navigateur (`E2E/`, Playwright).
Dépôt public : aucun secret, aucune donnée personnelle ; comptes d'exemple en `@exemple.test`. Commits en français.

Vrai matériel : rien n'est branché. `MATERIEL.md` dit quoi brancher d'abord (bande LED sur une ESP32, liste de commande avec prix), comment une carte joint l'API (HTTPS, une
porte publique limitée à `POST /card/sync`) et ce qui est sûr ou non pour le robot. Ne pas élargir cette porte : la connexion automatique est derrière.

## Mise en service : ce qu'il ne faut pas renommer
L'application en service suit `master` toute seule : chaque version est construite, essayée sur une base vide, puis mise en place. Elle
s'appuie, hors de ce dépôt, sur les noms ci-dessous. En changer un, ou casser une de ces règles, bloque les mises à jour (l'ancienne version reste).
- Construction : `npm ci --omit=dev` dans `API/` ; `npm ci`, puis `npm run build -- --base-href=/` dans `BO/`, qui doit donner
  `BO/dist/BO/browser/index.html`. Ce qui sert à l'API en marche va donc dans `dependencies`, jamais dans `devDependencies`.
- Lancement, depuis `API/` : `node scripts/creer-admin.js <email> <pseudo>` (à chaque démarrage : compte déjà là, il sort en erreur sans rien
  changer), `node server.js`, `node scripts/carte-simulee.js`.
- Variables données, et aucune autre : `MONGO_URL` (base `api`, la seule sauvegardée), `NODE_ENV`, puis `MOT_DE_PASSE` pour le compte ;
  `TOKEN_SECRET`, `CARD_KEY`, `PORT`, `HOST`, `MAISON_CONNEXION_AUTO` pour l'API ; `CARD_KEY`, `CARD_ID`, `API_URL` pour la carte. Une
  nouvelle variable a donc toujours une valeur par défaut : obligatoire, elle empêcherait l'API de démarrer.
- Essai de chaque version : la page et ses scripts se chargent ; `POST /api/v1/user/login` (`email`, `password`) rend `token` (mauvais mot
  de passe : 400) ; `GET /api/v1/lumos` rend `lumos`, dont une lampe `isOnline` en moins de 10 s.
- En marche : aucun accès à Internet, disque en lecture seule sauf MongoDB et `/tmp`, 1 Go de mémoire en tout. Ce qui doit durer va en base,
  et une nouvelle version doit démarrer sur la base de la précédente.
- Gardé par l'essai « mise en service » de `API/test/demarrage.test.js` ; le dossier du back-office, par `E2E/`. Renommer quand même :
  ne pas adapter l'essai seul, la mise en service est à changer d'abord.

## API
- Essayer : `cd API && npm ci && npm run demo` (MongoDB en mémoire, comptes `admin@exemple.test` et `membre@exemple.test`,
  mot de passe `demo`, port 7000, une carte simulée `demo` avec les lampes `plafond` et `chevet` et la bande LED `bande`, les prises `ventilateur` et `deshumidificateur`, les capteurs `salon`, `chambre` et `salle-de-bain` avec une semaine de mesures (dont une fenêtre du salon restée ouverte le dernier matin à 9 h, `FENETRE` de `demo.js`), deux ambiances, une règle salon → plafond, une règle salle de bain trop humide → déshumidificateur, un horaire « Bonne nuit » à 23 h, un robot aspirateur simulé dont une minute passe en une seconde, comme celles des alertes, des minuteries et des pauses, une porte simulée). Pour y accéder depuis l'extérieur d'un conteneur : `HOST=0.0.0.0`.
- Tester : `npm test` (`node:test`, 1 à 2 min, le temps de `semaine.test.js` ; le premier lancement télécharge MongoDB dans `node_modules/.cache`).
- Semaine en accéléré : `npm run semaine -- [nombre] [graine]` (environ une minute par semaine). À lancer après tout changement des règles, horaires, réveils, minuteries ou de l'absence.
  `test/maison-simulee.js` tire au sort une vie et des pannes, et son arbitre relève ce qui contredit les promesses du README, d'après les lampes et le journal seulement. Chaque
  redémarrage y recharge tous les modules de `src/` : ce qui n'est pas en base est vraiment perdu. Une chose de plus que la maison fait seule : lui donner une raison dans
  `raisonsAllumer` ou `raisonEteindre`, et de quoi se produire dans la semaine. Un signalement peut venir de l'arbitre : lire la trace avant de corriger la maison.
  Il compare aussi `Prevu.get()` à sa propre attente (`attendus`), à chaque pas quand il se passe quelque chose, sinon chaque minute, et `arrive` vérifie la minute dite : une chose annoncée de plus s'ajoute aux deux.
  Les alertes : `ecouterClimat` retient ce que l'API a pu entendre, `surveillerAlertes` et `ligneAlerte` y comparent la liste et le journal ; `climat` est le temps qu'il fait dans chaque pièce. Une limite de plus : `EXCES`. Une pièce qui se refroidit d'un coup : `CHUTE`, `ecouterChute` (ce que l'API sait à coup sûr, `surs`, et peut-être, `possibles`) et `ligneChute` ; les fenêtres qui s'ouvrent : tirage `fenetres` ; `verifierFenetres` compare à la fin ce que la courbe montre (`Fenetre.findOf`) aux alertes finies par une remontée (`fenetresFinies`). Le robot et la serrure : `appareils`, `ligneAppareil` et `surveillerAppareils`.
  Les prises : `airs` tient, règle par règle, `peut` (elle demande peut-être) et `sur` (à coup sûr), car un trou ou un redémarrage décale le compte ; une contradiction ne se dit que si les deux sont d'accord.
  Leurs minuteries : `minuteriesPrises`, à part de celles des lampes ; le premier jour, deux ordres d'arrêt se perdent à coup sûr. `lance` : allumée pour un temps (tirage `presse`) ; `parCarte` : coupée par sa carte seule.
  `lignePrise` juge ce que dit le journal, `changementPrise` ce que fait la prise, `surveillerPrises` ce qui dure, `verifierPourquoi` ce que la page en dit, `ligneOubli` et `verifierOubli` les prises oubliées (2 h dans la semaine, `PRISE_OUBLIEE`). Une règle de prise de plus : `AIRS_DE_BASE`. Une prise éteinte par une ambiance : `arreterPrise`, et `attendrePrise` pour un horaire.
  Une semaine sur deux, l'applique du couloir n'a pas de règle (`sansRegle`) : c'est là que se juge la lampe simulée au retour (`aRendre`). Les sorties du soir, carte muette au retour, ont leur tirage (`soirees`).
  Les réglages remis d'un fichier (`remises`) : `remettre` suit chaque `create`, `replace` et `remove` à l'instant où il se fait (`SUIVRE`), et la maison vit une seconde au milieu (`apres`). `REGLES`, `HORAIRES`, `REVEILS`,
  `AMBIANCES` et `airs` sont donc ce qui est réglé en ce moment, par identifiant. `autreFichier` tire un fichier différent ; `viser` retire la règle ou le réveil qui vient d'allumer une lampe. Une sorte de réglage de plus : une ligne dans `SUIVRE`.
  `empeches` : les réveils empêchés ce jour-là, retenus même quand leur nouvelle heure est déjà passée ; la maison, elle, le sait par `handled`.
  Rejouer un cas précis plutôt qu'attendre qu'une graine le tire : `vivre({ scene })`, des gestes écrits à l'heure dite et rien d'autre, sous le même arbitre (`semaine-reveils.test.js`, 6 s par matin).
  Quelqu'un pendant une absence : `passant` (à part de `habitant`), tiré à chaque départ par `prevoirPassants` ; `ecouterPassages`, `lignePassage` et `surveillerPassages` jugent, `ignores` suit les pièces pas écoutées, fichier remis compris.
  Les passages pendant une absence ont leur propre vie d'un jour (`semaine-passages.test.js`) ; les fenêtres ouvertes aussi ; `semaine.test.js` se joue sans eux (`avecPassants: false, avecFenetres: false`), sinon sa graine ne montre plus tout ce qu'elle doit montrer. Un nouvel ajout : son tirage à part, sans jamais
  tirer dans celui d'un autre (`remises`, `soirees`…). `ecouterPassages`, `lignePassage` et `surveillerPassages` jugent, `prevoirPassants` fait passer.
  Le changement d'heure en deux jours : `LUNDI=2030-10-26 npm run semaine -- 1 40 2` (été : `2030-03-30`).
- `src/horloge.js` : ce qui se relit au démarrage (`load`) et ce qui tourne chaque seconde (`RUNS`), partagé par `server.js` et la semaine simulée. Un nouveau modèle à charger ou à faire tourner s'ajoute là.
- `server.js` : connexion à MongoDB puis écoute ; `src/app.js` : l'application Express seule, celle que les tests utilisent.
  `src/routes` → `src/helpers/user.middleware.js` (`loggedIn`, `adminOnly`) → `src/controllers` → `src/models`.
- Toute route est réservée (`loggedIn`, puis `adminOnly` s'il le faut), sauf `/login`, `/login/auto` et `/card/sync` (clé des cartes, `cardOnly`). Une nouvelle route d'administrateur se
  teste avec les cas de `refus()` dans `test/connexion.test.js`.
- Connexion automatique (`MAISON_CONNEXION_AUTO=1`, lue dans `config.js`, éteinte par défaut ; la mise en service s'en sert : ne pas la renommer) :
  `POST /user/login/auto` donne sans mot de passe un jeton du plus ancien administrateur, marqué `isAuto` ; sinon 403, et `loggedIn` refuse
  aussitôt les jetons `isAuto` déjà donnés. Cette route ne répond jamais à un autre site (pas de CORS, `Sec-Fetch-Site`) : c'est ce qui
  empêche une page quelconque, ouverte dans le même navigateur, de commander la maison. Garder ces deux protections. Conséquence pour une
  action sensible : être connecté ne prouve alors plus qui tient l'appareil ; la porte demande donc la clé d'un téléphone.
- Refus : 401 = pas de connexion valable (le back-office renvoie alors à la connexion), 403 = connecté sans le droit. Ne
  jamais répondre 401 à un compte bien connecté : il serait déconnecté.
- Express 5 : une fonction `async` qui lève une erreur arrive seule au gestionnaire d'erreurs de `src/app.js` (500 sans détail).
- Mongoose 9 : plus de callbacks, seulement des promesses.
- Le jeton porte `id`, `isAdmin`, `session` et `expiresAt` (en ms, vérifié par `loggedIn` et lu par le back-office). Il vaut un jour, ou trente si
  `/login` reçoit `remember: true`. À chaque requête, `loggedIn` le compare au compte (`User.access`) : compte supprimé ou `session` différente
  (elle monte à chaque changement de mot de passe) → 401 ; `req.user.isAdmin` vient du compte, jamais du jeton.
- Comptes : `src/models/user.model.js`, en base et recopiés en mémoire (`load`), pour qu'une base en panne n'empêche pas d'allumer une lampe.
  Toute écriture passe donc par ses fonctions, qui tiennent les deux à jour. `deleteUser` refuse le compte dès l'appel, puis efface ce
  qu'il possède ailleurs, et le compte en dernier ; ce qu'un compte possède de plus un jour s'efface dans `remove` (`user.controller.js`).
  Un test sans base annonce ses comptes par `User.trust({ x: false, chef: true })` (identifiant : administrateur ou non).
- Règles des comptes à ne pas casser, à cause de la connexion automatique (quiconque joint l'API est alors administrateur) : l'API ne crée que des
  comptes simples ; changer son propre mot de passe demande l'actuel ; un compte simple ne change que le sien (`PUT /user/:id/password` n'a pas
  `adminOnly`, c'est `setPassword` qui refuse) ; celui d'un autre administrateur ne se change pas (on entrerait dans
  son compte pour y enregistrer un téléphone et ouvrir la porte) ; on ne supprime pas son propre compte, il reste donc un administrateur.
- Le modèle stocke un mot de passe déjà haché ; toute réponse passe par `userMapper`, qui le retire.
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
- Ambiances : `src/models/ambiance.model.js`, en base et communes à toute la maison. Leurs lampes suivent les règles de
  `lumos.model.js` (`readSettings`), donc un nouveau réglage s'ajoute aussi à `lampSchema` et à `toAmbiance`. `launch(id)` passe par `Lumos.order` lampe par
  lampe, puis par `Porte.lock` si `locksDoor`, et rend ce qui n'a pas suivi (`missed`, `isDoorLocked`) : à réutiliser pour lancer une ambiance d'ailleurs (règles, voix).
  Prises : `plugsOff`, une liste de `card` et `id` sans état, exprès : aucune ambiance ne doit pouvoir en allumer une (`readPlugsOff` refuse tout autre champ, `stopPlugs` n'envoie que `isActive: false`). Pour `air.model.js`,
  c'est un geste : la règle qui la demandait attend la fois suivante. Dans `missed` et dans le `late` d'un horaire, une prise porte `isPlug`, car une lampe de la même carte peut avoir le même identifiant.
  `locksDoor` est un oui ou non, exprès : aucune ambiance ne doit pouvoir ouvrir la porte. `ambiance.model.js` importe `porte.model.js`, jamais l'inverse.
- Capteurs : `src/models/capteur.model.js`. Dernières mesures en mémoire, historique en base (`mesures`, un point toutes les
  5 min, effacé après 8 jours). `card.controller.js` vérifie tout le message (`Capteur.read`, puis `Lumos.sync`) avant de noter
  (`Capteur.record`, appelé à chaque échange, chaque seconde). Une mesure de
  plus : `MEASURES`, `pointSchema`, `summarize`, et `mesures.ts` côté back-office. Une base en panne ne doit jamais faire échouer un échange.
  `extremesOf` : le plus bas, le plus haut et les trous d'une mesure (10 min au moins : un seul point manquant n'en est pas un), sur les points de 5 min quelle que soit la période.
- Marches des prises : `src/models/marche.model.js` (`marches`, effacées après 8 jours), une ligne par mise en marche, notée par `card.controller.js` d'après ce que la carte annonce, quel que soit qui l'a allumée. `findInRoom` les joint à
  l'historique d'un capteur (`plugs`), par la pièce où la prise était alors. `until` : la dernière fois vue en marche, écrite chaque minute ; un silence ou un arrêt de l'API de moins de 5 min (`GAP_MS`) ne coupe rien, plus long laisse un trou.
  Rien à voir avec `running` d'`air.model.js`, qui dit seulement pourquoi elle tourne en ce moment. La semaine en accéléré les compare à la fin aux changements que l'API a vus (`verifierMarches`).
- Alertes : `src/models/alerte.model.js` (`surveillances`, en base et recopiées en mémoire par `load`) : chaque capteur entendu une fois, ses seuils et ses
  alertes en cours. `Alerte.run()` est appelé chaque seconde par `server.js`, pas par les échanges des cartes : une carte muette n'échange plus.
  Une limite de plus (trop sec…) : `LIMITS`, le schéma, `toThresholds`, et côté back-office `LIMITS` de `limites.ts` (bornes comprises, lues par le formulaire et par les courbes) et `draft` de `seuils.component.ts`, `alerte.model.ts` et le filtre `sensors` d'`alerte.service.ts` ;
  à la voix, `PARTS` et `NONE` ; dans la semaine, `EXCES` et son temps. Son texte de fin (`over`) est à elle seule : l'arbitre de la semaine s'en sert pour savoir laquelle finit.
  - Fenêtre peut-être ouverte (`drop`, seuil `maxDrop`) : à part de `LIMITS`, car elle compare la mesure à celles des 30 dernières minutes. Le calcul est dans `src/models/chute.js` (`follow`, sans base ni horloge), son état dans `track` ; `drop` et `steadyFrom` en base. La chaleur d'avant
    un redémarrage se relit dans les points de 5 min (`Capteur.findSaved`) ; `from` empêche une chute finie d'être annoncée deux fois. `HOLD_MINUTES` (aérer), `WARM` (été, douche) et `RISE` (refermée) évitent les fausses alertes. Jamais « les fenêtres sont fermées » : personne ne les voit.
    `maxDrop` absent d'une requête ou d'un fichier d'avant : gardé tel quel (`read`). Côté back-office, `DROP` de `limites.ts`, hors de `LIMITS` : aucune ligne de seuil à tracer sur les courbes.
    Sur la courbe de la pièce : `src/models/fenetre.model.js` (`fenetres`, effacées après 8 jours), une ligne par alerte finie par une remontée, notée par `checkDrop` (`from` : le `since` de l'alerte, `to`, `high`, `low`) ; celle qui dure se lit à l'instant (`Alerte.findDrop`, `to` à la
    dernière mesure si le capteur se tait). `Alerte.findDrops` joint les deux, pour `drops` de l'historique et pour la voix : des faits annoncés, pas un calcul refait sur les points (5 min de moyenne ne redonnent pas l'alerte). Seuil changé ou capteur oublié : rien, comme au journal.
  - Un seuil absent en base vaut le seuil par défaut, `null` veut dire « ne pas prévenir ». Seul `replace` écrit les seuils ; `flush` n'écrit que le nom et les alertes.
  - 30 min avant de prévenir (une douche ne compte pas), et `back` pour cesser : sans l'un ou l'autre, une mesure autour du seuil remplirait le journal.
  - Mesure inconnue : l'alerte en cours reste ; après 10 min (`isLost`, mesure par mesure), elle se cache dans `findAll` sans se fermer, et reprend ou finit au retour. La fermer la ferait annoncer deux fois.
    Seuil changé : l'alerte s'en va sans ligne au journal.
  - Ce qui n'est pas encore une alerte est en base dès une minute (`quietSince`, `pending` ; `quietSince` aussi dans `carte.model.js`), sinon chaque redémarrage ferait repartir le compte. `noteWaiting` n'écrit
    qu'une fois par minute au plus. Au démarrage, `WAIT_MINUTES` laisse revenir une carte coupée avec l'API.
- Cartes de lampes muettes : `src/models/carte.model.js` (`cartes`, en base et recopiées en mémoire par `load`), `Carte.run()` chaque seconde comme `Alerte.run()`. `GET /alertes` joint les deux listes
  (`kind: 'card'`, `id` et `room` à `null`, `lamps`). Le nom des lampes est en base, car `lumos.model.js` oublie tout au redémarrage : une carte jamais revenue dit quand même ce qui manque. Une carte sans lampe
  ne prévient pas là, ses capteurs le font. `Lumos.findCards()` donne aussi les cartes sans lampe, `Lumos.findAll()` non : elles y sembleraient muettes.
- Robot et serrure en alerte : `src/models/appareil.model.js` (`appareils`, en base et recopiés en mémoire par `load`). Ici c'est l'API qui interroge (`Robot.get`, `Porte.look`), toutes les 30 s seulement (`READ_MINUTES`) :
  un vrai appareil peut passer par Internet. `GET /alertes` les joint aux autres (`card: null`, `kind: 'robot'` ou `'lock'`, `name`). `FAULTS` : `silent` (10 min) et `stuck` (2 min), comptés à part ; muet, un robot n'est plus dit bloqué, mais
  l'alerte reste ouverte et reprend ou finit au retour. `look()` interroge à l'instant, pour la voix. Un appareil de plus (arrosage…) : une ligne dans `DEVICES`, sa page et son compte dans le menu.
- Prises oubliées : `src/models/oubli.model.js` (`oublis`, en base et recopié en mémoire par `load`), une prise allumée par quelqu'un et qui tourne depuis `hours` heures (`PUT /alertes/prises`). Il ne donne jamais d'ordre.
  `Oubli.run()` tourne juste après `Air.run()`, qui sait qui l'a allumée et depuis quand (`findByHand`) : `from`, dans `running`, est l'instant d'où compter, jamais `null`, et repart quand quelqu'un reprend une prise à une règle.
  Elle ne s'annonce que carte en ligne ; l'alerte en cours se cache dans `findAll` quand `Carte.findAll()` a sa carte. Elle finit par « à l'arrêt » au journal, sauf durée changée, carte oubliée ou prise que la carte n'annonce plus.
- Quelqu'un pendant une absence : `src/models/passage.model.js` (`passages`, en base et recopié en mémoire par `load`). `Passage.notice()` à chaque échange (un passage bref compte), `Passage.run()` chaque seconde (journal, retour, base). Il suit `Absence.findLast()` (`follow`) :
  `absence.model.js` ne le connaît pas. Un capteur ne compte qu'une fois sa pièce vue vide depuis le départ (`emptied`) et 5 min après lui (`LEAVE_MINUTES`). L'alerte (`kind: 'presence'`) est immédiate, la ligne du journal attend `BACK_MINUTES` et porte l'heure du passage
  (`at` de `Journal.note`) : celui qui rentre et le dit n'y laisse rien. `GAP_MINUTES` sépare deux visites, `isSeen` (« J'ai vu ») cache l'alerte jusqu'à la suivante. `ignored` : les capteurs à ne pas écouter, donc un nouveau prévient.
- Règles et absence : `src/models/regle.model.js`, `src/models/absence.model.js`, en base et recopiées en mémoire (`load`, appelé par
  `server.js`). Aucune horloge à elles : `automate` de `card.controller.js` les fait avancer à chaque échange, les ordres partent
  au suivant (`nextSyncMs: 0`). Absence active : les règles se taisent. Une règle allume une lampe (`lamp`) ou toute une pièce (`room`, comparée par `Lumos.isInRoom` ; l'une des deux est `null`),
  dont les lampes sont lues à chaque arrivée (`lampsOf`, `serves`). Elle n'éteint que ce qu'elle a allumé, lampe par lampe (`lit`), et ne rallume
  une lampe éteinte autrement que par une règle (`refused`, déduit de `shining` à chaque échange) que si la pièce est restée vide le temps de la règle.
  Elle donne aussi une intensité et une couleur (`brightness`, `color`, `null` : ne pas y toucher), retenues dans `borrowed` et rendues par `giveBack` une fois la lampe vraiment éteinte :
  jamais dans l'ordre d'éteindre, elle brillerait un instant. Plusieurs règles pour une lampe : `precision` choisit (des heures, puis la lampe plutôt que la pièce) ; l'absence impose un état
  une seule fois (`reached`, en base), puis laisse la main ; au retour, `handBack` confie la lampe simulée à sa règle (`Regle.adopt`) ou l'éteint. Elle est suivie (`leftOn`, en base, 12 h au plus) jusqu'à être vue éteinte : sa carte peut se taire, ou
  l'API venir de redémarrer et ne connaître encore aucune lampe. `handBack` tourne donc chaque seconde, par `horloge.js`, entre les horaires et les réveils. Un ordre d'allumer refusé entre-temps (`Lumos.isWished`) la rend à qui l'a demandé. Au départ, elle lance aussi le robot, une fois (`robotDue`, en base) ; empêché,
  il réessaie chaque minute (`launchRobot`, appelé par `run`, donc seulement si une carte échange).
  Ce qu'une règle retient tient à un redémarrage : `remembered` le rassemble en un document (`memoires`), que `flush` écrit après chaque échange s'il a changé
  (rien qui change chaque seconde ne doit donc y entrer) et que `load` relit. Une chose de plus à retenir : `remembered` et `recall`. `shining` n'y est pas, exprès : une carte
  redémarrée avec l'API revient éteinte sans que personne y ait touché. Un capteur relu (`seenAt: 0`) ne vaut ni arrivée ni pièce vide avant d'avoir été entendu.
  - Pause d'une pièce : `src/models/pause.model.js` ne tient que les pauses (en base, une par pièce, `load`, effacées par un index TTL) ; `regle.model.js` décide de l'effet (`isPaused` : la pièce du
    capteur ou celle de la lampe). Elle finit à l'heure par simple comparaison ; `Pause.run()`, appelé chaque seconde par `server.js`, ne fait que l'écrire au journal.
    `resumed` (retenu en base) : par pièce, l'heure de la fin de sa pause, d'où repart le compte de la pièce vide. Par pièce et pas par lampe : la carte d'une lampe peut se taire toute la pause.
    `followPauses` le tient, à chaque échange et chaque seconde. `mayBePaused` (capteur pas encore réentendu) fait attendre, sans jamais relancer le compte.
    `Regle.leave()` est autre chose : le départ en mode absence, à chaque échange.
  Toute heure affichée ou comparée passe par `helpers/clock.js` (`TIME_ZONE`), jamais par `getHours()`.
- Soleil : `src/helpers/soleil.js`, calculé d'après `POSITION` (`config.js` ; `null` : pas réglée, mal écrite : l'API ne démarre pas). Un moment
  est un texte, partout le même : « HH:MM » ou `sunset+15` ; le vérifier par `isMoment`, jamais par `isTime`. `momentOn(jour, moment)` pour les
  horaires (peut tomber la veille ou le lendemain), `isBetween` pour les plages des règles : le soleil peut passer de l'autre côté de l'heure
  fixe selon la saison, la plage est alors vide, jamais « toute la journée ». La position ne sort dans aucune réponse ni aucun journal.
- Horaires : `src/models/horaire.model.js`, une ambiance ou le robot aspirateur (`action` ; `ambiance` est alors `null`), à heure fixe ou d'après le soleil, en base et recopiés en mémoire (`load`). `Horaire.run()` est appelé chaque
  seconde par `server.js`, comme `Porte.run()`, et pas par les échanges des cartes. `handled` (« AAAA-MM-JJ HH:MM », heure de la maison) : tout ce
  qui était prévu jusque-là est réglé ; il avance au lancement, au tour passé pendant une absence et à chaque enregistrement. Un retard de
  10 min au plus se rattrape (`LATE_MS`). `ambiance.model.js` ne connaît pas les horaires : c'est son contrôleur qui les supprime avec elle.
  - Lampes manquées (carte muette, ordre perdu) : `late`, en base avec l'horaire, suivi par `catchUp` à chaque `run()`, avant les lancements ; `src/models/rattrapage.js` décide pour chaque lampe et chaque prise à éteindre (`Prise.refusalsOf` ne compte que les ordres d'allumer refusés).
    Un geste se reconnaît à l'état de la lampe comparé à `seen` (avant l'ordre), à un ordre contraire en cours, ou à un ordre refusé depuis (`Lumos.refusalsOf`) : une nouvelle façon de commander
    une lampe n'a rien à prévenir, pourvu qu'elle passe par `Lumos.order`. Une chose automatique ne doit donc pas appeler `Lumos.order` pour une carte hors ligne : ce serait pris pour un geste.
  - `skipped` : jours réglés sautés (celui du coucher, même si l'heure passe minuit), en base ; `setSkipped` les change (`PUT /horaires/:id/skipped`, et de même pour un réveil). `handled` n'avance pas
    pour un jour sauté : le rétablir après l'heure le ferait partir en retard, c'est donc refusé. `launching` : ce qui part à l'instant ne se saute plus.
  - Une chose de plus à lancer : une ligne dans `LAUNCHES` (qui note au journal et lève une erreur si c'est à réessayer), `read`, et `horaire.component` côté back-office.
- Ce qui est prévu : `src/models/prevu.model.js` (`GET /prevu`, la case « D'ici demain soir » de la page Règles) ne garde rien ; il réunit le `findUntil` des horaires, réveils, minuteries et
  pauses, trié à l'instant réel. Changer quand l'un d'eux se lance (retard permis, jours, absence) : changer aussi son `findUntil`. `test/prevu.test.js` compare l'annonce au journal d'un jour
  et demi vécu minute par minute. Passé la minute dite, tout ce qui reste est « late » (`stateOf`). Les horaires n'ont qu'un calcul, `launchOf`, pour partir et pour annoncer : ne pas en refaire un.
  Une chose de plus que la maison fait à une heure connue : son `findUntil`, `prevu.model.js`, et `prevu.ts` côté back-office. `datesOf` (`clock.js`) : le ou les instants où il est cette heure.
- Réveils en lumière : `src/models/reveil.model.js`, en base et recopiés en mémoire (`load`). `Reveil.run()` est appelé chaque seconde par `server.js` et n'attend jamais la base ; ce qui
  change s'écrit par `flush`, réessayé. `climb` : la montée en cours, en base aussi, pour la reprendre après un redémarrage.
  - `isTouched` compare la lampe à la dernière intensité demandée (`given`) et à la dernière vue (`seen`) : tout autre changement ou ordre, d'où qu'il vienne, l'arrête pour ce jour-là. Rien à
    prévenir ailleurs : une nouvelle façon de commander une lampe n'a pas à connaître les réveils. Il n'ordonne `isActive: true` qu'avant de l'avoir vue allumée, jamais ensuite : il rallumerait ce qu'on éteint.
  - `borrowed` : l'intensité d'avant (`before`), avec la dernière demandée (`given`) et celle qu'avait la lampe à ce moment (`last`, si l'ordre se perd), rendue une fois la lampe éteinte (`giveBack`, à appeler avant les ordres du tour), comme pour les règles, mais retenue en base.
  - `date` : une seule fois (demandé à la voix), effacé par `run()` le surlendemain ; `skipped` : jours sautés. `setOnce` et `skipDay` agissent, `lookOnce` et `lookSkip` disent ce qui changerait.
    `isAhead` compte aussi les jours sautés, exprès : « annule le réveil » dit deux fois n'en annule pas deux. `putOut` éteint la lampe de celui qui monte.
  - Les calculs d'heure et de jours partagés avec les horaires (`dateOf`, `weekday`, `shiftDay`, `isDays`) sont dans `helpers/clock.js`.
- Journal : `src/models/journal.model.js` (`evenements`, effacés après 8 jours). `Journal.note({ text, how, user, problem, isPrivate })` ne s'attend
  pas et ne lève rien ; base arrêtée, les lignes attendent en mémoire. C'est le modèle qui agit qui note (ambiances, règles, absence, porte), avec ce
  que l'appelant sait du comment (`by`, `Journal.touchedBy(req.user)` pour un geste). Une chose nouvelle qui se fait seule ou peut échouer : y ajouter sa ligne.
  - Ce qui réessaie tout seul note son premier échec et son succès, jamais chaque essai. Une lampe commandée à la main n'est pas notée.
  - `isPrivate` : ce qui touche à l'ouverture de la porte, vu des administrateurs et du compte concerné seulement. Le nom d'un autre compte n'est
    donné qu'aux administrateurs ; il est lu à l'affichage, jamais écrit dans la ligne. Ne jamais y mettre ce qui a été dit à voix haute.
  - `isHowPrivate` : la ligne se voit, son comment non (« Seule, après une ouverture » disait à un compte simple que la porte avait été ouverte).
  - « Lancée » ou « Allumé » veut dire que l'ordre est parti vers une carte en ligne, pas que la carte l'a confirmé.
- Robot aspirateur : `src/robots/index.js` décrit l'interface (`read`, `start`, `stop`, `dock`) et choisit d'après `ROBOT`
  (`simule`, seule valeur et valeur par défaut) ; `src/robots/simule.js` calcule tout depuis l'heure, sans minuterie ni base.
  Un vrai robot (Dreame D10 Plus Gen 2) : une classe et une ligne là, rien d'autre à changer. `src/models/robot.model.js` borne
  l'attente à 4 s, garde le dernier état connu et cache le détail des pannes ; `Robot.use(robot)` en change (démo, tests).
- Commande vocale : `src/models/voix.model.js` (une voix par compte, empreintes en base, jamais de son ni de texte), en quatre morceaux :
  `src/voix/comprendre.js` (texte → ordre, sans modèle, avec `phrases.js` et `mots.js` ; `entendre.js` y joint la seconde écoute), `src/voix/local.js` (lance `ecoute.js`, le processus qui porte les modèles, et
  l'arrête après 10 min sans servir ; 400 Mo de mémoire, 5 à 10 s au premier ordre) et `src/voix/modeles.js` (adresses et empreintes des
  fichiers, dans `API/modeles`, hors dépôt). Modèles absents : l'API marche, les pages ne montrent rien de la voix.
  - Un ordre n'est fait que d'une voix apprise (`recognize`, cosinus ≥ `SAME_VOICE`), quel que soit le compte connecté ; seule exception,
    « verrouille la porte ». Pour ouvrir la porte, une voix ne suffit pas : elle s'enregistre et s'imite, et une voix étrangère passe 4 fois sur 1 000.
  - `comprendre.js` : chaque mot doit avoir une place, sinon refus (« Je ne connais pas… »). Garder cette règle : c'est elle qui donne
    0 mauvais ordre. Un mot de plus : dans les listes du haut, écrit normalement (`list` retire accents et lettres doublées).
  - Pièces (`lamp.room`, dite par la carte) : `findRooms` les reconnaît à leurs mots exacts (jamais à peu près : « ballon » vaut presque « salon »), et
    `doubtRooms` exige alors la forme d'un ordre, car une pièce se dit dans bien des phrases qui n'en sont pas. Toute façon de parler ajoutée là
    s'ajoute aussi aux phrases refusées de `test/voix.test.js`. Le nom entier d'une lampe (« lumière du salon ») passe avant la pièce.
  - `src/voix/phrases.js` : robot, départ, retour. Des phrases entières (`whole`), écrites comme les rend `wordsOf` (`mots.js` : ni
    accents, ni lettres doublées, donc « pase », « comence »). Rien ne peut suivre : « je m'en vais me coucher » n'est pas un départ. Le nom exact d'une
    ambiance passe avant. Une façon de dire de plus : une forme ici, et la phrase normale qui lui ressemble dans les refus de `test/voix.test.js` et dans `TRAPS`.
  - L'air d'une pièce (« il fait combien dans la chambre ? », « est-ce que la salle de bain est humide ? ») : `src/voix/climat.js` reconnaît la phrase et la pièce (nom exact du capteur), après toutes les questions de `questions.js` ; `src/voix/relever.js` lit
    `Capteur.findAll` à l'instant et répond oui ou non d'après les seuils (`Alerte.judge`), pas d'après les alertes, qui attendent 30 min. Mesure illisible, capteur muet ou seuil coupé : ni oui ni non, jamais d'après une vieille mesure.
    Un capteur jamais réentendu depuis le démarrage vient d'`Alerte.findUnheard` (`measures` vide). Sans pièce, refusé exprès : ce peut être le temps dehors. Un constat (« la salle de bain est humide ») aussi. Tout refus y est `isAsked` : la seconde écoute ne donne qu'une réponse.
    « Où fait-il le plus chaud ? » : `MOSTS` (`climat.js`) et `tellMost` (`relever.js`), champ `most`, toute la maison seulement. Un capteur muet ou illisible ne compte jamais, mais est nommé ; à égalité telle qu'elle se lit, toutes les pièces sont dites. Une mesure de plus à comparer : `MEASURE_OF`, `MOST` des deux fichiers.
    « Combien a-t-il fait cette nuit dans la chambre ? » : `readSpan` (`climat.js`) retire le moment (`SPANS`) de la phrase, `PAST_VALUES` lit le reste ; champ `span`. `tellPast` (`relever.js`) répond d'après `Capteur.findExtremes`, qui lit la base et le point en cours, même pour un capteur pas réentendu depuis le démarrage.
    Un trou de 10 min ou plus (`MIN_GAP_MS`) est toujours dit. Un moment de plus (« lundi ») : une ligne dans `SPANS`, ses bornes dans `readSpan` de `relever.js`, et ses phrases dans `PAST_QUESTIONS` (`mesurer-voix.js`). « Hier soir » et « avant-hier » sont refusés exprès, jamais lus « hier ».
    « Est-ce qu'il a fait froid cette nuit dans la chambre ? » : `PAST_CHECKS` (`climat.js`), champs `asked` et `span`, et `tellPastCheck` (`relever.js`), d'après les seuils d'aujourd'hui (`Alerte.judge`) et `Capteur.findTimes`, qui rend les moments dépassés. « Non » seulement si rien n'a manqué ; sinon « Pas d'après les mesures ».
    « Est-ce qu'il **fait** froid cette nuit ? » est refusé : maintenant, ou la nuit qui vient ? Phrases mesurées : `PAST_CHECK_QUESTIONS`. Les confusions (« pierre » pour « hier ») sont dans `PAST_MISHEARD`, essayées seulement si la phrase telle quelle n'est pas une question : une pièce peut s'appeler « Chambre de Pierre ».
  - Ce qui s'est passé (« … aujourd'hui ? », « … en mon absence ? ») : `src/voix/bilans.js` reconnaît la phrase (le moment est obligatoire), `src/voix/raconter.js` résume `Journal.findBetween`. L'absence vient d'`Absence.findLast` (`last`, en base), pas du texte du journal.
    `GET /absence/resume` rend la même réponse sans la demander, un jour après le retour (`Absence.backAt`) ; là, seul le compte dit s'il est administrateur.
    `answer(question, { isAdmin })` : vrai seulement si la voix **et** le compte connecté sont d'un administrateur. Garder les deux. Toute autre réponse qui dirait une chose réservée passe par là. Une réponse de plusieurs lignes : `\n` dans `done`.
  - Quelqu'un pendant l'absence (« est-ce que quelqu'un est passé en mon absence ? ») : `src/voix/visites.js` reconnaît la phrase (le moment, `AWAY` de `bilans.js`, en est d'abord retiré) et la pièce (nom exact d'un capteur de présence), `src/voix/guetter.js` répond : les lignes `Passage.SEEN` du journal
    et `Passage.findVisits` pour l'absence en cours. « Non » seulement si `limits` est vide : trou de 10 min (`Capteur.findPresence`), pièce pas écoutée, pièce occupée dès la première mesure (`stayedUntil`), journal de huit jours. Une nouvelle raison de n'avoir pas pu voir s'y ajoute. « Y a-t-il quelqu'un ? » sans l'absence, c'est maintenant : ligne suivante.
  - Quelqu'un en ce moment (« y a-t-il quelqu'un dans le salon ? », « est-ce que la maison est vide ? ») : `src/voix/presences.js` reconnaît la phrase, après `visites.js` (dont il reprend `WHO`, `HOUSE`…), `src/voix/apercevoir.js` répond d'après `findWatching` (`guetter.js`) : un capteur muet, illisible ou pas réentendu donne « je ne sais pas » (`lost`), jamais « personne ».
    Occupé ou vide (`STATES`) ne se lit que d'une vraie pièce, car une ligne aussi est occupée. « Dans quelle pièce » passe avant les autres formes, sinon c'est un nom de pièce.
  - Prises (« allume le ventilateur ») : `src/voix/prises.js`, des phrases entières et des noms exacts (`KIND_NAMES`, ou le nom donné par la carte), jamais à peu près : « l'humidificateur » vaut presque « le déshumidificateur ». Lu par `read` après une ambiance exacte et le robot, avant tout nom approchant,
    jamais avec un mot de `REFUSED`. Les ordres sont d'un type à part (`plugs`, `Prise.order`) : une prise n'entre jamais dans `lamps`, donc « allume tout » ne peut pas y toucher. « Mais » (« mets ») ne vaut que devant « … en marche », « était » (« éteins ») qu'au tout début ; « active » et « mets le ventilateur » seul sont hors des formes, exprès. Un genre de prise de plus dans `KINDS` : son nom dans `KIND_NAMES`.
  - Questions sur une prise (« pourquoi le ventilateur tourne ? », « est-ce que le déshumidificateur est allumé ? ») : les formes sont dans `questions.js` (`PLUG_ASKED`), le nom se lit par `readPlugs` (`prises.js`, exact lui aussi), la réponse dans `src/voix/expliquer.js`,
    d'après `Air.explain`, comme la page Lumos. Ses mots doublent ceux de `pourquoi.ts` : changer les deux ensemble. Deux prises du même nom : la réponse dit les deux. « Le ventilateur tourne » est un constat, refusé en disant comment le demander.
  - Minuteries (« éteins le salon dans 30 minutes ») : `src/voix/durees.js` lit la durée, entière ou rien ; `findDelayedOff` la retire et comprend le reste comme un ordre
    d'éteindre, verbe en tête (« le salon s'éteint dans… » est un constat), avec une lampe, une pièce ou une prise nommée (jamais mélangées ; « arrête » ne vaut que pour une prise). Le risque est d'éteindre tout de suite : `isTimed`
    marque un refus où un temps a été dit, et la seconde écoute (`entendre.js`) ne peut alors donner qu'une minuterie. `findCancel` : « annule la minuterie ».
    « Allume le ventilateur pendant 30 minutes » : `findTimedOn`, une prise seulement. Le risque est d'allumer sans fin : « pendant », ou « pour » avant un nombre, rend aussi `isTimed`.
  - Questions (« qu'est-ce qui est allumé ? ») : `src/voix/questions.js` reconnaît des phrases entières, `src/voix/repondre.js` lit la maison et répond, sans jamais donner d'ordre. Lues avant tout
    ordre : « est-ce que la porte est verrouillée ? » contient les mots de « verrouille la porte ». Il faut la forme d'une question, car le ton ne s'écrit pas ; un constat (« le chevet est allumé »,
    « la porte est fermée ») est refusé (`isStatement`, `findDoor`). `isAsked` marque une question pas comprise : la seconde écoute ne peut alors donner qu'une réponse. Une voix inconnue n'en obtient aucune
    (la réponse dit si la maison est vide ou ouverte). Une lampe dont la carte est muette : dire qu'on ne sait pas, jamais « tout est éteint ».
    `withPlugs` : « ce qui », « quelque chose », « tout » ou « la maison » comptent aussi les prises ; dès que « lampes » ou « lumières » est dit, ou une pièce seule (« le salon est-il éteint ? »), les lampes seulement, et la réponse dit « aucune lampe allumée », pas « tout est éteint ».
    Même partage pour l'ordre « éteins tout » (`withPlugs`, `comprendre.js`) : `tellStillRunning` (`repondre.js`) ajoute « Toujours en marche : … » à la réponse, sans jamais commander une prise ; `orders` ne contient que des lampes.
  - Prochain réveil, prochain horaire (« à quelle heure est mon réveil ? ») : les formes sont dans `questions.js` (`findPlanned`), la réponse dans `src/voix/prevoir.js`, d'après `Reveil.findNext` et `Horaire.findNext`, qui
    ne changent rien. Les confusions (« mon rêve », « et je réveille demain ») n'y sont admises que parce qu'une question ne fait rien : ne pas les reprendre dans `reveils.js`. Une question refusée est toujours réécoutée, même `isFinal`.
  - Alertes (« est-ce que tout va bien ? », « y a-t-il un capteur muet ? ») : les formes sont dans `questions.js` (`ALERTS`, `PARTS` pour un seul genre d'alerte), la réponse dans `src/voix/signaler.js`, d'après `findAlerts` (toutes les alertes, `Passage.findAll` d'abord), comme les pages.
    « Oui » seulement si tout répond à l'instant : `look()` des trois modèles donne ce qui se tait depuis trop peu pour une alerte. Demander un genre dit aussi les autres alertes. Toute la maison seulement ; une pièce dite est refusée, pas ignorée.
    « Tout va bien » est un constat, refusé en disant comment le demander. Un genre d'alerte de plus : une ligne dans `PARTS` et dans `NONE`.
  - La fenêtre d'une pièce (« est-ce que la fenêtre du salon est ouverte ? ») : `src/voix/fenetres.js` reconnaît la phrase et la pièce (nom exact d'un capteur de température ; sans pièce ou « de la maison », c'est l'alerte ci-dessus), `src/voix/deviner.js` répond d'après `Alerte.lookDrop` (`Chute.look`) :
    la chute suivie, même pas encore annoncée, sinon celle des 30 dernières minutes, qui se dit aussi au chaud ou seuil coupé. « Peut-être » au mieux, jamais « oui » ni « fermée » ; sans mesure à l'instant, « je ne sais pas ». `from` : d'où comptent les mesures, à dire s'il en manque.
    « … est **restée** ouverte cette nuit ? » : `WAS_ASKED` (`fenetres.js`), champ `span`, le moment retiré par `readSpan` de `climat.js` ; sans pièce, tous les capteurs de température. `tellPast` (`deviner.js`) répond d'après `Alerte.findDrops`, la même lecture que la courbe, jamais un calcul sur les points.
    Ce qui n'a pas pu se voir se dit : trou, aucune mesure, seuil coupé (`Alerte.maxDropOf`), pièce restée assez chaude (`WARM`). « Est ouverte cette nuit » et « hier soir » (`OTHER_SPAN`) sont refusés exprès. `findWindow` est lu avant `findClimate`, qui refuserait « y a-t-il eu une fenêtre ouverte ».
  - Un seul appareil (« est-ce que le robot est bloqué ? », « est-ce que la serrure répond ? ») : les formes sont dans `questions.js` (`DEVICES`), la réponse dans `signaler.js` (`tellDevice`), d'après `Appareil.lookAt`, qui interroge à l'instant.
    Elle dit aussi les autres alertes. Muet, on ne sait pas s'il est bloqué : « je ne sais pas », jamais « non ». « Le robot est bloqué » est un constat, refusé en disant comment le demander. Refusés exprès : « la serrure est bloquée ? »
    (verrouillée ou coincée ?) et « l'aspirateur marche ? » (il peut répondre sans nettoyer). Un appareil de plus : une ligne dans `DEVICES`, `DEVICE_EXAMPLES` et `THE`.
  - Réveils (« réveille-moi à 7 heures ») : `src/voix/reveils.js` lit la phrase, l'heure et le jour, sans connaître l'heure qu'il est ; `src/voix/reveiller.js` choisit le jour et la lampe. Une heure mal entendue l'est
    aussi à la seconde écoute (mesuré, quatre écoutes) : régler ou couper n'est donc jamais fait par la voix, seulement proposé (`proposal`), et fait par `confirm` quand la page le rend. Ne pas sauter cette étape.
    Seul « arrête le réveil » agit tout de suite. `isAlarm`, `isNoAlarm` : la seconde écoute ne peut alors donner qu'un réveil, ou que l'annuler.
  - Pauses (« pas d'automatismes au salon pendant deux heures ») : `src/voix/pauses.js` lit la phrase, la pièce et la durée (les deux obligatoires) ; `src/voix/suspendre.js` propose la pause (`proposal`, `confirm`), jamais
    faite par la voix seule : « huit heures » s'entend « dix heures ». Reprendre est immédiat. « Active les règles » est refusé exprès (fin de « désactive »). `isPause`, `isNoResume` : la seconde écoute ne peut alors donner que cela, et jamais une
    reprise après un « pas » ou une durée. « Pause » s'entend « pose ». Les pièces viennent des lampes, des capteurs et des règles (`rooms`).
  - « Mais bonne nuit » (`isUnsure`, « mais » juste avant le nom) : « mets » ou « remets », le texte ne le dit pas. `src/voix/lancer.js` la propose (`proposal`), `confirm` la lance. Ne jamais la lancer directement, même si la seconde écoute entend « mets » ; « de bonne nuit »
    (« pas de… ») reste refusé pour de bon.
  - Ambiance un peu déformée (« peux-tu danser bonne nuit », « passe un monde soirifisme ») : `src/voix/rapprocher.js`, appelé par `entendre.js` après deux refus non définitifs, la propose comme « mais bonne nuit », jamais ne la lance. Le nom ou le
    verbe doit être bien entendu, pas aucun des deux, et la phrase garder la forme de `isLaunchAround` (`comprendre.js`). Un « pas » ou un temps dans une seule des deux écoutes : rien. Seul, sans « lance » ni « mode », un nom à peu près n'est aussi que proposé (`isUnsure`). Les seuils sont réglés sur 320 lancements dits : les changer, c'est refaire `ambiances --fois 10` et `pieges`.
  - Horaires sautés (« pas de Bonne nuit ce soir », « rétablis l'aspirateur demain ») : `src/voix/sauts.js` lit la phrase, ce qui se lance et le jour ; `src/voix/sauter.js` cherche les lancements dans `Horaire.findUntil`, les propose (`proposal`), et `confirm`
    passe par `Horaire.setSkipped`. Le jour est obligatoire, exprès : « remets bonne nuit » s'entend « mets bonne nuit », qui lance ; avec un jour, aucun ordre immédiat ne se comprend. `isSkip`, `isNoRestore` : la seconde écoute ne peut alors donner que cela, et jamais rétablir après un « pas ».
    `isHalfAmbiance` (`comprendre.js`) : « de bonne nuit », le reste d'un « pas de… », refusé sans réécouter ; « mais bonne nuit », le reste d'un « remets… » ou un « mets », seulement proposé (`isUnsure`). « Désactive » et « active » sont hors des listes, exprès : l'un finit comme l'autre.
  - Lancer une ambiance : `isLaunch` (`comprendre.js`) demande la forme d'un ordre autour de son nom, même exact ; des mots de `FILLER` ne suffisent pas (« est-ce que bonne nuit est… », « bonne nuit et à… »,
    « j'ai lancé bonne nuit » la lançaient). Une façon de dire de plus : dans `WISH`, `LAUNCHES` ou `THE`. Le test coupe chaque phrase refusée après chaque mot : y ajouter la phrase normale qui lui ressemble.
    Refusé pour de bon, car la seconde écoute n'entendrait peut-être que le nom. Dans une question ou un horaire à sauter, le nom seul se lit (`isOrder: false`). Pareil pour une lampe : « le chevet est bleu » et « le chevet bleu » sont des constats, « le chevet en bleu » un ordre (`isDescription`).
  - `LOST_END` (`comprendre.js`) : le petit mot que la reconnaissance ajoute souvent à la fin (« … répondent à », « … s'éteint et ») est retiré d'une question, jamais d'un ordre : il a peut-être perdu sa suite.
  - Pas compris : le même son est réécouté une fois, avec un silence de départ plus court (`isSecond`). Jamais après un « pas », un « sauf »… (`isFinal`), sauf dans une question.
  - Encore à redire : `src/voix/conseiller.js` (`advise`, appelé par `entendre.js`) ajoute au refus la tournure qui s'entend mieux (`order.advice`, seconde ligne de `message`), pour un retour ou une ambiance (`nearAmbiance`). Ne conseiller qu'une tournure mesurée
    meilleure (`--fois 10` : 12 essais ne départagent pas), et garder le silence après un « pas », une question ou un temps. Un refus `isFinal` sans seconde écoute n'en a pas : sa raison dit déjà quoi dire. La mesure écrit le conseil derrière chaque phrase perdue.
  - `MISHEARD` (`comprendre.js`) : les confusions relevées, essayées seulement après un refus. Un vrai mot (« banque », « cheval ») n'y est corrigé
    qu'après un verbe d'ordre. « On monte le chevet » et « on demande le chevet » se disent vraiment : laissés à redire, même si « augmente le chevet » s'entend ainsi. Une couleur devant la lampe, sans verbe
    (« au blanc de chevet », `isDescription`), ne règle rien : c'est « augmente » mal entendu. En ajouter une : ajouter aussi à `TRAPS` (`mesurer-voix.js`) la phrase normale qui lui ressemble, puis mesurer.
  - Mesurer ce qu'on change, sans script à part : `npm run voix:mesurer -- <parties>` (`--liste` les donne), puis `--neufs` une fois la mise au point finie. Une liste de phrases de plus : une ligne
    `spoken(…)` dans `PARTS` (`mesurer-voix.js`) et son nom dans les exports ; un essai refuse une liste sans partie. Ajouter `pieges` si la grammaire accepte plus qu'avant.
    Un autre essai vérifie que, telles qu'écrites, les phrases à comprendre le sont et que les pièges sont refusés : un piège devenu une vraie question quitte `TRAPS`, sinon sa réponse compte comme un ordre parti.
    `ecoutes-mesure.js` : le texte entendu de chaque son, gardé dans `modeles/mesure/ecoutes.jsonl`. Après un changement de grammaire, la mesure relit les mêmes textes en moins d'une minute ; seuls `ecoute.js`, `modeles.js` ou `wav.js` changés (`LISTENING`), ou `--neufs`, font réécouter.
    Toute la mesure sur des sons neufs : une heure environ (5 700 sons à dire, puis à écouter deux fois pour ceux pas compris).
    `reprise-mesure.js` : la mesure en cours, écrite phrase par phrase dans `modeles/mesure/en-cours-*.jsonl`. Elle vaut pour la même demande et le même code (`CODE`) : toucher à `src/voix` ou au script la fait
    recommencer, sons neufs compris (mais pas réécouter). Un résultat gardé est du JSON : y mettre ce que l'ordre fait (`done`), jamais l'ordre lui-même.
  - `mesurer-voix.js` : 1 Go de mémoire environ (`--expose-gc` et `freeMemory` : la synthèse aussi ne rend ses sons qu'au ramasse-miettes), jamais deux à la fois. Arrêté ou tué faute de mémoire : relancer la même commande, il reprend. Un flux de sherpa n'est rendu que par `global.gc()` (`--expose-gc`) : sans lui, 2 Go par processus.
  - Changer de modèle, de seuil ou de silence ajouté : refaire `npm run voix:mesurer` et les chiffres du README. Le tableau vient d'une seule mesure, tout avec le même code : une ligne de plus se mesure avec les autres (`--neufs` sur sa partie, puis tout, sans réécouter). Changer de modèle
    d'empreinte : changer aussi `SPEAKER_MODEL`, les voix sont alors à réapprendre.
  - Vérifier la licence de tout nouveau modèle : ceux de NVIDIA NeMo sur NGC, aussi bons, n'en ont pas une libre.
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
- Un refus prévu se lève avec `helpers/fail.js` (`err.status` en 4xx), en français : la page Ambiances montre ce message tel quel ; `src/app.js` cache le message des 5xx et les écrit au journal.
- `test/lumos.test.js` : lampes et protocole, avec la vraie carte simulée et sans base ; seule l'heure (`Date`) est simulée.
- `test/minuteries.test.js` : minuteries, avec une base ; l'heure est simulée, `passer(durée)` fait échanger les cartes et appelle `Minuterie.run()`.
- `test/ambiances.test.js` : ambiances, avec une base et deux cartes simulées.
- `test/capteurs.test.js` : capteurs et historique, avec une base ; l'heure est simulée, `Capteur.flush()` attend l'écriture.
  La carte simulée calcule ses mesures depuis l'heure (`SENSORS`), la démo en tire son passé (`fillPast`) ; `walk(id)` fait entrer ou sortir quelqu'un, `feel(id, mesures)` impose des mesures.
- `test/prises.test.js` : prises, leurs règles et les prises oubliées, avec une base ; `air` est le temps qu'il fait, `passer(minutes)` échange et appelle `Air.run()`, `Carte.run()` et `Oubli.run()` toutes les 10 s ; un ordre expire en 5 s, donc `basculer` échange aussitôt.
- `test/marches.test.js` : quand les prises ont tourné, avec une base ; l'heure est simulée, `marches()` les rend en minutes depuis midi.
- `test/alertes.test.js` : alertes, avec une base ; l'heure est simulée, `passer(minutes)` fait échanger la carte et appelle `Alerte.run()` chaque minute.
- `test/chutes.test.js` : pièce qui se refroidit d'un coup, sur le même modèle ; `aller(degrés, minutes)` y mène la température peu à peu, `demander()` est la réponse à la voix, `fenetres(période)` ce que la courbe en montre, en minutes. `alertes.test.js` coupe ce seuil, car le froid y arrive d'un coup.
- `test/passages.test.js` : quelqu'un pendant une absence, avec une base ; l'heure est simulée, `la` dit où il y a quelqu'un, `partirPourDeBon()` rend la maison vide depuis dix minutes ; `demander(asked, ...pièces)` est la réponse à la voix sur l'absence, `maintenant(asked, ...pièces)` celle sur l'instant.
- `test/cartes.test.js` : cartes de lampes muettes, sur le même modèle ; `passer(minutes, ...cartes)` ne fait échanger que les cartes données.
- `test/appareils.test.js` : robot bloqué ou muet, serrure muette, avec une base ; `passer(minutes)` avance de 30 s en 30 s, `muets` dit qui se tait.
- `test/robot.test.js` : robot, sans base ; `block(raison)` et `release()` le coincent et le libèrent.
- `test/regles.test.js` : règles et absence (départ du robot compris), avec une base ; l'heure est simulée, `passer(durée)` l'avance et fait échanger la carte ; `redemarrer()` fait oublier à l'API tout ce qui n'est pas en base. Les pauses y sont aussi.
- `test/horaires.test.js` : horaires, avec une base ; l'heure est simulée, `aller(date)` y va et appelle `Horaire.run()`. `manquer()` : « Bonne nuit » partie carte débranchée.
- `test/reveils.test.js` : réveils, avec une base ; l'heure est simulée, `jusqua('06:45')` y va par pas de 20 secondes et rend les intensités traversées.
- `test/prevu.test.js` : ce qui est prévu, avec une base ; l'heure est simulée.
- `test/soleil.test.js` : le calcul (heures publiées de quatre villes et de Paris), les plages et la route, sans base. Un autre fuseau y demande un autre processus.
- `test/reglages.test.js` : réglages dans un fichier, avec une base ; `vider()` donne une base neuve, comptes gardés.
- `test/remise.test.js` : un fichier remis pendant que la maison vit (règle, réveil ou horaire en cours), avec une base ; l'heure est simulée, `passer(durée)` fait tourner la carte et `Horloge.RUNS`, `enLigne` la débranche.
- `test/journal.test.js` : journal, avec une base, une carte, une serrure, une oreille et un téléphone simulés ; `lignes()` rend tout ce qui est noté.
- `test/voix.test.js` : commande vocale, avec une base et une oreille simulée (`Voix.use`) ; aucun modèle à installer.
- `test/porte.test.js` : porte, avec une base, une oreille et un téléphone simulés (les signatures sont vraies) ; `figer(t)` fige l'heure et rend `avancer(durée)`, qui appelle `Porte.run()`.
- `test/connexion.test.js` : la connexion et les comptes (la voix et le téléphone d'un compte supprimé : `test/porte.test.js`) ; `test/infos.test.js` : l'état du serveur, base arrêtée comprise ; `test/demarrage.test.js` : les vraies commandes, chacune dans son processus.

## Back-office
- Essayer : l'API de démo d'un côté, `cd BO && npm ci && npm start` de l'autre, puis `http://localhost:4200`. Depuis
  l'extérieur d'un conteneur : `npm start -- --host 0.0.0.0`.
- Tester : `npm test` (Vitest et jsdom, sans navigateur, environ 10 s). Construire : `npm run build`.
- L'API est appelée à la même adresse que la page, relative à `<base href>` (`src/app/api.ts`, sans `/` au début) : l'application
  se publie aussi sous un sous-chemin (`npm run build -- --base-href /maison/`). Aucun lien absolu, aucun fichier pris sur Internet ; en développement, `proxy.conf.json` renvoie `/api` vers
  le port 7000.
- Composants autonomes (pas de NgModule), chacun importe les modules Material qu'il utilise. Pas de zone.js : tout état
  modifié après une réponse de l'API doit être un `signal`, sinon la page ne se redessine pas.
- `src/app/app.routes.ts` : les pages, enfants de `Core/menu/` (le menu et la déconnexion), derrière `authGuard`. Une nouvelle
  page : une route enfant ici et une ligne dans `links` de `menu.component.ts` (nom court et pictogramme au trait). `Core/` : les pages ; `Services/` ; `Models/` (majuscules : Linux
  distingue la casse).
- Charte, commune à toutes les pages : `src/styles.scss`. Toute couleur vient de ses variables, claires ou sombres selon
  l'appareil : `--bg` (fond), `--fond2` (fond secondaire), `--carte`, `--texte`, `--doux` (texte secondaire), `--trait`
  (bordures), `--accent` (vert : ouvert, actif, en marche), `--orange` (lampe allumée, attention), `--rouge` (panne). Jamais de
  couleur en dur dans une page. L'orange n'est pas assez lisible pour du texte. Angular Material reçoit les mêmes par `mat.theme`.
  Une case : fond `--carte`, bordure `--trait`, coins de 16 px ; un bouton : `matButton`, coins de 10 px. `main`, `h1`, `.error`
  et `.offline` y ont déjà leur style. Pictogrammes : SVG au trait, case de 24, `currentColor`.
- Onglets (`Core/menu/`) : fixés en bas jusqu'à 720 px, dans l'en-tête au-delà. Cinq au plus, 9 lettres au plus par nom : la
  barre est pleine à 320 px. Une page de plus se range ailleurs, comme Porte et Infos (`asides`), à droite de l'en-tête (pictogramme seul jusqu'à
  880 px ; l'en-tête est plein aussi, le nom « Maison » s'y cache sous 360 px et de 721 à 780), ou prend la place d'un onglet. Vérifier une page en 320, 390, 760 et 1280 px, en clair et en sombre ; l'en-tête, aussi en 721, 781 et 881, avec « Déconnexion ».
- Icône : `public/icone.svg`, d'où viennent `icone-192.png` et `icone-512.png` (à refaire ensemble : une capture du SVG à ces
  tailles dans un navigateur) ; `public/manifest.webmanifest` rend l'application installable. Pas de service worker : rien hors ligne.
- `src/app/app.component.spec.ts` : l'application entière avec ses vraies routes, API simulée. `src/testing/fake-token.ts` :
  un jeton de test.
- `src/app/auth.interceptor.ts` joint le jeton aux appels à l'API ; sur un 401, il efface le jeton et ramène à la connexion, sauf un
  jeton automatique (`isAuto`) : il en demande un autre et renvoie l'appel, une seule fois, sans rien montrer.
- Réouverture : le jeton est dans `localStorage` (« Rester connecté », coché par défaut, et connexion automatique) ou dans `sessionStorage`
  (case décochée) ; ne passer que par `token.model.ts`. `app.component.ts` retient chaque page ouverte (`last-page.ts`) ; l'adresse
  d'ouverture (`./`) mène à `/login`, dont le garde ouvre la dernière page si la connexion tient. Tests : `src/app/reopen.spec.ts` ; un
  test qui part de zéro vide les deux stockages. Essai réel : Chromium avec un profil gardé (`launchPersistentContext`), fermé puis rouvert.
- Connexion automatique : `loginGuard` interroge le serveur (`AuthService.autoLogin()`) avant d'ouvrir `/login` ; `ok` mène à la page
  voulue sans dessiner la connexion, `off` montre le formulaire, `down` (panne) une phrase d'attente qui réessaie toutes les 3 s. Un
  test qui passe par `/login` doit donc répondre d'abord à `api/v1/user/login/auto` (403 : mot de passe voulu). « Déconnexion » n'apparaît
  pas dans ce mode. Tests : `src/app/auto-login.spec.ts`. Essayer : `MAISON_CONNEXION_AUTO=1 npm run demo`.
- `Core/infoServer/` : le modèle d'une page qui se relit seule (toutes les 30 s) et garde ses derniers chiffres en panne. Son
  test simule l'horloge : `whenStable()` attend la fin des appels HTTP, donc répondre à l'appel avant de l'attendre.
- `Core/comptes/` : pour un administrateur (`adminGuard`), ouverte depuis Infos : ni onglet, ni place dans l'en-tête. Reprend la feuille de style des ambiances, comme `Core/regles/`.
- `Core/reglages/` : pour un administrateur, ouverte depuis Infos ; garder les réglages dans un fichier, en remettre un après l'aperçu de l'API (`changements.ts` l'écrit en français). `previous` : les réglages d'avant, oubliés en quittant la page.
- `Core/mot-de-passe/` : chacun y change le sien, compte simple compris ; ouverte depuis Infos et Comptes. L'API rend un jeton neuf, gardé là où
  était l'ancien (`replaceToken`). Reprend les feuilles de style des ambiances et des comptes.
- `Core/lumos/` : les lampes, par pièce (majuscules ou non ; celles sans pièce à la fin), relues chaque seconde sauf page cachée.
  « Tout éteindre » envoie un ordre par lampe (`switchAll`), aucune route à part. La page montre l'état demandé tout de suite, puis l'état
  réel annoncé par la carte ; après un ordre, la lecture en cours est abandonnée (elle montrerait l'ancien état). Une lampe se
  reconnaît à `card` et `id` ensemble. Un curseur envoie à chaque mouvement : `order()` espace les ordres d'une lampe de
  200 ms et regroupe ceux qui attendent. Couleur et intensité ne se montrent que lampe allumée. Les ordres sont bloqués (`aria-disabled`) carte hors ligne ou API en panne.
  `minuterie.component` : la liste « Éteindre dans… », pour une lampe allumée ou une pièce ; fermée, elle dit le temps qui reste (`minutesLeft`, compté par
  l'API : l'horloge du téléphone n'est pas celle du serveur).
  À l'arrêt, une prise montre la même liste (`isOn: false`, « Allumer pendant… ») : un seul composant pour les deux, sinon le clavier perdrait sa place.
  `prises.component` : les prises, dans leur propre partie sous les pièces, en vert (`--accent`) et pas en orange ; `pourquoi.ts` écrit pourquoi et depuis quand elles tournent (« Trop humide, chambre, depuis 40 min »).
  `oubli.component` : la durée au bout de laquelle une prise est oubliée, sous les prises ; reprend la feuille de style de `seuils.component`.
- `Core/capteurs/` : une case par pièce, relue toutes les 5 s, et l'historique de la pièce choisie, relu chaque minute. `courbe.component`
  dessine une seule mesure (SVG étiré, textes en HTML par-dessus), sans bibliothèque ; les calculs sont dans `mesures.ts`. Un trou
  dans les points coupe la courbe. `cursor` (le point touché) est partagé entre les courbes ; les chiffres sont aussi en tableau.
  Le plus bas, le plus haut et les trous (`facts`) viennent de l'API (`extremes` de l'historique, points de 5 min), jamais des points montrés : sur une semaine, des moyennes de 30 min lissent une douche
  et cachent un trou court. Un historique inventé dans un test passe par `src/testing/extremes.ts`.
  Prises sous les courbes : `marches.ts` (`moments`, puis le texte), une bande par prise qui a tourné (`lanes`), sur le même axe ; hauteur `--bande`, nombre `--bandes`. Jamais sous la présence. « humidité de 83 % à 61 % » : premier et dernier points de la dernière
  marche, rien s'il y en a moins de deux.
  Fenêtres sur la courbe de température : `fenetres.ts` (`openings`, `openingsText`, `openAt`), d'après `drops` de l'historique, jour et semaine au même instant : une bande hachurée (`.window`, dans `.plot`), une ligne à la fin de la liste des seuils (`li.opened` ; les deux classes
  ont exprès des noms différents : la même faisait recouvrir toute la courbe par la ligne), le repère (« · fenêtre peut-être ouverte ») et une colonne « Fenêtre » dans le tableau. Seuil coupé et aucune fenêtre : rien. `toMoments` (`mesures.ts`) place tout moment daté sur l'axe, prises comprises.
  Seuils sur les courbes : `overruns` (`mesures.ts`) calcule les moments dépassés d'après les points montrés et les seuils d'aujourd'hui, pas d'après les alertes : une douche de 10 min s'y voit sans avoir
  prévenu, et une semaine (moyennes de 30 min) peut en lisser de courts. Un seuil loin des mesures (`reach`) et jamais dépassé se dit sous la courbe sans y être tracé, sinon elle s'aplatirait.
- Alertes : `Services/alerte.service.ts`, relu toutes les 10 s par le menu (`watch`) pour toutes les pages ; les autres lisent son signal `state` et
  appellent `reload()` après un geste. `lumos` (cartes de lampes et prises oubliées) se montre dans Lumos, `sensors` dans Capteurs (avec les passages pendant une absence, que « J'ai vu » efface), `robot` dans Robot, `door` dans Porte, chacun avec son nombre dans le menu (`alertCounts`).
  `Core/capteurs/alertes.component` (la liste, `about` : laquelle des quatre ; oublier un capteur ou une carte) et `seuils.component` (« Prévenir », pour la pièce choisie).
  Dans les tests, `src/testing/providers.ts` (`providersFile` d'`angular.json`) le remplace par un service muet, sinon chaque test d'une page aurait à
  répondre à son appel ; un test des alertes reprend le vrai (`alertes.component.spec.ts`). Le nombre sur l'onglet s'écrit en `--sur-orange`.
  Dites à voix haute : `Services/annonce.service.ts`, appelé par le menu à chaque relecture ; case en bas de Capteurs, coupée au départ, `readsAlerts` dans `localStorage` (l'appareil), `ParoleService.tell` pour la voix.
  Une alerte se reconnaît à `card/id/kind/since` (`knownAlerts`, les 100 dernières) : `since` date du début du problème, pas de l'annonce, il ne dit donc pas si elle vient d'arriver. C'est la lecture d'avant, de moins d'une
  minute, qui le dit : rien à l'ouverture, ni après une page cachée ou une panne. Seul un micro ouvert la fait attendre ; tue la nuit (22 h à 7 h, heure de l'appareil), elle ne se dit pas le matin. Tests : `annonce.service.spec.ts`.
- Retour d'absence : `Core/retour/` (la case « En votre absence », posée par le menu au-dessus de toutes les pages) et `Services/retour.service.ts` : `GET /absence` toutes les 10 s, le résumé une seule fois par retour (`backAt`).
  La fermer se retient dans `localStorage`, pour cet appareil et ce compte. Muet dans les tests (`src/testing/providers.ts`), comme les alertes ; le vrai : `retour.component.spec.ts`.
- `Core/ambiances/` : la liste, ou le formulaire à sa place (`draft`). Une nouvelle ambiance part de l'état actuel des lampes ; aucune prise n'y est cochée d'office (« Éteindre : … », sans choix d'état).
  Pas de relecture chaque seconde : la page se relit après un enregistrement, une suppression et au retour dessus.
- `Core/regles/` : le mode absence, les pauses par pièce, les règles, les horaires et les réveils (`reveil.component`, `reveils.ts`), relus toutes les 5 s (le formulaire d'un horaire est à part, `horaire.component`, et partage l'`Action` de la page ; `moment.component` choisit une heure ou le soleil, `moments.ts` l'écrit en français ; `prevu.component` montre ce qui est prévu, `prevu.ts` en écrit les lignes et dit lesquelles se sautent, `toggleSkip` de la page le fait ; `air.component` est le formulaire d'une règle de prise, `airs.ts` ses bornes, les mêmes que `MEASURES` d'`air.model.js`) ; reprend la feuille de style des ambiances (la modifier touche aussi les comptes).
  `passages.component`, dans la case du mode absence : les pièces où prévenir si quelqu'un passe ; lit `AlerteService.passages` et reprend la feuille de style de `seuils.component`.
- `Core/robot/` : état, batterie et ordres, relus toutes les 5 s. `ORDERS` dit quels boutons servent dans chaque état.
- `Core/voix/` : `micro.component` (toucher, parler, toucher ; 8 s au plus ; ferme toujours le micro), `parler.component` (le bouton « Parler »
  et la réponse, posés par le menu par-dessus toutes les pages ; tous les ordres s'y disent) et la page `/voix` (apprendre ou effacer sa voix), ouverte depuis Lumos et Porte (`lien-voix.component`) : ni onglet, ni place dans l'en-tête.
  - Un réveil, une pause, un horaire à sauter ou une ambiance mal entendue proposés (`proposal`, dont `action` dit à quelle route le rendre) montrent « Confirmer » dans la réponse ; fermer, changer de page ou un autre ordre y renonce. Dans la page Règles, un réveil d'une seule fois ne peut qu'être supprimé.
  - `Services/voix.service.ts` tient l'état pour toutes les pages : `state` (relu à chaque changement de page), `reply` (la réponse montrée), `ordered` (un ordre vient d'être
    suivi). Une page qui montre ce qu'un ordre peut changer joint `ordered` à ses relectures, comme `Core/robot/`.
  - Changer de page efface la réponse, mais ne coupe ni une phrase en cours ni un ordre parti. Sur `/voix`, « Parler » attend que la voix soit apprise : jamais deux micros.
  - Le bas des pages se dégage du bouton par `--sous-parler` (`menu.component.scss`). La réponse est en `aria-live`, sans `role=status` : les pages ont déjà le leur.
  - Réponses lues à voix haute : `Services/parole.service.ts` (`speechSynthesis`), coupé au départ, case dans `/voix`, `readsAloud` dans `localStorage` (l'appareil, pas le compte : la déconnexion n'y touche pas).
    Seulement une voix française `localService` : les autres envoient le texte sur Internet. Tout micro passe par `listen` avant de s'ouvrir et `release` après (`micro.component`) ; entre les deux, `say` ne dit rien et ne garde rien.
    `parler.component` lit ce qui est fait (`done`), jamais la phrase entendue, puis l'erreur, à part. `toSpeech` dit en entier ce qui s'écrit court (« 2 h », « °C ») : une unité de plus dans une réponse de l'API s'y ajoute.
    La phrase vide dite par `listen` est pour Safari, qui ne laisse parler qu'une page ayant commencé pendant un appui. Pas vu : une vraie voix de téléphone, ni un iPhone.
    `hush` coupe tout ce qui se dit, alertes comprises : `parler.component` ne l'appelle donc que si une réponse est montrée.
  - Dans les tests, `src/testing/providers.ts` le rend muet, comme les alertes ; un test de la voix ou de la porte reprend le vrai.
  `Services/micro.service.ts` rend le WAV 16 kHz qu'attend l'API ; les tests le remplacent. Essai réel : Chromium avec
  `--use-fake-device-for-media-stream --use-file-for-fake-audio-capture=phrase.wav%noloop`.
- `Core/porte/` : l'état de la porte, son verrouillage automatique, la demande à confirmer, le téléphone et les dernières ouvertures, relus toutes les 2 s. « Ouvre
  la porte » se dit depuis toutes les pages ; un lien mène alors ici. `Services/telephone.service.ts` parle à WebAuthn (HTTPS ou `localhost`, pas `127.0.0.1`) ;
  les tests le remplacent. Essai réel : Chromium, `WebAuthn.addVirtualAuthenticator` (CDP), et le faux micro ci-dessus.
- `Core/journal/` : les lignes rangées par jour (`jours.ts`), relues toutes les 5 s ; « Voir plus » en demande cent de plus. Ouverte depuis Règles et Infos : ni onglet, ni place dans l'en-tête.
- `Core/durees.ts` : une durée en français (« 1 h 05 »), pour les minuteries et les pauses.
- `Core/action.ts` : un geste envoyé à l'API (un seul à la fois, délai, message de refus ou de panne ; `Refusal` : un refus de l'appareil lui-même), pour toute page qui en envoie.

## Essais de bout en bout (`E2E/`)
- Lancer : `cd E2E && npm test` (`lancer.js` : installe ce qui manque, construit le back-office, lance tout ; environ 2 min, dont l'attente de la minute suivante par `horaires.spec.js`).
  `npm run essais` : sans reconstruire, donc seulement si `BO/` n'a pas changé. À lancer après tout changement d'une page ou d'une route.
- Firefox et WebKit (le moteur de Safari) : `NAVIGATEUR=firefox,webkit npm test`, l'un après l'autre ; `NAVIGATEUR=webkit npm run essais -- porte` pour un seul. À lancer après une montée de version
  d'Angular ou de Material, et après tout changement du micro, du téléphone qui confirme, d'un formulaire ou de la charte. `navigateurs.js` : lequel, et son environnement ; à charger avant Playwright.
  - Sans droits d'administrateur (l'atelier) : `npm ci`, puis `sh installer-navigateurs.sh` (gardés dans `$HOME`). Sans les bacs à sable coupés par `navigateurs.js`, Firefox y plante, ou ne décode plus aucun son.
  - WebKit sous Linux n'a ni micro ni `MediaRecorder` : `lendMicrophone` (`essai.js`) les prête, sur `MediaDevices.prototype` (WebKit oublie ce qu'on pose sur `navigator.mediaDevices`). Pas vus : un vrai iPhone
    (micro, clavier, menus) ni un vrai Safari.
  - Le téléphone : CDP dans Chromium, `context.credentials` de Playwright ailleurs (`addPhone`, `porte.spec.js`) ; un essai qui en a besoin passe `browserName`.
  - Plus de 30 min à la suite sur une machine chargée : `npm test` dans Firefox d'abord (il construit), puis WebKit en deux moitiés à la fois,
    `NAVIGATEUR=webkit npm run essais -- --workers=2 --shard=1/2 --output=resultats/webkit-1` et `2/2`, `webkit-2` : sans dossier à part, l'un efface les traces de l'autre.
- Machine déjà chargée : `npm test -- --workers=2`. À quatre, des essais échouent alors au hasard (délai dépassé, MongoDB pas démarré en 10 s), sans que le code y soit pour rien.
- `essai.js` : à importer à la place de `@playwright/test`. `maison` : une API de démo neuve par essai (`maison.js`, un processus), avec
  `read(route)`, `lamps()`, `hears(texte, voix)`, `walks(capteur)` (quelqu'un entre ou sort), `feels(capteur, mesures)` (il y fait chaud, ou humide), `plugs(oui ou non)` (carte débranchée, rebranchée), `blocks('brosse coincée' ou null)` (robot bloqué, dégagé) et `mutes(oui ou non)` (serrure muette) ; `page` : surveillée (erreur JavaScript ou débordement en largeur = échec). Gestes
  communs : `login`, `open` (par le menu), `lamp`, `speak` ; `lendVoice` (`page.addInitScript`) prête une voix qui note ce qu'elle dirait dans `essaiDit`.
- La voix déjà apprise : `knowVoice(page, maison, compte)` (par l'API, environ 1 s ; `compte` s'il n'est pas l'administrateur). `learnVoice(page)` lit les cinq phrases au micro (environ 10 s) : seulement
  pour les trois essais qui portent dessus (administrateur, compte simple, ouverture de la porte). `speak` laisse 0,5 s de son à un ordre et 1 s à une phrase apprise, l'API en exige 0,3 et 0,8 : ne pas descendre plus bas.
- Une page de plus : un fichier dans `essais/`, gestes par rôle et nom visible, puis l'état vérifié dans l'API, pas seulement à l'écran.
- `maison.js` lance `main()` de `API/scripts/demo.js` : ses données d'exemple (ambiances, lampes, mot de passe) servent aux essais, les
  changer ensemble. L'heure y est fixée à 14 h par le fuseau (`heure.js` ; `TZ`, `TIME_ZONE`, et `timezoneId` pour un essai qui dépend de l'heure du navigateur), sinon la règle du salon allumerait une lampe selon l'heure ; `POSITION` suit ce fuseau, le soleil s'y couche vers 18 h.
- Micro : `--use-fake-ui-for-media-stream` est indispensable à Chromium sans fenêtre. L'adresse est `localhost`, pas `127.0.0.1` (WebAuthn).
- Conteneur sans droits d'administrateur : `install-deps` ne marche pas ; extraire les paquets Debian qu'il demande dans un dossier et le
  donner dans `LD_LIBRARY_PATH`.
