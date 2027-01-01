// Les questions sur la maison : ce qui est allumé, l'état de la porte, le temps qui reste à une minuterie, le prochain réveil, le prochain horaire, les alertes, le robot et la serrure, les prises. Elles ne changent rien. Des
// phrases entières, comme dans phrases.js, et qui demandent vraiment (« est-ce que… », « … est-elle… ») : le ton ne s'écrit pas, « la
// porte est fermée » peut être un constat. Écrites comme les rend wordsOf : sans accents ni lettres doublées (« fermée » : « ferme »).
const { wordsOf } = require('./mots');
const { AFTER, BEFORE, CLEANING, ROBOT } = require('./phrases');
const { DAY, NOUN, WAKE, readDay } = require('./reveils');

const NOW = `(?: (?:en ce moment|actuelement|la))?${AFTER}`;
const TELL = '(?:(?:me |nous )?(?:dis|dites|dire|montre[rz]?)(?: moi| nous)? )';
const START = `${BEFORE}${TELL}?`;
// « Dis-moi si la porte est fermée » ; « si la porte est fermée », seul, est une condition.
const WHETHER = `(?:${START}est ce que? |${BEFORE}${TELL}si )`;
Object.assign(exports, { NOW, START, TELL, WHETHER });
const STILL = '(?:(?:bien|encore|toujours|deja) )?';
const whole = (...parts) => new RegExp(`^${parts.join('')}$`);

// « Allumé » s'entend aussi « allumer », « rallumé » et « mallumé » ; « est éteint », « est déteint ».
const ON = '[rm]?alum(?:e[srz]?|ait|aient)';
const OFF = 'd?etein(?:te?s?|es?|s)';
const IS = '(?:est|et|sont|son|reste|restent)';
// « Quelles langues sont allumées » : des lampes.
const LAMPS = '(?:lumieres?|lampes?|langues|ampoules?)';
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

// Pas seulement les lampes : « ce qui est allumé », « quelque chose d'allumé », « tout », « toute la maison ». Dès que les lampes sont nommées, elles seules.
const NAMES_LAMPS = new RegExp(`\\b${LAMPS}\\b`);
// « Est-ce que le salon… » : pas de « ce qui ».
const NAMES_ALL = /\bqu est ce qu|(?<!\best )\bce qu|\bquelque chose\b|\btoute?\b|\b(?:maison|apartement)\b/;
const asksAll = (sentence) => NAMES_ALL.test(sentence) && !NAMES_LAMPS.test(sentence);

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
// « S'éteint » s'entend « s'était » ou « c'était ». Un appareil « s'arrête ».
const GOES_OFF = '(?:[sc] etait|(?:ne )?s (?:eteint|eteigne|eteignent|eteins|eteindra|eteindre|arete(?:nt|ra)?)|va s (?:eteindre|areter)|soit eteinte?)(?:(?: t)? (?:il|ele))?';
const TIMERS = [
    whole(START, LEFT, `(?: (?:a|sur|pour|avant la fin de) (?:la|ma|cete|les|mes|le) ${TIMER})?`, PLACE, NOW),
    whole(START, LEFT, `(?: (?:avant que?|pour que?)) (?<subject>.+?) ${GOES_OFF}`, NOW),
    whole(START, `(?:dans )?combien de ${TIME} (?:avant que? )?(?:est ce que? )?(?<subject>.+?) ${GOES_OFF}`, NOW),
    whole(START, `(?:(?:dans )?combien de ${TIME}|quand) (?:est ce que? )?s (?:etein(?:t|s|dra)|arete(?:ra)?) (?<subject>.+?)`, NOW),
    whole(START, `quand (?:est ce que? )?(?<subject>.+?) ${GOES_OFF}`, NOW),
    whole(START, `(?:ou en est|ou en sont) (?:la|ma|les|mes) ${TIMER}`, PLACE, NOW),
    whole(START, `(?:est ce qu il y a|y a t il) (?:encore )?(?:une|des) ${TIMER}(?: en cours)?`, PLACE, NOW),
    whole(START, `(?:queles sont les|queles) ${TIMER}(?: (?:sont )?en cours)?`, NOW),
];

