// Du texte entendu à l'ordre, sans modèle : des mots connus, et une règle de prudence. Chaque mot doit avoir trouvé sa place,
// sinon rien ne part : « éteins le ventilateur » ne doit pas éteindre les lampes.

// Sans accents, ponctuation ni lettres doublées : « Alllume » et « allume » s'écrivent pareil.
const simplify = (word) => word.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/œ/g, 'oe').replace(/([a-z])\1+/g, '$1');
// Les mots tels qu'entendus, pour les montrer ; wordsOf : les mêmes, un pour un, simplifiés.
const rawWordsOf = (text) => text.toLowerCase().replace(/%/g, ' pour cent ').match(/[\p{L}\p{M}\d]+/gu) ?? [];
const wordsOf = (text) => rawWordsOf(text).map(simplify);
const list = (text) => new Set(wordsOf(text));

// Ce qui n'ajoute rien à l'ordre.
const FILLER = list(`le la les l un une des du de d au aux a en dans sur et ma mon mes sa ses ta ton tes notre nos ce cette cet ces s y
    il te vous me moi toi nous plait plais stp merci bonjour salut peux peut tu pouvez pourrais pourriez veux veuillez voudrais aimerais
    je j que qu maintenant tout de suite ici est soit sont soient etre pour peu niveau couleur couleurs ton besoin ai faut dois pouvons
    vos donne donner donnez moi legerement`);
// Une condition, une heure, une exception, un refus : plutôt ne rien faire que faire à moitié.
const REFUSED = list(`ne n pas jamais tard sauf si quand lorsque apres avant seconde secondes minute minutes heure heures demain soir
    sinon puis ensuite alors`);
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

function distance(a, b) {
    let row = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 1; i <= a.length; i++) {
        const next = [i];
        for (let j = 1; j <= b.length; j++) {
            next.push(Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)));
        }
        row = next;
    }
    return row[b.length];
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

// La porte : rien d'autre dans la phrase, et les mots exacts. « Fermer » la porte, c'est la verrouiller.
const DOOR = list('porte entree serrure verrou maison appartement');
const DOOR_NAMES = list('porte serrure verrou');
const KEY = list('cle clef cles');
const OPEN = /^(ouvr(e|es|ir|ez)|deverouil(e|es|er|ez))$/;
const LOCK = /^(ferm(e|es|er|ez)|verouil(e|es|er|ez))$/;

// « Déverrouille » s'entend « je verrouille » ou « des verrouille » : le contraire de ce qui est dit, donc rien.
const HALF_UNLOCK = list('je de des');

