// Les alertes : une pièce trop froide, trop chaude ou trop humide, ou qui se refroidit d'un coup (chute.js), un capteur muet. Chaque capteur entendu une fois est gardé en base avec ses seuils
// et ses alertes en cours, et recopié en mémoire (load) : un redémarrage n'oublie ni un capteur muet, ni une alerte déjà notée au journal.
const mongoose = require('mongoose');
const fail = require('../helpers/fail');
const Capteur = require('./capteur.model');
const Chute = require('./chute');
const Fenetre = require('./fenetre.model');
const Journal = require('./journal.model');

// Autant que les cartes peuvent en annoncer : 32 cartes de 16 capteurs.
const MAX_WATCHED = 512;
const RETRY_MS = 60_000;
// En minutes. Une douche ou une fenêtre ouverte un instant ne doivent prévenir personne.
const HOLD_MINUTES = 30;
const SILENT_MINUTES = 10;
// Ce qui dure depuis une minute sans alerte encore est aussi en base, sinon chaque redémarrage ferait repartir le compte de zéro.
const KEEP_MINUTES = 1;
// Après un démarrage, le temps qu'une carte coupée avec l'API revienne : elle se taisait déjà, mais n'est pas muette pour autant.
const WAIT_MINUTES = 1;

const DEGREES = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 1 });
const degrees = (value) => `${DEGREES.format(value)} °C`;
const percent = (value) => `${Math.round(value)} %`;

// back : de combien la mesure doit repasser le seuil pour que l'alerte cesse. Sans lui, elle clignoterait autour du seuil.
const LIMITS = {
    cold: {
        measure: 'temperature', threshold: 'minTemperature', byDefault: 15, min: -10, max: 35, back: 0.5,
        isOver: (value, limit) => value < limit, label: 'trop froid', format: degrees, bound: 'au moins', over: 'température revenue à la normale',
    },
    hot: {
        measure: 'temperature', threshold: 'maxTemperature', byDefault: 28, min: 10, max: 50, back: -0.5,
        isOver: (value, limit) => value > limit, label: 'trop chaud', format: degrees, bound: 'au plus', over: 'température redescendue à la normale',
    },
    humid: {
        measure: 'humidity', threshold: 'maxHumidity', byDefault: 70, min: 20, max: 100, back: -3,
        isOver: (value, limit) => value > limit, label: 'trop humide', format: percent, bound: 'au plus', over: 'humidité revenue à la normale',
    },
};
// De combien la température perd en 30 minutes ; à part des limites, qui comparent la mesure du moment à une valeur fixe.
const DROP = { threshold: 'maxDrop', byDefault: 3, min: 1, max: 10, label: 'fenêtre peut-être ouverte' };
const THRESHOLDS = [...Object.values(LIMITS), DROP];
const KINDS = ['silent', 'drop', ...Object.keys(LIMITS)];
// Ce qui dépend d'une mesure, et se cache donc quand elle manque.
const MEASURED = KINDS.filter((kind) => kind !== 'silent');
const MEASURE_NAMES = { temperature: 'température', humidity: 'humidité', presence: 'présence' };

const alertSchema = new mongoose.Schema({ since: Date, detail: String }, { _id: false });
const pendingSchema = new mongoose.Schema({ since: Date, knownAt: Date }, { _id: false });
const watchSchema = new mongoose.Schema({
    card: { type: String, required: true },
    id: { type: String, required: true },
    room: { type: String, required: true },
    // null : ne pas prévenir. Absent : le seuil par défaut.
    minTemperature: Number,
    maxTemperature: Number,
    maxHumidity: Number,
    maxDrop: Number,
    // Les alertes en cours : { humid: { since, detail } }.
    alerts: Object.fromEntries(KINDS.map((kind) => [kind, alertSchema])),
    // Pas encore une alerte : silencieux depuis quand, et { cold: { since, knownAt } } pour une limite dépassée, mesurée la dernière fois à knownAt.
    quietSince: { type: Date, default: null },
    pending: Object.fromEntries(Object.keys(LIMITS).map((kind) => [kind, pendingSchema])),
    // La chute en cours, annoncée ou pas, et l'instant de la fin de la dernière : les mesures d'avant ne comptent plus.
    drop: { type: new mongoose.Schema({ since: Date, noticedAt: Date, knownAt: Date, high: Number, low: Number }, { _id: false }), default: null },
    steadyFrom: { type: Date, default: null },
}, { versionKey: false });
watchSchema.index({ card: 1, id: 1 }, { unique: true });

