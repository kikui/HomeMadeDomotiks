// Les questions sur la maison : ce qui est allumé, l'état de la porte, le temps qui reste à une minuterie. Elles ne changent rien. Des
// phrases entières, comme dans phrases.js, et qui demandent vraiment (« est-ce que… », « … est-elle… ») : le ton ne s'écrit pas, « la
// porte est fermée » peut être un constat. Écrites comme les rend wordsOf : sans accents ni lettres doublées (« fermée » : « ferme »).
const { wordsOf } = require('./mots');
const { AFTER, BEFORE } = require('./phrases');

const NOW = `(?: (?:en ce moment|actuelement|la))?${AFTER}`;
const TELL = '(?:(?:me |nous )?(?:dis|dites|dire|montre[rz]?)(?: moi| nous)? )';
const START = `${BEFORE}${TELL}?`;
// « Dis-moi si la porte est fermée » ; « si la porte est fermée », seul, est une condition.
const WHETHER = `(?:${START}est ce que? |${BEFORE}${TELL}si )`;
const STILL = '(?:(?:bien|encore|toujours|deja) )?';
const whole = (...parts) => new RegExp(`^${parts.join('')}$`);

// « Allumé » s'entend aussi « allumer », « rallumé » et « mallumé » ; « est éteint », « est déteint ».
const ON = '[rm]?alum(?:e[srz]?|ait|aient)';
const OFF = 'd?etein(?:te?s?|es?|s)';
const IS = '(?:est|et|sont|son|reste|restent)';
const LAMPS = '(?:lumieres?|lampes?|ampoules?)';
// Seulement si la phrase ne se comprend pas sans : « en ce moment » n'est pas un lieu.
const PLACE = '(?: (?<place>(?:dans|du|de|des|d|a|au|en|sur) .+?))??';
const ANY = `(?:une |des |de la |d autres )?(?:${LAMPS}|quelque chose)(?: d)?`;

// asked : 'on' ou 'off' pour une question à laquelle on répond par oui ou non.
const LIT = [
    whole(`(?:${START}qu est |${BEFORE}${TELL})ce (?:qui|qu il) ${IS} ${STILL}${ON}`, PLACE, NOW),
    whole(START, `(?:queles?|quels?|combien de) ${LAMPS} ${IS} ${STILL}${ON}`, PLACE, NOW),
];
const ANY_LIT = [
    whole(START, `(?:est ce qu il (?:y a|reste)|y a t il|reste t il) (?:encore )?${ANY} ${ON}`, PLACE, NOW),
    whole(START, '(?:est ce qu il y a|y a t il) (?:encore )?de la lumiere', PLACE, NOW),
];
const IS_LIT = [
    whole(WHETHER, `(?<subject>.+?) ${IS} ${STILL}(?:(?<on>${ON})|${OFF})`, PLACE, NOW),
    whole(START, `(?<subject>.+?) ${IS} (?:t )?(?:il|ele)s? ${STILL}(?:(?<on>${ON})|${OFF})`, PLACE, NOW),
];

const DOOR = '(?:(?:la|le|ma|notre) )?(?:porte|serure|verou)(?: d entre| de (?:la maison|l apartement))?';
// « Déverrouillée » s'entend « des verrouillée » ; « est ouverte », « est couverte ».
const DOOR_STATE = '(?:(?<open>c?ouverte?s?|(?:des? ?)verouile[srz]?)|(?:verouile[srz]?|ferme[srz]?)(?: a (?:cle|clef))?)';
const DOOR_ASKED = [
    whole(WHETHER, `${DOOR} (?:est|et|reste) ${STILL}${DOOR_STATE}`, NOW),
    whole(START, `${DOOR} est (?:t )?(?:il|ele) ${STILL}${DOOR_STATE}`, NOW),
    whole(WHETHER, `(?:j ai|tu as|on a) ${STILL}(?:verouile|ferme) ${DOOR}(?: a (?:cle|clef))?`, NOW),
    whole(START, `(?:quel est )?l etat de ${DOOR}`, NOW),
];