// Le prochain réveil et le prochain horaire. « J'ai un réveil demain » et « mon réveil est à sept heures » sont des constats.
// « À quelle leur passe l'aspirateur ».
const AT = '(?:(?:a |pour )?quele? (?:heures?|leurs?)|quand)';
const WHEN = `${AT}(?: est ce que?)?`;
const onDay = (name = 'day') => `(?: (?:(?:de|du|d|pour) )?(?<${name}>${DAY}|aujourd hui|ce soir|ce matin))?`;
const ON_DAY = onDay();
const PLANNED = '(?:(?:bien |deja )?(?:regle|programe|active|enregistre|defini|prevu|mis)[ersz]*)';
// « Mon réveil » s'entend aussi « mon éveil », « mon t'éveil », « mon rêve » ; « sonne », « somme ». Se tromper ne change rien, et la réponse dit de quoi elle parle.
const BELL = `(?:${NOUN}|(?:t )?p?r?eveil|reve)`;
const ALARM = `(?:(?:le|mon|notre|ce) (?:prochain )?${BELL}|(?:l|mon|ma|la) (?:prochaine )?alarme)`;
const RINGS = `(?:(?:est|et|sera)(?:(?: (?:il|ele))? ${PLANNED})?|so[nm]e(?:ra|s)?|va soner)`;
const WAKES_ME = `(?:(?:je (?:dois |vais )?me|(?:tu|vous) (?:me|nous)|on se) ${WAKE}|(?:me|nous) ${WAKE} tu)`;
const ALARM_WHEN = [
    whole(START, `${WHEN}(?: ${RINGS})? ${ALARM}`, ON_DAY, NOW),
    whole(START, `${WHEN} ${ALARM}`, ON_DAY, ` ${RINGS}(?: t il)?`, onDay('later'), NOW),
    whole(START, ALARM, ON_DAY, ` ${RINGS} ${AT}`, onDay('later'), NOW),
    whole(START, `(?:c est|ce sera) ${AT} ${ALARM}`, ON_DAY, NOW),
    whole(`(?:${START}(?:quele? est|c est quoi) |${BEFORE}${TELL})l heure (?:de ${ALARM}|du (?:prochain )?${NOUN})`, ON_DAY, NOW),
    whole(START, `(?:(?:quele?s? (?:est|sont)|tel est|c est quoi) (?:(?:mon|le|mes|les) (?:prochains? )?${BELL}|(?:ma|la|mes|les) (?:prochaines? )?alarmes?)|quele?s? (?:${NOUN}|alarmes?) (?:sont (?:${PLANNED}|a venir)|(?:ai je|j ai) ${PLANNED}))`, ON_DAY, NOW),
    whole(BEFORE, TELL, `(?:mes|les) (?:prochaine?s? )?(?:${NOUN}|alarmes?)`, ON_DAY, NOW),
    whole(START, `${WHEN} ${WAKES_ME}`, ON_DAY, NOW),
];
const HAVE = `(?:${WHETHER}(?:j ai|tu as|on a|il y a)|${START}(?:ai je|as tu|a t on|y a t il))(?: (?:bien|encore|deja))?`;
const ALARM_ANY = [
    whole(HAVE, `(?: ${PLANNED})? (?:un|une|des|le|mon|d autres)(?: autre| prochain)? (?:${BELL}|alarmes?)(?: (?:de )?${PLANNED})?`, ON_DAY, NOW),
    // « Ai-je un réveil demain » s'entend « et je réveille demain ».
    whole(START, `(?:ai|et) je ${NOUN}(?= )`, ON_DAY, NOW),
    whole(WHETHER, `(?:le|mon) (?:prochain )?${BELL}`, ON_DAY, ` (?:(?:(?:est|et) )?${STILL}${PLANNED}|sone)`, onDay('later'), NOW),
    whole(START, `(?:le|mon) (?:prochain )?${NOUN} est il ${PLANNED}`, ON_DAY, NOW),
    whole(`(?:${WHETHER}tu (?:me|nous) ${WAKE}|${START}(?:me|nous) ${WAKE} tu)`, ON_DAY, NOW),
];

