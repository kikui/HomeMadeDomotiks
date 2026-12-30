// La réponse à « pourquoi le ventilateur tourne ? » et « est-ce que le déshumidificateur est allumé ? » : ce que la page Lumos en dit
// (pourquoi.ts, côté back-office), la même raison et la même durée. Rien ici ne donne d'ordre.
const Air = require('../models/air.model');
const Prise = require('../models/prise.model');
const { tellMinutes } = require('./durees');

const CAUSES = { temperature: 'trop chaud', humidity: 'trop humide' };
const DAY = 24 * 60;

function tellElapsed(minutes) {
    if (minutes < 1) return "moins d'une minute";
    // Au-delà de deux jours, les minutes n'apprennent plus rien.
    return minutes < 2 * DAY ? tellMinutes(minutes) : `${Math.floor(minutes / DAY)} jours`;
}

// « Chambre » devient « chambre » au milieu d'une phrase, mais « WC » reste « WC ».
const inSentence = (room) => room.replace(/^\p{Lu}(?!\p{Lu})/u, (first) => first.toLocaleLowerCase('fr'));

function tellCause({ by, measure, room, isPaused }) {
    if (by === 'hand') return 'à la main';
    if (by === 'voice') return 'à la voix';
    if (isPaused) return 'par une règle, en pause';
    if (measure === null) return 'par une règle';
    return CAUSES[measure] + (room ? `, ${inSentence(room)}` : '');
}

function tellWhy(running, asked) {
    // L'ordre vient de partir, ou la carte de l'annoncer.
    if (!running) return 'vient de démarrer';
    const since = running.minutes === null ? (asked === 'since' ? ', je ne sais pas depuis quand' : '') : `, depuis ${tellElapsed(running.minutes)}`;
    return tellCause(running) + since;
}

// plugs : [{ card, id }], les prises nommées ; asked : comme dans questions.js.
exports.tellPlugs = function ({ plugs, asked }) {
    const all = Prise.findAll().map(Air.explain);
    const chosen = all.filter(({ card, id }) => plugs.some((plug) => plug.card === card && plug.id === id));
    // Deux ventilateurs : la pièce dit lequel.
    const nameOf = ({ name, room }) => (room && all.filter((plug) => plug.name === name).length > 1 ? `${name} (${room})` : name);
    const namesOf = (list) => list.map(nameOf).join(', ');

    const known = chosen.filter(({ isOnline }) => isOnline);
    const lost = chosen.filter(({ isOnline }) => !isOnline);
    const isOn = ({ wanted, isActive }) => wanted?.isActive ?? isActive;
    const running = known.filter(isOn);
    const stopped = known.filter((plug) => !isOn(plug));
    // Ni oui ni non si l'une tourne et pas l'autre, ou si l'une ne répond pas.
    const isYesNo = (asked === 'on' || asked === 'off') && lost.length === 0 && (running.length === 0 || stopped.length === 0);
    const yes = (state) => (isYesNo ? `${asked === state ? 'Oui' : 'Non'}, ` : '');
    return [
        running.length > 0 && isYesNo && `${yes('on')}en marche.`,
        ...running.map((plug) => `${nameOf(plug)} : ${tellWhy(plug.running, asked)}.`),
        stopped.length > 0 && `${isYesNo ? `${yes('off')}à` : 'À'} l'arrêt : ${namesOf(stopped)}.`,
        lost.length > 0 && `Carte hors ligne, état inconnu : ${namesOf(lost)}.`,
    ].filter(Boolean).join(' ');
};
