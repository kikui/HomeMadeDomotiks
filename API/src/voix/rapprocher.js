// Une phrase refusée aux deux écoutes, mais qui a la forme d'un lancement, au nom ou au verbe près : « peux-tu danser bonne nuit », « passe un
// monde, soit les films ». L'ambiance n'est alors que proposée (lancer.js) : rien ne part avant qu'on ait lu son nom et confirmé.
// L'un des deux doit être bien entendu : un nom ET un verbe déformés, c'est une autre phrase.
const { isLaunchAround, likeness, saysRefused, understand } = require('./comprendre');
const { distance, wordsOf } = require('./mots');
const { AFTER } = require('./phrases');

// « Soirée fine » pour « soirée film ».
const CLEAR_NAME = 0.75;
// « Mais bonne mute ». Seulement derrière un verbe : « soirée foot » seul n'est pas « soirée film ».
const NEAR_NAME = 0.65;
// Après « mode » ou « ambiance », la phrase ne peut parler que d'une ambiance : « ambiance sur les fils ».
const MOOD_NAME = 0.5;
// Deux ambiances qui se ressemblent autant : laquelle ?
const MARGIN = 0.1;

const MOOD = /^(?:ambiance|mode|scene)$/;
const VERB = /^(?:(?:lance|demare|pase)[rsz]?|mets?|mais|metez|metre)$/;
// Ce que la reconnaissance déforme devant un nom bien entendu : « danser », « feux-tu », « relance ».
const ORDER_WORDS = ['lance', 'lancer', 'passe', 'peux', 'ambiance'].map((word) => wordsOf(word)[0]);
const fixWord = (word) => (word.length < 4 ? [] : ORDER_WORDS.filter((other) => {
    const errors = distance(word, other);
    return errors > 0 && errors <= 2 && errors < other.length / 2;
}));

// « Un monde » pour « en mode », « passent » pour « passe » : de vrais mots, corrigés ici seulement, où rien ne part.
const SAME = new Map([['monde', 'mode'], ['pasent', 'pase']]);

// Le début tel quel, puis avec un seul mot corrigé.
function fixesOf(before) {
    return [before, ...before.flatMap((word, i) => fixWord(word).map((other) => before.with(i, other)))];
}

// « Bleu nuit » : le dernier mot du nom, exact, et les autres commencent comme les siens. « Soirée foot » n'est pas « soirée film ».
const hasSameEnd = (heard, name) => name.length > 1 && heard.length === name.length && name.at(-1).length >= 4
    && heard.at(-1) === name.at(-1) && heard.every((word, i) => word[0] === name[i][0]);

// « Dis bonne nuit » : le nom est déjà entier sans « dis », qui doit alors trouver sa place dans l'ordre.
const hasSpare = (heard, name, score) => heard.length > 1 && [heard.slice(1), heard.slice(0, -1)].some((fewer) => likeness(fewer, name) >= score);

// À quel point ces mots nomment l'ambiance dans cette phrase, de 0 (pas du tout) à 1.
function scoreOf(words, name) {
    let best = 0;
    for (let at = 0; at < words.length; at++) {
        for (let end = at + Math.max(1, name.length - 1); end <= Math.min(words.length, at + name.length + 1); end++) {
            const [before, heard, after] = [words.slice(0, at), words.slice(at, end), words.slice(end)];
            // « Ils passent une bonne nuit », « c'est une bonne nuit » : un souhait ou un constat.
            if (before.at(-1) === 'une') continue;
            const score = likeness(heard, name);
            if (score <= best || hasSpare(heard, name, score)) continue;
            const isNear = score >= (before.some((word) => MOOD.test(word)) ? MOOD_NAME : before.some((word) => VERB.test(word)) ? NEAR_NAME : 1) || hasSameEnd(heard, name);
            if (score >= CLEAR_NAME ? fixesOf(before).some((fixed) => isLaunchAround(fixed, after)) : isNear && isLaunchAround(before, after)) best = score;
        }
    }
    return best;
}