const SCHEDULE = '(?:le|mon|les|mes) (?:prochains? )?horaires?';
const STARTS = `(?:(?:est|et|sont|sera)(?: ${PLANNED})?|(?:se |s )?(?:lance|declenche|demare|active|part|pase|comence)(?:ra|nt)?|va (?:se )?(?:lancer|declencher|demarer|partir|paser|comencer))`;
const SCHEDULE_WHEN = [
    whole(START, `${WHEN} (?:${STARTS} ${SCHEDULE}|${SCHEDULE} ${STARTS})`, ON_DAY, NOW),
    whole(START, `(?:c est|ce sera) ${AT} ${SCHEDULE}`, ON_DAY, NOW),
    whole(START, `(?:quele?s? (?:est|sont)|tel est|c est quoi) ${SCHEDULE}(?: ${PLANNED})?`, ON_DAY, NOW),
    whole(START, `quele?s? horaires? (?:est|sont) ${PLANNED}`, ON_DAY, NOW),
    // « Est-ce qui est prévu », « c'est ce qui est prévu ».
    whole(`(?:${START}(?:qu |c )?est |${BEFORE}${TELL})ce (?:qui est|qu il est|qu il y a de) (?:prevu|programe)`, ON_DAY, NOW),
];
const SCHEDULE_ANY = [
    whole(HAVE, ` (?:un|des|d autres)(?: autre)? horaires?(?: (?:de )?${PLANNED})?`, ON_DAY, NOW),
    whole(HAVE, ` quelque chose (?:de |d )?${PLANNED}`, ON_DAY, NOW),
];
// Une ambiance ou le robot : « à quelle heure se lance bonne nuit », « quand passe l'aspirateur ».
const LAUNCH_WHEN = [
    whole(START, `${WHEN} ${STARTS} (?<subject>.+?)`, ON_DAY, NOW),
    whole(START, `${WHEN} (?<subject>.+?) ${STARTS}(?: t? ?(?:il|ele))?`, ON_DAY, NOW),
    whole(START, `(?:c est|ce sera) ${AT} (?<subject>.+?)`, ON_DAY, NOW),
];
const THE_ROBOT = whole(`(?:${ROBOT}|${CLEANING})`);

// Le jour dit, comme dans reveils.js, ou 'today'.
function dayAsked({ day, later }) {
    const said = day ?? later;
    return said && /^(?:aujourd hui|ce (?:soir|matin))$/.test(said) ? 'today' : readDay(said);
}

function findPlanned(sentence, readAmbiance) {
    for (const [about, asked, patterns] of [['alarms', null, ALARM_WHEN], ['alarms', 'any', ALARM_ANY], ['schedules', null, SCHEDULE_WHEN], ['schedules', 'any', SCHEDULE_ANY]]) {
        const found = matchOne(patterns, sentence);
        if (found) return { type: 'question', about, asked, day: dayAsked(found.groups), ...(about === 'schedules' && { what: null }) };
    }
    for (const pattern of LAUNCH_WHEN) {
        const said = pattern.exec(sentence)?.groups;
        const ambiance = said && readAmbiance(said.subject.split(' '));
        // Plusieurs lui ressemblent : dire lesquelles.
        if (ambiance?.type === 'refused') return ambiance;
        const what = ambiance ? { action: 'ambiance', id: ambiance.id, name: ambiance.name } : said && THE_ROBOT.test(said.subject) ? { action: 'robot' } : null;
        if (what) return { type: 'question', about: 'schedules', asked: null, day: dayAsked(said), what };
    }
    return null;
}

