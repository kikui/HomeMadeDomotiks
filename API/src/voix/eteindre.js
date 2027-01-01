// Éteindre une pièce dont l'ordre a été mal entendu. « Éteins le salon » s'entend « il sent le salon » ou « et ça le salon » (mesuré) : des phrases
// qui se disent vraiment. La pièce n'est alors que proposée (rapprocher.js), et rien ne s'éteint avant qu'on l'ait lue et confirmée.
const fail = require('../helpers/fail');
const Lumos = require('../models/lumos.model');

const lampsOf = (rooms) => Lumos.findAll().filter((lamp) => rooms.some((room) => Lumos.isInRoom(lamp, room)));

// rooms : comme guessRoomsOff() les rend. Rend { done, proposal } : la question, et ce que confirm() attend.
exports.answer = ({ rooms }) => ({ done: `Éteindre ${rooms.join(', ')} ? À confirmer.`, proposal: { action: 'off', rooms } });

// proposal : comme answer() l'a rendue, mais elle revient du navigateur. Rend { done, missed }.
exports.confirm = function (proposal) {
    const { action, rooms } = proposal ?? {};
    if (action !== 'off') fail(400, "action : 'off'");
    if (!Array.isArray(rooms) || rooms.length === 0 || !rooms.every(Lumos.isRoom)) fail(400, 'rooms : des pièces, de 1 à 40 caractères chacune');
    const lamps = lampsOf(rooms);
    if (lamps.length === 0) fail(404, `Aucune lampe : ${rooms.join(', ')}.`);
    const { ordered, missed } = Lumos.orderAll(lamps.map(({ card, id }) => ({ card, id, isActive: false })));
    if (ordered === 0) fail(409, `${rooms.join(', ')} : aucune de ces lampes n'est joignable.`);
    return { done: `Éteint : ${lamps.map(({ name }) => name).join(', ')}.`, missed };
};
