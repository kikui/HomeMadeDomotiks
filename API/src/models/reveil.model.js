// Les réveils en lumière : une lampe monte doucement jusqu'à l'intensité voulue, atteinte à l'heure réglée, certains jours. En base,
// et tous en mémoire (load). Dès que quelqu'un ou autre chose change la lampe, il s'arrête pour ce jour-là et n'y touche plus.
const mongoose = require('mongoose');
const { dateOf, isDays, isTime, momentOf, shiftDay, weekday } = require('../helpers/clock');
const fail = require('../helpers/fail');
const Absence = require('./absence.model');
const Journal = require('./journal.model');
const Lumos = require('./lumos.model');

const MINUTE_MS = 60_000;
const MAX_REVEILS = 20;
const MAX_MINUTES = 120;
// Carte débranchée ou API arrêtée à l'heure dite : la lampe s'allume encore si le retard ne dépasse pas ce délai.
const LATE_MS = 10 * MINUTE_MS;

const part = (fields) => ({ type: new mongoose.Schema(fields, { _id: false, id: false }), default: null });

const Reveil = mongoose.model('reveils', new mongoose.Schema({
    lamp: { ...part({ card: String, id: String }), required: true },
    // L'intensité à l'heure réglée, en %.
    brightness: { type: Number, required: true },
    // Le temps de la montée, avant l'heure réglée.
    minutes: { type: Number, required: true },
    // « HH:MM », heure de la maison.
    time: { type: String, required: true },
    // 1 : lundi … 7 : dimanche. Le jour de l'heure réglée : une montée peut commencer la veille.
    days: { type: [Number], required: true },
    isEnabled: { type: Boolean, required: true },
    // « AAAA-MM-JJ HH:MM » : tout réveil prévu jusque-là est réglé, fini, arrêté ou passé.
    handled: { type: String, required: true },
    // La montée en cours, ou null. given : la dernière intensité demandée ; color : celle de la lampe, à laquelle il ne touche pas.
    climb: part({ moment: String, startedAt: Date, endsAt: Date, given: Number, color: String }),
    // L'intensité à rendre une fois la lampe éteinte, sinon elle se rallumerait le soir comme le réveil l'a laissée. Ou null.
    // last : celle qu'avait la lampe au dernier ordre ; si cet ordre s'est perdu, elle l'a encore.
    borrowed: part({ card: String, id: String, given: Number, last: Number, before: Number }),
    // Le dernier réveil, ou null. note : pourquoi il n'est pas allé au bout, sans que ce soit une panne ; problem : une panne.
    last: part({ at: Date, note: String, problem: String }),
}, { versionKey: false }));

// id → réveil. climb y a en plus isLit et seen (l'intensité vue), que la base n'a pas.
const reveils = new Map();
// « card/id » → ce qu'il faut rendre à cette lampe.
const borrowed = new Map();
// Réveils et lampes dont l'état est à écrire en base.
const dirty = new Set();
const returned = new Set();
let writing = null;
let hasFailed = false;

const keyOf = ({ card, id }) => `${card}/${id}`;
const latest = (...moments) => moments.filter(Boolean).sort().at(-1);

const toReveil = ({ id, lamp, brightness, minutes, time, days, isEnabled, climb, last }) => ({
    id, lamp, brightness, minutes, time, days, isEnabled, isRising: climb !== null,
    last: last && { at: last.at.toISOString(), note: last.note ?? null, problem: last.problem ?? null },
});

// state : ce qui ne se règle pas (handled, climb, last).
function keep({ _id, lamp, brightness, minutes, time, days, isEnabled }, { handled, climb = null, last = null }) {
    const reveil = {
        id: String(_id), lamp: { card: lamp.card, id: lamp.id }, brightness, minutes, time, days: [...days], isEnabled, handled, climb, last,
    };
    reveils.set(reveil.id, reveil);
    return toReveil(reveil);
}