// Les alertes, celles des pages Lumos et Capteurs : « est-ce que tout va bien ? », « y a-t-il une alerte ? ». Toute la maison seulement : une pièce dite ne serait pas écoutée (la fenêtre d'une pièce : fenetres.js).
const HOME = '(?: (?:(?:a|dans|de|pour) (?:toute )?(?:(?:la|ma|notre) maison|l apartement)|chez (?:moi|nous)|ici|partout|quelque part))?';
const ALL_WELL = '(?:(?:va|vas|marche|fonctione|se pase) (?:tres )?bien|(?:est|et) (?:normal|en ordre|ok|sous controle))';
// « Y a-t-il » s'entend « et a-t-il ».
const THERE_IS = `(?:${WHETHER}(?:il y a|j ai|on a)|${START}(?:est ce qu il y a|(?:y|et) a t il|ai je|a t on))(?: encore)?`;
const TROUBLE = '(?:alertes?|problemes?|soucis?|panes?|anomalies?)';
// « En panne » s'entend « en peine », « à panne ».
const SILENT = '(?:muet(?:e?s?)|hors ligne|(?:en|a) (?:pane|peine)|injoignables?|debranche[srz]?|deconecte[srz]?|(?:qui )?(?:ne )?repond(?:ent)? (?:pas|plus))';
const ANSWERS = '(?:(?:repond|marche|fonctione)(?:nt|ent)?(?: (?:bien|toutes|tous))*|(?:est|sont) (?:bien |toutes |tous )*(?:en ligne|conecte[srz]?|branche[srz]?))';
// Ce qui se demande à part : le genre d'alerte (alerte.model.js, carte.model.js), et comment il se dit.
// « Ouverte » s'entend « couverte », comme pour la porte. Aucune fenêtre n'a de capteur : la réponse ne parle que des températures.
const OPEN = '(?:(?:encore|bien|reste[srz]?|laise[srz]?) )*(?:grandes? )?c?ouverte?s?';
const CLOSED = '(?:(?:bien|toutes) )*ferme[srz]?';
Object.assign(exports, { CLOSED, OPEN, THERE_IS });
const PARTS = [
    ['card', '(?:cartes?|lampes?|lumieres?)', SILENT],
    ['silent', 'capteurs?', SILENT],
    ['cold', 'pieces?', '(?:trop )?froide?s?'],
    ['hot', 'pieces?', '(?:trop )?chaude?s?'],
    ['humid', 'pieces?', '(?:trop )?huma?i(?:d|n)es?'],
    ['drop', 'fenetres?', OPEN],
];
const ALERTS = [
    ['well', null, whole(WHETHER, `(?:tout|ca|(?:la|ma) maison) ${ALL_WELL}`, HOME, NOW)],
    ['well', null, whole(START, `tout (?:va|se pase|marche|fonctione) (?:t )?il bien`, HOME, NOW)],
    ['any', null, whole(THERE_IS, ` (?:une?|des|d|d autres|la moindre|le moindre) ${TROUBLE}(?: en cours)?`, HOME, NOW)],
    ['any', null, whole(THERE_IS, ' quelque chose (?:d anormal|qui (?:ne )?va pas|qui cloche)', HOME, NOW)],
    ['any', null, whole(WHETHER, 'quelque chose (?:ne )?va pas', HOME, NOW)],
    [null, null, whole(START, `(?:(?:queles|quels) sont (?:les|mes)|combien (?:il y a )?d|combien y a t il d) ${TROUBLE}(?: en cours| y a t il| il y a)?`, HOME, NOW)],
    [null, null, whole(`(?:${START}qu est |${BEFORE}${TELL})ce qui (?:ne )?va pas`, HOME, NOW)],
    [null, null, whole(BEFORE, TELL, '(?:les|mes) alertes(?: en cours)?', HOME, NOW)],
    [null, null, whole(START, 'coment va (?:la|ma|notre) maison', NOW)],
    ...PARTS.flatMap(([only, noun, state]) => [
        ['any', only, whole(THERE_IS, ` (?:une?|des|d autres) ${noun} ${state}`, HOME, NOW)],
        ['any', only, whole(WHETHER, `(?:une|un|des|certaines|certains) ${noun} (?:est|sont) ${state}`, HOME, NOW)],
        [null, only, whole(START, `(?:quele?s?) ${noun} (?:(?:est|sont) )?${state}`, HOME, NOW)],
    ]),
    ['well', 'card', whole(WHETHER, `(?:toutes )?les (?:cartes|lampes|lumieres) ${ANSWERS}`, HOME, NOW)],
    ['well', 'silent', whole(WHETHER, `(?:tous )?les capteurs ${ANSWERS}`, HOME, NOW)],
    ['any', 'drop', whole(WHETHER, `(?:la|les) fenetres? (?:est|sont) ${OPEN}`, HOME, NOW)],
    ['any', 'drop', whole(START, `(?:la|les) fenetres? (?:est|sont) (?:t )?(?:il|ele)s? ${OPEN}`, HOME, NOW)],
    ['any', 'drop', whole(WHETHER, `(?:j ai|on a) (?:laise[rsz]? (?:une|la|les|des) fenetres? ${OPEN}|oublie[rsz]? de fermer (?:une|la|les|des) fenetres?)`, HOME, NOW)],
    ['well', 'drop', whole(WHETHER, `(?:la|(?:toutes )?les) fenetres? (?:est|sont) ${CLOSED}`, HOME, NOW)],
    ['well', 'drop', whole(START, `(?:la|(?:toutes )?les) fenetres? (?:est|sont) (?:t )?(?:il|ele)s? ${CLOSED}`, HOME, NOW)],
    // « Est-ce qu'il fait trop froid ? », sans lieu, ce peut être dehors.
    ['any', 'cold', whole(WHETHER, `il fait trop froid(?= )`, HOME, NOW)],
    ['any', 'hot', whole(WHETHER, `il fait trop chaud(?= )`, HOME, NOW)],
];
// « Tout va bien » : un constat, comme « la porte est fermée ». Le ton ne s'écrit pas.
const SAID_WELL = whole(`(?:tout|ca) ${ALL_WELL}`, HOME, NOW);
const SAID_WINDOW = whole(`(?:une|la|les|des|toutes les) fenetres? (?:est|sont) (?:${OPEN}|${CLOSED})`, HOME, NOW);

