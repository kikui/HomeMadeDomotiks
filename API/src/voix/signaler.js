// La réponse à « est-ce que tout va bien ? », « y a-t-il une alerte ? » et « est-ce que le robot est bloqué ? » : les alertes des pages Lumos, Capteurs, Robot et Porte, telles
// quelles. Rien ici ne donne d'ordre.
const { dayText, momentOf } = require('../helpers/clock');
const Alerte = require('../models/alerte.model');
const Appareil = require('../models/appareil.model');
const Carte = require('../models/carte.model');
const Oubli = require('../models/oubli.model');
const Passage = require('../models/passage.model');
const { tellTime } = require('./reveiller');

// Au-delà, les pages se lisent mieux.
const MAX_TOLD = 5;

// Quand il n'y en a pas du genre demandé. « Signalée » : un seuil peut être coupé, et une pièce ne prévient qu'au bout de 30 minutes.
const NONE = {
    card: 'aucune carte de lampes muette', silent: 'aucun capteur muet', cold: 'aucune pièce signalée trop froide', hot: 'aucune pièce signalée trop chaude',
    humid: 'aucune pièce signalée trop humide',
    // Personne ne voit les fenêtres : ne jamais dire qu'elles sont fermées.
    drop: "je ne vois pas les fenêtres, mais aucune pièce ne s'est refroidie d'un coup",
};

// Quelqu'un dans une maison vide passe avant tout le reste.
const findAlerts = () => [...Passage.findAll(), ...Appareil.findAll(), ...Carte.findAll(), ...Oubli.findAll(), ...Alerte.findAll()];

function tellMoment(at) {
    const moment = momentOf(new Date(at).getTime());
    const [day, time] = [moment.slice(0, 10), tellTime(moment.slice(11))];
    return `${day === momentOf(Date.now()).slice(0, 10) ? '' : `${dayText(day)}, `}${time}`;
}
const tellSince = (since) => `depuis ${tellMoment(since)}`;

// Une phrase par alerte ; une carte débranchée fait taire tous ses capteurs à la fois : une seule phrase pour eux.
function tellEach(alerts) {
    const told = new Map();
    for (const { kind, card, room, name, label, detail, since, until, isAtLeast, lamps } of alerts) {
        const what = until ? `${label} (vu la dernière fois : ${tellMoment(until)})` : `${label} ${tellSince(since)}${isAtLeast ? ' au moins' : ''}${detail ? ` (${detail})` : ''}`;
        const key = kind === 'card' ? card : `${kind} ${what}`;
        if (!told.has(key)) told.set(key, { names: new Set(), what: lamps ? `${what} (${lamps.map(({ name }) => name).join(', ')})` : what });
        told.get(key).names.add(kind === 'card' ? `Carte « ${card} »` : kind === 'plug' && room ? `${name} (${room})` : name ?? room);
    }
    const sentences = [...told.values()].map(({ names, what }) => `${[...names].join(', ')} : ${what}.`);
    const left = sentences.length - MAX_TOLD;
    return [...sentences.slice(0, MAX_TOLD), ...(left > 0 ? [`Et ${left} de plus dans les pages Lumos et Capteurs.`] : [])].join(' ');
}

Object.assign(exports, { tellEach, tellMoment, tellSince });

const capital = (sentence) => sentence[0].toUpperCase() + sentence.slice(1);
const count = (alerts, other = '') => `${alerts.length} ${other}alerte${alerts.length > 1 ? 's' : ''}`;

// Une alerte d'un autre genre se dit aussi : « non » tout court rassurerait à tort.
const tellOthers = (others, isMore) => others.length > 0 && `${isMore ? 'Et' : 'Mais'} ${count(others, others.length > 1 ? 'autres ' : 'autre ')} : ${tellEach(others)}`;

