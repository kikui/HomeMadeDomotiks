// La réponse à « il fait combien dans la chambre ? » et « est-ce que la salle de bain est humide ? » : les mesures à l'instant même, jugées d'après les seuils
// de la page Capteurs. Rien ici ne donne d'ordre.
const Alerte = require('../models/alerte.model');
const Capteur = require('../models/capteur.model');
const { tellSince } = require('./signaler');

const isSame = (a, b) => a.card === b.card && a.id === b.id;
const tellValues = (names, measures) => names.filter((name) => typeof measures[name] === 'number')
    .map((name) => `${Alerte.format(name, measures[name])}${name === 'humidity' ? " d'humidité" : ''}`).join(' et ');
const THE = { temperature: 'la température', humidity: "l'humidité" };

// { told, isLost, yes } ; yes : null si rien ne permet de le dire (pas de mesure, ou pas de seuil).
function tellOne(sensor, { asked, measures: names }) {
    const { room, measures, isOnline } = Capteur.findAll().find((one) => isSame(one, sensor)) ?? { room: sensor.room, measures: {}, isOnline: false };
    const values = tellValues(names, measures);
    if (!isOnline) {
        const alert = Alerte.findAll().find((one) => one.kind === 'silent' && isSame(one, sensor));
        const last = values && ` (à la dernière mesure : ${values})`;
        return { told: `${room} : le capteur ${alert ? `ne répond plus ${tellSince(alert.since)}` : 'ne répond pas en ce moment'}${last}`, isLost: true, yes: null };
    }
    const unread = names.filter((name) => measures[name] === null).map((name) => THE[name]);
    const told = `${room} : ${[values, unread.length > 0 && `le capteur n'arrive pas à lire ${unread.join(' ni ')}`].filter(Boolean).join(', ')}`;
    if (asked === null || unread.length > 0) return { told, isLost: unread.length > 0, yes: null };
    const verdict = Alerte.judge(asked, sensor, measures[names[0]]);
    if (!verdict) return { told: `${told} (aucun seuil réglé)`, isLost: false, yes: null };
    return { told: `${told}${verdict.isOver ? `, ${verdict.label}` : ''} (seuil : ${verdict.limit})`, isLost: false, yes: verdict.isOver };
}

exports.tellClimate = function (question) {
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
