// La réponse à « il fait combien dans la chambre ? », « est-ce que la salle de bain est humide ? » et « où fait-il le plus chaud ? » : les mesures à l'instant même, jugées d'après les seuils
// de la page Capteurs. Rien ici ne donne d'ordre.
const Alerte = require('../models/alerte.model');
const Capteur = require('../models/capteur.model');
const { roomKey, wordsOf } = require('./mots');
const { tellSince } = require('./signaler');

const isSame = (a, b) => a.card === b.card && a.id === b.id;
const tellValues = (names, measures) => names.filter((name) => typeof measures[name] === 'number')
    .map((name) => `${Alerte.format(name, measures[name])}${name === 'humidity' ? " d'humidité" : ''}`).join(' et ');
const THE = { temperature: 'la température', humidity: "l'humidité" };

// Ce que dit un capteur à l'instant ; inconnu depuis le démarrage : rien.
const readNow = (sensor) => Capteur.findAll().find((one) => isSame(one, sensor)) ?? { room: sensor.room, measures: {}, isOnline: false };
function tellSilence(sensor) {
    const alert = Alerte.findAll().find((one) => one.kind === 'silent' && isSame(one, sensor));
    return alert ? `ne répond plus ${tellSince(alert.since)}` : 'ne répond pas en ce moment';
}

// { told, isLost, yes } ; yes : null si rien ne permet de le dire (pas de mesure, ou pas de seuil).
function tellOne(sensor, { asked, measures: names }) {
    const { room, measures, isOnline } = readNow(sensor);
    const values = tellValues(names, measures);
    if (!isOnline) {
        const last = values && ` (à la dernière mesure : ${values})`;
        return { told: `${room} : le capteur ${tellSilence(sensor)}${last}`, isLost: true, yes: null };
    }
    const unread = names.filter((name) => measures[name] === null).map((name) => THE[name]);
    const told = `${room} : ${[values, unread.length > 0 && `le capteur n'arrive pas à lire ${unread.join(' ni ')}`].filter(Boolean).join(', ')}`;
    if (asked === null || unread.length > 0) return { told, isLost: unread.length > 0, yes: null };
    const verdict = Alerte.judge(asked, sensor, measures[names[0]]);
    if (!verdict) return { told: `${told} (aucun seuil réglé)`, isLost: false, yes: null };
    return { told: `${told}${verdict.isOver ? `, ${verdict.label}` : ''} (seuil : ${verdict.limit})`, isLost: false, yes: verdict.isOver };
}

const MOST = { humid: ['la plus humide', 'les plus humides'], hot: ['la plus chaude', 'les plus chaudes'], cold: ['la plus froide', 'les plus froides'] };
const joinNames = (names) => names.join(', ').replace(/, ([^,]*)$/, ' et $1');

// La pièce la plus chaude, la plus froide ou la plus humide, parmi les mesures de l'instant. Un capteur muet ou illisible ne compte pas, même s'il
// avait la plus haute valeur : il est nommé, car la vraie réponse est peut-être chez lui.
function tellMost({ most, measures: [name], sensors }) {
    const rooms = new Map();
    const lost = [];
    for (const sensor of sensors) {
        const { room, measures, isOnline } = readNow(sensor);
        const value = measures[name];
        if (!isOnline) lost.push(`${room} (${tellSilence(sensor)})`);
        else if (value === null) lost.push(`${room} (n'arrive pas à lire ${THE[name]})`);
        else if (value !== undefined) {
            // Deux capteurs dans une pièce : le plus chaud, froid ou humide des deux.
            const key = roomKey(wordsOf(room));
            const known = rooms.get(key);
            if (!known || (most === 'cold' ? value < known.value : value > known.value)) rooms.set(key, { room: known?.room ?? room, value });
        }
    }
    const aside = lost.length > 0 ? ` ${lost.length > 1 ? 'Capteurs laissés' : 'Capteur laissé'} de côté : ${lost.join(', ')}.` : '';
    if (rooms.size === 0) return `Je ne sais pas.${aside}`;
    const ranked = [...rooms.values()];
    const best = (most === 'cold' ? Math.min : Math.max)(...ranked.map(({ value }) => value));
    // À égalité telles qu'elles se lisent : 20,41 et 20,44 °C s'écrivent pareil.
    const told = tellValues([name], { [name]: best });
    const first = ranked.filter(({ value }) => tellValues([name], { [name]: value }) === told).map(({ room }) => room);
    const start = `${joinNames(first)} : ${told}`;
    if (ranked.length === 1) return `${start}, la seule pièce mesurée en ce moment.${aside}`;
    if (first.length === ranked.length) return `${start}, pareil dans ${ranked.length === 2 ? 'les deux' : `les ${ranked.length}`} pièces.${aside}`;
    return `${start}, ${MOST[most][first.length > 1 ? 1 : 0]} des ${ranked.length} pièces mesurées.${aside}`;
}

exports.tellClimate = function (question) {
    if (question.most) return tellMost(question);
    const rooms = question.sensors.map((sensor) => tellOne(sensor, question));
    let start = '';
    if (question.asked !== null) {
        if (rooms.some(({ yes }) => yes)) start = 'Oui, ';
        else if (rooms.every(({ yes }) => yes === false)) start = 'Non, ';
        // Jamais « non » d'après une vieille mesure.
        else if (rooms.every(({ isLost }) => isLost)) start = 'Je ne sais pas. ';
    }
    return `${start}${rooms.map(({ told }) => told).join(' ; ')}.`;
};
