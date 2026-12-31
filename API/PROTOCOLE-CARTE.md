# Protocole entre l'API et une carte (version 1)

Une carte Wi-Fi (la première sera une ESP32, voir [MATERIEL.md](../MATERIEL.md)) pilote des lampes et des prises, lit des capteurs, ou tout à la fois.
**C'est toujours elle qui appelle l'API**, en HTTP et en JSON : elle n'a besoin ni d'adresse fixe ni de port ouvert, et l'API peut être
ailleurs que dans la maison.

La carte fait foi : l'API montre l'état qu'elle annonce, et ne fait que lui transmettre des ordres.

## L'échange

Il n'y en a qu'un. La carte donne l'état réel de toutes ses lampes et prises et les mesures de ses capteurs, l'API répond avec les ordres en attente.

```http
POST /api/v1/card/sync
Content-Type: application/json
X-Card-Key: <la clé CARD_KEY de l'API>

{
  "protocol": 1,
  "card": "salon",
  "lamps": [
    { "id": "plafond", "name": "Plafonnier", "room": "Salon", "isActive": false },
    { "id": "chevet", "name": "Lampe de chevet", "room": "Chambre", "isActive": true },
    { "id": "bande", "name": "Bande LED", "room": "Salon", "isActive": true, "color": "#ffb066", "brightness": 60 }
  ],
  "plugs": [
    { "id": "ventilateur", "name": "Ventilateur", "room": "Salon", "kind": "fan", "isActive": false }
  ],
  "sensors": [
    { "id": "salon", "room": "Salon", "presence": true, "temperature": 20.4, "humidity": 45 }
  ]
}
```

```json
{
  "orders": [{ "id": "plafond", "isActive": true }, { "id": "bande", "color": "#0040ff", "brightness": 25 }],
  "plugOrders": [{ "id": "ventilateur", "isActive": true }],
  "plugStops": [{ "id": "ventilateur", "inMs": 1810000 }],
  "nextSyncMs": 1000
}
```

| Champ | Règle |
|---|---|
| `protocol` | `1` |
| `card` | nom de la carte, unique dans la maison : 1 à 32 caractères parmi `a-z`, `0-9` et `-` |
| `lamps` | toutes les lampes de la carte, 16 au plus, `[]` si elle n'en a pas ; une lampe absente du message disparaît de l'API |
| `lamps[].id` | unique sur la carte, mêmes caractères que `card` |
| `lamps[].name` | nom montré aux personnes, 1 à 40 caractères, en UTF-8 |
| `lamps[].room` | facultatif : pièce de la lampe, 1 à 40 caractères, en UTF-8. Les lampes d'une même pièce, même sur deux cartes, se commandent ensemble : écrire son nom partout pareil |
| `lamps[].isActive` | état réel : `true` allumée, `false` éteinte |
| `lamps[].color` | seulement si la couleur se règle : `#rrggbb`, en minuscules |
| `lamps[].brightness` | seulement si l'intensité se règle : entier de 1 à 100, en % ; éteindre, c'est `isActive` |
| `plugs` | facultatif : toutes les prises commandées de la carte, 16 au plus ; une prise absente du message disparaît de l'API |
| `plugs[].id`, `name`, `room` | comme pour une lampe ; `id` unique parmi les prises de la carte |
| `plugs[].kind` | ce qui y est branché : `fan` (ventilateur) ou `dehumidifier` (déshumidificateur). Tout autre mot est refusé : **jamais un chauffage**, qui peut mettre le feu s'il s'allume sans personne |
| `plugs[].isActive` | état réel : `true` allumée, `false` éteinte |
| `sensors` | facultatif : tous les capteurs de la carte, 16 au plus ; un capteur absent du message disparaît de la liste |
| `sensors[].id` | unique parmi les capteurs de la carte, mêmes caractères que `card` |
| `sensors[].room` | pièce montrée aux personnes, 1 à 40 caractères, en UTF-8 |
| `sensors[].presence` | `true` si quelqu'un est détecté, sinon `false` |
| `sensors[].temperature` | en °C, de -40 à 85 ; arrondie au dixième par l'API |
| `sensors[].humidity` | humidité de l'air en %, de 0 à 100 ; arrondie au dixième par l'API |
| `orders` | lampes à changer ; vide le plus souvent. Chaque ordre donne `id` et seulement les réglages à changer |
| `plugOrders` | prises à changer, avec leur `id` et `isActive` ; absent si la carte n'a pas annoncé de prise |
| `plugStops` | prises à couper sans attendre l'API si elle ne répond plus : dans `inMs` millisecondes à partir de cette réponse. La liste entière à chaque réponse ; absent si la carte n'a pas annoncé de prise |
| `nextSyncMs` | délai avant le prochain échange, en millisecondes ; `0` si un ordre attend déjà, par exemple d'une règle automatique |

