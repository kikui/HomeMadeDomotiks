// Les règles automatiques : quelqu'un entre dans une pièce, une lampe (ou toutes celles d'une pièce) s'allume ; la pièce reste
// vide, elle s'éteint.
// En base, et toutes en mémoire (load) : elles servent à chaque échange avec une carte, base arrêtée comprise.
const mongoose = require('mongoose');
const fail = require('../helpers/fail');
const Soleil = require('../helpers/soleil');
const Air = require('./air.model');
const Capteur = require('./capteur.model');
const Journal = require('./journal.model');
const Lumos = require('./lumos.model');
const Pause = require('./pause.model');

const MINUTE_MS = 60_000;
const MAX_REGLES = 50;
const MAX_OFF_MINUTES = 240;
// Un capteur muet depuis plus longtemps ne dit plus si quelqu'un vient d'entrer ou était déjà là.
const LOST_AFTER_MS = MINUTE_MS;
// Une règle qui n'éteint jamais ne dit pas au bout de combien de minutes sa pièce compte comme vide.
const EMPTY_AFTER_MINUTES = 5;

const targetSchema = new mongoose.Schema({
    card: { type: String, required: true },
    id: { type: String, required: true },
}, { _id: false, id: false });

const Regle = mongoose.model('regles', new mongoose.Schema({
    sensor: { type: targetSchema, required: true },
    // Ce qu'elle allume : une lampe, ou toutes celles d'une pièce (nommée comme les cartes la nomment). L'autre est null.
    lamp: { type: targetSchema, default: null },
    room: { type: String, default: null },
    // Réglages donnés en allumant (Lumos.readSettings), à celles qui les ont ; null : la lampe garde le sien.
    brightness: { type: Number, default: null },
    color: { type: String, default: null },
    // Minutes sans personne avant d'éteindre ; null : ne jamais éteindre.
    offAfterMinutes: { type: Number, default: null },
    // « HH:MM », heure de la maison, ou « sunset+15 » (helpers/soleil.js) ; null tous les deux : à toute heure.
    from: { type: String, default: null },
    to: { type: String, default: null },
    isEnabled: { type: Boolean, required: true },
}));

// Ce que les règles retiennent des lampes et des pièces (remembered), en un seul document, pour qu'un redémarrage n'y change rien.
const MEMORY_ID = 'maison';
const Memoire = mongoose.model('memoires', new mongoose.Schema({
    _id: String,
    memory: { type: mongoose.Schema.Types.Mixed, required: true },
}, { versionKey: false }));

// id → règle
const regles = new Map();
// « card/id » d'un capteur → { isPresent, seenAt, presentAt } ; seenAt à 0 : relu en base, pas encore entendu depuis le démarrage.
const rooms = new Map();
// « card/id » des lampes allumées par une règle, à éteindre ensuite. Une lampe allumée à la main n'y est pas.
const lit = new Set();
// Parmi elles, celles dont l'extinction est au journal : l'ordre repart tant que la carte ne l'a pas suivi.
const leaving = new Set();
// « card/id » des lampes vues vraiment allumées au dernier échange, puis de celles éteintes par quelqu'un, pas par une règle :
// interrupteur, page, voix ou ambiance. Elles attendent que la pièce soit restée vide pour se rallumer seules.
const shining = new Set();
const refused = new Set();
// « card/id » → réglage → { given, before } : ce qu'une règle a changé en allumant. Rendu une fois la lampe éteinte, sinon la
// lumière douce de la nuit resterait celle du jour.
const borrowed = new Map();
// pièce (Lumos.roomKey) → 0 tant que ses règles sont en pause, puis l'heure de la fin : elle compte comme vide à partir de là. Sinon, tout
// s'éteindrait d'un coup sur des gens immobiles devant un film. Par pièce et pas par lampe : la carte d'une lampe peut se taire pendant toute la pause.
const resumed = new Map();
// « card/id » d'une lampe de lit → les règles changées ou retirées depuis par des réglages remis : s'il n'en reste aucune pour elle, elles
// l'éteignent encore, une dernière fois. Sinon elle brillerait pour toujours.
const owed = new Map();

