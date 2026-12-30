// Les minuteries : éteindre une lampe, ou toute une pièce, au bout d'un temps choisi. En base, et toutes en mémoire (load).
const mongoose = require('mongoose');
const fail = require('../helpers/fail');
const Journal = require('./journal.model');
const Lumos = require('./lumos.model');

const MAX_MINUTES = exports.MAX_MINUTES = 12 * 60;
// API arrêtée ou carte débranchée à l'heure dite : elle éteint encore si le retard ne dépasse pas ce délai.
const LATE_MS = 10 * 60_000;

const Minuterie = mongoose.model('minuteries', new mongoose.Schema({
    // Ce qu'elle éteint : une lampe, ou toutes celles d'une pièce (nommée comme les cartes la nomment). L'autre est null.
    lamp: { type: new mongoose.Schema({ card: String, id: String }, { _id: false, id: false }), default: null },
    room: { type: String, default: null },
    minutes: { type: Number, required: true },
    at: { type: Date, required: true },
}, { versionKey: false }));

// id → minuterie, avec done : les lampes déjà réglées, « card/id » (une autre peut attendre le retour de sa carte).
const minuteries = new Map();
// Finies ou annulées, encore à effacer de la base.
const ended = new Set();
let erasing = null;
let hasFailed = false;
// Au démarrage, attendre que toutes les cartes aient annoncé leurs lampes : une pièce peut en avoir deux.
let startsAt = 0;
let minuteMs = 60_000;

const keyOf = ({ card, id }) => `${card}/${id}`;
const isOn = (lamp) => lamp.wanted?.isActive ?? lamp.isActive;
const namesOf = (lamps) => lamps.map(({ name }) => name).join(', ');

const lampsOf = ({ lamp, room }) =>
    Lumos.findAll().filter((known) => (room === null ? keyOf(known) === keyOf(lamp) : Lumos.isInRoom(known, room)));

// a et b : { lamp, room }, comme les rend findAll().
const isSameTarget = exports.isSameTarget = (a, b) =>
    (a.room === null || b.room === null ? a.room === b.room && keyOf(a.lamp) === keyOf(b.lamp) : Lumos.isInRoom(a, b.room));

// minutesLeft, et pas une heure : l'horloge du téléphone n'est pas celle du serveur. 0 : l'heure est passée, la carte ne répond pas.
const toMinuterie = ({ id, lamp, room, at }) =>
    ({ id, lamp, room, minutesLeft: Math.max(0, Math.ceil((at - Date.now()) / minuteMs)) });

async function erase() {
    const ids = [...ended];
    try {
        await Minuterie.deleteMany({ _id: { $in: ids } });
        for (const id of ids) ended.delete(id);
        hasFailed = false;
    } catch (err) {
        // Une seule fois au journal du serveur, pas à chaque essai.
        if (!hasFailed) console.error('Minuteries finies pas encore effacées de la base :', err.message);
        hasFailed = true;
    }
}

// Efface de la base ce qui est fini. Ne lève jamais d'erreur ; base arrêtée, run() réessaie.
exports.flush = () => erasing ??= erase().finally(() => { erasing = null; });

function end({ id }) {
    minuteries.delete(id);
    ended.add(id);
    exports.flush();
}

// Une seule par lampe et par pièce : la dernière demandée remplace la précédente.
function keep({ _id, lamp, room, minutes, at }) {
    const minuterie = { id: String(_id), lamp: lamp && { card: lamp.card, id: lamp.id }, room, minutes, at, done: new Set() };
    for (const other of [...minuteries.values()]) if (isSameTarget(other, minuterie)) end(other);
    minuteries.set(minuterie.id, minuterie);
    return toMinuterie(minuterie);
}

