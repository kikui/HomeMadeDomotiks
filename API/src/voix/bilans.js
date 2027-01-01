// Ce qui s'est passé : « qu'est-ce qui s'est passé aujourd'hui ? », « … hier ? », « … en mon absence ? ». Des phrases entières, comme dans questions.js. Rien ici ne donne
// d'ordre ; la réponse est dans raconter.js.
const { wordsOf } = require('./mots');
const { BEFORE } = require('./phrases');
const { NOW, START } = require('./questions');

const TELL = '(?:(?:me |nous )?(?:dis|dites|dire|montre[rz]?|raconte[rz]?|resume[rz]?)(?: moi| nous)? )';
// Admis ici seulement, car une question ne change rien : « c'est passé », « s'était passé » (« s'est passé »), « et ce qui » ou « est-ce qui » (« qu'est-ce qui »), « à faire » (« a fait »),
// « au jour de lui », « au jour de vie » ou « au jour dit » (« aujourd'hui »), « raconte-moi à la journée », « à mon absence », « en absence », « d'hier ».
const ASK = '(?:qu est|est|et|et est)';
const HAPPENED = '[sc] (?:est|etait) (?:t )?(?:il )?(?:pase|arive|produit)[ersz]*';
const HOUSE = '(?:la|ma|notre) maison';
const IN_HOUSE = `(?: (?:a|dans|chez) (?:${HOUSE}|l apartement|moi|nous))?`;
const WHAT = [
    `(?:${START}${ASK} |${BEFORE}${TELL})ce (?:qui|qu il) ${HAPPENED}`,
    `${START}(?:que|qu est ce que?) ${HAPPENED}`, `${START}qu est il arive`,
    `${START}(?:est|et) ce (?:qu il|qui) ${HAPPENED} quelque chose`,
    `${START}[sc] est il pase quelque chose`,
    `(?:${START}${ASK} |${BEFORE}${TELL})ce que? (?:${HOUSE} a|tu as) fai(?:t|re)`,
    `${START}(?:qu|que) (?:a fait ${HOUSE}|a t ele fait ${HOUSE}|as tu fait)`,
    `${START}(?:quoi de (?:neuf|nouveau)|quele?s? (?:sont les )?nouveles)`,
].join('|');
// « La journée » dit déjà quand.
const THE_DAY = `${BEFORE}(?:(?:raconte|racontons) (?:ou )?moi a |racontons moi |raconte ou moi |${TELL}(?:(?:le |un )?(?:resume|bilan) de )?|(?:(?:fais|faites|done[rz]?)(?: (?:moi|nous))? )?(?:le |un )?(?:resume|bilan) de )(?:la|ma|notre) journe(?<yesterday> d hier)?`;

const GONE = '(?:(?:(?:j|je|on|nous) (?:n )?(?:etais|etait|etions)|je suis|on est|nous somes) (?:(?:pas|plus) (?:la|a la maison)|(?:partie?s?|sortie?s?|absente?s?|dehors)))';
const AWAY = exports.AWAY = `(?:(?:en|pendant|durant|depuis|a) (?:(?:mon|notre|l) )?absence|depuis (?:mon|notre|le) depart|(?:pendant que?|quand|lorsque?|depuis que?|tant que?) ${GONE})`;
const PERIODS = [
    ['away', AWAY],
    ['yesterday', '(?:pendant |d )?(?:hier|la journe d hier|dans la journe d hier)'],
    ['today', '(?:aujourd hui|au jour (?:de (?:lui|vie)|di)|(?:dans|pendant) la journe|depuis ce matin)'],
];
const whole = (...parts) => new RegExp(`^${parts.join('')}$`);
const ASKED = PERIODS.map(([period, words]) => [period, [
    whole(`(?:${WHAT})`, IN_HOUSE, ` ${words}`, IN_HOUSE, NOW),
    whole(BEFORE, words, IN_HOUSE, ` (?:${WHAT})`, IN_HOUSE, NOW),
]]);
const DAY = whole(THE_DAY, NOW);
const STARTS_SO = new RegExp(`^(?:${WHAT})(?: |$)`);

/**
 * Rend { type: 'question', about: 'journal', period: 'today', 'yesterday' ou 'away' (la dernière absence) }, un refus (isAsked : la seconde écoute ne peut alors
 * donner qu'une réponse), ou null si la phrase parle d'autre chose.
 */
exports.findRecap = function (text) {
    const sentence = wordsOf(text).join(' ');
    const question = (period) => ({ type: 'question', about: 'journal', period });
    const day = DAY.exec(sentence);
    if (day) return question(day.groups.yesterday ? 'yesterday' : 'today');
    const found = ASKED.find(([, patterns]) => patterns.some((pattern) => pattern.test(sentence)));
    if (found) return question(found[0]);
    // Un autre moment, un autre lieu, ou rien de dit : ne pas répondre sur la journée comme si de rien n'était.
    return STARTS_SO.test(sentence)
        ? { type: 'refused', reason: 'Je sais dire ce qui s’est passé dans la maison « aujourd’hui », « hier » ou « en mon absence » : lequel ?', isAsked: true } : null;
};
