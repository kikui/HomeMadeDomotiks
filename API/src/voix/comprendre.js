// Du texte entendu à l'ordre, sans modèle : des mots connus, et une règle de prudence. Chaque mot doit avoir trouvé sa place,
// sinon rien ne part : « éteins la radio » ne doit pas éteindre les lampes.

const { findRecap } = require('./bilans');
const { findClimate } = require('./climat');
const { findDelays, findSpans, isDoubtful, soundsTimed, spaced } = require('./durees');
const { findWindow } = require('./fenetres');
const { distance, list, quote, rawWordsOf, roomKey, wordsOf } = require('./mots');
const { AFTER, BEFORE, findPhrase } = require('./phrases');
const { findPause, soundsNoResume, soundsPause } = require('./pauses');
const { findPresence } = require('./presences');
const { findPlugOrder, readPlugs } = require('./prises');
const { findQuestion, soundsAsked } = require('./questions');
const { findAlarm, soundsAlarm, soundsNoAlarm } = require('./reveils');
const { findSkip } = require('./sauts');
const { findVisits } = require('./visites');

// Ce qui n'ajoute rien à l'ordre.
const FILLER = list(`le la les l un une des du de d au aux a en dans sur et ma mon mes sa ses ta ton tes notre nos ce cette cet ces s y
    il te vous me moi toi nous plait plais stp merci bonjour salut peux peut tu pouvez pourrais pourriez veux veuillez voudrais aimerais
    je j que qu maintenant tout de suite ici est soit sont soient etre pour peu niveau couleur couleurs ton besoin ai faut dois pouvons
    vos donne donner donnez moi legerement`);
// Une condition, une heure, une exception, un refus : plutôt ne rien faire que faire à moitié.
const REFUSED = list(`ne n pas jamais tard sauf si quand lorsque apres avant seconde secondes minute minutes heure heures demain soir
    sinon puis ensuite alors`);
const TIME = list('seconde secondes minute minutes heure heures');
const LIGHTS = list('lumiere lumieres lampe lampes eclairage eclairages ampoule ampoules luminosite intensite puissance');
const EVERYWHERE = list('tout toute toutes tous partout maison appartement');
const LAUNCH = list('lance lancer lancez lancement mets met mais mettre mettez active activer activez demarre demarrer demarrez passe passer passez ambiance mode scene');
const CHANGE = list(`mets met mais mele mettre mettez regle regler reglez change changer changez passe passer passez rends rend rendre rendez
    tourne tourner tournez colore colorer fais fait faire modifie modifier modifiez`);

const VERBS = [
    // « Éteins » s'entend souvent « était » ou « il teint ».
    // Formes entières seulement : « éteintouf la bande » était « éteins tout sauf la bande ».
    ['off', /^(etei(n[ts]?|ntes?|ndre|nd[sz]?|ndez|gn(e|es|ez|ent)|s|t)?|etin[ts]?|etain[ts]?|etai(t|ent)|tein[ts]?|etegn(e|es|ez)|ferme[rz]?|coupe[rz]?)$/],
    ['on', /^(r?alum|eclaire[rz]?$)/],
    ['up', /^(augment|monte[rz]?$|eclairci)/],
    ['down', /^(bais|diminu|tamis|atenu|redui|asombri)/],
];
const STRONGER = list('fort forte fortes lumineux lumineuse lumineuses clair claire claires brillant brillante brillantes vif vive vives');
const WEAKER = list('sombre sombres faible faibles doux douce douces fonce foncee');

const COLORS = [
    ['rouge', '#ff0000', /^rouges?$/], ['vert', '#00ff00', /^(verte?s?|veres?)$/], ['bleu', '#0000ff', /^bleue?s?$/],
    ['jaune', '#ffd000', /^jaunes?$/], ['orange', '#ff7a00', /^oranges?$/], ['violet', '#7a00ff', /^(violet|violete|mauve)s?$/],
    ['rose', '#ff4fa0', /^roses?$/], ['turquoise', '#00ffc8', /^turquoises?$/], ['blanc', '#ffffff', /^blan(c|che)s?$/],
];

const NUMBERS = new Map(Object.entries({
    zero: 0, deux: 2, trois: 3, quatre: 4, cinq: 5, six: 6, sept: 7, huit: 8, neuf: 9, dix: 10, onze: 11, douze: 12, treize: 13,
    quatorze: 14, quinze: 15, seize: 16, vingt: 20, vingts: 20, trente: 30, quarante: 40, cinquante: 50, soixante: 60, cent: 100,
}));
const STEP = 25;
const LOWEST = 5;

// « pour cent » et « pourcent » : le nombre écrit juste avant, en chiffres ou en lettres. Rend sa valeur et les mots pris.
function readPercent(words) {
    let at = words.findIndex((word, i) => /^pourcents?$/.test(word) || (word === 'pour' && /^cents?$/.test(words[i + 1] ?? '')));
    if (at === -1) return null;
    const taken = words[at] === 'pour' ? [at, at + 1] : [at];
    let value = 0;
    const parts = [];
    while (--at >= 0) {
        const word = words[at];
        const number = /^\d+$/.test(word) ? Number(word) : word === 'un' ? 1 : NUMBERS.get(word);
        if (number === undefined && !(word === 'et' && parts.length > 0)) break;
        taken.push(at);
        if (number !== undefined) parts.unshift(number);
    }
    if (parts.length === 0) return null;
    // « quatre vingt dix » : 4 × 20 + 10.
    for (const part of parts) value = part === 20 && value === 4 ? 80 : value + part;
    return { value, taken, isStep: words[at] === 'de' };
}

// Comme ça se prononce, à peu près : les finales muettes tombent, « ph » et « f » se valent.
const sound = (words) => words.map((word) => word.replace(/ph/g, 'f').replace(/qu/g, 'k').replace(/c(?=[eiy])/g, 's').replace(/c/g, 'k')
    .replace(/y/g, 'i').replace(/(.{2,}?)(e[sr]|ez|[estdxz])+$/, '$1')).join('');
// 0 : rien à voir ; 1 : pareil. Un nom très court doit être exact, il ressemblerait à trop de mots.
function likeness(heard, name) {
    const [a, b] = [sound(heard), sound(name)];
    if (a === b) return heard.join(' ') === name.join(' ') ? 1 : 0.99;
    if (Math.min(a.length, b.length) < 4) return 0;
    return 1 - distance(a, b) / Math.max(a.length, b.length);
}
const CLOSE_ENOUGH = 0.8;
// Un peu moins : tout le reste de la phrase doit déjà parler d'une ambiance (« soirée fine » pour « soirée film »).
const CLOSE_AMBIANCE = 0.75;
const SAME_SOUND = 0.99;

// La porte : rien d'autre dans la phrase, et les mots exacts. « Fermer » la porte, c'est la verrouiller.
const DOOR = list('porte entree serrure verrou maison appartement');
const DOOR_NAMES = list('porte serrure verrou');
const KEY = list('cle clef cles');
const OPEN = /^(ouvr(e|es|ir|ez)|deverouil(e|es|er|ez))$/;
const LOCK = /^(ferm(e|es|er|ez)|verouil(e|es|er|ez))$/;