function findAlerts(sentence) {
    const found = ALERTS.find(([, , pattern]) => pattern.test(sentence));
    if (found) return { type: 'question', about: 'alerts', asked: found[0], only: found[1] };
    if (SAID_WINDOW.test(sentence)) return { type: 'refused', reason: "Pour le savoir, demandez « est-ce qu'une fenêtre est ouverte ? ».", isAsked: true };
    return SAID_WELL.test(sentence) ? { type: 'refused', reason: 'Pour le savoir, demandez « est-ce que tout va bien ? ».', isAsked: true } : null;
}

// Un appareil à la fois : « est-ce que le robot est bloqué ? », « est-ce que la serrure répond ? ». Les noms sont ceux d'appareil.model.js.
const LOCK = '(?:(?:la|le|ma|notre) )?(?:serure|verou)(?: (?:de (?:la |ma |notre )?porte(?: d entre)?|d entre|de (?:la maison|l apartement)))?';
// « La serrure » s'entend « la cellule », ou des lettres : « la CSE est en panne », « la CDE répond ».
const LOCK_HEARD = 'la (?:celule|c[dgsv]e)';
// « Est bloqué » s'entend « l'est bloqué ».
const STUCK = `(?:[scl] )?(?:est|et|reste) ${STILL}(?:bloque|coince)[ersz]*`;
const REPLIES = `repond(?:s|re|ent)? ?(?:bien|encore|toujours)?`;
const MUTE = `(?:(?:est|et|reste) ${STILL}(?:muete?s?|hors ligne|injoignables?|debranche[ersz]*|deconecte[ersz]*)|(?:ne )?repond(?:s|ent)? (?:pas|plus))`;
const BROKEN = `(?:est|et) ${STILL}en pane`;
// Pas « est-ce que l'aspirateur marche ? » : il peut répondre sans être en train de nettoyer.
const WORKS = '(?:va bien|(?:marche|fonctione) bien|fonctione)';
const DEVICES = [
    ['robot', ROBOT, [['stuck', STUCK], ['answers', REPLIES], ['silent', MUTE], ['trouble', BROKEN], ['well', WORKS]]],
    // « La serrure est bloquée » : verrouillée, ou coincée ? Elle ne le dit pas.
    // « La serrure répond » s'entend « la série répond » : admis pour ces mots seuls, une vraie série ne répond pas.
    ['serrure', LOCK, [['answers', REPLIES], ['silent', MUTE], ['trouble', BROKEN], ['well', `(?:${WORKS}|marche)`]]],
].map(([id, noun, states]) => ({
    id,
    asked: [
        ...states.map(([asked, state]) => [asked, whole(WHETHER, `${noun} ${state}`, HOME, NOW)]),
        // « Est-il bloqué » s'entend « a-t-il bloqué ».
        ...(id === 'robot' ? [['stuck', whole(START, `${noun} (?:est|a) (?:t )?il ${STILL}(?:bloque|coince)[ersz]*`, HOME, NOW)]] : []),
        ['answers', whole(START, `${noun} repond (?:t )?(?:il|ele)(?: (?:bien|encore|toujours))?`, HOME, NOW)],
        ...(id === 'serrure' ? [['answers', whole(`(?:${WHETHER}la serie ${REPLIES}|${START}la serie repond (?:t )?ele)`, HOME, NOW)]] : []),
        ...(id === 'serrure' ? states.slice(0, 3).map(([asked, state]) => [asked, whole(WHETHER, `${LOCK_HEARD} ${state}`, HOME, NOW)]) : []),
        ['trouble', whole(START, `${noun} est (?:t )?(?:il|ele) ${STILL}en pane`, HOME, NOW)],
        ['trouble', whole(THERE_IS, ` (?:une?|des) ${TROUBLE} (?:avec|sur) ${noun}`, NOW)],
        ['well', whole(WHETHER, `tout va bien (?:avec|pour) ${noun}`, NOW)],
    ],
    // « Le robot est bloqué », « la serrure ne répond plus » : des constats.
    said: whole(`${noun} (?:${states.map(([, state]) => state).join('|')})`, HOME, NOW),
}));
const DEVICE_EXAMPLES = { robot: 'est-ce que le robot est bloqué ?', serrure: 'est-ce que la serrure répond ?' };