function read(source) {
    const { lamp, minutes = 30, time, days, isEnabled = true } = source ?? {};
    if (!Lumos.isId(lamp?.card) || !Lumos.isId(lamp?.id)) fail(400, 'lamp.card et lamp.id : 1 à 32 caractères parmi a-z, 0-9 et -');
    const { brightness } = Lumos.readSettings({ brightness: source.brightness ?? null });
    if (!Number.isInteger(minutes) || minutes < 1 || minutes > MAX_MINUTES) fail(400, `minutes : entier de 1 à ${MAX_MINUTES}`);
    if (!isTime(time)) fail(400, 'Heure : HH:MM');
    if (!isDays(days)) fail(400, 'Jours : au moins un, de 1 (lundi) à 7 (dimanche)');
    if (typeof isEnabled !== 'boolean') fail(400, 'isEnabled : true ou false');
    // Une lampe absente en ce moment est acceptée : carte débranchée.
    if (Lumos.findAll().some((known) => keyOf(known) === keyOf(lamp) && known.brightness === null)) {
        fail(400, "Cette lampe n'a pas d'intensité réglable");
    }
    return { lamp: { card: lamp.card, id: lamp.id }, brightness, minutes, time, days: days.toSorted(), isEnabled };
}

const byId = (id) => ({ _id: mongoose.isObjectIdOrHexString(id) ? id : null });
const found = (reveil) => reveil ?? fail(404, "Ce réveil n'existe plus");

exports.load = async function () {
    const saved = await Reveil.find().sort({ _id: 1 }).lean();
    for (const known of [reveils, borrowed, dirty, returned]) known.clear();
    for (const reveil of saved) {
        // Il avait commencé : une lampe éteinte entre-temps l'a été par quelqu'un.
        keep(reveil, { ...reveil, climb: reveil.climb && { ...reveil.climb, isLit: true, seen: null } });
        if (reveil.borrowed) borrowed.set(keyOf(reveil.borrowed), reveil.borrowed);
    }
};

exports.findAll = () => [...reveils.values()].map(toReveil);

exports.create = async function (source) {
    const reveil = read(source);
    if (reveils.size >= MAX_REVEILS) fail(409, `${MAX_REVEILS} réveils au plus`);
    // Réglé pendant le temps de la montée, il commence aussitôt ; l'heure déjà passée attend le prochain jour.
    const handled = momentOf(Date.now());
    return keep(await Reveil.create({ ...reveil, handled }), { handled });
};

exports.replace = async function (id, source) {
    const reveil = read(source);
    const saved = found(await Reveil.findOneAndUpdate(byId(id), { $set: reveil }, { returnDocument: 'after' }).lean());
    // Celui d'aujourd'hui, en cours ou arrêté, ne recommence pas. Lu après l'enregistrement : run() a pu le faire avancer.
    const { handled = null, climb = null, last = null } = reveils.get(saved._id.toString()) ?? {};
    const kept = keep(saved, { handled: latest(momentOf(Date.now()), handled, climb?.moment), last });
    dirty.add(kept.id);
    exports.flush();
    return kept;
};

exports.remove = async function (id) {
    found(await Reveil.findOneAndDelete(byId(id)).lean());
    reveils.delete(id);
};

async function write() {
    try {
        for (const id of [...dirty]) {
            dirty.delete(id);
            const reveil = reveils.get(id);
            if (!reveil) continue;
            const { handled, climb, last, lamp } = reveil;
            try {
                await Reveil.updateOne({ _id: id }, { $set: { handled, climb, last, borrowed: borrowed.get(keyOf(lamp)) ?? null } });
            } catch (err) {
                dirty.add(id);
                throw err;
            }
        }
        for (const lamp of [...returned]) {
            const [card, id] = lamp.split('/');
            if (!borrowed.has(lamp)) await Reveil.updateMany({ 'borrowed.card': card, 'borrowed.id': id }, { $set: { borrowed: null } });
            returned.delete(lamp);
        }
        hasFailed = false;
    } catch (err) {
        // Une seule fois au journal du serveur, pas à chaque essai.
        if (!hasFailed) console.error('Réveils pas encore enregistrés dans la base :', err.message);
        hasFailed = true;
    }
}

