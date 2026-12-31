// Les capteurs des pièces, tels que les cartes les annoncent (voir PROTOCOLE-CARTE.md). La dernière mesure reste en
// mémoire, comme les lampes ; l'historique va en base, un point toutes les 5 minutes.
const mongoose = require('mongoose');
const fail = require('../helpers/fail');
const Lumos = require('./lumos.model');

const MINUTE_MS = 60_000;
const SLOT_MS = 5 * MINUTE_MS;
const DAY_MS = 24 * 60 * MINUTE_MS;
// L'historique dit quand la maison est vide : ne pas le garder plus que ce que la page montre.
const KEEP_DAYS = 8;
// Base arrêtée : les points attendent en mémoire, pas plus longtemps.
const MAX_WAIT_MS = DAY_MS;
const RETRY_MS = MINUTE_MS;
// Un point manquant seul est un redémarrage, ou le point en cours : pas un trou à annoncer.
const MIN_GAP_MS = 2 * SLOT_MS;
const MAX_SENSORS = 16;

const inRange = (min, max) => (value) => typeof value === 'number' && value >= min && value <= max;
const MEASURES = {
    presence: { isValid: (value) => typeof value === 'boolean', expected: 'true, false ou null' },
    temperature: { isValid: inRange(-40, 85), expected: 'nombre de -40 à 85, ou null' },
    humidity: { isValid: inRange(0, 100), expected: 'nombre de 0 à 100, ou null' },
};
const MEASURE_NAMES = Object.keys(MEASURES);

// Une période regroupe les points pour en rendre environ 300, ce qu'un écran peut montrer.
const PERIODS = {
    day: { length: DAY_MS, step: SLOT_MS },
    week: { length: 7 * DAY_MS, step: 30 * MINUTE_MS },
};

const pointSchema = new mongoose.Schema({
    card: { type: String, required: true },
    id: { type: String, required: true },
    at: { type: Date, required: true },
    presence: Boolean,
    temperature: Number,
    humidity: Number,
}, { id: false, versionKey: false });
pointSchema.index({ card: 1, id: 1, at: 1 }, { unique: true });
pointSchema.index({ at: 1 }, { expireAfterSeconds: KEEP_DAYS * DAY_MS / 1000 });

const Point = mongoose.model('mesures', pointSchema);

// card id → Map(sensor id → { room, measures, presenceAt })
const cards = new Map();
// Points pas encore en base, celui des 5 minutes en cours compris : « card/id/début » → { card, id, at, values }
const slots = new Map();
let flushing = null;
let retryAt = 0;

const round = (value) => Math.round(value * 10) / 10;
const average = (values) => (values.length > 0 ? round(values.reduce((sum, value) => sum + value, 0) / values.length) : null);

// Plusieurs mesures en une : la moyenne ; pour la présence, quelqu'un est passé ou non.
const summarize = (list) => {
    const known = (name) => list.map((item) => item[name]).filter((value) => value !== null && value !== undefined);
    const presence = known('presence');
    return {
        presence: presence.length > 0 ? presence.includes(true) : null,
        temperature: average(known('temperature')),
        humidity: average(known('humidity')),
    };
};

// Les capteurs d'un message de carte, vérifiés ; aucun si la carte n'en a pas.
exports.read = function ({ sensors = [] }) {
    if (!Array.isArray(sensors) || sensors.length > MAX_SENSORS) fail(400, `sensors : liste de ${MAX_SENSORS} capteurs au plus`);
    const seen = new Set();
    return sensors.map((sensor) => {
        const { id, room } = sensor ?? {};
        if (!Lumos.isId(id)) fail(400, 'sensors.id : 1 à 32 caractères parmi a-z, 0-9 et -');
        if (seen.has(id)) fail(400, `sensors.id : « ${id} » en double`);
        seen.add(id);
        if (typeof room !== 'string' || room.trim() === '' || room.length > 40) fail(400, 'sensors.room : 1 à 40 caractères');
        const measures = {};
        for (const name of MEASURE_NAMES) {
            const value = sensor[name];
            if (value === undefined) continue;
            if (value !== null && !MEASURES[name].isValid(value)) fail(400, `sensors.${name} : ${MEASURES[name].expected}`);
            measures[name] = typeof value === 'number' ? round(value) : value;
        }
        if (Object.keys(measures).length === 0) fail(400, `sensors : au moins une mesure parmi ${MEASURE_NAMES.join(', ')}`);
        return { id, room, measures };
    });
};

