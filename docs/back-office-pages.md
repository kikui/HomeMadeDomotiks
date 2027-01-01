# Back-office : les pages une à une

Chemins relatifs à `BO/`. Charte, onglets et connexion : `back-office.md`. Sommaire : [CLAUDE.md](../CLAUDE.md).

- `Core/infoServer/` : le modèle d'une page qui se relit seule (toutes les 30 s) et garde ses derniers chiffres en panne. Son
  test simule l'horloge : `whenStable()` attend la fin des appels HTTP, donc répondre à l'appel avant de l'attendre.
- `Core/comptes/` : pour un administrateur (`adminGuard`), ouverte depuis Infos : ni onglet, ni place dans l'en-tête. Reprend la feuille de style des ambiances, comme `Core/regles/`.
- `Core/reglages/` : pour un administrateur, ouverte depuis Infos ; garder les réglages dans un fichier, en remettre un après l'aperçu de l'API (`changements.ts` l'écrit en français). `previous` : les réglages d'avant, oubliés en quittant la page.
- `Core/mot-de-passe/` : chacun y change le sien, compte simple compris ; ouverte depuis Infos et Comptes. L'API rend un jeton neuf, gardé là où
  était l'ancien (`replaceToken`). Reprend les feuilles de style des ambiances et des comptes.
- `Core/lumos/` : les lampes, par pièce (majuscules ou non ; celles sans pièce à la fin), relues chaque seconde sauf page cachée.
  « Tout éteindre » envoie un ordre par lampe (`switchAll`), aucune route à part. La page montre l'état demandé tout de suite, puis l'état
  réel annoncé par la carte ; après un ordre, la lecture en cours est abandonnée (elle montrerait l'ancien état). Une lampe se
  reconnaît à `card` et `id` ensemble. Un curseur envoie à chaque mouvement : `order()` espace les ordres d'une lampe de
  200 ms et regroupe ceux qui attendent. Couleur et intensité ne se montrent que lampe allumée. Les ordres sont bloqués (`aria-disabled`) carte hors ligne ou API en panne.
  `minuterie.component` : la liste « Éteindre dans… », pour une lampe allumée ou une pièce ; fermée, elle dit le temps qui reste (`minutesLeft`, compté par
  l'API : l'horloge du téléphone n'est pas celle du serveur).
  À l'arrêt, une prise montre la même liste (`isOn: false`, « Allumer pendant… ») : un seul composant pour les deux, sinon le clavier perdrait sa place.
  `prises.component` : les prises, dans leur propre partie sous les pièces, en vert (`--accent`) et pas en orange ; `pourquoi.ts` écrit pourquoi et depuis quand elles tournent (« Trop humide, chambre, depuis 40 min »).
  `oubli.component` : la durée au bout de laquelle une prise est oubliée, sous les prises ; reprend la feuille de style de `seuils.component`.
- `Core/capteurs/` : une case par pièce, relue toutes les 5 s, et l'historique de la pièce choisie, relu chaque minute. `courbe.component`
  dessine une seule mesure (SVG étiré, textes en HTML par-dessus), sans bibliothèque ; les calculs sont dans `mesures.ts`. Un trou
  dans les points coupe la courbe. `cursor` (le point touché) est partagé entre les courbes ; les chiffres sont aussi en tableau.
  Le plus bas, le plus haut et les trous (`facts`) viennent de l'API (`extremes` de l'historique, points de 5 min), jamais des points montrés : sur une semaine, des moyennes de 30 min lissent une douche
  et cachent un trou court. Un historique inventé dans un test passe par `src/testing/extremes.ts`.
  Prises sous les courbes : `marches.ts` (`moments`, puis le texte), une bande par prise qui a tourné (`lanes`), sur le même axe ; hauteur `--bande`, nombre `--bandes`. Jamais sous la présence. « humidité de 83 % à 61 % » : premier et dernier points de la dernière
  marche, rien s'il y en a moins de deux.
  Fenêtres sur la courbe de température : `fenetres.ts` (`openings`, `openingsText`, `openAt`), d'après `drops` de l'historique, jour et semaine au même instant : une bande hachurée (`.window`, dans `.plot`), une ligne à la fin de la liste des seuils (`li.opened` ; les deux classes
  ont exprès des noms différents : la même faisait recouvrir toute la courbe par la ligne), le repère (« · fenêtre peut-être ouverte ») et une colonne « Fenêtre » dans le tableau. Seuil coupé et aucune fenêtre : rien. `toMoments` (`mesures.ts`) place tout moment daté sur l'axe, prises comprises.
  Seuils sur les courbes : `overruns` (`mesures.ts`) calcule les moments dépassés d'après les points montrés et les seuils d'aujourd'hui, pas d'après les alertes : une douche de 10 min s'y voit sans avoir
  prévenu, et une semaine (moyennes de 30 min) peut en lisser de courts. Un seuil loin des mesures (`reach`) et jamais dépassé se dit sous la courbe sans y être tracé, sinon elle s'aplatirait.
- Alertes : `Services/alerte.service.ts`, relu toutes les 10 s par le menu (`watch`) pour toutes les pages ; les autres lisent son signal `state` et
  appellent `reload()` après un geste. `lumos` (cartes de lampes et prises oubliées) se montre dans Lumos, `sensors` dans Capteurs (avec les passages pendant une absence, que « J'ai vu » efface), `robot` dans Robot, `door` dans Porte, chacun avec son nombre dans le menu (`alertCounts`).
  `Core/capteurs/alertes.component` (la liste, `about` : laquelle des quatre ; oublier un capteur ou une carte) et `seuils.component` (« Prévenir », pour la pièce choisie).
  Dans les tests, `src/testing/providers.ts` (`providersFile` d'`angular.json`) le remplace par un service muet, sinon chaque test d'une page aurait à
  répondre à son appel ; un test des alertes reprend le vrai (`alertes.component.spec.ts`). Le nombre sur l'onglet s'écrit en `--sur-orange`.
  Dites à voix haute : `Services/annonce.service.ts`, appelé par le menu à chaque relecture ; case en bas de Capteurs, coupée au départ, `readsAlerts` dans `localStorage` (l'appareil), `ParoleService.tell` pour la voix.
  Une alerte se reconnaît à `card/id/kind/since` (`knownAlerts`, les 100 dernières) : `since` date du début du problème, pas de l'annonce, il ne dit donc pas si elle vient d'arriver. C'est la lecture d'avant, de moins d'une
  minute, qui le dit : rien à l'ouverture, ni après une page cachée ou une panne. Seul un micro ouvert la fait attendre ; tue la nuit (22 h à 7 h, heure de l'appareil), elle ne se dit pas le matin. Tests : `annonce.service.spec.ts`.
- Retour d'absence : `Core/retour/` (la case « En votre absence », posée par le menu au-dessus de toutes les pages) et `Services/retour.service.ts` : `GET /absence` toutes les 10 s, le résumé une seule fois par retour (`backAt`).
  La fermer se retient dans `localStorage`, pour cet appareil et ce compte. Muet dans les tests (`src/testing/providers.ts`), comme les alertes ; le vrai : `retour.component.spec.ts`.
- `Core/ambiances/` : la liste, ou le formulaire à sa place (`draft`). Une nouvelle ambiance part de l'état actuel des lampes ; aucune prise n'y est cochée d'office (« Éteindre : … », sans choix d'état).
  Pas de relecture chaque seconde : la page se relit après un enregistrement, une suppression et au retour dessus.
- `Core/regles/` : le mode absence, les pauses par pièce, les règles, les horaires et les réveils (`reveil.component`, `reveils.ts`), relus toutes les 5 s (le formulaire d'un horaire est à part, `horaire.component`, et partage l'`Action` de la page ; `moment.component` choisit une heure ou le soleil, `moments.ts` l'écrit en français ; `prevu.component` montre ce qui est prévu, `prevu.ts` en écrit les lignes et dit lesquelles se sautent, `toggleSkip` de la page le fait ; `air.component` est le formulaire d'une règle de prise, `airs.ts` ses bornes, les mêmes que `MEASURES` d'`air.model.js`) ; reprend la feuille de style des ambiances (la modifier touche aussi les comptes).
  `passages.component`, dans la case du mode absence : les pièces où prévenir si quelqu'un passe ; lit `AlerteService.passages` et reprend la feuille de style de `seuils.component`.
- `Core/robot/` : état, batterie et ordres, relus toutes les 5 s. `ORDERS` dit quels boutons servent dans chaque état.
- `Core/voix/` : `micro.component` (toucher, parler, toucher ; 8 s au plus ; ferme toujours le micro), `parler.component` (le bouton « Parler »
  et la réponse, posés par le menu par-dessus toutes les pages ; tous les ordres s'y disent) et la page `/voix` (apprendre ou effacer sa voix), ouverte depuis Lumos et Porte (`lien-voix.component`) : ni onglet, ni place dans l'en-tête.
  - Un réveil, une pause, un horaire à sauter ou une ambiance mal entendue proposés (`proposal`, dont `action` dit à quelle route le rendre) montrent « Confirmer » dans la réponse ; fermer, changer de page ou un autre ordre y renonce. Dans la page Règles, un réveil d'une seule fois ne peut qu'être supprimé.
  - `Services/voix.service.ts` tient l'état pour toutes les pages : `state` (relu à chaque changement de page), `reply` (la réponse montrée), `ordered` (un ordre vient d'être
    suivi). Une page qui montre ce qu'un ordre peut changer joint `ordered` à ses relectures, comme `Core/robot/`.
  - Changer de page efface la réponse, mais ne coupe ni une phrase en cours ni un ordre parti. Sur `/voix`, « Parler » attend que la voix soit apprise : jamais deux micros.
  - Le bas des pages se dégage du bouton par `--sous-parler` (`menu.component.scss`). La réponse est en `aria-live`, sans `role=status` : les pages ont déjà le leur.
  - Réponses lues à voix haute : `Services/parole.service.ts` (`speechSynthesis`), coupé au départ, case dans `/voix`, `readsAloud` dans `localStorage` (l'appareil, pas le compte : la déconnexion n'y touche pas).
    Seulement une voix française `localService` : les autres envoient le texte sur Internet. Tout micro passe par `listen` avant de s'ouvrir et `release` après (`micro.component`) ; entre les deux, `say` ne dit rien et ne garde rien.
    `parler.component` lit ce qui est fait (`done`), jamais la phrase entendue, puis l'erreur, à part. `toSpeech` dit en entier ce qui s'écrit court (« 2 h », « °C ») : une unité de plus dans une réponse de l'API s'y ajoute.
    La phrase vide dite par `listen` est pour Safari, qui ne laisse parler qu'une page ayant commencé pendant un appui. Pas vu : une vraie voix de téléphone, ni un iPhone.
    `hush` coupe tout ce qui se dit, alertes comprises : `parler.component` ne l'appelle donc que si une réponse est montrée.
  - Dans les tests, `src/testing/providers.ts` le rend muet, comme les alertes ; un test de la voix ou de la porte reprend le vrai.
  `Services/micro.service.ts` rend le WAV 16 kHz qu'attend l'API ; les tests le remplacent. Essai réel : Chromium avec
  `--use-fake-device-for-media-stream --use-file-for-fake-audio-capture=phrase.wav%noloop`.
- `Core/porte/` : l'état de la porte, son verrouillage automatique, la demande à confirmer, le téléphone et les dernières ouvertures, relus toutes les 2 s. « Ouvre
  la porte » se dit depuis toutes les pages ; un lien mène alors ici. `Services/telephone.service.ts` parle à WebAuthn (HTTPS ou `localhost`, pas `127.0.0.1`) ;
  les tests le remplacent. Essai réel : Chromium, `WebAuthn.addVirtualAuthenticator` (CDP), et le faux micro ci-dessus.
- `Core/journal/` : les lignes rangées par jour (`jours.ts`), relues toutes les 5 s ; « Voir plus » en demande cent de plus. Ouverte depuis Règles et Infos : ni onglet, ni place dans l'en-tête.
- `Core/durees.ts` : une durée en français (« 1 h 05 »), pour les minuteries et les pauses.
- `Core/action.ts` : un geste envoyé à l'API (un seul à la fois, délai, message de refus ou de panne ; `Refusal` : un refus de l'appareil lui-même), pour toute page qui en envoie.
