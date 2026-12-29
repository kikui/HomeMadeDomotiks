# HomeMadeDomotiks

Domotique maison : une API (`API/`, Node 26, Express 5, Mongoose 9) et un back-office (`BO/`, Angular 22).
Dépôt public : aucun secret, aucune donnée personnelle ; comptes d'exemple en `@exemple.test`. Commits en français.

## API
- Essayer : `cd API && npm ci && npm run demo` (MongoDB en mémoire, comptes `admin@exemple.test` et `membre@exemple.test`,
  mot de passe `demo`, port 7000, une carte simulée `demo` avec les lampes `plafond` et `chevet` et la bande LED `bande`). Pour y accéder depuis l'extérieur d'un conteneur : `HOST=0.0.0.0`.
- Tester : `npm test` (`node:test`, environ 10 s ; le premier lancement télécharge MongoDB dans `node_modules/.cache`).
- `server.js` : connexion à MongoDB puis écoute ; `src/app.js` : l'application Express seule, celle que les tests utilisent.
  `src/routes` → `src/helpers/user.middleware.js` (`loggedIn`, `adminOnly`) → `src/controllers` → `src/models`.
- Toute route est réservée (`loggedIn`, puis `adminOnly` s'il le faut), sauf `/login` et `/card/sync` (clé des cartes, `cardOnly`). Une nouvelle route d'administrateur se
  teste avec les cas de `refus()` dans `test/connexion.test.js`.
- Refus : 401 = pas de connexion valable (le back-office renvoie alors à la connexion), 403 = connecté sans le droit. Ne
  jamais répondre 401 à un compte bien connecté : il serait déconnecté.
- Express 5 : une fonction `async` qui lève une erreur arrive seule au gestionnaire d'erreurs de `src/app.js` (500 sans détail).
- Mongoose 9 : plus de callbacks, seulement des promesses.
- Le jeton porte `id`, `isAdmin` et `expiresAt` (en ms, vérifié par `loggedIn` et lu par le back-office).
- Le modèle stocke un mot de passe déjà haché ; toute réponse passe par `userMapper`, qui le retire.
- Lampes : `src/models/lumos.model.js`, en mémoire et pas en base, car la carte fait foi et redonne tout chaque seconde.
  C'est toujours la carte qui appelle l'API (`POST /card/sync`) ; un `PUT /lumos/:card/:id` dépose un ordre, confirmé quand la
  carte annonce l'état voulu. Réglages (`isActive`, `color`, `brightness`) : tous décrits dans `SETTINGS`, chacun confirmé ou
  oublié séparément ; `wanted` est un objet partiel ou `null`. Changer un échange : `PROTOCOLE-CARTE.md`, le modèle, `scripts/carte-simulee.js` et leurs tests ensemble.
- Un refus prévu se lève avec `err.status` en 4xx : `src/app.js` cache le message des 5xx et les écrit au journal.
- `test/lumos.test.js` : lampes et protocole, avec la vraie carte simulée et sans base ; seule l'heure (`Date`) est simulée.
- `test/connexion.test.js` : les comptes ; `test/infos.test.js` : l'état du serveur, base arrêtée comprise ; `test/demarrage.test.js` : les vraies commandes, chacune dans son processus.

## Back-office
- Essayer : l'API de démo d'un côté, `cd BO && npm ci && npm start` de l'autre, puis `http://localhost:4200`. Depuis
  l'extérieur d'un conteneur : `npm start -- --host 0.0.0.0`.
- Tester : `npm test` (Vitest et jsdom, sans navigateur, environ 10 s). Construire : `npm run build`.
- L'API est appelée à la même adresse que la page (`src/app/api.ts`) ; en développement, `proxy.conf.json` renvoie `/api` vers
  le port 7000.
- Composants autonomes (pas de NgModule), chacun importe les modules Material qu'il utilise. Pas de zone.js : tout état
  modifié après une réponse de l'API doit être un `signal`, sinon la page ne se redessine pas.
- `src/app/app.routes.ts` : les pages, enfants de `Core/menu/` (le menu et la déconnexion), derrière `authGuard`. Une nouvelle
  page : une route enfant ici et une ligne dans `links` de `menu.component.ts`. `Core/` : les pages ; `Services/` ; `Models/` (majuscules : Linux
  distingue la casse).
- `src/app/app.component.spec.ts` : l'application entière avec ses vraies routes, API simulée. `src/testing/fake-token.ts` :
  un jeton de test.
- `src/app/auth.interceptor.ts` joint le jeton aux appels à l'API ; sur un 401, il efface le jeton et ramène à la connexion.
- `Core/infoServer/` : le modèle d'une page qui se relit seule (toutes les 30 s) et garde ses derniers chiffres en panne. Son
  test simule l'horloge : `whenStable()` attend la fin des appels HTTP, donc répondre à l'appel avant de l'attendre.
- `Core/lumos/` : les lampes, relues chaque seconde sauf page cachée. La page montre l'état demandé tout de suite, puis l'état
  réel annoncé par la carte ; après un ordre, la lecture en cours est abandonnée (elle montrerait l'ancien état). Une lampe se
  reconnaît à `card` et `id` ensemble. Un curseur envoie à chaque mouvement : `order()` espace les ordres d'une lampe de
  200 ms et regroupe ceux qui attendent. Couleur et intensité ne se montrent que lampe allumée. Les ordres sont bloqués (`aria-disabled`) carte hors ligne ou API en panne.
