// Les alertes : une pièce trop froide ou trop humide, un capteur muet. Chaque capteur entendu une fois est gardé en base avec ses seuils
// et ses alertes en cours, et recopié en mémoire (load) : un redémarrage n'oublie ni un capteur muet, ni une alerte déjà notée au journal.
const mongoose = require('mongoose');
const fail = require('../helpers/fail');
const Capteur = require('./capteur.model');
const Journal = require('./journal.model');

// Autant que les cartes peuvent en annoncer : 32 cartes de 16 capteurs.
const MAX_WATCHED = 512;
const RETRY_MS = 60_000;
// En minutes. Une douche ou une fenêtre ouverte un instant ne doivent prévenir personne.
const HOLD_MINUTES = 30;
const SILENT_MINUTES = 10;

const DEGREES = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 1 });
const degrees = (value) => `${DEGREES.format(value)} °C`;
const percent = (value) => `${Math.round(value)} %`;

// back : de combien la mesure doit repasser le seuil pour que l'alerte cesse. Sans lui, elle clignoterait autour du seuil.
const LIMITS = {
    cold: {
        measure: 'temperature', threshold: 'minTemperature', byDefault: 15, min: -10, max: 35, back: 0.5,
        isOver: (value, limit) => value < limit, label: 'trop froid', format: degrees, bound: 'au moins', over: 'température revenue à la normale',
    },
    humid: {
        measure: 'humidity', threshold: 'maxHumidity', byDefault: 70, min: 20, max: 100, back: -3,
        isOver: (value, limit) => value > limit, label: 'trop humide', format: percent, bound: 'au plus', over: 'humidité revenue à la normale',
    },
};
const KINDS = ['silent', ...Object.keys(LIMITS)];
const MEASURE_NAMES = { temperature: 'température', humidity: 'humidité', presence: 'présence' };

const alertSchema = new mongoose.Schema({ since: Date, detail: String }, { _id: false });
const watchSchema = new mongoose.Schema({
    card: { type: String, required: true },
    id: { type: String, required: true },
    room: { type: String, required: true },
    // null : ne pas prévenir. Absent : le seuil par défaut.
    minTemperature: Number,
    maxHumidity: Number,
    // Les alertes en cours : { humid: { since, detail } }.
    alerts: Object.fromEntries(KINDS.map((kind) => [kind, alertSchema])),
}, { versionKey: false });
watchSchema.index({ card: 1, id: 1 }, { unique: true });

const Watch = mongoose.model('surveillances', watchSchema);

// « card/id » → { card, id, room, minTemperature, maxHumidity, alerts: Map(kind → { since, detail }) }, et en mémoire seulement :
// overSince (kind → depuis quand la mesure dépasse), heardAt (la dernière fois que toutes ses mesures étaient lues), measures, isHeard, isDirty.
const watched = new Map();
let minuteMs = 60_000;
let flushing = null;
let retryAt = 0;

const keyOf = ({ card, id }) => `${card}/${id}`;
const thresholdOf = (saved, { threshold, byDefault }) => (saved[threshold] === undefined ? byDefault : saved[threshold]);

function keep({ card, id, room, alerts = {}, ...saved }) {
    const watch = {
        card, id, room, measures: {}, isHeard: false, isDirty: false, heardAt: Date.now(), overSince: new Map(),
        alerts: new Map(KINDS.filter((kind) => alerts[kind]).map((kind) => [kind, { since: alerts[kind].since.getTime(), detail: alerts[kind].detail ?? null }])),
    };
    for (const limit of Object.values(LIMITS)) watch[limit.threshold] = thresholdOf(saved, limit);
    watched.set(keyOf(watch), watch);
    return watch;
}

exports.load = async function () {
    const saved = await Watch.find().sort({ _id: 1 }).lean();
    watched.clear();
    saved.forEach(keep);
};

// La démo passe une minute en une seconde, comme son robot.
exports.use = ({ minuteMs: ms }) => { minuteMs = ms; };

function open(watch, kind, since, detail) {
    watch.alerts.set(kind, { since, detail });
    watch.isDirty = true;
}
function close(watch, kind) {
    watch.overSince.delete(kind);
    if (watch.alerts.delete(kind)) watch.isDirty = true;
}

function checkSilence(watch) {
    const now = Date.now();
    const missing = Object.keys(MEASURE_NAMES).filter((name) => watch.measures[name] === null);
    if (watch.isHeard && missing.length === 0) {
        watch.heardAt = now;
        if (watch.alerts.has('silent')) {
            close(watch, 'silent');
            Journal.note({ text: `${watch.room} : le capteur répond à nouveau` });
        }
        return;
    }
    const detail = watch.isHeard ? `pas de mesure : ${missing.map((name) => MEASURE_NAMES[name]).join(', ')}` : null;
    const alert = watch.alerts.get('silent');
    if (!alert && now - watch.heardAt >= SILENT_MINUTES * minuteMs) {
        open(watch, 'silent', watch.heardAt, detail);
        Journal.note({ text: `${watch.room} : capteur muet`, problem: detail ? `P${detail.slice(1)}` : 'Aucune nouvelle du capteur' });
    } else if (alert && alert.detail !== detail) {
        open(watch, 'silent', alert.since, detail);
    }
}

