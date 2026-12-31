# HomeMadeDomotics

Api sur un socle Node.js (26 ou plus), Express 5 et MongoDB.

## Essayer, sans rien installer d'autre

```sh
npm ci
npm run demo
```

L'API écoute sur `http://127.0.0.1:7000`, avec un MongoDB jetable en mémoire (téléchargé au premier lancement), deux
comptes d'exemple (`admin@exemple.test` et `membre@exemple.test`, mot de passe `demo`), une carte simulée (deux lampes, une bande LED, deux prises et les capteurs de trois pièces), une semaine de mesures inventées, deux ambiances (« Soirée film », « Bonne nuit »), une règle (salon → plafonnier), une règle de prise (salle de bain trop humide → déshumidificateur), un horaire (« Bonne nuit » tous les jours à 23 h), une porte simulée et un robot aspirateur simulé. Une minute de robot, ou d'attente avant une alerte, y passe en une seconde.
Tout est perdu à l'arrêt.

```sh
curl -X POST http://127.0.0.1:7000/api/v1/user/login \
  -H 'Content-Type: application/json' -d '{"email":"admin@exemple.test","password":"demo"}'
```

La réponse contient un `token`, à renvoyer dans l'en-tête `Authorization` des routes protégées :

```sh
curl http://127.0.0.1:7000/api/v1/user/all -H 'Authorization: Bearer …'
```

| Route (`/api/v1`) | Qui | Rôle |
|---|---|---|
| `POST /user/login` | tout le monde | se connecter pour un jour, ou trente avec `"remember": true` |
| `POST /user/login/auto` | tout le monde, si `MAISON_CONNEXION_AUTO=1` | se connecter sans mot de passe, comme le premier administrateur ; sinon `403` |
| `POST /user/create` | administrateur | créer un compte simple |
| `GET /user/all` | administrateur | lister les comptes |
| `GET /user/me` | compte connecté | son propre compte |
| `PUT /user/:id/password` | compte connecté | changer son mot de passe ; pour un administrateur, aussi celui d'un compte simple |
| `DELETE /user/:id` | administrateur | supprimer un compte |
| `GET /reglages` | administrateur | tous les réglages, à garder dans un fichier |
| `POST /reglages/apercu` | administrateur | ce qu'un fichier changerait, sans rien changer |
| `PUT /reglages` | administrateur | remettre les réglages d'un fichier |
| `GET /server/infos` | compte connecté | temps de marche de l'API en secondes (`uptime`), état de la base (`database` : `up` ou `down`) |
| `GET /lumos` | compte connecté | lister les lampes (`lumos`), les minuteries en cours (`minuteries`) et les prises (`prises`) |
| `PUT /lumos/:card/:id` | compte connecté | allumer, éteindre, régler : `isActive`, `color`, `brightness`, un ou plusieurs à la fois |
| `PUT /prises/:card/:id` | compte connecté | allumer ou éteindre une prise : `isActive` |
| `POST /minuteries` | compte connecté | éteindre une lampe, une pièce ou une prise au bout d'un temps choisi ; allumer une prise pour ce temps |
| `DELETE /minuteries/:id` | compte connecté | annuler |
| `GET /ambiances`, `POST /ambiances` | compte connecté | lister, créer les ambiances |
| `PUT /ambiances/:id`, `DELETE /ambiances/:id` | compte connecté | remplacer en entier, supprimer (avec ses horaires) |
| `POST /ambiances/:id/launch` | compte connecté | lancer : donner leur ordre à toutes ses lampes, éteindre ses prises, et verrouiller la porte si elle le prévoit |
| `GET /capteurs` | compte connecté | dernières mesures de chaque pièce |
| `GET /capteurs/:card/:id/history` | compte connecté | historique : `?period=day` (par défaut) ou `week`, quand les prises de la pièce ont tourné, et quand une fenêtre a semblé ouverte |
| `GET /alertes` | compte connecté | ce qui sort de l'ordinaire (`alertes`), les seuils de chaque pièce (`seuils`), la durée des prises oubliées (`prises`) et les capteurs à ne pas écouter pendant une absence (`passages`) |
| `PUT /alertes/:card/:id` | compte connecté | régler les seuils d'un capteur |
| `PUT /alertes/prises` | compte connecté | régler au bout de combien d'heures une prise est oubliée : `hours` |
| `PUT /alertes/passages/:card/:id` | compte connecté | prévenir ou non quand ce capteur voit quelqu'un pendant une absence : `isWatched` |
| `DELETE /alertes/passages/:card/:id` | compte connecté | « j'ai vu » : retirer l'alerte d'un passage |
| `DELETE /alertes/:card/:id` | compte connecté | oublier un capteur qui ne répond plus |
| `DELETE /alertes/:card` | compte connecté | oublier une carte de lampes qui ne répond plus |
| `GET /regles`, `POST /regles` | compte connecté | lister (celles des prises dans `air`), créer les règles automatiques |
| `POST /air`, `PUT /air/:id`, `DELETE /air/:id` | compte connecté | créer, remplacer en entier, supprimer une règle de prise : trop chaud, trop humide |
| `PUT /regles/:id`, `DELETE /regles/:id` | compte connecté | remplacer en entier, supprimer |
| `PUT /regles/pause` | compte connecté | mettre en pause les règles d'une pièce pour un temps choisi, ou les reprendre |
| `GET /horaires`, `POST /horaires` | compte connecté | lister, créer les horaires qui lancent une ambiance ou le robot |
| `PUT /horaires/:id`, `DELETE /horaires/:id` | compte connecté | remplacer en entier, supprimer |
| `PUT /horaires/:id/skipped`, `PUT /reveils/:id/skipped` | compte connecté | sauter un seul jour, ou le rétablir |
| `GET /reveils`, `POST /reveils` | compte connecté | lister, créer les réveils en lumière |
| `PUT /reveils/:id`, `DELETE /reveils/:id` | compte connecté | remplacer en entier, supprimer |
| `POST /regles/pause/confirm` | compte connecté | confirmer la pause proposée par une phrase (`proposal` de `POST /voix/ordre`) |
| `POST /reveils/confirm` | compte connecté | confirmer le réveil proposé par une phrase (`proposal` de `POST /voix/ordre`) |
| `POST /horaires/confirm` | compte connecté | confirmer l'horaire à sauter ou à rétablir proposé par une phrase (`proposal` de `POST /voix/ordre`) |
| `GET /soleil` | compte connecté | lever et coucher du soleil aujourd'hui (`sunrise`, `sunset`) ; `null` si `POSITION` n'est pas réglée |
| `GET /prevu` | compte connecté | ce que la maison va faire seule d'ici demain soir, dans l'ordre |
| `GET /absence`, `PUT /absence` | compte connecté | mode absence : lire, partir ou revenir ; `backAt` : le dernier retour, pendant un jour |
| `GET /absence/resume` | compte connecté | pendant un jour après le retour, ce qui s'est passé en quelques lignes (`backAt`, `text`), comme à la voix ; sinon `null`. Un compte simple n'y lit rien des ouvertures de la porte |
| `GET /journal` | compte connecté | ce qui s'est passé ces 8 derniers jours ; pour un compte simple, sans les ouvertures de la porte ni le nom des autres |
| `GET /robot` | compte connecté | robot aspirateur : état et batterie |
| `POST /robot/start`, `/robot/stop`, `/robot/dock` | compte connecté | lancer, arrêter, renvoyer à la base |
| `GET /porte` | compte connecté | porte : état ; pour un administrateur, demande en attente, téléphone et toutes les ouvertures ; sinon les siennes |
| `POST /porte/lock` | compte connecté | verrouiller |
| `PUT /porte/settings` | administrateur | délai avant le verrouillage automatique |
| `POST /porte/confirm`, `DELETE /porte/request` | administrateur | confirmer avec son téléphone, ou refuser, l'ouverture demandée à voix haute |
| `POST /porte/phone/challenge`, `/porte/phone`, `/porte/phone/remove` | administrateur | enregistrer, retirer son téléphone |
| `GET /voix`, `DELETE /voix` | compte connecté | commande vocale : où en est sa voix, l'effacer |
| `POST /voix/phrases` | compte connecté | apprendre la phrase suivante de sa voix (WAV) |
| `POST /voix/ordre` | compte connecté | dire un ordre (WAV) |
| `POST /card/sync` | carte (clé `CARD_KEY`) | échange avec une carte : [PROTOCOLE-CARTE.md](PROTOCOLE-CARTE.md) |

Refus : `401` sans connexion valable (jeton absent, expiré ou falsifié, compte supprimé, mot de passe changé depuis : se reconnecter), `403` si le compte connecté n'a
pas le droit.

## Comptes

```sh
curl -X POST http://127.0.0.1:7000/api/v1/user/create \
  -H 'Authorization: Bearer …' -H 'Content-Type: application/json' -d '{"email":"lea@exemple.test","pseudo":"Léa","password":"au-moins-8"}'
curl -X PUT http://127.0.0.1:7000/api/v1/user/…/password \
  -H 'Authorization: Bearer …' -H 'Content-Type: application/json' -d '{"password":"…"}'
# {"token":null}
curl -X DELETE http://127.0.0.1:7000/api/v1/user/… -H 'Authorization: Bearer …'
```

- Un compte créé ici est toujours simple. Un administrateur de plus se crée sur le serveur : `npm run creer-admin` ;
- changer un mot de passe déconnecte aussitôt ce compte partout. Pour le sien, il faut aussi `current`, l'actuel, et la réponse donne un
  `token` neuf à l'appareil qui l'a demandé. Celui d'un autre administrateur ne se change pas ;
- supprimer un compte refuse aussitôt ses jetons et efface sa voix et son téléphone. Ses ouvertures de porte passées restent notées.
  On ne supprime pas son propre compte.

Mot de passe d'administrateur oublié : en créer un autre avec `npm run creer-admin` (une autre adresse e-mail), se connecter avec, puis supprimer l'ancien.

Refus : `400` nom, adresse ou mot de passe mal formé (8 caractères au moins), `403` mot de passe actuel faux, celui d'un autre
administrateur, ou celui d'un autre compte demandé par un compte simple, `404` compte inconnu, `409` adresse déjà prise, ou suppression de son propre compte.

## Lampes (Lumos)

```sh
curl http://127.0.0.1:7000/api/v1/lumos -H 'Authorization: Bearer …'
# {"lumos":[{"card":"demo","id":"plafond","name":"Plafonnier","room":"Salon","isActive":false,"color":null,"brightness":null,"wanted":null,"isOnline":true}, …],"minuteries":[]}
curl -X PUT http://127.0.0.1:7000/api/v1/lumos/demo/plafond \
  -H 'Authorization: Bearer …' -H 'Content-Type: application/json' -d '{"isActive":true}'
curl -X PUT http://127.0.0.1:7000/api/v1/lumos/demo/bande \
  -H 'Authorization: Bearer …' -H 'Content-Type: application/json' -d '{"color":"#0040ff","brightness":25}'
```

L'ordre est noté (`202`) et la carte le prend à son prochain passage, moins d'une seconde après d'habitude :

- `room` : la pièce, donnée par la carte, ou `null`. La page Lumos range les lampes ainsi ; éteindre une pièce, c'est un ordre à chacune de ses lampes ;
- `isActive` : l'état réel, donné par la carte ;
- `color` (`#rrggbb`, en minuscules) et `brightness` (1 à 100 %) : pareil, ou `null` si la lampe n'a pas ce réglage. Les
  changer n'allume pas une lampe éteinte ;
- `wanted` : les réglages demandés et pas encore confirmés, par exemple `{"brightness":25}`, sinon `null`. Un ordre sans réponse est oublié au bout de 5 s ;
- `isOnline` : `false` si la carte se tait depuis 5 s. Le reste est alors le dernier état connu.

Refus d'un ordre : `400` valeur invalide ou réglage que la lampe n'a pas, `404` lampe inconnue, `409` carte hors ligne.

### Minuteries

```sh
curl -X POST http://127.0.0.1:7000/api/v1/minuteries \
  -H 'Authorization: Bearer …' -H 'Content-Type: application/json' -d '{"room":"Salon","minutes":30}'
# {"id":"…","lamp":null,"room":"Salon","plug":null,"minutesLeft":30}
```

- `lamp` (`{"card":"demo","id":"plafond"}`), `room` ou `plug` (`{"card":"demo","id":"ventilateur"}`), une seule : une lampe, toutes celles que les cartes annoncent dans cette pièce à l'heure dite, ou une prise. La minuterie d'une pièce ne touche pas à ses prises ;
- `turnsOn` : `true` allume aussi la prise, tout de suite, d'un seul geste (« pendant 30 minutes ») ; refusé pour une lampe ou une pièce ;
- `minutes` : de 1 à 720. `minutesLeft`, relu dans `GET /lumos` : ce qui reste, arrondi au-dessus ; 0 : l'heure est passée, une carte ne répond pas encore.

Une seule par lampe, par pièce et par prise : la dernière remplace la précédente. Tout est déjà éteint avant l'heure : elle s'en va, une lampe rallumée ensuite reste
donc allumée. Elles sont en base : un redémarrage n'en perd aucune. Carte hors ligne ou API arrêtée à l'heure dite : la lampe s'éteint encore dans les
10 minutes ; après, elle reste allumée et le journal le dit. Dans la démo, une minute passe en une seconde. Refus : `400` demande mal formée,
`404` lampe, pièce, prise ou minuterie inconnue, `409` déjà éteint, ou carte hors ligne.

