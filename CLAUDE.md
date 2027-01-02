# HomeMadeDomotiks

> **Ce fichier tient en 15 000 caractères environ** : chaque session le lit en commençant. Le détail nouveau va dans le fichier de `docs/`
> qui parle du même sujet (sommaire ci-dessous), ou dans un nouveau, ajouté au sommaire. N'entre ici qu'une commande, un piège qui vaut partout ou
> une ligne de la carte. `API/test/claude-md.test.js` refuse au-delà de 16 000.

Domotique maison, l'application « Maison » : une API (`API/`, Node 26, Express 5, Mongoose 9) et un back-office (`BO/`, Angular 22) ;
leurs essais communs dans un vrai navigateur (`E2E/`, Playwright).
Dépôt public : aucun secret, aucune donnée personnelle ; comptes d'exemple en `@exemple.test`. Commits en français.

Vrai matériel : rien n'est branché. `MATERIEL.md` dit quoi brancher d'abord (bande LED sur une ESP32, liste de commande avec prix), comment une carte joint l'API (HTTPS, une
porte publique limitée à `POST /card/sync`) et ce qui est sûr ou non pour le robot. Ne pas élargir cette porte : la connexion automatique est derrière.

## Sommaire : lire le fichier de son travail avant de toucher au code

| Travail sur… | Lire |
|---|---|
| routes, démarrage, connexion, jetons, comptes, refus | `docs/api-connexion.md` |
| lampes, prises et leurs règles, minuteries, échange avec la carte | `docs/api-lampes-prises.md`, `API/PROTOCOLE-CARTE.md` |
| capteurs, historique, alertes, carte ou robot muet, prises oubliées, passages | `docs/api-capteurs-alertes.md` |
| ambiances, règles, absence, pauses, soleil, horaires, réveils, « D'ici demain soir » | `docs/api-automatismes.md` |
| journal, robot aspirateur | `docs/api-journal-robot.md` |
| porte, serrure, téléphone qui confirme | `docs/api-porte.md` |
| fichier de réglages, **et tout réglage nouveau d'un modèle** | `docs/api-reglages.md` |
| voix : ordres, grammaire, confirmations, mesure, modèles | `docs/voix-ordres.md` |
| voix : questions posées à la maison et réponses | `docs/voix-questions.md` |
| `outils/`, ce qui fait relancer un test ou non | `docs/tests.md` |
| essais de l'API (quel fichier, quels outils d'essai) | `docs/api-essais.md` |
| semaine en accéléré, **et toute chose nouvelle que la maison fait seule** | `docs/api-semaine.md` |
| back-office : charte, onglets, connexion, réouverture | `docs/back-office.md` |
| back-office : une page, les alertes, la voix et le micro à l'écran | `docs/back-office-pages.md` |
| essais dans un navigateur, Firefox, WebKit | `docs/essais-navigateur.md` |

Ce que l'application fait, pour qui s'en sert : `API/README.md`, `BO/README.md`, `E2E/README.md`. Celui de l'API est très long : y chercher, ne pas le lire en entier.

## Lancer et tester
- API : `cd API && npm ci && npm run demo` (port 7000, MongoDB en mémoire, `admin@exemple.test` et `membre@exemple.test`, mot de passe `demo`,
  une maison simulée complète). Depuis l'extérieur d'un conteneur : `HOST=0.0.0.0`. Sans mot de passe : `MAISON_CONNEXION_AUTO=1 npm run demo`.
- **Avant de livrer : `node outils/tester.js`**, à la racine. Il ne lance que les tests touchés (API, back-office, navigateur), tous si du code commun
  change, et construit le back-office s'il a changé. `--liste` : lesquels et pourquoi ; `--tout` : tout, au moindre doute ; `--workers=2` : machine chargée.
- API, tous les essais : `npm test` (`node:test`, 1 à 5 min ; le premier lancement télécharge MongoDB). Un seul fichier : `node --test test/lumos.test.js`.
- Semaine en accéléré : `npm run semaine -- [nombre] [graine]`, après tout changement des règles, horaires, réveils, minuteries ou de l'absence.
- Back-office : l'API de démo d'un côté, `cd BO && npm ci && npm start` de l'autre (`http://localhost:4200` ; `-- --host 0.0.0.0` hors conteneur).
  `npm test` (Vitest, environ 10 s), `npm run build`.
- Bout en bout, tous les essais : `cd E2E && npm test` (2 min et plus) ; `npm run essais` sans reconstruire (`BO/` inchangé).
  Firefox et WebKit (`NAVIGATEUR=firefox,webkit npm test`) : après une montée de version d'Angular ou de Material, ou un changement du micro, du
  téléphone, d'un formulaire ou de la charte. Machine chargée : `npm test -- --workers=2`.
- Voix : `npm run voix:mesurer -- <parties>` (`--liste`), 1 Go, jamais deux à la fois.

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

## Carte de l'architecture