function findDoor(words) {
    if (words.some((word, i) => LOCK.test(word) && HALF_UNLOCK.has(words[i - 1]))) return null;
    const isLock = words.some((word) => LOCK.test(word));
    if (isLock === words.some((word) => OPEN.test(word)) || !words.some((word) => DOOR_NAMES.has(word)) || UNFINISHED.has(words.at(-1))) return null;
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
    [/\bl abandon\b/, 'la bande en'], [/\bl abande\b/, 'la bande'], [/\bla banc en\b/, 'la bande en'],
    // De vrais mots : seulement après un verbe d'ordre. « La banque est fermée » et « le cheval est blanc » ne règlent aucune lampe.
    [/^(alume|etein[st]?|baise)\b(.*) banque\b/, '$1$2 bande'], [/^(alume|etein[st]?|etait|baise|regle)\b(.*) cheval\b/, '$1$2 chevet'],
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
const UNFINISHED = list('le la les l un une des du de d au aux a en dans sur et ma mon mes pour');

const refuse = (reason) => ({ type: 'refused', reason });
// Une condition ou un refus a été entendu : réécouter ou corriger la phrase pourrait le perdre en route.
const refuseForGood = (reason) => ({ ...refuse(reason), isFinal: true });
const quote = (words) => `« ${words.join(' ')} »`;

function findAmbiance(words, ambiances) {
    const found = ambiances.map((ambiance) => ({ ambiance, ...find(wordsOf(ambiance.name), words, { closeEnough: CLOSE_AMBIANCE }) }))
        // Le reste ne doit être que « lance l'ambiance … ».
        .filter(({ taken }) => taken && words.every((word, i) => taken.includes(i) || LAUNCH.has(word) || (FILLER.has(word) && !REFUSED.has(word))))
        .sort((a, b) => b.score - a.score || b.taken.length - a.taken.length);
    if (found.length === 0) return null;
    if (found[1]?.score === found[0].score && found[1].taken.length === found[0].taken.length) {
        return refuse(`Plusieurs ambiances ressemblent à ça : ${found[0].ambiance.name}, ${found[1].ambiance.name}.`);
    }
    return { type: 'ambiance', id: found[0].ambiance.id, name: found[0].ambiance.name };
}

// Les lampes nommées, sans les mots « lampe », « de »… de leur nom : « chevet » suffit pour « Lampe de chevet ».
function findLamps(words, lamps, used) {
    const isFree = (i) => !used.has(i);
    const isCommon = (word) => LIGHTS.has(word) || FILLER.has(word) || word === 'led' || word === 'leds';
    const candidates = lamps.flatMap((lamp) => {
        const full = wordsOf(lamp.name);
        // Le nom entier ne compte qu'exact : « lumière du balcon » ressemble trop à « lumière du salon ».
        return [
            { lamp, name: full, closeEnough: 1 },
            // Sans les mots courants du début et de la fin : « chevet », « salle de bain ».
            { lamp, name: full.slice(full.findIndex((word) => !isCommon(word)), full.findLastIndex((word) => !isCommon(word)) + 1) },
            { lamp, name: wordsOf(lamp.id) },
        ].filter(({ name }) => !name.every(isCommon));
    });
    const chosen = new Set();
    for (;;) {
        const hits = candidates.map(({ lamp, name, closeEnough }) => ({ lamp, ...find(name, words, { isFree, closeEnough }) })).filter((hit) => hit.taken)
            .sort((a, b) => b.taken.length - a.taken.length || b.score - a.score);
        if (hits.length === 0) return [...chosen];
        // Deux lampes du même nom, sur deux cartes : les deux.
        for (const { lamp, taken, score } of hits) {
            if (score === hits[0].score && taken.join() === hits[0].taken.join()) chosen.add(lamp);
        }
        hits[0].taken.forEach((i) => used.add(i));
    }
}

/**
 * lamps : comme Lumos.findAll() ; ambiances : { id, name }.
 * Rend { type: 'door', action: 'open' ou 'lock' }, { type: 'ambiance', id, name }, { type: 'lamps', orders: [{ card, id, …réglages }], done } (done : la phrase qui le dit)
 * ou { type: 'refused', reason, isFinal } (isFinal : ne pas réécouter en espérant mieux).
 */
exports.understand = function (text, house) {
    const order = read(text, house);
    if (order.type !== 'refused' || order.isFinal) return order;
    // Tel quel d'abord : une lampe peut vraiment s'appeler « Cheval ».
    const heard = wordsOf(text).join(' ');
    const meant = MISHEARD.reduce((sentence, [pattern, words]) => sentence.replace(pattern, words), heard);
    if (meant === heard) return order;
    const corrected = read(meant, house);
    // Le refus parle de ce qui a été entendu.
    return corrected.type === 'refused' ? { ...order, isFinal: corrected.isFinal } : corrected;
};

function read(text, { lamps, ambiances }) {
    const raw = rawWordsOf(text);
    const words = wordsOf(text);
    if (words.length === 0) return refuse("Je n'ai entendu aucun mot.");

    const door = findDoor(words);
    if (door) return door;

    const ambiance = findAmbiance(words, ambiances);
    if (ambiance) return ambiance;

    if (UNFINISHED.has(words.at(-1))) return refuse('La fin de la phrase manque.');

    const used = new Set();
    const take = (test) => words.filter((word, i) => !used.has(i) && test(word, i) && used.add(i));
    // Les lampes d'abord : leur nom peut contenir une couleur ou un mot courant.
    const named = findLamps(words, lamps, used);

    const forbidden = raw.find((_, i) => !used.has(i) && REFUSED.has(words[i]));
    if (forbidden) return refuseForGood(`Je ne sais faire qu'un ordre simple, tout de suite (${quote([forbidden])}).`);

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
        return refuse(changes || named.length > 0 || saysLights ? 'Je n’ai pas compris quoi faire : allumer, éteindre, une couleur, une intensité ?' : 'Je n’ai pas compris l’ordre.');
    }
    if (named.length === 0 && !saysLights && !saysEverywhere) return refuse('Quelle lampe ? Dites son nom, ou « toutes les lampes ».');
    if (verb === 'off' && (color || level !== null)) return refuse('Éteindre, ou régler : un seul ordre à la fois.');
    if (lamps.length === 0) return refuse("Aucune lampe ne s'est annoncée.");

    return toOrders({ verb, color, level, step, named, lamps });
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
