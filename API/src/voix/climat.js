// L'air d'une pièce : « il fait combien dans la chambre ? », « est-ce que la salle de bain est humide ? », « où fait-il le plus chaud ? ». Des phrases entières, comme dans questions.js, et
// des pièces à leur nom exact : « le ballon » n'est pas « le salon ». Rien ici ne donne d'ordre ; la réponse est dans relever.js.
const { list, roomKey, wordsOf } = require('./mots');
const { AFTER, BEFORE } = require('./phrases');
const { NOW, START, TELL, WHETHER } = require('./questions');

const whole = (...parts) => new RegExp(`^${parts.join('')}$`);

const IS_IT = '(?:fait il|il fait|y a t il|il y a|est ce qu il fait|est ce qu il y a)';
// Admis ici seulement, car une question ne change rien : « humilité » (« humidité »), « faites-y froid » (« fait-il »), « était l'humide » (« est-elle humide »), « à température ».
const DAMP = 'humi[dl]ite';
const HUMIDITY = `(?:(?:taux (?:d )?)?${DAMP}|hygrometrie)`;
const NOUN = `(?:(?:la |l |le |a )?(?:temperature|${HUMIDITY}))`;
const NOUNS = `${NOUN}(?: et ${NOUN})?`;
const PLACE = '(?: (?<place>.+?))?';
// « Dans la chambre, il fait combien ? »
const FIRST = '(?:(?<first>(?:dans|a|au) .+?) )?';
// Une valeur. La plus longue façon de demander d'abord : le reste est la pièce.
const VALUES = [
    `quele?s? ${NOUNS} ${IS_IT}`, `combien (?:de degres |d ${DAMP} )?${IS_IT}`, `(?:il fait|il y a|y a t il) combien (?:de degres|d ${DAMP})`,
    'il fait (?:combien|quele? temperature)', `(?:il y a|y a t il) quel (?:taux d )?${DAMP}`, `combien (?:de degres|d ${DAMP})`,
    `(?:(?:quele?s? (?:est|et|sont)|c est quoi|done[rsz]?(?: moi)?) )?${NOUNS}`, `quele?s? ${NOUNS}`,
].map((words) => whole(START, FIRST, `(?<asked>${words})`, PLACE, NOW));

// Une question à laquelle on répond par oui ou non, d'après les seuils de la page Capteurs : 'humid', 'hot' et 'cold' sont ceux d'alerte.model.js.
const HOW = '(?:(?:trop|bien|tres|vraiment|asez|plutot|encore|toujours|un peu) )*';
const STATE = `${HOW}(?:(?<humid>humides?)|(?<hot>chaude?s?)|(?<cold>froide?s?))`;
const IS = '(?:est|et|sont|son|reste)';
const CHECKS = [
    whole(WHETHER, FIRST, `(?:il fait|c est) ${STATE}`, PLACE, NOW),
    whole(START, FIRST, `(?:fait il|faites (?:il|y)) ${STATE}`, PLACE, NOW),
    whole(`(?:${WHETHER}il y a|${START}y a t il) (?:(?:trop|beaucoup|encore) )*(?:d |de l )(?<humid>${DAMP})`, PLACE, NOW),
    whole(WHETHER, `(?<place>.+?) ${IS} ${STATE}`, NOW),
    whole(START, `(?<place>.+?) (?:(?:est|sont) (?:t )?(?:il|ele)s?|etait l) ${STATE}`, NOW),
];
// « La salle de bain est humide » : un constat, ou une question dont le début s'est perdu.
const SAID = [whole(BEFORE, `(?:il fait|c est) ${STATE}`, PLACE, AFTER), whole(BEFORE, `(?<place>.+?) ${IS} ${STATE}`, AFTER)];

// La pièce la plus chaude, la plus froide ou la plus humide : toute la maison, toujours. Une pièce ou un autre lieu dit après : refusé, pas ignoré.
// Admis ici seulement : « humaine » (« humide »), « du plus », « eu plus » (« le plus »), « elle est la pièce » (« quelle est »), « vous fait-il » et « où va-t-il fait » (« où fait-il », « où est-ce qu'il fait »).
const MOST = '(?:(?:la|le|les|du|de|eu) )?plus (?:(?<humid>humides?|humaine?s?)|(?<hot>chaude?s?)|(?<cold>froide?s?))';
const MOST_DAMP = `(?:le )?plus (?:d |de l )?(?<humid>${DAMP})`;
const ROOM = '(?:pieces?|chambres?|endroits?)';
const IN_HOUSE = '(?: (?:dans|de|a|en) (?:(?:toute )?(?:la |l |ma |notre )?(?:maison|apartement)|toutes les pieces))?';
const WHICH = '(?:quele?s?|ele)';
const WHERE = `(?:ou|vous|(?:dans|a|en) quele? ${ROOM})(?: est ce que?)?`;
const MOSTS = [
    whole(START, WHERE, IN_HOUSE, ` (?:fait(?: il)?|il fait|faites (?:il|y)|(?:va|laise) t il fait|c est|est ce) ${MOST}`, IN_HOUSE, NOW),
    whole(START, WHERE, IN_HOUSE, ` (?:y a t il|il y a) ${MOST_DAMP}`, IN_HOUSE, NOW),
    whole(START, `(?:${WHICH} (?:est|et|sont)|c est (?:quoi|ou)) (?:la |l |les )?${ROOM}`, IN_HOUSE, `(?: qui est)? ${MOST}`, IN_HOUSE, NOW),
    whole(START, `${WHICH} ${ROOM}`, IN_HOUSE, ` ${IS} ${MOST}`, IN_HOUSE, NOW),
    whole(START, `quele? ${ROOM}`, IN_HOUSE, ` a ${MOST_DAMP}`, IN_HOUSE, NOW),
    whole(BEFORE, TELL, `(?:la |l )?${ROOM} ${MOST}`, IN_HOUSE, NOW),
];
const MEASURE_OF = { humid: 'humidity', hot: 'temperature', cold: 'temperature' };
const THE = { temperature: 'la température', humidity: 'l’humidité' };

