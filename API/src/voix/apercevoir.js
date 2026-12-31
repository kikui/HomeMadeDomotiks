// La réponse à « y a-t-il quelqu'un dans le salon ? » : ce que les capteurs de présence voient à l'instant. Rien ici ne donne d'ordre.
// « Non » seulement si tous ceux dont on parle répondent : un capteur muet n'a pas vu « personne », il n'a rien vu.
const Absence = require('../models/absence.model');
const { findWatching } = require('./guetter');
const { roomKey, wordsOf } = require('./mots');
const { tellSilence } = require('./relever');
const { tellMoment } = require('./signaler');

// Vu il y a moins longtemps, puis plus rien : peut-être toujours là, sans bouger.
const STILL_MS = 5 * 60_000;
const SEEN = { any: 'Oui.', none: 'Non.', who: 'Je ne sais pas qui : un capteur ne reconnaît personne.', where: null };
const NOBODY = { any: 'Non.', none: 'Oui.', who: null, where: null };

const isSame = (a, b) => a.card === b.card && a.id === b.id;
const keyOfRoom = (room) => roomKey(wordsOf(room));
const joinNames = (rooms) => rooms.map(({ room }) => room).join(', ').replace(/, ([^,]*)$/, ' et $1');

// Une pièce par ligne, même avec deux capteurs : un seul qui voit quelqu'un suffit, il les faut tous pour dire « personne ». lost : pourquoi on ne sait pas, ou null.
function toRooms(sensors) {
    return [...Map.groupBy(sensors, ({ room }) => keyOfRoom(room)).values()].map((same) => {
        const isSeen = same.some(({ isOnline, measures }) => isOnline && measures.presence === true);
        const lost = same.find(({ isOnline, measures }) => !isOnline || typeof measures.presence !== 'boolean');
        return {
            room: same[0].room,
            isSeen,
            lost: isSeen || !lost ? null : lost.isOnline ? "n'arrive pas à voir s'il y a quelqu'un" : tellSilence(lost),
            at: Math.max(...same.map(({ presenceAt }) => (presenceAt ? Date.parse(presenceAt) : 0))),
        };
    });
}

exports.tellPresence = async function ({ asked, sensors }) {
    const all = await findWatching();
    const isAsked = ({ room }) => sensors === null || sensors.some((one) => keyOfRoom(one.room) === keyOfRoom(room));
    const rooms = toRooms(all.filter(isAsked));
    const elsewhere = toRooms(all.filter((sensor) => !isAsked(sensor))).filter(({ isSeen }) => isSeen);
    const tellElsewhere = elsewhere.length > 0 && `Ailleurs, quelqu'un en ce moment : ${joinNames(elsewhere)}.`;
    if (rooms.length === 0) {
        const where = sensors === null ? " ne s'est annoncé" : ` (${joinNames(sensors)})`;
        return [`Je ne sais pas : aucun capteur de présence${where}.`, tellElsewhere].filter(Boolean).join(' ');
    }
    const seen = rooms.filter(({ isSeen }) => isSeen);
    const lost = rooms.filter((room) => room.lost !== null);
    const empty = rooms.filter((room) => !room.isSeen && room.lost === null);
    const isAway = Absence.findLast()?.to === null;

    const parts = [];
    if (seen.length > 0) {
        parts.push(SEEN[asked], `Quelqu'un en ce moment : ${joinNames(seen)}.`);
        if (sensors === null && !isAway && seen.length === 1) parts.push("C'est peut-être vous.");
        // Une pièce nommée a toujours sa réponse.
        if (sensors !== null && empty.length > 0) parts.push(`Personne de vu : ${joinNames(empty)}.`);
    } else {
        parts.push(lost.length > 0 ? 'Je ne sais pas.' : NOBODY[asked]);
        if (empty.length > 0) parts.push(`Je ne vois personne en ce moment : ${joinNames(empty)}.`);
    }
    for (const [why, same] of Map.groupBy(lost, (room) => room.lost)) parts.push(`${joinNames(same)} : le capteur ${why}.`);
    if (seen.length === 0) {
        const last = rooms.reduce((best, room) => (room.at > best.at ? room : best));
        if (last.at > 0) {
            const isRecent = last.lost === null && Date.now() - last.at < STILL_MS;
            parts.push(`Quelqu'un vu la dernière fois : ${tellMoment(last.at)}${rooms.length > 1 ? ` (${last.room})` : ''}.${isRecent ? " C'est récent : quelqu'un d'immobile ne se voit pas toujours." : ''}`);
        }
    }
    return [...parts, tellElsewhere].filter(Boolean).join(' ');
};
