// « Pas d'automatismes au salon pendant deux heures », « reprends les règles du salon ». Des phrases entières, comme dans phrases.js, écrites
// comme les rend wordsOf. Mettre en pause veut une pièce et une durée : sans elles, on ne devine pas.
const { findSpans } = require('./durees');
const { list, quote, rawWordsOf, roomKey, wordsOf } = require('./mots');
const { AFTER, BEFORE } = require('./phrases');

const whole = (...parts) => new RegExp(`^${parts.join('')}$`, 'd');

const NOUN = '(?:regles?|automatismes?|automatisations?)';
const RULES = `(?:les|des|mes|tes|nos|l) ${NOUN}(?: automatiques?)?`;
// « Pause » s'entend presque toujours « pose », et « mets en pause », « mais on pose ».
const PAUSED = '(?:pauses?|poses?|posent)';
const IN_PAUSE = `en ${PAUSED}`;
const PAUSE = `(?:la|les|ma|mes|cete) ${PAUSED}(?: des (?:regles|automatismes))?`;
// « Mais » : « mets », tel qu'il s'entend.
const PUT = '(?<verb>mets?|mais|metez|metre|metes)';
const PLACE = '(?: (?<place>(?:dans|du|de|des|d|a|au|aux|en|sur|pour) .+?))?';

const SET = [
    whole(BEFORE, `(?:pas?|pate|aucune?) (?:d |de |des )?${NOUN}`, PLACE, AFTER),
    whole(BEFORE, `(?<verb>(?:coupe|arete|stope?|suspend|desactive|bloque)(?:s|r|z|re|ez)?) ${RULES}`, PLACE, AFTER),
    whole(BEFORE, `${PUT} ${RULES}`, PLACE, ` ${IN_PAUSE}`, AFTER),
    whole(BEFORE, `${PUT} (?:${IN_PAUSE}|on pose) ${RULES}`, PLACE, AFTER),
];
// Pas « active » : ce peut être la fin de « désactive », le contraire.
const RESUME = [
    whole(BEFORE, `(?<verb>repren(?:ds?|dre|ez|es)|(?:relance|re?active)[srz]?|retabli(?:s|r|sez|ses)?) (?<all>toutes )?${RULES}`, PLACE, AFTER),
    whole(BEFORE, `(?<verb>remet(?:s|re|ez|es)?) (?<all>toutes )?${RULES}`, PLACE, ' en (?:marche|route)', AFTER),
    whole(BEFORE, `(?<verb>anul?|(?:anule|arete|stope?|termine|enleve|retire|suprime)[srz]?) (?<all>toutes )?${PAUSE}`, PLACE, AFTER),
];

const EXAMPLE = '« pas d’automatismes au salon pendant deux heures »';
const refuse = (reason) => ({ type: 'refused', reason });

const TO_PLACE = list('dans de du des d a au aux en sur pour le la l les ma mon mes notre');
// Les pièces dites (« du salon et de la chambre »), à leurs mots exacts, sous toutes leurs écritures ; null si un mot n'a pas sa place.
function readRooms(words, rooms) {
    for (let at = 0; at < words.length; at++) {
        const key = roomKey(words.slice(at));
        const found = rooms.filter((room) => roomKey(wordsOf(room)) === key);
        if (found.length > 0) return found;
        if (!TO_PLACE.has(words[at])) break;
    }
    for (let and = words.indexOf('et'); and > 0; and = words.indexOf('et', and + 1)) {
        const [first, others] = [readRooms(words.slice(0, and), rooms), readRooms(words.slice(and + 1), rooms)];
        if (first && others) return [...new Set([...first, ...others])];
    }
    return null;
}

/**
 * rooms : les noms des pièces de la maison. Rend { type: 'pause', action: 'set', minutes, rooms }, { type: 'pause', action: 'resume', rooms }
 * (rooms : null pour la seule en pause, 'all' pour toutes), un refus, ou null si la phrase parle d'autre chose.
 */
exports.findPause = function (text, rooms) {
    const words = wordsOf(text);
    const spans = findSpans(words);
    const [{ minutes, at, end } = { minutes: null, at: 0, end: 0 }] = spans;
    const cut = (all) => [...all.slice(0, at), ...all.slice(end)];
    const sentence = cut(words).join(' ');
    // « Pendant trente minutes » s'entend « pendant huit cent trente minutes » : plus de 99 minutes se disent en heures.
    const isDoubtful = minutes > 99 && !words.slice(at, end).some((word) => /^h(eures?)?$/.test(word));
    const match = (patterns) => {
        const found = patterns.reduce((first, pattern) => first ?? pattern.exec(sentence), null);
        if (!found?.groups.verb) return found;
        // « Coupé les règles du salon » : c'est fait, pas à faire. Le verbe seulement : « l'entrée » est une pièce.
        const verb = cut(rawWordsOf(text))[sentence.slice(0, found.indices.groups.verb[0]).split(' ').length - 1];
        return /é(e?s?)$/.test(verb.normalize('NFC')) ? null : found;
    };
    const set = match(SET);
    const resume = set ? null : match(RESUME);
    const said = (set ?? resume)?.groups;
    if (!said) return null;
    if (spans.length > 1) return refuse('Une seule durée à la fois.');

    const chosen = said.place ? readRooms(said.place.split(' '), rooms) : null;
    if (said.place && !chosen) {
        // Le reste d'une durée mal entendue ou d'une autre heure s'y retrouve aussi (« au salon pendant la soirée »).
        const isTimed = set && minutes === null && /\b(?:pendant|pour|durant|jusqu|dans|a) /.test(said.place.replace(/^\S+ /, ''));
        return refuse(isTimed ? `Pendant combien de temps ? Dites ${EXAMPLE}.` : `Je ne connais pas de pièce ${quote([said.place])}.`);
    }
    if (set) {
        if (!chosen) return refuse(`Dans quelle pièce ? Dites ${EXAMPLE}.`);
        if (minutes === null || isDoubtful) return refuse(`Pendant combien de temps ? Dites ${EXAMPLE}.`);
        return { type: 'pause', action: 'set', minutes, rooms: chosen };
    }
    if (minutes !== null) return refuse('Les règles reprennent tout de suite, sans durée : « reprends les règles du salon ».');
    if (said.all && chosen) return refuse('Toutes les règles, ou celles d’une pièce ?');
    return { type: 'pause', action: 'resume', rooms: chosen ?? (said.all ? 'all' : null) };
};

// On a parlé des règles, peut-être mal entendu : la seconde écoute ne peut alors donner que cela. « Règles le chevet » est « règle le chevet ».
exports.soundsPause = (words) => words.some((word, i) => /^automatis/.test(word)
    || (/^regles?$/.test(word) && ['les', 'des', 'de', 'mes', 'tes', 'nos'].includes(words[i - 1])) || (/^(pause|pose)$/.test(word) && words[i - 1] === 'la'));
// Et après un « pas » ou une durée, jamais les reprendre.
exports.soundsNoResume = (words) => exports.soundsPause(words) && words.some((word) => ['pas', 'ne', 'n', 'aucun', 'aucune', 'pendant', 'durant'].includes(word));
