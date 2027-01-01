# API : capteurs, alertes, appareils muets, passages

Chemins relatifs à `API/`. Sommaire : [CLAUDE.md](../CLAUDE.md).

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
