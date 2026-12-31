// La fenêtre d'une pièce : « est-ce que la fenêtre du salon est ouverte ? », « y a-t-il une fenêtre ouverte dans la chambre ? », « est-ce que j'ai oublié de fermer la fenêtre de la
// chambre ? ». Des phrases entières, comme dans questions.js, et des pièces à leur nom exact ; sans pièce, c'est questions.js qui la lit. Rien ici ne donne d'ordre ; la réponse est dans deviner.js.
const { WHOLE_HOUSE, sensorsAt } = require('./climat');
const { wordsOf } = require('./mots');
const { BEFORE } = require('./phrases');
const { CLOSED, NOW, OPEN, START, THERE_IS, WHETHER } = require('./questions');

const whole = (...parts) => new RegExp(`^${parts.join('')}$`);

const WINDOW = '(?:portes? )?fenetres?';
const THE = `(?:la|les|ma|mes|une|des|l une des|toutes les) ${WINDOW}`;
const IS = '(?:est|et|sont|son)';
// Admis ici seulement, car une question ne change rien : « n'est-elle », « m'est-elle », « était-elle » (« est-elle »), « et que la fenêtre » (« est-ce que »), « et moi, si » (« dis-moi si »), et « est » perdu.
const IS_IT = '(?:(?:[nm] )?(?:est|sont)|etai(?:t|ent)) (?:t )?(?:il|ele)s?';
const ASK = `(?:${WHETHER}|(?:et|est) que |et moi si )`;
const IS_OPEN = `(?:toujours )?${OPEN}`;
const IS_CLOSED = `(?:toujours )?${CLOSED}`;
const I_HAVE = '(?:j ai|on a)';
const IN = ' (?<place>(?:du|de|des|d|dans|a|au|en) .+?)';
const FIRST = '(?<place>(?:dans|a|au) .+?) ';
// La pièce se dit après la fenêtre, à la fin ou au début.
const anywhere = (asked, start, name, state) => [whole(start, name, IN, state, NOW), whole(start, name, state, IN, NOW), whole(FIRST, start, name, state, NOW)].map((pattern) => [asked, pattern]);
const ASKED = [
    ...anywhere('any', ASK, THE, `(?: ${IS})? ${IS_OPEN}`),
    ...anywhere('any', START, THE, ` ${IS_IT} ${IS_OPEN}`),
    ...anywhere('any', THERE_IS, ` (?:une|des|d autres) ${WINDOW}`, `(?: qui ${IS})? ${IS_OPEN}`),
    ...anywhere('any', WHETHER, `${I_HAVE} laise[rsz]? ${THE}`, ` ${OPEN}`),
    ...anywhere('any', WHETHER, `${I_HAVE} oublie[rsz]? de fermer ${THE}`, ''),
    ...anywhere(null, START, `quele?s? ${WINDOW}`, `(?: ${IS})? ${IS_OPEN}`),
    ...anywhere('well', ASK, THE, `(?: ${IS})? ${IS_CLOSED}`),
    ...anywhere('well', START, THE, ` ${IS_IT} ${IS_CLOSED}`),
];
// « La fenêtre du salon est ouverte » : un constat, ou une question dont le début s'est perdu.
const SAID = anywhere(null, BEFORE, THE, ` ${IS} (?:${IS_OPEN}|${IS_CLOSED})`);

// isAsked : la seconde écoute ne peut alors donner qu'une réponse.
const refuse = (reason) => ({ type: 'refused', reason, isAsked: true });

/**
 * sensors : comme pour findClimate.
 * Rend { type: 'question', about: 'windows', asked: 'any' (ouverte ?), 'well' (fermée ?) ou null (laquelle ?), sensors: [{ card, id, room }] }, la question de questions.js pour « de la
 * maison », un refus, ou null si la phrase parle d'autre chose.
 */
exports.findWindow = function (text, sensors) {
    const sentence = wordsOf(text).join(' ');
    // Un capteur pas réentendu depuis le démarrage : on ne sait pas encore ce qu'il mesure.
    const able = sensors.filter(({ measures }) => measures.temperature !== undefined || Object.keys(measures).length === 0);
    const read = (place) => place.split(' et ').map((one) => sensorsAt(one.split(' '), able));
    const found = ASKED.map(([asked, pattern]) => ({ asked, place: pattern.exec(sentence)?.groups.place })).find(({ place }) => place);
    if (!found) {
        const said = SAID.map(([, pattern]) => pattern.exec(sentence)?.groups.place).find(Boolean);
        return said && !read(said).includes(null) ? refuse('Pour le savoir, demandez « est-ce que la fenêtre », puis la pièce : « est-ce que la fenêtre du salon est ouverte ? ».') : null;
    }
    const { asked, place } = found;
    if (WHOLE_HOUSE.test(place)) return { type: 'question', about: 'alerts', asked, only: 'drop' };
    if (able.length === 0) return refuse("Aucun capteur de température ne s'est annoncé : je ne peux rien supposer des fenêtres.");
    const places = read(place);
    if (places.includes(null)) return refuse(`Pas de capteur de température de ce nom. Les pièces : ${[...new Set(able.map(({ room }) => room))].join(', ')}.`);
    return { type: 'question', about: 'windows', asked, sensors: [...new Set(places.flat())].map(({ card, id, room }) => ({ card, id, room })) };
};
