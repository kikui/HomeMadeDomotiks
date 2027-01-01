// Le robot aspirateur, le départ et le retour. Des phrases entières, du premier au dernier mot : « lance
// l'aspirateur » est un ordre, « j'ai lancé l'aspirateur » et « je m'en vais me coucher » n'en sont pas. Écrites comme les rend
// wordsOf : sans accents, ni apostrophes, ni lettres doublées.
const { list, rawWordsOf, wordsOf } = require('./mots');

const PLEASE = 's il (?:te|vous) plait|stp';
const BEFORE = `(?:(?:${PLEASE}|bonjour|salut|veuilez|(?:est ce que )?(?:tu peux|vous pouvez)|(?:peux|veux|pourais) tu|(?:pouvez|pouriez) vous|je (?:veux|voudrais) que tu) )*`;
const AFTER = `(?: (?:${PLEASE}|merci|maintenant|tout de suite))*`;
exports.BEFORE = BEFORE;
exports.AFTER = AFTER;
const whole = (...parts) => new RegExp(`^${parts.join('')}$`);

const ROBOT_WORDS = list('robot aspirateur');
const ROBOT = exports.ROBOT = '(?:(?:l|la|le|mon|notre) )?(?:robot aspirateur|aspirateur robot|aspirateurs?|robot)';
// « Lance l'aspilateur », « l'aspectateur », « l'astillateur » : rien d'autre ne s'appelle ainsi.
exports.fixRobot = (sentence) => sentence.replace(/\b(?:aspirator|aspi(?:l|st)ateur|aspectateur|ast[ei]lateur)\b/, 'aspirateur');
const CLEANING = exports.CLEANING = '(?:le )?(?:menage|netoyage)(?: (?:de|dans) (?:la maison|l apartement))?';
// « Mais », « met » : « mets », tel qu'il s'entend.
const PUT = '(?:mets?|mais|metez|metre)';
const ROBOT_ORDERS = [
    ['start', `(?:lance|demare|pase)[rsz]? ${ROBOT}`],
    ['start', `(?:fais|faites|faire) (?:pase|demare)r ${ROBOT}`],
    ['start', `${PUT} (?:${ROBOT} en (?:marche|route)|en (?:marche|route) ${ROBOT})`],
    ['start', `(?:(?:lance|demare|comence)[rsz]?|fais|faites|faire) ${CLEANING}`],
    ['stop', `(?:arete[rsz]?|stop|stope[rsz]?) (?:${ROBOT}|${CLEANING})`],
    ['stop', `${PUT} ${ROBOT} en pause`],
    // Tel qu'il s'entend : « renvoie à l'aspirateur à sa balle ».
    ['dock', `(?:renvoie|renvoye|envoie|ramene)[rsz]? (?:a )?${ROBOT} (?:a|sur|vers) (?:sa|la) (?:base|bale|station)`],
    ['dock', `${PUT} ${ROBOT} en charge`],
].map(([action, words]) => [action, whole(BEFORE, words, AFTER)]);
// Peut aussi être une lampe ou une prise qui s'appelle « Aspirateur ».
const ROBOT_SWITCH = [
    ['start', `(?:alume|active)[rsz]? ${ROBOT}`], ['stop', `(?:eteins?|eteint|eteindre|eteignez|coupe[rsz]?) ${ROBOT}`],
].map(([action, words]) => [action, whole(BEFORE, words, AFTER)]);

// « Mode absence » s'entend « monde absence » et « mode d'absence » ; « je suis de retour », « je cite de retour ».
const AWAY = '(?:(?:le|l|la) )?(?:mon?de (?:d )?)?(?:absence|depart)';
// Pas « je pars » ni « on part » : « je parle » s'entend pareil, et toute la maison s'éteindrait.
const TOO_CLOSE = whole('(?:je pars|on part|nous partons)', AFTER);
const LEAVING = [
    '(?:je m en vais|je quite la maison|on s en va|on quite la maison)(?: au revoir| bone journe)?',
    `(?:(?:active|lance|pase)[rsz]?|${PUT})(?: en)? ${AWAY}`, 'mon?de (?:d )?absence',
].map((words) => whole(words, AFTER));
const BACK = [
    '(?:bonjour |salut |c est bon )?(?:je suis|on est|nous somes) (?:rentre[rs]?|(?:de )?retour)', 'je (?:cite|cis) de retour',
    `(?:desactive|arete|coupe|termine)[rsz]? ${AWAY}`,
].map((words) => whole(words, AFTER));

const refuse = (reason) => ({ type: 'refused', reason });

/**
 * lamps : comme Lumos.findAll().
 * Rend { type: 'robot', action: 'start', 'stop' ou 'dock' }, { type: 'absence', isActive },
 * un refus, ou null si la phrase parle d'autre chose.
 */
exports.findPhrase = function (text, { lamps }) {
    const sentence = exports.fixRobot(wordsOf(text).join(' '));
    // « Passé l'aspirateur » : c'est fait, pas à faire.
    const isPast = rawWordsOf(text).some((word) => /é(e?s?)$/.test(word.normalize('NFC')));
    const isLamp = lamps.some(({ name }) => wordsOf(name).some((word) => ROBOT_WORDS.has(word)));
    const robot = !isPast && [...ROBOT_ORDERS, ...(isLamp ? [] : ROBOT_SWITCH)].find(([, pattern]) => pattern.test(sentence));
    if (robot) return { type: 'robot', action: robot[0] };
    if (LEAVING.some((pattern) => pattern.test(sentence))) return { type: 'absence', isActive: true };
    if (BACK.some((pattern) => pattern.test(sentence))) return { type: 'absence', isActive: false };
    if (TOO_CLOSE.test(sentence)) return refuse('Pour partir, dites « je m’en vais » ou « mode absence ».');
    return null;
};
