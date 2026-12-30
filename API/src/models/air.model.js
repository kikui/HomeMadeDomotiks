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
// Un silence plus long que cela est en base : un redémarrage ne fait pas repartir les dix minutes. Après lui, autant pour laisser revenir la carte.
const QUIET_MINUTES = 1;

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
// id de règle → { isCalling, since, knownAt, silentSince } : la pièce passe la limite, depuis quand la mesure dit le contraire, dernière mesure lue,
// et la même une fois le capteur muet depuis plus d'une minute (null sinon).
const calls = new Map();
// « card/id » des prises allumées par une règle, à éteindre ensuite → l'id de cette règle. Une prise allumée à la main n'y est pas.
const lit = new Map();
// En cours d'extinction, par une règle ou au départ : l'ordre repart tant que la carte ne l'a pas suivi.
const leaving = new Set();
// Éteintes par quelqu'un : elles ne se rallument seules qu'à la prochaine fois que la pièce passe la limite.
const refused = new Set();
// Déjà éteintes depuis le départ : qui vient arroser les plantes peut rallumer.
const left = new Set();
// « card/id » du capteur de chaque règle → sa pièce : après un redémarrage, un capteur pas encore entendu ne ferait pas oublier la pause de la sienne.
const rooms = new Map();
// Vues vraiment allumées au dernier passage. Pas en base, exprès : après une coupure de courant, une prise revient éteinte sans que personne y ait touché.
const shining = new Set();
// « card/id » des prises qui tournent → { since, how, from } : depuis quand (null : elle tournait déjà quand l'API l'a découverte), et 'hand' ou 'voice'
// pour celles qui ne sont pas à une règle. from : l'instant d'où compter pour dire qu'elle est oubliée (oubli.model.js), jamais null : celui de sa
// découverte, ou celui où quelqu'un l'a reprise à une règle. En base : la page le dit encore après un redémarrage.
const running = new Map();
// Vues éteintes au dernier passage : celles dont on verra l'allumage.
const resting = new Set();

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
    silent: [...calls].filter(([, { isCalling, silentSince }]) => isCalling && silentSince).map(([id, { silentSince }]) => [id, silentSince]),
    lit: [...lit], leaving: [...leaving], refused: [...refused], left: [...left], rooms: [...rooms], running: [...running],
});
function recall(memory) {
    shining.clear();
    calls.clear();
    const now = Date.now();
    const silent = new Map(memory?.silent);
    for (const id of memory?.calling ?? []) {
        const silentSince = silent.get(id) ?? null;
        calls.set(id, { isCalling: true, since: null, knownAt: Math.max(silentSince ?? now, now - (LOST_MINUTES - QUIET_MINUTES) * minuteMs), silentSince });
    }
    rooms.clear();
    for (const [key, room] of memory?.rooms ?? []) rooms.set(key, room);
    resting.clear();
    running.clear();
    for (const [key, start] of memory?.running ?? []) running.set(key, start);
    lit.clear();
    for (const [key, id] of memory?.lit ?? []) lit.set(key, id);
    for (const [name, known] of Object.entries({ leaving, refused, left })) {
        known.clear();
        for (const key of memory?.[name] ?? []) known.add(key);
    }
    savedText = JSON.stringify(remembered());
    // En base depuis une version qui ne notait pas from.
    for (const start of running.values()) start.from ??= start.since ?? now;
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
    const call = calls.get(regle.id) ?? { isCalling: false, since: null, knownAt: now, silentSince: null };
    calls.set(regle.id, call);
    const value = valueOf(regle);
    if (value === undefined) {
        call.since = null;
        if (now - call.knownAt >= QUIET_MINUTES * minuteMs) call.silentSince ??= call.knownAt;
        if (now - call.knownAt >= LOST_MINUTES * minuteMs) call.isCalling = false;
        return;
    }
    Object.assign(call, { knownAt: now, silentSince: null });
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

// La règle demande sa prise.
const isCalling = ({ id }) => calls.get(id)?.isCalling === true;
// Et la dernière mesure le dit encore : pour allumer, ni un souvenir d'avant une panne, ni une pièce déjà redescendue ne suffisent.
const isHeard = (regle) => isCalling(regle) && calls.get(regle.id).since === null && valueOf(regle) !== undefined;

const isPaused = (plug, mine) => [plug.room, ...mine.map(({ sensor }) => Capteur.findRoom(sensor) ?? rooms.get(keyOf(sensor)))].some((room) => room && Pause.isPaused(room));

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
            if (running.has(key)) running.get(key).from = Date.now();
            if (isAway) left.add(key);
        }
    } else if (!isOn && (shining.has(key) || wanted === false)) {
        refused.add(key);
    } else if (isOn) {
        refused.delete(key);
    }
    // Seulement une fois vraiment éteinte : l'ordre peut se perdre, et la règle doit rester là pour l'éteindre.
    if (refused.has(key) && !plug.isActive) lit.delete(key);
    if (plug.isActive) shining.add(key);
    else shining.delete(key);
}