// Le démarrage de l'API : un capteur pas encore entendu compte comme quitté à cet instant, jamais avant.
let startedAt = 0;
// Ce qui est déjà en base, en texte, et l'enregistrement en cours.
let savedText = null;
let saving = null;
let hasFailed = false;

const keyOf = ({ card, id }) => `${card}/${id}`;
const pick = ({ card, id }) => ({ card, id });
// Une règle enregistrée avant les pièces n'a pas de room ; avant les réglages, ni brightness ni color.
const toRegle = ({ _id, sensor, lamp, room = null, brightness = null, color = null, offAfterMinutes, from, to, isEnabled }) =>
    ({ id: _id.toString(), sensor: pick(sensor), lamp: lamp && pick(lamp), room, brightness, color, offAfterMinutes, from, to, isEnabled });

function readTarget(target, name) {
    if (!Lumos.isId(target?.card) || !Lumos.isId(target?.id)) {
        fail(400, `${name}.card et ${name}.id : 1 à 32 caractères parmi a-z, 0-9 et -`);
    }
    return pick(target);
}

// Ce que le client envoie, vérifié. Un capteur ou une lampe absents en ce moment sont acceptés : carte débranchée.
function read(source) {
    const { room = null, offAfterMinutes = null, from = null, to = null, isEnabled = true } = source ?? {};
    const sensor = readTarget(source?.sensor, 'sensor');
    if (room !== null && !Lumos.isRoom(room)) fail(400, 'room : 1 à 40 caractères, ou null');
    if (room !== null && (source.lamp ?? null) !== null) fail(400, 'lamp ou room : une lampe ou une pièce, pas les deux');
    const lamp = room === null ? readTarget(source.lamp, 'lamp') : null;
    // Pas de refus pour une lampe sans ce réglage : elle peut être débranchée, ou n'être qu'une de la pièce.
    const { brightness = null, color = null } = Lumos.readSettings({ brightness: source.brightness ?? undefined, color: source.color ?? undefined });
    if (offAfterMinutes !== null && !(Number.isInteger(offAfterMinutes) && offAfterMinutes >= 1 && offAfterMinutes <= MAX_OFF_MINUTES)) {
        fail(400, `offAfterMinutes : entier de 1 à ${MAX_OFF_MINUTES}, ou null`);
    }
    if (from !== null || to !== null) {
        if (![from, to].every(Soleil.isMoment)) fail(400, 'Heures : début et fin, HH:MM, ou sunrise ou sunset, à 180 minutes près (sunset+15)');
        if (from === to) fail(400, 'Heures : le début et la fin doivent être différents');
    }
    if (typeof isEnabled !== 'boolean') fail(400, 'isEnabled : true ou false');
    // Éteinte, elle s'enregistre quand même : c'est ainsi qu'on l'arrête.
    if (isEnabled) Soleil.requirePosition(from, to);
    return { sensor, lamp, room: room?.trim() ?? null, brightness, color, offAfterMinutes, from, to, isEnabled };
}

const byId = (id) => ({ _id: mongoose.isObjectIdOrHexString(id) ? id : null });
const found = (regle) => regle ?? fail(404, "Cette règle n'existe plus");
function keep(saved) {
    const regle = toRegle(saved);
    regles.set(regle.id, regle);
    return regle;
}

// Une pièce occupée n'y est pas : l'heure de la dernière présence change chaque seconde. Ni shining : une carte redémarrée en même
// temps que l'API (coupure de courant) revient éteinte, sans que personne y ait touché.
const remembered = () => ({
    lit: [...lit],
    leaving: [...leaving],
    refused: [...refused],
    borrowed: [...borrowed],
    resumed: [...resumed],
    owed: [...owed],
    empty: [...rooms].filter(([, { isPresent }]) => !isPresent).map(([key, { presentAt }]) => [key, presentAt]),
});

function recall(memory) {
    shining.clear();
    for (const [name, known] of Object.entries({ lit, leaving, refused })) {
        known.clear();
        for (const key of memory?.[name] ?? []) known.add(key);
    }
    borrowed.clear();
    for (const [key, settings] of memory?.borrowed ?? []) borrowed.set(key, settings);
    resumed.clear();
    for (const [room, endedAt] of memory?.resumed ?? []) resumed.set(room, endedAt);
    owed.clear();
    for (const [key, mine] of memory?.owed ?? []) owed.set(key, mine);
    rooms.clear();
    for (const [key, presentAt] of memory?.empty ?? []) rooms.set(key, { isPresent: false, seenAt: 0, presentAt });
    savedText = JSON.stringify(remembered());
}