const TO_PLACE = list('dans de du d a au en sur le la l les ma mon mes notre');
const WHOLE_HOUSE = whole('(?:(?:dans|de|a) )?(?:(?:toute? )?(?:la|l|ma|notre) )?(?:maison|apartement)|partout');

// isAsked : une question mal entendue ne peut donner, à la seconde écoute, qu'une réponse.
const refuse = (reason) => ({ type: 'refused', reason, isAsked: true });

// Les capteurs du lieu dit (« dans le salon »), ou null s'il n'y en a pas de ce nom exact.
function sensorsAt(words, sensors) {
    if (WHOLE_HOUSE.test(words.join(' '))) return sensors;
    for (let at = 0; at < words.length; at++) {
        const key = roomKey(words.slice(at));
        const found = sensors.filter(({ room }) => roomKey(wordsOf(room)) === key);
        if (found.length > 0) return found;
        if (!TO_PLACE.has(words[at])) return null;
    }
    return null;
}
const readPlaces = (place, sensors) => place.split(' et ').map((one) => sensorsAt(one.split(' '), sensors));

const matchOne = (patterns, sentence) => patterns.reduce((found, pattern) => found ?? pattern.exec(sentence), null)?.groups;

function readAsked(sentence) {
    const value = matchOne(VALUES, sentence);
    if (value) {
        const isHumidity = /humi[dl]ite|hygrometrie/.test(value.asked);
        const measures = [(!isHumidity || /temperature/.test(value.asked)) && 'temperature', isHumidity && 'humidity'].filter(Boolean);
        return { asked: null, measures, place: value.first && value.place ? `${value.first} ${value.place}` : value.first ?? value.place };
    }
    const check = matchOne(CHECKS, sentence);
    if (!check) return null;
    const asked = Object.keys(MEASURE_OF).find((kind) => check[kind]);
    return { asked, measures: [MEASURE_OF[asked]], place: check.first && check.place ? `${check.first} ${check.place}` : check.first ?? check.place };
}

const what = (measures) => measures.map((name) => (name === 'humidity' ? "d'humidité" : 'de température')).join(' ni ');
// Un capteur dont on n'a rien entendu compte aussi : il mesure peut-être cela, et sera nommé comme muet.
const ableTo = (sensors, measures) => sensors.filter((sensor) => Object.keys(sensor.measures).length === 0 || measures.some((name) => sensor.measures[name] !== undefined));
const toTarget = ({ card, id, room }) => ({ card, id, room });

/**
 * sensors : comme Capteur.findAll(), plus ceux qui n'ont rien dit depuis le démarrage (measures vide : on ne sait pas ce qu'ils mesurent).
 * Rend { type: 'question', about: 'climate', asked: null (combien ?), 'humid', 'hot' ou 'cold' (est-ce que… ?), measures: ['temperature', 'humidity'] ou l'une
 * des deux, sensors: [{ card, id, room }] }, la même avec most: 'humid', 'hot' ou 'cold' (quelle pièce l'est le plus ?) et tous les capteurs de la mesure, un refus, ou null si la phrase parle d'autre chose.
 */
exports.findClimate = function (text, sensors) {
    const sentence = wordsOf(text).join(' ');
    const extreme = matchOne(MOSTS, sentence);
    if (extreme) {
        const most = Object.keys(MEASURE_OF).find((kind) => extreme[kind]);
        const measures = [MEASURE_OF[most]];
        const able = ableTo(sensors, measures);
        if (able.length === 0) return refuse(`Aucun capteur ${what(measures)} ne s'est annoncé.`);
        return { type: 'question', about: 'climate', asked: null, most, measures, sensors: able.map(toTarget) };
    }
    const question = readAsked(sentence);
    if (!question) {
        const said = matchOne(SAID, sentence);
        const isRoom = said?.place && !readPlaces(said.place, sensors).includes(null);
        return isRoom && sensors.length > 0 ? refuse('Pour le savoir, demandez « est-ce que », puis la pièce : « est-ce que la salle de bain est humide ? ».') : null;
    }
    const { asked, measures, place } = question;
    const able = ableTo(sensors, measures);
    if (able.length === 0) return refuse(`Aucun capteur ${what(measures)} ne s'est annoncé.`);
    // Sans lieu, ce peut être le temps qu'il fait dehors.
    if (!place) return refuse(`Dans quelle pièce ? Dites par exemple « quelle est ${THE[measures[0]]}, ${able[0].room} », ou « dans la maison ».`);
    const found = readPlaces(place, able);
    if (found.includes(null)) return refuse(`Pas de capteur ${what(measures)} de ce nom. Les pièces : ${[...new Set(able.map(({ room }) => room))].join(', ')}.`);
    return { type: 'question', about: 'climate', asked, measures, sensors: [...new Set(found.flat())].map(toTarget) };
};
