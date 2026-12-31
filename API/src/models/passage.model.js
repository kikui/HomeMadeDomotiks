// Quelqu'un vu par un capteur pendant une absence : la maison devait être vide. Prévenir seulement, rien ici ne donne d'ordre. Une visite par capteur, montrée
// jusqu'au retour ou jusqu'à ce que quelqu'un dise l'avoir vue. Les capteurs à ne pas écouter (un animal, qui vient arroser) et les visites sont en base,
// et recopiés en mémoire (load) : un redémarrage n'oublie personne et n'annonce rien deux fois.
const mongoose = require('mongoose');
const fail = require('../helpers/fail');
const Absence = require('./absence.model');
const Alerte = require('./alerte.model');
const Capteur = require('./capteur.model');
const Journal = require('./journal.model');
const Lumos = require('./lumos.model');

const RETRY_MS = 60_000;
// En minutes. Le temps de sortir une fois l'absence activée, ou de revenir chercher ses clés.
const LEAVE_MINUTES = 5;
// Le temps de rentrer et de le dire à l'appli : vu depuis moins longtemps au moment du retour, c'était celui qui rentre, et le journal n'en dit rien.
const BACK_MINUTES = 5;
// Une pièce restée vide aussi longtemps : la fois d'après est une autre visite.
const GAP_MINUTES = 30;

// Deux documents : choisir les pièces et noter une visite ne se gênent pas.
const SETTINGS_ID = 'reglage';
const VISITS_ID = 'visites';
const Memoire = mongoose.model('passages', new mongoose.Schema({
    _id: String,
    // « card/id » des capteurs à ne pas écouter. Un capteur ajouté plus tard est donc écouté.
    ignored: { type: [String], default: undefined },
    // Le départ dont parlent les deux autres, en ms.
    since: Number,
    emptied: { type: [String], default: undefined },
    visits: { type: [mongoose.Schema.Types.Mixed], default: undefined },
}, { versionKey: false }));

exports.SEEN = "Quelqu'un vu : ";
const keyOf = ({ card, id }) => `${card}/${id}`;
function targetOf(key) {
    const [card, id] = key.split('/');
    return { card, id };
}

const ignored = new Set();
// Pendant une absence. since : l'instant du départ, null à la maison ; emptied : les capteurs qui ont vu leur pièce vide depuis (qui n'est jamais parti n'est pas
// un visiteur) ; visits : « card/id » → { card, id, room, since, lastAt, isNoted (au journal), isSeen (quelqu'un a dit l'avoir vue) }.
const fresh = (since = null) => ({ since, emptied: new Set(), visits: new Map() });
let state = fresh();
let minuteMs = 60_000;
let savedText = null;
let flushing = null;
let retryAt = 0;

exports.load = async function () {
    const [settings, known] = await Promise.all([SETTINGS_ID, VISITS_ID].map((id) => Memoire.findById(id).lean()));
    ignored.clear();
    for (const key of settings?.ignored ?? []) ignored.add(key);
    state = fresh(known?.since ?? null);
    for (const key of known?.emptied ?? []) state.emptied.add(key);
    for (const visit of known?.visits ?? []) state.visits.set(keyOf(visit), visit);
    savedText = JSON.stringify(remembered());
};

// La démo passe une minute en une seconde, comme pour les alertes.
exports.use = ({ minuteMs: ms }) => { minuteMs = ms; };

exports.leaveMs = () => LEAVE_MINUTES * minuteMs;
exports.backMs = () => BACK_MINUTES * minuteMs;

function note(visit) {
    visit.isNoted = true;
    Journal.note({ at: new Date(visit.since), text: `${exports.SEEN}${visit.room}`, problem: 'La maison devait être vide' });
}

// Suit les départs et les retours. Rend true pendant une absence.
function follow() {
    const last = Absence.findLast();
    const since = last && last.to === null ? last.from : null;
    if (since === state.since) return since !== null;
    // Rentré : ce que l'API n'a pas eu le temps de noter, sauf celui qui rentre.
    const end = last?.from === state.since && last.to !== null ? last.to : Date.now();
    for (const visit of state.visits.values()) if (!visit.isNoted && end - visit.since >= BACK_MINUTES * minuteMs) note(visit);
    state = fresh(since);
    return since !== null;
}

// À chaque échange avec une carte, et pas chaque seconde : quelqu'un qui ne fait que passer compte aussi. sensors : rendu par Capteur.read().
exports.notice = function (card, sensors) {
    if (!follow()) return;
    const now = Date.now();
    for (const { id, room, measures: { presence } } of sensors) {
        if (typeof presence !== 'boolean') continue;
        const key = keyOf({ card, id });
        if (!presence) {
            state.emptied.add(key);
            continue;
        }
        if (now - state.since < LEAVE_MINUTES * minuteMs) {
            state.emptied.delete(key);
            continue;
        }
        if (!state.emptied.has(key) || ignored.has(key)) continue;
        const known = state.visits.get(key);
        if (known && now - known.lastAt < GAP_MINUTES * minuteMs) {
            Object.assign(known, { room, lastAt: now });
            continue;
        }
        if (known && !known.isNoted) note(known);
        state.visits.set(key, { card, id, room, since: now, lastAt: now, isNoted: false, isSeen: false });
    }
};

