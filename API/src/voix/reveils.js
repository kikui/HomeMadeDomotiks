// « Réveille-moi à 7 heures », « pas de réveil demain », « arrête le réveil ». Des phrases entières, comme dans phrases.js, écrites comme les
// rend wordsOf (« réveille » : « reveile »). Se tromper d'heure ferait manquer un matin : une heure pas entièrement comprise est refusée.
const { rawWordsOf, wordsOf } = require('./mots');
const { AFTER, BEFORE } = require('./phrases');
const { readNumber } = require('./durees');

const whole = (...parts) => new RegExp(`^${parts.join('')}$`);

const DAYS = exports.DAYS = ['lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi', 'dimanche'];
// Pas « le lundi » : ce serait chaque lundi.
const DAY = exports.DAY = `(?:demain|apres demain|${DAYS.join('|')})(?: matin)?`;
const NOUN = exports.NOUN = 'reveil(?:es?|s)?';
const WAKE = exports.WAKE = 'reveil(?:es?|e[rz]|s)?';
// Tel qu'il s'entend : « éveille-moi », « veille-moi », « réveille-moire », « annule leur réveil », « arrête lui réveille ». Une erreur se lit
// dans la réponse, à confirmer.
const WAKE_ME = `(?:(?:${WAKE}|r?evile?|eveile?|veile) (?:moi|nous)|${WAKE} moi(?:s|re))`;
const THE = '(?:de )?(?:le|leur|lui|mon|ce|notre)';
const MISHEARD = [[/\bmoi(re)? le dit a\b/, 'moi lundi a'], [/\ba cete heures?\b/, 'a sept heures']];
// Poli, « me réveiller » demande ; seul, ce peut être la fin de « je dois me réveiller à 7 heures ».
const ASK = '(?:(?:est ce que )?(?:tu peux|vous pouvez)|(?:peux|veux|pourais) tu|(?:pouvez|pouriez) vous|je (?:veux|voudrais) que tu)';
// On dit aussi « une alarme ». La couper demande alors un jour : « annule l'alarme » peut parler d'une autre.
const NEW = `(?:(?:le|leur|mon|un|notre) ${NOUN}|(?:l|une|mon|cete) alarme)`;
const PUT = '(?:mets?|mais|metez|metre|regle[rsz]?|programe[rsz]?|ajoute[rsz]?|cre[rz]?)';

const SET_HEAD = `${BEFORE}(?:${WAKE_ME}|${ASK} (?:me|nous) ${WAKE}|(?:${PUT}|je (?:veux|voudrais)) ${NEW})`;
const SET = whole(SET_HEAD, `(?: (?:(?:de|pour) )?(?<before>${DAY}))? (?:a|pour|sur|la) (?<time>.+?)(?: (?<after>${DAY}))?(?: (?:avec|dans|sur) (?<place>.+?))?`, AFTER);
const SET_START = new RegExp(`^${SET_HEAD}(?: |$)`);
const REPEATED = new RegExp(`\\b(?:tou(?:s|tes)|chaque|en semaine|week end|les? (?:${DAYS.join('|')})s?)\\b`);

const ON_DAY = `(?:(?:de|du|pour) )?(?<day>${DAY})`;
const NO_ALARM = `${BEFORE}(?:pas d[eu] ${NOUN}|(?:ne )?(?:me|nous) ${WAKE} pas)`;
const NONE = whole(NO_ALARM, `(?: ${ON_DAY})?`, AFTER);
const CANCEL = whole(BEFORE, `(?:(?:anule|suprime|enleve|retire|coupe|desactive)[rsz]?|anul?|a nul?) (?:(?:${THE}|de) ${NOUN}(?: ${ON_DAY})?|(?:(?:les|mes|nos) (?:${NOUN}|alarmes?)|(?:l|mon) alarme) ${ON_DAY.replace('<day>', '<all>')})`, AFTER);
const STOP = whole(BEFORE, `(?:(?:arete|stope?)[rsz]?|etein(?:s|t|dre)?|eteignez) ${THE} ${NOUN}(?: ${ON_DAY})?`, AFTER);

const EXAMPLE = '« réveille-moi à 7 heures » ou « réveille-moi demain à 6 heures 30 »';
const refuse = (reason) => ({ type: 'refused', reason });

// Ce qui suit « sept heures », en minutes, ou null.
function readRest(words) {
    if (words === undefined || words === 'pile') return 0;
    if (/^et demie?$/.test(words)) return 30;
    if (/^et (?:un )?quart$/.test(words)) return 15;
    if (/^moins (?:le|un) quart$/.test(words)) return -15;
    const said = /^(moins )?(.+?)(?: minutes?)?$/.exec(words);
    const minutes = readNumber(said[2]);
    if (minutes === null || minutes > 59 || (said[1] && minutes > 30)) return null;
    return said[1] ? -minutes : minutes;
}

const readHour = (words) => (words === 'zero' ? 0 : readNumber(words));

