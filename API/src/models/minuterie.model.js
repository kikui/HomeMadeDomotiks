// Les minuteries : éteindre une lampe, toute une pièce ou une prise, au bout d'un temps choisi ; une prise peut s'allumer du même geste (turnsOn).
// En base, et toutes en mémoire (load).
// « Toute une pièce », ce sont ses lampes : un ventilateur ne s'arrête que si on l'a nommé.
const mongoose = require('mongoose');
const fail = require('../helpers/fail');
const Journal = require('./journal.model');
const Lumos = require('./lumos.model');
const Prise = require('./prise.model');

const MAX_MINUTES = exports.MAX_MINUTES = 12 * 60;
// API arrêtée ou carte débranchée à l'heure dite : elle éteint encore si le retard ne dépasse pas ce délai.
const LATE_MS = 10 * 60_000;
// Une carte coupe sa prise toute seule, si l'API ne l'a pas fait, ce temps après l'heure dite (stopsOf).
const CARD_MARGIN_MS = 10_000;

const deviceSchema = new mongoose.Schema({ card: String, id: String }, { _id: false, id: false });
const Minuterie = mongoose.model('minuteries', new mongoose.Schema({
    // Ce qu'elle éteint : une lampe, toutes celles d'une pièce (nommée comme les cartes la nomment), ou une prise. Les autres sont null.
    lamp: { type: deviceSchema, default: null },
    room: { type: String, default: null },
    plug: { type: deviceSchema, default: null },
    minutes: { type: Number, required: true },
    at: { type: Date, required: true },
}, { versionKey: false }));

// id → minuterie, avec done : les lampes déjà réglées, « card/id » (une autre peut attendre le retour de sa carte) ; askedAt : le dernier arrêt demandé à sa prise, 0 sinon ;
// orderedUntil : l'ordre de l'allumer peut être en route jusque-là, 0 sinon ; isTold : sa carte a reçu l'heure, elle saura couper seule.
const minuteries = new Map();
// Finies ou annulées, encore à effacer de la base.
const ended = new Set();
let erasing = null;
let hasFailed = false;
// Au démarrage, attendre que toutes les cartes aient annoncé leurs lampes : une pièce peut en avoir deux.
let startsAt = 0;
let minuteMs = 60_000;

const keyOf = ({ card, id }) => `${card}/${id}`;
const pick = (device) => device && { card: device.card, id: device.id };
const isOn = (lamp) => lamp.wanted?.isActive ?? lamp.isActive;
const namesOf = (lamps) => lamps.map(({ name }) => name).join(', ');

const lampsOf = ({ lamp, room }) =>
    Lumos.findAll().filter((known) => (room === null ? keyOf(known) === keyOf(lamp) : Lumos.isInRoom(known, room)));

const findPlug = ({ plug }) => Prise.findAll().find((known) => keyOf(known) === keyOf(plug));

// a et b : { lamp, room, plug }, comme les rend findAll() ; celles qui manquent valent null. Une prise et une lampe peuvent avoir le même identifiant.
const isSameTarget = exports.isSameTarget = (a, b) => ['lamp', 'plug'].every((kind) => (a[kind] && b[kind] ? keyOf(a[kind]) === keyOf(b[kind]) : !a[kind] && !b[kind]))
    && (a.room && b.room ? Lumos.isInRoom(a, b.room) : !a.room && !b.room);

// Ce qu'elle éteint, tel qu'on le dit.
exports.nameOf = ({ lamp, room, plug }) => room ?? (plug ? Prise.nameOf(plug) : Lumos.nameOf(lamp));

// minutesLeft, et pas une heure : l'horloge du téléphone n'est pas celle du serveur. 0 : l'heure est passée, la carte ne répond pas.
const toMinuterie = ({ id, lamp, room, plug, at }) =>
    ({ id, lamp, room, plug, minutesLeft: Math.max(0, Math.ceil((at - Date.now()) / minuteMs)) });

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

// Une seule par lampe, par pièce et par prise : la dernière demandée remplace la précédente.
// plug : absente des minuteries écrites avant que les prises en aient.
function keep({ _id, lamp, room, plug = null, minutes, at }, { orderedUntil = 0, isTold = false } = {}) {
    const minuterie = { id: String(_id), lamp: pick(lamp), room, plug: pick(plug), minutes, at, done: new Set(), askedAt: 0, orderedUntil, isTold };
    for (const other of [...minuteries.values()]) if (isSameTarget(other, minuterie)) end(other);
    minuteries.set(minuterie.id, minuterie);
    return toMinuterie(minuterie);
}

