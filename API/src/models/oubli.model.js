// Les prises oubliées : allumées par quelqu'un (l'appli, le bouton, la voix) et toujours en marche au bout d'une durée réglable. Prévenir seulement :
// rien ici ne donne d'ordre. Depuis quand et par qui, c'est air.model.js qui le sait, en base (findByHand) ; ici, la durée et les alertes en cours,
// en base elles aussi et recopiées en mémoire (load) : un redémarrage n'annonce rien deux fois.
const mongoose = require('mongoose');
const fail = require('../helpers/fail');
const Air = require('./air.model');
const Carte = require('./carte.model');
const Journal = require('./journal.model');
const Prise = require('./prise.model');

const RETRY_MS = 60_000;
// En heures.
const DEFAULT_HOURS = 6;
const MAX_HOURS = 72;
const LABEL = 'toujours en marche';
const HOW = { hand: 'à la main', voice: 'à la voix' };

// Deux documents : régler la durée et noter une alerte ne se gênent pas.
const SETTINGS_ID = 'reglage';
const ALERTS_ID = 'alertes';
const Memoire = mongoose.model('oublis', new mongoose.Schema({
    _id: String,
    // null : ne pas prévenir. Absent : la durée par défaut.
    hours: Number,
    alerts: { type: [mongoose.Schema.Types.Mixed], default: undefined },
}, { versionKey: false }));

// « card/id » → { card, id, name, room, how, since, isAtLeast } ; isAtLeast : elle tournait déjà quand l'API l'a découverte à cet instant.
const alerts = new Map();
let hours = DEFAULT_HOURS;
let minuteMs = 60_000;
let isDirty = false;
let flushing = null;
let retryAt = 0;

const keyOf = ({ card, id }) => `${card}/${id}`;
const nameOf = ({ name, room }) => (room ? `${name} (${room})` : name);
const isTooLong = ({ since }) => hours !== null && Date.now() - since >= hours * 60 * minuteMs;

exports.load = async function () {
    const [settings, known] = await Promise.all([SETTINGS_ID, ALERTS_ID].map((id) => Memoire.findById(id).lean()));
    hours = settings?.hours === undefined ? DEFAULT_HOURS : settings.hours;
    alerts.clear();
    for (const alert of known?.alerts ?? []) alerts.set(keyOf(alert), alert);
    isDirty = false;
};

// La démo passe une minute en une seconde, comme pour les autres alertes.
exports.use = ({ minuteMs: ms }) => { minuteMs = ms; };

// Appelé chaque seconde, juste après Air.run().
exports.run = function () {
    const kept = new Map(Air.findByHand().map((one) => [keyOf(one), one]));
    const plugs = new Map(Prise.findAll().map((plug) => [keyOf(plug), plug]));
    for (const [key, alert] of alerts) {
        const plug = plugs.get(key);
        const now = kept.get(key);
        if (now?.since === alert.since) {
            // Renommée, ou changée de pièce.
            if (plug && nameOf(plug) !== nameOf(alert)) {
                Object.assign(alert, { name: plug.name, room: plug.room });
                isDirty = true;
            }
            continue;
        }
        alerts.delete(key);
        isDirty = true;
        // Sa carte oubliée, ou une carte qui ne la porte plus : personne ne l'a vue s'arrêter. Redécouverte en marche : elle ne s'est peut-être jamais arrêtée.
        if (plug && !now?.isAtLeast) Journal.note({ text: `${nameOf(alert)} : à l'arrêt` });
    }
    for (const [key, { card, id, how, since, isAtLeast }] of kept) {
        const plug = plugs.get(key);
        // Carte muette : tourne-t-elle encore ? Elle le dira à son retour, et le temps passé compte. Arrêt demandé : voir d'abord si la carte suit.
        if (alerts.has(key) || !plug?.isOnline || !plug.isActive || plug.wanted?.isActive === false || !isTooLong({ since })) continue;
        const { name, room } = plug;
        alerts.set(key, { card, id, name, room, how, since, isAtLeast });
        isDirty = true;
        Journal.note({ text: `${nameOf(plug)} : ${LABEL}`, how: `${HOW[how][0].toUpperCase()}${HOW[how].slice(1)}, depuis plus de ${hours} h` });
    }
    return exports.flush();
};

async function write() {
    if (!isDirty || Date.now() < retryAt || mongoose.connection.readyState !== mongoose.ConnectionStates.connected) return;
    isDirty = false;
    try {
        await Memoire.updateOne({ _id: ALERTS_ID }, { $set: { alerts: [...alerts.values()] } }, { upsert: true });
    } catch (err) {
        isDirty = true;
        retryAt = Date.now() + RETRY_MS;
        console.error('Prises oubliées pas encore enregistrées :', err.message);
    }
}

// Met en base ce qui a changé. Ne lève jamais d'erreur.
exports.flush = () => flushing ??= write().finally(() => { flushing = null; });

// Les alertes en cours, sous la même forme que les autres. Une fois la carte elle-même en alerte, on ne sait plus : la sienne nomme déjà la prise.
exports.findAll = function () {
    const silent = new Set(Carte.findAll().map(({ card }) => card));
    return [...alerts.values()].filter(({ card }) => !silent.has(card)).map(({ card, id, name, room, how, since, isAtLeast }) => ({
        card, id, room, kind: 'plug', name, label: LABEL, detail: HOW[how], since: new Date(since).toISOString(), isAtLeast, canForget: false,
    }));
};

exports.getSettings = () => ({ hours });

function read(source) {
    const value = source?.hours;
    if (value !== null && !(Number.isInteger(value) && value >= 1 && value <= MAX_HOURS)) fail(400, `hours : un nombre entier d'heures de 1 à ${MAX_HOURS}, ou rien`);
    return { hours: value };
}
exports.readSettings = read;

exports.replace = async function (source) {
    const settings = read(source);
    await Memoire.updateOne({ _id: SETTINGS_ID }, { $set: settings }, { upsert: true });
    ({ hours } = settings);
    // La durée a changé, pas la prise : l'alerte s'en va sans dire « à l'arrêt ».
    for (const [key, alert] of alerts) {
        if (isTooLong(alert)) continue;
        alerts.delete(key);
        isDirty = true;
    }
    exports.run();
    return exports.getSettings();
};

exports.clear = async function () {
    await flushing;
    alerts.clear();
    hours = DEFAULT_HOURS;
    minuteMs = 60_000;
    isDirty = false;
    retryAt = 0;
    await Memoire.deleteMany({});
};