// « Déverrouille » s'entend « je verrouille », « des verrouille » ou « le verrouille » : le contraire de ce qui est dit, donc rien.
// « J'ai verrouillé la porte » : c'est fait ; « il verrouille la porte » : un constat ; « j'ai fermé » s'entend aussi « et fermez ».
const HALF_UNLOCK = list('je de des ai et le la les il');

function findDoor(words) {
    if (words.some((word, i) => LOCK.test(word) && HALF_UNLOCK.has(words[i - 1]))) return null;
    const isLock = words.some((word) => LOCK.test(word));
    if (isLock === words.some((word) => OPEN.test(word)) || !words.some((word) => DOOR_NAMES.has(word)) || UNFINISHED.has(words.at(-1))) return null;
    // « La porte est fermée » : un constat, ou une question mal entendue. Un ordre dit le verbe d'abord.
    if (words.findIndex((word) => DOOR_NAMES.has(word)) < words.findIndex((word) => OPEN.test(word) || LOCK.test(word))) return null;
    const isKnown = (word) => OPEN.test(word) || LOCK.test(word) || DOOR.has(word) || (isLock && KEY.has(word)) || (FILLER.has(word) && !REFUSED.has(word));
    return words.every(isKnown) ? { type: 'door', action: isLock ? 'lock' : 'open' } : null;
}

// Ce que la reconnaissance écrit pour un ordre dit normalement (relevé par `npm run voix:mesurer`), simplifié comme par wordsOf. N'y
// mettre que ce qui, dans une phrase entière, ne peut pas vouloir dire autre chose.
const MISHEARD = [
    [/^vers ou il aporte\b/, 'verrouille la porte'],
    [/^des verous (eut|eux|et) la porte$/, 'deverrouille la porte'],
    [/^((et|il) )?(steint|eint|feint)\b/, 'eteins'], [/^(estin|instin|peteins?|etant)\b/, 'eteins'],
    [/^(et|les) tintous?$/, 'eteins tout'],
    [/^daise\b/, 'baisse'],
    // « Augmente » : des mots qui n'existent pas, ou pas devant une lampe. Rien après elle : « on monte le chevet dans la chambre » la déplace.
    // « On monte » et « on demande » se disent vraiment : ils restent à redire.
    [new RegExp(`^(?:aug[ue]mente|aubumente|au[gb]lante|(?:au|re)dement|on m(?:en|ain)te|aux? (?:demandes?|demand|demains?|de menthe))(?= l(?:e|a|es) \\S+${AFTER}$)`), 'augmente'],
    // « Lance le robot », et rien d'autre : « lancent leur robot » a perdu son sujet, « lance la balle au robot » n'est pas pour lui.
    [new RegExp(`^(?:lance|lince) (?:(?:le|les|un|nos|vos|leurs?|au) )?robot(?:s|eur)?(?=${AFTER}$)`), 'lance le robot'],
    [/\bl abandon\b/, 'la bande en'], [/\bl abande\b/, 'la bande'], [/\bla banc en\b/, 'la bande en'],
    // De vrais mots : seulement après un verbe d'ordre. « La banque est fermée » et « le cheval est blanc » ne règlent aucune lampe.
    [/^(alume|etein[st]?|baise)\b(.*) banque\b/, '$1$2 bande'], [/^(alume|etein[st]?|etait|baise|regle|augmente)\b(.*) cheval\b/, '$1$2 chevet'],
    [/^(?:etein[st]?|etaient) (toutes les) langues?$/, 'eteins $1 lampes'],
    [/^lance ou ambiance\b/, 'lance l ambiance'], [/\bambiance ou\b/, 'ambiance'], [/\bambiant\b/, 'ambiance'],
];

// Où ce nom est dit dans la phrase : { score, taken }, ou null.
function find(name, words, { isFree = () => true, closeEnough = CLOSE_ENOUGH } = {}) {
    let best = null;
    for (let size = Math.max(1, name.length - 1); size <= name.length + 1; size++) {
        for (let at = 0; at + size <= words.length; at++) {
            const taken = Array.from({ length: size }, (_, i) => at + i);
            if (!taken.every(isFree)) continue;
            const score = likeness(words.slice(at, at + size), name);
            if (score >= closeEnough && score > (best?.score ?? 0)) best = { score, taken };
        }
    }
    return best;
}

// Une phrase qui finit là-dessus a perdu sa fin : « allume la lampe de » n'est pas « allume les lampes ».
const UNFINISHED = list('le la les l un une des du de d au aux a en dans sur et ma mon mes pour est sont ce c que qu il');

const refuse = (reason) => ({ type: 'refused', reason });
// Une condition ou un refus a été entendu : réécouter ou corriger la phrase pourrait le perdre en route.
const refuseForGood = (reason) => ({ ...refuse(reason), isFinal: true });

// « Pas de bonne nuit » s'entend « de bonne nuit » : le contraire d'un lancement. « Passe une bonne nuit » est un souhait. Réécoutés, ils
// pourraient perdre ce mot : refusés pour de bon. « Mais » n'est un doute que pour un horaire à sauter ; pour un ordre, voir isUnsure.
const HALF_SAID = list('de d du des mais');
// « Mais bonne nuit » : « mets bonne nuit », presque toujours, ou « remets bonne nuit ». L'ambiance n'est que proposée (lancer.js).
// De même « une bonne nuit » (« passe une bonne nuit »), et un nom seulement ressemblant que rien n'annonce : « boîte de nuit » s'entend « une nuit ».
const isUnsure = (words, { taken, score }) => ['mais', 'une'].includes(words[taken[0] - 1])
    || (score < SAME_SOUND && !words.slice(0, taken[0]).some((word) => LAUNCH.has(word)));
const isHalfAmbiance = (words, at) => (at === 1 && HALF_SAID.has(words[0])) || (/^pase[rsz]?$/.test(words[at - 2] ?? '') && words[at - 1] === 'une');