const Watch = mongoose.model('surveillances', watchSchema);

// « card/id » → { card, id, room, minTemperature, maxTemperature, maxHumidity, maxDrop, alerts: Map(kind → { since, detail }) }, et en mémoire seulement :
// overSince (kind → depuis quand la mesure dépasse), knownAt (kind → la dernière fois qu'elle était lue), heardAt (la dernière fois que toutes
// l'étaient), track (chute.js), measures, isHeard, isDirty, saved (ce qui attend, tel qu'en base).
const watched = new Map();
let minuteMs = 60_000;
let loadedAt = 0;
let flushing = null;
let retryAt = 0;

const keyOf = ({ card, id }) => `${card}/${id}`;
const thresholdOf = (saved, { threshold, byDefault }) => (saved[threshold] === undefined ? byDefault : saved[threshold]);

function keep({ card, id, room, alerts = {}, quietSince = null, pending = {}, drop = null, steadyFrom = null, ...saved }) {
    const now = Date.now();
    // Un dépassement en attente dont on ne sait plus rien depuis trop longtemps, API arrêtée comprise, repart de zéro.
    const waiting = Object.entries(pending).filter(([kind, { knownAt }]) => LIMITS[kind] && now - knownAt < SILENT_MINUTES * minuteMs);
    const isDropKept = drop !== null && (Boolean(alerts.drop) || now - drop.knownAt < SILENT_MINUTES * minuteMs);
    const lastKnown = alerts.silent?.since ?? quietSince ?? now;
    const watch = {
        card, id, room, measures: {}, isHeard: false, isDirty: false, heardAt: Number(quietSince ?? now),
        overSince: new Map(waiting.map(([kind, { since }]) => [kind, since.getTime()])),
        knownAt: new Map(MEASURED.map((kind) => [kind, Number(lastKnown)])),
        alerts: new Map(KINDS.filter((kind) => alerts[kind]).map((kind) => [kind, { since: alerts[kind].since.getTime(), detail: alerts[kind].detail ?? null }])),
        track: Chute.fresh({ from: Number(steadyFrom), drop: isDropKept ? { since: Number(drop.since), noticedAt: Number(drop.noticedAt), high: drop.high, low: drop.low } : null }),
    };
    if (isDropKept && !alerts.drop) watch.knownAt.set('drop', Number(drop.knownAt));
    for (const [kind, { knownAt }] of waiting) watch.knownAt.set(kind, knownAt.getTime());
    watch.saved = waitingOf(watch);
    for (const limit of THRESHOLDS) watch[limit.threshold] = thresholdOf(saved, limit);
    watched.set(keyOf(watch), watch);
    return watch;
}

// Ce qui dure depuis un moment et n'est pas encore une alerte, à garder en base.
function waitingOf({ heardAt, overSince, knownAt, alerts, track: { from, drop } }) {
    const isLong = (since) => Date.now() - since >= KEEP_MINUTES * minuteMs;
    return {
        quietSince: !alerts.has('silent') && isLong(heardAt) ? heardAt : null,
        pending: Object.fromEntries([...overSince].filter(([kind, since]) => !alerts.has(kind) && isLong(since))
            .map(([kind, since]) => [kind, { since, knownAt: knownAt.get(kind) }])),
        // Celle qui est annoncée aussi : il faut savoir de combien elle remonte.
        drop: drop && (alerts.has('drop') || isLong(drop.noticedAt)) ? { ...drop, knownAt: knownAt.get('drop') } : null,
        steadyFrom: from || null,
    };
}
// Annoncée, elle ne dépend plus de knownAt.
const isSameDrop = (a, b, isOpen) => a === b || (a !== null && b !== null && a.noticedAt === b.noticedAt && a.low === b.low
    && (isOpen || a.knownAt - b.knownAt < KEEP_MINUTES * minuteMs));
