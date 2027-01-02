# Lancer les tests touchés

Sommaire : [CLAUDE.md](../CLAUDE.md).

`node outils/tester.js`, à la racine, relance les tests qui n'ont pas déjà réussi **avec exactement le même code**, dans n'importe quel dossier
ou branche de cette machine. Il installe ce qui manque, dit pour chaque test ce qui le fait relancer, et finit en erreur si un test échoue.

| Commande | Effet |
|---|---|
| `node outils/tester.js` | API, back-office et navigateur, seulement ce qui est touché |
| `node outils/tester.js api` (`bo`, `e2e`) | cette partie seulement |
| `node outils/tester.js --liste` | dit quoi et pourquoi, sans rien lancer |
| `node outils/tester.js --tout` | tout, même déjà réussi |
| `--workers=2` | navigateur : deux essais à la fois, machine chargée |

## Comment il choisit
Les imports ne trient rien : chaque test de l'API passe par `src/app.js`, qui charge tout. Il part donc de ce que les tests **exécutent** :
- API : Node note les fonctions appelées par chaque fichier de test (`NODE_V8_COVERAGE`, `outils/traces.js`). Le test dépend du texte de ces
  fonctions et des constantes qu'elles nomment (`outils/morceaux.js`, avec acorn), sans commentaires ni espaces.
- Une constante qu'un fichier donne aux autres compte pour les tests dont le code exécuté emploie son nom.
- De chaque fichier chargé, tout test dépend aussi de ce qui agit au chargement : une route, un schéma. C'est le code commun : en changer
  relance tous les tests, ou presque.
- Navigateur (`E2E/essai.js`) : pareil pour l'API de chaque maison, plus les pages ouvertes par l'essai et tout ce qu'elles importent. Le menu, la voix
  présente sur chaque page, les styles, et tout fichier qu'aucune page n'importe comptent pour tous les essais.
- Back-office : ses tests unitaires, en bloc, dès qu'un fichier de `BO/` change. Il n'est reconstruit pour le navigateur que dans ce cas aussi.
- Tout repart si les paquets, la version de Node ou `outils/` changent, ou si un fichier de l'API ne se lit pas.
- Un test qui lance un processus et le coupe (`spawn(`) ne laisse pas de relevé : il dépend de toute l'API. Un test qui n'exécute rien de l'API
  (`claude-md`, `touches`) n'est jamais retenu, donc relancé à chaque fois, en moins d'une seconde.

Les réussites sont gardées hors du dépôt (`~/.cache/maison-tests`, ou `MAISON_TESTS`), douze états par test. L'effacer ne coûte qu'une suite complète.

## Limites
- Un comportement qui dépend de l'heure ou du hasard peut appeler une fonction un jour et pas l'autre : au moindre doute, `--tout`.
- Une méthode ajoutée que JavaScript appelle de lui-même (`toJSON`) ne se voit que si la classe est nommée par le code exécuté.
- Firefox et WebKit ne sont pas triés : `NAVIGATEUR=firefox,webkit npm test` dans `E2E/`, comme avant.
- Une constante prise par un nom calculé (`exports[nom]`) échappe au tri : l'écrire en toutes lettres.
- Un test nouveau qui lit un fichier du dépôt autrement que par `require` : sa dépendance est à ajouter dans `outils/touches.js`.
