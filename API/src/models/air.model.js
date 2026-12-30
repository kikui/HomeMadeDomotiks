// Les règles d'air : une pièce trop chaude ou trop humide allume une prise (ventilateur, déshumidificateur), puis l'éteint une fois la mesure
// redescendue. En base et en mémoire (load), comme les règles de présence. Air.run() est appelé chaque seconde (horloge.js), et pas par les
// échanges des cartes : le capteur peut se taire alors que la prise, sur une autre carte, tourne toujours.
const mongoose = require('mongoose');
const fail = require('../helpers/fail');
const Capteur = require('./capteur.model');
const Journal = require('./journal.model');
const Lumos = require('./lumos.model');
const Pause = require('./pause.model');
const Prise = require('./prise.model');

const MAX_REGLES = 50;
// En minutes. Une mesure isolée n'allume ni n'éteint rien.
const HOLD_MINUTES = 1;
// Un capteur muet depuis plus longtemps : éteindre, plutôt que laisser tourner un appareil sans savoir.
const LOST_MINUTES = 10;

const DEGREES = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 1 });
// back : de combien la mesure doit repasser sous le seuil. Sans lui, l'appareil s'allumerait et s'éteindrait sans arrêt.
const MEASURES = {
    temperature: { min: 15, max: 40, back: 1, label: 'trop chaud', format: (value) => `${DEGREES.format(value)} °C` },
    humidity: { min: 30, max: 95, back: 5, label: 'trop humide', format: (value) => `${Math.round(value)} %` },
};

const targetSchema = new mongoose.Schema({
    card: { type: String, required: true },
    id: { type: String, required: true },
}, { _id: false, id: false });
const Regle = mongoose.model('reglesairs', new mongoose.Schema({
    sensor: { type: targetSchema, required: true },
    plug: { type: targetSchema, required: true },
    measure: { type: String, required: true },
    // Allumer au-dessus de cette valeur.
    above: { type: Number, required: true },
    isEnabled: { type: Boolean, required: true },
}));

// Ce que les règles retiennent (remembered), en un seul document : un redémarrage ne laisse pas tourner un appareil pour toujours.
const MEMORY_ID = 'maison';
const Memoire = mongoose.model('memoiresairs', new mongoose.Schema({
    _id: String,
    memory: { type: mongoose.Schema.Types.Mixed, required: true },
}, { versionKey: false }));

// id → règle
const regles = new Map();
// id de règle → { isCalling, since, knownAt } : la pièce passe la limite, depuis quand la mesure dit le contraire, dernière mesure lue.
const calls = new Map();
// « card/id » des prises allumées par une règle, à éteindre ensuite → l'id de cette règle. Une prise allumée à la main n'y est pas.
const lit = new Map();
// En cours d'extinction, par une règle ou au départ : l'ordre repart tant que la carte ne l'a pas suivi.
const leaving = new Set();
// Éteintes par quelqu'un : elles ne se rallument seules qu'à la prochaine fois que la pièce passe la limite.
const refused = new Set();
// Déjà éteintes depuis le départ : qui vient arroser les plantes peut rallumer.
const left = new Set();
// Vues vraiment allumées au dernier passage. Pas en base, exprès : après une coupure de courant, une prise revient éteinte sans que personne y ait touché.
const shining = new Set();

// Le mode absence, donné par run() : absence.model.js importe déjà regle.model.js, qui importe celui-ci.
let isAway = false;
let minuteMs = 60_000;
let savedText = null;
let saving = null;
let hasFailed = false;

const keyOf = ({ card, id }) => `${card}/${id}`;
const pick = ({ card, id }) => ({ card, id });
const toRegle = ({ _id, sensor, plug, measure, above, isEnabled }) =>
    ({ id: _id.toString(), sensor: pick(sensor), plug: pick(plug), measure, above, isEnabled });
const suits = ({ measure }, { kind }) => Prise.KINDS[kind].measures.includes(measure);

function readTarget(target, name) {
    if (!Lumos.isId(target?.card) || !Lumos.isId(target?.id)) fail(400, `${name}.card et ${name}.id : 1 à 32 caractères parmi a-z, 0-9 et -`);
    return pick(target);
}

