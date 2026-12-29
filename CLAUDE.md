# HomeMadeDomotiks

Domotique maison : une API (`API/`, Node 26, Express 5, Mongoose 9) et un back-office (`BO/`, Angular 8 de 2019).
Dépôt public : aucun secret, aucune donnée personnelle ; comptes d'exemple en `@exemple.test`. Commits en français.

## API
- Essayer : `cd API && npm ci && npm run demo` (MongoDB en mémoire, comptes `admin@exemple.test` et `membre@exemple.test`,
  mot de passe `demo`, port 7000). Pour y accéder depuis l'extérieur d'un conteneur : `HOST=0.0.0.0`.
- Tester : `npm test` (`node:test`, environ 10 s ; le premier lancement télécharge MongoDB dans `node_modules/.cache`).
- `server.js` : connexion à MongoDB puis écoute ; `src/app.js` : l'application Express seule, celle que les tests utilisent.
  `src/routes` → `src/helpers/user.middleware.js` (`loggedIn`, `adminOnly`) → `src/controllers` → `src/models`.
- Express 5 : une fonction `async` qui lève une erreur arrive seule au gestionnaire d'erreurs de `src/app.js` (500 sans détail).
- Mongoose 9 : plus de callbacks, seulement des promesses.
- Le jeton porte `id`, `isAdmin` et `expiresAt` (en ms, vérifié par `loggedIn` et lu par le back-office).
- Le modèle stocke un mot de passe déjà haché ; toute réponse passe par `userMapper`, qui le retire.
- `test/connexion.test.js` : les routes ; `test/demarrage.test.js` : les vraies commandes, chacune dans son processus.

## Back-office
- Ne compile pas encore sous Linux : des imports écrivent `models` pour le dossier `Models`.
- Il appelle l'API sur `http://localhost:7000` (`src/environments/environment.ts`).
