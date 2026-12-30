// Les ordres de pauses.js, d'après les règles de la maison. « Pendant huit heures » s'entend parfois « pendant dix heures » (mesuré) : comme un
// réveil, une pause n'est que proposée, et rien ne se tait avant qu'on ait lu sa durée et confirmé. Reprendre, sans durée, se fait tout de suite.
const fail = require('../helpers/fail');
const Lumos = require('../models/lumos.model');
const Pause = require('../models/pause.model');
const Regle = require('../models/regle.model');
const { tellMinutes } = require('./durees');
const { roomKey, wordsOf } = require('./mots');

const isSame = (one, other) => Lumos.roomKey(one) === Lumos.roomKey(other);
const soundsSame = (one, other) => roomKey(wordsOf(one)) === roomKey(wordsOf(other));

function propose({ minutes, rooms }) {
    if (minutes > Pause.MAX_MINUTES) fail(422, `${tellMinutes(minutes)} : une pause va jusqu'à ${tellMinutes(Pause.MAX_MINUTES)}.`);
    const known = Regle.findRooms();
    const chosen = rooms.filter((room) => known.some((one) => isSame(one.room, room)));
    // Une pièce écrite de deux façons (« Chambre », « Chambres ») : l'une peut n'avoir aucune règle.
    const without = rooms.filter((room) => !chosen.some((one) => soundsSame(one, room))).join(', ');
    if (chosen.length === 0) fail(409, `Aucune règle active : ${without}.`);
    return {
        done: `Règles en pause pendant ${tellMinutes(minutes)} : ${chosen.join(', ')}.${without && ` Aucune règle active : ${without}.`} À confirmer.`,
        proposal: { action: 'pause', rooms: chosen, minutes },
    };
}

async function resume({ rooms }, by) {
    const paused = Regle.findRooms().filter(({ minutesLeft }) => minutesLeft !== null).map(({ room }) => room);
    if (paused.length === 0) return { done: 'Aucune règle en pause.' };
    if (rooms === null && paused.length > 1) {
        fail(409, `Plusieurs pièces en pause : ${paused.join(', ')}. Dites laquelle, ou « reprends toutes les règles ».`);
    }
    const chosen = Array.isArray(rooms) ? paused.filter((room) => rooms.some((one) => isSame(one, room))) : paused;
    if (chosen.length === 0) return { done: `Règles pas en pause : ${rooms.join(', ')}. En pause : ${paused.join(', ')}.` };
    for (const room of chosen) await Regle.setPause({ room, minutes: null }, by);
    return { done: `Les règles reprennent : ${chosen.join(', ')}.` };
}

// by : { how, user }, pour le journal. Rend { done, proposal } : la phrase à montrer, et ce que confirm() attend, si quelque chose est à confirmer.
exports.answer = async (order, by) => (order.action === 'set' ? propose(order) : resume(order, by));

// proposal : comme answer() l'a rendue, mais elle revient du navigateur. Rend { done }.
exports.confirm = async function (proposal, by) {
    const { action, rooms, minutes } = proposal ?? {};
    if (action !== 'pause') fail(400, "action : 'pause'");
    if (!Array.isArray(rooms) || rooms.length === 0 || !rooms.every(Lumos.isRoom)) fail(400, 'rooms : des pièces, de 1 à 40 caractères chacune');
    if (minutes === null) fail(400, `minutes : entier de 1 à ${Pause.MAX_MINUTES}`);
    // Toutes ou aucune : une règle a pu être supprimée entre-temps.
    const known = Regle.findRooms();
    const lost = rooms.filter((room) => !known.some((one) => isSame(one.room, room)));
    if (lost.length > 0) fail(409, `Aucune règle active : ${lost.join(', ')}.`);
    for (const room of rooms) await Regle.setPause({ room, minutes }, by);
    return { done: `Règles en pause pendant ${tellMinutes(minutes)} : ${rooms.join(', ')}.` };
};
