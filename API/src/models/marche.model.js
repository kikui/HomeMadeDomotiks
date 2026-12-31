// Quand chaque prise a tourné, pour le montrer sur les courbes de sa pièce : une ligne par mise en marche, d'après ce que les cartes annoncent,
// quel que soit qui l'a allumée. Ce qui tourne est en mémoire ; tout va en base, au plus tard une minute après.
const mongoose = require('mongoose');
const Lumos = require('./lumos.model');
const Prise = require('./prise.model');

const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;
// Comme les mesures : ne pas garder plus que ce que la page montre.
const KEEP_DAYS = 8;
const MAX_WAIT_MS = DAY_MS;
const RETRY_MS = MINUTE_MS;
const SAVE_MS = MINUTE_MS;
// Carte muette ou API arrêtée moins longtemps que cela, et la prise tourne encore au retour : c'est la même marche. Au-delà, on ne sait pas : un trou.
const GAP_MS = 5 * MINUTE_MS;

const schema = new mongoose.Schema({
    card: { type: String, required: true },
    id: { type: String, required: true },
    name: { type: String, required: true },
    // La pièce où elle était alors.
    room: String,
    start: { type: Date, required: true },
    // La dernière fois qu'elle a été vue en marche.
    until: { type: Date, required: true },
    // Vue à l'arrêt depuis : une API qui redémarre ne doit pas la reprendre.
    isOver: { type: Boolean, required: true },
}, { id: false, versionKey: false });
schema.index({ card: 1, id: 1, start: 1 }, { unique: true });
schema.index({ until: 1 }, { expireAfterSeconds: KEEP_DAYS * DAY_MS / 1000 });

const Marche = mongoose.model('marches', schema);

// « card/id » → { card, id, name, room, start, until, isOver, savedAt } de la marche en cours ; les instants en ms.
const current = new Map();
// Marches, finies ou non, dont la base n'a pas le dernier état.
const waiting = new Set();
let flushing = null;
let retryAt = 0;

const keyOf = ({ card, id }) => `${card}/${id}`;

function finish(key) {
    const run = current.get(key);
    if (!run) return;
    run.isOver = true;
    waiting.add(run);
    current.delete(key);
}

// Note l'état réel des prises rendues par Prise.read(), à chaque échange.
exports.record = function (card, plugs) {
    const now = Date.now();
    const announced = new Set(plugs.map(({ id }) => keyOf({ card, id })));
    for (const [key, run] of current) if (run.card === card && !announced.has(key)) finish(key);
    for (const { id, name, room, isActive } of plugs) {
        const key = keyOf({ card, id });
        const known = current.get(key);
        // Changée de pièce en marche : le début reste à l'ancienne.
        if (known && (!isActive || now - known.until > GAP_MS || !Lumos.isInRoom(known, room))) finish(key);
        if (!isActive) continue;
        const run = current.get(key);
        if (!run) {
            const begun = { card, id, name, room, start: now, until: now, isOver: false, savedAt: now };
            current.set(key, begun);
            waiting.add(begun);
            continue;
        }
        Object.assign(run, { name, until: now });
        if (now - run.savedAt >= SAVE_MS) waiting.add(run);
    }
    exports.flush();
};

async function write() {
    const now = Date.now();
    if (waiting.size === 0 || now < retryAt) return;
    // Finies depuis trop longtemps sans base : perdues.
    for (const run of waiting) if (run.isOver && run.until < now - MAX_WAIT_MS) waiting.delete(run);
    if (mongoose.connection.readyState !== mongoose.ConnectionStates.connected) return;
    const saved = [...waiting].map((run) => ({ run, ...run }));
    try {
        await Marche.bulkWrite(saved.map(({ card, id, name, room, start, until, isOver }) => ({
            updateOne: {
                filter: { card, id, start: new Date(start) }, update: { $set: { name, room, until: new Date(until), isOver } }, upsert: true,
            },
        })), { ordered: false });
        for (const { run, isOver } of saved) {
            run.savedAt = now;
            // Finie pendant l'écriture : la base ne le sait pas encore.
            if (run.isOver === isOver) waiting.delete(run);
        }
    } catch (err) {
        retryAt = Date.now() + RETRY_MS;
        console.error('Marches des prises pas encore enregistrées :', err.message);
    }
}

// Met en base ce qui a changé. Ne lève jamais d'erreur : une base arrêtée ne doit pas gêner les prises.
exports.flush = () => flushing ??= write().finally(() => { flushing = null; });

// Après un redémarrage, une prise qui tourne toujours continue sa marche.
exports.load = async function () {
    const now = Date.now();
    const open = await Marche.find({ isOver: false, until: { $gte: new Date(now - GAP_MS) } }).sort({ start: 1 }).lean();
    current.clear();
    waiting.clear();
    for (const { card, id, name, room = null, start, until } of open) {
        current.set(keyOf({ card, id }), { card, id, name, room, start: Number(start), until: Number(until), isOver: false, savedAt: now });
    }
};

// Les prises d'une pièce et leurs marches depuis `from` (ms), la plus ancienne d'abord ; celles qui n'ont pas tourné n'en ont aucune.
// Le début d'une marche peut être plus ancien que `from`.
exports.findInRoom = async function (room, from) {
    const isMine = (one) => one.room !== null && one.room !== undefined && Lumos.isInRoom(one, room);
    // La mémoire d'abord, copiée : une marche enregistrée pendant la lecture de la base serait sinon perdue entre les deux.
    const inMemory = [...new Set([...current.values(), ...waiting])].map((run) => ({ ...run, isNow: !run.isOver && Lumos.isCardOnline(run.card) }));
    const saved = await Marche.find({ until: { $gte: new Date(from) } }).lean();
    const runs = new Map([...saved, ...inMemory].map((run) => [`${keyOf(run)}/${Number(run.start)}`, run]));

    const plugs = new Map(Prise.findAll().filter(isMine).map(({ card, id, name }) => [keyOf({ card, id }), { card, id, name, runs: [] }]));
    const now = Date.now();
    for (const run of [...runs.values()].filter((one) => isMine(one) && Number(one.until) >= from).sort((a, b) => a.start - b.start)) {
        const { card, id, name, start, until, isNow = false } = run;
        // Ailleurs aujourd'hui, ou retirée : elle a quand même tourné ici.
        if (!plugs.has(keyOf(run))) plugs.set(keyOf(run), { card, id, name, runs: [] });
        plugs.get(keyOf(run)).runs.push({ from: new Date(start).toISOString(), to: new Date(isNow ? now : until).toISOString(), isNow });
    }
    return [...plugs.values()];
};

// Un passé inventé, pour la démo : la semaine écoulée, regardée toutes les 5 minutes. isOn : date → en marche ou non.
exports.fillPast = async function (card, { id, name, room }, isOn) {
    const step = 5 * MINUTE_MS;
    const end = Date.now() - Date.now() % step;
    const runs = [];
    let run = null;
    for (let at = end - 7 * DAY_MS; at < end; at += step) {
        if (!isOn(new Date(at))) {
            run = null;
            continue;
        }
        if (!run) runs.push(run = { card, id, name, room, start: at, isOver: true });
        run.until = at + step;
    }
    await Marche.insertMany(runs);
};

exports.init = () => Marche.init();
exports.clear = async function () {
    await flushing;
    current.clear();
    waiting.clear();
    retryAt = 0;
    if (mongoose.connection.readyState === mongoose.ConnectionStates.connected) await Marche.deleteMany({});
};
