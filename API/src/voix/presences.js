// Y a-t-il quelqu'un en ce moment ? « Y a-t-il quelqu'un dans le salon ? », « est-ce que la maison est vide ? », « où y a-t-il quelqu'un ? », « qui est dans la chambre ? ». Des phrases entières,
// comme dans questions.js, et des pièces à leur nom exact. Pendant une absence, au passé, c'est visites.js qui la lit. Rien ici ne donne d'ordre ; la réponse est dans apercevoir.js.
const { WHOLE_HOUSE, sensorsAt } = require('./climat');
const { wordsOf } = require('./mots');
const { BEFORE } = require('./phrases');
const { NOW, START, TELL, WHETHER } = require('./questions');
const { HOUSE, OTHER_TIME, THEY, WHERE, WHO } = require('./visites');

const whole = (...parts) => new RegExp(`^${parts.join('')}$`);

const STILL = '(?:(?:encore|toujours|deja|bien) )?';
const IS = '(?:(?:l )?est|et|sont|son)';
const LIEU = '(?<place>(?:dans|a|au|en|chez) .+?|la|ici|quelque part|partout)';
const PLACE = `(?: ${LIEU})??`;
const FIRST = '(?<place>(?:dans|a|au|en|chez) .+?) ';
// « Y a-t-il » s'entend « et a-t-il » ou « est-il » ; « est-ce qu'il n'y a personne », « Hercul n'y a personne ».
const THERE = `(?:(?:${WHETHER}|${BEFORE}${TELL}s )il y a|${START}(?:(?:y|et) a t il|est il)) ${STILL}`;
const THERE_NOT = `(?:(?:${WHETHER}|${BEFORE}${TELL}s )il (?:n )?y a|${START}(?:n )?(?:y|et) a t il|her[a-z]{2,4} n y a) (?:vraiment |bien |plus )?persone`;
const SEES = `(?:${WHETHER}(?:tu vois|vous voyez|la maison voit|les capteurs voient)|${START}(?:vois tu|voyez vous)) ${STILL}`;
const EMPTY = '(?:vides?|deserte?s?|inocupe[ersz]*)';
const BUSY = 'ocupe[ersz]*';
// Le lieu se dit à la fin ou au début.
const anywhere = (asked, ...parts) => [[asked, whole(...parts, PLACE, NOW)], [asked, whole(FIRST, ...parts, NOW)]];
const ASKED = [
    // D'abord : « dans quelle pièce » n'est pas le nom d'une pièce.
    ...anywhere('where', START, WHERE, `(?: est ce qu)? (?:il y a|(?:y|et) a t il) ${STILL}${WHO}`),
    ['where', whole(START, `quele?s? pieces? ${IS} ${STILL}${BUSY}`, NOW)],
    ['who', whole(START, `(?:qui|qui est ce qui) ${IS} ${STILL}${LIEU}`, NOW)],
    ...anywhere('who', START, `(?:qui (?:y a t il|est ce qu il y a)|il y a qui)`),
    ...anywhere('any', THERE, WHO),
    ...anywhere('any', SEES, WHO),
    ['any', whole(WHETHER, `${WHO} ${IS} ${STILL}${LIEU}`, NOW)],
    ['any', whole(START, `${WHO} (?:est|sont) ${THEY} ${STILL}${LIEU}`, NOW)],
    ...anywhere('none', THERE_NOT),
];
// « Est-ce que le salon est occupé ? » : seulement si c'est bien une pièce, car une ligne aussi est occupée, et un bac vide.
const STATES = [['any', BUSY], ['none', EMPTY]].flatMap(([asked, state]) => [
    [asked, whole(WHETHER, `(?<place>.+?) ${IS} ${STILL}${state}`, NOW)],
    [asked, whole(START, `(?<place>.+?) (?:est|sont) ${THEY} ${STILL}${state}`, NOW)],
]);
// « Il y a quelqu'un dans le salon » : un constat, ou une question dont le début s'est perdu.
const SAID = [whole(BEFORE, `il y a ${WHO}`, PLACE, NOW), whole(BEFORE, `il (?:n )?y a persone`, PLACE, NOW), whole(BEFORE, `${WHO} ${IS} ${LIEU}`, NOW)];

// isAsked : la seconde écoute ne peut alors donner qu'une réponse.
const refuse = (reason) => ({ type: 'refused', reason, isAsked: true });
const isHouse = (place) => !place || HOUSE.test(place) || WHOLE_HOUSE.test(place);

function matchOne(patterns, sentence) {
    for (const [asked, pattern] of patterns) {
        const match = pattern.exec(sentence);
        if (match) return { asked, place: match.groups?.place };
    }
    return null;
}

/**
 * sensors : comme pour findClimate.
 * Rend { type: 'question', about: 'presence', asked: 'any' (quelqu'un ?), 'none' (personne ?), 'where' (où ?) ou 'who' (qui ?), sensors: [{ card, id, room }], ou null pour toute la maison },
 * un refus, ou null si la phrase parle d'autre chose.
 */
exports.findPresence = function (text, sensors) {
    const sentence = wordsOf(text).join(' ');
    // Un capteur pas réentendu depuis le démarrage : on ne sait pas encore ce qu'il mesure.
    const able = sensors.filter(({ measures }) => measures.presence !== undefined || Object.keys(measures).length === 0);
    const read = (place) => place.split(' et ').map((one) => sensorsAt(one.split(' '), able));
    const isKnown = (place) => isHouse(place) || !read(place).includes(null);
    const state = matchOne(STATES, sentence);
    const found = matchOne(ASKED, sentence) ?? (state && isKnown(state.place) ? state : null);
    if (!found) {
        const said = matchOne(SAID.map((pattern) => [null, pattern]), sentence);
        return said && isKnown(said.place) ? refuse('Pour le savoir, demandez « est-ce qu’il y a quelqu’un », puis la pièce : « est-ce qu’il y a quelqu’un dans le salon ? ».') : null;
    }
    const { asked, place } = found;
    const question = (chosen) => ({ type: 'question', about: 'presence', asked, sensors: chosen });
    if (isHouse(place)) return question(null);
    if (OTHER_TIME.test(place)) return refuse('Je ne sais que pour ce moment : demandez « est-ce qu’il y a quelqu’un dans la maison ? ».');
    if (able.length === 0) return refuse("Aucun capteur de présence ne s'est annoncé.");
    const places = read(place);
    if (places.includes(null)) return refuse(`Pas de capteur de présence de ce nom. Les pièces : ${[...new Set(able.map(({ room }) => room))].join(', ')}.`);
    return question([...new Set(places.flat())].map(({ card, id, room }) => ({ card, id, room })));
};
