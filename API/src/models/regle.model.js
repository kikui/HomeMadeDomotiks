// Les règles automatiques : quelqu'un entre dans une pièce, une lampe s'allume ; la pièce reste vide, elle s'éteint.
// En base, et toutes en mémoire (load) : elles servent à chaque échange avec une carte, base arrêtée comprise.
const mongoose = require('mongoose');
const { houseTime } = require('../helpers/clock');
const fail = require('../helpers/fail');
const Lumos = require('./lumos.model');

const MINUTE_MS = 60_000;
const MAX_REGLES = 50;
const MAX_OFF_MINUTES = 240;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
// Un capteur muet depuis plus longtemps ne dit plus si quelqu'un vient d'entrer ou était déjà là.
const LOST_AFTER_MS = MINUTE_MS;

const targetSchema = new mongoose.Schema({
    card: { type: String, required: true },
    id: { type: String, required: true },
}, { _id: false, id: false });

const Regle = mongoose.model('regles', new mongoose.Schema({
    sensor: { type: targetSchema, required: true },
    lamp: { type: targetSchema, required: true },
    // Minutes sans personne avant d'éteindre ; null : ne jamais éteindre.
    offAfterMinutes: { type: Number, default: null },
    // « HH:MM », heure de la maison ; null tous les deux : à toute heure.
    from: { type: String, default: null },
    to: { type: String, default: null },
    isEnabled: { type: Boolean, required: true },
}));

// id → règle
const regles = new Map();
// « card/id » d'un capteur → { isPresent, seenAt, presentAt }
const rooms = new Map();
// « card/id » des lampes allumées par une règle, à éteindre ensuite. Une lampe allumée à la main n'y est pas.
const lit = new Set();

const keyOf = ({ card, id }) => `${card}/${id}`;
const pick = ({ card, id }) => ({ card, id });
const toRegle = ({ _id, sensor, lamp, offAfterMinutes, from, to, isEnabled }) =>
    ({ id: _id.toString(), sensor: pick(sensor), lamp: pick(lamp), offAfterMinutes, from, to, isEnabled });

function readTarget(target, name) {
    if (!Lumos.isId(target?.card) || !Lumos.isId(target?.id)) {
        fail(400, `${name}.card et ${name}.id : 1 à 32 caractères parmi a-z, 0-9 et -`);
    }
    return pick(target);
}

// Ce que le client envoie, vérifié. Un capteur ou une lampe absents en ce moment sont acceptés : carte débranchée.
function read(source) {
    const { offAfterMinutes = null, from = null, to = null, isEnabled = true } = source ?? {};
    const sensor = readTarget(source?.sensor, 'sensor');
    const lamp = readTarget(source.lamp, 'lamp');
    if (offAfterMinutes !== null && !(Number.isInteger(offAfterMinutes) && offAfterMinutes >= 1 && offAfterMinutes <= MAX_OFF_MINUTES)) {
        fail(400, `offAfterMinutes : entier de 1 à ${MAX_OFF_MINUTES}, ou null`);
    }
    if (from !== null || to !== null) {
        if (![from, to].every((time) => typeof time === 'string' && TIME.test(time))) fail(400, 'Heures : début et fin, HH:MM');
        if (from === to) fail(400, 'Heures : le début et la fin doivent être différents');
    }
    if (typeof isEnabled !== 'boolean') fail(400, 'isEnabled : true ou false');
    return { sensor, lamp, offAfterMinutes, from, to, isEnabled };
}

const byId = (id) => ({ _id: mongoose.isObjectIdOrHexString(id) ? id : null });
const found = (regle) => regle ?? fail(404, "Cette règle n'existe plus");
function keep(saved) {
    const regle = toRegle(saved);
    regles.set(regle.id, regle);
    return regle;
}

exports.load = async function () {
    const saved = await Regle.find().sort({ _id: 1 }).lean();
    regles.clear();
    saved.forEach(keep);
};

exports.findAll = () => [...regles.values()];