function read(source) {
    const { lamp = null, room = null, plug = null, minutes, turnsOn = false } = source ?? {};
    if ([lamp, room, plug].filter((target) => target !== null).length !== 1) fail(400, 'lamp, room ou plug : une lampe, une pièce ou une prise');
    if (room !== null && !Lumos.isRoom(room)) fail(400, 'room : 1 à 40 caractères');
    for (const [name, device] of Object.entries({ lamp, plug })) {
        if (device !== null && !(Lumos.isId(device.card) && Lumos.isId(device.id))) fail(400, `${name}.card et ${name}.id : 1 à 32 caractères parmi a-z, 0-9 et -`);
    }
    if (!Number.isInteger(minutes) || minutes < 1 || minutes > MAX_MINUTES) fail(400, `minutes : entier de 1 à ${MAX_MINUTES}`);
    if (typeof turnsOn !== 'boolean') fail(400, 'turnsOn : true ou false');
    if (turnsOn && !plug) fail(400, "turnsOn : seulement pour une prise");
    const target = { lamp: pick(lamp), room: room?.trim() ?? null, plug: pick(plug) };
    const devices = plug ? [findPlug(target)].filter(Boolean) : lampsOf(target);
    if (devices.length === 0) fail(404, plug ? 'Prise inconnue' : lamp ? 'Lampe inconnue' : 'Aucune lampe connue dans cette pièce');
    const online = devices.filter((known) => known.isOnline);
    if (online.length === 0) fail(409, 'Carte hors ligne');
    if (!turnsOn && !online.some(isOn)) fail(409, 'Déjà éteint');
    return { ...target, minutes, at: new Date(Date.now() + minutes * minuteMs) };
}

exports.load = async function () {
    const saved = await Minuterie.find().sort({ _id: 1 }).lean();
    minuteries.clear();
    // Avant le redémarrage, la carte l'a presque sûrement reçue : elle échange chaque seconde.
    saved.forEach((one) => keep(one, { isTold: true }));
    startsAt = Date.now() + Lumos.WAIT_CARDS_MS;
};

exports.findAll = () => [...minuteries.values()].map(toMinuterie);

// Ce qu'elles éteindront d'ici cet instant, dans aucun ordre : [{ at, lamp, room, plug, isLate }]. isLate : l'heure est passée, une carte ne répond pas.
// Sans celles qui ont trop de retard : elles n'éteindront plus rien.
exports.findUntil = (end) => [...minuteries.values()].filter(({ at }) => at.getTime() <= end && Date.now() < at.getTime() + LATE_MS).map((minuterie) => {
    const { at, lamp, room, plug } = minuterie;
    const devices = plug ? [findPlug(minuterie)].filter(Boolean) : lampsOf(minuterie);
    return { at: at.getTime(), lamp, room, plug, isLate: at < Date.now() && (devices.length === 0 || devices.some(({ isOnline }) => !isOnline)) };
});

// Ce que cette carte doit savoir pour arrêter ses prises sans l'API : [{ id, inMs }]. L'heure passée, l'API s'en charge seule : la carte
// a déjà coupé pendant son silence, et ne doit pas couper une prise que quelqu'un vient de rallumer.
exports.stopsOf = (card) => [...minuteries.values()].filter(({ plug, at }) => plug?.card === card && at.getTime() + CARD_MARGIN_MS > Date.now()).map((minuterie) => {
    minuterie.isTold = true;
    return { id: minuterie.plug.id, inMs: minuterie.at.getTime() + CARD_MARGIN_MS - Date.now() };
});

// En base d'abord : une minuterie acceptée tient à un redémarrage, et une prise ne s'allume pour un temps qu'une fois son arrêt retenu.
// how : qui l'allume, comme pour Prise.order().
exports.create = async function (source, how) {
    const saved = await Minuterie.create(read(source));
    const { plug } = saved;
    if (source.turnsOn) {
        try {
            Prise.order(plug.card, plug.id, { isActive: true }, how);
        } catch (err) {
            // La carte s'est tue entre-temps : rien ne s'allume, la minuterie d'avant reste.
            ended.add(String(saved._id));
            exports.flush();
            throw err;
        }
    }
    const isStarting = source.turnsOn || (plug && !findPlug(saved)?.isActive);
    return keep(saved, { orderedUntil: isStarting ? Date.now() + Prise.ORDER_LIFETIME_MS : 0 });
};

exports.remove = function (id) {
    end(minuteries.get(id) ?? fail(404, "Cette minuterie n'existe plus"));
};

