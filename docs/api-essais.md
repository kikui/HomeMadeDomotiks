# API : essayer et tester

Chemins relatifs à `API/`. Sommaire : [CLAUDE.md](../CLAUDE.md).

- Essayer : `cd API && npm ci && npm run demo` (MongoDB en mémoire, comptes `admin@exemple.test` et `membre@exemple.test`,
  mot de passe `demo`, port 7000, une carte simulée `demo` avec les lampes `plafond` et `chevet` et la bande LED `bande`, les prises `ventilateur` et `deshumidificateur`, les capteurs `salon`, `chambre` et `salle-de-bain` avec une semaine de mesures (dont une fenêtre du salon restée ouverte le dernier matin à 9 h, `FENETRE` de `demo.js`), deux ambiances, une règle salon → plafond, une règle salle de bain trop humide → déshumidificateur, un horaire « Bonne nuit » à 23 h, un robot aspirateur simulé dont une minute passe en une seconde, comme celles des alertes, des minuteries et des pauses, une porte simulée). Pour y accéder depuis l'extérieur d'un conteneur : `HOST=0.0.0.0`.
- Tester ce qui est touché : `node outils/tester.js api` à la racine ([tests.md](tests.md)). Tout : `npm test` (`node:test`, 1 à 5 min selon la charge, le temps de `semaine.test.js` ; le premier lancement télécharge MongoDB dans `node_modules/.cache`).
- `test/lumos.test.js` : lampes et protocole, avec la vraie carte simulée et sans base ; seule l'heure (`Date`) est simulée.
- `test/minuteries.test.js` : minuteries, avec une base ; l'heure est simulée, `passer(durée)` fait échanger les cartes et appelle `Minuterie.run()`.
- `test/ambiances.test.js` : ambiances, avec une base et deux cartes simulées.
- `test/capteurs.test.js` : capteurs et historique, avec une base ; l'heure est simulée, `Capteur.flush()` attend l'écriture.
  La carte simulée calcule ses mesures depuis l'heure (`SENSORS`), la démo en tire son passé (`fillPast`) ; `walk(id)` fait entrer ou sortir quelqu'un, `feel(id, mesures)` impose des mesures.
- `test/prises.test.js` : prises, leurs règles et les prises oubliées, avec une base ; `air` est le temps qu'il fait, `passer(minutes)` échange et appelle `Air.run()`, `Carte.run()` et `Oubli.run()` toutes les 10 s ; un ordre expire en 5 s, donc `basculer` échange aussitôt.
- `test/marches.test.js` : quand les prises ont tourné, avec une base ; l'heure est simulée, `marches()` les rend en minutes depuis midi.
- `test/alertes.test.js` : alertes, avec une base ; l'heure est simulée, `passer(minutes)` fait échanger la carte et appelle `Alerte.run()` chaque minute.
- `test/chutes.test.js` : pièce qui se refroidit d'un coup, sur le même modèle ; `aller(degrés, minutes)` y mène la température peu à peu, `demander()` est la réponse à la voix, `fenetres(période)` ce que la courbe en montre, en minutes. `alertes.test.js` coupe ce seuil, car le froid y arrive d'un coup.
- `test/passages.test.js` : quelqu'un pendant une absence, avec une base ; l'heure est simulée, `la` dit où il y a quelqu'un, `partirPourDeBon()` rend la maison vide depuis dix minutes ; `demander(asked, ...pièces)` est la réponse à la voix sur l'absence, `maintenant(asked, ...pièces)` celle sur l'instant.
- `test/cartes.test.js` : cartes de lampes muettes, sur le même modèle ; `passer(minutes, ...cartes)` ne fait échanger que les cartes données.
- `test/appareils.test.js` : robot bloqué ou muet, serrure muette, avec une base ; `passer(minutes)` avance de 30 s en 30 s, `muets` dit qui se tait.
- `test/robot.test.js` : robot, sans base ; `block(raison)` et `release()` le coincent et le libèrent.
- `test/regles.test.js` : règles et absence (départ du robot compris), avec une base ; l'heure est simulée, `passer(durée)` l'avance et fait échanger la carte ; `redemarrer()` fait oublier à l'API tout ce qui n'est pas en base. Les pauses y sont aussi.
- `test/horaires.test.js` : horaires, avec une base ; l'heure est simulée, `aller(date)` y va et appelle `Horaire.run()`. `manquer()` : « Bonne nuit » partie carte débranchée.
- `test/reveils.test.js` : réveils, avec une base ; l'heure est simulée, `jusqua('06:45')` y va par pas de 20 secondes et rend les intensités traversées.
- `test/prevu.test.js` : ce qui est prévu, avec une base ; l'heure est simulée.
- `test/soleil.test.js` : le calcul (heures publiées de quatre villes et de Paris), les plages et la route, sans base. Un autre fuseau y demande un autre processus.
- `test/reglages.test.js` : réglages dans un fichier, avec une base ; `vider()` donne une base neuve, comptes gardés.
- `test/remise.test.js` : un fichier remis pendant que la maison vit (règle, réveil ou horaire en cours), avec une base ; l'heure est simulée, `passer(durée)` fait tourner la carte et `Horloge.RUNS`, `enLigne` la débranche.
- `test/journal.test.js` : journal, avec une base, une carte, une serrure, une oreille et un téléphone simulés ; `lignes()` rend tout ce qui est noté.
- `test/voix.test.js` : commande vocale, avec une base et une oreille simulée (`Voix.use`) ; aucun modèle à installer.
- `test/porte.test.js` : porte, avec une base, une oreille et un téléphone simulés (les signatures sont vraies) ; `figer(t)` fige l'heure et rend `avancer(durée)`, qui appelle `Porte.run()`.
- `test/connexion.test.js` : la connexion et les comptes (la voix et le téléphone d'un compte supprimé : `test/porte.test.js`) ; `test/infos.test.js` : l'état du serveur, base arrêtée comprise ; `test/demarrage.test.js` : les vraies commandes, chacune dans son processus.
- `test/touches.test.js` : le tri de `outils/tester.js`, sur de faux fichiers.