// Note les capteurs rendus par read().
exports.record = function (card, sensors) {
    const now = Date.now();
    const known = cards.get(card);
    cards.set(card, new Map(sensors.map(({ id, room, measures }) =>
        [id, { room, measures, presenceAt: measures.presence ? now : known?.get(id)?.presenceAt ?? null }])));

    const at = now - now % SLOT_MS;
    for (const { id, measures } of sensors) {
        const key = `${card}/${id}/${at}`;
        if (!slots.has(key)) slots.set(key, { card, id, at, values: [] });
        slots.get(key).values.push(measures);
    }
    exports.flush();
};

async function save(done) {
    if (Date.now() < retryAt || mongoose.connection.readyState !== mongoose.ConnectionStates.connected) return;
    try {
        await Point.bulkWrite(done.map(([, { card, id, at, values }]) => ({
            updateOne: { filter: { card, id, at: new Date(at) }, update: { $set: summarize(values) }, upsert: true },
        })), { ordered: false });
        for (const [key] of done) slots.delete(key);
    } catch (err) {
        retryAt = Date.now() + RETRY_MS;
        console.error('Mesures pas encore enregistrées :', err.message);
    }
}

async function write() {
    const done = [...slots].filter(([, { at }]) => at + SLOT_MS <= Date.now());
    if (done.length === 0) return;
    await save(done);
    // Ceux qui attendent la base depuis trop longtemps sont perdus.
    for (const [key, { at }] of done) if (at < Date.now() - MAX_WAIT_MS) slots.delete(key);
}

// Met en base les points terminés. Ne lève jamais d'erreur : une base arrêtée ne doit pas gêner les lampes.
exports.flush = () => flushing ??= write().finally(() => { flushing = null; });

exports.findAll = () => [...cards].flatMap(([card, sensors]) => [...sensors].map(([id, { room, measures, presenceAt }]) => ({
    card, id, room, measures,
    presenceAt: presenceAt && new Date(presenceAt).toISOString(),
    isOnline: Lumos.isCardOnline(card),
})));

// Un capteur retiré : sa carte ne l'annonce plus. Son historique s'efface seul, comme les autres.
exports.forget = (card, id) => cards.get(card)?.delete(id);

// undefined : pas encore annoncé depuis le démarrage.
exports.findRoom = ({ card, id }) => cards.get(card)?.get(id)?.room;
exports.roomOf = (sensor) => exports.findRoom(sensor) ?? `${sensor.id} (carte ${sensor.card})`;

// Les points de 5 minutes d'un capteur depuis `from` (ms), du plus ancien au plus récent, celui en cours compris : [[at, { presence, temperature, humidity }]].
async function readSince(card, id, from) {
    // La mémoire d'abord : un point enregistré pendant la lecture de la base serait sinon perdu entre les deux.
    const waiting = [...slots.values()].filter((slot) => slot.card === card && slot.id === id && slot.at >= from)
        .map(({ at, values }) => ({ at, ...summarize(values) }));
    const saved = await Point.find({ card, id, at: { $gte: new Date(from) } }).lean();
    return [...new Map([...saved, ...waiting].map((point) => [Number(point.at), point]))].sort(([a], [b]) => a - b);
}

// Une mesure de tous les capteurs, telle qu'en base depuis `from` (ms) : Map(« card/id » → [{ at, length, value }]), at et length en ms. Au démarrage, la mémoire est vide.
exports.findSaved = async function (name, from) {
    const saved = await Point.find({ at: { $gte: new Date(from - SLOT_MS) }, [name]: { $type: 'number' } }).lean();
    const points = saved.map((point) => ({ key: `${point.card}/${point.id}`, at: point.at.getTime(), length: SLOT_MS, value: point[name] }));
    return Map.groupBy(points, ({ key }) => key);
};

// Le plus bas et le plus haut d'une mesure sur des points de 5 minutes, et les trous : capteur muet, ou qui n'arrive pas à lire.
// min, max : la première fois en cas d'égalité ; null sans aucune mesure, et toujours pour la présence.
function extremesOf(points, name, from, to) {
    const known = points.filter(([, point]) => point[name] !== null && point[name] !== undefined).map(([at, point]) => ({ at, value: point[name] }));
    const numbers = known.filter(({ value }) => typeof value === 'number');
    const pick = (isBetter) => numbers.reduce((best, point) => (best === null || isBetter(point.value, best.value) ? point : best), null);
    const gaps = [];
    let end = from;
    for (const at of [...known.map((point) => point.at), to]) {
        if (at - end >= MIN_GAP_MS) gaps.push({ from: end, to: at });
        end = at + SLOT_MS;
    }
    return { min: pick((a, b) => a < b), max: pick((a, b) => a > b), gaps };
}

