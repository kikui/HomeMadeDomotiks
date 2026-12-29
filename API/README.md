# HomeMadeDomotics

Api sur un socle Node.js (26 ou plus), Express 5 et MongoDB.

## Essayer, sans rien installer d'autre

```sh
npm ci
npm run demo
```

L'API écoute sur `http://127.0.0.1:7000`, avec un MongoDB jetable en mémoire (téléchargé au premier lancement) et deux
comptes d'exemple : `admin@exemple.test` et `membre@exemple.test`, mot de passe `demo`. Tout est perdu à l'arrêt.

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
| `POST /user/login` | tout le monde | se connecter |
| `POST /user/create` | administrateur | créer un compte |
| `GET /user/all` | administrateur | lister les comptes |
| `GET /server/infos` | compte connecté | temps de marche de l'API en secondes (`uptime`), état de la base (`database` : `up` ou `down`) |

Refus : `401` sans connexion valable (jeton absent, expiré ou falsifié : se reconnecter), `403` si le compte connecté n'a
pas le droit.

## Lancer avec une vraie base

Il faut un MongoDB. Le secret qui signe les jetons de connexion se lit dans la variable d'environnement `TOKEN_SECRET` :

```sh
export TOKEN_SECRET="$(openssl rand -hex 32)"
MOT_DE_PASSE='…' npm run creer-admin -- moi@exemple.test moi   # une seule fois : le premier administrateur
npm start                                                      # npm run dev : relance à chaque modification
```

Changer de secret déconnecte tous les utilisateurs.

| Variable | Par défaut | Rôle |
|---|---|---|
| `TOKEN_SECRET` | aucune, obligatoire | signe les jetons |
| `MONGO_URL` | `mongodb://127.0.0.1:27017/api` | base de données |
| `PORT` | `7000` | port de l'API |
| `HOST` | toutes les interfaces (`127.0.0.1` en démo) | adresse d'écoute |

## Tester

```sh
npm test
```

Les tests lancent leur propre MongoDB en mémoire.