// Autour du nom d'une ambiance, la forme d'un ordre, pas seulement des mots connus : « est-ce que bonne nuit est… » est une question coupée,
// « bonne nuit et à… » un au revoir, « j'ai lancé bonne nuit » un constat, « lance bonne nuit dans… » a perdu son heure.
const MOOD = '(?:ambiance|mode|scene)(?: d[eu]?)?';
const WISH = `(?:(?:et|merci|maintenant|tout de suite) )*${BEFORE}(?:(?:(?:est ce que )?(?:tu|vous) (?:peut|veux|pourais|pouriez)|(?:peut?|pouriez) (?:tu|vous)|je (?:veux|voudrais)|j aimerais|il (?:me |nous )?faut) )?(?:(?:me|nous) )?`;
const LAUNCHES = '(?:(?:lance|demare|pase|active)[rsz]?|lancement|mets?|mais|metez|metre)(?: (?:moi|nous))?(?: (?:maintenant|tout de suite))?';
const THE = '(?:en )?(?:(?:le|la|l|les|une?|cete|sa|ma|mon|notre) )?';
const BEFORE_NAME = new RegExp(`^${WISH}(?:(?:${LAUNCHES} )?${THE}${MOOD} |${LAUNCHES} ${THE}${MOOD} en |${LAUNCHES} ${THE}|(?:une )?)$`);
const AFTER_NAME = new RegExp(`^${AFTER}$`);
const isLaunchAround = (before, after) => BEFORE_NAME.test(before.map((word) => `${word} `).join('')) && AFTER_NAME.test(after.map((word) => ` ${word}`).join(''));
const isLaunch = (words, { taken }) => isLaunchAround(words.slice(0, taken[0]), words.slice(taken.at(-1) + 1));
// Pour une ambiance à proposer (rapprocher.js).
Object.assign(exports, { isLaunchAround, likeness });

// isOrder : la phrase entière doit lancer l'ambiance ; sinon, ce ne sont que les mots qui la nomment, dans une question ou un horaire à sauter.
function findAmbiance(words, ambiances, closeEnough, { isOrder = true } = {}) {
    const found = ambiances.map((ambiance) => ({ ambiance, ...find(wordsOf(ambiance.name), words, { closeEnough }) }))
        // Le reste ne doit être que « lance l'ambiance … ».
        .filter(({ taken }) => taken && words.every((word, i) => taken.includes(i) || LAUNCH.has(word) || (FILLER.has(word) && !REFUSED.has(word))))
        .sort((a, b) => b.score - a.score || b.taken.length - a.taken.length);
    if (found.length === 0) return null;
    if (found[1]?.score === found[0].score && found[1].taken.length === found[0].taken.length) {
        return refuse(`Plusieurs ambiances ressemblent à ça : ${found[0].ambiance.name}, ${found[1].ambiance.name}.`);
    }
    const unsure = isOrder && isUnsure(words, found[0]);
    if ((words[found[0].taken[0] - 1] !== 'mais' && isHalfAmbiance(words, found[0].taken[0])) || (isOrder && !isLaunch(words, found[0]))) return refuseForGood(`Pour lancer cette ambiance, dites « lance l’ambiance ${found[0].ambiance.name} ».`);
    return { type: 'ambiance', id: found[0].ambiance.id, name: found[0].ambiance.name, ...(unsure && { isUnsure: true }) };
}

// Un « si » au milieu n'est qu'un bruit (« peux-tu dans si bonne nuit ») ; au début, une condition.
exports.saysRefused = (text) => wordsOf(text).some((word, i) => REFUSED.has(word) && !(word === 'si' && i > 0));

// L'ambiance dont une phrase refusée parle sans doute, pour conseiller comment la redire (conseiller.js) ; jamais pour la lancer. Son nom à peu près, dans
// une phrase courte (« peux-tu danser bonne nuit »), ou un seul de ses mots et rien d'autre (« la nuit »). Null si aucune, ou plusieurs.
const MAX_ORDER_WORDS = 7;
exports.nearAmbiance = function (text, ambiances) {
    // « Bonne nuit » s'entend surtout « donne-lui », et « lance bonne nuit » « l'ennui » : ce n'est l'ordre de rien ici.
    const words = wordsOf(text).join(' ').replace(/^done (?:lui|nous?)(?= s il|$)|^l enui$/, 'bone nuit').split(' ');
    // Déjà dite ainsi : le conseil la répéterait.
    if (words.length > MAX_ORDER_WORDS || /^lan[cs]\w* l ambian/.test(words.join(' '))) return null;
    const isEmpty = (word) => LAUNCH.has(word) || FILLER.has(word);
    const isPart = (name) => {
        const rest = words.filter((word) => !isEmpty(word));
        return rest.length === 1 && rest[0].length >= 4 && name.includes(rest[0]);
    };
    const near = ambiances.filter(({ name }) => find(wordsOf(name), words, { closeEnough: CLOSE_AMBIANCE }) || isPart(wordsOf(name)));
    return near.length === 1 ? near[0] : null;
};

const isCommon = (word) => LIGHTS.has(word) || FILLER.has(word) || word === 'led' || word === 'leds';
// Sans les mots courants du début et de la fin : « chevet », « salle de bain ».
const coreOf = (name) => name.slice(name.findIndex((word) => !isCommon(word)), name.findLastIndex((word) => !isCommon(word)) + 1);

// Les lampes nommées, sans les mots « lampe », « de »… de leur nom : « chevet » suffit pour « Lampe de chevet ».
// Rend une liste par nom dit : [[lampe], [lampe, sa jumelle d'une autre carte]].
function findLamps(words, lamps, used) {
    const roomKeys = new Set(lamps.map(({ room }) => roomKey(wordsOf(room ?? ''))));
    const isFree = (i) => !used.has(i);
    const candidates = lamps.flatMap((lamp) => {
        const full = wordsOf(lamp.name);
        // Le nom entier ne compte qu'exact : « lumière du balcon » ressemble trop à « lumière du salon ».
        return [
            { lamp, name: full, closeEnough: 1 },
            { lamp, name: coreOf(full) },
            { lamp, name: wordsOf(lamp.id) },
        // Le nom d'une pièce désigne la pièce, à ses mots exacts (findRooms).
        ].filter(({ name }) => !name.every(isCommon) && !roomKeys.has(roomKey(name)));
    });
    const groups = [];
    for (;;) {
        const hits = candidates.map(({ lamp, name, closeEnough }) => ({ lamp, ...find(name, words, { isFree, closeEnough }) })).filter((hit) => hit.taken)
            .sort((a, b) => b.taken.length - a.taken.length || b.score - a.score);
        if (hits.length === 0) return groups;
        // Deux lampes du même nom, sur deux cartes : les deux.
        groups.push([...new Set(hits.filter(({ taken, score }) => score === hits[0].score && taken.join() === hits[0].taken.join())
            .map(({ lamp }) => lamp))]);
        hits[0].taken.forEach((i) => used.add(i));
    }
}

