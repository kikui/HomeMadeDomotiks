# API : la semaine en accéléré

Chemins relatifs à `API/`. Sommaire : [CLAUDE.md](../CLAUDE.md).

- Semaine en accéléré : `npm run semaine -- [nombre] [graine]` (environ une minute par semaine). À lancer après tout changement des règles, horaires, réveils, minuteries ou de l'absence.
  `test/maison-simulee.js` tire au sort une vie et des pannes, et son arbitre relève ce qui contredit les promesses du README, d'après les lampes et le journal seulement. Chaque
  redémarrage y recharge tous les modules de `src/` : ce qui n'est pas en base est vraiment perdu. Une chose de plus que la maison fait seule : lui donner une raison dans
  `raisonsAllumer` ou `raisonEteindre`, et de quoi se produire dans la semaine. Un signalement peut venir de l'arbitre : lire la trace avant de corriger la maison.
  Il compare aussi `Prevu.get()` à sa propre attente (`attendus`), à chaque pas quand il se passe quelque chose, sinon chaque minute, et `arrive` vérifie la minute dite : une chose annoncée de plus s'ajoute aux deux.
  Les alertes : `ecouterClimat` retient ce que l'API a pu entendre, `surveillerAlertes` et `ligneAlerte` y comparent la liste et le journal ; `climat` est le temps qu'il fait dans chaque pièce. Une limite de plus : `EXCES`. Une pièce qui se refroidit d'un coup : `CHUTE`, `ecouterChute` (ce que l'API sait à coup sûr, `surs`, et peut-être, `possibles`) et `ligneChute` ; les fenêtres qui s'ouvrent : tirage `fenetres` ; `verifierFenetres` compare à la fin ce que la courbe montre (`Fenetre.findOf`) aux alertes finies par une remontée (`fenetresFinies`). Le robot et la serrure : `appareils`, `ligneAppareil` et `surveillerAppareils`.
  Les prises : `airs` tient, règle par règle, `peut` (elle demande peut-être) et `sur` (à coup sûr), car un trou ou un redémarrage décale le compte ; une contradiction ne se dit que si les deux sont d'accord.
  Leurs minuteries : `minuteriesPrises`, à part de celles des lampes ; le premier jour, deux ordres d'arrêt se perdent à coup sûr. `lance` : allumée pour un temps (tirage `presse`) ; `parCarte` : coupée par sa carte seule.
  `lignePrise` juge ce que dit le journal, `changementPrise` ce que fait la prise, `surveillerPrises` ce qui dure, `verifierPourquoi` ce que la page en dit, `ligneOubli` et `verifierOubli` les prises oubliées (2 h dans la semaine, `PRISE_OUBLIEE`). Une règle de prise de plus : `AIRS_DE_BASE`. Une prise éteinte par une ambiance : `arreterPrise`, et `attendrePrise` pour un horaire.
  Une semaine sur deux, l'applique du couloir n'a pas de règle (`sansRegle`) : c'est là que se juge la lampe simulée au retour (`aRendre`). Les sorties du soir, carte muette au retour, ont leur tirage (`soirees`).
  Les réglages remis d'un fichier (`remises`) : `remettre` suit chaque `create`, `replace` et `remove` à l'instant où il se fait (`SUIVRE`), et la maison vit une seconde au milieu (`apres`). `REGLES`, `HORAIRES`, `REVEILS`,
  `AMBIANCES` et `airs` sont donc ce qui est réglé en ce moment, par identifiant. `autreFichier` tire un fichier différent ; `viser` retire la règle ou le réveil qui vient d'allumer une lampe. Une sorte de réglage de plus : une ligne dans `SUIVRE`.
  `empeches` : les réveils empêchés ce jour-là, retenus même quand leur nouvelle heure est déjà passée ; la maison, elle, le sait par `handled`.
  Rejouer un cas précis plutôt qu'attendre qu'une graine le tire : `vivre({ scene })`, des gestes écrits à l'heure dite et rien d'autre, sous le même arbitre (`semaine-reveils.test.js`, 6 s par matin).
  Quelqu'un pendant une absence : `passant` (à part de `habitant`), tiré à chaque départ par `prevoirPassants` ; `ecouterPassages`, `lignePassage` et `surveillerPassages` jugent, `ignores` suit les pièces pas écoutées, fichier remis compris.
  Les passages pendant une absence ont leur propre vie d'un jour (`semaine-passages.test.js`) ; les fenêtres ouvertes aussi ; `semaine.test.js` se joue sans eux (`avecPassants: false, avecFenetres: false`), sinon sa graine ne montre plus tout ce qu'elle doit montrer. Un nouvel ajout : son tirage à part, sans jamais
  tirer dans celui d'un autre (`remises`, `soirees`…). `ecouterPassages`, `lignePassage` et `surveillerPassages` jugent, `prevoirPassants` fait passer.
  Le changement d'heure en deux jours : `LUNDI=2030-10-26 npm run semaine -- 1 40 2` (été : `2030-03-30`).