// « Bonne nuit » dit seul, tel qu'il s'entend (relevé par `npm run voix:mesurer -- demo --fois 40`) : loin de son nom, et rien autour pour aider. De vrais mots,
// parfois : la phrase entière doit s'y réduire, à chaque écoute. « Donne-lui la lampe » et « je m'ennuie » ont toujours un mot de plus.
const GOOD_NIGHT = 'bone nuit';
const NEAR_GOOD_NIGHT = /^(?:done (?:lui|nous?)|[lm] enuie?s?|bone? unie|(?:le|de|(?:bleu|blot) de) nuit(?: et)?)$/;
function guessGoodNight(sentences, ambiances) {
    const said = sentences.map((words) => words.join(' ')).filter(Boolean);
    if (said.length === 0 || !said.every((sentence) => NEAR_GOOD_NIGHT.test(sentence))) return null;
    // « Bonne nuit » et « Douce nuit » dans la même maison : « le nuit », laquelle ?
    const nights = ambiances.map(({ id, name }) => ({ id, name, words: wordsOf(name) })).filter(({ words }) => words.includes('nuit'));
    return nights.length === 1 && nights[0].words.join(' ') === GOOD_NIGHT ? nights[0] : null;
}

/**
 * texts : ce qu'ont entendu les deux écoutes, refusées ; ambiances : [{ id, name }].
 * Rend { type: 'ambiance', id, name, isUnsure: true }, ou null. À appeler seulement si aucun refus n'est définitif (isFinal).
 */
exports.guessAmbiance = function (texts, ambiances) {
    // Un « pas », un « demain » entendu une seule fois suffit à ne rien proposer.
    if (texts.some(saysRefused)) return null;
    const sentences = texts.map((text) => wordsOf(text).map((word) => SAME.get(word) ?? word));
    const [best, next] = ambiances.map(({ id, name }) => ({ id, name, score: Math.max(...sentences.map((words) => scoreOf(words, wordsOf(name)))) }))
        .filter(({ score }) => score > 0).sort((a, b) => b.score - a.score);
    if (next && best.score - next.score < MARGIN) return null;
    const meant = best ?? guessGoodNight(sentences, ambiances);
    return meant && { type: 'ambiance', id: meant.id, name: meant.name, isUnsure: true };
};

// « Éteins », tel qu'il s'entend au début d'une phrase (relevé par `npm run voix:mesurer -- pieces`), devant une pièce ou ses lumières et rien d'autre. De
// vrais mots, souvent : « il sent le salon » n'est donc jamais un ordre, seulement une question posée à l'écran.
const NEAR_OFF = /^(?:il (?:sent|teint|tint|tend|eteint|etait|streint)|et (?:ca|sain|saint|sin|sint|eteint)|[ei][cs](?:ain|ein|in)[td]?|eteinge|etat)(?= )/;
// Ou « éteins » bien entendu, et la pièce suivie d'un « et » de trop (peut-être « et la chambre », perdu), ou derrière un autre petit mot : « éteint au salon ».
const CLEAR_OFF = /^(eteint?s?) (?:(.+) et|(?:au|de|du) (\S+))$/;
const fixOff = (sentence) => (CLEAR_OFF.test(sentence) ? sentence.replace(CLEAR_OFF, (_, verb, before, room) => `eteins ${before ?? `le ${room}`}`) : sentence.replace(NEAR_OFF, 'eteins'));
const ROOMS_ONLY = new RegExp(`^eteins (?:toutes )?(?:le|la|l|les) .+?${AFTER}$`);

/**
 * texts : ce qu'ont entendu les deux écoutes, refusées ; house : comme pour understand().
 * Rend { type: 'roomsOff', rooms: ['Salon'], orders } (orders : ce que ferait l'ordre aujourd'hui, pour la mesure), ou null. À appeler seulement si aucun refus n'est définitif (isFinal).
 */
exports.guessRoomsOff = function (texts, house) {
    if (texts.some(saysRefused)) return null;
    for (const text of texts) {
        const sentence = wordsOf(text).join(' ');
        const meant = fixOff(sentence);
        if (meant === sentence || !ROOMS_ONLY.test(meant)) continue;
        // Le reste se lit comme un ordre : une pièce à son nom exact, sinon rien. Une lampe seule n'est pas proposée.
        const order = understand(meant, house);
        if (order.type !== 'lamps' || order.targets.length === 0 || order.targets.some(({ room }) => room === null)) continue;
        return { type: 'roomsOff', rooms: order.targets.map(({ room }) => room), orders: order.orders };
    }
    return null;
};