/**
 * Le plus bas et le plus haut d'une mesure ('temperature' ou 'humidity') entre deux instants, en ms, et les trous : { min, max, gaps }.
 * min, max : { at, value }, la première fois en cas d'égalité, null sans aucune mesure ; gaps : [{ from, to }], capteur muet ou qui n'arrive pas à lire.
 * Un capteur pas encore réentendu depuis le démarrage a aussi un passé.
 */
exports.findExtremes = async ({ card, id }, name, from, to) =>
    extremesOf((await readSince(card, id, from)).filter(([at]) => at < to), name, from, to);

// La présence entre deux instants, en ms : { points: [{ from, to, value }], gaps }, un point toutes les 5 minutes, value : quelqu'un est passé ou non.
exports.findPresence = async function ({ card, id }, from, to) {
    const points = (await readSince(card, id, from)).filter(([at]) => at < to);
    return {
        points: points.filter(([, { presence }]) => typeof presence === 'boolean').map(([at, { presence }]) => ({ from: at, to: at + SLOT_MS, value: presence })),
        gaps: extremesOf(points, 'presence', from, to).gaps,
    };
};
// Un capteur pas réentendu depuis le démarrage : son passé dit s'il voit les gens.
exports.hasPresence = async ({ card, id }) => Boolean(await Point.exists({ card, id, presence: { $type: 'bool' } }));

// Les instants d'extremesOf en texte, pour une réponse de l'API.
function toExtremes({ min, max, gaps }) {
    const iso = (at) => new Date(at).toISOString();
    const toPoint = (point) => point && { at: iso(point.at), value: point.value };
    return { min: toPoint(min), max: toPoint(max), gaps: gaps.map((gap) => ({ from: iso(gap.from), to: iso(gap.to) })) };
}

exports.history = async function (card, id, period = 'day') {
    if (!Object.hasOwn(PERIODS, period)) fail(400, `period : ${Object.keys(PERIODS).join(' ou ')}`);
    if (!cards.get(card)?.has(id)) fail(404, 'Capteur inconnu');
    const { length, step } = PERIODS[period];
    const to = Date.now();
    const from = to - length;
    const points = await readSince(card, id, from);
    const groups = Map.groupBy(points, ([at]) => at - at % step);
    return {
        from: new Date(from).toISOString(),
        to: new Date(to).toISOString(),
        stepMinutes: step / MINUTE_MS,
        points: [...groups].map(([at, group]) => ({ at: new Date(at).toISOString(), ...summarize(group.map(([, point]) => point)) })),
        // Sur les points de 5 minutes, même pour une semaine : une moyenne de 30 lisserait une douche et cacherait un trou court.
        extremes: Object.fromEntries(MEASURE_NAMES.map((name) => [name, toExtremes(extremesOf(points, name, from, to))])),
    };
};

// Un passé inventé, pour la démo : une mesure par point de la semaine écoulée. measure : date → mesures.
exports.fillPast = async function (card, id, measure) {
    const end = Date.now() - Date.now() % SLOT_MS;
    const points = [];
    for (let at = end - PERIODS.week.length; at < end; at += SLOT_MS) {
        points.push({ card, id, at, ...summarize([measure(new Date(at))]) });
    }
    await Point.insertMany(points);
};

// Les moments, en ms, où une mesure est comme on le demande (isSo : valeur → vrai ou faux) entre deux instants : [{ from, to }]. Un point manquant seul ne coupe pas un moment, un vrai trou si.
exports.findTimes = async function ({ card, id }, name, isSo, from, to) {
    const times = [];
    let isRunning = false;
    for (const [at, point] of await readSince(card, id, from)) {
        if (at >= to || typeof point[name] !== 'number') continue;
        const last = times.at(-1);
        const end = Math.min(at + SLOT_MS, to);
        const isOn = isSo(point[name]);
        if (isOn && isRunning && at - last.to < MIN_GAP_MS) last.to = end;
        else if (isOn) times.push({ from: at, to: end });
        isRunning = isOn;
    }
    return times;
};

exports.init = () => Point.init();
exports.clear = async function () {
    await flushing;
    cards.clear();
    slots.clear();
    retryAt = 0;
    if (mongoose.connection.readyState === mongoose.ConnectionStates.connected) await Point.deleteMany({});
};
