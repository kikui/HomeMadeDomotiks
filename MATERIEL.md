# Premier matériel à brancher

Choix du 29/12/2026. Rien n'est encore acheté ni branché : tout est simulé. L'ordre va du plus simple au plus incertain.

| Rang | Matériel | Pourquoi à cette place |
|---|---|---|
| **1** | **Une bande LED de 1 m, pilotée par une carte ESP32** | l'API, la page Lumos, les ambiances et la voix savent déjà s'en servir (couleur, intensité) ; tout est en 5 V, rien à toucher au 230 V |
| 2 | Des capteurs de présence, température et humidité, sur la même carte | l'échange est le même ; ils donnent leur utilité aux règles automatiques |
| 3 | Le robot Dreame D10 Plus Gen 2 | ce n'est pas une carte : il faut écrire un pont, qui dépend du fabricant (voir plus bas) |

Pas maintenant : un plafonnier ou un interrupteur mural (230 V), une vraie serrure.

## 1. La bande LED

| Pièce | Choix | Raison |
|---|---|---|
| Carte | ESP32 classique (« D1 mini » ou « DevKit »), pas ESP8266, ni C3, S2 ou S3 | [WLED](https://kno.wled.ge/basics/compatible-controllers/) déconseille l'ESP8266 pour une nouvelle installation et juge les trois autres expérimentaux. HTTPS demande aussi [40 à 50 Ko de mémoire libre](https://docs.espressif.com/projects/esp-faq/en/latest/software-framework/protocols/esp-tls.html) à chaque connexion |
| Bande | WS2812B, **5 V**, 30 LED par mètre, 1 m | une seule alimentation pour la carte et la bande |
| Alimentation | 5 V, 3 A, bloc fermé du commerce | environ 60 mA par LED en blanc à fond, soit 1,8 A pour 30, plus la carte |
| Fusible | 2,5 A, sur le + et près de l'alimentation | juste au-dessus du courant prévu, sous les 3 A de l'alimentation ([câblage selon WLED](https://kno.wled.ge/advanced/wiring/)) |
| Adaptateur de niveau | SN74AHCT125, **seulement si la bande scintille** | la carte parle en 3,3 V, la bande attend du 5 V : elle peut [scintiller](https://kno.wled.ge/basics/compatible-controllers/). Essayer d'abord sans, avec un fil de données de quelques centimètres |

### La commande

Tout chez un seul marchand, Gotronic. Prix TTC et stocks lus sur ses pages le 29/12/2026 ; à relire avant de payer.

| Article | Code | Prix | En stock |
|---|---|---|---|
| [Carte ESP32-WROOM-32 GT0162](https://www.gotronic.fr/art-carte-esp32-wroom-32-gt0162-37937.htm), broches mâles, micro-USB | 38527 | 13,90 € | 70 |
| [Ruban WS2812B 5 V, 1 m, 30 LED](https://www.gotronic.fr/art-ruban-neopixel-rgb-1m-30-leds-ada1376-22878.htm) | 03880 | 22,80 € | 12 |
| [Alimentation 5 V 3 A](https://www.gotronic.fr/art-adaptateur-mv532n-34798.htm), protégée contre les courts-circuits | 14667 | 13,35 € | 28 |
| [Prise d'alimentation vers bornier](https://www.gotronic.fr/art-adaptateur-pcm10f-17984.htm), 4 A | 48214 | 1,80 € | 250+ |
| [Porte-fusible 5 x 20 mm](https://www.gotronic.fr/art-porte-fusible-pf2-5543.htm) et 2 [fusibles rapides 2,5 A](https://www.gotronic.fr/art-fusible-rapide-2-5-a-198.htm) | 09401, 09315 | 1,25 € | 136, 174 |
| [10 résistances de 330 Ω](https://www.gotronic.fr/art-10-resistances-1-4w-330-8486-2570.htm) : une seule sert, sur le fil de données, près de la bande | 04030 | 0,20 € | 500+ |

**Total : 53,30 €**, plus 2,90 à 7,90 € de livraison. À avoir déjà : un câble micro-USB qui transmet les données, du fil, un fer à souder (la bande et le
porte-fusible se soudent). Le 74HCT125, qui ferait office d'adaptateur, est épuisé chez ce marchand : c'est l'autre raison de ne pas l'attendre.

**Écarté : un contrôleur tout fait**, le Gledopto GL-C-309WL (ESP32, 5 à 24 V, bornes sans soudure, environ 14 €). Il évite presque toute la soudure, mais
le texte de [sa notice](https://www.superlightingled.com/PDF/SPEC/GL-C-309WL+GL-C-310WL.pdf) ne mentionne ni prise USB ni autre moyen d'y charger notre programme, et déconseille de l'ouvrir. Il redevient le bon
choix si l'on accepte de garder WLED dedans, ce que notre liaison ne permet pas (voir « Programme »).

### Le montage

Les masses de l'alimentation, de la carte et de la bande se relient ensemble. Ne pas alimenter la bande par la carte.
Ne pas brancher l'USB en même temps que l'alimentation 5 V : pour charger un programme, débrancher celle-ci.

**Programme** : le nôtre, qui suit [PROTOCOLE-CARTE.md](API/PROTOCOLE-CARTE.md) comme `API/scripts/carte-simulee.js`. Pas WLED : il attend
qu'on l'appelle dans la maison, alors que l'API est dehors et que c'est la carte qui doit appeler. WLED reste utile pour vérifier le
câblage avant de charger le nôtre.

**Réussi quand** : la bande s'allume, change de couleur et d'intensité depuis la page Lumos en moins de deux secondes, « Soirée film » la
règle, et elle revient seule en ligne après une coupure du Wi-Fi ou du courant.

## Comment une carte joint l'API

L'API est sur un serveur hors de la maison, dans un réseau privé où une carte ne peut pas entrer. Choix : **HTTPS, par une porte publique
qui ne laisse passer que l'échange des cartes.**

| Solution | Pour | Contre |
|---|---|---|
| **Porte publique, une seule route** (retenue) | rien à acheter ni à entretenir dans la maison | une adresse visible d'Internet |
| Relais à la maison (petit ordinateur dans le réseau privé) | rien de public | une machine à acheter et à tenir à jour ; en panne, toute la maison est hors ligne. Il ne devrait lui aussi relayer que cette route |
| Réseau privé sur la carte elle-même | rien de public, aucune machine | pas de client officiel pour ces cartes |

La porte refuse tout le reste **avant** l'API : c'est indispensable, car avec `MAISON_CONNEXION_AUTO=1` quiconque joint `/user/login/auto`
devient administrateur. La configuration Caddy essayée :

```caddyfile
cartes.exemple.test {
	@carte {
		method POST
		path /api/v1/card/sync
		header X-Card-Key {$CARD_KEY}
	}
	handle @carte {
		request_body {
			max_size 100KB
		}
		reverse_proxy 127.0.0.1:7000
	}
	handle {
		respond 404
	}
}
```

Essayé le 29/12/2026 devant l'API de démonstration, avec un certificat local et `curl` à la place d'une carte :

- bonne clé : `200` ; un ordre donné dans l'API arrive à la carte, et sa confirmation revient ;
- mauvaise clé, clé absente, `GET`, connexion, connexion automatique, liste des lampes, chemins détournés (`..`, `%2e%2e`) : `404` ;
- 20 échanges d'affilée, un par seconde : une seule connexion HTTPS. Environ 900 octets chacun, soit 80 Mo par jour et par carte.

Pas essayé : une vraie carte, et la durée de sa première connexion.

Ce que cela demande à la carte :

- garder la connexion ouverte d'un échange à l'autre, sinon chaque seconde coûte une négociation HTTPS ;
- vérifier le certificat (jamais `setInsecure()`), avec plusieurs autorités racines, et se mettre à l'heure avant ;
- garder le Wi-Fi et la clé hors du dépôt, dans un fichier ignoré par git.

Qui vole la clé (elle est dans la carte) peut se faire passer pour une carte : fausses mesures, et donc une règle déclenchée à tort. Il ne peut
ni se connecter à l'application ni ouvrir la porte de la maison. En changer :
nouvelle `CARD_KEY` au lancement de l'API et dans la porte, puis dans chaque carte.

## 3. Le robot : ce qui est sûr, ce qui ne l'est pas

- Le [module Dreame pour Home Assistant](https://dv.tasshack.com/guide/more/supported-devices) liste maintenant le D10 Plus Gen 2, sous le code
  `dreame.vacuum.r2423`. En février 2025, il fallait encore [la version bêta](https://github.com/Tasshack/dreame-vacuum/issues/859).
- Avant tout code : lire le code exact du modèle dans l'application du robot. `r2423a` est un autre appareil, `r2205` le modèle d'avant.
- Pas confirmé : que les ordres puissent rester dans la maison. Prévoir qu'ils passent par le compte du fabricant, donc par Internet.
- Côté API, la place est prête : une classe et une ligne dans `API/src/robots/`.
