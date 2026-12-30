// La réponse à « à quelle heure est mon réveil ? » et « quel est le prochain horaire ? », lue dans les réveils et les horaires. Rien ici ne les
// change. Le jour et l'heure sont toujours dits en entier : un jour mal entendu se voit.
const { momentOf } = require('../helpers/clock');
const Soleil = require('../helpers/soleil');
const Absence = require('../models/absence.model');
const Ambiance = require('../models/ambiance.model');
const Horaire = require('../models/horaire.model');
const Lumos = require('../models/lumos.model');
const Reveil = require('../models/reveil.model');
const { dayOf, tellDay, tellTime } = require('./reveiller');

// Au-delà, la page Règles se lit mieux.
const MAX_TOLD = 5;

// next : [{ moment, name }] d'un même jour. « demain, mercredi 16 janvier, à 7 h : Bande LED », ou « … : 7 h (Bande LED), 8 h (Chevet) ».
function tellAll(next) {
    const times = [...new Set(next.map(({ moment }) => moment.slice(11)))];
    const namesAt = (time) => [...new Set(next.filter(({ moment }) => moment.endsWith(time)).map(({ name }) => name))].join(', ');
    const day = tellDay(next[0].moment.slice(0, 10));
    if (times.length === 1) return `${day}, à ${tellTime(times[0])} : ${namesAt(times[0])}.`;
    const told = times.slice(0, MAX_TOLD).map((time) => `${tellTime(time)} (${namesAt(time)})`).join(', ');
    return `${day} : ${told}${times.length > MAX_TOLD ? `, et ${times.length - MAX_TOLD} de plus dans la page Règles` : ''}.`;
}

// find(jour ou null) : ce qui vient, dans l'ordre ; noun : « réveil » ; about : « pour Bonne nuit », ou rien ; notes(ce qui est dit) : à ajouter.
function tell({ asked, day: said }, { noun, about = '', find, skipped = () => [], notes = () => [] }) {
    const day = said === 'today' ? momentOf(Date.now()).slice(0, 10) : said === null ? null : dayOf(said);
    // Le prochain, et ce qui suit le même jour.
    const ahead = find(null);
    const next = ahead.filter(({ moment }) => moment.startsWith(ahead[0].moment.slice(0, 10)));
    const nextOne = next.length > 0 && `${next.length > 1 ? `Prochains ${noun}s` : `Prochain ${noun}`} ${tellAll(next)}`;
    const start = (word, sentence) => (asked === 'any' ? `${word}, ${sentence[0].toLowerCase()}${sentence.slice(1)}` : sentence);
    const answer = (parts, shown) => [...parts, ...(shown.length > 0 ? [Absence.isActive() && `Le mode absence est activé : tant qu’il dure, aucun ${noun} ne se lance.`, ...notes(shown)] : [])]
        .filter(Boolean).join(' ');

    if (day === null) return answer([nextOne ? start('Oui', nextOne) : start('Non', `Aucun ${noun} prévu${about}.`)], next);
    const found = find(day);
    if (found.length > 0) return answer([start('Oui', `${noun[0].toUpperCase()}${noun.slice(1)}${found.length > 1 ? 's' : ''} ${tellAll(found)}`)], found);
    const cut = skipped(day);
    return answer([
        start('Non', `Aucun ${noun} prévu${about} ${tellDay(day)}.`), cut.length > 0 && `Coupé ce jour-là : ${cut.map(tellTime).join(', ')}.`, nextOne,
    ], next);
}

exports.tellAlarms = (question) => tell(question, {
    noun: 'réveil',
    find: (day) => Reveil.findNext(day).map(({ moment, lamp, isRising }) => ({ moment, lamp, name: `${Lumos.nameOf(lamp)}${isRising ? ', la lumière monte' : ''}` })),
    skipped: Reveil.findSkipped,
    notes(shown) {
        const lost = shown.filter(({ lamp }) => !Lumos.isCardOnline(lamp.card)).map(({ lamp }) => Lumos.nameOf(lamp));
        return [lost.length > 0 && `Carte hors ligne en ce moment : ${[...new Set(lost)].join(', ')}.`];
    },
});

exports.tellSchedules = async function (question) {
    const { what } = question;
    const names = new Map((await Ambiance.findAll()).map(({ id, name }) => [id, name]));
    const isAsked = ({ action, ambiance }) => what === null || (action === what.action && (action === 'robot' || ambiance === what.id));
    return tell(question, {
        noun: 'horaire',
        skipped: (day) => [...new Set(Horaire.findUntil(day).filter((one) => one.state === 'skipped' && isAsked(one)).map(({ at }) => momentOf(at))
            .filter((moment) => moment.startsWith(day)).map((moment) => moment.slice(11)))].sort(),
        about: what ? ` pour ${what.name ?? 'le robot aspirateur'}` : '',
        find: (day) => Horaire.findNext(day).filter(isAsked).map(({ moment, time, action, ambiance }) => ({
            moment, name: `${action === 'robot' ? 'robot aspirateur' : names.get(ambiance) ?? 'ambiance supprimée'}${Soleil.isSolar(time) ? `, ${Soleil.textOf(time)}` : ''}`,
        })),
    });
};