async function save() {
    if (mongoose.connection.readyState !== mongoose.ConnectionStates.connected) return;
    try {
        for (let text; (text = JSON.stringify(remembered())) !== savedText; savedText = text) {
            await Memoire.replaceOne({ _id: MEMORY_ID }, { memory: JSON.parse(text) }, { upsert: true });
        }
        hasFailed = false;
    } catch (err) {
        // Une seule fois au journal du serveur, pas à chaque essai.
        if (!hasFailed) console.error('Ce que les règles retiennent n\'est pas encore en base :', err.message);
        hasFailed = true;
    }
}

// Enregistre ce qui a changé. Ne lève jamais d'erreur et ne retarde pas les lampes ; base arrêtée, l'échange suivant réessaie.
exports.flush = () => saving ??= save().finally(() => { saving = null; });

exports.load = async function () {
    const [saved, known] = await Promise.all([Regle.find().sort({ _id: 1 }).lean(), Memoire.findById(MEMORY_ID).lean()]);
    regles.clear();
    saved.forEach(keep);
    recall(known?.memory);
    startedAt = Date.now();
};

// Pour remettre des réglages enregistrés (reglages.model.js) : tout y est vérifié avant de rien changer.
Object.assign(exports, { read, MAX: MAX_REGLES });

exports.findAll = () => [...regles.values()];

exports.create = async function (source) {
    const regle = read(source);
    if (regles.size >= MAX_REGLES) fail(409, `${MAX_REGLES} règles au plus`);
    return keep(await Regle.create(regle));
};

// Une règle que des réglages remis changent ou retirent. Elle a pu allumer ces lampes, et personne ne l'a regardée partir : si plus aucune autre
// ne les sert, elle les éteint encore. Carte pas revenue depuis le démarrage : sa pièce se saura plus tard (turnOff).
function owe(regle) {
    if (!regle?.isEnabled) return;
    const lamps = knownLamps();
    for (const key of lit) {
        const lamp = lamps.get(key);
        if (lamp ? !serves(regle, lamp) : regle.lamp && keyOf(regle.lamp) !== key) continue;
        owed.set(key, [...(owed.get(key) ?? []).filter(({ id }) => id !== regle.id), regle]);
    }
    exports.flush();
}

exports.replace = async function (id, source, { isRestored = false } = {}) {
    const regle = read(source);
    const saved = found(await Regle.findOneAndReplace(byId(id), regle, { returnDocument: 'after' }).lean());
    if (isRestored) owe(regles.get(id));
    return keep(saved);
};

exports.remove = async function (id, { isRestored = false } = {}) {
    found(await Regle.findOneAndDelete(byId(id)).lean());
    if (isRestored) owe(regles.get(id));
    regles.delete(id);
};

// Note qui est où, d'après les capteurs rendus par Capteur.read(). Rend les pièces où quelqu'un vient d'entrer
// (« card/id » du capteur → depuis combien de ms elle était vide) : personne juste avant, à coup sûr. Au démarrage de l'API, un dormeur ne doit pas voir sa lampe s'allumer.
exports.notice = function (card, sensors) {
    const now = Date.now();
    const arrivals = new Map();
    for (const { id, measures: { presence } } of sensors) {
        if (typeof presence !== 'boolean') continue;
        const key = keyOf({ card, id });
        const before = rooms.get(key);
        if (presence && before && !before.isPresent && now - before.seenAt < LOST_AFTER_MS) arrivals.set(key, now - before.presentAt);
        rooms.set(key, { isPresent: presence, seenAt: now, presentAt: presence ? now : before?.presentAt ?? now });
    }
    return arrivals;
};

const isOn = (lamp) => lamp.wanted?.isActive ?? lamp.isActive;

const serves = (regle, lamp) => (regle.room === null ? keyOf(regle.lamp) === keyOf(lamp) : Lumos.isInRoom(lamp, regle.room));
const namesOf = (lamps) => lamps.map(({ name }) => name).join(', ');

