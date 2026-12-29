// Le mode absence : tout s'éteint, les règles se taisent, et le soir une lampe à la fois s'allume, comme si quelqu'un
// passait d'une pièce à l'autre. En base : un redémarrage de l'API pendant les vacances ne l'arrête pas.
const crypto = require('node:crypto');
const mongoose = require('mongoose');
const { houseTime } = require('../helpers/clock');
const fail = require('../helpers/fail');
const Lumos = require('./lumos.model');

const ONLY_ID = 'maison';
// D'abord tout éteindre, sans rien rallumer sous les yeux de celui qui part.
const QUIET_MS = 15 * 60_000;
// La soirée simulée, en minutes depuis minuit : début et fin varient chaque jour d'autant de minutes au plus.
const EVENING = { start: 18 * 60, end: 22 * 60 + 30, vary: 45 };
// Le temps passé dans une pièce.
const STAY_MINUTES = 40;

const Absence = mongoose.model('absences', new mongoose.Schema({
    _id: String,
    isActive: { type: Boolean, required: true },
    simulates: { type: Boolean, required: true },
    since: { type: Date, default: null },
    // Tiré au sort à chaque départ : sans lui, personne ne peut prévoir quelle lampe s'allumera.
    seed: { type: String, default: null },
}, { versionKey: false }));

const AT_HOME = { isActive: false, simulates: true, since: null, seed: null };
let state = AT_HOME;
// « card/id » → l'état que la lampe a déjà pris pendant cette absence. Une fois pris, il n'est plus imposé jusqu'au
// prochain changement : qui vient arroser les plantes peut allumer.
const reached = new Map();

const keyOf = ({ card, id }) => `${card}/${id}`;

// Un nombre de 0 à 1 (exclu), toujours le même pour les mêmes mots.
const draw = (...words) => crypto.createHash('sha256').update([state.seed, ...words].join('|')).digest().readUInt32BE() / 2 ** 32;

// La lampe allumée en ce moment par la présence simulée, ou null.
function simulated(lamps) {
    if (!state.simulates || lamps.length === 0 || Date.now() < state.since + QUIET_MS) return null;
    const { day, minute } = houseTime();
    const start = EVENING.start + draw(day, 'début') * EVENING.vary;
    const end = EVENING.end + draw(day, 'fin') * EVENING.vary;
    if (minute < start || minute >= end) return null;
    const stay = Math.floor((minute - start) / STAY_MINUTES);
    // Le plus grand tirage gagne : une carte qui se débranche ne change pas le choix entre les autres lampes.
    const draws = lamps.map((lamp) => ({ key: keyOf(lamp), value: draw(day, stay, keyOf(lamp)) }));
    return draws.reduce((best, one) => (one.value > best.value ? one : best)).key;
}

exports.load = async function () {
    const saved = await Absence.findById(ONLY_ID).lean();
    state = saved ? { ...saved, since: saved.since && saved.since.getTime() } : AT_HOME;
    reached.clear();
};

exports.isActive = () => state.isActive;

exports.get = () => ({
    isActive: state.isActive,
    simulates: state.simulates,
    since: state.since && new Date(state.since).toISOString(),
    // Pas encore éteintes depuis le départ : la carte n'a pas répondu, ou est hors ligne.
    stillOn: state.isActive
        ? Lumos.findAll().filter((lamp) => lamp.isActive && !reached.has(keyOf(lamp))).map(({ card, id, name }) => ({ card, id, name }))
        : [],
});

exports.set = async function (source) {
    const { isActive, simulates = state.simulates } = source ?? {};
    if (typeof isActive !== 'boolean') fail(400, 'isActive : true ou false');
    if (typeof simulates !== 'boolean') fail(400, 'simulates : true ou false');
    // Déjà parti : changer la simulation ne recommence pas l'absence.
    const isSame = isActive === state.isActive;
    const next = {
        isActive, simulates,
        since: isSame ? state.since : isActive ? Date.now() : null,
        seed: isSame ? state.seed : isActive ? crypto.randomUUID() : null,
    };
    await Absence.replaceOne({ _id: ONLY_ID }, next, { upsert: true });
    if (!isSame) reached.clear();
    state = next;
    if (isActive) exports.run();
    return exports.get();
};

// Donne à chaque lampe l'état voulu, jusqu'à ce que sa carte le confirme. À chaque échange avec une carte.
exports.run = function () {
    const lamps = Lumos.findAll().filter((lamp) => lamp.isOnline);
    const chosen = simulated(lamps);
    for (const lamp of lamps) {
        const key = keyOf(lamp);
        const target = key === chosen;
        if (reached.get(key) === target) continue;
        const wanted = lamp.wanted?.isActive;
        if (wanted === undefined && lamp.isActive === target) reached.set(key, target);
        else if (wanted !== target) Lumos.order(lamp.card, lamp.id, { isActive: target });
    }
};

exports.clear = async function () {
    state = AT_HOME;
    reached.clear();
    await Absence.deleteMany({});
};