// Écrit en base ce qui a changé. Ne lève jamais d'erreur ; base arrêtée, run() réessaie : la lampe monte quand même.
exports.flush = () => writing ??= write().finally(() => { writing = null; });

function change(reveil, changes) {
    Object.assign(reveil, changes);
    dirty.add(reveil.id);
}

const howOf = ({ time }) => `Réveil : ${time}`;

function finish(reveil, moment, { note = null, problem = null } = {}) {
    change(reveil, { handled: latest(reveil.handled, moment), climb: null, last: { at: new Date(), note, problem } });
}

function giveUp(reveil, moment, problem) {
    Journal.note({ text: `Réveil en lumière raté : ${Lumos.nameOf(reveil.lamp)}`, how: howOf(reveil), problem });
    finish(reveil, moment, { problem });
}

// Le réveil dont c'est le moment, de sa première lueur à la fin du retard permis : { moment, endsAt }, ou undefined.
function dueOf({ time, days, minutes, isEnabled, handled }, now) {
    if (!isEnabled) return undefined;
    const today = momentOf(now).slice(0, 10);
    // Hier : le retard peut passer minuit. Demain : la montée aussi.
    return [shiftDay(today, -1), today, shiftDay(today, 1)]
        .filter((day) => days.includes(weekday(day)) && `${day} ${time}` > handled)
        .map((day) => ({ moment: `${day} ${time}`, endsAt: dateOf(`${day} ${time}`) }))
        // Une minute de plus que le retard permis : le temps de dire qu'il est raté.
        .find(({ endsAt }) => now >= endsAt - minutes * MINUTE_MS && now < endsAt + LATE_MS + MINUTE_MS);
}

// Ce que le réveil donne en ce moment, de 1 % à l'intensité voulue ; commencé en retard, il monte plus vite.
function levelAt({ brightness }, { startedAt, endsAt }, now) {
    if (now >= endsAt) return brightness;
    return 1 + Math.floor((brightness - 1) * (now - startedAt) / (endsAt - startedAt));
}

function give(reveil, lamp, level, settings) {
    const { before = settings.brightness } = borrowed.get(keyOf(lamp)) ?? {};
    borrowed.set(keyOf(lamp), { card: lamp.card, id: lamp.id, given: level, last: lamp.brightness, before });
    change(reveil, { climb: { ...reveil.climb, given: level } });
}

function start(reveil, { moment, endsAt }, lamp, now) {
    if (now >= endsAt + LATE_MS) {
        return giveUp(reveil, moment, lamp?.isOnline ? "Serveur arrêté à l'heure dite" : "Carte hors ligne ou serveur arrêté à l'heure dite");
    }
    if (!lamp?.isOnline) return;
    if (lamp.brightness === null) return giveUp(reveil, moment, "Cette lampe n'a pas d'intensité réglable");
    const settings = { ...lamp, ...lamp.wanted };
    // Quelqu'un est déjà levé, ou l'a laissée allumée : ne pas la baisser.
    if (settings.isActive) return finish(reveil, moment, { note: 'Lampe déjà allumée' });
    reveil.climb = { moment, startedAt: new Date(now), endsAt: new Date(endsAt), color: settings.color, isLit: false, seen: lamp.brightness };
    const level = levelAt(reveil, reveil.climb, now);
    give(reveil, lamp, level, settings);
    Lumos.order(lamp.card, lamp.id, { isActive: true, brightness: level });
    Journal.note({ text: `Réveil en lumière : ${lamp.name}`, how: howOf(reveil) });
}

