# Back-office

L'interface de HomeMadeDomotiks, nommée « Maison » : Angular 22 et Angular Material, sous Node 22, 24 ou 26.

## Essayer

Dans un premier terminal, l'API de démo (voir [`../API/README.md`](../API/README.md)) :

```sh
cd API && npm ci && npm run demo
```

Dans un second, le back-office :

```sh
cd BO && npm ci && npm start
```

Ouvrir `http://localhost:4200` et se connecter avec `membre@exemple.test` ou `admin@exemple.test`, mot de passe `demo`. Avec `MAISON_CONNEXION_AUTO=1 npm run demo`, les pages s'ouvrent sans connexion.

Le menu mène d'une page à l'autre et déconnecte. La page `/lumos` montre les deux lampes et la bande LED de la carte simulée et les commande (couleur et intensité de la bande, une fois allumée) ; chaque ordre s'écrit dans le premier terminal. Dessous, les prises disent pourquoi elles tournent et depuis quand (« Trop humide, chambre, depuis 40 min », « À la main »). « Éteindre dans… » éteint plus tard une lampe allumée, une pièce ou une prise en marche. La page `/ambiances` crée, modifie et lance les ambiances, qui peuvent aussi éteindre des prises (jamais en allumer) et verrouiller la porte (jamais l'ouvrir) ; la démo en a deux, et « Bonne nuit » arrête le ventilateur et la verrouille. La page `/capteurs` montre la température, l'humidité et la présence de chaque pièce, et leur historique sur 24 heures ou 7 jours, avec, sous chaque courbe, le plus bas et le plus haut avec leur heure, les trous de mesure (« 1 fois, 45 min, de 07:05 à 07:50 »), quand les prises de la pièce ont tourné et ce que la mesure est devenue pendant ce temps (« humidité de 83 % à 61 % ») ; la démo invente une semaine de mesures. La courbe de température hachure les moments où une fenêtre a semblé ouverte, de la chute à la remontée (« 1 fois, 52 min, de 09:03 à 09:55 ; température tombée de 19,0 °C à 15,9 °C ») : ceux que la maison a annoncés, sur 24 heures comme sur 7 jours ; dans la démo, la fenêtre du salon, le dernier matin. Elle dit aussi quelle pièce est trop froide, trop chaude ou trop humide, où une fenêtre semble restée ouverte (la température a chuté d'un coup) et quel capteur est muet, avec des seuils réglables par pièce (« Prévenir ») . Une carte de lampes qui ne répond plus depuis 10 minutes se dit dans `/lumos`, avec la liste de ses lampes, jusqu'à son retour. Un robot aspirateur bloqué depuis 2 minutes, ou qui ne répond plus depuis 10, se dit dans `/robot` ; une serrure qui ne répond plus, dans `/porte`. Le nombre d'alertes se voit dans le menu, sur la page qui les explique, d'où qu'on soit. Dans la démo, une minute d'attente passe en une seconde. La page `/regles` crée les règles automatiques (quelqu'un entre, une lampe ou toute une pièce s'allume, avec l'intensité et la couleur choisies si la lampe les a), met celles d'une pièce en pause pour un temps choisi (soirée film, invités), fait partir une ambiance ou le robot aspirateur seul à heure fixe ou d'après le soleil (« 15 min après le coucher »), les jours choisis (« Bonne nuit » à 23 h dans la démo), réveille en lumière (une lampe à intensité réglable monte doucement jusqu'à l'heure choisie) et active le mode absence, qui verrouille la porte et peut lancer le robot aspirateur ; un capteur qui voit alors quelqu'un prévient (`/capteurs`, menu et journal), sauf dans les pièces décochées sous « Prévenir si quelqu'un passe » (un animal, qui vient arroser). Au retour, « En votre absence » résume ce qui s'est passé en haut de toutes les pages, pendant un jour ou jusqu'à ce qu'on le ferme sur cet appareil. En haut, « D'ici demain soir » dit ce que la maison fera seule (horaires, réveils, minuteries, fins de pause), dans l'ordre et à l'heure exacte ; un horaire ou un réveil s'y saute une seule fois (« pas de Bonne nuit ce soir »), et s'y rétablit. La page `/journal`, ouverte depuis Règles et Infos, dit ce qui s'est passé ces huit derniers jours et ce qui a échoué. La page `/robot` montre l'état et la batterie du robot simulé, le lance, l'arrête et le renvoie à sa base ; dans la démo, une de ses minutes passe en une seconde.