// Les pièces dites, dans l'ordre : [{ name, words, lamps, at, end }]. Leurs mots sont pris, sauf dans le nom entier d'une lampe
// (« lumière du salon » : elle seule, si c'est son nom).
function findRooms(words, lamps, used) {
    const rooms = new Map();
    for (const lamp of lamps) {
        const name = wordsOf(lamp.room ?? '');
        if (name.every((word) => isCommon(word) || EVERYWHERE.has(word))) continue;
        const key = roomKey(name);
        if (!rooms.has(key)) rooms.set(key, { name: lamp.room, words: name, lamps: [] });
        rooms.get(key).lamps.push(lamp);
    }
    const names = lamps.map((lamp) => wordsOf(lamp.name));
    const isLampName = (at, end) => names.some((name) => name.length > end - at
        && words.some((_, i) => i <= at && i + name.length >= end && name.every((word, j) => word === words[i + j])));
    const found = [];
    for (let size = Math.max(0, ...[...rooms.values()].map((room) => room.words.length)) + 1; size > 0; size--) {
        for (let at = 0; at + size <= words.length; at++) {
            const end = at + size;
            const room = rooms.get(roomKey(words.slice(at, end)));
            const taken = Array.from({ length: size }, (_, i) => at + i);
            // « salon la » n'est pas une pièce : un mot de plus ou de moins au plus, celui que la reconnaissance a coupé ou collé.
            if (!room || Math.abs(size - room.words.length) > 1 || taken.some((i) => used.has(i)) || isLampName(at, end)) continue;
            taken.forEach((i) => used.add(i));
            found.push({ ...room, at, end });
        }
    }
    return found.sort((a, b) => a.at - b.at);
}

// Une pièce se dit dans bien des phrases qui ne sont pas des ordres : « il était dans le salon », « monte dans la chambre », « ferme le
// garage », « le salon est allumé ». Dès qu'une pièce est dite, la phrase doit donc avoir la forme d'un ordre.
const ARTICLE = list('le la l les ma mon mes ta ton tes notre nos votre vos cette ce cet');
const PREPOSITION = list('du de d des dans au aux a en sur pour');
const ORDER_VERB = /^(etei(n|nt|n?s|nds?|ndre|ndez|gne[sz]?)|r?alume[rsz]?|eclaire[rz]?|tamise[rz]?)$/;
const SHUT = /^(ferme[rz]?|coupe[rz]?)$/;
const STATE = list('est sont soit soient etre y');
const GLOW = list('lumiere lumieres luminosite intensite eclairage eclairages');
const ONE_LAMP = list('lampe ampoule');
const ALL = list('tout toute toutes tous');
const HOUSE = list('partout maison appartement');

// Rend null si c'est bien un ordre pour ces pièces, sinon la raison du refus.
function doubtRooms(words, { rooms, named, isName, verbs, color, level, percent }) {
    const [room] = rooms;
    const example = `Pour toute une pièce (${room.name}), dites « allume », « éteins » ou « baisse la lumière », puis la pièce.`;
    const has = (set) => words.some((word, i) => !isName(i) && set.has(word));
    const before = (i) => words[i - 1];

    // Un constat, pas un ordre : « le salon est allumé », « il y a… », « il était… », « j'ai éteint… ».
    if (words.some((word, i) => !isName(i) && ((STATE.has(word) && words[i + 1] !== 'ce')
        || (word === 'il' && !['te', 'vous', 'faut', 'me', 'plait'].includes(words[i + 1])) || (word === 'ai' && words[i + 1] !== 'besoin')))) return example;
    if (has(HOUSE)) return 'Une pièce, ou toute la maison : un seul ordre à la fois.';

    const saysGlow = has(GLOW);
    const saysAll = words.some((word, i) => ALL.has(word) && words[i + 1] !== 'de');
    const saysLight = saysGlow || saysAll || named || words.some((word, i) => !isName(i) && LIGHTS.has(word) && word !== 'puisance');
    // De quoi parle le verbe : la pièce, la lumière, une lampe nommée. Il vient avant (« lumière du salon allumée » n'est pas un ordre).
    const lastObject = words.findLastIndex((word, i) => isName(i) || LIGHTS.has(word));
    const explicit = words.flatMap((word, i) => !isName(i) && VERBS.some(([, pattern]) => pattern.test(word)) ? [i] : []);
    for (const i of explicit) {
        // « Éteins », mal entendu (« était le salon ») : au début, et devant ce qu'il éteint.
        const isMisheard = i === 0 && ARTICLE.has(words[1]) && VERBS[0][1].test(words[0]) && !SHUT.test(words[0]);
        const isClear = ORDER_VERB.test(words[i]) || isMisheard || (saysLight && SHUT.test(words[i]))
            // Baisser ou monter : la lumière. Seuls, ce peut être le son, un volet, ou l'escalier (« monte la lampe dans la chambre »).
            || ((saysGlow || (named && !/^monte/.test(words[i]))) && VERBS.slice(2).some(([, pattern]) => pattern.test(words[i])));
        if (!isClear || i > lastObject || ['j', 'je', 'a', 'ai'].includes(before(i))) return example;
    }
    if (verbs.has('off') && explicit.length === 0) return example;

    // Ce qui précède chaque pièce : « [et] [dans] le salon ».
    for (const [n, { at }] of rooms.entries()) {
        let i = at - 1;
        while (ARTICLE.has(words[i])) i--;
        const isInside = PREPOSITION.has(words[i]);
        while (PREPOSITION.has(words[i]) || ARTICLE.has(words[i])) i--;
        // « Éteins dans le salon » a perdu un mot ; « éteins le salon et le chevet » mélange une pièce et une lampe.
        if (!isInside && named) return 'Une pièce ou une lampe : un seul ordre à la fois.';
        if (isInside && !saysLight) return example;
        if (n === 0 ? words[i] === 'et' && !named : words[i] !== 'et' && rooms[n - 1].end !== i + 1) return example;
    }

    // « Mets le salon à fond », « plus fort » : la musique ? « La chambre verte », « du blanc dans la cuisine » : pas une lumière.
    const isAsked = explicit.length > 0 || words.slice(0, room.at).some((word) => CHANGE.has(word));
    const isStronger = verbs.has('up') || (verbs.has('down') && !explicit.some((i) => /^tamis/.test(words[i])));
    if (!saysLight && (!isAsked || isStronger || (level !== null && !percent))) return example;
    // « Rends le salon bleu » ne laisse pas de doute.
    if (color && !words.some((word) => /^rend(s|re|ez)?$/.test(word)) && !['en', 'au', 'couleur'].includes(before(color.at)) && !GLOW.has(before(color.at))) return example;
    return null;
}

// Ce que la minuterie éteint, comme Minuterie.create() l'attend : { lamp, room }, l'un des deux null, ou { lamp: null, room: null, plug }.
const lampTarget = ({ card, id }) => ({ lamp: { card, id }, room: null });
const plugTarget = ({ card, id }) => ({ lamp: null, room: null, plug: { card, id } });
// Une pièce que deux cartes écrivent autrement (« Chambre », « chambres ») : une cible par écriture.
const roomTargets = (rooms) => rooms.flatMap(({ lamps }) => [...new Map(lamps.map(({ room }) => [room.trim().toLocaleLowerCase('fr'), room])).values()])
    .map((room) => ({ lamp: null, room }));

const TIMER_EXAMPLE = '« éteins le salon dans 30 minutes »';
// Après les politesses, le verbe d'abord : « le salon s'éteint dans dix minutes » ou « j'éteins… » n'est pas un ordre.
const POLITE = new RegExp(`^${BEFORE}(?:l )?`);
const POLITE_END = new RegExp(`${AFTER}$`);
// « Arrête » ne vaut que pour une prise ; pour une lampe, read() refuse ce mot.
const isOff = (word) => VERBS[0][1].test(word) || /^(?:arete[rsz]?|stope[rsz]?|stop)$/.test(word);
const startsWithOff = (sentence) => isOff(sentence.replace(POLITE, '').split(' ')[0]);