// Une écriture par minute au plus tant que ça dure, pour que knownAt reste à jour.
function noteWaiting(watch) {
    const { saved } = watch;
    const now = waitingOf(watch);
    const kinds = Object.keys(now.pending);
    const isSame = now.quietSince === saved.quietSince && now.steadyFrom === saved.steadyFrom && isSameDrop(now.drop, saved.drop, watch.alerts.has('drop')) && kinds.length === Object.keys(saved.pending).length
        && kinds.every((kind) => now.pending[kind].since === saved.pending[kind]?.since
            && now.pending[kind].knownAt - saved.pending[kind].knownAt < KEEP_MINUTES * minuteMs);
    if (!isSame) Object.assign(watch, { saved: now, isDirty: true });
}

exports.load = async function () {
    const from = Date.now() - Chute.WINDOW_MINUTES * minuteMs;
    const [saved, points] = await Promise.all([Watch.find().sort({ _id: 1 }).lean(), Capteur.findSaved('temperature', from)]);
    watched.clear();
    loadedAt = Date.now();
    saved.forEach(keep);
    // La chaleur d'avant le redémarrage : une fenêtre ouverte juste avant lui compte aussi.
    for (const watch of watched.values()) Chute.recall(watch.track, points.get(keyOf(watch)) ?? [], loadedAt, minuteMs);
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
    if (!alert && now - watch.heardAt >= SILENT_MINUTES * minuteMs && now - loadedAt >= WAIT_MINUTES * minuteMs) {
        open(watch, 'silent', watch.heardAt, detail);
        Journal.note({ text: `${watch.room} : capteur muet`, problem: detail ? `P${detail.slice(1)}` : 'Aucune nouvelle du capteur' });
    } else if (alert && alert.detail !== detail) {
        open(watch, 'silent', alert.since, detail);
    }
}

const isLost = ({ knownAt }, kind) => Date.now() - knownAt.get(kind) >= SILENT_MINUTES * minuteMs;

