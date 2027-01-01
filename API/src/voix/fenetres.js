// La fenêtre d'une pièce : « est-ce que la fenêtre du salon est ouverte ? », « y a-t-il une fenêtre ouverte dans la chambre ? », « est-ce que j'ai oublié de fermer la fenêtre de la
// chambre ? », et au passé, « … est-elle restée ouverte cette nuit ? ». Des phrases entières, comme dans questions.js, et des pièces à leur nom exact ; sans pièce, c'est questions.js qui la lit. Rien ici ne donne d'ordre ; la réponse est dans deviner.js.
const { WHOLE_HOUSE, readSpan, sensorsAt } = require('./climat');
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

// Le passé, le moment déjà retiré par readSpan (climat.js) ; sans pièce, toute la maison. « Est » s'y perd aussi (« la fenêtre du salon restée ouverte »).
const ever = (asked, start, name, state) => [...anywhere(asked, start, name, state), [asked, whole(start, name, state, NOW)]];
const ADVERB = '(?:(?:bien|encore|toujours) )*';
const WAS = `(?:(?:${IS} )?${ADVERB}reste[rsz]?|etai(?:t|ent)|(?:a|ont) ete)`;
const WAS_IT = `(?:(?:(?:[nm] )?(?:est|sont) (?:t )?(?:il|ele)s? ${ADVERB}reste[rsz]?)|etai(?:t|ent) (?:t )?(?:il|ele)s?|(?:a|ont) (?:t )?(?:il|ele)s? ete)`;
const THERE_WAS = `(?:${WHETHER}il y (?:a eu|avait)|${START}(?:est ce qu il y (?:a eu|avait)|(?:y|et) a t il eu|y avait (?:t )?il))`;
const DID_I = `(?:${WHETHER}${I_HAVE}|${START}(?:(?:ai|et) je|a t on))`;
const ONE = ` (?:une|des|d autres) ${WINDOW}`;
const WAS_ASKED = [
    ...ever('any', ASK, THE, ` ${WAS} ${OPEN}`),
    ...ever('any', START, THE, ` ${WAS_IT} ${OPEN}`),
    ...ever('any', THERE_WAS, ONE, `(?: qui (?:${WAS}|${IS}))? ${OPEN}`),
    ...ever('any', THERE_IS, ONE, `(?: qui)? ${WAS} ${OPEN}`),
    ...ever('any', DID_I, ` laise[rsz]? ${THE}`, ` ${OPEN}`),
    ...ever('any', DID_I, ` oublie[rsz]? de fermer ${THE}`, ''),
    ...ever(null, START, `quele?s? ${WINDOW}`, ` ${WAS} ${OPEN}`),
    ...ever('well', ASK, THE, ` ${WAS} ${CLOSED}`),
    ...ever('well', START, THE, ` ${WAS_IT} ${CLOSED}`),
];
const WAS_SAID = ever(null, BEFORE, THE, ` ${WAS} (?:${OPEN}|${CLOSED})`);
// « Est-ce que la fenêtre est ouverte cette nuit ? » : maintenant, ou la nuit passée ?
const IS_ASKED = [...ASKED, ...ever('any', ASK, THE, ` ${IS} (?:${IS_OPEN}|${IS_CLOSED})`), ...ever('any', START, THE, ` ${IS_IT} (?:${IS_OPEN}|${IS_CLOSED})`), ...ever('any', THERE_IS, ONE, `(?: qui ${IS})? ${IS_OPEN}`)];
// Des moments propres aux fenêtres : « toute la nuit », « pendant la nuit ».
const WHOLE_SPANS = [[/(?<=^| )(?:toute|pendant|durant|dans) (?=(?:toute )?(?:la nuit (?:derniere|pase)|cete nuit|la journe d hier)(?= |$))/, ''], [/(?<=^| )(?:toute|pendant|durant|dans) (?:toute )?la nuit(?= |$)/, 'cete nuit'],
    [/(?<=^| )(?:pendant )?toute la journe(?= |$)/, 'dans la journe']];
