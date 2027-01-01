// « Dans 30 minutes », « dans une heure et demie », « au bout d'un quart d'heure » : la durée, en minutes. Une durée qui n'est pas
// entièrement comprise n'en est pas une : « dans mille huit cent trente minutes » ne vaut pas trente minutes.
const { wordsOf } = require('./mots');

const UNITS = `zéro un deux trois quatre cinq six sept huit neuf dix onze douze treize quatorze quinze seize dix-sept dix-huit
    dix-neuf`.split(/\s+/);
const TENS = { 20: 'vingt', 30: 'trente', 40: 'quarante', 50: 'cinquante', 60: 'soixante', 80: 'quatre-vingt' };
function say(n) {
    if (n < 20) return UNITS[n];
    if (n >= 100) return n === 100 ? 'cent' : `cent ${say(n - 100)}`;
    const ten = n >= 60 ? Math.floor(n / 20) * 20 : Math.floor(n / 10) * 10;
    if (n === ten) return TENS[ten];
    return `${TENS[ten]} ${(n - ten) % 10 === 1 && ten < 80 ? 'et ' : ''}${say(n - ten)}`;
}
const NUMBERS = new Map(Array.from({ length: 199 }, (_, i) => [wordsOf(say(i + 1)).join(' '), i + 1]));
for (const [words, n] of [...NUMBERS]) if (/\bun$/.test(words)) NUMBERS.set(`${words}e`, n);
NUMBERS.set('quatre vingts', 80);
const readNumber = exports.readNumber = (words) => (/^\d{1,4}$/.test(words) ? Number(words) : NUMBERS.get(words) ?? null);

const MINUTE = '(?:minutes?|min|mn)';
const HOUR = '(?:heures?|h)';
const FORMS = [
    [new RegExp(`^(.+) ${MINUTE}$`), (n) => n],
    [new RegExp(`^(.+) ${HOUR}$`), (n) => n * 60],
    [new RegExp(`^(.+) ${HOUR} et demie?$`), (n) => n * 60 + 30],
    [new RegExp(`^(.+) ${HOUR} et (?:un )?quart$`), (n) => n * 60 + 15],
    [new RegExp(`^(.+?) ${HOUR} (?:et )?(.+?) ${MINUTE}$`), (n, more) => (more < 60 ? n * 60 + more : null)],
    // Sans « minutes », « dans deux heures trois » est « dans deux heures », et un mot que la reconnaissance ajoute : à redire.
    [new RegExp(`^(.+?) ${HOUR} (?:et )?(.+?)$`), (n, more) => (more < 60 && (more > 9 || more === 5) ? n * 60 + more : null)],
    [/^(?:une )?demie? heure$/, () => 30], [/^(?:un )?quart d heure$/, () => 15], [/^(?:trois|3) quarts? d heure$/, () => 45],
];
function readDuration(words) {
    const sentence = words.join(' ');
    for (const [pattern, toMinutes] of FORMS) {
        const numbers = pattern.exec(sentence)?.slice(1).map(readNumber);
        if (numbers && !numbers.includes(null)) return toMinutes(...numbers) || null;
    }
    return null;
}

const LONGEST = 9;
// startOf(at) : où commence la durée annoncée par le mot at, ou null. Rend [{ minutes, at, end }], les mots at à end - 1.
function findDurations(words, startOf) {
    const found = [];
    for (let at = 0; at < words.length; at++) {
        const start = startOf(at);
        if (start === null) continue;
        // La plus longue : « dans une heure trente » n'est pas « dans une heure ».
        for (let end = Math.min(words.length, start + LONGEST); end > start; end--) {
            const minutes = readDuration(words.slice(start, end));
            if (minutes === null) continue;
            found.push({ minutes, at, end });
            at = end - 1;
            break;
        }
    }
    return found;
}
// Tous les « dans … » de la phrase qui disent une durée.
exports.findDelays = (words) => findDurations(words, (at) => (words[at] === 'dans' ? at + 1
    : words[at] === 'au' && words[at + 1] === 'bout' && ['de', 'd'].includes(words[at + 2]) ? at + 3 : null));
// Tous les « pendant … », « pour … » ; « pendant une heure » s'entend « pendant d'une heure ».
exports.findSpans = (words) => findDurations(words, (at) => (words[at] === 'pendant' && words[at + 1] === 'd' ? at + 2 : ['pendant', 'durant', 'pour'].includes(words[at]) ? at + 1 : null));

// « Pendant trente minutes » s'entend « pendant huit cent trente minutes » : plus de 99 minutes se disent en heures.
exports.isDoubtful = (words, { minutes, at, end }) => minutes > 99 && !words.slice(at, end).some((word) => /^h(eures?)?$/.test(word));

// « 1h30 », « 30min » : séparés, pour que chaque mot ait sa place.
exports.spaced = (text) => text.replace(/(\d)\s*(heures?|h|minutes?|min|mn)(?=\d|[^\p{L}]|$)/giu, '$1 $2 ');

// Un temps a été dit, peut-être mal entendu (« dans une lame », « pendant trente lames »), ou la phrase s'arrête sur « dans » ou « pour ».
exports.soundsTimed = function (words) {
    return words.some((word, i) => /^(minute|heure|seconde|pendant|durant)s?$/.test(word)
        || (['dans', 'pour'].includes(word) && !/^cents?$/.test(words[i + 1] ?? '') && (i === words.length - 1 || ['un', 'une'].includes(words[i + 1]) || readNumber(words[i + 1]) !== null)));
};

// 90 : « 1 h 30 ».
exports.tellMinutes = function (minutes) {
    const [hours, rest] = [Math.floor(minutes / 60), minutes % 60];
    if (hours === 0) return `${rest} min`;
    return rest === 0 ? `${hours} h` : `${hours} h ${String(rest).padStart(2, '0')}`;
};
