// Quelqu'un est-il passé ? « Est-ce que quelqu'un est passé en mon absence ? », « où est-ce que quelqu'un est passé ? », « qui est venu dans le salon en mon absence ? ». Des phrases
// entières, comme dans questions.js, et des pièces à leur nom exact. Rien ici ne donne d'ordre ; la réponse est dans guetter.js.
const { AWAY } = require('./bilans');
const { sensorsAt } = require('./climat');
const { wordsOf } = require('./mots');
const { BEFORE } = require('./phrases');
const { NOW, START, TELL, WHETHER } = require('./questions');

const whole = (...parts) => new RegExp(`^${parts.join('')}$`);

const WHO = '(?:quelqu un(?: d autre)?|une persone|(?:des|d autres) (?:gens|persones)|du monde|un (?:visiteur|inconu|intrus|voleur|cambrioleur)|des (?:visiteurs|inconus|intrus|voleurs|cambrioleurs))';
const COME = '(?:pase|entre|rentre|venu|arive)[ersz]*';
// Admis ici seulement, car une question ne change rien : « a passé », « n'est passé », « de passait », « dépassé » (« est passé »), « dans mon absence », « en en absence ».
const CAME = `(?:(?:(?:n )?est|et|sont|soit|serait) (?:(?:bien|deja|encore) )?${COME}|(?:a|avait) pase[rsz]?|de pas(?:e[rsz]?|ait)|depase[rsz]?)`;
const THEY = '(?:t )?(?:il|ele)s?';
const VISIT = '(?:du pasage|de la visite|(?:une|des|d autres) visites?|(?:un|des) pasages?)';
const SEEN = '(?:vu|vue|detecte[rsz]?|repere[rsz]?|remarque[rsz]?|apercu)';
const ROOM = '(?:pieces?|chambres?|endroits?)';
const WHERE = `(?:(?:par |dans |en )?quele?s? ${ROOM}|(?:par |d )?ou)`;
const WHEN = '(?:quand|(?:a |vers )?quele?s? heures?)';
// « … en mon absence, et où ? » : la réponse le dit toujours.
const AND = `(?: et (?:${WHERE}|${WHEN}|qui))?`;
// Un lieu, avant ou après le moment, qui est déjà retiré de la phrase.
const PLACE = '(?: (?!et )(?<place>.+?))?';
const ASKED = [
    ['any', whole(WHETHER, `${WHO} ${CAME}`, PLACE, AND, NOW)],
    ['any', whole(START, `${WHO} (?:(?:est|sont) ${THEY} ${COME}|a t il pase)`, PLACE, AND, NOW)],
    ['any', whole(START, `est il ${COME} ${WHO}`, PLACE, AND, NOW)],
    ['any', whole(`(?:(?:${WHETHER}|${BEFORE}${TELL}s )il y a eu|${START}(?:y|et) a t il eu|${WHETHER}(?:j ai|on a) eu|${START}(?:ai je|a t on) eu) (?:${WHO}|${VISIT})`, PLACE, AND, NOW)],
    ['any', whole(`(?:${WHETHER}(?:tu as|vous avez|on a|la maison a|les capteurs ont)|${START}(?:as tu|avez vous|a t on|la maison a t ele|les capteurs ont ils)) ${SEEN} (?:${WHO}|${VISIT})`, PLACE, AND, NOW)],
    ['who', whole(START, `(?:qui|qui est ce qui) ${CAME}`, PLACE, AND, NOW)],
    ...[['where', WHERE], ['when', WHEN]].flatMap(([asked, word]) => [
        [asked, whole(START, word, `(?: est ce que?)? ${WHO} ${CAME}`, PLACE, AND, NOW)],
        [asked, whole(START, word, ` ${WHO} (?:est|sont) ${THEY} ${COME}`, PLACE, AND, NOW)],
        [asked, whole(START, word, ` (?:est|sont) ${COME} ${WHO}`, PLACE, AND, NOW)],
    ]),
];
// « Y a-t-il eu quelqu'un » s'entend « y a-t-il quelqu'un » ou « est-il quelqu'un » : seulement si l'absence est dite, sinon c'est maintenant.
const ASKED_AWAY = ['any', whole(`(?:${START}(?:y a t|et a t|est) il|${WHETHER}il y a) (?:${WHO}|${VISIT})`, PLACE, AND, NOW)];
// « Quelqu'un est passé en mon absence » : un constat, ou une question dont le début s'est perdu.
const SAID = whole(BEFORE, `${WHO} ${CAME}`, PLACE, NOW);
const MOMENT = new RegExp(`(?:^| )(?:${AWAY}|(?:dans|en) (?:(?:mon|en|notre) )?absence)(?= |$)`);
const HOUSE = whole('(?:(?:(?:a|dans|de) (?:toute )?(?:(?:la|ma|notre) maison|l apartement)|chez (?:moi|nous)|ici|partout|quelque part|la)(?: |$))+');
// Un autre moment : la maison ne guette personne quand on y vit.
const OTHER_TIME = /(?:^| )(?:hier|avant hier|aujourd hui|cete nuit|la nuit|ce (?:matin|soir|midi)|cet apres midi|demain|lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche|semaine|tout a l heure|recement|journe)(?= |$)/;

Object.assign(exports, { HOUSE, OTHER_TIME, THEY, WHERE, WHO });

// isAsked : la seconde écoute ne peut alors donner qu'une réponse.
const refuse = (reason) => ({ type: 'refused', reason, isAsked: true });

/**
 * sensors : comme pour findClimate.
 * Rend { type: 'question', about: 'visits', asked: 'any' (quelqu'un ?), 'who' (qui ?), 'where' (où ?) ou 'when' (quand ?), sensors: [{ card, id, room }], ou null pour
 * toute la maison }, un refus, ou null si la phrase parle d'autre chose. Toujours pendant l'absence en cours ou la dernière : la réponse dit laquelle.
 */
exports.findVisits = function (text, sensors) {
    const sentence = wordsOf(text).join(' ');
    const rest = sentence.replace(MOMENT, '').trim();
    let found = null;
    for (const [asked, pattern] of rest === sentence ? ASKED : [...ASKED, ASKED_AWAY]) {
        const groups = pattern.exec(rest)?.groups;
        if (groups) {
            found = { asked, place: groups.place };
            break;
        }
    }
    if (!found) return SAID.test(rest) ? refuse('Pour le savoir, demandez « est-ce que quelqu’un est passé en mon absence ? ».') : null;
    const { asked, place } = found;
    const question = (chosen) => ({ type: 'question', about: 'visits', asked, sensors: chosen });
    if (!place || HOUSE.test(place)) return question(null);
    if (OTHER_TIME.test(place)) return refuse('Je ne guette les passages que pendant une absence : demandez « est-ce que quelqu’un est passé en mon absence ? ».');
    // Un capteur pas réentendu depuis le démarrage : on ne sait pas encore ce qu'il mesure.
    const able = sensors.filter(({ measures }) => measures.presence !== undefined || Object.keys(measures).length === 0);
    if (able.length === 0) return refuse("Aucun capteur de présence ne s'est annoncé.");
    const places = place.split(' et ').map((one) => sensorsAt(one.split(' '), able));
    if (places.includes(null)) return refuse(`Pas de capteur de présence de ce nom. Les pièces : ${[...new Set(able.map(({ room }) => room))].join(', ')}.`);
    return question([...new Set(places.flat())].map(({ card, id, room }) => ({ card, id, room })));
};