La page `/comptes`, ouverte depuis Infos, est réservée à l'administrateur : créer un compte, changer un mot de passe, supprimer un compte, dont les appareils sont déconnectés aussitôt. La page `/mot-de-passe`, ouverte aussi depuis Infos, sert à tous : chacun y change le sien, en donnant l'actuel. La page `/reglages`, ouverte depuis Infos par l'administrateur, enregistre tous les réglages de la maison dans un fichier (sans compte, mot de passe, téléphone ni voix) et en remet un : elle montre d'abord ce qui changerait, puis permet de revenir aux réglages d'avant.

La page `/porte` montre la porte simulée, la verrouille et règle au bout de combien de minutes elle se verrouille seule après une ouverture. Pour l'ouvrir : enregistrer son téléphone (en administrateur), dire « Ouvre la porte », puis confirmer avec l'empreinte, le visage ou le code. Sur un ordinateur, `http://localhost:4200` convient si le navigateur a un tel verrou (Touch ID, Windows Hello).

Commander à la voix : installer d'abord les modèles (`cd API && npm run voix:installer`, puis relancer l'API). Un lien « Apprendre ma voix » apparaît alors dans `/lumos` et mène à `/voix`, où lire cinq phrases ; le bouton « Parler », en bas à droite de toutes les pages, écoute ensuite les ordres. Le navigateur ne donne le micro qu'en HTTPS ou sur `localhost`. Dans `/voix`, une case, décochée au départ et propre à chaque appareil, fait lire les réponses à voix haute par la voix française de l'appareil (jamais par un service sur Internet) ; elle se tait dès qu'un micro écoute.

En bas de `/capteurs`, une autre case, elle aussi décochée au départ et propre à chaque appareil, fait dire à voix haute les alertes qui arrivent pendant que l'application est à l'écran : chacune une seule fois, jamais pendant qu'un micro écoute ni de 22 h à 7 h. Après une réouverture, toucher l'écran une fois : sans cela, le navigateur reste muet.

En développement, les appels à `/api` sont renvoyés vers `http://127.0.0.1:7000` (`proxy.conf.json`).

## Tester

```sh
npm test            # une fois
npm run test:watch  # relance à chaque modification
```

Seulement ce que les changements touchent, API, back-office et navigateur compris : `node outils/tester.js`, à la racine du dépôt ([`docs/tests.md`](../docs/tests.md)).

Les tests tournent sans navigateur (Vitest et jsdom). Pour essayer l'application entière dans un vrai navigateur : [`../E2E/README.md`](../E2E/README.md).

## Construire

```sh
npm run build
```

Le résultat est dans `dist/BO/browser`. Le serveur qui le publie doit :

- renvoyer `/api` vers l'API ;
- passer par HTTPS, sans quoi un téléphone ne propose pas d'installer l'application ;
- répondre `index.html` aux adresses inconnues, comme `/infos` ou `/lumos`.

Sous un sous-chemin, par exemple `/maison/` : `npm run build -- --base-href /maison/`. L'API est alors appelée sous `/maison/api`, à renvoyer vers `/api`.

## Installer sur un téléphone

Ouvrir l'adresse publiée, puis « Installer l'application » (Chrome) ou « Sur l'écran d'accueil » (Safari). L'application suit le thème clair ou sombre du téléphone. Fermée puis rouverte, elle revient à la dernière page, sans redemander le mot de passe pendant 30 jours si « Rester connecté » est coché (il l'est par défaut ; à décocher sur un appareil partagé).
