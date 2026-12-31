// Les moments où une fenêtre a semblé ouverte, pour les montrer sur la courbe de température de la pièce : une ligne par alerte « fenêtre peut-être ouverte » finie,
// du début de la chute à la remontée. C'est alerte.model.js qui les note, à la remontée ; celle qui dure encore se lit chez lui (Alerte.findDrop).
const mongoose = require('mongoose');

const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;
// Comme les mesures : ne pas garder plus que ce que la page montre.
const KEEP_DAYS = 8;
// Base arrêtée : les lignes attendent en mémoire, pas plus longtemps.
const MAX_WAIT_MS = DAY_MS;
const RETRY_MS = MINUTE_MS;

const schema = new mongoose.Schema({
    card: { type: String, required: true },
    id: { type: String, required: true },
    // Le début de la chute, puis l'instant où la température est remontée.
    from: { type: Date, required: true },
    to: { type: Date, required: true },
    // En °C : d'où elle est partie, et le plus froid.
    high: { type: Number, required: true },
    low: { type: Number, required: true },
}, { id: false, versionKey: false });
schema.index({ card: 1, id: 1, from: 1 }, { unique: true });
schema.index({ to: 1 }, { expireAfterSeconds: KEEP_DAYS * DAY_MS / 1000 });

const Fenetre = mongoose.model('fenetres', schema);

// Pas encore en base : { card, id, from, to, high, low }, les instants en ms.
const waiting = new Set();
let flushing = null;
let retryAt = 0;

// Une chute annoncée vient de finir. Ne s'attend pas et ne lève rien.
exports.note = function ({ card, id, from, to, high, low }) {
    waiting.add({ card, id, from, to, high, low });
    exports.flush();
};

async function write() {
    const now = Date.now();
    if (waiting.size === 0 || now < retryAt) return;
    // Finies depuis trop longtemps sans base : perdues.
    for (const one of waiting) if (one.to < now - MAX_WAIT_MS) waiting.delete(one);
    if (waiting.size === 0 || mongoose.connection.readyState !== mongoose.ConnectionStates.connected) return;
    const saved = [...waiting];
    try {
        await Fenetre.bulkWrite(saved.map(({ card, id, from, to, high, low }) => ({
            updateOne: { filter: { card, id, from: new Date(from) }, update: { $set: { to: new Date(to), high, low } }, upsert: true },
        })), { ordered: false });
        for (const one of saved) waiting.delete(one);
    } catch (err) {
        retryAt = Date.now() + RETRY_MS;
        console.error('Fenêtres pas encore enregistrées :', err.message);
    }
}

// Met en base ce qui attend. Ne lève jamais d'erreur : une base arrêtée ne doit pas gêner les alertes.
exports.flush = () => flushing ??= write().finally(() => { flushing = null; });

// Les chutes finies d'un capteur qui duraient encore à `since` (ms), la plus ancienne d'abord : [{ from, to, high, low }], en ms. Le début peut être plus ancien que `since`.
exports.findOf = async function ({ card, id }, since) {
    // La mémoire d'abord, copiée : une ligne enregistrée pendant la lecture de la base serait sinon perdue entre les deux.
    const inMemory = [...waiting].filter((one) => one.card === card && one.id === id && one.to >= since);
    const saved = await Fenetre.find({ card, id, to: { $gte: new Date(since) } }).lean();
    const all = new Map([...saved, ...inMemory].map(({ from, to, high, low }) => [Number(from), { from: Number(from), to: Number(to), high, low }]));
    return [...all.values()].sort((a, b) => a.from - b.from);
};

// Un passé inventé, pour la démo.
exports.fillPast = (card, id, drops) => Fenetre.insertMany(drops.map((drop) => ({ card, id, ...drop })));

exports.init = () => Fenetre.init();
exports.clear = async function () {
    await flushing;
    waiting.clear();
    retryAt = 0;
    if (mongoose.connection.readyState === mongoose.ConnectionStates.connected) await Fenetre.deleteMany({});
};
