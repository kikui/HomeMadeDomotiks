# Commande vocale : les ordres, la grammaire, la mesure

Chemins relatifs à `API/`. Les questions posées à la maison : `voix-questions.md`. Sommaire : [CLAUDE.md](../CLAUDE.md).

- Commande vocale : `src/models/voix.model.js` (une voix par compte, empreintes en base, jamais de son ni de texte), en quatre morceaux :
  `src/voix/comprendre.js` (texte → ordre, sans modèle, avec `phrases.js` et `mots.js` ; `entendre.js` y joint la seconde écoute), `src/voix/local.js` (lance `ecoute.js`, le processus qui porte les modèles, et
  l'arrête après 10 min sans servir ; 400 Mo de mémoire, 5 à 10 s au premier ordre) et `src/voix/modeles.js` (adresses et empreintes des
  fichiers, dans `API/modeles`, hors dépôt). Modèles absents : l'API marche, les pages ne montrent rien de la voix.
  - Un ordre n'est fait que d'une voix apprise (`recognize`, cosinus ≥ `SAME_VOICE`), quel que soit le compte connecté ; seule exception,
    « verrouille la porte ». Pour ouvrir la porte, une voix ne suffit pas : elle s'enregistre et s'imite, et une voix étrangère passe 4 fois sur 1 000.
  - `comprendre.js` : chaque mot doit avoir une place, sinon refus (« Je ne connais pas… »). Garder cette règle : c'est elle qui donne
    0 mauvais ordre. Un mot de plus : dans les listes du haut, écrit normalement (`list` retire accents et lettres doublées).
  - Pièces (`lamp.room`, dite par la carte) : `findRooms` les reconnaît à leurs mots exacts (jamais à peu près : « ballon » vaut presque « salon »), et
    `doubtRooms` exige alors la forme d'un ordre, car une pièce se dit dans bien des phrases qui n'en sont pas. Toute façon de parler ajoutée là
    s'ajoute aussi aux phrases refusées de `test/voix.test.js`. Le nom entier d'une lampe (« lumière du salon ») passe avant la pièce.
  - `src/voix/phrases.js` : robot, départ, retour. Des phrases entières (`whole`), écrites comme les rend `wordsOf` (`mots.js` : ni
    accents, ni lettres doublées, donc « pase », « comence »). Rien ne peut suivre : « je m'en vais me coucher » n'est pas un départ. Le nom exact d'une
    ambiance passe avant. Une façon de dire de plus : une forme ici, et la phrase normale qui lui ressemble dans les refus de `test/voix.test.js` et dans `TRAPS`.
  - Prises (« allume le ventilateur ») : `src/voix/prises.js`, des phrases entières et des noms exacts (`KIND_NAMES`, ou le nom donné par la carte), jamais à peu près : « l'humidificateur » vaut presque « le déshumidificateur ». Lu par `read` après une ambiance exacte et le robot, avant tout nom approchant,
    jamais avec un mot de `REFUSED`. Les ordres sont d'un type à part (`plugs`, `Prise.order`) : une prise n'entre jamais dans `lamps`, donc « allume tout » ne peut pas y toucher. « Mais » (« mets ») ne vaut que devant « … en marche », « était » (« éteins ») qu'au tout début ; « active » et « mets le ventilateur » seul sont hors des formes, exprès. Un genre de prise de plus dans `KINDS` : son nom dans `KIND_NAMES`.
  - Minuteries (« éteins le salon dans 30 minutes ») : `src/voix/durees.js` lit la durée, entière ou rien ; `findDelayedOff` la retire et comprend le reste comme un ordre
    d'éteindre, verbe en tête (« le salon s'éteint dans… » est un constat), avec une lampe, une pièce ou une prise nommée (jamais mélangées ; « arrête » ne vaut que pour une prise). Le risque est d'éteindre tout de suite : `isTimed`
    marque un refus où un temps a été dit, et la seconde écoute (`entendre.js`) ne peut alors donner qu'une minuterie. `findCancel` : « annule la minuterie ».
    « Allume le ventilateur pendant 30 minutes » : `findTimedOn`, une prise seulement. Le risque est d'allumer sans fin : « pendant », ou « pour » avant un nombre, rend aussi `isTimed`.
  - Réveils (« réveille-moi à 7 heures ») : `src/voix/reveils.js` lit la phrase, l'heure et le jour, sans connaître l'heure qu'il est ; `src/voix/reveiller.js` choisit le jour et la lampe. Une heure mal entendue l'est
    aussi à la seconde écoute (mesuré, quatre écoutes) : régler ou couper n'est donc jamais fait par la voix, seulement proposé (`proposal`), et fait par `confirm` quand la page le rend. Ne pas sauter cette étape.
    Seul « arrête le réveil » agit tout de suite. `isAlarm`, `isNoAlarm` : la seconde écoute ne peut alors donner qu'un réveil, ou que l'annuler.
  - Pauses (« pas d'automatismes au salon pendant deux heures ») : `src/voix/pauses.js` lit la phrase, la pièce et la durée (les deux obligatoires) ; `src/voix/suspendre.js` propose la pause (`proposal`, `confirm`), jamais
    faite par la voix seule : « huit heures » s'entend « dix heures ». Reprendre est immédiat. « Active les règles » est refusé exprès (fin de « désactive »). `isPause`, `isNoResume` : la seconde écoute ne peut alors donner que cela, et jamais une
    reprise après un « pas » ou une durée. « Pause » s'entend « pose ». Les pièces viennent des lampes, des capteurs et des règles (`rooms`).
  - « Mais bonne nuit » (`isUnsure`, « mais » juste avant le nom) : « mets » ou « remets », le texte ne le dit pas. `src/voix/lancer.js` la propose (`proposal`), `confirm` la lance. Ne jamais la lancer directement, même si la seconde écoute entend « mets » ; « de bonne nuit »
    (« pas de… ») reste refusé pour de bon.
  - Ambiance un peu déformée (« peux-tu danser bonne nuit », « passe un monde soirifisme ») : `src/voix/rapprocher.js`, appelé par `entendre.js` après deux refus non définitifs, la propose comme « mais bonne nuit », jamais ne la lance. Le nom ou le
    verbe doit être bien entendu, pas aucun des deux, et la phrase garder la forme de `isLaunchAround` (`comprendre.js`). Un « pas » ou un temps dans une seule des deux écoutes : rien. Seul, sans « lance » ni « mode », un nom à peu près n'est aussi que proposé (`isUnsure`). Les seuils sont réglés sur 320 lancements dits : les changer, c'est refaire `ambiances --fois 10` et `pieges`.
  - « Bonne nuit » dit seul et entendu « donne-lui », « l'ennui » ou « le nuit » : `guessGoodNight` (`rapprocher.js`), pour cette ambiance-là seulement (sans autre nom qui contient « nuit »), la propose comme ci-dessus. La phrase entière doit s'y réduire, et chaque écoute aussi (ou être vide) : « donne-lui la lampe » ou « je m'ennuie » à une seule écoute, et rien n'est proposé.
    Une forme de plus : dans `NEAR_GOOD_NIGHT`, relevée par la mesure (`demo --fois 40`), et la phrase normale qui lui ressemble dans les refus de `test/voix.test.js` et dans `TRAPS`. « La nuit » n'y est pas, exprès : elle se dit vraiment, et reçoit un conseil.
  - « Éteins le salon » mal entendu (« il sent le salon », « et ça le salon », « éteint le salon et ») : `guessRoomsOff` (`rapprocher.js`), après deux refus non définitifs, rend `roomsOff` ; `src/voix/eteindre.js` propose la pièce, `confirm` (`POST /lumos/confirm`) l'éteint. Ces phrases se disent vraiment : ne jamais les mettre dans `MISHEARD`.
    Un début de plus : dans `NEAR_OFF`, relevé par la mesure (`pieces --fois 10`), et le constat qui lui ressemble dans les refus de `test/voix.test.js` et dans `TRAPS`.
  - Horaires sautés (« pas de Bonne nuit ce soir », « rétablis l'aspirateur demain ») : `src/voix/sauts.js` lit la phrase, ce qui se lance et le jour ; `src/voix/sauter.js` cherche les lancements dans `Horaire.findUntil`, les propose (`proposal`), et `confirm`
    passe par `Horaire.setSkipped`. Le jour est obligatoire, exprès : « remets bonne nuit » s'entend « mets bonne nuit », qui lance ; avec un jour, aucun ordre immédiat ne se comprend. `isSkip`, `isNoRestore` : la seconde écoute ne peut alors donner que cela, et jamais rétablir après un « pas ».
    `isHalfAmbiance` (`comprendre.js`) : « de bonne nuit », le reste d'un « pas de… », refusé sans réécouter ; « mais bonne nuit », le reste d'un « remets… » ou un « mets », seulement proposé (`isUnsure`). « Désactive » et « active » sont hors des listes, exprès : l'un finit comme l'autre.
  - Lancer une ambiance : `isLaunch` (`comprendre.js`) demande la forme d'un ordre autour de son nom, même exact ; des mots de `FILLER` ne suffisent pas (« est-ce que bonne nuit est… », « bonne nuit et à… »,
    « j'ai lancé bonne nuit » la lançaient). Une façon de dire de plus : dans `WISH`, `LAUNCHES` ou `THE`. Le test coupe chaque phrase refusée après chaque mot : y ajouter la phrase normale qui lui ressemble.
    Refusé pour de bon, car la seconde écoute n'entendrait peut-être que le nom. Dans une question ou un horaire à sauter, le nom seul se lit (`isOrder: false`). Pareil pour une lampe : « le chevet est bleu » et « le chevet bleu » sont des constats, « le chevet en bleu » un ordre (`isDescription`).
  - `LOST_END` (`comprendre.js`) : le petit mot que la reconnaissance ajoute souvent à la fin (« … répondent à », « … s'éteint et ») est retiré d'une question, jamais d'un ordre : il a peut-être perdu sa suite.
  - Pas compris : le même son est réécouté une fois, avec un silence de départ plus court (`isSecond`). Jamais après un « pas », un « sauf »… (`isFinal`), sauf dans une question.
  - Encore à redire : `src/voix/conseiller.js` (`advise`, appelé par `entendre.js`) ajoute au refus la tournure qui s'entend mieux (`order.advice`, seconde ligne de `message`), pour un retour ou une ambiance (`nearAmbiance`). Ne conseiller qu'une tournure mesurée
    meilleure (`--fois 10` : 12 essais ne départagent pas), et garder le silence après un « pas », une question ou un temps. Un refus `isFinal` sans seconde écoute n'en a pas : sa raison dit déjà quoi dire. La mesure écrit le conseil derrière chaque phrase perdue.
  - `MISHEARD` (`comprendre.js`) : les confusions relevées, essayées seulement après un refus. Un vrai mot (« banque », « cheval ») n'y est corrigé
    qu'après un verbe d'ordre. « On monte le chevet » et « on demande le chevet » se disent vraiment : laissés à redire, même si « augmente le chevet » s'entend ainsi. Une couleur devant la lampe, sans verbe
    (« au blanc de chevet », `isDescription`), ne règle rien : c'est « augmente » mal entendu. En ajouter une : ajouter aussi à `TRAPS` (`mesurer-voix.js`) la phrase normale qui lui ressemble, puis mesurer.
  - Mesurer ce qu'on change, sans script à part : `npm run voix:mesurer -- <parties>` (`--liste` les donne), puis `--neufs` une fois la mise au point finie. Une liste de phrases de plus : une ligne
    `spoken(…)` dans `PARTS` (`mesurer-voix.js`) et son nom dans les exports ; un essai refuse une liste sans partie. Ajouter `pieges` si la grammaire accepte plus qu'avant.
    Un autre essai vérifie que, telles qu'écrites, les phrases à comprendre le sont et que les pièges sont refusés : un piège devenu une vraie question quitte `TRAPS`, sinon sa réponse compte comme un ordre parti.
    `ecoutes-mesure.js` : le texte entendu de chaque son, gardé dans `modeles/mesure/ecoutes.jsonl`. Après un changement de grammaire, la mesure relit les mêmes textes en moins d'une minute ; seuls `ecoute.js`, `modeles.js` ou `wav.js` changés (`LISTENING`), ou `--neufs`, font réécouter.
    Toute la mesure sur des sons neufs : une heure environ (5 700 sons à dire, puis à écouter deux fois pour ceux pas compris).
    `reprise-mesure.js` : la mesure en cours, écrite phrase par phrase dans `modeles/mesure/en-cours-*.jsonl`. Elle vaut pour la même demande et le même code (`CODE`) : toucher à `src/voix` ou au script la fait
    recommencer, sons neufs compris (mais pas réécouter). Un résultat gardé est du JSON : y mettre ce que l'ordre fait (`done`), jamais l'ordre lui-même.
    `isGarbled` : un son bien trop long pour sa phrase (la voix gilles bafouille sur les plus courtes) est raté par la synthèse, ni écouté ni compté ; la mesure écrit lesquels. Seule la durée décide, jamais ce qui a été entendu. Les chiffres d'avant le 2 janvier 2027 les comptaient « à redire ».
    Avant de corriger une phrase « entendue » vide ou sans rapport, regarder la durée du son et quelle voix la dit. Une troisième écoute autrement préparée a été essayée : elle ne rend rien de plus, et donnerait au bruit une chance de plus.
  - `mesurer-voix.js` : 1 Go de mémoire environ (`--expose-gc` et `freeMemory` : la synthèse aussi ne rend ses sons qu'au ramasse-miettes), jamais deux à la fois. Arrêté ou tué faute de mémoire : relancer la même commande, il reprend. Un flux de sherpa n'est rendu que par `global.gc()` (`--expose-gc`) : sans lui, 2 Go par processus.
  - Changer de modèle, de seuil ou de silence ajouté : refaire `npm run voix:mesurer` et les chiffres du README. Le tableau vient d'une seule mesure, tout avec le même code : une ligne de plus se mesure avec les autres (`--neufs` sur sa partie, puis tout, sans réécouter). Changer de modèle
    d'empreinte : changer aussi `SPEAKER_MODEL`, les voix sont alors à réapprendre.
  - Vérifier la licence de tout nouveau modèle : ceux de NVIDIA NeMo sur NGC, aussi bons, n'en ont pas une libre.
