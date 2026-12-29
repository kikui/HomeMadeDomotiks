# HomeMadeDomotics

Api sur un socle Node.js

## Lancer

Le secret qui signe les jetons de connexion se lit dans la variable d'environnement `TOKEN_SECRET` :

```sh
export TOKEN_SECRET="$(openssl rand -hex 32)"
node server.js
```

Changer de secret déconnecte tous les utilisateurs.
