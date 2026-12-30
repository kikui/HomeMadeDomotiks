// Les règles d'une pièce en pause, pour un temps choisi (soirée film, invités). En base, et toutes en mémoire (load). Ce que la pause
// retient et ce qu'elle laisse faire : regle.model.js.
const mongoose = require('mongoose');
const Journal = require('./journal.model');
const Lumos = require('./lumos.model');
const { tellMinutes } = require('../voix/durees');

const MAX_MINUTES = exports.MAX_MINUTES = 24 * 60;

const pauseSchema = new mongoose.Schema({
    // La pièce, majuscules ou non (Lumos.roomKey) : une seule pause chacune.
    _id: String,
    room: { type: String, required: true },
    minutes: { type: Number, required: true },
    at: { type: Date, required: true },
}, { versionKey: false });
// Finie, la base l'efface seule.
pauseSchema.index({ at: 1 }, { expireAfterSeconds: 0 });
const Pause = mongoose.model('pauses', pauseSchema);

// pièce (Lumos.roomKey) → { room, minutes, at }
const pauses = new Map();
let minuteMs = 60_000;

const isRunning = (pause) => pause !== undefined && Date.now() < pause.at;

exports.load = async function () {
    const saved = await Pause.find().sort({ _id: 1 }).lean();
    pauses.clear();
    for (const { _id, room, minutes, at } of saved) if (isRunning({ at })) pauses.set(_id, { room, minutes, at });
};

exports.isPaused = (room) => isRunning(pauses.get(Lumos.roomKey(room)));

// minutesLeft, et pas une heure : l'horloge du téléphone n'est pas celle du serveur.
exports.findAll = () => [...pauses.values()].filter(isRunning)
    .map(({ room, at }) => ({ room, minutesLeft: Math.ceil((at - Date.now()) / minuteMs) }));

// Celles qui finissent d'ici cet instant : [{ at, room }].
exports.findUntil = (end) => [...pauses.values()].filter((pause) => isRunning(pause) && pause.at <= end).map(({ at, room }) => ({ at: at.getTime(), room }));

// En base d'abord : une pause acceptée tient à un redémarrage. by : comment et par qui, pour le journal.
exports.start = async function (room, minutes, by) {
    const pause = { room, minutes, at: new Date(Date.now() + minutes * minuteMs) };
    await Pause.replaceOne({ _id: Lumos.roomKey(room) }, pause, { upsert: true });
    pauses.set(Lumos.roomKey(room), pause);
    Journal.note({ ...by, text: `Règles en pause pendant ${tellMinutes(minutes)} : ${pause.room}` });
};

exports.stop = async function (room, by) {
    const key = Lumos.roomKey(room);
    await Pause.deleteOne({ _id: key });
    const pause = pauses.get(key);
    // Déjà finie, ou annulée depuis un autre appareil.
    if (!isRunning(pause)) return;
    pauses.delete(key);
    Journal.note({ ...by, text: `Pause des règles annulée : ${pause.room}` });
};

// Appelé chaque seconde par server.js. Une pause finit à l'heure sans lui (isRunning) : il ne fait que l'oublier et la noter.
exports.run = function () {
    for (const [key, pause] of pauses) {
        if (isRunning(pause)) continue;
        pauses.delete(key);
        Journal.note({ text: `Pause des règles finie : ${pause.room}`, how: `Au bout de ${tellMinutes(pause.minutes)}` });
    }
};

// Pour la démo : la durée d'une minute.
exports.use = (options) => ({ minuteMs } = options);

exports.clear = async function () {
    pauses.clear();
    await Pause.deleteMany({});
};
