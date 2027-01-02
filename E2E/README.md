# Essais de bout en bout

Un vrai navigateur (Chromium, ou Firefox et WebKit, le moteur de Safari, pilotés par Playwright) se sert de « Maison » comme une personne, en largeur téléphone (390 px) puis ordinateur (1280 px) : allumer une lampe, lancer une ambiance, la laisser partir seule à l'heure réglée, la sauter un soir, suivre le coucher du soleil, se réveiller en lumière, partir en mode absence, être prévenu si quelqu'un passe pendant ce temps, être prévenu d'une fenêtre restée ouverte, la retrouver sur la courbe de température de la chute à la remontée, lire au retour ce qui s'est passé, ouvrir la porte, la verrouiller par une ambiance, parler à la maison depuis plusieurs pages, allumer toute une pièce en y entrant, lire le journal, être prévenu d'une pièce trop chaude ou trop humide, d'une carte débranchée, d'un robot bloqué ou d'une serrure muette, créer puis supprimer un compte, changer son mot de passe, enregistrer les réglages dans un fichier puis les remettre. Il faut Node 26 ou plus.

## Lancer

```sh
cd E2E && npm test
```

Cette commande installe ce qui manque (paquets de l'API, du back-office et des essais, Chromium), construit le back-office et lance les essais : deux minutes environ, quelques-unes la première fois. Sous Linux, si des bibliothèques manquent à Chromium : `npx playwright install-deps chromium` (en administrateur).

```sh
npm test -- porte                       # un seul fichier
npm test -- --project=téléphone         # une seule largeur
npm run essais                          # sans reconstruire le back-office
```

Seulement ce que les changements touchent, API, back-office et navigateur compris : `node outils/tester.js`, à la racine du dépôt ([`docs/tests.md`](../docs/tests.md)).

Dans Firefox et dans WebKit, l'un après l'autre, avec les mêmes essais :

```sh
NAVIGATEUR=firefox,webkit npm test
```

Sous Linux, il leur manque souvent des bibliothèques : `npx playwright install --with-deps firefox webkit` (en administrateur), ou `sh installer-navigateurs.sh` là où rien ne s'installe dans le système (un conteneur Debian ou Ubuntu), après `npm ci`.

Après un échec, `resultats/echecs` garde une capture d'écran et le film des gestes (`npx playwright show-trace …`, la commande exacte est affichée).

## Ce qui est vrai, ce qui est simulé

Chaque essai a sa propre maison, jetable : l'API de démo avec sa base et sa carte simulée, et le back-office construit, à la même adresse. Il y est toujours 14 h passées : personne au salon, donc aucune lampe qui s'allume seule. Le soleil s'y couche vers 18 h.

Le micro et le téléphone sont simulés, et l'écoute aussi : l'enregistrement part bien du navigateur à l'API, mais les mots et la voix reconnus sont donnés par l'essai. Trois essais apprennent la voix au micro, phrase par phrase ; les autres la reçoivent déjà apprise, par la même route de l'API, pour gagner dix secondes chacun. Les vrais modèles se mesurent à part (`npm run voix:mesurer`, dans `API`). La voix qui lit les réponses est simulée aussi : l'essai note ce qu'elle dirait.

Ce que Firefox et WebKit ne montrent pas ici :

- WebKit sous Linux n'a ni micro ni `MediaRecorder` : l'essai lui en prête un, qui donne une note tenue. Que Safari enregistre la voix se vérifie sur un vrai iPhone ou un vrai Mac. Firefox, lui, enregistre pour de vrai.
- Le téléphone qui confirme l'ouverture y est prêté par Playwright, avec de vraies signatures ; celui de Chromium est le sien.
- « Téléphone » veut dire largeur et doigt, pas le clavier à l'écran ni les menus d'un iPhone.