// Une durée au début, à la fin, ou juste après le verbe ; ailleurs, on ne sait pas de quoi elle parle (« éteins le salon dans dix minutes et la chambre »).
const isWellPlaced = (before, after, isVerb) => ` ${after}`.replace(POLITE_END, '').trim() === '' || `${before} `.replace(POLITE, '').trim() === ''
    || isVerb(before.replace(POLITE, ''));
// La phrase sans sa durée.
const without = (text, { at, end }) => {
    const raw = rawWordsOf(text);
    return [...raw.slice(0, at), ...raw.slice(end)].join(' ');
};

// « Éteins le salon dans 30 minutes » : l'ordre sans sa durée, compris comme les autres. Rend null si aucune durée n'est dite.
function findDelayedOff(text, house) {
    const words = wordsOf(text);
    const delays = findDelays(words);
    if (delays.length === 0) return null;
    if (delays.length > 1) return refuse('Une seule durée à la fois.');
    const [{ minutes, at, end }] = delays;
    const [before, after] = [words.slice(0, at).join(' '), words.slice(end).join(' ')];
    const sentence = without(text, delays[0]);
    const order = readCorrected(sentence, house, startsWithOff);
    // Un « n'éteins pas » entendu ne se perd pas en réécoutant.
    const plain = order ?? read(sentence, house);
    if (plain.isFinal) return plain;
    if (!isWellPlaced(before, after, isOff) || !order || !['refused', 'lamps', 'plugs'].includes(order.type)) {
        return refuse(`Au bout d'un temps choisi, je ne sais qu'éteindre une lampe, une pièce ou une prise : ${TIMER_EXAMPLE}.`);
    }
    if (order.type === 'refused') return order;
    if (order.type === 'plugs') return { type: 'timer', action: 'set', minutes, targets: order.orders.map(plugTarget) };
    if (order.targets.length === 0) return refuse(`Éteindre quoi ? Une minuterie veut une lampe ou une pièce : ${TIMER_EXAMPLE}.`);
    return { type: 'timer', action: 'set', minutes, targets: order.targets };
}

// « Allume le ventilateur pendant 30 minutes » : l'ordre sans sa durée. Une prise seulement, à son nom exact ; tout autre ordre rend un refus, ou null
// si la phrase parle d'autre chose : jamais l'ordre sans sa durée.
const PLUG_EXAMPLE = '« allume le ventilateur pendant 30 minutes »';
const isOn = (word) => /^(?:r?alume|lance|demare)[rsz]?$/.test(word);
function findTimedOn(text, house) {
    const words = wordsOf(text);
    const spans = findSpans(words);
    if (spans.length === 0) return null;
    const [span] = spans;
    const sentence = without(text, span);
    const order = read(sentence, house);
    if (order.isFinal) return order;
    if (order.type === 'refused') {
        // « Quelle prise ? » : ce refus-là se dit ; les autres parlent d'autre chose.
        const named = findPlugOrder(sentence, house);
        return named?.type === 'refused' ? named : null;
    }
    if (order.type === 'lamps') return refuse(`Pour un temps choisi, je ne sais qu'allumer une prise : ${PLUG_EXAMPLE}.`);
    if (order.type !== 'plugs') return null;
    if (spans.length > 1) return refuse('Une seule durée à la fois.');
    // « Éteins le ventilateur pendant dix minutes » : le rallumer ensuite ? Il ne le ferait pas.
    if (order.orders.some(({ isActive }) => !isActive)) return refuse('Pour arrêter une prise plus tard, dites « éteins le ventilateur dans 30 minutes ».');
    if (isDoubtful(words, span) || !isWellPlaced(words.slice(0, span.at).join(' '), words.slice(span.end).join(' '), isOn)) {
        return refuse(`Pendant combien de temps ? Dites ${PLUG_EXAMPLE}.`);
    }
    return { type: 'timer', action: 'set', turnsOn: true, minutes: span.minutes, targets: order.orders.map(plugTarget) };
}

// « Annu », « à nu la minuterie » : « annule », tel qu'il s'entend ; « la minutie », « la minuterie ».
const CANCEL = new RegExp(`^${BEFORE}(?:anule[rsz]?|anul?|a nu|arete[rsz]?|stope[rsz]?|suprime[rsz]?|enleve[rsz]?|retire[rsz]?) `
    + `(?:(?:la|ma|cete) (?:minui?terie|minutie)(?: (?<target>.+))?|(?<all>(?:toutes )?(?:les|mes) minui?teries?))$`);
const TO_TARGET = list('de du d des la le les l et dans sur pour lampe lampes lumiere lumieres');

function findCancel(text, { lamps, plugs }) {
    const said = CANCEL.exec(wordsOf(text).join(' ').replace(POLITE_END, ''));
    // « Annulé la minuterie » : c'est fait, pas à faire.
    if (!said || rawWordsOf(text).some((word) => /é(e?s?)$/.test(word.normalize('NFC')))) return null;
    const { target, all } = said.groups;
    if (all) return { type: 'timer', action: 'cancel', targets: 'all' };
    if (!target) return { type: 'timer', action: 'cancel', targets: null };

    const named = readPlugs(target, { plugs, lamps }, { isOrder: true });
    if (named?.type === 'refused') return named;
    if (named) return { type: 'timer', action: 'cancel', targets: named.map(plugTarget) };
    const found = readTargets(target.split(' '), lamps);
    if (found === null) return refuse(`Quelle minuterie ? Dites la pièce, la lampe ou la prise (« ${target} » entendu).`);
    return found.type === 'refused' ? found : { type: 'timer', action: 'cancel', targets: found.targets };
}

// Les lampes ou les pièces nommées, et rien d'autre que de quoi les relier : { targets }, un refus, ou null.
function readTargets(words, lamps) {
    const used = new Set();
    const rooms = findRooms(words, lamps, used);
    const groups = findLamps(words, lamps, used);
    if (rooms.length + groups.length === 0 || UNFINISHED.has(words.at(-1)) || words.some((word, i) => !used.has(i) && !TO_TARGET.has(word))) return null;
    if (groups.length === 0) return { targets: roomTargets(rooms) };
    const missing = rooms.length > 0 && missingLamp(groups, rooms);
    if (missing) return refuse(missing);
    const named = [...new Set(groups.flat())].filter((lamp) => rooms.length === 0 || rooms.some((room) => room.lamps.includes(lamp)));
    return { targets: named.map(lampTarget) };
}