// Autre chose que ce réveil a changé la lampe, ou l'a demandé : interrupteur, page, voix, ambiance, minuterie…
function isTouched(reveil, lamp, now) {
    const { given, seen, color, isLit } = reveil.climb;
    const wanted = lamp.wanted ?? {};
    if (wanted.isActive === false || (isLit && !lamp.isActive)) return true;
    if ((wanted.color ?? lamp.color) !== color || (wanted.brightness ?? given) !== given) return true;
    // Après un redémarrage de l'API, seen est inconnu : la carte a pu en rester à une marche plus basse, ou la base ne pas avoir noté la dernière.
    return lamp.brightness !== given && (seen === null ? lamp.brightness > levelAt(reveil, reveil.climb, now) : lamp.brightness !== seen);
}

function rise(reveil, lamp, now) {
    let { climb } = reveil;
    if (now >= climb.endsAt.getTime() + LATE_MS) return giveUp(reveil, climb.moment, "Carte hors ligne ou serveur arrêté avant la fin");
    if (!lamp?.isOnline) return;
    if (isTouched(reveil, lamp, now)) {
        Journal.note({ text: `Réveil en lumière arrêté à ${climb.given} % : ${lamp.name}`, how: 'Lampe changée pendant la montée' });
        return finish(reveil, climb.moment, { note: 'Arrêté : la lampe a été changée pendant la montée' });
    }
    // Une marche que la base n'avait pas notée : repartir de là, sans redescendre.
    if (climb.seen === null && lamp.brightness > climb.given) {
        give(reveil, lamp, lamp.brightness, lamp);
        climb = reveil.climb;
    }
    climb.isLit ||= lamp.isActive;
    climb.seen = lamp.brightness;
    if (!climb.isLit || lamp.brightness !== climb.given) {
        // Un ordre perdu repart ; il ne rallume que si la lampe n'a pas encore été vue allumée.
        if (!lamp.wanted) Lumos.order(lamp.card, lamp.id, { ...(!climb.isLit && { isActive: true }), brightness: climb.given });
        return;
    }
    const level = levelAt(reveil, climb, now);
    if (level > climb.given) {
        give(reveil, lamp, level, lamp);
        Lumos.order(lamp.card, lamp.id, { brightness: level });
    } else if (now >= climb.endsAt) {
        finish(reveil, climb.moment);
    }
}

// Une fois la lampe vraiment éteinte, par n'importe qui : plus tôt, elle changerait sous les yeux de quelqu'un. Redemandé tant que la
// carte n'a pas suivi ; une intensité choisie entre-temps par quelqu'un n'est pas touchée.
function giveBack(lamps) {
    for (const [key, { given, last, before }] of borrowed) {
        const lamp = lamps.get(key);
        if (!lamp?.isOnline || lamp.isActive || lamp.wanted?.isActive) continue;
        const wanted = lamp.wanted?.brightness;
        if (wanted === before && before !== given) continue;
        const now = wanted ?? lamp.brightness;
        if (now !== before && (now === given || now === last)) {
            Lumos.order(lamp.card, lamp.id, { brightness: before });
        } else {
            borrowed.delete(key);
            returned.add(key);
        }
    }
}

// Appelé chaque seconde par server.js, comme les horaires, et n'attend jamais la base.
exports.run = function () {
    const now = Date.now();
    const lamps = new Map(Lumos.findAll().map((lamp) => [keyOf(lamp), lamp]));
    // D'abord : il lit l'état des lampes d'avant les ordres donnés plus bas.
    giveBack(lamps);
    // L'absence éteint tout elle-même ; ici, le réveil passe son tour, sans rattrapage au retour.
    const isAway = Absence.isActive();
    for (const reveil of reveils.values()) {
        const lamp = lamps.get(keyOf(reveil.lamp));
        if (reveil.climb) {
            if (isAway) finish(reveil, reveil.climb.moment, { note: 'Arrêté par le mode absence' });
            else rise(reveil, lamp, now);
            continue;
        }
        const due = dueOf(reveil, now);
        if (due && isAway) change(reveil, { handled: due.moment });
        else if (due) start(reveil, due, lamp, now);
    }
    if (dirty.size + returned.size > 0) exports.flush();
};

exports.clear = async function () {
    await writing;
    for (const known of [reveils, borrowed, dirty, returned]) known.clear();
    await Reveil.deleteMany({});
};
