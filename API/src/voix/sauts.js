// « Pas de Bonne nuit ce soir », « pas d'aspirateur demain », « rétablis Bonne nuit ce soir » : un horaire sauté une seule fois, ou rétabli. Des
// phrases entières, comme dans phrases.js, écrites comme les rend wordsOf. Le jour est obligatoire dès qu'on nomme ce qui se lance : sans lui,
// « remets bonne nuit » entendu « mets bonne nuit » lancerait l'ambiance ; avec lui, aucun ordre fait tout de suite ne se comprend.
const { rawWordsOf, wordsOf } = require('./mots');
const { AFTER, BEFORE, CLEANING, ROBOT } = require('./phrases');
const { DAYS, readDay } = require('./reveils');

const whole = (...parts) => new RegExp(`^${parts.join('')}$`);

const PARTS = { matin: 'morning', 'apres midi': 'afternoon', soir: 'evening', nuit: 'evening' };
const WHEN = `(?:aujourd hui|(?:ce|cete?) (?:soir|nuit|matin|apres midi)|(?:demain|apres demain|${DAYS.join('|')})(?: (?:matin|soir|apres midi))?)`;
const readWhen = (words) => {
    const part = /(?:^| )(matin|soir|nuit|apres midi)$/.exec(words)?.[1];
    const day = part ? words.slice(0, -part.length).trim() : words;
    return { day: ['aujourd hui', 'ce', 'cet', 'cete'].includes(day) ? 'today' : readDay(day), part: PARTS[part] ?? null };
};

// Tel qu'il s'entend (mesuré) : « l'aspirateur de main », « sauf de bonne nuit ce soir », « l'établi bonne nuit ce soir », « premier l'aspirateur
// demain ». Une erreur se lit dans la réponse, à confirmer.
const MISHEARD = [
    [/\bde [mn]ains?\b/, 'demain'], [/ le dit$/, ' lundi'], [/\b(?:aspirator|a(?:spi|ste|sti)lateur|stylateur)\b/, 'aspirateur'], [/\b(?:pat|pate|fas) (?=d[eu]? )/, 'pas '],
    [/^(?:saude|sauf|saut)(?: d[eu]?)? /, 'saute '], [/^l etabli[st]? (?:d )?/, 'retablis '], [/^(?:premier|promet|romet|rome est|remede) (?:d )?/, 'remets '], [/\bne danse pas\b/, 'ne lance pas'],
];

const FIRST = `(?:(?:pour )?(?<before>${WHEN}) )?`;
const LAST = `(?: (?:(?:de|du|d|pour) )?(?<after>${WHEN}))?`;
const SUBJECT = '(?<subject>.+?)';
// Un « pas » porte sur la phrase entière : elle ne peut que sauter.
const NOT = '(?:pas (?:d |de |du |des )?|(?:ne? )?(?:lance|pase|demare|fais|mets?|active)[rsz]? pas (?:d )?)';
// Ni « désactive » ni « active » : l'un finit comme l'autre, et ils disent le contraire.
const SKIP_VERB = '(?:saute|anule|suprime|enleve|retire|coupe)[rsz]?|anul?';
const RESTORE_VERB = 'retabli(?:s|r|t|sez|ses)?|remet(?:s|re|ez|es)?';
const SENTENCES = [
    ['skip', true, whole(BEFORE, FIRST, NOT, SUBJECT, LAST, AFTER)],
    ['skip', false, whole(BEFORE, FIRST, `(?:${SKIP_VERB}) `, SUBJECT, LAST, AFTER)],
    ['restore', false, whole(BEFORE, FIRST, `(?:${RESTORE_VERB}) `, SUBJECT, LAST, AFTER)],
];

const THE_ROBOT = whole(`(?:${ROBOT}|${CLEANING})`);
const OF = /^(?:(?:l|le|les) )?horaires? (?:de |du |d )?/;
const ANY = /^(?:(?:l|le|les|mon|mes|tous les|aucun) )?(?<next>prochain )?horaire(?<many>s)?$/;
const REPEATED = new RegExp(`\\b(?:tou(?:s|tes) les (?:jours|soirs|matins|nuits|${DAYS.join('|')})|chaque|en semaine|week end|les? (?:${DAYS.join('|')})s?)\\b`);

const EXAMPLE = '« pas de Bonne nuit ce soir » ou « pas d’aspirateur demain »';
const refuse = (reason) => ({ type: 'refused', reason });

/**
 * readAmbiance(words) : comme pour findQuestion. Rend { type: 'skip', action: 'skip' ou 'restore', what, day, part } ; what : null (tous les
 * horaires), { action: 'robot' } ou { action: 'ambiance', id, name } ; day : 'today', un jour de reveils.js, ou null (le prochain) ; part :
 * 'morning', 'afternoon', 'evening' ou null. Ou un refus (isSkip : la seconde écoute ne peut donner que cela ; isNoRestore : ni rétablir),
 * ou null si la phrase parle d'autre chose.
 */
exports.findSkip = function (text, readAmbiance) {
    const sentence = MISHEARD.reduce((heard, [pattern, meant]) => heard.replace(pattern, meant), wordsOf(text).join(' '));
    // « Annulé l'aspirateur de demain » : c'est fait, pas à faire. « Sauté », au début, est « sauter » ou « saute » tel qu'il s'entend.
    if (rawWordsOf(text.normalize('NFC')).some((word) => /^(annul|supprim|enlev|retir|coup)é(e?s?)$/.test(word))) return null;
    for (const [action, isNot, pattern] of SENTENCES) {
        const said = pattern.exec(sentence)?.groups;
        if (!said) continue;
        const no = (reason) => ({ ...refuse(reason), isSkip: true, ...(isNot && { isNoRestore: true }) });
        const when = said.before ?? said.after;
        const subject = said.subject.replace(OF, '') || said.subject;
        const any = ANY.exec(said.subject)?.groups;
        const ambiance = any ? null : readAmbiance(subject.split(' '));
        const what = ambiance?.type === 'ambiance' ? { action: 'ambiance', id: ambiance.id, name: ambiance.name } : THE_ROBOT.test(subject) ? { action: 'robot' } : null;
        const isKnown = any || what || ambiance;
        // Sans jour, « pas de bruit » ou « annule la minuterie » ne parlent pas d'un horaire.
        if (!isKnown && !when) return null;
        // « Coupe l'aspirateur » : l'arrêter, tout de suite.
        if (!when && /\bcoupe[rsz]? /.test(sentence)) return null;
        if (REPEATED.test(sentence)) return no('À la voix, un horaire ne se saute qu’une seule fois. Pour changer ses jours, allez dans la page Règles.');
        if (!isKnown) return no(`Je ne connais pas cet horaire (« ${said.subject} » entendu). Dites ${EXAMPLE}.`);
        if (ambiance?.type === 'refused') return no(ambiance.reason);
        if (said.before && said.after) return no('Un seul jour à la fois.');
        if (!when && (!any || any.many || isNot)) return no(`Quel jour ? Dites ${EXAMPLE}.`);
        return { type: 'skip', action, what, ...(when ? readWhen(when) : { day: null, part: null }) };
    }
    return null;
};