// Les lampes d'une règle. La sienne peut n'avoir jamais été annoncée : elle compte comme hors ligne.
function lampsOf(regle, lamps) {
    if (regle.room !== null) return [...lamps.values()].filter((lamp) => serves(regle, lamp));
    return [lamps.get(keyOf(regle.lamp)) ?? { ...regle.lamp, name: Lumos.nameOf(regle.lamp), isOnline: false }];
}

// Les pièces d'une règle : celle où l'on entre, et celle de ce qu'elle allume. En pause l'une ou l'autre, la règle se tait.
const roomsOf = (regle, lamps) => [Capteur.findRoom(regle.sensor), regle.room ?? lamps.get(keyOf(regle.lamp))?.room].filter(Boolean);
const isPaused = (regle, lamps) => roomsOf(regle, lamps).some(Pause.isPaused);
// Après un redémarrage, un capteur pas encore revenu ne dit pas sa pièce : c'est peut-être celle en pause, ne rien éteindre.
const mayBePaused = (regle, lamps) =>
    isPaused(regle, lamps) || (Capteur.findRoom(regle.sensor) === undefined && Pause.findAll().length > 0);

// Appelé aussi chaque seconde (horloge.js) : une pause peut commencer et finir sans qu'aucune carte ne parle, ou pendant une absence.
exports.followPauses = function () {
    const now = Date.now();
    for (const { room } of Pause.findAll()) resumed.set(Lumos.roomKey(room), 0);
    for (const [room, endedAt] of resumed) {
        if (endedAt === 0 && !Pause.isPaused(room)) resumed.set(room, now);
        // Plus aucune règle n'attend si longtemps.
        else if (endedAt !== 0 && now - endedAt > MAX_OFF_MINUTES * MINUTE_MS) resumed.delete(room);
    }
};

// La fin de la dernière pause d'une règle, ou 0. Un capteur pas entendu depuis le démarrage ne dit pas sa pièce : c'était peut-être celle en pause.
function resumedAt(regle, lamps) {
    const rooms = Capteur.findRoom(regle.sensor) === undefined ? [...resumed.keys()] : roomsOf(regle, lamps).map(Lumos.roomKey);
    return Math.max(0, ...rooms.map((room) => resumed.get(room) ?? 0));
}

const knownLamps = () => new Map(Lumos.findAll().map((lamp) => [keyOf(lamp), lamp]));

// Les pièces à mettre en pause, avec leurs règles actives (celles d'air.model.js comprises), et celles qui le sont déjà (minutesLeft, sinon null).
exports.findRooms = function () {
    const lamps = knownLamps();
    const found = new Map(Pause.findAll().map((pause) => [Lumos.roomKey(pause.room), { ...pause, regles: [] }]));
    const mine = exports.findAll().filter(({ isEnabled }) => isEnabled).map((regle) => ({ id: regle.id, rooms: roomsOf(regle, lamps) }));
    for (const { id, rooms: names } of [...mine, ...Air.findRooms()]) {
        for (const room of names) {
            const key = Lumos.roomKey(room);
            if (!found.has(key)) found.set(key, { room, minutesLeft: null, regles: [] });
            const { regles: ids } = found.get(key);
            if (!ids.includes(id)) ids.push(id);
        }
    }
    return [...found.values()].sort((a, b) => a.room.localeCompare(b.room, 'fr'));
};

// minutes : null pour reprendre tout de suite. by : comment et par qui, pour le journal.
exports.setPause = async function (source, by) {
    const { room, minutes } = source ?? {};
    if (!Lumos.isRoom(room)) fail(400, 'room : 1 à 40 caractères');
    if (minutes === null) return Pause.stop(room, by);
    if (!Number.isInteger(minutes) || minutes < 1 || minutes > Pause.MAX_MINUTES) fail(400, `minutes : entier de 1 à ${Pause.MAX_MINUTES}, ou null`);
    const known = exports.findRooms().find((one) => Lumos.roomKey(one.room) === Lumos.roomKey(room));
    if (!known) fail(404, 'Aucune règle active dans cette pièce');
    await Pause.start(known.room, minutes, by);
};

