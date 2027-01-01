# API : démarrage, routes, connexion, comptes, refus

Chemins relatifs à `API/`. Sommaire : [CLAUDE.md](../CLAUDE.md).

- `src/horloge.js` : ce qui se relit au démarrage (`load`) et ce qui tourne chaque seconde (`RUNS`), partagé par `server.js` et la semaine simulée. Un nouveau modèle à charger ou à faire tourner s'ajoute là.
- `server.js` : connexion à MongoDB puis écoute ; `src/app.js` : l'application Express seule, celle que les tests utilisent.
  `src/routes` → `src/helpers/user.middleware.js` (`loggedIn`, `adminOnly`) → `src/controllers` → `src/models`.
- Toute route est réservée (`loggedIn`, puis `adminOnly` s'il le faut), sauf `/login`, `/login/auto` et `/card/sync` (clé des cartes, `cardOnly`). Une nouvelle route d'administrateur se
  teste avec les cas de `refus()` dans `test/connexion.test.js`.
- Connexion automatique (`MAISON_CONNEXION_AUTO=1`, lue dans `config.js`, éteinte par défaut ; la mise en service s'en sert : ne pas la renommer) :
  `POST /user/login/auto` donne sans mot de passe un jeton du plus ancien administrateur, marqué `isAuto` ; sinon 403, et `loggedIn` refuse
  aussitôt les jetons `isAuto` déjà donnés. Cette route ne répond jamais à un autre site (pas de CORS, `Sec-Fetch-Site`) : c'est ce qui
  empêche une page quelconque, ouverte dans le même navigateur, de commander la maison. Garder ces deux protections. Conséquence pour une
  action sensible : être connecté ne prouve alors plus qui tient l'appareil ; la porte demande donc la clé d'un téléphone.
- Refus : 401 = pas de connexion valable (le back-office renvoie alors à la connexion), 403 = connecté sans le droit. Ne
  jamais répondre 401 à un compte bien connecté : il serait déconnecté.
- Express 5 : une fonction `async` qui lève une erreur arrive seule au gestionnaire d'erreurs de `src/app.js` (500 sans détail).
- Mongoose 9 : plus de callbacks, seulement des promesses.
- Le jeton porte `id`, `isAdmin`, `session` et `expiresAt` (en ms, vérifié par `loggedIn` et lu par le back-office). Il vaut un jour, ou trente si
  `/login` reçoit `remember: true`. À chaque requête, `loggedIn` le compare au compte (`User.access`) : compte supprimé ou `session` différente
  (elle monte à chaque changement de mot de passe) → 401 ; `req.user.isAdmin` vient du compte, jamais du jeton.
- Comptes : `src/models/user.model.js`, en base et recopiés en mémoire (`load`), pour qu'une base en panne n'empêche pas d'allumer une lampe.
  Toute écriture passe donc par ses fonctions, qui tiennent les deux à jour. `deleteUser` refuse le compte dès l'appel, puis efface ce
  qu'il possède ailleurs, et le compte en dernier ; ce qu'un compte possède de plus un jour s'efface dans `remove` (`user.controller.js`).
  Un test sans base annonce ses comptes par `User.trust({ x: false, chef: true })` (identifiant : administrateur ou non).
- Règles des comptes à ne pas casser, à cause de la connexion automatique (quiconque joint l'API est alors administrateur) : l'API ne crée que des
  comptes simples ; changer son propre mot de passe demande l'actuel ; un compte simple ne change que le sien (`PUT /user/:id/password` n'a pas
  `adminOnly`, c'est `setPassword` qui refuse) ; celui d'un autre administrateur ne se change pas (on entrerait dans
  son compte pour y enregistrer un téléphone et ouvrir la porte) ; on ne supprime pas son propre compte, il reste donc un administrateur.
- Le modèle stocke un mot de passe déjà haché ; toute réponse passe par `userMapper`, qui le retire.
- Un refus prévu se lève avec `helpers/fail.js` (`err.status` en 4xx), en français : la page Ambiances montre ce message tel quel ; `src/app.js` cache le message des 5xx et les écrit au journal.