**API** (`API/`) : `server.js` (MongoDB puis écoute) ; `src/app.js` (Express seul, celui des tests) ;
`src/routes` → `src/helpers/user.middleware.js` (`loggedIn`, `adminOnly`) → `src/controllers` → `src/models`.
- `src/horloge.js` : ce qui se relit au démarrage (`load`) et ce qui tourne chaque seconde (`RUNS`), partagé par `server.js` et la semaine simulée.
- La carte appelle l'API (`POST /card/sync`, chaque seconde), jamais l'inverse : ordres déposés, confirmés quand la carte annonce l'état voulu.
- `src/models/<nom>.model.js`, la logique est là :
  - matériel : `lumos` et `prise` (en mémoire, la carte fait foi), `air` (règles des prises), `minuterie`, `robot`, `porte` ;
  - capteurs : `capteur`, `marche`, `fenetre`, `chute.js`, et ce qui prévient : `alerte`, `carte`, `appareil`, `oubli`, `passage` ;
  - ce que la maison fait seule : `ambiance`, `regle`, `absence`, `pause`, `horaire`, `rattrapage.js`, `reveil`, `prevu` ;
  - le reste : `user`, `voix`, `journal`, `reglages`.
- `src/voix/` : texte entendu → ordre ou réponse, sans modèle de langage (`comprendre.js`, `entendre.js`) ; `ecoute.js` porte les modèles, hors dépôt.
- `src/robots/`, `src/serrures/` : les appareils simulés ; `src/helpers/` : `clock`, `soleil`, `passkey`, `fail`.
- `scripts/` : `demo`, `carte-simulee`, `semaine`, `mesurer-voix`, `creer-admin`. `test/` : un fichier par sujet.

**Back-office** (`BO/src/app/`) : `app.routes.ts` (pages sous `Core/menu/`, derrière `authGuard`) → `Core/<page>/` ; `Services/` (appels à l'API),
`Models/` (majuscule), `api.ts`, `auth.interceptor.ts` ; charte commune `src/styles.scss`.

**Tri des tests** (`outils/`) : `tester.js` (la commande), `touches.js` (quoi relancer), `morceaux.js` (fonctions d'un fichier), `traces.js` (code exécuté).

**Essais de bout en bout** (`E2E/`) : `essais/*.spec.js` ; `essai.js` (une maison neuve par essai) ; `maison.js` lance la démo de l'API.

## Pièges qui valent partout (le pourquoi et le reste sont dans `docs/`)

Sécurité. La connexion automatique est allumée en service : **quiconque joint l'API est administrateur**.
- Toute route est réservée (`loggedIn`, puis `adminOnly`), sauf `/login`, `/login/auto` et `/card/sync`. Nouvelle route d'administrateur : ses cas dans `refus()` (`test/connexion.test.js`).
- `/login/auto` ne répond jamais à un autre site (pas de CORS, `Sec-Fetch-Site`). L'API ne crée que des comptes simples ; ne pas assouplir les règles des comptes.
- Ouvrir la porte : voix d'un administrateur **et** signature de son téléphone ; aucune route, ambiance ni réglage qui saute une étape. Aucune ambiance n'allume une prise. Jamais de chauffage sur une prise.
- De la voix, des empreintes seulement : ni son ni texte dit en base ou au journal. La position de la maison ne sort dans aucune réponse.
- 401 = pas de connexion valable (le back-office déconnecte) ; 403 = connecté sans le droit.

API.
- Express 5 : une fonction `async` qui lève arrive seule au gestionnaire d'erreurs. Mongoose 9 : des promesses, plus de callbacks. Refus prévu : `helpers/fail.js`, en français.
- Toute heure affichée ou comparée passe par `helpers/clock.js`, jamais `getHours()`.
- Ce qui n'est pas en base est perdu au redémarrage. Après un démarrage, rien d'automatique avant que les cartes soient revenues.
- Une base en panne ne doit faire échouer aucun échange de carte.
- Une chose automatique n'appelle pas `Lumos.order` pour une carte hors ligne : ce serait pris pour un geste. Les prises sont à part des lampes, exprès.
- Une chose nouvelle qui se fait seule : `horloge.js`, sa ligne au journal, `findUntil` et `prevu` si son heure est connue, sa raison dans la semaine.
- Un réglage de plus dans un modèle : l'ajouter à `fields` de `reglages.model.js`, sinon il se perd en silence.
- Changer l'échange avec la carte : `PROTOCOLE-CARTE.md`, le modèle, `scripts/carte-simulee.js` et leurs tests ensemble.

Voix.
- Chaque mot doit avoir une place, sinon refus. Une façon de dire de plus : la phrase normale qui lui ressemble dans les refus de `test/voix.test.js` et dans `TRAPS`, puis mesurer.
- Au moindre doute, proposer et attendre « Confirmer », ne pas agir.

Essais.
- Les données de `API/scripts/demo.js` servent aux essais de bout en bout : les changer ensemble.
- Bout en bout : importer `essai.js`, pas `@playwright/test` ; l'adresse est `localhost`, pas `127.0.0.1` (WebAuthn) ; l'heure y est fixée à 14 h.
- Back-office : les alertes, le retour d'absence et la voix lue sont muets par `src/testing/providers.ts` ; un test qui passe par `/login` répond d'abord à `api/v1/user/login/auto`.
- Semaine : un nouvel ajout a son tirage à part, sans tirer dans celui d'un autre (les graines changeraient de sens). Un signalement peut venir de l'arbitre : lire la trace avant de corriger la maison.

Back-office.
- Pas de zone.js : tout état modifié après une réponse de l'API est un `signal`, sinon la page ne se redessine pas.
- Aucun lien absolu (l'application vit aussi sous un sous-chemin), aucun fichier pris sur Internet, aucune couleur en dur.
- Vérifier une page en 320, 390, 760 et 1280 px, en clair et en sombre. Cinq onglets au plus.