Une prise est suivie jusqu'à être vraiment arrêtée : si l'ordre se perd avec sa carte, il repart à son retour, toujours dans les dix minutes. Carte muette ou API arrêtée à l'heure dite, la carte la coupe elle-même dix secondes
après (`plugStops`, [PROTOCOLE-CARTE.md](PROTOCOLE-CARTE.md)) ; le journal dit « À l'arrêt » à son retour, ou « Arrêt pas vu » après dix minutes de silence. Seule limite : annulée ou allongée pendant ce silence, elle s'arrête quand même à l'heure que la carte connaît.
Allumée pour un temps, son arrêt est retenu en base avant que l'ordre parte : un redémarrage ne la laisse pas tourner. Si l'ordre d'allumer se perd, rien ne part plus tard et la minuterie s'en va. Déjà en marche, elle continue et s'arrête à l'heure dite. Arrêtée par sa minuterie, elle
compte comme arrêtée par quelqu'un : une règle qui la demande encore ne la relance pas avant que la pièce soit redescendue.

## Ambiances

Un nom, l'état voulu de plusieurs lampes, des prises à éteindre et la porte à verrouiller ou non, communs à toute la maison et gardés en base :

```sh
curl -X POST http://127.0.0.1:7000/api/v1/ambiances \
  -H 'Authorization: Bearer …' -H 'Content-Type: application/json' \
  -d '{"name":"Lecture","lamps":[{"card":"demo","id":"plafond","isActive":false},{"card":"demo","id":"bande","isActive":true,"brightness":80}],"plugsOff":[{"card":"demo","id":"ventilateur"}],"locksDoor":true}'
curl -X POST http://127.0.0.1:7000/api/v1/ambiances/…/launch -H 'Authorization: Bearer …'
# {"ordered":3,"missed":[],"isDoorLocked":true}
```

- `lamps` : `isActive` obligatoire, `color` et `brightness` au choix. Une lampe absente de la liste ne change pas ;
- `plugsOff` (vide par défaut) : les prises à éteindre, `card` et `id` seulement. Aucune ambiance ne peut en allumer une : tout autre champ est refusé. Une prise que sa règle
  avait allumée attend alors la fois suivante, comme éteinte à la main ; si sa pièce ne passe le seuil que plus tard, la règle la lance ;
- `locksDoor` (faux par défaut) : verrouiller aussi la porte. `lamps` peut être vide s'il y a une prise à éteindre ou la porte à verrouiller. Aucune ambiance ne peut l'ouvrir ;
- lancer répond `202` : les ordres sont notés, comme pour une lampe seule. `missed` nomme les lampes et les prises (`isPlug`) qui n'ont pas pu en
  recevoir (carte hors ligne, lampe ou prise inconnue, lampe sans ce réglage) ; si rien n'a pu, la réponse est `409`, sauf si la porte, elle, s'est verrouillée ;
- `isDoorLocked` : `null` si l'ambiance ne touche pas à la porte, `false` si la serrure n'a pas répondu (les lampes suivent quand même).

Autres refus : `400` ambiance mal formée, `404` ambiance inconnue, `409` nom déjà pris (majuscules ou pas) ou 50 ambiances atteintes.

## Capteurs

```sh
curl http://127.0.0.1:7000/api/v1/capteurs -H 'Authorization: Bearer …'
# {"capteurs":[{"card":"demo","id":"salon","room":"Salon","measures":{"presence":true,"temperature":20.4,"humidity":45},"presenceAt":"…","isOnline":true}, …]}
curl 'http://127.0.0.1:7000/api/v1/capteurs/demo/salon/history?period=week' -H 'Authorization: Bearer …'
# {"from":"…","to":"…","stepMinutes":30,"points":[{"at":"…","presence":false,"temperature":19.8,"humidity":46}, …],
#  "extremes":{"temperature":{"min":{"at":"…","value":18.2},"max":{"at":"…","value":21.4},"gaps":[{"from":"…","to":"…"}]}, …},
#  "plugs":[{"card":"demo","id":"ventilateur","name":"Ventilateur","runs":[{"from":"…","to":"…","isNow":false}]}],
#  "drops":[{"from":"…","to":"…","high":19.3,"low":16.1,"isNow":false}]}
```

- `measures` : une mesure absente n'existe pas sur ce capteur ; `null` : il n'arrive pas à la lire ;
- `presenceAt` : dernière présence vue depuis le démarrage de l'API, ou `null` ;
- `points` : un toutes les 5 minutes sur un jour, toutes les 30 sur une semaine ; `at` en est le début, le dernier est encore
  en cours. `presence` y dit si quelqu'un est passé. Aucun point quand la carte se taisait.