// Trop tard, même si la carte répond : ne pas éteindre sous les yeux de quelqu'un, des heures après.
const isTooLateFor = ({ at }) => Date.now() >= at.getTime() + LATE_MS;
const howOf = ({ minutes }) => `Minuterie de ${minutes} min`;
function giveUp(minuterie, names) {
    Journal.note({ text: `Pas éteint : ${names}`, how: howOf(minuterie), problem: "Carte hors ligne ou serveur arrêté à l'heure dite" });
    end(minuterie);
}

function turnOff(minuterie, lamps) {
    const { done } = minuterie;
    const isTooLate = isTooLateFor(minuterie);
    // Chaque lampe une seule fois : rallumée ensuite, elle reste allumée.
    const ready = isTooLate ? [] : lamps.filter((lamp) => lamp.isOnline && !done.has(keyOf(lamp)));
    const lit = ready.filter(isOn);
    for (const lamp of lit) Lumos.order(lamp.card, lamp.id, { isActive: false });
    for (const lamp of ready) done.add(keyOf(lamp));
    if (lit.length > 0) Journal.note({ text: `Éteint : ${namesOf(lit)}`, how: howOf(minuterie) });

    const left = lamps.filter((lamp) => (isTooLate || !lamp.isOnline) && !done.has(keyOf(lamp)) && isOn(lamp));
    if (lamps.length > 0 && left.length === 0) return end(minuterie);
    if (isTooLate) giveUp(minuterie, namesOf(left) || exports.nameOf(minuterie));
}

// Une prise. Contrairement à une lampe, rien ne vaut avant d'être vu : un ordre peut se perdre avec sa carte, et un appareil tournerait des heures.
function followPlug(minuterie) {
    const plug = findPlug(minuterie);
    const wanted = plug?.wanted?.isActive;
    // Arrêtée, par la minuterie ou par quelqu'un : finie. Rallumée depuis, elle le reste. Mais une carte qui vient de prendre l'ordre d'allumer
    // et se tait n'a pas encore dit qu'elle tourne : ne la croire à l'arrêt que si elle le redit une fois l'ordre expiré.
    if (plug?.isOnline && !plug.isActive && wanted !== true && Prise.heardAt(plug) >= minuterie.orderedUntil) {
        // L'API n'y est pour rien : la carte a coupé seule, ou quelqu'un pendant son silence. Le redemander ne change que ce qu'en savent les règles :
        // celle qui la voulait en marche ne la relance pas.
        if (Date.now() >= minuterie.at.getTime() && minuterie.askedAt === 0) {
            Prise.order(plug.card, plug.id, { isActive: false });
            Journal.note({ text: `À l'arrêt : ${plug.name}`, how: `${howOf(minuterie)}, au retour de sa carte` });
        }
        return end(minuterie);
    }
    if (Date.now() < minuterie.at.getTime()) return;
    if (isTooLateFor(minuterie)) {
        // En marche malgré sa carte, qui coupe seule à l'heure : quelqu'un l'a rallumée depuis. Ou la carte s'est tue avant de connaître l'heure.
        if (plug?.isOnline || !minuterie.isTold) return giveUp(minuterie, exports.nameOf(minuterie));
        Journal.note({ text: `Arrêt pas vu : ${exports.nameOf(minuterie)}`, how: howOf(minuterie), problem: "Carte hors ligne : elle a dû couper seule à l'heure" });
        return end(minuterie);
    }
    if (!plug?.isOnline) return;
    // Redemandée par quelqu'un depuis l'arrêt : un autre ordre a pris la place du nôtre, qui sinon attendrait encore.
    if (wanted !== false && Date.now() < minuterie.askedAt + Prise.ORDER_LIFETIME_MS) return end(minuterie);
    // Un arrêt est déjà en route : voir si la carte suit. Sinon il expire, et repart d'ici, sans autre ligne au journal.
    if (wanted === false) return;
    Prise.order(plug.card, plug.id, { isActive: false });
    if (minuterie.askedAt === 0) Journal.note({ text: `Éteint : ${plug.name}`, how: howOf(minuterie) });
    minuterie.askedAt = Date.now();
}

// Appelé chaque seconde par server.js, comme les horaires.
exports.run = function () {
    if (ended.size > 0) exports.flush();
    const isEarly = Date.now() < startsAt;
    for (const minuterie of [...minuteries.values()]) {
        if (minuterie.plug) {
            // Dès qu'on l'entend : une règle relancerait sinon celle que sa carte vient de couper.
            if (!isEarly || findPlug(minuterie)?.isOnline) followPlug(minuterie);
            continue;
        }
        if (isEarly) continue;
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