function findDevice(sentence) {
    for (const { id, asked, said } of DEVICES) {
        const found = asked.find(([, pattern]) => pattern.test(sentence));
        if (found) return { type: 'question', about: 'device', device: id, asked: found[0] };
        if (said.test(sentence)) return { type: 'refused', reason: `Pour le savoir, demandez « ${DEVICE_EXAMPLES[id]} ».`, isAsked: true };
    }
    return null;
}

// Une prise, par son nom : « pourquoi le ventilateur tourne ? », « est-ce que le déshumidificateur est allumé ? ». Contrairement au robot, « marche » y est
// admis : la réponse dit si elle tourne, et pourquoi.
// Admis ici seulement, car une question ne change rien : « tombe » ou « tourront » (« tourne »), « en arche », « en match » (« en marche »), « été » (« éteint »), « depuis tant » (« depuis quand »).
const PLUG_LIT = `(?:${ON}|en (?:m?arche|matche?|route)|(?:lance|demare|active)[rsz]?)`;
const PLUG_DARK = `(?:${OFF}|ete|arete[rsz]?|a l aret)`;
const RUNS = '(?:(?:tourne|marche|fonctione)(?:s|nt)?|tombe|touront)';
const PLUG_ON = `(?:${IS} ${STILL}${PLUG_LIT}|${RUNS}(?: (?:bien|encore|toujours|deja))?|[sc] est (?:${PLUG_LIT}|mise? en (?:marche|route)))`;
const PLUG_OFF = `${IS} ${STILL}${PLUG_DARK}`;
const THEY = '(?:t )?(?:il|ele)s?';
const PLUG_ASKED = [
    ...[['why', 'pour ?quoi'], ['since', 'depuis (?:quand|tant|combien de (?:temps|minutes)|quele heure)']].flatMap(([asked, word]) => [
        [asked, whole(START, word, `(?: est ce que?)? (?<subject>.+?) ${PLUG_ON}`, PLACE, NOW)],
        [asked, whole(START, word, ` (?<subject>.+?) (?:(?:est|sont) ${THEY} ${STILL}${PLUG_LIT}|${RUNS} ${THEY})`, PLACE, NOW)],
        [asked, whole(START, word, `(?: est ce que?)? ${RUNS} (?<subject>.+?)`, NOW)],
    ]),
    ['on', whole(WHETHER, `(?<subject>.+?) ${PLUG_ON}`, PLACE, NOW)],
    ['off', whole(WHETHER, `(?<subject>.+?) ${PLUG_OFF}`, PLACE, NOW)],
    ['on', whole(START, `(?<subject>.+?) (?:(?:est|sont) ${THEY} ${STILL}${PLUG_LIT}|${RUNS} ${THEY})`, PLACE, NOW)],
    ['off', whole(START, `(?<subject>.+?) (?:est|sont) ${THEY} ${STILL}${PLUG_DARK}`, PLACE, NOW)],
];
// « Le ventilateur tourne » : un constat.
const PLUG_SAID = whole(`(?<subject>.+?) (?:${PLUG_ON}|${PLUG_OFF})`, PLACE, NOW);

