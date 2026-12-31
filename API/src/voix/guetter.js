// La réponse à « est-ce que quelqu'un est passé en mon absence ? », et où : les passages notés au journal (passage.model.js), et ceux en cours. Rien ici ne donne d'ordre.
// « Non » seulement si tous les capteurs de présence ont écouté tout le temps ; sinon, la réponse dit ce qu'ils n'ont pas pu voir.
const { dayText, momentOf } = require('../helpers/clock');
const Alerte = require('../models/alerte.model');
const Capteur = require('../models/capteur.model');
const Journal = require('../models/journal.model');
const Passage = require('../models/passage.model');
const { roomKey, wordsOf } = require('./mots');
const { periodOf } = require('./raconter');
const { tellTime } = require('./reveiller');

// Par pièce ; au-delà, le journal se lit mieux.
const MAX_TIMES = 4;
const START = { any: 'Oui. ', who: 'Je ne sais pas qui : un capteur ne reconnaît personne. ', where: '', when: '' };

const isSame = (a, b) => a.card === b.card && a.id === b.id;
const keyOfRoom = (room) => roomKey(wordsOf(room));
const dayAt = (at) => momentOf(at).slice(0, 10);
const joinNames = (names) => names.join(', ').replace(/, ([^,]*)$/, ' et $1');
const cut = (told) => joinNames(told.length > MAX_TIMES ? [...told.slice(0, MAX_TIMES), `${told.length - MAX_TIMES} autre${told.length > MAX_TIMES + 1 ? 's' : ''} fois`] : told);

// Les capteurs de présence, même pas réentendus depuis le démarrage.
const findWatching = exports.findWatching = async function () {
    const unheard = Alerte.findUnheard();
    const isAble = await Promise.all(unheard.map((sensor) => Capteur.hasPresence(sensor)));
    return [...Capteur.findAll().filter(({ measures }) => measures.presence !== undefined), ...unheard.filter((_, i) => isAble[i])];
};

// Déjà quelqu'un à la première mesure : resté là au départ, ou entré capteur muet. passage.model.js ne le compte pas ; ici, il se dit. Rend l'instant où la pièce s'est vidée, ou null.
function stayedUntil(points, visits, from, to) {
    const inside = points.filter((point) => point.from >= from && point.to <= to);
    const empty = inside.findIndex(({ value }) => !value);
    const last = inside[(empty === -1 ? inside.length : empty) - 1];
    return last && !visits.some(({ at }) => at < last.to) ? last.to : null;
}

exports.tellVisits = async function ({ asked, sensors }) {
    // D'abord : au retour, il note ce qui ne l'était pas encore.
    const current = Passage.findVisits();
    const period = periodOf('away');
    if (!period) return "Aucune absence connue : le mode absence n'a pas servi, et je ne guette les passages que pendant une absence.";
    const { from, to, name } = period;
    if (to - from < Passage.leaveMs()) return `Je ne sais pas. ${name} : trop court, je ne guette qu'après cinq minutes, le temps de sortir.`;

    const isOneDay = dayAt(from) === dayAt(to);
    // « mardi 15 » : une absence peut durer plus d'une semaine.
    const tellAt = (at) => `${isOneDay ? '' : `${dayText(dayAt(at)).split(' ').slice(0, 2).join(' ')} à `}${tellTime(momentOf(at).slice(11))}`;

    const { lines, isCut } = await Journal.findBetween(from, to, { isAdmin: false });
    const visits = [
        ...lines.filter(({ text }) => text.startsWith(Passage.SEEN)).map(({ at, text }) => ({ at, room: text.slice(Passage.SEEN.length) }))
            .filter(({ at, room }) => !current.some((visit) => visit.since === at && visit.room === room)),
        ...current.map(({ since, room, until }) => ({ at: since, room, until })),
    ].sort((a, b) => a.at - b.at);
    const tellRooms = (list) => [...Map.groupBy(list, ({ room }) => keyOfRoom(room)).values()].map((same) => `${same[0].room} : ${cut(same.map(({ at, until }) => {
        const end = until === null ? ' (encore là en ce moment)' : until && tellAt(until) !== tellAt(at) ? ` (vu la dernière fois : ${tellAt(until)})` : '';
        return `${isOneDay ? 'à ' : ''}${tellAt(at)}${end}`;
    }))}.`).join(' ');
    const isAsked = ({ room }) => sensors === null || sensors.some((sensor) => keyOfRoom(sensor.room) === keyOfRoom(room));
    const chosen = visits.filter(isAsked);
    const others = visits.filter((visit) => !isAsked(visit));

    const watching = (await findWatching()).filter((sensor) => sensors === null || sensors.some((one) => isSame(one, sensor)));
    const { ignored } = Passage.getSettings();
    const isIgnored = (sensor) => ignored.some((one) => isSame(one, sensor));
    const limits = [];
    const holes = new Map();
    // Le journal et l'historique s'arrêtent là.
    const start = Math.max(from, Date.now() - Journal.KEEP_MS);
    for (const sensor of watching.filter((one) => !isIgnored(one))) {
        const { points, gaps } = await Capteur.findPresence(sensor, start, to);
        if (gaps.length > 0) {
            const when = cut(gaps.map((gap) => (gap.from === start && gap.to === to ? 'tout ce temps' : `de ${tellAt(gap.from)} à ${tellAt(gap.to)}`)));
            holes.set(when, [...holes.get(when) ?? [], sensor.room]);
        }
        if (start !== from) continue;
        const until = stayedUntil(points, visits.filter(({ room }) => keyOfRoom(room) === keyOfRoom(sensor.room)), from + Passage.leaveMs(), to - Passage.backMs());
        if (until !== null) limits.push(`${sensor.room} : déjà quelqu'un à la première mesure, jusqu'à ${tellAt(until)} au moins ; peut-être resté là au départ.`);
    }
    for (const [when, rooms] of holes) limits.push(`Capteur sans réponse : ${rooms.join(', ')}, ${when}.`);
    const unwatched = [...new Set(watching.filter(isIgnored).map(({ room }) => room))];
    if (unwatched.length > 0) limits.push(`Pas guetté, d'après la page Règles : ${unwatched.join(', ')}.`);
    if (start !== from) limits.push('Le journal ne garde que huit jours.');
    if (isCut) limits.push('Le journal est trop long pour être lu en entier.');

    const elsewhere = others.length > 0 && `Ailleurs, quelqu'un est passé. ${tellRooms(others)}`;
    const answer = (...parts) => [...parts, elsewhere, ...limits].filter(Boolean).join(' ');
    if (chosen.length > 0) return answer(`${START[asked]}${name}, quelqu'un est passé.`, tellRooms(chosen));
    const where = sensors === null ? '' : ` (${[...new Set(sensors.map(({ room }) => room))].join(', ')})`;
    if (watching.length === 0) return answer(`Je ne sais pas : aucun capteur de présence${sensors === null ? " ne s'est annoncé" : where}.`);
    // Rien vu, mais tout n'a pas été vu : ne pas rassurer à tort.
    const no = limits.length > 0 ? "Pas d'après les capteurs. " : asked === 'any' ? 'Non. ' : 'Personne. ';
    return answer(`${no}${name}, je n'ai vu passer personne${where}.`);
};