// Ce sur quoi porte une question : « tout », « les lumières », « la maison », ou des lampes et des pièces nommées.
const WHOLE_HOUSE = new Set([...LIGHTS, ...EVERYWHERE]);
function readAsked(words, lamps) {
    if (words.some((word) => WHOLE_HOUSE.has(word)) && !UNFINISHED.has(words.at(-1))
        && words.every((word) => WHOLE_HOUSE.has(word) || TO_TARGET.has(word))) return { targets: null };
    // « Toutes les lampes du salon » : le salon.
    return readTargets(words.filter((word) => !ALL.has(word)), lamps) ?? refuse(`Je ne connais pas de lampe ni de pièce « ${words.join(' ')} ».`);
}

// Un petit mot que la reconnaissance ajoute après la fin (« est-ce que les capteurs répondent à », « le salon s'éteint et »). Retiré d'une question
// seulement : elle ne change rien. Un ordre qui finit ainsi a perdu sa suite, et reste à redire.
const LOST_END = / (?:et|ou|pour|en|a|aux?|qui|est ce)$/;
function readQuestion(text, ask) {
    const asked = ask(text);
    if (asked?.type === 'question') return asked;
    const sentence = wordsOf(text).join(' ');
    const again = LOST_END.test(sentence) ? ask(sentence.replace(LOST_END, '')) : null;
    return again?.type === 'question' ? again : asked;
}

/**
 * lamps : comme Lumos.findAll(), avec leur pièce (`room`, ou rien) ; ambiances : { id, name } ; sensors : comme Capteur.findAll() ;
 * plugs : comme Prise.findAll(), ou rien ; rooms : les pièces qui ont des règles, en plus de celles des lampes et des capteurs.
 * Rend { type: 'door', action: 'open' ou 'lock' }, { type: 'ambiance', id, name, isUnsure } (isUnsure : à confirmer, rien ne part), { type: 'lamps', orders: [{ card, id, …réglages }], done, targets, withPlugs } (done : la phrase qui le dit ; targets : les lampes ou les pièces nommées, aucune pour toute la maison ; withPlugs : « éteins tout », dire les prises encore en marche)
 * { type: 'timer', action: 'set', minutes, turnsOn, targets: [{ lamp, room, plug }] } (turnsOn : allumer ces prises tout de suite, pour ce temps ; sinon, éteindre à la fin seulement) ou { type: 'timer', action: 'cancel', targets } (targets : null pour « la minuterie », 'all' pour toutes),
 * ou ce que rendent findPlugOrder (prises), findPhrase (robot, absence), findQuestion, findClimate, findRecap, findVisits, findPresence, findWindow, findAlarm, findPause et findSkip, ou { type: 'refused', reason, isFinal, isTimed, isAsked, isAlarm, isNoAlarm, isPause, isNoResume, isSkip, isNoRestore, isTold } (isFinal : ne pas réécouter en espérant mieux ;
 * isTimed : un temps a été dit, une seconde écoute ne peut donner qu'une minuterie, jamais un ordre fait tout de suite ;
 * isAsked : une question a été posée, une seconde écoute ne peut donner qu'une réponse ;
 * isAlarm : on a parlé d'un réveil, elle ne peut donner que cela ; isNoAlarm : avec un « pas », que l'annuler ;
 * isPause, isNoResume : pareil pour les règles d'une pièce, qu'un « pas » ou une durée ne peut pas reprendre ;
 * isSkip, isNoRestore : pareil pour un horaire à sauter, qu'un « pas » ne peut pas rétablir ;
 * isTold : « il allume… », « il éteint… » : une seconde écoute ne peut que proposer d'allumer ou d'éteindre).
 */
exports.understand = function (said, house) {
    const text = spaced(said);
    const words = wordsOf(text);
    // Le nom exact d'une ambiance passe avant, comme partout, si la phrase la lance (isFinal : elle la nomme seulement).
    const exact = words.length > 0 ? findAmbiance(words, house.ambiances, SAME_SOUND) : null;
    const isAmbiance = exact !== null && !exact.isFinal;
    // Une question avant tout ordre : « est-ce que la porte est verrouillée » ne doit pas la verrouiller.
    const readPlace = (target) => readAsked(target, house.lamps);
    const readAmbiance = (name) => findAmbiance(name, house.ambiances, CLOSE_AMBIANCE, { isOrder: false });
    const sensors = house.sensors ?? [];
    const question = isAmbiance ? null : readQuestion(text, (asked) => findQuestion(asked, readPlace, readAmbiance, (target) => readPlugs(target, house))
        // Avant l'air d'une pièce : « y a-t-il eu une fenêtre ouverte » a le début de « y a-t-il eu de l'humidité ».
        ?? findWindow(asked, sensors) ?? findClimate(asked, sensors) ?? findRecap(asked) ?? findVisits(asked, sensors) ?? findPresence(asked, sensors));
    const hasNamesake = house.lamps.some(({ name }) => soundsAlarm(wordsOf(name)));
    const rooms = [...new Set([...house.lamps, ...house.sensors ?? []].map(({ room }) => room).concat(house.rooms ?? []).filter(Boolean))];
    const order = question ?? (isAmbiance ? null : findAlarm(text, readPlace, { hasNamesake }) ?? findPause(text, rooms) ?? findSkip(text, readAmbiance)) ?? ((!isAmbiance && (findDelayedOff(text, house) ?? findTimedOn(text, house) ?? findCancel(text, house))) || readCorrected(text, house));
    if (order.type !== 'refused') {
        // « Est-ce que la bande était… » : une question coupée, pas « éteins la bande ».
        const isAnswer = isAmbiance || order.type === 'question';
        return isAnswer || !soundsAsked(words) ? order : { ...refuse('Je n’ai pas compris la question.'), isAsked: true };
    }
    return { ...order, ...(soundsTold(words) && { isTold: true }), ...(soundsTimed(words) && { isTimed: true }), ...(soundsAsked(words) && { isAsked: true }),
        ...(soundsAlarm(words) && { isAlarm: true }), ...(soundsNoAlarm(words) && { isNoAlarm: true }),
        ...(soundsPause(words) && { isPause: true }), ...(soundsNoResume(words) && { isNoResume: true }) };
};

// isAllowed(phrase) : la forme que doit avoir la phrase, telle quelle ou corrigée ; null si aucune des deux ne l'a.
function readCorrected(text, house, isAllowed = () => true) {
    const order = isAllowed(wordsOf(text).join(' ')) ? read(text, house) : null;
    if (order && (order.type !== 'refused' || order.isFinal)) return order;
    // Tel quel d'abord : une lampe peut vraiment s'appeler « Cheval ».
    const heard = wordsOf(text).join(' ');
    const meant = MISHEARD.reduce((sentence, [pattern, words]) => sentence.replace(pattern, words), heard);
    if (meant === heard || !isAllowed(meant)) return order;
    const corrected = read(meant, house);
    if (!order) return corrected;
    // Le refus parle de ce qui a été entendu.
    return corrected.type === 'refused' ? { ...order, isFinal: corrected.isFinal } : corrected;
}