function findPlugs(sentence, readPlugs) {
    const read = (pattern) => {
        const said = pattern.exec(sentence)?.groups;
        return said ? readPlugs([said.subject, said.place].filter(Boolean).join(' ')) : null;
    };
    for (const [asked, pattern] of PLUG_ASKED) {
        const found = read(pattern);
        if (found) return found.type === 'refused' ? found : { type: 'question', about: 'plugs', asked, plugs: found };
    }
    return read(PLUG_SAID) ? { type: 'refused', reason: 'Pour le savoir, demandez « est-ce que », puis son nom : « est-ce que le ventilateur est allumé ? ».', isAsked: true } : null;
}

// Le nom d'une lampe, tel qu'il s'entend. Se tromper de lampe ne change rien dans la maison, et la réponse la nomme.
const MISHEARD = [[/\bcheval\b/, 'chevet'], [/\bbanque\b/, 'bande']];

// Dans une question entière : « tout ait été » (« tout est éteint »), « toutes est », « un réveil le dit » (« lundi »).
const MISHEARD_ASKED = [[/\btout (?:ait|est) ete\b/, 'tout est eteint'], [/\btoutes est\b/, 'tout est'], [/\breveil (?:le|ne) dit$/, 'reveil lundi']];

const matchOne = (patterns, sentence) => patterns.reduce((found, pattern) => found ?? pattern.exec(sentence), null);

