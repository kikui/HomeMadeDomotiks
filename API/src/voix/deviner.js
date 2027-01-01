// La réponse à « est-ce que la fenêtre du salon est ouverte ? », et « … est restée ouverte cette nuit ? » : personne ne voit les fenêtres, la maison le suppose d'après la chute de température (chute.js). « Peut-être » au mieux,
// jamais « oui », et jamais « elle est fermée ». Rien ici ne donne d'ordre.
const { momentOf } = require('../helpers/clock');
const Alerte = require('../models/alerte.model');
const Capteur = require('../models/capteur.model');
const { WARM } = require('../models/chute');
const { joinNames, readSpan, tellClock, tellSilence, tellTimes } = require('./relever');
const { tellTime } = require('./reveiller');
const { tellEach, tellMoment } = require('./signaler');

const isSame = (a, b) => a.card === b.card && a.id === b.id;
const degrees = (value) => Alerte.format('temperature', value);
const clock = (at) => tellTime(momentOf(at).slice(11));

// { told, isOpen } ; isOpen : vrai pour peut-être, faux si rien ne l'indique, null si la pièce n'est pas mesurée en ce moment.
function tellOne(sensor) {
    const { value, drop, isRecent, isWarm, from, hasRisen } = Alerte.lookDrop(sensor);
    const fall = drop && `la température a chuté à partir de ${tellMoment(drop.since)} (de ${degrees(drop.high)} à ${degrees(value ?? drop.low)})`;
    if (value === null) {
        const why = Alerte.isHeard(sensor) ? "le capteur n'arrive pas à lire la température" : `le capteur ${tellSilence(sensor)}`;
        // Quelqu'un a pu la fermer depuis.
        return { isOpen: null, told: `${why}.${fall ? ` Avant, ${fall}.` : ''}` };
    }
    if (drop) {
        const doubt = isWarm ? " À 19 °C ou plus, ce peut être aussi la chaleur d'une douche ou du four qui s'en va." : isRecent ? " C'est récent : peut-être juste pour aérer." : '';
        return { isOpen: true, told: `${fall} et n'est pas remontée.${doubt}` };
    }
    const steady = from === null ? 'pas de chute ces 30 dernières minutes'
        : hasRisen ? `la température est remontée à ${clock(from)}, pas de chute depuis` : `pas de chute depuis ${clock(from)}, pas de mesure juste avant`;
    return { isOpen: false, told: `${degrees(value)}, ${steady}.` };
}

// Au-delà, la page Capteurs se lit mieux.
const MAX_DROPS = 3;
const UNSEEN = 'Je ne vois pas les fenêtres, seulement la température.';
const startOf = (rooms, asked) => (rooms.some(({ isOpen }) => isOpen) ? (asked === 'well' ? 'Peut-être pas.' : 'Peut-être.')
    : rooms.every(({ isOpen }) => isOpen === null) ? 'Je ne sais pas.' : UNSEEN);

// Une chute gardée : « de 9 h 03 à 9 h 54 (de 19,5 °C à 16 °C) ». Commencée avant le moment demandé, ou finie après : avec son jour.
function tellDrop({ from, to, high, low, isNow, isOver }, span) {
    const isBefore = from < span.from && tellMoment(from).includes(',');
    const start = isBefore ? `du ${tellMoment(from)}` : `de ${tellClock(from)}`;
    const fall = ` (de ${degrees(high)} à ${degrees(low)})`;
    if (isNow) return `depuis ${isBefore ? `le ${tellMoment(from)}` : tellClock(from)} sans remonter${fall}`;
    const end = to > span.to ? tellMoment(to) : tellClock(to);
    return `${start}${isBefore ? ',' : ''} à ${end}${isOver ? '' : ' au moins, sans mesure ensuite'}${fall}`;
}

// Une pièce pendant un moment passé, d'après les chutes que la maison a annoncées, celles de la courbe. Aucune n'est pas « fermée » : ce qui n'a pas pu se voir se dit.
async function tellPastOne(sensor, span) {
    const drops = (await Alerte.findDrops(sensor, span.from)).filter(({ from }) => from < span.to);
    const { max, gaps } = await Capteur.findExtremes(sensor, 'temperature', span.from, span.to);
    // Pas encore annoncée, ou au chaud : elle se dit, comme à la question sur l'instant.
    const now = Alerte.lookDrop(sensor);
    const isFalling = now.value !== null && now.drop !== null && now.drop.since < span.to && !drops.some(({ isNow }) => isNow);
    const told = [];
    if (drops.length > 0) {
        const left = drops.length - MAX_DROPS;
        const each = [...drops.slice(0, MAX_DROPS).map((drop) => tellDrop(drop, span)), ...(left > 0 ? [`${left} autre${left > 1 ? 's' : ''} fois`] : [])];
        // Pas joinNames : une chute contient déjà des virgules.
        told.push(`la température a chuté ${[each.slice(0, -1).join(', '), each.at(-1)].filter(Boolean).join(' et ')}.`);
    }
    if (isFalling) told.push(`${drops.length > 0 ? 'En ce moment, ' : ''}${tellOne(sensor).told}`);
    const isOpen = told.length > 0;
    const limit = Alerte.maxDropOf(sensor);
    if (max === null) return { isOpen: isOpen || null, told: [...told, `${isOpen ? 'Aucune' : 'aucune'} mesure de température.`].join(' ') };
    const isOff = limit === null;
    if (!isOpen) told.push(isOff ? "la surveillance des fenêtres y est coupée, aucune chute n'est gardée." : 'aucune chute durable de la température.');
    // Une chute qui reste au-dessus de WARM ne s'annonce pas.
    if (!isOpen && !isOff && max.value >= WARM + limit) told.push(`À ${WARM} °C ou plus, une chute n'est pas gardée.`);
    if (gaps.length > 0) told.push(`Pas de mesure ${tellTimes(gaps, span)}.`);
    return { isOpen: isOpen || (isOff ? null : false), told: told.join(' ') };
}

async function tellPast({ asked, span: when, sensors }) {
    const span = readSpan(when);
    const rooms = await Promise.all(sensors.map(async (sensor) => ({ room: sensor.room, ...await tellPastOne(sensor, span) })));
    // Ce qui vaut pour plusieurs pièces se dit une fois, les chutes d'abord.
    const same = Map.groupBy([...rooms.filter(({ isOpen }) => isOpen), ...rooms.filter(({ isOpen }) => !isOpen)], ({ told }) => told);
    return [startOf(rooms, asked), span.start, ...[...same].map(([told, list]) => `${joinNames([...new Set(list.map(({ room }) => room))])} : ${told}`)].join(' ');
}

exports.tellWindows = function ({ asked, sensors, span }) {
    if (span) return tellPast({ asked, sensors, span });
    const rooms = sensors.map(tellOne);
    const others = Alerte.findAll().filter((alert) => alert.kind === 'drop' && !sensors.some((sensor) => isSame(sensor, alert)));
    return [startOf(rooms, asked), ...rooms.map(({ told }, i) => `${sensors[i].room} : ${told}`), others.length > 0 && `Ailleurs : ${tellEach(others)}`].filter(Boolean).join(' ');
};
