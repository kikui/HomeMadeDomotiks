# API : ambiances, règles, absence, pauses, soleil, horaires, réveils

Chemins relatifs à `API/`. Sommaire : [CLAUDE.md](../CLAUDE.md).

- Ambiances : `src/models/ambiance.model.js`, en base et communes à toute la maison. Leurs lampes suivent les règles de
  `lumos.model.js` (`readSettings`), donc un nouveau réglage s'ajoute aussi à `lampSchema` et à `toAmbiance`. `launch(id)` passe par `Lumos.order` lampe par
  lampe, puis par `Porte.lock` si `locksDoor`, et rend ce qui n'a pas suivi (`missed`, `isDoorLocked`) : à réutiliser pour lancer une ambiance d'ailleurs (règles, voix).
  Prises : `plugsOff`, une liste de `card` et `id` sans état, exprès : aucune ambiance ne doit pouvoir en allumer une (`readPlugsOff` refuse tout autre champ, `stopPlugs` n'envoie que `isActive: false`). Pour `air.model.js`,
  c'est un geste : la règle qui la demandait attend la fois suivante. Dans `missed` et dans le `late` d'un horaire, une prise porte `isPlug`, car une lampe de la même carte peut avoir le même identifiant.
  `locksDoor` est un oui ou non, exprès : aucune ambiance ne doit pouvoir ouvrir la porte. `ambiance.model.js` importe `porte.model.js`, jamais l'inverse.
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
