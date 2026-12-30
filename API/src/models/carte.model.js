// Les cartes qui portent des lampes ou des prises, et l'alerte quand l'une d'elles ne répond plus. Chaque carte entendue une fois est gardée en base
// avec le nom de ses lampes, et recopiée en mémoire (load) : après un redémarrage, une carte jamais revenue prévient quand même, et dit
// quelles lampes manquent. Une carte sans lampe ni prise ne prévient pas ici : ses capteurs le font (alerte.model.js).
const mongoose = require('mongoose');
const fail = require('../helpers/fail');
const Air = require('./air.model');
const Journal = require('./journal.model');
const Lumos = require('./lumos.model');
const Prise = require('./prise.model');

// Le double de ce que l'API accepte à la fois : des cartes remplacées et jamais oubliées ne doivent pas s'accumuler sans fin.
const MAX_WATCHED = 64;
const RETRY_MS = 60_000;
// En minutes, comme un capteur muet : une coupure de réseau ou une mise à jour ne préviennent personne.
const SILENT_MINUTES = 10;
// Comme pour un capteur : un silence d'une minute est en base, et une carte coupée avec l'API a une minute pour revenir.
const KEEP_MINUTES = 1;
const WAIT_MINUTES = 1;

const watchSchema = new mongoose.Schema({
    card: { type: String, required: true, unique: true },
    // Et les prises, à la suite.
    lamps: [new mongoose.Schema({ id: String, name: String, room: { type: String, default: null } }, { _id: false, id: false })],
    // L'alerte en cours : depuis quand la carte se tait. null : elle répond.
    since: { type: Date, default: null },
    // Pas encore une alerte : silencieuse depuis quand.
    quietSince: { type: Date, default: null },
}, { versionKey: false });

const Watch = mongoose.model('cartes', watchSchema);

// card → { card, lamps: [{ id, name, room }], since, quietSince }, et en mémoire seulement : heardAt (la dernière fois qu'elle répondait), isDirty.
const watched = new Map();
let minuteMs = 60_000;
let loadedAt = 0;
let flushing = null;
let retryAt = 0;

const keep = ({ card, lamps, since = null, quietSince = null }) =>
    watched.set(card, { card, lamps, since, quietSince, heardAt: quietSince ?? Date.now(), isDirty: false }).get(card);

exports.load = async function () {
    const saved = await Watch.find().sort({ _id: 1 }).lean();
    watched.clear();
    loadedAt = Date.now();
    for (const { card, lamps, since, quietSince } of saved) {
        keep({
            card, lamps: lamps.map(({ id, name, room }) => ({ id, name, room })),
            since: since?.getTime() ?? null, quietSince: quietSince?.getTime() ?? null,
        });
    }
};

// La démo passe une minute en une seconde, comme pour les autres alertes.
exports.use = ({ minuteMs: ms }) => { minuteMs = ms; };

const isSame = (a, b) => a.length === b.length
    && a.every(({ id, name, room }, i) => id === b[i].id && name === b[i].name && room === b[i].room);

function hear(watch, lamps) {
    watch.heardAt = Date.now();
    if (!isSame(watch.lamps, lamps)) Object.assign(watch, { lamps, isDirty: true });
    if (watch.quietSince !== null) Object.assign(watch, { quietSince: null, isDirty: true });
    if (watch.since === null) return;
    Object.assign(watch, { since: null, isDirty: true });
    Journal.note({ text: `Carte « ${watch.card} » : répond à nouveau` });
}

function miss(watch) {
    // Plus aucune lampe : rien ne manque à personne.
    if (watch.since !== null || watch.lamps.length === 0) return;
    const now = Date.now();
    if (now - watch.heardAt < SILENT_MINUTES * minuteMs || now - loadedAt < WAIT_MINUTES * minuteMs) {
        if (watch.quietSince === null && now - watch.heardAt >= KEEP_MINUTES * minuteMs) Object.assign(watch, { quietSince: watch.heardAt, isDirty: true });
        return;
    }
    Object.assign(watch, { since: watch.heardAt, quietSince: null, isDirty: true });
    Journal.note({
        text: `Carte « ${watch.card} » : ne répond plus`,
        problem: `Injoignables : ${watch.lamps.map(({ name }) => name).join(', ')}`,
    });
}

// Appelé chaque seconde par server.js, et pas par les échanges des cartes : une carte muette n'échange plus.
exports.run = function () {
    const plugs = Prise.findAll();
    const online = new Map(Lumos.findCards().filter(({ isOnline }) => isOnline).map(({ card, lamps }) =>
        [card, [...lamps, ...plugs.filter((plug) => plug.card === card).map(({ id, name, room }) => ({ id, name, room }))]]));
    for (const [card, lamps] of online) {
        if (watched.has(card) || lamps.length === 0 || watched.size >= MAX_WATCHED) continue;
        keep({ card, lamps }).isDirty = true;
    }
    for (const [card, watch] of watched) {
        if (online.has(card)) hear(watch, online.get(card));
        else miss(watch);
    }
    return exports.flush();
};

async function write() {
    if (Date.now() < retryAt || mongoose.connection.readyState !== mongoose.ConnectionStates.connected) return;
    for (const watch of [...watched.values()].filter(({ isDirty }) => isDirty)) {
        const { card, lamps, since, quietSince } = watch;
        watch.isDirty = false;
        try {
            await Watch.updateOne({ card }, { $set: { lamps, since, quietSince } }, { upsert: true });
        } catch (err) {
            watch.isDirty = true;
            retryAt = Date.now() + RETRY_MS;
            console.error('Cartes pas encore enregistrées :', err.message);
            return;
        }
    }
}

// Met en base ce qui a changé. Ne lève jamais d'erreur.
exports.flush = () => flushing ??= write().finally(() => { flushing = null; });

// Les alertes en cours, sous la même forme que celles des capteurs, avec les lampes en plus.
exports.findAll = () => [...watched.values()].filter(({ since }) => since !== null).map(({ card, lamps, since }) => ({
    card, id: null, room: null, kind: 'card', label: 'ne répond plus', detail: null, since: new Date(since).toISOString(), canForget: true,
    lamps: lamps.map((lamp) => ({ ...lamp })),
}));

// Les cartes surveillées, et celles qui se taisent depuis trop peu de temps pour prévenir : dire « tout va bien » les oublierait.
exports.look = () => {
    const withLamps = [...watched.values()].filter(({ lamps }) => lamps.length > 0);
    return { count: withLamps.length, quiet: withLamps.filter(({ card, since }) => since === null && !Lumos.isCardOnline(card)).map(({ card }) => card) };
};

// Une carte retirée de la maison : plus d'alerte, et ses lampes quittent la page. Si elle revient, elle est neuve.
exports.forget = async function (card) {
    const watch = watched.get(card) ?? fail(404, 'Carte inconnue');
    if (Lumos.isCardOnline(card)) fail(409, 'Cette carte répond : la débrancher avant de l’oublier');
    watched.delete(card);
    // Une écriture commencée avant la remettrait en base.
    await flushing;
    try {
        await Watch.deleteOne({ card });
    } catch (err) {
        watched.set(card, watch);
        throw err;
    }
    Lumos.forgetCard(card);
    Prise.forgetCard(card);
    Air.forgetCard(card);
};

exports.init = () => Watch.init();
exports.clear = async function () {
    await flushing;
    watched.clear();
    retryAt = 0;
    loadedAt = 0;
    minuteMs = 60_000;
    await Watch.deleteMany({});
};