// À lire avant turnOff, qui oublie ce que les règles viennent d'éteindre.
function noticeRefusals(lamps) {
    for (const [key, lamp] of lamps) {
        if (!lamp.isOnline) continue;
        if (isOn(lamp)) {
            refused.delete(key);
            // Un ordre d'allumer jamais suivi ne doit pas passer pour une lampe éteinte à la main.
            if (lamp.isActive) shining.add(key);
        } else if (shining.delete(key) && !leaving.has(key)) {
            refused.add(key);
        }
    }
}

// Ce que la règle règle sur cette lampe.
const settingsOf = ({ brightness, color }, lamp) => Object.fromEntries(
    Object.entries({ brightness, color }).filter(([name, value]) => value !== null && (lamp[name] ?? null) !== null));

const nameWithLevel = (regle, lamp) => {
    const { brightness } = settingsOf(regle, lamp);
    return lamp.name + (brightness === undefined ? '' : ` (${brightness} %)`);
};

function light(lamp, settings) {
    const now = { ...lamp, ...lamp.wanted };
    const kept = borrowed.get(keyOf(lamp)) ?? {};
    for (const [name, given] of Object.entries(settings)) {
        // Pas encore rendu depuis la dernière fois : « avant » reste celui d'alors.
        const before = kept[name]?.before ?? now[name];
        kept[name] = { given, before };
    }
    if (Object.keys(kept).length > 0) borrowed.set(keyOf(lamp), kept);
    Lumos.order(lamp.card, lamp.id, { isActive: true, ...settings });
}

// Une fois la lampe vraiment éteinte, par n'importe qui : plus tôt, elle brillerait un instant avant de s'éteindre. Redemandé tant
// que la carte n'a pas suivi ; un réglage changé entre-temps par quelqu'un n'est pas touché.
function giveBack(lamps) {
    for (const [key, settings] of borrowed) {
        const lamp = lamps.get(key);
        if (!lamp?.isOnline || lamp.isActive || lamp.wanted?.isActive) continue;
        const left = Object.entries(settings).filter(([name, { given, before }]) => given !== before && lamp[name] === given);
        if (left.length === 0) borrowed.delete(key);
        else Lumos.order(lamp.card, lamp.id, Object.fromEntries(left.map(([name, { before }]) => [name, before])));
    }
}

// Deux règles pour la même arrivée et la même lampe : la plus précise la règle. Des heures d'abord (« la nuit, doucement »), puis une
// lampe plutôt que sa pièce ; à égalité, la plus ancienne.
const precision = ({ from, room }) => (from === null ? 0 : 2) + (room === null ? 1 : 0);
const byPrecision = () => [...regles.values()].sort((a, b) => precision(b) - precision(a));

function lightUp(arrivals, lamps) {
    if (arrivals.size === 0) return;
    // Lampes déjà réglées à ce tour, par cette règle ou une autre.
    const lighted = new Set();
    for (const regle of byPrecision()) {
        const { sensor, room, offAfterMinutes, isEnabled, from, to } = regle;
        if (!isEnabled || !arrivals.has(keyOf(sensor)) || isPaused(regle, lamps) || (from !== null && !Soleil.isBetween(from, to))) continue;
        const targets = lampsOf(regle, lamps);
        // Un capteur perd souvent quelqu'un d'immobile : le revoir n'est pas une arrivée pour une lampe qu'il vient d'éteindre.
        const wasEmpty = arrivals.get(keyOf(sensor)) >= (offAfterMinutes ?? EMPTY_AFTER_MINUTES) * MINUTE_MS;
        // Déjà allumée : elle n'est pas à la règle, qui ne l'éteindra pas.
        const dark = targets.filter((lamp) => !lighted.has(keyOf(lamp)) && !isOn(lamp) && (wasEmpty || !refused.has(keyOf(lamp))));
        for (const lamp of dark) {
            lighted.add(keyOf(lamp));
            if (lamp.isOnline) light(lamp, settingsOf(regle, lamp));
        }
        for (const lamp of targets) {
            const key = keyOf(lamp);
            if (!lamp.isOnline || !lighted.has(key)) continue;
            leaving.delete(key);
            if (offAfterMinutes !== null) lit.add(key);
        }

        const how = `Règle : quelqu'un est entré (${Capteur.roomOf(sensor)})`;
        const [on, lost] = [dark.filter((lamp) => lamp.isOnline), dark.filter((lamp) => !lamp.isOnline)];
        if (on.length > 0) Journal.note({ text: `Allumé : ${on.map((lamp) => nameWithLevel(regle, lamp)).join(', ')}`, how });
        if (lost.length > 0) {
            Journal.note({ text: `Pas allumé : ${namesOf(lost)}`, how, problem: `${lost.length > 1 ? 'Leur' : 'Sa'} carte est hors ligne` });
        }
        if (targets.length === 0) Journal.note({ text: `Pas allumé : ${room}`, how, problem: 'Aucune lampe connue dans cette pièce' });
    }
}