// Muets depuis trop peu de temps pour une alerte : ne pas prétendre que tout répond.
async function tellQuiet(only) {
    const devices = only === null ? await Appareil.look() : { quiet: [], stuck: [] };
    const cards = only === null || only === 'card' ? Carte.look().quiet : [];
    // Ses capteurs se taisent avec elle.
    const rooms = only === 'card' ? [] : [...new Set(Alerte.look().quiet.filter(({ card }) => !cards.includes(card)).map(({ room }) => room))];
    const unheard = [...devices.quiet.map((name) => name.toLowerCase()), ...cards.map((card) => `carte « ${card} »`)];
    return [
        unheard.length > 0 && `Sans nouvelles en ce moment : ${unheard.join(', ')}.`,
        ...devices.stuck.map(({ name, detail }) => `${name} : bloqué en ce moment${detail ? ` (${detail})` : ''}.`),
        rooms.length > 0 && `Capteur sans réponse en ce moment : ${rooms.join(', ')}.`,
    ].filter(Boolean).join(' ');
}

exports.tellAlerts = async function ({ asked, only }) {
    // D'abord : les appareils y sont interrogés, et une alerte finie à l'instant n'est plus dite.
    const quiet = await tellQuiet(only);
    const all = findAlerts();
    const watched = { card: Carte.look().count, sensors: Alerte.look().count };
    if ((only === null ? watched.card + watched.sensors : only === 'card' ? watched.card : watched.sensors) === 0) {
        const unknown = `Je ne sais pas : aucun${only === null ? 'e carte ni aucun capteur' : only === 'card' ? 'e carte de lampes' : ' capteur'} ne s'est encore annoncé${only === 'card' ? 'e' : ''}.`;
        return [unknown, all.length > 0 && `Mais ${count(all)} : ${tellEach(all)}`, quiet].filter(Boolean).join(' ');
    }
    const chosen = all.filter(({ kind }) => only === null || kind === only);
    const others = all.filter((alert) => !chosen.includes(alert));
    const rest = [tellOthers(others, chosen.length > 0), quiet].filter(Boolean).join(' ');
    if (chosen.length > 0) {
        const start = (only === 'drop' ? { well: 'Peut-être pas : ', any: 'Peut-être : ' } : { well: 'Non, ', any: 'Oui, ' })[asked] ?? '';
        return [`${start}${count(chosen)}. ${tellEach(chosen)}`, rest].filter(Boolean).join(' ');
    }
    const none = NONE[only] ?? 'aucune alerte';
    // « Oui, tout va bien » seulement si tout répond.
    const yes = only === 'drop' ? '' : asked === 'any' ? 'Non, ' : asked === 'well' && !quiet ? 'Oui, ' : '';
    return [capital(`${yes}${none}.`), rest].filter(Boolean).join(' ');
};

const THE = { robot: 'le robot aspirateur', serrure: 'la serrure' };

// « Est-ce que le robot est bloqué ? », « est-ce que la serrure répond ? » : asked, comme dans questions.js.
exports.tellDevice = async function ({ device, asked }) {
    // D'abord : une alerte finie à l'instant n'est plus dite.
    const { isOnline, silent, stuck } = await Appareil.lookAt(device);
    const the = THE[device];
    const when = ({ since, isAlert }) => (isAlert ? tellSince(since) : 'en ce moment');
    const why = stuck?.detail ? ` (${stuck.detail})` : '';
    const say = (isYes, fact) => `${isYes ? 'Oui' : 'Non'}, ${the} ${fact}.`;
    let told;
    if (!isOnline) {
        const fact = silent?.isAlert ? `ne répond plus ${when(silent)}` : 'ne répond pas en ce moment';
        // Quelqu'un a pu le dégager depuis.
        const before = stuck ? ` Au dernier contact, il était bloqué${why}.` : '';
        told = (asked === 'stuck' ? `Je ne sais pas : ${the} ${fact}.` : say(asked === 'silent' || asked === 'trouble', fact)) + before;
    } else if (stuck) {
        const fact = `est bloqué ${when(stuck)}${why}`;
        told = asked === 'answers' || asked === 'silent' ? say(asked === 'answers', `répond, mais il ${fact}`) : say(asked !== 'well', fact);
    } else if (asked === 'stuck') told = say(false, "n'est pas bloqué");
    else told = say(asked === 'answers' || asked === 'well', device === 'robot' && (asked === 'trouble' || asked === 'well') ? "répond et n'est pas bloqué" : 'répond');

    const others = findAlerts().filter(({ card, id }) => card !== null || id !== device);
    return [told, tellOthers(others, !isOnline || stuck !== null)].filter(Boolean).join(' ');
};