function noticeRunning(plug, key) {
    if (!plug.isActive) {
        running.delete(key);
        resting.add(key);
        return;
    }
    if (!running.has(key)) running.set(key, { since: resting.has(key) ? Date.now() : null, how: Prise.howOf(plug) ?? 'hand', from: Date.now() });
    resting.delete(key);
}

const rulesOf = (plug) => [...regles.values()].filter((regle) => regle.isEnabled && keyOf(regle.plug) === keyOf(plug) && suits(regle, plug));

// La prise, et pourquoi elle tourne (running) ; null à l'arrêt, carte muette, ou pas encore vue par run().
exports.explain = function (plug) {
    const key = keyOf(plug);
    const start = running.get(key);
    if (!start || !plug.isActive || !plug.isOnline) return { ...plug, running: null };
    const minutes = start.since === null ? null : Math.max(0, Math.floor((Date.now() - start.since) / minuteMs));
    if (!lit.has(key)) return { ...plug, running: { by: start.how, measure: null, room: null, isPaused: false, minutes } };
    const regle = regles.get(lit.get(key));
    return {
        ...plug,
        running: {
            by: 'rule', measure: regle?.measure ?? null, room: regle ? Capteur.findRoom(regle.sensor) ?? rooms.get(keyOf(regle.sensor)) ?? null : null,
            // La pièce est redescendue : seule la pause la laisse tourner.
            isPaused: !(regle && isCalling(regle)) && isPaused(plug, rulesOf(plug)), minutes,
        },
    };
};

// Celles que quelqu'un a allumées et qui tournent encore, carte muette et redémarrage compris : { card, id, how, since, isAtLeast }.
exports.findByHand = () => [...running].filter(([key]) => !lit.has(key)).map(([key, { since, how, from }]) => {
    const [card, id] = key.split('/');
    return { card, id, how, since: from, isAtLeast: since === null };
});

// Une carte retirée de la maison : ses prises ne tournent plus pour personne.
exports.forgetCard = function (card) {
    for (const known of [running, resting]) for (const key of known.keys()) if (key.startsWith(`${card}/`)) known.delete(key);
};

function settle(plug) {
    const key = keyOf(plug);
    if (!plug.isOnline) {
        // Revenue éteinte d'une coupure de courant : personne ne l'a voulu.
        shining.delete(key);
        resting.delete(key);
        return;
    }
    noticeGestures(plug, key);
    noticeRunning(plug, key);
    if (leaving.has(key)) {
        if (plug.wanted === null) Prise.order(plug.card, plug.id, { isActive: false });
        return;
    }
    const isOn = plug.wanted?.isActive ?? plug.isActive;
    // Quelqu'un vient de demander de l'éteindre : voir d'abord si la carte suit. L'ordre expire en quelques secondes.
    if (plug.isActive && !isOn) return;
    if (isAway) {
        refused.delete(key);
        if (left.has(key)) return;
        if (isOn) return turnOff(plug, 'Au départ');
        lit.delete(key);
        left.add(key);
        return;
    }
    left.delete(key);
    const mine = rulesOf(plug);
    const caller = mine.find(isHeard) ?? mine.find(isCalling);
    if (!caller) refused.delete(key);
    const isHeld = isPaused(plug, mine);
    // Éteinte par une coupure de courant, elle n'est plus à la règle : rallumée à la main avant que la règle reprenne, elle le resterait.
    if (!isOn && (isHeld || !caller)) lit.delete(key);
    if (isHeld) return;
    if (!caller) {
        if (lit.has(key)) turnOff(plug, whyOff(regles.get(lit.get(key)), key));
        return;
    }
    if (lit.has(key)) lit.set(key, caller.id);
    // Déjà allumée : elle n'est pas à la règle, qui ne l'éteindra pas.
    if (isOn || refused.has(key) || !isHeard(caller)) return;
    Prise.order(plug.card, plug.id, { isActive: true });
    // Un ordre perdu repart, sans autre ligne au journal.
    if (lit.has(key)) return;
    lit.set(key, caller.id);
    const { label, format } = MEASURES[caller.measure];
    Journal.note({
        text: `Allumé : ${plug.name}`,
        how: `Règle : ${label} (${Capteur.roomOf(caller.sensor)}, ${format(valueOf(caller))})`,
    });
}

exports.run = function (away) {
    isAway = away;
    for (const id of calls.keys()) if (!regles.get(id)?.isEnabled) calls.delete(id);
    for (const regle of regles.values()) if (regle.isEnabled) listen(regle);
    const sensors = new Set(exports.findAll().map(({ sensor }) => keyOf(sensor)));
    for (const key of rooms.keys()) if (!sensors.has(key)) rooms.delete(key);
    for (const { sensor } of regles.values()) if (Capteur.findRoom(sensor)) rooms.set(keyOf(sensor), Capteur.findRoom(sensor));
    const plugs = Prise.findAll();
    plugs.forEach(settle);
    // Une carte en ligne qui n'annonce plus cette prise ne la porte plus.
    const announced = new Set(plugs.map(keyOf));
    for (const key of running.keys()) if (!announced.has(key) && Lumos.isCardOnline(key.split('/')[0])) running.delete(key);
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
