// La réponse à « est-ce que la fenêtre du salon est ouverte ? » : personne ne voit les fenêtres, la maison le suppose d'après la chute de température (chute.js). « Peut-être » au mieux,
// jamais « oui », et jamais « elle est fermée ». Rien ici ne donne d'ordre.
const { momentOf } = require('../helpers/clock');
const Alerte = require('../models/alerte.model');
const { tellSilence } = require('./relever');
const { tellTime } = require('./reveiller');
const { tellEach, tellMoment } = require('./signaler');

const isSame = (a, b) => a.card === b.card && a.id === b.id;
const degrees = (value) => Alerte.format('temperature', value);
const clock = (at) => tellTime(momentOf(at).slice(11));

// { told, isOpen } ; isOpen : vrai pour peut-être, faux si rien ne l'indique, null si la pièce n'est pas mesurée en ce moment.
function tellOne(sensor) {
    const { value, drop, isRecent, isWarm, from, hasRisen } = Alerte.lookDrop(sensor);
    const { room } = sensor;
    const fall = drop && `la température a chuté à partir de ${tellMoment(drop.since)} (de ${degrees(drop.high)} à ${degrees(value ?? drop.low)})`;
    if (value === null) {
        const why = Alerte.isHeard(sensor) ? "le capteur n'arrive pas à lire la température" : `le capteur ${tellSilence(sensor)}`;
        // Quelqu'un a pu la fermer depuis.
        return { isOpen: null, told: `${room} : ${why}.${fall ? ` Avant, ${fall}.` : ''}` };
    }
    if (drop) {
        const doubt = isWarm ? " À 19 °C ou plus, ce peut être aussi la chaleur d'une douche ou du four qui s'en va." : isRecent ? " C'est récent : peut-être juste pour aérer." : '';
        return { isOpen: true, told: `${room} : ${fall} et n'est pas remontée.${doubt}` };
    }
    const steady = from === null ? 'pas de chute ces 30 dernières minutes'
        : hasRisen ? `la température est remontée à ${clock(from)}, pas de chute depuis` : `pas de chute depuis ${clock(from)}, pas de mesure juste avant`;
    return { isOpen: false, told: `${room} : ${degrees(value)}, ${steady}.` };
}

exports.tellWindows = function ({ asked, sensors }) {
    const rooms = sensors.map(tellOne);
    const others = Alerte.findAll().filter((alert) => alert.kind === 'drop' && !sensors.some((sensor) => isSame(sensor, alert)));
    const start = rooms.some(({ isOpen }) => isOpen) ? (asked === 'well' ? 'Peut-être pas.' : 'Peut-être.')
        : rooms.every(({ isOpen }) => isOpen === null) ? 'Je ne sais pas.' : 'Je ne vois pas les fenêtres, seulement la température.';
    return [start, ...rooms.map(({ told }) => told), others.length > 0 && `Ailleurs : ${tellEach(others)}`].filter(Boolean).join(' ');
};
