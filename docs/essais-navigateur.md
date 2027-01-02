# Essais de bout en bout dans un navigateur

Chemins relatifs à `E2E/`. Sommaire : [CLAUDE.md](../CLAUDE.md).

- Lancer ce qui est touché : `node outils/tester.js e2e` à la racine ([tests.md](tests.md)).
- Tout lancer : `cd E2E && npm test` (`lancer.js` : installe ce qui manque, construit le back-office, lance tout ; environ 2 min, dont l'attente de la minute suivante par `horaires.spec.js`).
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