// D'autres moments : refusés, jamais lus comme « hier » ou « cette nuit ».
const OTHER_SPAN = /(?:^| )(?:ce (?:matin|midi|soir)|cet apres midi|avant hier|hier (?:soir|matin|midi|apres midi)|(?:lun|mar|mercre|jeu|vendre|same)di(?: dernier)?|dimanche(?: dernier)?)(?= |$)/;
const EXAMPLE = '« est-ce que la fenêtre du salon est restée ouverte cette nuit ? »';

// isAsked : la seconde écoute ne peut alors donner qu'une réponse.
const refuse = (reason) => ({ type: 'refused', reason, isAsked: true });

/**
 * sensors : comme pour findClimate.
 * Rend { type: 'question', about: 'windows', asked: 'any' (ouverte ?), 'well' (fermée ?) ou null (laquelle ?), sensors: [{ card, id, room }] }, la question de questions.js pour « de la
 * maison », la même avec span: 'night', 'today' ou 'yesterday' (est-elle restée ouverte ? sans pièce ou « de la maison » : tous les capteurs de température), un refus, ou null si la phrase
 * parle d'autre chose.
 */
exports.findWindow = function (text, sensors) {
    const sentence = wordsOf(text).join(' ');
    if (!/fenetre/.test(sentence)) return null;
    // Un capteur pas réentendu depuis le démarrage : on ne sait pas encore ce qu'il mesure.
    const able = sensors.filter(({ measures }) => measures.temperature !== undefined || Object.keys(measures).length === 0);
    const read = (place) => place.split(' et ').map((one) => sensorsAt(one.split(' '), able));
    const ask = (asked, places, span) => {
        if (able.length === 0) return refuse("Aucun capteur de température ne s'est annoncé : je ne peux rien supposer des fenêtres.");
        if (places.includes(null)) return refuse(`Pas de capteur de température de ce nom. Les pièces : ${[...new Set(able.map(({ room }) => room))].join(', ')}.`);
        return { type: 'question', about: 'windows', asked, ...(span && { span }), sensors: [...new Set(places.flat())].map(({ card, id, room }) => ({ card, id, room })) };
    };
    const matchIn = (patterns, rest) => patterns.map(([asked, pattern]) => ({ asked, said: pattern.exec(rest) })).find(({ said }) => said);
    if (OTHER_SPAN.test(sentence) && matchIn(WAS_ASKED, sentence.replace(OTHER_SPAN, '').trim())) return refuse('Je ne sais répondre que pour « cette nuit », « aujourd’hui » ou « hier ».');
    const past = readSpan(WHOLE_SPANS.reduce((said, [pattern, meant]) => said.replace(pattern, meant), sentence));
    if (past) {
        const was = matchIn(WAS_ASKED, past.rest);
        if (was) return ask(was.asked, was.said.groups?.place ? read(was.said.groups.place) : [able], past.span);
        if (matchIn(IS_ASKED, past.rest) || matchIn(WAS_SAID, past.rest)) return refuse(`Pour le savoir, demandez si elle « est restée ouverte » : ${EXAMPLE}.`);
        return null;
    }
    const found = ASKED.map(([asked, pattern]) => ({ asked, place: pattern.exec(sentence)?.groups.place })).find(({ place }) => place);
    if (!found) {
        const said = SAID.map(([, pattern]) => pattern.exec(sentence)?.groups.place).find(Boolean);
        return said && !read(said).includes(null) ? refuse('Pour le savoir, demandez « est-ce que la fenêtre », puis la pièce : « est-ce que la fenêtre du salon est ouverte ? ».') : null;
    }
    const { asked, place } = found;
    if (WHOLE_HOUSE.test(place)) return { type: 'question', about: 'alerts', asked, only: 'drop' };
    return ask(asked, read(place));
};