/**
 * readTargets(words) : { targets, isWhole } pour les lampes et les pièces dites (targets null, isWhole : toute la maison), ou un refus.
 * readAmbiance(words) : l'ambiance que nomment ces mots ({ id, name }), un refus, ou null.
 * readPlugs(target) : les prises que nomme ce texte ([{ card, id }]), un refus, ou null.
 * Rend { type: 'question', about: 'lamps', asked: 'on', 'off' ou null, isEvery, withPlugs (les prises aussi), targets }, { type: 'question', about: 'door', asked: 'open',
 * 'locked' ou null }, { type: 'question', about: 'timers', targets }, { type: 'question', about: 'alarms' ou 'schedules', asked: 'any' (y en a-t-il ?) ou null (à
 * quelle heure ?), day: 'today', un jour de reveils.js ou null, what (horaires : null, { action: 'robot' } ou { action: 'ambiance', id, name }) }, { type: 'question', about: 'alerts',
 * asked: 'well' (tout va bien ?), 'any' (y en a-t-il ?) ou null (lesquelles ?), only: 'card', 'silent', 'cold', 'hot', 'humid', 'drop' (une fenêtre ouverte ?) ou null (toutes) },
 * { type: 'question', about: 'device', device: 'robot' ou 'serrure', asked: 'stuck' (bloqué ?), 'answers' (répond ?), 'silent' (muet ?), 'trouble' (un problème ?) ou 'well' (tout va bien ?) },
 * { type: 'question', about: 'plugs', asked: 'why' (pourquoi ?), 'since' (depuis quand ?), 'on' ou 'off', plugs }, un refus, ou null si la phrase ne demande rien de tout cela.
 */
exports.findQuestion = function (text, readTargets, readAmbiance = () => null, readPlugs = () => null) {
    const sentence = MISHEARD_ASKED.reduce((said, [pattern, meant]) => said.replace(pattern, meant), wordsOf(text).join(' '));
    const door = matchOne(DOOR_ASKED, sentence);
    if (door) return { type: 'question', about: 'door', asked: / etat de /.test(` ${sentence}`) ? null : door.groups?.open ? 'open' : 'locked' };

    const plugs = findPlugs(sentence, readPlugs);
    if (plugs) return plugs;

    const planned = findPlanned(sentence, readAmbiance);
    if (planned) return planned;

    const alerts = findAlerts(sentence);
    if (alerts) return alerts;

    const device = findDevice(sentence);
    if (device) return device;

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
    if (timers) {
        const { subject, place } = timers.groups ?? {};
        const said = [subject, place].filter(Boolean).join(' ');
        const plugs = said ? readPlugs(said) : null;
        if (plugs?.type === 'refused') return plugs;
        if (plugs) return { type: 'question', about: 'timers', targets: plugs.map(({ card, id }) => ({ lamp: null, room: null, plug: { card, id } })) };
        return about(timers, { about: 'timers' });
    }
    const lit = matchOne(LIT, sentence);
    if (lit) return about(lit, { about: 'lamps', asked: null, isEvery: false, withPlugs: asksAll(sentence) });
    const anyLit = matchOne(ANY_LIT, sentence);
    if (anyLit) return about(anyLit, { about: 'lamps', asked: 'on', isEvery: false, withPlugs: asksAll(sentence) });
    const isLit = matchOne(IS_LIT, sentence);
    if (!isLit) return null;
    const isEvery = /^(?:tout|toutes|tous)\b/.test(isLit.groups.subject);
    return about(isLit, { about: 'lamps', asked: isLit.groups.on ? 'on' : 'off', isEvery, withPlugs: asksAll(sentence) });
};

// Une question, peut-être mal entendue : la seconde écoute ne peut alors donner qu'une réponse, jamais un ordre.
const POLITE = new RegExp(`^${START}`);
// « Est-il tout », au début, est « éteins tout » mal entendu, pas une question.
const ASKS = /^(?:est ce qu|qu est ce|quel|combien|dans combien|(?:y|et) a t il|reste t il|il reste|quand|ou (?:en|est ce|fait il|il fait|il y a|y a t il) |dans quele? |pour ?quoi|depuis (?:quand|combien|quel)|qui est (?:ce qui|pase|entre|rentre|venu)|(?:a|pour) quel|(?:ai|et) je |as tu |a t on |fait il |c est (?:quand|(?:a )?quel))|\bquele? heure\b|. (?:est|sont|repond|tourne|marche|fonctione) (?:t )?(?:il|ele)s?\b/;
exports.soundsAsked = (words) => ASKS.test(words.join(' ').replace(POLITE, ''));