function read(text, { lamps, ambiances, plugs = [] }) {
    const raw = rawWordsOf(text);
    const words = wordsOf(text);
    if (words.length === 0) return refuse("Je n'ai entendu aucun mot.");

    const door = findDoor(words);
    if (door) return door;

    // Le nom exact d'une ambiance d'abord (« Ménage »), puis les phrases toutes faites, puis une ambiance à peu près.
    const phrase = findAmbiance(words, ambiances, SAME_SOUND) ?? findPhrase(text, { lamps });
    if (phrase && phrase.type !== 'refused') return phrase;
    // Une prise à son nom exact, avant tout nom à peu près. Avec un « pas » ou un « demain », rien : le refus est plus bas.
    const plugOrder = words.some((word) => REFUSED.has(word)) ? null : findPlugOrder(text, { plugs, lamps });
    if (plugOrder) return plugOrder;
    const ambiance = findAmbiance(words, ambiances, CLOSE_AMBIANCE);
    if (ambiance) return ambiance;

    const used = new Set();
    const take = (test) => words.filter((word, i) => !used.has(i) && test(word, i) && used.add(i));
    // Les lampes d'abord : leur nom peut contenir une couleur ou un mot courant.
    const rooms = findRooms(words, lamps, used);
    const groups = findLamps(words, lamps, used);
    const names = new Set(used);
    let named = [...new Set(groups.flat())];
    let among = lamps;

    const forbidden = words.flatMap((word, i) => !used.has(i) && REFUSED.has(word) ? [i] : []);
    if (forbidden.length > 0) {
        // Un temps mal entendu se réécoute (understand le marque isTimed) ; un « pas », jamais.
        const isOnlyTime = forbidden.every((i) => TIME.has(words[i]));
        return (isOnlyTime ? refuse : refuseForGood)(`Je ne sais faire qu'un ordre simple, tout de suite, ou ${TIMER_EXAMPLE} (${quote([raw[forbidden[0]]])}).`);
    }
    if (UNFINISHED.has(words.at(-1))) return refuse('La fin de la phrase manque.');
    if (phrase) return phrase;

    const percent = readPercent(words);
    percent?.taken.forEach((i) => used.add(i));
    // « augmente de 20 % » : 20 de plus ; « augmente à 20 % » : 20.
    let step = STEP;
    let level = percent?.value ?? null;
    if (take((word, i) => word === 'pleine' && words[i + 1] === 'puisance').length > 0) level ??= 100;
    if (take((word) => /^max(imum|imal)?$/.test(word)).length > 0) level ??= 100;
    if (take((word) => /^min(imum|imal)?$/.test(word)).length > 0) level ??= LOWEST;
    if (take((word) => word === 'moitie').length > 0) level ??= 50;
    if (percent?.isStep && words.some((word) => VERBS.some(([verb, pattern]) => ['up', 'down'].includes(verb) && pattern.test(word)))) {
        step = level;
        level = null;
    }
    if (Math.max(level, step) > 100) return refuse(`L'intensité va de 0 à 100 % (${Math.max(level, step)} entendu).`);

    let colors = COLORS.map(([name, value, pattern]) => ({ name, value, at: words.findIndex((word, i) => !used.has(i) && pattern.test(word)) }))
        .filter(({ at }) => at !== -1).sort((a, b) => a.at - b.at);
    colors.forEach(({ at }) => used.add(at));
    // « du rouge au bleu » : bleu.
    if (colors.length === 2 && words[colors[0].at - 1] === 'du') colors = [colors[1]];
    if (colors.length > 1) return refuse('Une seule couleur à la fois.');
    const color = colors[0] ?? null;

    // « Éteins » s'entend aussi « est un » ou « est à », au début.
    const isMisheardOff = ['est', 'et'].includes(words[0]) && ['un', 'a'].includes(words[1]);
    const verbs = new Set(VERBS.filter(([, pattern]) => take((word) => pattern.test(word)).length > 0).map(([verb]) => verb));
    if (isMisheardOff) verbs.add('off');
    // « plus fort », « moins de lumière », « plus sombre ».
    for (const [i, word] of words.entries()) {
        if (used.has(i) || !['plus', 'moins'].includes(word)) continue;
        const next = words.findIndex((other, j) => j > i && (STRONGER.has(other) || WEAKER.has(other) || LIGHTS.has(other)));
        if (next === -1) continue;
        verbs.add((word === 'plus') !== WEAKER.has(words[next]) ? 'up' : 'down');
        used.add(i);
        if (!LIGHTS.has(words[next])) used.add(next);
    }
    // « allume moins fort » règle l'intensité ; « allume en bleu » allume.
    if (verbs.size > 1) verbs.delete('on') && verbs.has('off') && verbs.add('on');
    if (verbs.size > 1) return refuse('Un seul ordre à la fois.');
    const [verb = null] = verbs;

    const saysLights = take((word) => LIGHTS.has(word)).length > 0;
    const saysEverywhere = take((word) => EVERYWHERE.has(word)).length > 0;
    const changes = take((word) => CHANGE.has(word)).length > 0;
    take((word) => FILLER.has(word));
    const unknown = raw.filter((_, i) => !used.has(i));
    if (unknown.length > 0) return refuse(`Je ne connais pas ${quote(unknown)}.`);
    if (!verb && level === null && !color) {
        return refuse(changes || named.length > 0 || rooms.length > 0 || saysLights ? 'Je n’ai pas compris quoi faire : allumer, éteindre, une couleur, une intensité ?' : 'Je n’ai pas compris l’ordre.');
    }
    if (named.length === 0 && rooms.length === 0 && !saysLights && !saysEverywhere) return refuse('Quelle lampe ? Dites son nom, ou « toutes les lampes ».');
    if (verb === 'off' && (color || level !== null)) return refuse('Éteindre, ou régler : un seul ordre à la fois.');
    if (lamps.length === 0) return refuse("Aucune lampe ne s'est annoncée.");
    if (isStatement(words, raw, names)) return refuse('Pour le demander, dites « est-ce que », puis la lampe : « est-ce que le chevet est allumé ? ».');
    // Une pièce a sa propre règle, plus bas (doubtRooms).
    if (rooms.length === 0 && isTold(words, names)) return refuse('Dites le verbe d’abord : « allume la bande », « éteins le chevet ».');
    if (isDescription(words, names, color)) return refuse('Pour régler une lampe, dites d’abord « mets » : « mets le chevet en bleu ».');

    if (rooms.length > 0) {
        const doubt = doubtRooms(words, { rooms, named: named.length > 0, isName: (i) => names.has(i), verbs, color, level, percent });
        if (doubt) return refuse(doubt);
        among = [...new Set(rooms.flatMap((room) => room.lamps))];
        if (groups.length > 0) {
            const missing = missingLamp(groups, rooms);
            if (missing) return refuse(missing);
            named = named.filter((lamp) => among.includes(lamp));
        } else if (words.some((word, i) => !names.has(i) && ONE_LAMP.has(word) && words[i - 1] !== 'les')) {
            // « La lampe du salon » : laquelle ? Celle qui s'appelle presque ainsi, ou la seule.
            const alike = lamps.filter((lamp) => rooms.some((room) => roomKey(coreOf(wordsOf(lamp.name))) === roomKey(room.words)));
            named = alike.length === 1 ? alike : among;
            if (named.length > 1) return refuse(`Quelle lampe : ${named.map(({ name }) => name).join(', ')} ? Dites son nom, ou « les lampes ».`);
        }
    }

    const targets = named.length > 0 ? named.map(lampTarget) : roomTargets(rooms);
    // « Éteins tout », « éteins tout dans le salon » : la réponse dira les prises qui tournent encore. Pas « les lumières », ni « le salon » seul, comme dans une question.
    const saysAll = words.some((word, i) => !names.has(i) && ALL.has(word) && !(word === 'tout' && words[i + 1] === 'de' && words[i + 2] === 'suite'));
    const withPlugs = (verb === 'off' || level === 0) && named.length === 0 && !saysLights && (rooms.length === 0 || saysAll);
    return { targets, withPlugs, ...toOrders({ verb, color, level, step, named, lamps: among }) };
}