exports.create = async function (source) {
    const regle = read(source);
    if (regles.size >= MAX_REGLES) fail(409, `${MAX_REGLES} règles au plus`);
    return keep(await Regle.create(regle));
};

exports.replace = async function (id, source) {
    const regle = read(source);
    return keep(found(await Regle.findOneAndReplace(byId(id), regle, { returnDocument: 'after' }).lean()));
};

exports.remove = async function (id) {
    found(await Regle.findOneAndDelete(byId(id)).lean());
    regles.delete(id);
};

// Note qui est où, d'après les capteurs rendus par Capteur.read(). Rend les pièces où quelqu'un vient d'entrer :
// personne juste avant, à coup sûr. Au démarrage de l'API, un dormeur ne doit pas voir sa lampe s'allumer.
exports.notice = function (card, sensors) {
    const now = Date.now();
    const arrivals = new Set();
    for (const { id, measures: { presence } } of sensors) {
        if (typeof presence !== 'boolean') continue;
        const key = keyOf({ card, id });
        const before = rooms.get(key);
        if (presence && before && !before.isPresent && now - before.seenAt < LOST_AFTER_MS) arrivals.add(key);
        rooms.set(key, { isPresent: presence, seenAt: now, presentAt: presence ? now : before?.presentAt ?? now });
    }
    return arrivals;
};

const minuteOf = (time) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
function isInHours({ from, to }, minute) {
    if (from === null) return true;
    const [start, end] = [minuteOf(from), minuteOf(to)];
    // 18:00 → 08:00 passe minuit.
    return start < end ? minute >= start && minute < end : minute >= start || minute < end;
}

const isOn = (lamp) => lamp.wanted?.isActive ?? lamp.isActive;

function lightUp(arrivals, lamps) {
    if (arrivals.size === 0) return;
    const { minute } = houseTime();
    const lighted = new Set();
    for (const { sensor, lamp: target, offAfterMinutes, isEnabled, ...hours } of regles.values()) {
        if (!isEnabled || !arrivals.has(keyOf(sensor)) || !isInHours(hours, minute)) continue;
        const key = keyOf(target);
        const lamp = lamps.get(key);
        if (!lamp?.isOnline || (isOn(lamp) && !lighted.has(key))) continue;
        if (!lighted.has(key)) Lumos.order(lamp.card, lamp.id, { isActive: true });
        lighted.add(key);
        if (offAfterMinutes !== null) lit.add(key);
    }
}

// Une lampe servie par plusieurs pièces attend que toutes soient vides.
function turnOff(lamps) {
    for (const key of lit) {
        const lamp = lamps.get(key);
        if (!lamp?.isOnline) continue;
        const mine = [...regles.values()].filter((regle) => regle.isEnabled && keyOf(regle.lamp) === key);
        // Éteinte à la main, ou plus aucune règle pour elle : ne plus s'en occuper.
        if ((!lamp.isActive && !lamp.wanted?.isActive) || !mine.some((regle) => regle.offAfterMinutes !== null)) {
            lit.delete(key);
            continue;
        }
        const isOver = mine.every(({ sensor, offAfterMinutes }) => {
            const room = rooms.get(keyOf(sensor));
            return !room || (!room.isPresent && Date.now() >= room.presentAt + (offAfterMinutes ?? 0) * MINUTE_MS);
        });
        if (isOver && isOn(lamp)) Lumos.order(lamp.card, lamp.id, { isActive: false });
    }
}

// À chaque échange avec une carte, donc environ chaque seconde. arrivals : rendu par notice().
exports.run = function (arrivals) {
    const lamps = new Map(Lumos.findAll().map((lamp) => [keyOf(lamp), lamp]));
    turnOff(lamps);
    lightUp(arrivals, lamps);
};

// Pendant une absence, plus aucune lampe n'appartient aux règles.
exports.pause = () => lit.clear();

exports.clear = async function () {
    for (const known of [regles, rooms, lit]) known.clear();
    await Regle.deleteMany({});
};