const TIMER = 'min(?:ui?)?teries?';
const TIME = '(?:temps|minutes?)';
const LEFT = `(?:combien(?: de ${TIME})?(?: est ce qu)? (?:il )?(?:me |nous )?reste(?:nt)?(?: t)?(?: il)?|il (?:me |nous )?reste(?: encore)? combien(?: de ${TIME})?)(?: encore)?`;
// « S'éteint » s'entend « s'était » ou « c'était ».
const GOES_OFF = '(?:[sc] etait|(?:ne )?s (?:eteint|eteigne|eteignent|eteins|eteindra|eteindre)|va s eteindre|soit eteinte?)(?:(?: t)? (?:il|ele))?';
const TIMERS = [
    whole(START, LEFT, `(?: (?:a|sur|pour|avant la fin de) (?:la|ma|cete|les|mes|le) ${TIMER})?`, PLACE, NOW),
    whole(START, LEFT, `(?: (?:avant que?|pour que?)) (?<subject>.+?) ${GOES_OFF}`, NOW),
    whole(START, `(?:dans )?combien de ${TIME} (?:avant que? )?(?:est ce que? )?(?<subject>.+?) ${GOES_OFF}`, NOW),
    whole(START, `(?:(?:dans )?combien de ${TIME}|quand) (?:est ce que? )?s etein(?:t|s|dra) (?<subject>.+?)`, NOW),
    whole(START, `quand (?:est ce que? )?(?<subject>.+?) ${GOES_OFF}`, NOW),
    whole(START, `(?:ou en est|ou en sont) (?:la|ma|les|mes) ${TIMER}`, PLACE, NOW),
    whole(START, `(?:est ce qu il y a|y a t il) (?:encore )?(?:une|des) ${TIMER}(?: en cours)?`, PLACE, NOW),
    whole(START, `(?:queles sont les|queles) ${TIMER}(?: (?:sont )?en cours)?`, NOW),
];

// Le nom d'une lampe, tel qu'il s'entend. Se tromper de lampe ne change rien dans la maison, et la réponse la nomme.
const MISHEARD = [[/\bcheval\b/, 'chevet'], [/\bbanque\b/, 'bande']];

const matchOne = (patterns, sentence) => patterns.reduce((found, pattern) => found ?? pattern.exec(sentence), null);

/**
 * readTargets(words) : { targets, isWhole } pour les lampes et les pièces dites (targets null, isWhole : toute la maison), ou un refus.
 * Rend { type: 'question', about: 'lamps', asked: 'on', 'off' ou null, isEvery, targets }, { type: 'question', about: 'door', asked: 'open',
 * 'locked' ou null }, { type: 'question', about: 'timers', targets }, un refus, ou null si la phrase ne demande rien de tout cela.
 */
exports.findQuestion = function (text, readTargets) {
    const sentence = wordsOf(text).join(' ');
    const door = matchOne(DOOR_ASKED, sentence);
    if (door) return { type: 'question', about: 'door', asked: / etat de /.test(` ${sentence}`) ? null : door.groups?.open ? 'open' : 'locked' };

    const about = (found, question) => {
        const { subject, place } = found.groups ?? {};
        const said = [subject, place].filter(Boolean).join(' ');
        if (!said) return { type: 'question', ...question, targets: null };
        const read = (words) => readTargets(words.split(' '));
        const heard = read(said);
        const corrected = heard.type === 'refused' ? read(MISHEARD.reduce((name, [pattern, meant]) => name.replace(pattern, meant), said)) : heard;
        return corrected.type === 'refused' ? heard : { type: 'question', ...question, targets: corrected.targets };
    };
    // Les minuteries d'abord : « combien de temps il reste » n'est pas une lampe.
    const timers = matchOne(TIMERS, sentence);
    if (timers) return about(timers, { about: 'timers' });
    const lit = matchOne(LIT, sentence);
    if (lit) return about(lit, { about: 'lamps', asked: null, isEvery: false });
    const anyLit = matchOne(ANY_LIT, sentence);
    if (anyLit) return about(anyLit, { about: 'lamps', asked: 'on', isEvery: false });
    const isLit = matchOne(IS_LIT, sentence);
    if (!isLit) return null;
    const isEvery = /^(?:tout|toutes|tous)\b/.test(isLit.groups.subject);
    return about(isLit, { about: 'lamps', asked: isLit.groups.on ? 'on' : 'off', isEvery });
};

// Une question, peut-être mal entendue : la seconde écoute ne peut alors donner qu'une réponse, jamais un ordre.
const POLITE = new RegExp(`^${START}`);
// « Est-il tout », au début, est « éteins tout » mal entendu, pas une question.
const ASKS = /^(?:est ce qu|qu est ce|quel|combien|dans combien|y a t il|reste t il|il reste|quand|ou en )|. (?:est|sont) (?:t )?(?:il|ele)s?\b/;
exports.soundsAsked = (words) => ASKS.test(words.join(' ').replace(POLITE, ''));