function read(source) {
    const { lamp = null, room = null, minutes } = source ?? {};
    if ((lamp === null) === (room === null)) fail(400, 'lamp ou room : une lampe ou une pièce');
    if (room !== null && !Lumos.isRoom(room)) fail(400, 'room : 1 à 40 caractères');
    if (lamp !== null && !(Lumos.isId(lamp.card) && Lumos.isId(lamp.id))) {
        fail(400, 'lamp.card et lamp.id : 1 à 32 caractères parmi a-z, 0-9 et -');
    }
    if (!Number.isInteger(minutes) || minutes < 1 || minutes > MAX_MINUTES) fail(400, `minutes : entier de 1 à ${MAX_MINUTES}`);
    const target = { lamp: lamp && { card: lamp.card, id: lamp.id }, room: room?.trim() ?? null };
    const lamps = lampsOf(target);
    if (lamps.length === 0) fail(404, room === null ? 'Lampe inconnue' : 'Aucune lampe connue dans cette pièce');
    const online = lamps.filter((known) => known.isOnline);
    if (online.length === 0) fail(409, 'Carte hors ligne');
    if (!online.some(isOn)) fail(409, 'Déjà éteint');
    return { ...target, minutes, at: new Date(Date.now() + minutes * minuteMs) };
}

exports.load = async function () {
    const saved = await Minuterie.find().sort({ _id: 1 }).lean();
    minuteries.clear();
    saved.forEach(keep);
    startsAt = Date.now() + Lumos.WAIT_CARDS_MS;
};

exports.findAll = () => [...minuteries.values()].map(toMinuterie);

// Ce qu'elles éteindront d'ici cet instant, dans aucun ordre : [{ at, lamp, room, isLate }]. isLate : l'heure est passée, une carte ne répond pas.
// Sans celles qui ont trop de retard : elles n'éteindront plus rien.
exports.findUntil = (end) => [...minuteries.values()].filter(({ at }) => at.getTime() <= end && Date.now() < at.getTime() + LATE_MS).map((minuterie) => {
    const lamps = lampsOf(minuterie);
    const { at, lamp, room } = minuterie;
    return { at: at.getTime(), lamp, room, isLate: at < Date.now() && (lamps.length === 0 || lamps.some(({ isOnline }) => !isOnline)) };
});

// En base d'abord : une minuterie acceptée tient à un redémarrage.
exports.create = async (source) => keep(await Minuterie.create(read(source)));

exports.remove = function (id) {
    end(minuteries.get(id) ?? fail(404, "Cette minuterie n'existe plus"));
};

function turnOff(minuterie, lamps) {
    const { room, minutes, at, done } = minuterie;
    const how = `Minuterie de ${minutes} min`;
    // Trop tard, même si la carte répond : ne pas éteindre sous les yeux de quelqu'un, des heures après.
    const isTooLate = Date.now() >= at.getTime() + LATE_MS;
    // Chaque lampe une seule fois : rallumée ensuite, elle reste allumée.
    const ready = isTooLate ? [] : lamps.filter((lamp) => lamp.isOnline && !done.has(keyOf(lamp)));
    const lit = ready.filter(isOn);
    for (const lamp of lit) Lumos.order(lamp.card, lamp.id, { isActive: false });
    for (const lamp of ready) done.add(keyOf(lamp));
    if (lit.length > 0) Journal.note({ text: `Éteint : ${namesOf(lit)}`, how });

    const left = lamps.filter((lamp) => (isTooLate || !lamp.isOnline) && !done.has(keyOf(lamp)) && isOn(lamp));
    if (lamps.length > 0 && left.length === 0) return end(minuterie);
    if (!isTooLate) return;
    const names = namesOf(left) || (room ?? Lumos.nameOf(minuterie.lamp));
    Journal.note({ text: `Pas éteint : ${names}`, how, problem: "Carte hors ligne ou serveur arrêté à l'heure dite" });
    end(minuterie);
}

// Appelé chaque seconde par server.js, comme les horaires.
exports.run = function () {
    if (ended.size > 0) exports.flush();
    if (Date.now() < startsAt) return;
    for (const minuterie of [...minuteries.values()]) {
        const lamps = lampsOf(minuterie);
        if (Date.now() >= minuterie.at.getTime()) turnOff(minuterie, lamps);
        // Tout est déjà éteint : elle s'en va, et n'éteindra pas une lampe rallumée plus tard.
        else if (lamps.length > 0 && lamps.every((lamp) => lamp.isOnline && !isOn(lamp))) end(minuterie);
    }
};

// Pour la démo : la durée d'une minute.
exports.use = (options) => ({ minuteMs } = options);

exports.clear = async function () {
    await erasing;
    minuteries.clear();
    ended.clear();
    startsAt = 0;
    await Minuterie.deleteMany({});
};