function checkLimit(watch, kind) {
    const { measure, threshold, back, isOver, label, format, bound, over } = LIMITS[kind];
    const limit = watch[threshold];
    const value = watch.isHeard ? watch.measures[measure] : null;
    if (typeof value !== 'number') {
        // Pas de nouvelle : attendre. Trop longtemps, et le compte repart ; une alerte déjà donnée, elle, se cache (findAll) et reprend au retour.
        if (isLost(watch, kind)) watch.overSince.delete(kind);
        return;
    }
    watch.knownAt.set(kind, Date.now());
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

function checkDrop(watch) {
    const { card, id, track, alerts, measures, isHeard, maxDrop, room } = watch;
    const value = isHeard ? measures.temperature : null;
    if (typeof value !== 'number') {
        if (!alerts.has('drop') && isLost(watch, 'drop')) track.drop = null;
        return;
    }
    const now = Date.now();
    watch.knownAt.set('drop', now);
    const { drop } = track;
    if (Chute.follow(track, value, now, maxDrop, minuteMs)) {
        if (!alerts.has('drop')) return;
        // Pour la courbe de la pièce : de la chute à la remontée. Un seuil changé ou un capteur oublié n'y laissent rien, comme au journal.
        Fenetre.note({ card, id, from: alerts.get('drop').since, to: now, high: drop.high, low: drop.low });
        close(watch, 'drop');
        Journal.note({ text: `${room} : la température remonte`, how: degrees(value) });
        return;
    }
    if (!track.drop) return;
    const detail = `de ${degrees(track.drop.high)} à ${degrees(value)}`;
    if (alerts.has('drop')) {
        alerts.get('drop').detail = detail;
    } else if (Chute.isLong(track, now, minuteMs)) {
        open(watch, 'drop', track.drop.since, detail);
        Journal.note({ text: `${room} : ${DROP.label}`, how: detail });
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
        checkDrop(watch);
        noteWaiting(watch);
    }
    // Une chute finie pendant que la base était arrêtée attend là.
    Fenetre.flush();
    return exports.flush();
};

async function write() {
    if (Date.now() < retryAt || mongoose.connection.readyState !== mongoose.ConnectionStates.connected) return;
    for (const watch of [...watched.values()].filter(({ isDirty }) => isDirty)) {
        const { card, id, room, alerts, saved } = watch;
        watch.isDirty = false;
        try {
            // Jamais les seuils : c'est replace() qui les écrit.
            await Watch.updateOne({ card, id }, { $set: { room, alerts: Object.fromEntries(alerts), ...saved } }, { upsert: true });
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

// Trop froid il y a dix minutes, et plus de mesure depuis : seul « capteur muet » est encore sûr.
const isShown = (watch, kind) => watch.alerts.has(kind) && (kind === 'silent' || !isLost(watch, kind));

const LABELS = { silent: 'capteur muet', drop: DROP.label, ...Object.fromEntries(Object.entries(LIMITS).map(([kind, { label }]) => [kind, label])) };
exports.findAll = () => [...watched.values()].flatMap((watch) => KINDS.filter((kind) => isShown(watch, kind)).map((kind) => {
    const { card, id, room, alerts, isHeard } = watch;
    const { since, detail } = alerts.get(kind);
    return {
        card, id, room, kind, label: LABELS[kind], detail, since: new Date(since).toISOString(),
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

// La fenêtre d'une pièce, telle que la température la laisse supposer à l'instant (Chute.look), et la mesure : value, null si elle manque. Un seuil coupé vaut ici celui par défaut : on le demande.
exports.lookDrop = function (sensor) {
    const watch = watched.get(keyOf(sensor));
    const heard = watch?.isHeard ? watch.measures.temperature : null;
    const value = typeof heard === 'number' ? heard : null;
    return { value, ...Chute.look(watch?.track ?? Chute.fresh(), value, Date.now(), watch?.maxDrop ?? DROP.byDefault, minuteMs) };
};
exports.isHeard = (sensor) => Boolean(watched.get(keyOf(sensor))?.isHeard);
// La chute annoncée qui n'est pas finie, pour la courbe de la pièce : { from, to, high, low, isNow }, en ms, ou null. Les finies sont dans fenetre.model.js.
// isNow : la température se lit encore ; sinon to est la dernière mesure, car on ne sait rien de la suite.
exports.findDrop = function (sensor) {
    const watch = watched.get(keyOf(sensor));
    if (!watch?.alerts.has('drop') || !watch.track.drop) return null;
    const { high, low } = watch.track.drop;
    const isNow = !isLost(watch, 'drop');
    return { from: watch.alerts.get('drop').since, to: isNow ? Date.now() : watch.knownAt.get('drop'), high, low, isNow };
};

// Les chutes annoncées d'un capteur qui duraient encore à `since` (ms), la plus ancienne d'abord, celle qui n'est pas finie comprise : [{ from, to, high, low, isNow, isOver }], en ms ; isOver : la température est remontée.
exports.findDrops = async function (sensor, since) {
    // Celle qui dure d'abord : finie pendant la lecture de la base, elle serait sinon perdue entre les deux.
    const open = exports.findDrop(sensor);
    const done = (await Fenetre.findOf(sensor, since)).map((drop) => ({ ...drop, isNow: false, isOver: true }));
    return [...done, ...(open && open.to >= since && !done.some((drop) => drop.from === open.from) ? [{ ...open, isOver: false }] : [])];
};
// Son seuil, en °C ; null : coupé, aucune chute n'est annoncée ni gardée.
exports.maxDropOf = (sensor) => {
    const watch = watched.get(keyOf(sensor));
    return watch ? watch.maxDrop : DROP.byDefault;
};

// Une mesure telle qu'elle se dit (« 20,4 °C », « 45 % »).
const FORMATS = { temperature: degrees, humidity: percent };
exports.format = (measure, value) => FORMATS[measure](value);
// Cette mesure passe-t-elle le seuil du capteur, à l'instant ? null : aucun seuil. Un capteur pas encore surveillé a ceux par défaut.
exports.judge = function (kind, sensor, value) {
    const { threshold, byDefault, isOver, label, format } = LIMITS[kind];
    const watch = watched.get(keyOf(sensor));
    const limit = watch ? watch[threshold] : byDefault;
    return limit === null ? null : { isOver: isOver(value, limit), label, limit: format(limit) };
};
// Les capteurs surveillés qu'aucune carte n'annonce plus, ou pas encore depuis le démarrage : ils ont une pièce, mais aucune mesure.
exports.findUnheard = () => [...watched.values()].filter((watch) => Capteur.findRoom(watch) === undefined)
    .map(({ card, id, room }) => ({ card, id, room, measures: {}, presenceAt: null, isOnline: false }));

const toThresholds = ({ card, id, minTemperature, maxTemperature, maxHumidity, maxDrop }) => ({ card, id, minTemperature, maxTemperature, maxHumidity, maxDrop });
exports.thresholds = () => [...watched.values()].map(toThresholds);

const found = (card, id) => watched.get(keyOf({ card, id })) ?? fail(404, 'Capteur inconnu');

// maxDrop est arrivé après les autres : absent (un fichier de réglages ou une page d'avant), celui du capteur ne change pas.
function read(source) {
    const known = watched.get(keyOf(source ?? {}));
    const thresholds = Object.fromEntries(THRESHOLDS.map(({ threshold, min, max, label, byDefault }) => {
        const value = source?.[threshold] === undefined && threshold === DROP.threshold ? (known ? known.maxDrop : byDefault) : source?.[threshold];
        if (value !== null && !(typeof value === 'number' && value >= min && value <= max)) {
            fail(400, `Seuil « ${label} » : un nombre de ${min} à ${max}, ou rien`);
        }
        return [threshold, value === null ? null : Math.round(value * 10) / 10];
    }));
    const { minTemperature, maxTemperature } = thresholds;
    // Sinon la même température serait trop froide et trop chaude à la fois.
    if (minTemperature !== null && maxTemperature !== null && minTemperature >= maxTemperature) {
        fail(400, 'Le seuil « trop froid » doit être plus bas que le seuil « trop chaud »');
    }
    return thresholds;
}

exports.replace = async function (card, id, source) {
    const thresholds = read({ ...source, card, id });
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
    watch.maxDrop = thresholds.maxDrop;
    if (watch.track.drop && !Chute.isOver(watch.track, watch.maxDrop)) {
        watch.track.drop = null;
        close(watch, 'drop');
    }
    exports.run();
    return toThresholds(watch);
};

Object.assign(exports, { read, MAX: MAX_WATCHED });
// Chaque capteur connu avec sa pièce et ses seuils, pour les enregistrer dans un fichier (reglages.model.js).
exports.findSensors = () => [...watched.values()].map((watch) => ({ room: watch.room, ...toThresholds(watch) }));
// Remet les seuils d'un capteur, même jamais entendu ici : sur une base neuve, les cartes ne se sont pas encore toutes annoncées.
// Il est alors surveillé comme après un redémarrage : muet trop longtemps, il prévient, et peut être oublié.
exports.restore = async function ({ card, id, room, ...source }) {
    const key = keyOf({ card, id });
    const added = watched.has(key) ? null : keep({ card, id, room });
    try {
        await exports.replace(card, id, source);
    } catch (err) {
        if (added && !added.isHeard) watched.delete(key);
        throw err;
    }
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
    loadedAt = 0;
    minuteMs = 60_000;
    await Watch.deleteMany({});
};
