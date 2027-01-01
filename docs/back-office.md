# Back-office : essayer, charte, onglets, connexion

Chemins relatifs à `BO/`. Les pages une à une : `back-office-pages.md`. Sommaire : [CLAUDE.md](../CLAUDE.md).

- Essayer : l'API de démo d'un côté, `cd BO && npm ci && npm start` de l'autre, puis `http://localhost:4200`. Depuis
  l'extérieur d'un conteneur : `npm start -- --host 0.0.0.0`.
- Tester : `npm test` (Vitest et jsdom, sans navigateur, environ 10 s). Construire : `npm run build`.
- L'API est appelée à la même adresse que la page, relative à `<base href>` (`src/app/api.ts`, sans `/` au début) : l'application
  se publie aussi sous un sous-chemin (`npm run build -- --base-href /maison/`). Aucun lien absolu, aucun fichier pris sur Internet ; en développement, `proxy.conf.json` renvoie `/api` vers
  le port 7000.
- Composants autonomes (pas de NgModule), chacun importe les modules Material qu'il utilise. Pas de zone.js : tout état
  modifié après une réponse de l'API doit être un `signal`, sinon la page ne se redessine pas.
- `src/app/app.routes.ts` : les pages, enfants de `Core/menu/` (le menu et la déconnexion), derrière `authGuard`. Une nouvelle
  page : une route enfant ici et une ligne dans `links` de `menu.component.ts` (nom court et pictogramme au trait). `Core/` : les pages ; `Services/` ; `Models/` (majuscules : Linux
  distingue la casse).
- Charte, commune à toutes les pages : `src/styles.scss`. Toute couleur vient de ses variables, claires ou sombres selon
  l'appareil : `--bg` (fond), `--fond2` (fond secondaire), `--carte`, `--texte`, `--doux` (texte secondaire), `--trait`
  (bordures), `--accent` (vert : ouvert, actif, en marche), `--orange` (lampe allumée, attention), `--rouge` (panne). Jamais de
  couleur en dur dans une page. L'orange n'est pas assez lisible pour du texte. Angular Material reçoit les mêmes par `mat.theme`.
  Une case : fond `--carte`, bordure `--trait`, coins de 16 px ; un bouton : `matButton`, coins de 10 px. `main`, `h1`, `.error`
  et `.offline` y ont déjà leur style. Pictogrammes : SVG au trait, case de 24, `currentColor`.
- Onglets (`Core/menu/`) : fixés en bas jusqu'à 720 px, dans l'en-tête au-delà. Cinq au plus, 9 lettres au plus par nom : la
  barre est pleine à 320 px. Une page de plus se range ailleurs, comme Porte et Infos (`asides`), à droite de l'en-tête (pictogramme seul jusqu'à
  880 px ; l'en-tête est plein aussi, le nom « Maison » s'y cache sous 360 px et de 721 à 780), ou prend la place d'un onglet. Vérifier une page en 320, 390, 760 et 1280 px, en clair et en sombre ; l'en-tête, aussi en 721, 781 et 881, avec « Déconnexion ».
- Icône : `public/icone.svg`, d'où viennent `icone-192.png` et `icone-512.png` (à refaire ensemble : une capture du SVG à ces
  tailles dans un navigateur) ; `public/manifest.webmanifest` rend l'application installable. Pas de service worker : rien hors ligne.
- `src/app/app.component.spec.ts` : l'application entière avec ses vraies routes, API simulée. `src/testing/fake-token.ts` :
  un jeton de test.
- `src/app/auth.interceptor.ts` joint le jeton aux appels à l'API ; sur un 401, il efface le jeton et ramène à la connexion, sauf un
  jeton automatique (`isAuto`) : il en demande un autre et renvoie l'appel, une seule fois, sans rien montrer.
- Réouverture : le jeton est dans `localStorage` (« Rester connecté », coché par défaut, et connexion automatique) ou dans `sessionStorage`
  (case décochée) ; ne passer que par `token.model.ts`. `app.component.ts` retient chaque page ouverte (`last-page.ts`) ; l'adresse
  d'ouverture (`./`) mène à `/login`, dont le garde ouvre la dernière page si la connexion tient. Tests : `src/app/reopen.spec.ts` ; un
  test qui part de zéro vide les deux stockages. Essai réel : Chromium avec un profil gardé (`launchPersistentContext`), fermé puis rouvert.
- Connexion automatique : `loginGuard` interroge le serveur (`AuthService.autoLogin()`) avant d'ouvrir `/login` ; `ok` mène à la page
  voulue sans dessiner la connexion, `off` montre le formulaire, `down` (panne) une phrase d'attente qui réessaie toutes les 3 s. Un
  test qui passe par `/login` doit donc répondre d'abord à `api/v1/user/login/auto` (403 : mot de passe voulu). « Déconnexion » n'apparaît
  pas dans ce mode. Tests : `src/app/auto-login.spec.ts`. Essayer : `MAISON_CONNEXION_AUTO=1 npm run demo`.