function checkLimit(watch, kind) {
    const { measure, threshold, back, isOver, label, format, bound, over } = LIMITS[kind];
    const limit = watch[threshold];
    const value = watch.isHeard ? watch.measures[measure] : null;
    if (typeof value !== 'number') {
        // Pas de nouvelle : attendre. Muet pour de bon, c'est cette alerte-là qui compte.
        if (watch.alerts.has('silent')) close(watch, kind);
        return;
    }
    const alert = watch.alerts.get(kind);
    if (alert) {
        if (isOver(value, limit + back)) {
            alert.detail = `${format(value)}, ${format(limit)} ${bound}`;
        } else {
            close(watch, kind);
            Journal.note({ text: `${watch.room} : ${over}`, how: format(value) });
        }
    } else if (limit === null || !isOver(value, limit)) {
        watch.overSince.delete(kind);
    } else {
        if (!watch.overSince.has(kind)) watch.overSince.set(kind, Date.now());
        const since = watch.overSince.get(kind);
        if (Date.now() - since < HOLD_MINUTES * minuteMs) return;
        const detail = `${format(value)}, ${format(limit)} ${bound}`;
        open(watch, kind, since, detail);
        Journal.note({ text: `${watch.room} : ${label}`, how: detail });
    }
}

// Compare chaque capteur à ses seuils. Appelé chaque seconde par server.js, et pas par les échanges des cartes : c'est
// justement quand une carte se tait qu'il faut prévenir.
exports.run = function () {
    const heard = new Map(Capteur.findAll().filter(({ isOnline }) => isOnline).map((sensor) => [keyOf(sensor), sensor]));
    for (const [key, { card, id, room }] of heard) {
        if (watched.has(key) || watched.size >= MAX_WATCHED) continue;
        keep({ card, id, room }).isDirty = true;
    }
    for (const [key, watch] of watched) {
        const sensor = heard.get(key);
        watch.isHeard = Boolean(sensor);
        if (sensor) {
            watch.measures = sensor.measures;
            if (sensor.room !== watch.room) Object.assign(watch, { room: sensor.room, isDirty: true });
        }
        checkSilence(watch);
        for (const kind of Object.keys(LIMITS)) checkLimit(watch, kind);
    }
    return exports.flush();
};

async function write() {
    if (Date.now() < retryAt || mongoose.connection.readyState !== mongoose.ConnectionStates.connected) return;
    for (const watch of [...watched.values()].filter(({ isDirty }) => isDirty)) {
        const { card, id, room, alerts } = watch;
        watch.isDirty = false;
        try {
            // Jamais les seuils : c'est replace() qui les écrit.
            await Watch.updateOne({ card, id }, { $set: { room, alerts: Object.fromEntries(alerts) } }, { upsert: true });
        } catch (err) {
            watch.isDirty = true;
            retryAt = Date.now() + RETRY_MS;
            console.error('Alertes pas encore enregistrées :', err.message);
            return;
        }
    }
}

// Met en base ce qui a changé. Ne lève jamais d'erreur.
exports.flush = () => flushing ??= write().finally(() => { flushing = null; });

exports.findAll = () => [...watched.values()].flatMap(({ card, id, room, alerts, isHeard }) => KINDS.filter((kind) => alerts.has(kind)).map((kind) => {
    const { since, detail } = alerts.get(kind);
    return {
        card, id, room, kind, label: LIMITS[kind]?.label ?? 'capteur muet', detail, since: new Date(since).toISOString(),
        // Rangé ou débranché pour de bon : on peut l'oublier.
        canForget: kind === 'silent' && !isHeard,
    };
}));

// Les capteurs surveillés, et ceux qui se taisent depuis trop peu de temps pour prévenir, comme Carte.look().
exports.look = () => ({
    count: watched.size,
    quiet: [...watched.values()].filter(({ isHeard, measures, alerts }) => !alerts.has('silent') && (!isHeard || Object.values(measures).includes(null)))
        .map(({ card, room }) => ({ card, room })),
});

const toThresholds = ({ card, id, minTemperature, maxHumidity }) => ({ card, id, minTemperature, maxHumidity });
exports.thresholds = () => [...watched.values()].map(toThresholds);

const found = (card, id) => watched.get(keyOf({ card, id })) ?? fail(404, 'Capteur inconnu');

function read(source) {
    return Object.fromEntries(Object.values(LIMITS).map(({ threshold, min, max, measure }) => {
        const value = source?.[threshold];
        if (value !== null && !(typeof value === 'number' && value >= min && value <= max)) {
            fail(400, `Seuil de ${MEASURE_NAMES[measure]} : un nombre de ${min} à ${max}, ou rien`);
        }
        return [threshold, value === null ? null : Math.round(value * 10) / 10];
    }));
}

exports.replace = async function (card, id, source) {
    const thresholds = read(source);
    const watch = found(card, id);
    await Watch.updateOne({ card, id }, { $set: thresholds, $setOnInsert: { room: watch.room } }, { upsert: true });
    for (const [kind, { threshold, measure, isOver }] of Object.entries(LIMITS)) {
        const limit = thresholds[threshold];
        if (limit === watch[threshold]) continue;
        watch[threshold] = limit;
        const value = watch.measures[measure];
        // Le seuil a bougé, pas la pièce : l'alerte s'en va sans dire « revenue à la normale ».
        if (limit === null || (typeof value === 'number' && !isOver(value, limit))) close(watch, kind);
    }
    exports.run();
    return toThresholds(watch);
};

// Un capteur retiré de la maison : plus d'alerte, et ses seuils sont perdus. S'il revient, il est neuf.
exports.forget = async function (card, id) {
    const watch = found(card, id);
    if (watch.isHeard) fail(409, 'Ce capteur répond : le débrancher avant de l’oublier');
    watched.delete(keyOf(watch));
    // Une écriture commencée avant le remettrait en base.
    await flushing;
    try {
        await Watch.deleteOne({ card, id });
    } catch (err) {
        watched.set(keyOf(watch), watch);
        throw err;
    }
    Capteur.forget(card, id);
};

exports.init = () => Watch.init();
exports.clear = async function () {
    await flushing;
    watched.clear();
    retryAt = 0;
    minuteMs = 60_000;
    await Watch.deleteMany({});
};