- `extremes` : pour chaque mesure, `min` et `max` (la première fois en cas d'égalité ; `null` sans mesure, et pour la présence) et `gaps`, les trous d'au moins
  10 minutes, carte muette ou capteur qui n'arrive pas à lire. Toujours d'après les points de 5 minutes : sur une semaine, `min` et `max` dépassent donc un peu `points`.

- `plugs` : les prises de la même pièce que le capteur, et chaque fois qu'elles ont été vues en marche, allumées par une règle, à la main ou à la voix.
  `from` peut être plus ancien que la période ; `isNow` : elle tourne encore. Carte muette ou API arrêtée plus de 5 minutes : un trou, on ne sait pas.
  Une prise sans pièce n'y est jamais.
- `drops` : les moments où une fenêtre de la pièce a semblé ouverte, ceux que la maison a annoncés (alerte `drop`, voir plus bas), pas un calcul refait sur les points : `from`, le début de la chute (le `since` de l'alerte, parfois
  plus ancien que la période), `to`, l'instant où la température est remontée d'un degré ; `high`, d'où elle est partie, `low`, le plus froid. `isNow` : l'alerte dure encore ; capteur muet depuis dix minutes, `to` s'arrête à sa dernière mesure.
  Une alerte partie parce que son seuil a changé n'y laisse rien, comme au journal ; aérer dix minutes non plus. Dans la démo, la fenêtre du salon est restée ouverte trois quarts d'heure le dernier matin, à 9 h.

Les mesures, ces marches et ces moments sont en base et s'effacent au bout de 8 jours. Un arrêt de l'API perd au plus les 5 dernières minutes ; pendant
une panne de la base, les points attendent en mémoire, un jour au plus. Refus : `400` période inconnue, `404` capteur inconnu.

## Alertes

Une pièce trop froide, trop chaude ou trop humide depuis 30 minutes, ou qui s'est refroidie d'un coup comme fenêtre restée ouverte, un capteur muet, une carte de lampes, la serrure ou le robot aspirateur
qui ne répond plus depuis 10, un robot bloqué depuis 2, une prise allumée par quelqu'un et qui tourne depuis 6 heures :

```sh
curl http://127.0.0.1:7000/api/v1/alertes -H 'Authorization: Bearer …'
# {"alertes":[{"card":"demo","id":"salon","room":"Salon","kind":"humid","label":"trop humide","detail":"78 %, 70 % au plus","since":"…","canForget":false}],
#  "seuils":[{"card":"demo","id":"salon","minTemperature":15,"maxTemperature":28,"maxHumidity":70,"maxDrop":3}, …],
#  "prises":{"hours":6},"passages":{"ignored":[]}}
curl -X PUT http://127.0.0.1:7000/api/v1/alertes/demo/salon \
  -H 'Authorization: Bearer …' -H 'Content-Type: application/json' -d '{"minTemperature":17,"maxTemperature":26,"maxHumidity":null,"maxDrop":3}'
curl -X PUT http://127.0.0.1:7000/api/v1/alertes/prises -H 'Authorization: Bearer …' -H 'Content-Type: application/json' -d '{"hours":4}'
```

- `minTemperature` (de -10 à 35 °C, 15 par défaut), `maxTemperature` (de 10 à 50 °C, 28 par défaut) `maxHumidity` (de 20 à 100 %, 70 par défaut) et `maxDrop` (de 1 à 10 °C perdus en 30 minutes, 3 par défaut) ; `null` : ne pas prévenir. Les trois premiers à chaque fois ; `maxDrop` absent : il ne change pas.
  `minTemperature` doit être plus bas que `maxTemperature` ;
- `kind` : `cold`, `hot`, `humid`, `drop` (fenêtre peut-être ouverte) ou `silent` (muet : carte ou capteur sans nouvelles, ou mesure impossible à lire, que `detail` nomme alors) ;
- une alerte cesse quand la mesure repasse le seuil d'un demi-degré ou de 3 points d'humidité : elle ne clignote pas ;
- fenêtre peut-être ouverte : `"kind":"drop","label":"fenêtre peut-être ouverte","detail":"de 20,5 °C à 16,8 °C"`. Aucun capteur ne voit les fenêtres : la maison le suppose quand une pièce perd `maxDrop` degrés en 30 minutes au plus et ne se réchauffe pas dans les 10 minutes
  qui suivent. `since` est le début de la chute. Aérer dix minutes, une nuit qui refroidit lentement ou une pièce encore à 19 °C ou plus (un soir d'été, après la douche ou le four) ne préviennent pas. L'alerte finit quand la température est remontée d'un degré depuis son plus bas (« la température remonte » au journal) ;
- capteur muet : une pièce trop froide, trop chaude ou trop humide ne l'est plus dans la liste, faute de mesure. À son retour, la même alerte reprend, sans nouvelle ligne au journal, ou finit ;
- `canForget` : le capteur ne répond plus du tout, on peut l'oublier. Il perd ses seuils ; s'il revient, il est neuf ;
- carte de lampes muette, même sans capteur : `{"card":"demo","id":null,"room":null,"kind":"card","label":"ne répond plus","detail":null,"since":"…","canForget":true,"lamps":[{"id":"plafond","name":"Plafonnier","room":"Salon"}, …]}`.
  Les lampes sont celles de sa dernière annonce ; l'alerte cesse dès que la carte répond. Ses capteurs, s'il y en a, gardent chacun la leur. L'oublier retire aussi ses lampes de `GET /lumos` ; si elle revient, elles aussi.
- robot ou serrure : `{"card":null,"id":"robot","room":null,"kind":"robot","name":"Robot aspirateur","label":"bloqué","detail":"brosse coincée","since":"…","canForget":false}`, ou `"id":"serrure","kind":"lock"` ;
  `label` vaut `ne répond plus` ou, pour le robot, `bloqué`. L'API les interroge toutes les 30 secondes. Un robot bloqué qui ne répond plus n'a qu'une alerte, `ne répond plus` : quelqu'un a pu le dégager. Au retour, `bloqué` reprend sans nouvelle ligne au journal, ou finit.
- prise oubliée : `{"card":"demo","id":"ventilateur","room":"Salon","kind":"plug","name":"Ventilateur","label":"toujours en marche","detail":"à la main","since":"…","isAtLeast":false,"canForget":false}`.
  Allumée à la main (`à la voix` sinon), jamais par une règle, elle tourne depuis `hours` heures (de 1 à 72, 6 par défaut ; `null` : ne pas prévenir). L'API prévient, elle n'arrête rien. `isAtLeast` : la prise tournait déjà quand l'API l'a
  découverte, à `since`. Carte muette, la prise ne prévient pas ; au retour de la carte, le temps du silence compte. Une fois la carte elle-même en alerte, celle de la prise se cache, puis reprend ou finit à son retour.

- quelqu'un pendant une [absence](#quelquun-pendant-une-absence) : `{"card":"demo","id":"salon","room":"Salon","kind":"presence","label":"quelqu'un est là","detail":null,"since":"…","until":null,"canForget":false}`.

Le début et la fin de chaque alerte vont au journal (d'un passage, une seule ligne). Seuils et alertes en cours sont en base : un redémarrage ne les oublie pas, ni un capteur
ou une carte qui n'est jamais revenu. Les 10 et 30 minutes déjà comptées non plus, à une minute près ; mais dix minutes sans mesure, serveur arrêté compris, font repartir
celles du froid, du chaud et de l'humidité. Une carte, un robot ou une serrure coupés en même temps que le serveur ont une minute pour revenir avant d'être dits muets. Rien n'est envoyé hors de l'application. Refus : `400` seuil mal formé, `404` capteur ou carte inconnus, `409` oublier un capteur ou une carte qui répond.

## Règles automatiques

Quelqu'un entre dans une pièce, une lampe ou toute une pièce s'allume ; la pièce reste vide, ce que la règle a allumé s'éteint :

```sh
curl -X POST http://127.0.0.1:7000/api/v1/regles \
  -H 'Authorization: Bearer …' -H 'Content-Type: application/json' \
  -d '{"sensor":{"card":"demo","id":"chambre"},"lamp":{"card":"demo","id":"chevet"},"offAfterMinutes":5,"from":"18:00","to":"08:00"}'
```

- `lamp` : la lampe à allumer ; ou, à sa place, `room` : une pièce, comme les cartes la nomment (`"room":"Salon"`, majuscules ou non), pour en allumer toutes les lampes. L'autre est `null` ;
- `brightness` (de 1 à 100 %) et `color` (`#rrggbb`, en minuscules) : ce que la règle donne en allumant, par exemple `"brightness":10` pour une lumière douce la nuit ; `null` (par défaut) : la lampe garde le sien. Une lampe qui n'a pas ce réglage s'allume sans lui ;
- `offAfterMinutes` : minutes sans personne avant d'éteindre, de 1 à 240 ; `null` (par défaut) : ne jamais éteindre ;
- `from`, `to` : heures où la règle allume, à l'heure de la maison (`TIME_ZONE`), minuit compris, ou [d'après le soleil](#suivre-le-soleil) ; `null` : toujours ;
- `isEnabled` : `true` par défaut.

Une lampe allumée à la main n'est jamais éteinte par une règle, même si le reste de sa pièce l'est. Une lampe que quelqu'un éteint (interrupteur, page, voix, ambiance,
même lancée par un horaire) ne se rallume qu'à une arrivée dans une pièce restée vide pendant `offAfterMinutes` (5 minutes si `null`) : un capteur qui perd
quelqu'un d'immobile puis le revoit ne la rallume pas. Une absence l'oublie. Les lampes d'une pièce sont celles
que les cartes annoncent au moment où quelqu'un entre : une lampe ajoutée plus tard suit la règle sans y toucher. Une lampe servie par plusieurs pièces attend que toutes
soient vides. Une fois éteinte, par la règle ou par quelqu'un, une lampe retrouve l'intensité et la couleur qu'elle avait avant la règle, sauf si quelqu'un les a changées
entre-temps ; déjà allumée quand on entre, elle garde les siennes. Quand plusieurs règles allument la même lampe, une seule la règle : d'abord celle qui a des heures, puis celle de la
lampe plutôt que celle de sa pièce, puis la plus ancienne. Seule une arrivée allume : ni quelqu'un déjà là au démarrage de l'API, ni le début de la plage horaire.
Tout cela est en base : après un redémarrage de l'API, une règle éteint encore ce qu'elle avait allumé, au bout du même temps sans personne, rend l'intensité et la
couleur d'avant, et ne rallume pas ce que quelqu'un avait éteint. Une lampe éteinte pendant l'arrêt lui-même ne compte pas comme éteinte par quelqu'un.
Refus : `400` règle mal formée, `404` règle inconnue, `409` 50 règles atteintes ou `POSITION` pas réglée.

### Trop chaud, trop humide : lancer une prise

Une pièce passe un seuil, un ventilateur ou un déshumidificateur se lance ; la mesure redescend, il s'arrête :

```sh
curl -X POST http://127.0.0.1:7000/api/v1/air \
  -H 'Authorization: Bearer …' -H 'Content-Type: application/json' \
  -d '{"sensor":{"card":"demo","id":"salon"},"plug":{"card":"demo","id":"ventilateur"},"measure":"temperature","above":26}'
```

- `measure` : `temperature` (`above` de 15 à 40 °C) ou `humidity` (de 30 à 95 %). Un déshumidificateur réchauffe la pièce : il ne se lance que pour l'humidité ;
- elle allume au-dessus de `above`, et éteint 1 °C ou 5 % plus bas ; dans les deux sens, la mesure doit tenir une minute ;
- `isEnabled` : `true` par défaut. Désactivée ou supprimée, elle éteint ce qu'elle avait allumé.

Une prise allumée à la main n'est jamais éteinte par une règle ; éteinte à la main, elle ne se rallume seule qu'à la prochaine fois que la pièce passe le seuil. Plusieurs règles pour
une prise : elle tourne tant que l'une la demande. Sans mesure depuis 10 minutes (capteur muet), la prise s'éteint. En mode absence, toutes les prises s'éteignent
au départ, même allumées à la main, et les règles se taisent jusqu'au retour. La pause d'une pièce vaut aussi pour ces règles. Tout cela tient à un redémarrage de l'API ; après une coupure de courant, la prise repart si
le capteur le redemande, jamais d'après une mesure d'avant la panne. Un ordre d'éteindre qui se perd ne change rien : la règle éteindra quand même la prise à la fin. Un ventilateur ne refroidit pas l'air : il peut tourner jusqu'à la fraîcheur du soir. Dans la démo, une minute passe en une seconde. Refus : `400` règle mal formée, `404` règle inconnue, `409` 50 règles atteintes.

Les prises (`PUT /prises/:card/:id`) ne sont pas des lampes : ni « tout allumer », ni la minuterie d'une pièce, ni la présence simulée n'y touchent, et une [ambiance](#ambiances) ne peut qu'en éteindre ; à la voix, il faut dire son nom. Jamais de chauffage
sur une prise commandée : l'API refuse ce genre d'appareil. Refus d'un ordre : `400` ordre mal formé, `404` prise inconnue, `409` carte hors ligne.

Pour une prise qui tourne, `GET /lumos` dit aussi pourquoi et depuis quand, dans `running` (`null` à l'arrêt ou carte muette) :

```json
{ "by": "rule", "measure": "humidity", "room": "Chambre", "isPaused": false, "minutes": 40 }
```

`by` : `rule` (une règle, avec sa mesure et la pièce de son capteur), `hand` (l'application ou le bouton de la prise) ou `voice`. `isPaused` : la pièce est redescendue, mais la pause de ses règles la laisse tourner.
`minutes` vaut `null` si la prise tournait déjà quand l'API l'a découverte. Tout cela tient à un redémarrage de l'API.

### Mettre une pièce en pause

Une soirée film, des invités : les règles de la pièce se taisent pour un temps choisi, puis reprennent seules.

```sh
curl -X PUT http://127.0.0.1:7000/api/v1/regles/pause \
  -H 'Authorization: Bearer …' -H 'Content-Type: application/json' -d '{"room":"Salon","minutes":180}'
# {"rooms":[{"room":"Salon","minutesLeft":180,"regles":["…"]}]}
```

- `minutes` : de 1 à 1440 (un jour) ; `null` : reprendre tout de suite. Une nouvelle pause remplace celle de la pièce ;
- `rooms`, relu dans `GET /regles` : les pièces qui ont des règles actives (`regles`, leurs `id`) et celles en pause ; `minutesLeft` : ce qui reste, arrondi au-dessus, `null` si elle n'est pas en pause.

Une règle est de deux pièces : celle du capteur et celle de ce qu'elle allume. L'une des deux en pause suffit à la taire : elle n'allume plus et n'éteint plus. Une lampe
qu'elle avait allumée le reste donc, et ne s'éteint qu'une fois la pièce vide pendant `offAfterMinutes` après la fin de la pause. Si la règle d'une autre pièce sert aussi
cette lampe, elle l'éteint encore, une fois les deux pièces vides. Les horaires, les réveils, les minuteries et le mode absence ne sont pas concernés ; pendant une absence, le temps de la pause passe.
La pause est en base : un redémarrage ne l'arrête pas et ne la prolonge pas. Dans la démo, une minute passe en une seconde. Refus : `400` demande mal formée, `404` aucune règle active dans cette pièce.

## Horaires

Une ambiance ou le robot aspirateur se lance seul, à heure fixe ou d'après le soleil, les jours choisis :

```sh
curl -X POST http://127.0.0.1:7000/api/v1/horaires \
  -H 'Authorization: Bearer …' -H 'Content-Type: application/json' -d '{"ambiance":"…","time":"23:00","days":[1,2,3,4,5]}'
# {"id":"…","action":"ambiance","ambiance":"…","time":"23:00","days":[1,2,3,4,5],"isEnabled":true,"skipped":[],"last":null}
```

- `action` : `ambiance` (par défaut) ou `robot` ; `ambiance` : l'identifiant d'une ambiance, `null` pour le robot ; `time` : à l'heure de la maison (`TIME_ZONE`), ou [d'après le soleil](#suivre-le-soleil) ; `days` : de 1 (lundi) à 7 (dimanche) ;
- `isEnabled` : `true` par défaut ;
- `skipped` : les jours sautés à venir ([sauter une seule fois](#sauter-une-seule-fois)) ; un `PUT` de l'horaire les garde ;
- `last` : le dernier lancement, `{"at":"…","problem":null}` ; `problem` dit ce qui n'a pas suivi.

Le lancement se fait une fois par jour choisi : un robot arrêté à la main ne repart pas. API arrêtée ou robot
empêché (batterie, bloqué, muet) à l'heure dite : il se fait encore dans les 10 minutes, avec un essai toutes les 30 secondes, puis attend le prochain jour. Après un redémarrage, l'API laisse 7 secondes aux cartes pour revenir avant de lancer quoi que ce soit. Enregistrer un horaire dont l'heure vient de passer ne lance rien.

Une carte débranchée à l'heure dite n'empêche pas l'ambiance de partir. Ses lampes sont réglées dès son retour, jusqu'à 10 minutes après l'heure prévue, redémarrage de
l'API compris ; d'ici là, `problem` les nomme. Une lampe à laquelle on a touché entre-temps reste comme elle est : interrupteur, page, voix, autre ambiance, même si l'ordre
n'a pas pu lui parvenir. Un interrupteur se devine en comparant la lampe à ce que l'API en savait à l'heure dite : appuyer deux fois ne se voit pas, et une lampe revenue
éteinte d'une coupure de courant n'est pas rallumée. Enregistrer ou supprimer l'horaire, ou partir en mode absence, arrête ce rattrapage. Une prise à éteindre se rattrape de la même façon. Une ambiance lancée à la main n'est jamais rattrapée.

Pendant le mode absence, les horaires passent leur tour, sans rattrapage au retour. Refus : `400` horaire mal formé ou
ambiance inconnue, `404` horaire inconnu, `409` 50 horaires atteints ou `POSITION` pas réglée.

## Réveils en lumière

Une lampe monte doucement de 1 % à l'intensité voulue, atteinte à l'heure réglée, les jours choisis :

```sh
curl -X POST http://127.0.0.1:7000/api/v1/reveils \
  -H 'Authorization: Bearer …' -H 'Content-Type: application/json' \
  -d '{"lamp":{"card":"demo","id":"bande"},"brightness":80,"minutes":30,"time":"07:00","days":[1,2,3,4,5]}'
# {"id":"…","lamp":{"card":"demo","id":"bande"},"brightness":80,"minutes":30,"time":"07:00","days":[1,2,3,4,5],"date":null,"skipped":[],"isEnabled":true,"isRising":false,"last":null}
```

- `lamp` : une lampe à intensité réglable ; `brightness` : de 1 à 100 % ; `minutes` : la durée de la montée, de 1 à 120 (30 par défaut), avant `time` ;
- `time` : `HH:MM`, à l'heure de la maison (`TIME_ZONE`) ; `days` : de 1 (lundi) à 7 (dimanche), le jour de cette heure : la montée d'un réveil à 0 h 10 commence la veille ;
- `date` : `null`, ou le seul jour (`AAAA-MM-JJ`) d'un réveil demandé à la voix, effacé le surlendemain ; un `PUT` en fait un réveil de chaque semaine ;
- `skipped` : les jours à venir où il ne se lance pas (« pas de réveil demain ») ; un `PUT` sans `skipped` les garde, `[]` les rétablit ;
- `isRising` : la lampe monte en ce moment ;
- `last` : le dernier réveil, `{"at":"…","note":null,"problem":null}` ; `note` dit pourquoi il n'est pas allé au bout (« Lampe déjà allumée »), `problem` ce qui est en panne.

Dès que la lampe change autrement (interrupteur, page, voix, ambiance, minuterie : éteinte, plus forte, plus douce ou d'une autre couleur), la montée s'arrête
pour ce jour-là et la lampe reste comme on l'a mise. Déjà allumée au début, elle ne change pas. Arrivée à l'heure, elle reste allumée jusqu'à ce qu'on l'éteigne ; elle
retrouve alors l'intensité d'avant le réveil, sauf si quelqu'un en a choisi une autre. La couleur ne change jamais.

Pendant le mode absence, le réveil passe son tour, sans rattrapage au retour ; partir pendant la montée l'arrête. Un redémarrage de l'API la reprend. Carte débranchée au début : il commence à
son retour et monte plus vite, jusqu'à 10 minutes après l'heure ; au-delà, il est raté et le journal le dit. Réglé pendant le temps de la montée, il commence aussitôt ; modifié pendant qu'il monte,
il s'arrête. Refus : `400` réveil mal formé ou lampe sans intensité réglable, `404` réveil inconnu, `409` 20 réveils atteints.

## Suivre le soleil

Partout où un horaire ou une règle attend une heure (`time`, `from`, `to`), elle peut suivre le soleil : `sunset` (coucher),
`sunrise` (lever), ou jusqu'à 180 minutes avant ou après : `sunset+15`, `sunrise-30`. L'API calcule ces heures elle-même, sans
Internet, à deux minutes près, d'après la position de la maison : `POSITION="48.85,2.35"` (latitude puis longitude ; deux
décimales suffisent, c'est environ un kilomètre). La position ne sort jamais du serveur.

- Le jour d'un horaire est celui du lever ou du coucher : « 3 h après le coucher », le vendredi, part dans la nuit de vendredi à samedi.
- Une règle « du coucher à 22:00 » ne s'applique pas les soirs où le soleil se couche après 22 h.
- Sans `POSITION`, l'API refuse ces heures ; celles déjà enregistrées sont suspendues, et la page Règles le dit.

## Ce qui est prévu

`GET /prevu` : ce que la maison fera seule d'ici demain, 23 h 59, dans l'ordre. Horaires, réveils, minuteries et fins de pause :

```sh
curl http://127.0.0.1:7000/api/v1/prevu -H 'Authorization: Bearer …'
# {"today":"2030-01-15","isAway":false,"events":[
#   {"kind":"minuterie","day":"2030-01-15","time":"13:30","state":"planned","lamp":{"card":"demo","id":"plafond"},"room":null,"plug":null},
#   {"kind":"pause","day":"2030-01-15","time":"15:00","state":"planned","room":"Salon"},
#   {"kind":"horaire","day":"2030-01-15","time":"17:36","state":"planned","id":"…","on":"2030-01-15","action":"ambiance","ambiance":"…","moment":"sunset+15"},
#   {"kind":"reveil","day":"2030-01-16","time":"06:30","state":"planned","id":"…","on":"2030-01-16","lamp":{"card":"demo","id":"bande"},"brightness":80,"until":"07:00"}]}
```

- `day` et `time` : à l'heure de la maison (`TIME_ZONE`), soleil du jour et changement d'heure compris ; `moment` : l'heure telle qu'elle est réglée ;
- un réveil est annoncé à sa première lueur ; `until` est son heure ;
- `state` : `planned` ; `late`, l'heure est passée et la maison réessaie, dix minutes au plus (carte muette, robot empêché, serveur qui redémarre) ; `skipped`, horaire ou réveil sauté ce jour-là ; `rising`, réveil qui monte (`time` est alors son heure) ;
- `id` et `on` : l'horaire ou le réveil, et le jour à donner pour le [sauter](#sauter-une-seule-fois) ;
- au passage à l'heure d'hiver, un horaire réglé entre 02:00 et 02:59 part au premier passage de l'heure ; manqué de plus de dix minutes, il est annoncé, et part, au second ;
- `isAway` : mode absence ; les horaires et les réveils passent leur tour et ne sont pas dans la liste.

N'y sont pas : les règles, qui attendent une arrivée, la présence simulée du mode absence, le verrouillage automatique de la porte (page Porte), et les lampes d'une
ambiance déjà partie qui attendent leur carte (`problem` de l'horaire).

## Sauter une seule fois

« Pas de Bonne nuit ce soir », sans toucher aux autres jours ; `false` rétablit :

```sh
curl -X PUT http://127.0.0.1:7000/api/v1/horaires/…/skipped \
  -H 'Authorization: Bearer …' -H 'Content-Type: application/json' -d '{"day":"2030-01-15","isSkipped":true}'
# l'horaire, avec "skipped":["2030-01-15"]
```

De même pour un réveil : `PUT /reveils/:id/skipped`. `day` est le jour réglé, le `on` de `GET /prevu` : pour un horaire d'après le soleil, celui du lever ou du coucher ; pour
un réveil, celui de son heure, même si la lumière monte dès la veille. Le saut est en base : un redémarrage ne l'oublie pas, et le jour passé, tout reprend seul.

- Sauter un horaire en retard (robot empêché) arrête les essais ; sauter un réveil qui monte l'arrête et éteint sa lampe.
- Rétablir se fait avant l'heure : après, l'horaire partirait en retard. Un réveil rétabli pendant le temps de sa montée commence aussitôt.
- Le journal note les deux gestes. Refus : `400` demande mal formée, `404` inconnu, `409` pas prévu ce jour-là, éteint, heure passée ou 31 jours déjà sautés.

## Mode absence

```sh
curl -X PUT http://127.0.0.1:7000/api/v1/absence \
  -H 'Authorization: Bearer …' -H 'Content-Type: application/json' -d '{"isActive":true,"simulates":true,"cleans":true}'
# {"isActive":true,"simulates":true,"cleans":true,"since":"…","stillOn":[{"card":"demo","id":"plafond","name":"Plafonnier"}],"robotProblem":null,"doorProblem":null}
```

Tout s'éteint, prises comprises, les règles, les horaires et les réveils se taisent jusqu'à `{"isActive":false}`, redémarrage de l'API compris. `stillOn` nomme les lampes
pas encore éteintes ; une carte hors ligne éteint les siennes à son retour. Avec `simulates` (gardé d'une fois sur l'autre),
une lampe tirée au sort s'allume chaque soir, une autre toutes les 40 minutes, de 18 h à 23 h environ ; jamais dans le quart
d'heure qui suit le départ. Une lampe allumée par un visiteur le reste jusqu'au changement suivant, redémarrage de l'API compris. Au retour, la lampe allumée par
cette présence simulée ne le reste pas : elle s'éteint, ou, si une règle éteint d'habitude cette lampe, une fois la pièce vide. Sa carte ne répond pas à cet
instant, ou l'API vient de redémarrer : elle s'éteint dès que la carte reparle, et le journal le dit. Sauf si quelqu'un a demandé entre-temps à l'allumer, ou si la carte s'est tue plus de 12 heures :
elle est alors à qui vit là.

Avec `cleans` (`true` par défaut, gardé d'une fois sur l'autre), le robot aspirateur part au départ, une seule fois par absence.
S'il ne peut pas, `robotProblem` dit pourquoi et il réessaie chaque minute.

La porte se verrouille au départ. Si la serrure ne répond pas, `doorProblem` le dit et l'API réessaie toutes les 10 secondes.

### Quelqu'un pendant une absence

Un capteur de présence voit quelqu'un alors que la maison devait être vide : une alerte aussitôt, et cinq minutes après une ligne au journal, à l'heure où il a été vu
(« Quelqu'un vu : Salon », `problem` : « La maison devait être vide »). Le résumé de l'absence la donne donc parmi les problèmes.

```sh
curl -X PUT http://127.0.0.1:7000/api/v1/alertes/passages/demo/chambre -H 'Authorization: Bearer …' -H 'Content-Type: application/json' -d '{"isWatched":false}'
# {"ignored":[{"card":"demo","id":"chambre"}]}
curl -X DELETE http://127.0.0.1:7000/api/v1/alertes/passages/demo/salon -H 'Authorization: Bearer …'
```

- Toutes les pièces préviennent, sauf celles qu'on retire (`isWatched: false`) : un animal, quelqu'un qui vient arroser. Un capteur ajouté plus tard prévient.
- Les cinq premières minutes après le départ ne comptent pas, le temps de sortir. Un capteur ne prévient qu'après avoir vu sa pièce vide : quelqu'un qui n'est jamais parti n'est pas un visiteur.
- Rentré et dit à l'appli dans les cinq minutes : c'était vous, le journal n'en garde rien. Vu depuis plus longtemps au moment du retour, la ligne y est.
- L'alerte reste quand la personne s'en va : `label` devient « quelqu'un est passé » et `until` dit quand elle a été vue la dernière fois (`null` : elle est là). Elle s'efface au retour, ou par `DELETE`, qui laisse la
  ligne du journal. Une pièce restée vide 30 minutes puis de nouveau occupée est une autre visite : nouvelle alerte, nouvelle ligne.
- Tout est en base : un redémarrage n'oublie personne et n'annonce rien deux fois. Carte muette ou API arrêtée pendant le passage : rien n'est vu. Rien n'est envoyé hors de l'application.
- Refus : `400` demande mal formée, `404` capteur inconnu, ou aucun passage à effacer.

## Garder et remettre les réglages

```sh
curl http://127.0.0.1:7000/api/v1/reglages -H 'Authorization: Bearer …' -o reglages.json
curl -X POST http://127.0.0.1:7000/api/v1/reglages/apercu -H 'Authorization: Bearer …' -H 'Content-Type: application/json' -d @reglages.json
# {"changes":{"ambiances":{"same":1,"changed":0,"added":1,"removed":0}, …}}
curl -X PUT http://127.0.0.1:7000/api/v1/reglages -H 'Authorization: Bearer …' -H 'Content-Type: application/json' -d @reglages.json
# {"changes":{…},"before":{"type":"maison-reglages","version":1, …}}
```

- **Dedans** : ambiances, règles de présence et de prises, horaires, réveils, seuils des capteurs, les deux choix du mode absence, le délai de verrouillage de la porte, la durée des prises oubliées et les pièces qui ne préviennent pas pendant une absence (absentes d'un fichier d'avant : elles ne changent pas).
- **Jamais dedans** : comptes, mots de passe, téléphones, voix, ouvertures de la porte, journal, position de la maison. Ni ce qui ne vaut qu'un moment : pauses, minuteries, jours sautés, réveils d'une seule fois.
- Remettre **remplace** : ce que le fichier n'a pas est supprimé, sauf les réveils d'une seule fois et les seuils d'un capteur arrivé depuis. Ce qui est déjà pareil n'est pas touché, et un réveil ou un horaire changé garde ses jours sautés.
- Remis pendant que la maison vit, il ne laisse rien à moitié fait et ne relance rien :
  - une lampe allumée par une règle que le fichier change ou retire s'éteint encore une fois la pièce vide ; une prise dont la règle est retirée s'éteint tout de suite ;
  - un réveil qui monte finit s'il est encore réglé à cette heure-là ; retiré ou déplacé, il s'arrête, sa lampe s'éteint (carte muette : à son retour) et la nouvelle heure vaut dès ce matin. Déjà passé, arrêté à la main ou empêché ce matin (lampe déjà allumée), il ne recommence pas, même déplacé puis remis à son heure par un autre fichier ;
  - un horaire déjà parti ne repart pas. Changé mais toujours actif, il règle encore les lampes dont la carte se taisait ; en retard à la même heure (robot bloqué), il part encore.
- Tout le fichier est vérifié avant le premier changement ; un refus dit quel élément est en cause (« Règle n° 2 du fichier : … ») et rien n'a bougé. Base en panne au milieu : le même fichier, remis, finit le travail.
- `before` : les réglages d'avant, à renvoyer tels quels pour y revenir. 1 Mo au plus.
- Un horaire ou une règle au soleil, actif, demande que `POSITION` soit réglée sur le serveur, comme dans la page Règles.

## Journal

```sh
curl 'http://127.0.0.1:7000/api/v1/journal?limit=50' -H 'Authorization: Bearer …'
# {"events":[{"id":"…","at":"…","text":"Ambiance « Bonne nuit » lancée, porte verrouillée","how":"Horaire : 23:00","person":null,"problem":null}, …],"hasMore":true}
```

Ambiances lancées, lampes et prises allumées ou éteintes par une règle, départs et retours, porte (ouverture demandée, ouverte, verrouillée), passages pendant une absence, alertes des capteurs, des cartes, des prises oubliées, du robot et de la serrure, et robot
lancé au départ ou à heure fixe, la ligne la plus récente d'abord. Les lampes commandées à la main n'y sont pas.

- `how` : « Au doigt », « À la voix », « Horaire : 23:00 », « Règle : … » ; `person` : qui, si l'API le sait (jamais en connexion automatique) ;
- `problem` : ce qui n'a pas suivi, ou `null` ; `?failed=1` ne rend que ces lignes-là ;
- un compte simple ne voit ni l'ouverture de la porte, ni que la porte s'est verrouillée « après une ouverture » (`how` vaut alors `null`) ;
- `limit` : 100 par défaut, 2 000 au plus ; `hasMore` : il y en a de plus anciennes.

Les lignes sont en base et s'effacent au bout de 8 jours. Refus : `400` paramètre mal formé.

## Robot aspirateur

```sh
curl http://127.0.0.1:7000/api/v1/robot -H 'Authorization: Bearer …'
# {"name":"Robot aspirateur","isSimulated":true,"status":"docked","battery":100,"problem":null,"isOnline":true}
curl -X POST http://127.0.0.1:7000/api/v1/robot/start -H 'Authorization: Bearer …'
```

- `status` : `cleaning` (nettoie), `returning` (rentre), `docked` (sur sa base), `idle` (arrêté ailleurs) ou `error` (bloqué,
  `problem` dit par quoi) ;
- `isOnline` : `false` si le robot ne répond pas ; le reste est alors son dernier état connu, ou `null`.

Un ordre répond `202` avec le nouvel état ; `409` si le robot ne peut pas le suivre (batterie trop faible, bloqué, injoignable).
Le robot simulé nettoie 45 minutes, rentre seul, et se recharge en 2 heures environ. Pour en piloter un vrai : l'interface à
suivre est décrite dans [`src/robots/index.js`](src/robots/index.js).

## Porte

Verrouiller ne demande rien : un bouton, une ambiance qui le prévoit, ou « verrouille la porte » de n'importe quelle voix. Ouvrir demande deux choses, dans la minute :

1. « ouvre la porte », dit par la voix apprise d'un administrateur ;
2. la confirmation du téléphone enregistré pour ce compte, avec l'empreinte, le visage ou le code de son propriétaire (WebAuthn).

```sh
curl http://127.0.0.1:7000/api/v1/porte -H 'Authorization: Bearer …'
# {"name":"Porte d'entrée","isSimulated":true,"isLocked":true,"isOnline":true,"lockAfterMinutes":5,"lockAt":null,"lockProblem":null,"canOpen":true,"phone":{"id":"…","addedAt":"…"},
#  "request":{"challenge":"…","person":"admin"},"openings":[{"at":"…","person":"admin","isConfirmed":true}]}
```

- `request` : l'ouverture qui attend le téléphone, ou `null` ; `challenge` est ce qu'il doit signer ;
- `openings` : les 20 dernières, notées avant d'ouvrir ; `isConfirmed` : `false` si la serrure n'a pas répondu.

Elle se verrouille seule au départ en mode absence, et `lockAfterMinutes` minutes après chaque ouverture (5 par défaut) :

```sh
curl -X PUT http://127.0.0.1:7000/api/v1/porte/settings \
  -H 'Authorization: Bearer …' -H 'Content-Type: application/json' -d '{"lockAfterMinutes":10}'
```

- `lockAfterMinutes` : de 1 à 60, ou `null` pour jamais ; pendant une absence, `null` vaut 5 minutes. Changé porte ouverte, le délai repart de maintenant ;
- `lockAt` : quand la porte ouverte se verrouillera, ou `null` ; gardé en base, donc tenu même si l'API redémarre ;
- `lockProblem` : pourquoi la serrure ne s'est pas verrouillée seule, ou `null` ; nouvel essai toutes les 10 secondes.

Un compte a un seul téléphone, enregistré depuis la page Porte. **À faire dès la mise en service** : tant qu'il n'y en a pas, qui est connecté
comme administrateur peut enregistrer le sien. Le changer demande sa confirmation ; perdu, l'oublier depuis le serveur :
`npm run oublier-telephone -- moi@exemple.test`. Il est lié à l'adresse de l'application : si elle change, l'oublier aussi.

Refus : `400` délai mal formé, `403` confirmation fausse ou compte simple, `409` aucune demande en cours, aucun téléphone, déjà un téléphone, ou serrure muette.

## Commande vocale

Tout se passe sur le serveur : aucun son ne part ailleurs, aucun enregistrement n'est gardé. À installer une fois, puis relancer l'API :

```sh
npm run voix:installer        # 100 Mo, dans API/modeles
curl http://127.0.0.1:7000/api/v1/voix -H 'Authorization: Bearer …'
# {"isInstalled":true,"phrases":["Allume toutes les lumières de la maison", …],"learned":0,"voices":0}
curl -X POST http://127.0.0.1:7000/api/v1/voix/phrases \
  -H 'Authorization: Bearer …' -H 'Content-Type: audio/wav' --data-binary @phrase.wav      # cinq fois : les cinq phrases
curl -X POST http://127.0.0.1:7000/api/v1/voix/ordre \
  -H 'Authorization: Bearer …' -H 'Content-Type: audio/wav' --data-binary @ordre.wav
# {"text":"Éteint toutes les lumières","person":"membre","done":"Éteint : Plafonnier, Lampe de chevet, Bande LED.","missed":[],"isDoorLocked":null,"needsPhone":false}
```

Un enregistrement : WAV, 16 bits, mono, 16 kHz, 10 secondes au plus. Une voix est liée au compte qui l'apprend ; seule une voix apprise
commande, quel que soit le compte connecté, sauf pour verrouiller la porte. L'API garde cinq empreintes de 192 nombres par voix, effacées par `DELETE /voix`.

Ce qui se dit :

- allumer, éteindre : « allume le plafonnier », « éteins la bande et le chevet », « éteins tout » ;
- régler : « mets la bande en bleu », « la bande à vingt pour cent », « baisse la lumière », « plus de lumière » ;
- une prise, par son nom : « allume le ventilateur », « éteins le déshumidificateur », « mets le ventilateur du salon en marche » ; pour un temps : « allume le ventilateur pendant 30 minutes », « mets le déshumidificateur en marche pour une heure » ;
- éteindre plus tard : « éteins le salon dans 30 minutes », « dans une heure et demie, éteins le chevet » ; « annule la minuterie », « annule la minuterie du salon », « annule toutes les minuteries » ; une prise aussi : « éteins le ventilateur dans une heure », « arrête le ventilateur dans 20 minutes », « annule la minuterie du ventilateur » ;
- une ambiance, par son nom : « bonne nuit », « lance l'ambiance soirée film » ; elle éteint aussi ses prises et verrouille la porte si elle le prévoit ;
- la porte : « ouvre la porte », puis confirmer sur son téléphone ; « verrouille la porte », « ferme la porte » ;
- le robot : « lance l'aspirateur », « arrête l'aspirateur », « renvoie l'aspirateur à sa base », « fais le ménage » ;
- partir et revenir : « je m'en vais », « on s'en va », « active le mode absence » ; « je suis rentré », « désactive le mode absence », comme les boutons de la page Règles ;
- l'air d'une pièce : « il fait combien dans la chambre ? », « quelle est la température de la maison ? », « quelle est l'humidité du salon ? », « est-ce que la salle de bain est humide ? », « est-ce qu'il fait froid dans la chambre ? » ;
- la pièce la plus chaude, la plus froide ou la plus humide : « où fait-il le plus chaud ? », « quelle est la pièce la plus humide ? », « dans quelle pièce fait-il le plus froid ? » ;
- la nuit dernière, aujourd'hui ou hier, dans une pièce : « est-ce qu'il a fait froid cette nuit dans la chambre ? », « est-ce que la salle de bain a été humide hier ? », « combien a-t-il fait cette nuit dans la chambre ? », « quelle a été l'humidité de la salle de bain aujourd'hui ? », « quelle a été la température la plus basse cette nuit dans la chambre ? » ;
- ce que la maison a fait : « qu'est-ce qui s'est passé aujourd'hui ? », « que s'est-il passé hier ? », « qu'est-ce qui s'est passé en mon absence ? », « raconte-moi la journée » ;
- qui est passé : « est-ce que quelqu'un est passé en mon absence ? », « où est-ce que quelqu'un est passé ? », « est-ce que quelqu'un est entré dans la chambre en mon absence ? » ;
- s'il y a quelqu'un en ce moment : « y a-t-il quelqu'un dans le salon ? », « est-ce que la maison est vide ? », « dans quelle pièce y a-t-il quelqu'un ? », « est-ce que la salle de bain est occupée ? » ;
- le réveil : « réveille-moi à 7 heures », « réveille-moi lundi à 6 heures 30 avec le chevet », « pas de réveil demain », « annule le réveil », à confirmer dans la page ; « arrête le réveil » éteint celui qui monte ;
- les règles d'une pièce : « pas d'automatismes au salon pendant deux heures », « mets les règles du salon en pause pendant une heure », « coupe les règles de la chambre pendant 30 minutes » ; « reprends les règles du salon », « annule la pause », « reprends toutes les règles » ;
- sauter un horaire une seule fois : « pas de Bonne nuit ce soir », « pas d'aspirateur demain », « ne lance pas Bonne nuit samedi », « saute le prochain horaire » ; le remettre : « rétablis Bonne nuit ce soir », à confirmer dans la page ;
- demander, sans rien changer : « qu'est-ce qui est allumé ? », « est-ce que le salon est éteint ? », « est-ce que la porte est verrouillée ? », « combien de temps reste-t-il à la minuterie ? », « dans combien de temps le salon s'éteint ? », « dans combien de temps le ventilateur s'arrête ? » ;
- demander ce qui vient : « à quelle heure est mon réveil ? », « ai-je un réveil demain ? », « quel est le prochain horaire ? », « qu'est-ce qui est prévu ce soir ? », « à quelle heure est bonne nuit ? », « à quelle heure passe l'aspirateur ? » ;
- demander si tout va bien : « est-ce que tout va bien ? », « y a-t-il une alerte ? », « est-ce que les lampes répondent ? », « y a-t-il un capteur muet ? », « est-ce qu'une pièce est trop froide ? » (ou « trop chaude », « trop humide »), « est-ce qu'une fenêtre est ouverte ? » ;
- la fenêtre d'une pièce, d'après sa température : « est-ce que la fenêtre du salon est ouverte ? », « est-ce que la fenêtre de la chambre est fermée ? », « est-ce que j'ai oublié de fermer la fenêtre du salon ? » ;
- demander des nouvelles d'un appareil : « est-ce que le robot est bloqué ? », « est-ce que la serrure répond ? », « est-ce que l'aspirateur est en panne ? » ;
- demander si une prise tourne, pourquoi et depuis quand : « pourquoi le ventilateur tourne ? », « est-ce que le déshumidificateur est allumé ? », « depuis quand le ventilateur tourne ? ».

Les lampes et les ambiances s'appellent comme dans l'application. Un mot inconnu, une condition ou deux ordres à la fois : rien n'est
fait, et la réponse dit pourquoi. Refus : `400` enregistrement illisible, `403` voix non reconnue, `409` modèles absents, aucune voix
apprise ou lampes injoignables, `413` trop long, `422` rien entendu ou pas compris. Une phrase pas comprise est réécoutée une fois, autrement, avant ce refus.

Une pièce se dit comme la carte l'écrit, au pluriel près : « éteins le salon », « baisse la lumière du salon », « éteins le salon et la chambre »,
« allume le plafonnier de la chambre ». Dès qu'une pièce est dite, la phrase doit avoir la forme d'un ordre : « il était dans le salon », « le salon est
allumé », « ferme le garage » ou « monte dans la chambre » ne font rien. « La lampe du salon », s'il y en a plusieurs : la réponse demande laquelle.

Une prise ne part que si elle est nommée, dans une phrase entière : son nom exact, ou « ventilateur », « ventilo », « déshumidificateur » selon ce qu'elle porte. « Allume tout », « éteins tout » et « allume le salon » n'y touchent pas,
et « allume l'humidificateur » n'est pas « allume le déshumidificateur ». Deux prises du même nom : la réponse demande la pièce ; une pièce où elle n'est pas : refus. « Mets le ventilateur » seul, « active » (la fin de « désactive »), « dans dix minutes », « demain » ou « s'il fait chaud » ne lancent
rien ; « le ventilateur est allumé » non plus.

« Pourquoi le ventilateur tourne ? » répond ce que dit la page Lumos : « Ventilateur : trop chaud, salon, depuis 40 min. », « à la main » ou « à la voix ». « Est-ce que le ventilateur est allumé ? » dit d'abord oui ou non. À l'arrêt ou carte hors ligne, la réponse le dit.
Ces questions n'allument ni n'éteignent rien, même mal entendues. Il faut la forme d'une question : « le ventilateur tourne » est refusé, en disant comment le demander.

« Allume le ventilateur pendant 30 minutes » ne vaut que pour une prise, à son nom exact. La réponse redit la durée. Mal entendue ou coupée (« pendant une lame », « pendant »), rien ne s'allume, même en réécoutant : jamais un allumage sans son arrêt. « Éteins le ventilateur pendant dix minutes » est refusé.

« Dans » un temps choisi ne sert qu'à éteindre une lampe, une pièce ou une prise, de 1 minute à 12 heures : c'est la même minuterie que `POST /minuteries`, visible dans la page Lumos. La phrase commence
par le verbe, ou par la durée puis le verbe : « le salon s'éteint dans dix minutes » ne fait rien, « éteins tout dans dix minutes » demande quoi, « à dix heures » n'est pas une durée.
Un temps mal entendu (« dans une lame ») n'éteint jamais tout de suite : la phrase est à redire. « Annule la minuterie », s'il y en a plusieurs, demande laquelle.

Un réveil demandé à la voix n'est que proposé : la réponse dit le jour, l'heure, la lampe et ce qu'il remplace (`proposal`), et « Confirmer » le règle (`POST /reveils/confirm`). « Huit heures » s'entend
parfois « dix heures », même en réécoutant : une mauvaise heure doit se lire avant de dormir. Il ne sert qu'une fois, à la place de celui de cette lampe ce jour-là ; « tous les jours » renvoie à la page Règles.
La lampe est celle qui est dite, sinon celle des réveils déjà réglés, la seule à intensité réglable, ou la seule d'une pièce « Chambre » ; sinon la réponse demande laquelle. Jusqu'à 4 h, « demain » est le matin
qui vient. L'après-midi, « à 2 heures » demande matin ou après-midi. « Annule le réveil » vise le jour du prochain, et est refusé dans l'heure qui suit la fin d'un réveil : on parle sans doute de celui-là.
« Alarme » vaut « réveil » (« mets une alarme demain à huit heures »), sauf pour couper : « annule l'alarme » doit dire le jour. « Je me réveille à 7 heures » ou « le réveil est à 7 heures » ne proposent rien.

Mettre en pause demande une pièce et une durée, jusqu'à un jour : c'est la même pause que `PUT /regles/pause`. Elle n'est que proposée : la réponse dit la durée et la pièce (`proposal`), et « Confirmer » la lance (`POST /regles/pause/confirm`), car « huit heures » s'entend
parfois « dix heures ». Sans pièce ou sans durée (« pas d'automatismes au salon ce soir »), la
réponse demande ce qui manque ; « jusqu'à 22 heures » n'est pas une durée. Au-delà de 99 minutes, dire des heures : « trente minutes » s'entend parfois « huit cent trente minutes ». Reprendre se fait tout de suite ;
« reprends les règles », si plusieurs pièces sont en pause, demande laquelle. « Active les règles du salon » est refusé : ce peut être la fin de « désactive ». Mal entendue, une phrase sur les règles ne devient aucun autre ordre, et une pause jamais une reprise.

Sauter un horaire demande ce qui se lance et le jour, et fait la même chose que `PUT /horaires/:id/skipped`. La phrase ne fait que proposer : la réponse dit chaque lancement, son jour et son heure (`proposal`), et « Confirmer » les saute ou les rétablit
(`POST /horaires/confirm`), tous ou aucun. « Ce soir » va de 16 h à 4 h, « matin » de 4 h à midi, « après-midi » de midi à 18 h ; un jour entier, de 4 h à 4 h : « Bonne nuit » à 0 h 30 est encore ce soir. Sans jour, l'appli demande lequel, car « remets Bonne nuit »
s'entend « mets Bonne nuit » ; seul « le prochain horaire » s'en passe. Dit deux fois, le suivant ne saute pas aussi. « Le lundi » ou « tous les soirs » renvoient à la page Règles. Mal entendue, une telle phrase ne lance jamais rien. Pour la même raison, « de bonne nuit », « mais bonne nuit » et « passe
une bonne nuit » ne lancent plus l'ambiance ; « mets Bonne nuit » et « lance l'ambiance Bonne nuit », si.

Une ambiance ne se lance que si toute la phrase est un ordre : son nom seul, « mode… », « mets… », « passe en… », « est-ce que tu peux lancer… », avec ou sans politesse. Une question coupée (« est-ce que bonne nuit est… »), un constat (« j'ai lancé
bonne nuit »), un au revoir (« bonne nuit à toi ») ou un ordre qui a perdu sa fin (« lance bonne nuit dans… ») ne lancent rien. De même, « le chevet est bleu », « le chevet bleu » ou « la bande est à vingt pour cent » ne règlent aucune lampe ; « la bande en bleu », si.

Une question commence comme une question (« est-ce que… », « quelles lampes… », « la porte est-elle… ») : le ton ne s'entend pas dans le texte, donc « le chevet est allumé » ou « la porte est fermée » ne
font rien. Comme les ordres, elle demande une voix apprise. Une lampe dont la carte ne répond plus est citée à part, son état inconnu. Une question mal entendue ou coupée (« est-ce que la bande était… ») ne devient jamais un ordre.

« Qu'est-ce qui est allumé ? » et « est-ce que tout est éteint ? » comptent aussi les prises en marche, toute la maison ou une pièce : « Non, aucune lampe allumée, mais en marche : Ventilateur (Salon). » « Quelles lampes sont allumées ? », « est-ce que les lumières
sont éteintes ? » et « est-ce que le salon est éteint ? » ne parlent que des lampes, comme « éteins tout » ne touche qu'à elles.

« Éteins tout » n'arrête donc aucune prise, mais la réponse dit celles qui tournent encore : « Éteint : Plafonnier, Lampe de chevet. Toujours en marche : Ventilateur (Salon). » Pareil pour « éteins tout dans le salon », avec les prises du salon. Une prise dont la carte
ne répond plus est citée à part, son état inconnu. « Éteins les lumières » et « éteins le salon » ne disent rien des prises.

Le prochain réveil et le prochain horaire se disent avec leur jour, leur heure et ce qui se lance : « Prochain réveil demain, mercredi 16 janvier, à 6 h 45 : Bande LED. » Un jour mal entendu se voit donc dans la réponse.
Un réveil coupé ce jour-là est cité comme coupé, avec le suivant ; le mode absence et une carte hors ligne sont dits aussi. « Demain » vaut comme pour régler un réveil : jusqu'à 4 h, c'est le matin qui vient. « J'ai un réveil
demain » ou « mon réveil est à sept heures » ne demandent rien. Les horaires sont ceux de la maison, pas ceux d'un agenda.

« Est-ce que tout va bien ? » et « y a-t-il une alerte ? » lisent les alertes de `GET /alertes` : « Non, 2 alertes. Carte « haut » : ne répond plus depuis 12 h 01 (Applique). Cave : trop froid depuis 12 h 12 (12,5 °C, 15 °C au moins). » Une carte ou
un capteur qui se tait depuis moins de dix minutes n'est pas encore une alerte : la réponse le nomme, au lieu de « oui ». Le robot et la serrure sont interrogés à l'instant : « Non, 2 alertes. Serrure : ne répond plus depuis 12 h 01. Robot aspirateur : bloqué depuis 12 h 01 (brosse coincée). » Au-delà de cinq, elle dit combien il en reste. « Tout va bien », sans « est-ce que », ne demande rien, et une pièce dite (« est-ce que tout va bien dans le salon ? ») est refusée : la réponse vaut pour toute la maison.

« Est-ce qu'une fenêtre est restée ouverte ? » et « est-ce que les fenêtres sont fermées ? » répondent d'après les températures : « Peut-être : 1 alerte. Chambre : fenêtre peut-être ouverte depuis 12 h 12 (de 18 °C à 12,5 °C). » Sinon : « Je ne vois pas les fenêtres, mais aucune
pièce ne s'est refroidie d'un coup », jamais « elles sont fermées ». « La fenêtre est ouverte » ne demande rien.

« Est-ce que la fenêtre du salon est ouverte ? » répond pour cette pièce : « Peut-être. Salon : la température a chuté à partir de 12 h 12 (de 20 °C à 16 °C) et n'est pas remontée. » (« Peut-être pas. » à « … est fermée ? »), et cite les autres pièces en alerte. Elle n'attend pas les dix minutes de l'alerte (« C'est récent : peut-être juste pour aérer »)
et répond aussi à 19 °C ou plus, ou seuil coupé (celui par défaut sert alors) : là, une chute n'est suivie que 30 minutes. Sans chute : « Je ne vois pas les fenêtres, seulement la température. Salon : 20 °C, pas de chute ces 30 dernières minutes. » ; la réponse dit depuis quand si la température vient de remonter ou si rien n'était mesuré
avant. Capteur muet ou illisible : « Je ne sais pas », et la chute vue avant, s'il y en a une. Une pièce sans capteur de température est refusée.

« Est-ce que le robot est bloqué ? » et « est-ce que la serrure répond ? » interrogent l'appareil à l'instant, sans rien lui commander : « Oui, le robot aspirateur est bloqué depuis 12 h 01 (brosse coincée). Et 1 autre alerte : Serrure : ne répond plus depuis 12 h 01. » S'il ne
répond pas, on ne sait pas s'il est bloqué, et la réponse le dit. « Le robot est bloqué », sans « est-ce que », ne demande rien. « Est-ce que la serrure est bloquée ? » (verrouillée ou coincée ?) et « est-ce que l'aspirateur marche ? » (répond-il, ou nettoie-t-il ?) sont refusés : la réponse tromperait une fois sur deux.

Le robot, le départ et l'air d'une pièce se demandent par une phrase entière, sans rien autour : « j'ai passé l'aspirateur », « je m'en vais me coucher » ou « lance
l'aspirateur demain » ne font rien. « Quelle est la température ? », sans pièce, demande laquelle. Une ambiance du même nom (« Je m'en vais ») passe avant.
« Je pars » est refusé : « je parle » s'entend pareil.
Un robot qui ne peut pas partir (batterie, bloqué, injoignable) : `409`, et pourquoi.

« Est-ce que la salle de bain est humide ? » compare la mesure au seuil réglé pour ce capteur, à l'instant : « Oui, Salle de bain : 78 % d'humidité, trop humide (seuil : 70 %). » Une alerte, elle, attend 30 minutes. Seuil coupé : la mesure seule. Capteur muet : « Je ne sais pas. Salle de bain : le
capteur ne répond plus depuis 12 h 01 (à la dernière mesure : 78 % d'humidité). », ou sans mesure si l'API a redémarré entre-temps. « La salle de bain est humide », sans « est-ce que », ne demande rien.

« Où fait-il le plus chaud ? » compare les mesures de l'instant, dans toute la maison : « Chambre : 22,5 °C, la plus chaude des 2 pièces mesurées. Capteur laissé de côté : Salon (ne répond plus depuis 12 h 01). » Un capteur muet ou qui n'arrive pas à lire ne
compte pas, même si sa dernière mesure était la plus haute : il est nommé, car la vraie réponse est peut-être chez lui. À égalité, toutes les pièces sont dites. Aucune mesure : « Je ne sais pas. » Un autre lieu (« en France », « dehors ») est refusé, comme « éteins la pièce la plus chaude ».

« Combien a-t-il fait cette nuit dans la chambre ? » donne le plus bas et le plus haut, avec l'heure : « Cette nuit, de 22 h à 8 h. Chambre : au plus bas 16,2 °C (6 h 40), au plus haut 19,5 °C (23 h 05). Pas de mesure de 2 h à 3 h 30. » La nuit va de 22 h à 8 h ; avant 8 h, c'est celle en cours (« depuis 22 h »),
ensuite la dernière. Aujourd'hui va de minuit à maintenant. Ce sont les moyennes de 5 minutes de la page Capteurs : un pic plus court y est adouci. Tout manque de 10 minutes ou plus est dit (les trois premiers, puis combien d'autres), car le plus froid y était peut-être. Aucune mesure : elle le dit. Une carte débranchée ou une API
redémarrée n'efface pas le passé. Hier va de minuit à minuit ; « hier soir » et « avant-hier » sont refusés, comme « il a fait froid cette nuit », qui ne demande rien.

« Est-ce qu'il a fait froid cette nuit dans la chambre ? » compare ces mêmes mesures aux seuils réglés aujourd'hui : « Oui. Cette nuit, de 22 h à 8 h. Chambre : trop froid de 4 h à 6 h 30, au plus bas 13,2 °C (5 h 10), seuil : 15 °C. » Plusieurs fois : leur nombre et leur durée en tout. Une alerte attend 30 minutes, cette réponse non :
une douche suffit à dire « Oui ». S'il manque des mesures, jamais un « Non » franc : « Pas d'après les mesures. », et les heures qui manquent. Aucune mesure : « Je ne sais pas. » Seuil coupé : la mesure seule. « Est-ce qu'il fait froid cette nuit ? » est refusé (maintenant, ou la nuit qui vient ?).

« Qu'est-ce qui s'est passé aujourd'hui ? » résume le [journal](#journal), une chose par ligne : « Aujourd'hui : 4 lignes au journal, dont 1 problème. 12 h – Allumé : Plafonnier (3 fois, la dernière à 12 h 20). 12 h 30 – Robot aspirateur pas lancé (horaire : 12:30) : Batterie trop faible. » Cinq choses au plus,
les problèmes d'abord, les lampes et prises allumées par une règle en dernier ; ce qui se répète ne prend qu'une ligne, et la réponse dit combien il en reste. « En mon absence » : du dernier départ au retour en mode absence, ou jusqu'à maintenant. Sans moment, avec un autre (« lundi ») ou un autre lieu (« au travail »), la phrase est refusée.
Ce qui touche à l'ouverture de la porte n'est dit que si la voix **et** le compte connecté sont d'un administrateur : une voix s'enregistre, et la réponse s'affiche chez ce compte. Sinon la réponse le rappelle toujours, qu'il y ait eu une ouverture ou non. Elle ne dit jamais qui a fait quoi.

« Est-ce que quelqu'un est passé en mon absence ? » dit où et quand un capteur de présence a vu quelqu'un pendant l'absence en cours, sinon la dernière : « Oui. Pendant la dernière absence, mardi 15 janvier de 12 h à 13 h 13, quelqu'un est passé. Salon : à 12 h 11. Chambre : à 12 h 41. »
Les règles sont celles de l'[alerte](#alertes) : ni les cinq premières minutes, ni celui qui rentre. Une pièce peut être dite ; la réponse cite alors aussi les autres. « Non » seulement si tous les capteurs ont écouté tout le temps ; sinon « Pas d'après les capteurs », puis ce qui manque :
capteur sans réponse dix minutes ou plus, pièce retirée dans la page Règles, pièce déjà occupée à la première mesure (quelqu'un est peut-être resté là), journal de huit jours. « Qui est passé ? » : un capteur ne reconnaît personne, la réponse le dit. « Hier », ou une pièce sans capteur de présence, est refusé ; « quelqu'un est passé » ne demande rien.

« Y a-t-il quelqu'un dans le salon ? » dit ce que les capteurs de présence voient à l'instant : « Oui. Quelqu'un en ce moment : Salon. » ou « Non. Je ne vois personne en ce moment : Salon. Quelqu'un vu la dernière fois : 12 h 11. » (« Oui » et « Non » s'échangent à « est-ce que la chambre est vide ? »). Vu il y a moins de cinq minutes, elle
ajoute que quelqu'un d'immobile ne se voit pas toujours. « Non » seulement si tous les capteurs dont on parle répondent : un capteur muet ou illisible donne « Je ne sais pas », et il est nommé, même s'il voyait quelqu'un, ou personne, juste avant. Avec deux capteurs dans une pièce, un seul qui voit quelqu'un suffit, il les faut tous pour dire « personne ».
Sans pièce, c'est toute la maison, et les pièces regardées sont nommées ; hors absence, une seule pièce occupée, c'est peut-être celui qui demande. Les pièces retirées des alertes d'absence comptent ici. « Qui est là ? » : un capteur ne reconnaît personne. Une pièce sans capteur de présence, ou un autre moment, est refusé ; « il y a quelqu'un » ne demande rien.

### Erreurs mesurées

`npm run voix:mesurer` écoute de vraies personnes (Speech-MASSIVE) et des voix de synthèse (Piper). Tout, ou une partie :

```sh
npm run voix:installer                             # une fois : les modèles
npm run voix:mesurer                               # tout : 1 Go téléchargé la première fois
npm run voix:mesurer -- --liste                    # les parties : personnes, demo, pieces, prises, air, reveils, pieges, qui-parle…
npm run voix:mesurer -- air pieges                 # ces deux-là seulement ; sans vraie personne, Speech-MASSIVE n'est pas téléchargé
npm run voix:mesurer -- air --neufs                # redites d'abord : des sons que le code n'a jamais écoutés
npm run voix:mesurer -- air --fois 1               # une fois par voix au lieu de trois : plus court, moins sûr
```

Les sons de synthèse sont gardés dans `API/modeles/mesure` : sans `--neufs`, le code d'avant et celui d'après écoutent les mêmes. `--neufs` efface ceux de la partie
demandée, et eux seuls. Arrêtée avant la fin (Ctrl+C, mémoire pleine), la mesure reprend où elle en était avec la même commande ; si le code de la voix a changé entre-temps, elle recommence.
Jamais deux mesures à la fois. Les chiffres :

| | Bon ordre | Rien fait, à redire | Mauvais ordre |
|---|---|---|---|
| vraies personnes, 34 phrases de lampes | 94 % (32) | 6 % (2) | 0 |
| vraies personnes, 8 phrases d'aspirateur | 100 % (8) | 0 | 0 |
| voix de synthèse, 276 ordres de la démo (23, trois fois, quatre voix), souvent de 2 à 4 mots | 92 % (253) | 8 % (23) | 0 |
| dont la porte, 48 ordres | 98 % (47) | 2 % (1) | 0 |
| voix de synthèse, 252 ordres dits autrement | 89 % (225) | 11 % (27) | 0 |
| voix de synthèse, 96 façons de lancer une ambiance (« lance bonne nuit », « passe en mode soirée film ») | 73 % (70) | 27 % (26) | 0 |
| voix de synthèse, 120 ordres de pièces (« éteins le salon », « baisse la lumière du salon ») | 92 % (111) | 8 % (9) | 0 |
| voix de synthèse, 192 ordres de prises (« allume le ventilateur », « éteins le déshumidificateur »), mesurés à part | 91 % (175) | 9 % (17) | 0 |
| voix de synthèse, 192 questions sur les prises (« pourquoi le ventilateur tourne ? », « est-ce que le déshumidificateur est allumé ? »), mesurées à part | 94 % (181) | 6 % (11) | 0 |
| voix de synthèse, 192 questions sur l'air d'une pièce (« il fait combien dans la chambre ? », « est-ce que la salle de bain est humide ? »), mesurées à part | 93 % (179) | 7 % (13) | 0 |
| voix de synthèse, 144 questions sur la pièce la plus chaude, froide ou humide (« où fait-il le plus chaud ? », « quelle est la pièce la plus humide ? »), mesurées à part | 91 % (131) | 9 % (13) | 0 |
| voix de synthèse, 144 questions sur la nuit dernière ou aujourd'hui (« combien a-t-il fait cette nuit dans la chambre ? », « quelle a été l'humidité de la salle de bain aujourd'hui ? »), mesurées à part | 93 % (134) | 7 % (10) | 0 |
| voix de synthèse, 144 questions sur le trop froid, trop chaud ou trop humide d'un moment passé, et sur hier (« est-ce qu'il a fait froid cette nuit dans la chambre ? », « combien a-t-il fait hier dans le salon ? »), mesurées à part | 90 % (129) | 10 % (15) | 0 |
| voix de synthèse, 144 questions sur ce qui s'est passé (« qu'est-ce qui s'est passé aujourd'hui ? », « que s'est-il passé pendant mon absence ? »), mesurées à part | 90 % (129) | 10 % (15) | 0 |
| voix de synthèse, 144 questions sur quelqu'un passé pendant l'absence (« est-ce que quelqu'un est passé en mon absence ? », « dans quelle pièce est-ce que quelqu'un est passé ? »), mesurées à part | 94 % (135) | 6 % (9) | 0 |
| voix de synthèse, 144 questions sur quelqu'un en ce moment (« y a-t-il quelqu'un dans le salon ? », « est-ce que la maison est vide ? »), mesurées à part | 97 % (140) | 3 % (4) | 0 |
| voix de synthèse, 240 ordres pour le robot, le départ, le retour et la température | 88 % (211) | 12 % (29) | 0 |
| voix de synthèse, 192 ordres de minuteries (« éteins le salon dans trente minutes », « annule la minuterie ») | 89 % (170) | 11 % (22) | 0 |
| voix de synthèse, 144 ordres et questions de minuteries de prises (« éteins le ventilateur dans trente minutes », « dans combien de temps le ventilateur s'arrête ? »), mesurés à part | 90 % (129) | 10 % (15) | 0 |
| voix de synthèse, 120 ordres d'allumer une prise pour un temps (« allume le ventilateur pendant trente minutes »), mesurés à part | 92 % (110) | 8 % (10) | 0 |
| voix de synthèse, 216 questions (« qu'est-ce qui est allumé ? », « est-ce que la porte est verrouillée ? »), mesurées à part | 90 % (195) | 10 % (21) | 0 |
| dont 60 qui citent aussi les prises en marche (« est-ce que tout est éteint ? », « est-ce qu'il y a quelque chose d'allumé ? ») | 95 % (57) | 5 % (3) | 0 |
| voix de synthèse, 192 questions sur ce qui vient (« à quelle heure est mon réveil ? », « quel est le prochain horaire ? ») | 88 % (168) | 12 % (24) | 0 |
| voix de synthèse, 192 questions sur les alertes (« est-ce que tout va bien ? », « y a-t-il une alerte ? ») | 90 % (173) | 10 % (19) | 0 |
| voix de synthèse, 96 questions sur une fenêtre restée ouverte (« est-ce qu'une fenêtre est ouverte ? », « est-ce que les fenêtres sont fermées ? »), mesurées à part | 93 % (89) | 7 % (7) | 0 |
| voix de synthèse, 144 questions sur la fenêtre d'une pièce (« est-ce que la fenêtre du salon est ouverte ? », « est-ce que la fenêtre de la chambre est fermée ? »), mesurées à part | 99 % (142) | 1 % (2) | 0 |
| voix de synthèse, 144 questions sur le robot et la serrure (« est-ce que le robot est bloqué ? », « est-ce que la serrure répond ? ») | 95 % (137) | 5 % (7) | 0 |
| vraies personnes, 17 phrases de réveil (« régler une alarme pour six heures du matin », « quelles alarmes ai-je définies »), proposées ou répondues | 100 % (17) | 0 | 0 |
| voix de synthèse, 192 phrases de réveil (« réveille-moi à sept heures », « pas de réveil demain »), proposées | 79 % (152) | 19 % (37) | 2 % (3) proposés, 0 réglé |
| voix de synthèse, 192 phrases de pause des règles (« pas d'automatismes au salon pendant deux heures », « reprends les règles »), la pause proposée | 91 % (174) | 9 % (18) | 0 |
| voix de synthèse, 192 phrases d'horaires sautés ou rétablis (« pas de bonne nuit ce soir », « rétablis l'aspirateur demain »), proposés | 89 % (171) | 11 % (21) | 0 |
| vraies personnes, 200 phrases sans rapport, de 6 mots au plus | | 200 | 0 |
| voix de synthèse, 828 phrases pièges (« éteins la radio », « il était dans le salon », « est-ce que bonne nuit est… », « le chevet est bleu ») | | 825 | 0,4 % (3) |

Les 1 851 phrases sans rapport du même jeu, écrites, n'en déclenchent aucun non plus, dans une maison de sept pièces.

Les trois pièges qui passent (« bonne nuit est… » deux fois, « remets bonne nuit ») s'entendent « bonne nuit », ou presque, et rien d'autre : le texte ne permet pas de les distinguer de l'ordre.

Pour les ambiances, l'ancien et le nouveau code ont écouté les mêmes sons, trois fois par quatre voix. Sur 372 enregistrements de questions, de constats et de bouts de phrase, 145 faisaient partir quelque chose, 8 maintenant. Sur 168 ordres d'ambiance, 128 passent au lieu de
135 : les sept perdus s'entendent « notre soirée film », « dans l'ambiance bonne nuit »… « Mets bonne nuit » s'entend le plus souvent « mais bonne nuit », refusé (8 fois sur 12) : « bonne nuit » ou « lance l'ambiance bonne nuit » passent mieux.

Pour les prises, trente phrases proches (« allume l'humidificateur », « éteins le radiateur », « j'ai allumé le ventilateur », « le ventilateur est en marche », « n'allume pas le ventilateur »), 360 enregistrements neufs, n'ont rien déclenché. Les autres phrases pièges, dites une fois par quatre voix, et 2 033 phrases écrites de vraies
personnes donnent exactement ce que donnait le code d'avant. « Lance le déshumidificateur » s'entend souvent « l'un se déshumidificateur » : « allume » passe mieux. Une première version refusait « mais le ventilateur en marche » (« mets ») et « était le ventilateur » (« éteins ») : sur les mêmes sons, les accepter
a fait passer les bons ordres de 160 à 183 sur 192, sans un mauvais. Les seize phrases de cette ligne ont servi à la mise au point.

Pour les questions sur les prises, une première mesure donnait 166 bonnes réponses sur 192 : « tourne » s'entend « tombe » ou « tourront », « depuis quand » s'entend « depuis tant ». Admis dans ces questions seulement, puis remesuré sur des sons neufs : 181. Les mêmes sons
ont redonné 177 ordres de prises sur 192, sans un mauvais, et 456 enregistrements de 38 phrases proches (« le ventilateur tourne », « pourquoi éteindre le déshumidificateur ? », « est-ce que l'humidificateur est allumé ? ») n'ont rien déclenché. Sur 4 870 phrases écrites et bouts
de phrase de cette mesure, la seule différence avec le code d'avant est une réponse là où il y avait un refus. Les seize phrases de cette ligne ont servi à la mise au point.

Pour l'air d'une pièce, une première mesure donnait 167 bonnes réponses sur 192 : « humidité » s'entend « humilité », « fait-il froid » s'entend « faites-y froid ». Admis dans ces questions seulement, puis remesuré sur des sons neufs : 179. « Fait-il froid dans la chambre ? » et « la chambre est-elle humide ? »
passent moins bien que « est-ce que ». 28 phrases proches (« la salle de bain est humide », « baisse l'humidité du salon », « est-ce que le café est chaud ? »), 112 enregistrements, n'ont rien déclenché. Sur 3 087 phrases écrites et bouts de phrase, la seule différence avec le code
d'avant est une réponse là où il y avait un refus. Les seize phrases de cette ligne ont servi à la mise au point ; les autres lignes n'ont pas été remesurées.

Pour la pièce la plus chaude, froide ou humide, une première mesure donnait 115 bonnes réponses sur 144 : « humide » s'entend « humaine », « quelle est la pièce » « elle est la pièce », « le plus » « du plus ». Admis dans ces questions seulement, puis remesuré sur des sons neufs : 131.
32 phrases proches (« la chambre est la plus froide », « éteins la pièce la plus chaude », « où fait-il le plus chaud en France ? »), 128 enregistrements, n'ont rien déclenché. Sur 3 243 phrases écrites et bouts de phrase, la seule différence avec le code d'avant est une réponse là où il y avait un refus, ou un refus qui ne laisse plus la seconde écoute donner un ordre. Les douze phrases de cette ligne ont
servi à la mise au point ; les autres lignes n'ont pas été remesurées.

Pour la nuit dernière ou aujourd'hui, une première mesure donnait 127 bonnes réponses sur 144 : « cette nuit » s'entend « sept nuit », « combien il a fait » « combien qu'il a fait ». Admis dans ces questions seulement, puis remesuré sur des sons neufs : 134. 10 phrases proches (« il a fait froid cette nuit dans la
chambre », « la nuit dernière, j'ai éteint la chambre »), 80 enregistrements, n'ont rien déclenché. Sur 11 000 phrases écrites et bouts de phrase, la seule différence avec le code d'avant est une réponse, ou un autre refus, là où il y avait un refus. Les douze phrases de cette ligne ont servi à la mise au point ; les autres
lignes n'ont pas été remesurées.

Pour le trop froid, trop chaud ou trop humide d'un moment passé, une première mesure donnait 113 bonnes réponses sur 144 : « hier » s'entend « pierre » ou « lierre », ou se colle au mot d'avant (« humidiaire »), « froid » s'entend « foi ». Admis dans ces questions seulement, puis remesuré sur des sons neufs : 129. « Hier » passe mieux avant la pièce (« combien a-t-il fait hier dans la chambre ? ») qu'après : « la chambre hier » s'entend « la chambrière ».
Dix phrases proches (« il a fait froid cette nuit dans la chambre », « hier, j'ai éteint le salon », « combien a-t-il fait hier soir dans le salon ? »), 160 enregistrements, n'ont rien déclenché. Sur 21 456 phrases écrites et bouts de phrase, la seule différence avec le code d'avant est une réponse, ou un autre refus, là où il y avait un refus.
Les douze phrases de cette ligne ont servi à la mise au point ; les autres lignes n'ont pas été remesurées.

Pour ce qui s'est passé, une première mesure donnait 119 bonnes réponses sur 144 : « qu'est-ce qui » s'entend « et ce qui », « aujourd'hui » « au jour de lui », « en mon absence » « à mon absence ». Admis dans ces questions seulement, puis remesuré sur des sons neufs : 129. « Raconte-moi la journée » est la plus mal
entendue. Huit phrases proches (« il s'est passé quelque chose », « pendant mon absence, arrose les plantes »), 128 enregistrements, n'ont rien déclenché. Sur 11 597 phrases écrites et bouts de phrase, la seule différence avec le code d'avant est une réponse ou un refus plus précis là où il y avait un refus. Les douze phrases
de cette ligne ont servi à la mise au point ; les autres lignes n'ont pas été remesurées.

Pour quelqu'un passé pendant l'absence, une première mesure donnait 129 bonnes réponses sur 144 : « y a-t-il eu quelqu'un » s'entend « y a-t-il quelqu'un », « est passé » « dépassé ». Admis dans ces questions seulement, puis remesuré sur des sons neufs : 135. Huit phrases proches
(« quelqu'un est passé en mon absence », « est-ce que le facteur est passé ? », « en mon absence, éteins le salon »), 32 enregistrements, n'ont rien déclenché. Sur 29 017 phrases écrites et bouts de phrase, la seule différence avec le code d'avant est une réponse, ou un autre refus, là où il y avait un refus.
Les douze phrases de cette ligne ont servi à la mise au point ; les autres lignes n'ont pas été remesurées.

Pour la fenêtre d'une pièce, une première mesure donnait 136 bonnes réponses sur 144 : « est-elle » s'entend « n'est-elle » ou « était-elle », « dis-moi si » « et moi, si ». Admis dans ces questions seulement, puis remesuré sur des sons neufs : 142. Huit phrases proches
(« la fenêtre du salon est ouverte », « ferme la fenêtre de la chambre », « est-ce que la fenêtre de la voiture est ouverte ? »), 32 enregistrements, n'ont rien déclenché.
Parmi 22 731 phrases écrites et bouts de phrase, 223 sont lus par ces nouvelles formes : la seule différence avec le code d'avant y est une réponse, ou un refus plus précis, là où il y avait un refus ; aucune différence sur 1 810 autres, une sur vingt-cinq. Les douze phrases de cette ligne ont servi à la mise au point ;
les autres lignes n'ont pas été remesurées.

Pour quelqu'un en ce moment, 140 bonnes réponses sur 144 à la première écoute, sans aucune mise au point : « est-ce qu'il n'y a personne » est la plus mal entendue (« Hertil n'y a personne »). Huit phrases proches (« il y a quelqu'un dans le salon », « vide le salon », « s'il y a quelqu'un, éteins le salon »), 32 enregistrements, n'ont rien
déclenché. Parmi 23 483 phrases écrites et bouts de phrase, 176 sont lus par ces nouvelles formes : la seule différence avec le code d'avant y est une réponse, ou un autre refus, là où il y avait un refus ; aucune différence sur 2 914 autres, une sur huit. Les autres lignes n'ont pas été remesurées.

Pour les minuteries de prises, douze phrases dites trois fois par quatre voix ; quatre d'entre elles n'avaient jamais été écoutées pendant la mise au point. Une durée mal entendue (« dans mille huit cent trente minutes », « dans une ») n'arrête jamais la prise tout de suite : l'ordre est à redire. Le même jour,
sur des sons neufs : 175 ordres de prises sur 192, 166 minuteries de lampes sur 192, 61 questions sur les prises sur 64, sans un mauvais ordre, et 1 032 enregistrements de phrases proches n'ont rien déclenché. Les autres lignes n'ont pas été remesurées.

Pour allumer une prise pour un temps, dix phrases dites trois fois par quatre voix, sans aucune mise au point : aucune durée fausse, aucun allumage sans son arrêt. « Allume » s'entend parfois « à l'homme » ou « salut », et « trente » « huit cent trente » : à redire. 200 enregistrements de phrases
proches (« allume le ventilateur pendant », « n'allume pas le ventilateur pendant dix minutes »…) n'ont rien déclenché. Redits une fois par quatre voix, 59 ordres de prises sur 64 et 41 minuteries de prises sur 48, sans un mauvais. Les autres lignes n'ont pas été remesurées.

Toutes les lignes du tableau, sauf celles « mesurées à part », viennent de cette même mesure, sur des sons neufs. Les paragraphes suivants racontent les mesures d'avant, ligne par ligne.

Une heure ou un jour de réveil mal entendu se lit dans la réponse (« huit heures » entendu « six heures ») : trois fois sur 192, six à la mesure d'avant, d'où « Confirmer ». Des 62 phrases de réveil de vraies personnes, écrites, 11
proposent quelque chose et 6 demandent ce qui est réglé ; les autres sont refusées (« p. m. », « dans deux heures », réveils de tous les jours, noms d'alarmes).

Une durée de pause mal entendue se lit de même : aucune fois sur 192, une à la mesure d'avant (« une heure et demie » entendu « une heure et deux minutes »). Une première version mettait en pause sans confirmer : sur 176 autres phrases, « huit heures » entendu
« dix heures » avait donné une pause trop longue. « Reprends » s'entend surtout « je prends », refusé. Les seize phrases de cette ligne ont servi à la mise au point.

Le trop chaud a été mesuré à part, hors du tableau : trois questions (« est-ce qu'une pièce est trop chaude ? »…), deux fois par quatre voix de synthèse, donnent 22 bonnes réponses sur 24 et 2 à redire ; trois constats (« il fait trop chaud »…), 24 enregistrements, ne déclenchent rien.

Pour les horaires sautés, « remets bonne nuit ce soir » est la phrase la plus souvent à redire (5 fois sur 12). Une première version laissait passer quatre pièges sur 72, qui lançaient l'ambiance aussitôt : « pas de bonne nuit » entendu « de bonne nuit », « remets bonne nuit » entendu « mais bonne nuit », et deux
« passe une bonne nuit » ; les trois tournures sont maintenant refusées. Les seize phrases de cette ligne ont servi à la mise au point. Les autres lignes, réécoutées ce jour-là sur les mêmes sons, ont donné de 81 à 94 % de bons ordres pour les voix de synthèse, et aucun mauvais.

Pour les alertes, « est-ce que tout va bien ? » a été compris à chaque fois ; « quelles sont les alertes ? » et « est-ce que les lampes répondent ? » sont à redire plus souvent. Les seize phrases de cette ligne ont servi à la mise au point. Les autres
lignes, remesurées ce jour-là, ont donné de 80 à 96 % de bons ordres pour les voix de synthèse, de 94 à 100 % pour les vraies personnes, et toujours aucun mauvais.

Pour le robot et la serrure, la première écoute a donné 129 bonnes réponses sur 144 ; deux confusions acceptées ensuite (« la série répond », « a-t-il bloqué ») en ont ajouté 5 sur les mêmes sons. « Le robot est-il bloqué ? » et les phrases où « serrure » s'entend autrement
(« la CGE est en panne ») restent à redire. Leurs dix phrases pièges, dites trois fois, n'ont rien déclenché. Les 720 autres, redites ce jour-là sur des sons neufs, ont montré deux erreurs plus anciennes : « passe une bonne nuit », dont le début s'est perdu, a lancé « Bonne nuit », et « pas d'aspirateur le
lundi » (entendu « le dit ») a proposé de sauter lundi seulement, à ne pas confirmer. Les autres lignes n'ont pas été remesurées.

Ces chiffres viennent de sons neufs, et bougent de quelques points d'un tirage à l'autre : la ligne des questions a donné 177, 164 puis 169 bonnes réponses. Des sons d'avant ont montré deux mauvais ordres, corrigés depuis et remesurés : « j'ai fermé la porte » (entendu « et fermez la porte ») la verrouillait, « est-ce que la bande est éteinte ? » (entendu
« est-ce que la bande était ») l'éteignait.

Pour l'heure du réveil, « à quelle heure est mon réveil ? » passe mieux que « à quelle heure sonne mon réveil ? » (« sommes on réveille »). Quatre des seize phrases de cette ligne n'avaient jamais été écoutées pendant la mise au point. Les
nouvelles phrases pièges ont montré un mauvais ordre plus ancien : « la bande est éteinte », entendu « la bande était », l'éteignait. Corrigé et remesuré.

Demander ne change plus rien : « est-ce que la porte est verrouillée ? » la verrouillait, « est-ce que le chevet est allumé ? » l'allumait, et « j'ai éteint le chevet » (entendu « j'éteins le chevet »)
l'éteignait. Ces constats sont maintenant dans les phrases pièges.

Aucune minuterie n'a pris une autre
durée que celle dite, ni éteint tout de suite, y compris sur 56 ordres aux durées voisines (six et dix minutes, deux et douze heures : 50 compris, 6 à redire). Quatre des seize phrases de minuterie
n'avaient jamais été écoutées pendant la mise au point : 42 bons ordres sur 48.

Pour lancer le robot, mesuré auparavant, « fais le ménage » et « mets l'aspirateur en marche » passent le mieux (11 fois sur 12), puis « lance l'aspirateur » (10) ; « passe l'aspirateur »,
« démarre l'aspirateur » et « lance le robot » sont à redire plus souvent (7). Quatre des vingt phrases de cette ligne n'avaient jamais été écoutées pendant la mise au point : 46 bons ordres sur 48. Une première version acceptait
« je pars » : 5 « je parle » activaient le mode absence, d'où son refus. Les nouvelles phrases pièges, dites trois fois (396 enregistrements), n'ont ensuite rien déclenché.

Sans la seconde écoute ni les corrections de mots mal entendus, 276 autres enregistrements des mêmes ordres donnaient 37 ordres à redire (13 %) et un mauvais :
« déverrouille la porte », entendu « je verrouille la porte », la verrouillait. La synthèse tire sa prononciation au sort : une seule prise des 92 ordres
donne de 11 à 18 ordres à redire avec le même code, d'où les trois prises. Trois prises neuves
en ont donné 27 au lieu de 15, et le code d'avant refuse les mêmes textes. Refaire la mesure sur des sons neufs : `--neufs`.

| Qui parle (22 personnes, 5 phrases apprises chacune) | Bonne voix refusée | Autre voix acceptée |
|---|---|---|
| phrases de moins de 2,5 s | 0 sur 53 | 2 sur 1 113 (0,2 %) |
| toutes | 0 sur 264 | 23 sur 5 544 (0,4 %) |

- Les phrases de ce tableau ont servi à la mise au point. Sur des personnes jamais écoutées avant (une autre partie du même jeu) : 35 bons ordres
  sur 36, aucun mauvais, et aucun ordre déclenché par 507 phrases sans rapport. Sur 120 ordres de synthèse d'abord inconnus, les ordres à redire
  passent seulement de 20 à 16 : les corrections de mots servent surtout aux phrases déjà rencontrées, la seconde écoute à toutes.
- Reconnaître qui parle, sur des voix jamais écoutées : 3 bonnes voix refusées sur 228 et 0,4 % de voix étrangères acceptées.
- Ces personnes parlent chacune dans leur micro, au calme : dans une pièce, de loin ou avec de la musique, ce sera moins bon. Une voix
  enregistrée ou imitée n'est pas détectée.
- La moitié des phrases de lampes du jeu, même écrites, sont refusées : autre assistant, « il fait sombre », pièce inconnue.

Modèles et voix, téléchargés et jamais dans le dépôt : Kroko ASR français (Banafo, CC BY-SA), 3D-Speaker CAM++ (Apache 2.0), par
sherpa-onnx (Apache 2.0) ; pour la mesure seulement, Speech-MASSIVE (FBK, CC BY-NC-SA 4.0, pas d'usage commercial) et Piper (voix
siwis CC BY 4.0, upmc CC BY-SA 4.0, gilles CC0).

## Une carte simulée de plus

Dans un autre terminal (taper `plafond` puis Entrée appuie sur son interrupteur mural ; `salon`, quelqu'un y entre ou en sort ; `ventilateur`, le bouton de la prise ; `salon 29`, il y fait 29 °C) :

```sh
CARD_KEY=essai npm run demo                    # terminal 1 : l'API avec une clé connue
CARD_KEY=essai CARD_ID=salon npm run carte     # terminal 2 : la carte (API_URL si l'API est ailleurs)
```

## Lancer avec une vraie base

Il faut un MongoDB. Le secret qui signe les jetons de connexion se lit dans la variable d'environnement `TOKEN_SECRET` :

```sh
export TOKEN_SECRET="$(openssl rand -hex 32)"
MOT_DE_PASSE='…' npm run creer-admin -- moi@exemple.test moi   # une seule fois : le premier administrateur
export CARD_KEY="$(openssl rand -hex 32)"                       # à donner aussi aux cartes
npm start                                                      # npm run dev : relance à chaque modification
```

Changer de secret déconnecte tous les utilisateurs.

| Variable | Par défaut | Rôle |
|---|---|---|
| `TOKEN_SECRET` | aucune, obligatoire | signe les jetons |
| `MAISON_CONNEXION_AUTO` | aucune : mot de passe obligatoire | `1` : connexion automatique, voir plus bas |
| `CARD_KEY` | aucune : cartes refusées (`503`) | clé que les cartes présentent |
| `MONGO_URL` | `mongodb://127.0.0.1:27017/api` | base de données |
| `TIME_ZONE` | `Europe/Paris` | fuseau de la maison, pour les règles, les horaires, les réveils et la présence simulée |
| `POSITION` | aucune : rien ne suit le soleil | latitude et longitude de la maison, comme `48.85,2.35` ; latitude de -65 à 65 |
| `ROBOT` | `simule` | robot aspirateur à piloter ; seul le robot simulé existe pour l'instant |
| `VOIX_MODELES` | `API/modeles` | dossier des modèles de la commande vocale |
| `PORT` | `7000` | port de l'API |
| `HOST` | toutes les interfaces (`127.0.0.1` en démo) | adresse d'écoute |

### Connexion automatique

Avec `MAISON_CONNEXION_AUTO=1`, le back-office n'affiche jamais l'écran de connexion : l'API lui donne un jeton du plus ancien
administrateur. **Quiconque joint l'API commande alors la maison** : à réserver à une adresse déjà protégée (réseau privé,
proxy qui vérifie l'identité), en HTTPS. Aucun autre site ouvert dans le navigateur ne peut lire ce jeton. Retirer la variable et
relancer l'API rend le mot de passe obligatoire aussitôt, même pour les jetons déjà donnés.

Pour essayer : `MAISON_CONNEXION_AUTO=1 npm run demo`.

## Tester

```sh
npm test
```

Les tests lancent leur propre MongoDB en mémoire et n'ont pas besoin des modèles de la commande vocale.

```sh
npm run semaine
```

fait vivre à la maison dix semaines entières en accéléré, une minute chacune environ : quelqu'un va et vient, appuie, règle, part en voyage, pendant que l'API
redémarre et que les cartes se débranchent, souvent au pire moment. Un arbitre relève tout ce qui se contredit (lampe allumée ou éteinte sans
raison, horaire parti deux fois, lampe oubliée au retour de sa carte, réveil manqué, intensité pas rendue…), et compare sans cesse `GET /prevu` à ce qui arrive : rien d'oublié, rien de trop, chaque chose à la minute annoncée, ou dite en retard. Les pièces y prennent froid ou chaud, une fenêtre y reste ouverte,
l'humidité y monte, la serrure se tait et le robot se bloque : chaque alerte doit prévenir à temps, une seule fois, jamais à tort, et finir au retour, redémarrages compris ; chaque fenêtre refermée doit être sur la courbe de sa pièce, de la chute à la remontée. Trois prises et leurs règles y vivent aussi : jamais allumées
sans raison, jamais laissées allumées, éteintes au départ, laissées à qui y a touché, et dites oubliées à l'heure, une seule fois. Une semaine se rejoue par sa graine : `npm run semaine -- 1 107`.
`npm test` n'en vit que deux jours.