// « Le chevet est allumé », « le chevet allumé », « j'ai éteint le chevet » (qui s'entend « j'éteins le chevet ») : un constat, ou une question
// dont le début s'est perdu. « Était » vaut « éteins » avant la lampe ; après (« la bande était »), c'est « la bande est éteinte ».
const NOT_ASKED = list('j je a ai');
function isStatement(words, raw, names) {
    const lastObject = words.findLastIndex((word, i) => names.has(i) || LIGHTS.has(word) || EVERYWHERE.has(word));
    return words.some((word, i) => {
        if (names.has(i) || !VERBS.slice(0, 2).some(([, pattern]) => pattern.test(word))) return false;
        const isDone = /é(e?s?)$/.test(raw[i].normalize('NFC')) || /^(eteint(e?s?)|etai(t|ent))$/.test(word);
        return NOT_ASKED.has(words[i - 1]) || (i > 1 && ['est', 'sont'].includes(words[i - 1])) || (isDone && lastObject !== -1 && i > lastObject);
    });
}

// « Il allume la bande », « il était sur la bande » : on parle de quelqu'un. « S'il te plaît », « il me faut » : non.
const isTold = (words, names) => words.some((word, i) => word === 'il' && !names.has(i) && !['te', 'vous', 'nous', 'me', 'faut', 'plait', 'plais'].includes(words[i + 1]));
// Le même début, quoi qu'il suive : une seconde écoute qui perd le « il » ne donne plus qu'une proposition (entendre.js).
const soundsTold = (words) => words[0] === 'il' && words.length > 1 && (CHANGE.has(words[1]) || VERBS.some(([, pattern]) => pattern.test(words[1])));

// « Le chevet est bleu », « la bande est à vingt pour cent » : un constat. « Le chevet bleu » aussi, dont le « est » s'est perdu ; « le chevet
// en bleu » est un ordre. Avec un verbe devant la lampe, plus de doute.
function isDescription(words, names, color) {
    const isObject = (word, i) => names.has(i) || LIGHTS.has(word) || EVERYWHERE.has(word);
    const first = words.findIndex(isObject);
    if (first === -1 || words.some((word, i) => !names.has(i) && (CHANGE.has(word) || VERBS.some(([, pattern]) => pattern.test(word))))) return false;
    // « Au blanc de chevet » : « augmente le chevet », mal entendu. « Blanc pour le chevet » reste un ordre.
    if (color !== null && color.at < first && ((color.at === 1 && words[0] === 'au') || ['de', 'du', 'd'].includes(words[color.at + 1]))) return true;
    return ['est', 'sont'].includes(words[words.findLastIndex(isObject) + 1]) || (color !== null && color.at > first && !['en', 'au', 'couleur'].includes(words[color.at - 1]));
}

// « Le plafonnier du salon » : chaque lampe nommée doit être dans la pièce dite. Rend la raison du refus, ou null.
function missingLamp(groups, rooms) {
    if (groups.length > 1 && rooms.length > 1) return 'Un seul ordre à la fois : une lampe, ou une pièce.';
    for (const group of groups) {
        const without = rooms.find((room) => !group.some((lamp) => room.lamps.includes(lamp)));
        if (without) return `Pas de lampe « ${group[0].name} » dans cette pièce (${without.name}).`;
    }
    return null;
}

function toOrders({ verb, color, level, step, named, lamps }) {
    // L'état voulu compte autant que l'état réel : deux « plus fort » de suite s'ajoutent.
    const now = (lamp) => ({ ...lamp, ...lamp.wanted });
    const isRelative = level === null && (verb === 'up' || verb === 'down');
    let targets = named.length > 0 ? named : lamps;
    for (const [isNeeded, setting, missing] of [
        [color, 'color', 'couleur'], [(level !== null && level > 0) || isRelative, 'brightness', 'intensité'],
    ]) {
        if (!isNeeded) continue;
        // « Toutes les lampes en bleu » : celles qui savent. Une lampe nommée qui ne sait pas : le dire.
        const able = targets.filter((lamp) => lamp[setting] !== null);
        if (able.length === 0 || (named.length > 0 && able.length < named.length)) {
            const names = targets.filter((lamp) => lamp[setting] === null).map((lamp) => lamp.name).join(', ');
            return refuse(`${missing === 'couleur' ? 'La couleur' : "L'intensité"} ne se règle pas sur : ${names}.`);
        }
        targets = able;
    }
    if (isRelative && named.length === 0) {
        const lit = targets.filter((lamp) => now(lamp).isActive);
        if (lit.length === 0 && verb === 'down') return refuse('Aucune lampe allumée à baisser.');
        if (lit.length > 0) targets = lit;
    }

    const orders = targets.map((lamp) => {
        const order = { card: lamp.card, id: lamp.id };
        if (verb === 'off' || level === 0) return { ...order, isActive: false };
        if (color) order.color = color.value;
        if (level !== null) order.brightness = level;
        if (isRelative) {
            const { isActive, brightness } = now(lamp);
            order.brightness = Math.min(100, Math.max(LOWEST, brightness + (verb === 'up' ? step : -step)));
            // Baisser une lampe éteinte ne l'allume pas.
            if (verb === 'down' && !isActive) return order;
        }
        return { ...order, isActive: true };
    });
    const names = targets.map((lamp) => lamp.name).join(', ');
    const settings = [color?.name, level > 0 ? `${level} %` : isRelative ? (verb === 'up' ? 'plus fort' : 'moins fort') : null].filter(Boolean);
    const done = verb === 'off' || level === 0 ? `Éteint : ${names}.` : `${settings.length > 0 ? 'Réglé' : 'Allumé'} : ${names}${settings.length > 0 ? ` (${settings.join(', ')})` : ''}.`;
    return { type: 'lamps', orders, done };
}