// Ce que le client envoie, vérifié. Un capteur ou une prise absents en ce moment sont acceptés : carte débranchée.
function read(source) {
    const { measure, above, isEnabled = true } = source ?? {};
    const sensor = readTarget(source?.sensor, 'sensor');
    const plug = readTarget(source.plug, 'plug');
    if (typeof measure !== 'string' || !Object.hasOwn(MEASURES, measure)) fail(400, `measure : ${Object.keys(MEASURES).join(' ou ')}`);
    const { min, max } = MEASURES[measure];
    if (typeof above !== 'number' || !(above >= min && above <= max)) fail(400, `above : nombre de ${min} à ${max}`);
    if (typeof isEnabled !== 'boolean') fail(400, 'isEnabled : true ou false');
    const known = Prise.findAll().find((one) => keyOf(one) === keyOf(plug));
    if (known && !suits({ measure }, known)) fail(400, 'Un déshumidificateur réchauffe la pièce : il ne se lance que si elle est trop humide');
    return { sensor, plug, measure, above: Math.round(above * 10) / 10, isEnabled };
}

const byId = (id) => ({ _id: mongoose.isObjectIdOrHexString(id) ? id : null });
const found = (regle) => regle ?? fail(404, "Cette règle n'existe plus");
function keep(saved) {
    const regle = toRegle(saved);
    regles.set(regle.id, regle);
    return regle;
}

const remembered = () => ({
    calling: [...calls].filter(([, { isCalling }]) => isCalling).map(([id]) => id),
    lit: [...lit], leaving: [...leaving], refused: [...refused], left: [...left],
});
function recall(memory) {
    shining.clear();
    calls.clear();
    for (const id of memory?.calling ?? []) calls.set(id, { isCalling: true, since: null, knownAt: Date.now() });
    lit.clear();
    for (const [key, id] of memory?.lit ?? []) lit.set(key, id);
    for (const [name, known] of Object.entries({ leaving, refused, left })) {
        known.clear();
        for (const key of memory?.[name] ?? []) known.add(key);
    }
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
        if (!hasFailed) console.error("Ce que les règles d'air retiennent n'est pas encore en base :", err.message);
        hasFailed = true;
    }
}

// Enregistre ce qui a changé. Ne lève jamais d'erreur ; base arrêtée, le passage suivant réessaie.
exports.flush = () => saving ??= save().finally(() => { saving = null; });

exports.load = async function () {
    const [saved, known] = await Promise.all([Regle.find().sort({ _id: 1 }).lean(), Memoire.findById(MEMORY_ID).lean()]);
    regles.clear();
    saved.forEach(keep);
    recall(known?.memory);
};

// Pour la démo : la durée d'une minute.
exports.use = (options) => ({ minuteMs } = options);

// Pour remettre des réglages enregistrés (reglages.model.js) : tout y est vérifié avant de rien changer.
Object.assign(exports, { read, MAX: MAX_REGLES });

exports.findAll = () => [...regles.values()];

exports.create = async function (source) {
    const regle = read(source);
    if (regles.size >= MAX_REGLES) fail(409, `${MAX_REGLES} règles d'air au plus`);
    return keep(await Regle.create(regle));
};

exports.replace = async function (id, source) {
    const regle = keep(found(await Regle.findOneAndReplace(byId(id), read(source), { returnDocument: 'after' }).lean()));
    // Changée, elle repart de ce que dit la pièce : un seuil relevé éteint tout de suite, un seuil gardé ne coupe rien.
    if (!(valueOf(regle) > regle.above)) calls.delete(regle.id);
    return regle;
};

exports.remove = async function (id) {
    found(await Regle.findOneAndDelete(byId(id)).lean());
    regles.delete(id);
};

// Les pièces de chaque règle active, celle du capteur et celle de la prise : mettre l'une en pause la tait (regle.model.js).
exports.findRooms = function () {
    const plugs = new Map(Prise.findAll().map((plug) => [keyOf(plug), plug]));
    return exports.findAll().filter(({ isEnabled }) => isEnabled)
        .map((regle) => ({ id: regle.id, rooms: [Capteur.findRoom(regle.sensor), plugs.get(keyOf(regle.plug))?.room].filter(Boolean) }));
};

// undefined : pas de mesure en ce moment.
function valueOf({ sensor, measure }) {
    const known = Capteur.findAll().find((one) => keyOf(one) === keyOf(sensor));
    return known?.isOnline ? known.measures[measure] ?? undefined : undefined;
}

