# API : journal et robot aspirateur

Chemins relatifs à `API/`. Sommaire : [CLAUDE.md](../CLAUDE.md).

- Journal : `src/models/journal.model.js` (`evenements`, effacés après 8 jours). `Journal.note({ text, how, user, problem, isPrivate })` ne s'attend
  pas et ne lève rien ; base arrêtée, les lignes attendent en mémoire. C'est le modèle qui agit qui note (ambiances, règles, absence, porte), avec ce
  que l'appelant sait du comment (`by`, `Journal.touchedBy(req.user)` pour un geste). Une chose nouvelle qui se fait seule ou peut échouer : y ajouter sa ligne.
  - Ce qui réessaie tout seul note son premier échec et son succès, jamais chaque essai. Une lampe commandée à la main n'est pas notée.
  - `isPrivate` : ce qui touche à l'ouverture de la porte, vu des administrateurs et du compte concerné seulement. Le nom d'un autre compte n'est
    donné qu'aux administrateurs ; il est lu à l'affichage, jamais écrit dans la ligne. Ne jamais y mettre ce qui a été dit à voix haute.
  - `isHowPrivate` : la ligne se voit, son comment non (« Seule, après une ouverture » disait à un compte simple que la porte avait été ouverte).
  - « Lancée » ou « Allumé » veut dire que l'ordre est parti vers une carte en ligne, pas que la carte l'a confirmé.
- Robot aspirateur : `src/robots/index.js` décrit l'interface (`read`, `start`, `stop`, `dock`) et choisit d'après `ROBOT`
  (`simule`, seule valeur et valeur par défaut) ; `src/robots/simule.js` calcule tout depuis l'heure, sans minuterie ni base.
  Un vrai robot (Dreame D10 Plus Gen 2) : une classe et une ligne là, rien d'autre à changer. `src/models/robot.model.js` borne
  l'attente à 4 s, garde le dernier état connu et cache le détail des pannes ; `Robot.use(robot)` en change (démo, tests).
