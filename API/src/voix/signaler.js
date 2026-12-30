// La réponse à « est-ce que tout va bien ? » et « y a-t-il une alerte ? » : les alertes des pages Lumos et Capteurs, telles quelles. Rien ici n'en
// ouvre ni n'en ferme.
const { dayText, momentOf } = require('../helpers/clock');
const Alerte = require('../models/alerte.model');
const Carte = require('../models/carte.model');
const { tellTime } = require('./reveiller');

// Au-delà, les pages se lisent mieux.
const MAX_TOLD = 5;

// Quand il n'y en a pas du genre demandé. « Signalée » : un seuil peut être coupé, et une pièce ne prévient qu'au bout de 30 minutes.
const NONE = {
    card: 'aucune carte de lampes muette', silent: 'aucun capteur muet', cold: 'aucune pièce signalée trop froide', humid: 'aucune pièce signalée trop humide',
};

function tellSince(since) {
    const moment = momentOf(Date.parse(since));
    const [day, time] = [moment.slice(0, 10), tellTime(moment.slice(11))];
    return `depuis ${day === momentOf(Date.now()).slice(0, 10) ? '' : `${dayText(day)}, `}${time}`;
}

// Une phrase par alerte ; une carte débranchée fait taire tous ses capteurs à la fois : une seule phrase pour eux.
function tellEach(alerts) {
    const told = new Map();
    for (const { kind, card, room, label, detail, since, lamps } of alerts) {
        const what = `${label} ${tellSince(since)}${detail ? ` (${detail})` : ''}`;
        const key = kind === 'card' ? card : `${kind} ${what}`;
        if (!told.has(key)) told.set(key, { names: new Set(), what: lamps ? `${what} (${lamps.map(({ name }) => name).join(', ')})` : what });
        told.get(key).names.add(kind === 'card' ? `Carte « ${card} »` : room);
    }
    const sentences = [...told.values()].map(({ names, what }) => `${[...names].join(', ')} : ${what}.`);
    const left = sentences.length - MAX_TOLD;
    return [...sentences.slice(0, MAX_TOLD), ...(left > 0 ? [`Et ${left} de plus dans les pages Lumos et Capteurs.`] : [])].join(' ');
}

const capital = (sentence) => sentence[0].toUpperCase() + sentence.slice(1);
const count = (alerts, other = '') => `${alerts.length} ${other}alerte${alerts.length > 1 ? 's' : ''}`;

// Muets depuis trop peu de temps pour une alerte : ne pas prétendre que tout répond.
function tellQuiet(only) {
    const cards = only === null || only === 'card' ? Carte.look().quiet : [];
    // Ses capteurs se taisent avec elle.
    const rooms = only === 'card' ? [] : [...new Set(Alerte.look().quiet.filter(({ card }) => !cards.includes(card)).map(({ room }) => room))];
    return [
        cards.length > 0 && `Sans nouvelles en ce moment : ${cards.map((card) => `carte « ${card} »`).join(', ')}.`,
        rooms.length > 0 && `Capteur sans réponse en ce moment : ${rooms.join(', ')}.`,
    ].filter(Boolean).join(' ');
}

exports.tellAlerts = function ({ asked, only }) {
    const watched = { card: Carte.look().count, sensors: Alerte.look().count };
    if ((only === null ? watched.card + watched.sensors : only === 'card' ? watched.card : watched.sensors) === 0) {
        return `Je ne sais pas : aucun${only === null ? 'e carte ni aucun capteur' : only === 'card' ? 'e carte de lampes' : ' capteur'} ne s'est encore annoncé${only === 'card' ? 'e' : ''}.`;
    }
    const all = [...Carte.findAll(), ...Alerte.findAll()];
    const chosen = all.filter(({ kind }) => only === null || kind === only);
    const others = all.filter((alert) => !chosen.includes(alert));
    const quiet = tellQuiet(only);
    // Une alerte d'un autre genre se dit aussi : « non » tout court rassurerait à tort.
    const rest = [others.length > 0 && `${chosen.length > 0 ? 'Et' : 'Mais'} ${count(others, others.length > 1 ? 'autres ' : 'autre ')} : ${tellEach(others)}`, quiet].filter(Boolean).join(' ');
    if (chosen.length > 0) {
        const start = { well: 'Non, ', any: 'Oui, ' }[asked] ?? '';
        return [`${start}${count(chosen)}. ${tellEach(chosen)}`, rest].filter(Boolean).join(' ');
    }
    const none = NONE[only] ?? 'aucune alerte';
    // « Oui, tout va bien » seulement si tout répond.
    const yes = asked === 'any' ? 'Non, ' : asked === 'well' && !quiet ? 'Oui, ' : '';
    return [capital(`${yes}${none}.`), rest].filter(Boolean).join(' ');
};