// La pièce passe-t-elle la limite ? Tenu à jour même en pause ou en absence, pour reprendre juste après.
function listen(regle) {
    const now = Date.now();
    const call = calls.get(regle.id) ?? { isCalling: false, since: null, knownAt: now };
    calls.set(regle.id, call);
    const value = valueOf(regle);
    if (value === undefined) {
        call.since = null;
        if (now - call.knownAt >= LOST_MINUTES * minuteMs) call.isCalling = false;
        return;
    }
    call.knownAt = now;
    const { above, measure } = regle;
    const hasChanged = call.isCalling ? value <= above - MEASURES[measure].back : value > above;
    if (!hasChanged) {
        call.since = null;
        return;
    }
    call.since ??= now;
    if (now - call.since < HOLD_MINUTES * minuteMs) return;
    Object.assign(call, { isCalling: !call.isCalling, since: null });
}

function whyOff(regle, key) {
    if (!regle?.isEnabled || keyOf(regle.plug) !== key) return 'Règle arrêtée';
    return `Règle : ${valueOf(regle) === undefined ? 'plus aucune mesure' : `plus ${MEASURES[regle.measure].label}`} (${Capteur.roomOf(regle.sensor)})`;
}

function turnOff(plug, how) {
    leaving.add(keyOf(plug));
    Prise.order(plug.card, plug.id, { isActive: false });
    Journal.note({ text: `Éteint : ${plug.name}`, how });
}

// Ce que les gens ont fait de cette prise depuis le dernier passage.
function noticeGestures(plug, key) {
    const wanted = plug.wanted?.isActive;
    const isOn = wanted ?? plug.isActive;
    if (leaving.has(key)) {
        // Rallumée par quelqu'un avant de s'être éteinte : elle est à lui.
        if (wanted === true || (!plug.isActive && wanted === undefined)) {
            leaving.delete(key);
            lit.delete(key);
            if (isAway) left.add(key);
        }
    } else if (!isOn && (shining.has(key) || wanted === false)) {
        lit.delete(key);
        refused.add(key);
    } else if (isOn) {
        refused.delete(key);
    }
    if (plug.isActive && isOn) shining.add(key);
    else shining.delete(key);
}

function settle(plug) {
    const key = keyOf(plug);
    if (!plug.isOnline) {
        // Revenue éteinte d'une coupure de courant : personne ne l'a voulu.
        shining.delete(key);
        return;
    }
    noticeGestures(plug, key);
    if (leaving.has(key)) {
        if (plug.wanted === null) Prise.order(plug.card, plug.id, { isActive: false });
        return;
    }
    const isOn = plug.wanted?.isActive ?? plug.isActive;
    if (isAway) {
        refused.delete(key);
        if (left.has(key)) return;
        if (isOn) return turnOff(plug, 'Au départ');
        lit.delete(key);
        left.add(key);
        return;
    }
    left.delete(key);
    const mine = [...regles.values()].filter((regle) => regle.isEnabled && keyOf(regle.plug) === key && suits(regle, plug));
    const caller = mine.find(({ id }) => calls.get(id)?.isCalling);
    if (!caller) refused.delete(key);
    if ([plug.room, ...mine.map(({ sensor }) => Capteur.findRoom(sensor))].some((room) => room && Pause.isPaused(room))) return;
    if (!caller) {
        if (lit.has(key)) turnOff(plug, whyOff(regles.get(lit.get(key)), key));
        return;
    }
    if (lit.has(key)) lit.set(key, caller.id);
    // Déjà allumée : elle n'est pas à la règle, qui ne l'éteindra pas.
    if (isOn || refused.has(key)) return;
    Prise.order(plug.card, plug.id, { isActive: true });
    // Un ordre perdu repart, sans autre ligne au journal.
    if (lit.has(key)) return;
    lit.set(key, caller.id);
    const { label, format } = MEASURES[caller.measure];
    const value = valueOf(caller);
    Journal.note({
        text: `Allumé : ${plug.name}`,
        how: `Règle : ${label} (${Capteur.roomOf(caller.sensor)}${value === undefined ? '' : `, ${format(value)}`})`,
    });
}

exports.run = function (away) {
    isAway = away;
    for (const id of calls.keys()) if (!regles.get(id)?.isEnabled) calls.delete(id);
    for (const regle of regles.values()) if (regle.isEnabled) listen(regle);
    Prise.findAll().forEach(settle);
    return exports.flush();
};

exports.clear = async function () {
    regles.clear();
    recall(null);
    minuteMs = 60_000;
    isAway = false;
    await saving;
    await Promise.all([Regle.deleteMany({}), Memoire.deleteMany({})]);
};
