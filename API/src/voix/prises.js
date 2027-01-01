// Allumer ou éteindre une prise (ventilateur, déshumidificateur) à la voix, et reconnaître celle dont parle une question. À part des lampes, exprès : « allume tout » ne lance jamais un
// appareil, il faut le nommer. Des phrases entières, comme dans phrases.js, et des noms exacts : « l'humidificateur » n'est pas « le
// déshumidificateur », « le radiateur » n'est pas « le ventilateur ». Écrites comme les rend wordsOf : sans accents ni lettres doublées.
const { rawWordsOf, roomKey, wordsOf } = require('./mots');
const { AFTER, BEFORE } = require('./phrases');

// Comment on appelle chaque genre de prise, en plus de son nom dans l'application.
const KIND_NAMES = { fan: ['ventilateur', 'ventilo'], dehumidifier: ['déshumidificateur'] };

const TARGET = '(?<target>.+?)';
// « Mais » : « mets », tel qu'il s'entend, seulement devant « … en marche » (ou « … à marche »). Pas « active », la fin de « désactive ».
const PUT = '(?:mets?|mais|metez|metre)';
const RUNNING = 'en (?:marche|route)';
const FORMS = [
    [true, `(?:r?alume|lance|demare)[rsz]? ${TARGET}`],
    // « Allume », tel qu'il s'entend, tout au début et devant une prise : « à l'homme le ventilateur ».
    [true, `(?<misheard>a l home|alu) (?=(?:le|la|les|l) )${TARGET}`],
    [true, `${PUT} (?:${RUNNING} ${TARGET})`],
    [true, `${PUT} ${TARGET} (?:${RUNNING}|a marche)`],
    [false, `(?:etein[st]?|eteindre|eteignez|(?:coupe|arete|stope)[rsz]?|stop) ${TARGET}`],
    // « Éteins », tel qu'il s'entend, tout au début : « c'était le ventilateur » n'en est pas un.
    [false, `(?<misheard>etait|etais) (?=(?:le|la|les|l) )${TARGET}`],
].map(([isActive, words]) => [isActive, new RegExp(`^${BEFORE}${words}${AFTER}$`)]);

const ARTICLE = /^(?:le|la|les|l|mon|ma|mes|notre|nos|ce|cet|cete) /;
const PLACE = /^(.+?) (?:du|des|de la|de l|de|dans (?:le|la|les|l|ma|mon|notre)|dans|au|a la|a l) (.+)$/;

const refuse = (reason) => ({ type: 'refused', reason });
const keyOf = (text) => roomKey(wordsOf(text));
const tell = ({ name, room }) => (room ? `${name} (${room})` : name);

// La prise de ce nom : une liste d'une prise, un refus, ou null si rien ici ne s'appelle ainsi. isOrder: false, dans une question : toutes
// celles de ce nom, la réponse dit laquelle est où.
function findNamed(target, { plugs, lamps }, { isOrder = true } = {}) {
    const name = target.replace(ARTICLE, '');
    const called = (said, among = plugs) => {
        const exact = among.filter((plug) => keyOf(plug.name) === keyOf(said));
        return exact.length > 0 ? exact : among.filter(({ kind }) => KIND_NAMES[kind]?.some((word) => keyOf(word) === keyOf(said)));
    };
    let found = called(name);
    if (found.length === 0) {
        const [, said, place] = PLACE.exec(name) ?? [];
        const alike = said ? called(said) : [];
        if (alike.length === 0) return null;
        found = called(said, plugs.filter(({ room }) => room && keyOf(room) === keyOf(place)));
        if (found.length === 0) return refuse(`Pas de prise de ce nom à cet endroit. Il y a : ${alike.map(tell).join(', ')}.`);
    }
    if (found.length > 1 && isOrder) return refuse(`Quelle prise : ${found.map(tell).join(', ')} ? Dites son nom et sa pièce.`);
    if (lamps.some((lamp) => keyOf(lamp.name) === keyOf(name))) return refuse(`Une lampe et une prise s'appellent « ${found[0].name} » : changez l'un des deux noms, ou touchez la bonne dans Lumos.`);
    return found;
}

// « Le ventilateur et le déshumidificateur » : toutes des prises, sinon null ; ou un refus.
function readAll(target, house, options) {
    const whole = findNamed(target, house, options);
    const found = whole ? [whole] : target.split(' et ').map((part) => findNamed(part, house, options));
    if (found.includes(null)) return null;
    return found.find(({ type }) => type === 'refused') ?? [...new Set(found.flat())];
}

// « La minuterie du ventilateur », « … pour le ventilateur » : ce qui relie le nom au reste.
const LINK = /(^| et )(?:pour|du|des|de(?= (?:la|l) )|d) /g;
/**
 * Les prises dont parle une question, ou une minuterie : [{ card, id }], un refus, ou null.
 * isOrder : une seule par nom, sinon demander laquelle.
 */
exports.readPlugs = function (target, { plugs = [], lamps }, { isOrder = false } = {}) {
    const found = readAll(target.replace(LINK, '$1'), { plugs, lamps }, { isOrder });
    return Array.isArray(found) ? found.map(({ card, id }) => ({ card, id })) : found;
};

/**
 * plugs : comme Prise.findAll() ; lamps : comme Lumos.findAll().
 * Rend { type: 'plugs', orders: [{ card, id, isActive }], done }, un refus, ou null si la phrase ne commande aucune prise.
 */
exports.findPlugOrder = function (text, { plugs = [], lamps }) {
    // « Allumé le ventilateur » : c'est fait, pas à faire. Mais « dés humidificateur » est un nom.
    if (plugs.length === 0 || rawWordsOf(text).some((word) => /\p{L}{2}é(e?s?)$/u.test(word.normalize('NFC')))) return null;
    const sentence = wordsOf(text).join(' ');
    for (const [isActive, pattern] of FORMS) {
        const target = pattern.exec(sentence)?.groups.target;
        if (!target) continue;
        const chosen = readAll(target, { plugs, lamps });
        if (chosen === null) continue;
        if (chosen.type === 'refused') return chosen;
        return {
            type: 'plugs', orders: chosen.map(({ card, id }) => ({ card, id, isActive })),
            done: `${isActive ? 'Allumé' : 'Éteint'} : ${chosen.map(({ name }) => name).join(', ')}.`,
        };
    }
    return null;
};