// Une lampe servie par plusieurs pièces attend que toutes soient vides.
function turnOff(lamps) {
    // Pièces vides → lampes éteintes : une seule ligne au journal pour toute une pièce.
    const left = new Map();
    for (const key of lit) {
        const lamp = lamps.get(key);
        if (!lamp?.isOnline) continue;
        const current = [...regles.values()].filter((regle) => regle.isEnabled && serves(regle, lamp));
        const mine = current.length > 0 ? current : (owed.get(key) ?? []).filter((regle) => serves(regle, lamp));
        // Éteinte à la main, ou plus aucune règle pour elle : ne plus s'en occuper.
        if ((!lamp.isActive && !lamp.wanted?.isActive) || !mine.some((regle) => regle.offAfterMinutes !== null)) {
            lit.delete(key);
            leaving.delete(key);
            owed.delete(key);
            continue;
        }
        // Une autre règle, hors de la pause, peut encore l'éteindre.
        if (!mine.some((regle) => regle.offAfterMinutes !== null && !mayBePaused(regle, lamps))) continue;
        const isOver = mine.every((regle) => {
            const { sensor, offAfterMinutes } = regle;
            const room = rooms.get(keyOf(sensor));
            // Pas encore entendu : sa carte revient peut-être après celle de la lampe, et quelqu'un peut être entré entre-temps.
            const leftAt = Math.max(room?.seenAt ? room.presentAt : startedAt, resumedAt(regle, lamps));
            return !room?.isPresent && Date.now() >= leftAt + (offAfterMinutes ?? 0) * MINUTE_MS;
        });
        if (!isOver || !isOn(lamp)) continue;
        Lumos.order(lamp.card, lamp.id, { isActive: false });
        if (leaving.has(key)) continue;
        leaving.add(key);
        const empty = [...new Set(mine.map(({ sensor }) => Capteur.roomOf(sensor)))].join(', ');
        left.set(empty, [...left.get(empty) ?? [], lamp]);
    }
    for (const [empty, off] of left) Journal.note({ text: `Éteint : ${namesOf(off)}`, how: `Règle : plus personne (${empty})` });
}

// À chaque échange avec une carte, donc environ chaque seconde. arrivals : rendu par notice().
exports.run = function (arrivals) {
    const lamps = knownLamps();
    exports.followPauses();
    noticeRefusals(lamps);
    turnOff(lamps);
    giveBack(lamps);
    lightUp(arrivals, lamps);
    exports.flush();
};

// Pendant une absence, plus aucune lampe n'appartient aux règles ; au retour, elles rallument tout. Les réglages (borrowed)
// seront rendus au retour.
exports.leave = () => {
    for (const known of [lit, leaving, shining, refused, owed]) known.clear();
    exports.flush();
};

// Une lampe allumée par la présence simulée, au retour : la règle qui la sert l'éteindra comme si elle l'avait allumée, une fois la
// pièce vide. Rend false si aucune ne le fera.
exports.adopt = function (lamp) {
    const isMine = [...regles.values()].some((regle) => regle.isEnabled && regle.offAfterMinutes !== null && serves(regle, lamp));
    if (isMine) {
        lit.add(keyOf(lamp));
        exports.flush();
    }
    return isMine;
};

exports.clear = async function () {
    regles.clear();
    recall(null);
    startedAt = 0;
    await saving;
    await Promise.all([Regle.deleteMany({}), Memoire.deleteMany({})]);
};