// « Sept heures et demie », « 6 h 45 », « six trente », « midi », « neuf heures du soir ». Rend { minute (depuis minuit), isExact (matin ou
// soir ne fait pas de doute) } ou null.
exports.readTime = function (sentence) {
    const [, said, period] = /^(.+?)(?: (du matin|du soir|de l apres midi))?$/.exec(sentence);
    let hour, rest;
    const named = /^(midi|minuit)(?: (.+))?$/.exec(said);
    const plain = /^(.+?) (?:heures?|h)(?: (.+))?$/.exec(said);
    if (named) {
        if (period) return null;
        [hour, rest] = [named[1] === 'midi' ? 12 : 0, readRest(named[2])];
    } else if (plain) {
        [hour, rest] = [readHour(plain[1]), readRest(plain[2])];
    } else {
        // Sans « heures » : « six trente », mais pas « vingt cinq », qui est un nombre, ni « sept », dont la suite s'est perdue.
        const words = said.split(' ');
        if (readNumber(said) !== null) return null;
        const cuts = words.slice(1).map((_, i) => [readHour(words.slice(0, i + 1).join(' ')), words.slice(i + 1).join(' ')])
            .map(([h, m]) => [h, /^0\d$/.test(m) ? Number(m) : readNumber(m) >= 10 ? readNumber(m) : null])
            .filter(([h, m]) => h !== null && h < 24 && m !== null && m < 60);
        if (cuts.length !== 1) return null;
        [[hour, rest]] = cuts;
    }
    if (hour === null || hour > 23 || rest === null) return null;
    if (period === 'du matin' && hour > 11) return null;
    if (period === 'du soir') {
        if (hour < 5 || (hour > 11 && hour < 17)) return null;
        if (hour < 12) hour += 12;
    }
    if (period === 'de l apres midi') {
        if (hour === 0 || (hour > 6 && hour < 12) || hour > 18) return null;
        if (hour < 12) hour += 12;
    }
    return { minute: (hour * 60 + rest + 24 * 60) % (24 * 60), isExact: Boolean(period || named || hour === 0 || hour > 11) };
};

// 'tomorrow', 'after' (après-demain), 1 (lundi) à 7, ou null.
const readDay = exports.readDay = function (words) {
    if (!words) return null;
    const day = words.replace(/ matin$/, '');
    return day === 'demain' ? 'tomorrow' : day === 'apres demain' ? 'after' : DAYS.indexOf(day) + 1;
};

function findSet(sentence, readTargets) {
    const said = SET.exec(sentence)?.groups;
    if (!said) {
        if (!SET_START.test(sentence)) return null;
        if (REPEATED.test(sentence)) return refuse('À la voix, un réveil ne sert qu’une fois. Pour le répéter, réglez-le dans la page Règles.');
        return refuse(`À quelle heure ? Dites ${EXAMPLE}.`);
    }
    if (REPEATED.test(sentence)) return refuse('À la voix, un réveil ne sert qu’une fois. Pour le répéter, réglez-le dans la page Règles.');
    if (said.before && said.after) return refuse('Un seul jour à la fois.');
    const time = exports.readTime(said.time);
    const day = said.before ?? said.after;
    const isMorning = / matin$/.test(day ?? '');
    if (!time || (isMorning && time.minute >= 12 * 60)) return refuse(`Je n’ai pas compris l’heure. Dites ${EXAMPLE}.`);
    let targets = null;
    if (said.place) {
        const place = readTargets(said.place.split(' '));
        if (place.type === 'refused') return place;
        if (place.targets === null) return refuse(`Une seule lampe : « réveille-moi à 7 heures avec », puis son nom.`);
        targets = place.targets;
    }
    return { type: 'alarm', action: 'set', minute: time.minute, isExact: time.isExact || isMorning, day: readDay(day), targets };
}

/**
 * readTargets(words) : comme pour findQuestion. hasNamesake : une lampe s'appelle « Réveil », « éteins le réveil » parle d'elle.
 * Rend { type: 'alarm', action: 'set', minute, isExact, day, targets }, { type: 'alarm', action: 'cancel', day } (day null : le prochain),
 * { type: 'alarm', action: 'stop' } (celui qui monte en ce moment), un refus, ou null si la phrase parle d'autre chose.
 */
exports.findAlarm = function (text, readTargets, { hasNamesake = false } = {}) {
    const sentence = MISHEARD.reduce((heard, [pattern, meant]) => heard.replace(pattern, meant), wordsOf(text).join(' '));
    // « Annulé le réveil », « réglé le réveil à 7 heures » : c'est fait, pas à faire.
    if (rawWordsOf(text).some((word) => /é(e?s?)$/.test(word.normalize('NFC')) && !/^réveill/.test(word.normalize('NFC')))) return null;
    const none = NONE.exec(sentence);
    if (none) return none.groups.day ? { type: 'alarm', action: 'cancel', day: readDay(none.groups.day) } : refuse('Quel jour ? Dites « pas de réveil demain ».');
    if (!hasNamesake) {
        const cancel = CANCEL.exec(sentence)?.groups;
        if (cancel) return { type: 'alarm', action: 'cancel', day: readDay(cancel.day ?? cancel.all) };
        const stop = STOP.exec(sentence)?.groups;
        if (stop) return stop.day ? { type: 'alarm', action: 'cancel', day: readDay(stop.day) } : { type: 'alarm', action: 'stop' };
    }
    return findSet(sentence, readTargets);
};

// On a parlé d'un réveil, peut-être mal entendu : la seconde écoute ne peut alors donner que cela ; après un « pas », que l'annuler.
exports.soundsAlarm = (words) => words.some((word) => /^(reveil|alarmes?$)/.test(word));
exports.soundsNoAlarm = (words) => exports.soundsAlarm(words) && words.some((word) => ['pas', 'ne', 'n'].includes(word));