// Appelé chaque seconde (horloge.js).
exports.run = function () {
    if (follow()) {
        for (const visit of state.visits.values()) if (!visit.isNoted && Date.now() - visit.since >= BACK_MINUTES * minuteMs) note(visit);
    }
    return exports.flush();
};

// Ceux qui voient quelqu'un à l'instant.
const findBusy = () => new Set(Capteur.findAll().filter(({ isOnline, measures }) => isOnline && measures.presence === true).map(keyOf));

function remembered() {
    const busy = findBusy();
    // Tant que quelqu'un est là, lastAt change chaque seconde : à la minute près en base.
    const visits = [...state.visits].map(([key, visit]) => ({ ...visit, lastAt: busy.has(key) ? Math.max(visit.since, visit.lastAt - visit.lastAt % minuteMs) : visit.lastAt }));
    return { since: state.since, emptied: [...state.emptied], visits };
}

async function write() {
    if (Date.now() < retryAt || mongoose.connection.readyState !== mongoose.ConnectionStates.connected) return;
    const now = remembered();
    const text = JSON.stringify(now);
    if (text === savedText) return;
    try {
        await Memoire.updateOne({ _id: VISITS_ID }, { $set: now }, { upsert: true });
        savedText = text;
    } catch (err) {
        retryAt = Date.now() + RETRY_MS;
        console.error("Passages pendant l'absence pas encore enregistrés :", err.message);
    }
}

// Met en base ce qui a changé. Ne lève jamais d'erreur.
exports.flush = () => flushing ??= write().finally(() => { flushing = null; });

// Sous la même forme que les autres alertes. until : vu la dernière fois à cet instant ; null : quelqu'un est là en ce moment.
exports.findAll = function () {
    const busy = findBusy();
    return [...state.visits].filter(([, { isSeen }]) => !isSeen).map(([key, { card, id, room, since, lastAt }]) => ({
        card, id, room, kind: 'presence', label: busy.has(key) ? "quelqu'un est là" : "quelqu'un est passé", detail: null,
        since: new Date(since).toISOString(), until: busy.has(key) ? null : new Date(lastAt).toISOString(), canForget: false,
    }));
};

// Les visites de l'absence en cours, même vues ou pas encore au journal : [{ card, id, room, since, until }] en ms ; until : null, quelqu'un est là en ce moment.
exports.findVisits = function () {
    follow();
    const busy = findBusy();
    return [...state.visits].map(([key, { card, id, room, since, lastAt }]) => ({ card, id, room, since, until: busy.has(key) ? null : lastAt }));
};

// Quelqu'un l'a vue : elle ne se montre plus. Le journal la garde, et la visite suivante préviendra.
exports.dismiss = function (card, id) {
    const visit = state.visits.get(keyOf({ card, id }));
    if (!visit) fail(404, 'Aucun passage à cet endroit');
    visit.isSeen = true;
    exports.flush();
};

// Dans un ordre fixe : deux listes pareilles se comparent (reglages.model.js).
const toSettings = (keys) => ({ ignored: [...keys].sort().map(targetOf) });
exports.getSettings = () => toSettings(ignored);

// L'alerte en cours d'une pièce qu'on n'écoute plus s'en va aussi.
function ignore(key) {
    ignored.add(key);
    state.visits.delete(key);
}

exports.setWatched = async function (card, id, source) {
    const isWatched = source?.isWatched;
    if (typeof isWatched !== 'boolean') fail(400, 'isWatched : true ou false');
    const key = keyOf({ card, id });
    if (!Alerte.findSensors().some((sensor) => keyOf(sensor) === key)) fail(404, 'Capteur inconnu');
    await Memoire.updateOne({ _id: SETTINGS_ID }, isWatched ? { $pull: { ignored: key } } : { $addToSet: { ignored: key } }, { upsert: true });
    if (isWatched) ignored.delete(key);
    else ignore(key);
    return exports.getSettings();
};

function read(source) {
    const list = source?.ignored;
    if (!Array.isArray(list) || list.length > Alerte.MAX) fail(400, `ignored : liste de ${Alerte.MAX} capteurs au plus`);
    for (const one of list) if (!Lumos.isId(one?.card) || !Lumos.isId(one?.id)) fail(400, 'ignored : card et id, 1 à 32 caractères parmi a-z, 0-9 et -');
    return toSettings(new Set(list.map(keyOf)));
}
exports.readSettings = read;

exports.replace = async function (source) {
    const keys = read(source).ignored.map(keyOf);
    await Memoire.updateOne({ _id: SETTINGS_ID }, { $set: { ignored: keys } }, { upsert: true });
    ignored.clear();
    keys.forEach(ignore);
    return exports.getSettings();
};

exports.clear = async function () {
    await flushing;
    ignored.clear();
    state = fresh();
    minuteMs = 60_000;
    savedText = null;
    retryAt = 0;
    await Memoire.deleteMany({});
};