## Ce que fait la carte

1. Envoyer l'état réel de ses lampes, de ses prises et ses dernières mesures, dès le démarrage. Un capteur donne au moins une mesure ; il
   ne cite pas celles qu'il n'a pas, et donne `null` pour celle qu'il n'arrive pas à lire. Un capteur lent (un DHT22 se
   lit toutes les 2 s) répète sa dernière valeur entre deux lectures.
2. Appliquer chaque ordre reçu. Un ordre donne l'état voulu, pas une bascule : le recevoir deux fois ne change rien.
   Un réglage absent de l'ordre ne change pas : une couleur ou une intensité n'allume pas une lampe éteinte, qui la garde
   pour son prochain allumage.
3. Si elle a changé une lampe ou une prise, refaire un échange tout de suite : c'est la confirmation. Sinon, attendre `nextSyncMs`.
4. Sans réponse au bout de 3 s, ou sur une réponse autre que `200`, garder ses lampes comme elles sont et réessayer 5 s après.

La couleur et l'intensité annoncées sont les valeurs reçues, exactes, même si le matériel les arrondit : c'est à elles que
l'API reconnaît un ordre exécuté.

Une prise suit les mêmes règles qu'une lampe. Au démarrage de la carte, son relais est ouvert (appareil arrêté) : l'API relance ce qu'une règle avait lancé.

**Une prise allumée pour un temps s'arrête même sans l'API.** À chaque réponse, la carte remplace la liste qu'elle retenait par `plugStops`, et compte avec sa propre horloge
(le temps écoulé, pas l'heure). Sans réponse, elle garde la dernière. Le compte fini, elle coupe la prise si elle tourne, une fois, et l'annonce au prochain échange réussi. Une prise
coupée entre-temps au bouton n'est plus à couper : rallumée ensuite, elle le reste. L'API éteint elle-même à l'heure dite ; ce compte finit dix secondes après, et ne sert que si elle n'a pas pu.
Une minuterie annulée ou allongée pendant que la carte est muette ne lui parvient pas : elle coupe à l'heure qu'elle connaît. Sur une vraie carte, l'activer avec un chien de garde
matériel : un programme bloqué redémarre, relais ouvert.

Un interrupteur mural change la lampe directement ; l'API l'apprend à l'échange suivant et ne revient pas dessus.

## Ce que fait l'API

- Elle répète un ordre à chaque échange jusqu'à ce que la carte annonce l'état voulu. Le dernier ordre donné remplace le
  précédent, réglage par réglage : une couleur n'annule pas une intensité en attente.
- Un ordre non confirmé au bout de 5 s est oublié : une lampe ne s'allume pas seule au retour d'une carte.
- Une carte muette depuis 5 s est hors ligne : ses lampes restent listées, les nouveaux ordres sont refusés.
- Elle ne garde pas les lampes en base : après un redémarrage, elles reviennent au premier échange de chaque carte.
- Elle garde les mesures 8 jours, un point toutes les 5 minutes : la moyenne de la température et de l'humidité, et si
  quelqu'un est passé. Un message refusé ne change ni les lampes ni les capteurs.

| Réponse | Cause | Remède |
|---|---|---|
| `400` | message mal formé ; `message` dit quel champ | corriger le programme de la carte |
| `401` | clé absente ou fausse | corriger la clé dans la carte |
| `409` | déjà 32 cartes connues | redémarrer l'API pour oublier les anciennes |
| `503` | l'API n'a pas de `CARD_KEY` | la définir au lancement de l'API |

## Limites

- La clé est la même pour toutes les cartes et circule en clair en HTTP : à garder sur le réseau de la maison, ou passer
  par du HTTPS si l'API est dehors. Le montage retenu et essayé est dans [MATERIEL.md](../MATERIEL.md).
- Deux cartes du même nom s'écrasent l'une l'autre.

## Essayer sans carte

`npm run demo` démarre l'API avec une carte simulée ; `npm run carte` en lance une seule (voir [README.md](README.md)).
La carte simulée, `scripts/carte-simulee.js`, sert de modèle au programme d'une vraie.
