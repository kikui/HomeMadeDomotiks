// Les réveils en lumière : une lampe monte doucement jusqu'à l'intensité voulue, atteinte à l'heure réglée, certains jours. En base,
// et tous en mémoire (load). Demandé à la voix, il ne sert qu'une fois (date) ; un jour peut être sauté (skipped). Dès que quelqu'un ou autre chose change la lampe, il s'arrête pour ce jour-là et n'y touche plus.
const mongoose = require('mongoose');
const { dateOf, dayText, isDay, isDays, isTime, momentOf, shiftDay, weekday } = require('../helpers/clock');
const fail = require('../helpers/fail');
const Absence = require('./absence.model');
const Journal = require('./journal.model');
const Lumos = require('./lumos.model');

const MINUTE_MS = 60_000;
const MAX_REVEILS = 20;
const MAX_MINUTES = 120;
const MAX_SKIPPED = 31;
// Carte débranchée ou API arrêtée à l'heure dite : la lampe s'allume encore si le retard ne dépasse pas ce délai.
const LATE_MS = 10 * MINUTE_MS;
// Une lampe allumée par un réveil arrêté pendant que sa carte se taisait s'éteint à son retour. Au bout de ce délai, elle est à qui vit là.
const LEFT_ON_MS = 12 * 60 * MINUTE_MS;
// « Annule le réveil » dit juste après : on parle sans doute de celui qui vient de finir, pas du suivant.
const JUST_ENDED_MS = 60 * MINUTE_MS;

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
    // « AAAA-MM-JJ » : une seule fois, ce jour-là ; days n'a alors que lui. Ou null.
    date: { type: String, default: null },
    // Les jours à sauter, « AAAA-MM-JJ ».
    skipped: { type: [String], default: [] },
    isEnabled: { type: Boolean, required: true },
    // « AAAA-MM-JJ HH:MM » : tout réveil prévu jusque-là est réglé, fini, arrêté ou passé.
    handled: { type: String, required: true },
    // La montée en cours, ou null. given : la dernière intensité demandée ; color : celle de la lampe, à laquelle il ne touche pas.
    climb: part({ moment: String, startedAt: Date, endsAt: Date, given: Number, color: String }),
    // L'intensité à rendre une fois la lampe éteinte, sinon elle se rallumerait le soir comme le réveil l'a laissée. Ou null.
    // last : celle qu'avait la lampe au dernier ordre ; si cet ordre s'est perdu, elle l'a encore.
    // offUntil : arrêté carte muette, la lampe est à éteindre à son retour, jusqu'à cet instant ; absent sinon.
    borrowed: part({ card: String, id: String, given: Number, last: Number, before: Number, offUntil: Number }),
    // Le dernier réveil, ou null. note : pourquoi il n'est pas allé au bout, sans que ce soit une panne ; problem : une panne.
    last: part({ at: Date, note: String, problem: String }),
}, { versionKey: false }));

// Ce qui reste à rendre à une lampe dont le réveil a été supprimé, et qui n'en a pas d'autre : { _id: « card/id », borrowed }.
const Reste = mongoose.model('reveilsrestes', new mongoose.Schema({
    _id: String,
    borrowed: { type: mongoose.Schema.Types.Mixed, required: true },
}, { versionKey: false }));

// id → réveil. climb y a en plus isLit et seen (l'intensité vue), que la base n'a pas.
const reveils = new Map();
// « card/id » → ce qu'il faut rendre à cette lampe.
const borrowed = new Map();
// Réveils et lampes dont l'état est à écrire en base.
const dirty = new Set();
const returned = new Set();
// Lampes dont ce qu'il faut rendre n'a plus de réveil où s'écrire.
const orphans = new Set();
// Réveils d'une seule fois, finis ou remplacés, à effacer de la base.
const gone = new Set();
// « card/id » → les ordres refusés au moment d'arrêter le réveil : un de plus, et quelqu'un a voulu autre chose de cette lampe.
const wishes = new Map();
let writing = null;
let hasFailed = false;

const keyOf = ({ card, id }) => `${card}/${id}`;
const latest = (...moments) => moments.filter(Boolean).sort().at(-1);

const today = () => momentOf(Date.now()).slice(0, 10);

const toReveil = ({ id, lamp, brightness, minutes, time, days, date, skipped, isEnabled, climb, last }) => ({
    id, lamp, brightness, minutes, time, days, date, skipped: skipped.filter((day) => day >= today()), isEnabled, isRising: climb !== null,
    last: last && { at: last.at.toISOString(), note: last.note ?? null, problem: last.problem ?? null },
});

// state : ce qui ne se règle pas (handled, climb, last).
function keep({ _id, lamp, brightness, minutes, time, days, date, skipped, isEnabled }, { handled, climb = null, last = null }) {
    const reveil = {
        id: String(_id), lamp: { card: lamp.card, id: lamp.id }, brightness, minutes, time, days: [...days],
        // Enregistré par une version d'avant : ni l'un ni l'autre.
        date: date ?? null, skipped: [...skipped ?? []], isEnabled, handled, climb, last,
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
    const { skipped } = source;
    if (skipped !== undefined && !(Array.isArray(skipped) && skipped.length <= MAX_SKIPPED && skipped.every(isDay))) fail(400, 'skipped : des jours AAAA-MM-JJ');
    return {
        lamp: { card: lamp.card, id: lamp.id }, brightness, minutes, time, days: days.toSorted(), date: null, isEnabled,
        // Pas dit : ceux d'avant restent.
        ...(skipped && { skipped: [...new Set(skipped)].sort() }),
    };
}

const byId = (id) => ({ _id: mongoose.isObjectIdOrHexString(id) ? id : null });
const found = (reveil) => reveil ?? fail(404, "Ce réveil n'existe plus");

exports.load = async function () {
    const [saved, left] = await Promise.all([Reveil.find().sort({ _id: 1 }).lean(), Reste.find().lean()]);
    for (const known of [reveils, borrowed, dirty, returned, gone, orphans, wishes]) known.clear();
    for (const one of left) borrowed.set(one._id, one.borrowed);
    for (const reveil of saved) {
        // Il avait commencé : une lampe éteinte entre-temps l'a été par quelqu'un.
        keep(reveil, { ...reveil, climb: reveil.climb && { ...reveil.climb, isLit: true, seen: null } });
        if (reveil.borrowed) borrowed.set(keyOf(reveil.borrowed), reveil.borrowed);
    }
};

// Pour remettre des réglages enregistrés (reglages.model.js) : tout y est vérifié avant de rien changer.
Object.assign(exports, { read, MAX: MAX_REVEILS });

exports.findAll = () => [...reveils.values()].map(toReveil);

const create = async function (reveil) {
    if (reveils.size >= MAX_REVEILS) fail(409, `${MAX_REVEILS} réveils au plus`);
    // Réglé pendant le temps de la montée, il commence aussitôt ; l'heure déjà passée attend le prochain jour.
    const handled = momentOf(Date.now());
    return keep(await Reveil.create({ ...reveil, handled }), { handled });
};
exports.create = (source) => create(read(source));

// isRestored : par des réglages remis. Personne ne regardait cette lampe : celui qui monte finit, s'il est encore réglé à cette heure-là ; sinon sa
// lampe s'éteint, et il vaut pour sa nouvelle heure.
exports.replace = async function (id, source, { isRestored = false } = {}) {
    const reveil = read(source);
    const saved = found(await Reveil.findOneAndUpdate(byId(id), { $set: reveil }, { returnDocument: 'after' }).lean());
    // Celui d'aujourd'hui, en cours ou arrêté, ne recommence pas. Lu après l'enregistrement : run() a pu le faire avancer.
    const before = reveils.get(saved._id.toString());
    // Un jour sauté à l'instant n'est peut-être pas encore en base.
    if (before && !reveil.skipped) saved.skipped = before.skipped;
    const isKept = (moment) => isRestored && moment.slice(11) === saved.time && isPlanned(saved, moment.slice(0, 10));
    if (isRestored && before?.climb && !isKept(before.climb.moment)) {
        const known = before.handled;
        putOut(before);
        // Seul celui-là est arrêté : sa nouvelle heure peut tomber plus tôt.
        before.handled = known;
    }
    const { handled = null, climb = null, last = null } = before ?? {};
    const due = before && !climb ? dueOf(before, Date.now()) : undefined;
    let kept;
    if (climb && isKept(climb.moment)) kept = keep(saved, { handled, climb, last });
    // Sa carte se tait depuis l'heure dite : il peut encore commencer.
    else if (due && isKept(due.moment)) kept = keep(saved, { handled, last });
    else kept = keep(saved, { handled: latest(momentOf(Date.now()), handled, climb?.moment), last });
    dirty.add(kept.id);
    exports.flush();
    return kept;
};

exports.remove = async function (id, { isRestored = false } = {}) {
    found(await Reveil.findOneAndDelete(byId(id)).lean());
    const reveil = reveils.get(id);
    if (!reveil) return;
    if (isRestored && reveil.climb) putOut(reveil);
    reveils.delete(id);
    const key = keyOf(reveil.lamp);
    if (!borrowed.has(key)) return;
    // Son intensité d'avant était écrite avec lui.
    saveBorrowed(key);
    await exports.flush();
};

// À écrire avec un réveil de cette lampe, ou à part s'il n'y en a plus.
function saveBorrowed(key) {
    const mine = [...reveils.values()].filter(({ lamp }) => keyOf(lamp) === key);
    for (const { id } of mine) dirty.add(id);
    if (mine.length === 0) orphans.add(key);
}

async function write() {
    try {
        for (const id of [...dirty]) {
            dirty.delete(id);
            const reveil = reveils.get(id);
            if (!reveil) continue;
            const { handled, climb, last, lamp, skipped } = reveil;
            try {
                await Reveil.updateOne({ _id: id }, { $set: { handled, climb, last, skipped, borrowed: borrowed.get(keyOf(lamp)) ?? null } });
            } catch (err) {
                dirty.add(id);
                throw err;
            }
        }
        for (const lamp of [...orphans]) {
            if (borrowed.has(lamp)) await Reste.replaceOne({ _id: lamp }, { borrowed: borrowed.get(lamp) }, { upsert: true });
            orphans.delete(lamp);
        }
        for (const lamp of [...returned]) {
            const [card, id] = lamp.split('/');
            if (!borrowed.has(lamp)) {
                await Reveil.updateMany({ 'borrowed.card': card, 'borrowed.id': id }, { $set: { borrowed: null } });
                await Reste.deleteOne({ _id: lamp });
            }
            returned.delete(lamp);
        }
        for (const id of [...gone]) {
            await Reveil.deleteOne({ _id: id });
            gone.delete(id);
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

// Prévu ce jour-là, sauté ou non.
const isPlanned = ({ date, days, isEnabled }, day) => isEnabled && (date ? date === day : days.includes(weekday(day)));

// Le réveil dont c'est le moment, de sa première lueur à la fin du retard permis : { moment, endsAt }, ou undefined.
function dueOf(reveil, now) {
    const { time, minutes, skipped, handled } = reveil;
    const day = today();
    // Hier : le retard peut passer minuit. Demain : la montée aussi.
    return [shiftDay(day, -1), day, shiftDay(day, 1)]
        .filter((one) => isPlanned(reveil, one) && !skipped.includes(one) && `${one} ${time}` > handled)
        .map((one) => ({ moment: `${one} ${time}`, endsAt: dateOf(`${one} ${time}`) }))
        // Une minute de plus que le retard permis : le temps de dire qu'il est raté.
        .find(({ endsAt }) => now >= endsAt - minutes * MINUTE_MS && now < endsAt + LATE_MS + MINUTE_MS);
}

// Encore à venir ce jour-là, sauté ou non, ou en train de monter pour ce jour-là.
function isAhead(reveil, day) {
    if (reveil.climb) return reveil.climb.moment.slice(0, 10) === day;
    const moment = `${day} ${reveil.time}`;
    return isPlanned(reveil, day) && moment > momentOf(Date.now()) && moment > reveil.handled;
}

// Le jour du prochain réveil de la maison, même sauté : « annule le réveil » dit deux fois n'en annule pas deux. Ou null.
function nextDay() {
    const first = today();
    return Array.from({ length: 9 }, (_, i) => shiftDay(first, i)).find((day) => [...reveils.values()].some((reveil) => isAhead(reveil, day))) ?? null;
}

// Celui qui monte s'arrête, et sa lampe s'éteint : c'est lui qui l'avait allumée.
function putOut(reveil) {
    finish(reveil, reveil.climb.moment, { note: 'Arrêté à la demande' });
    if (Lumos.isCardOnline(reveil.lamp.card)) Lumos.orderAll([{ ...reveil.lamp, isActive: false }]);
    // Sa carte se tait, ou l'ordre peut se perdre : giveBack s'en occupe à son retour.
    const key = keyOf(reveil.lamp);
    if (!borrowed.has(key)) return;
    borrowed.set(key, { ...borrowed.get(key), offUntil: Date.now() + LEFT_ON_MS });
    wishes.set(key, Lumos.refusalsOf(reveil.lamp));
}

function skip(reveil, day) {
    if (reveil.climb?.moment.startsWith(day)) putOut(reveil);
    change(reveil, { skipped: [...new Set([...reveil.skipped, day])].filter((one) => one >= shiftDay(today(), -1)).sort() });
}

function drop({ id }) {
    reveils.delete(id);
    gone.add(id);
}

// Ce que changerait setOnce : { same, others }, le réveil déjà réglé ainsi, sauté ou non, et ceux de cette lampe qu'il remplacerait.
function planOnce({ lamp, moment }) {
    const [date, time] = moment.split(' ');
    const planned = [...reveils.values()].filter((reveil) => keyOf(reveil.lamp) === keyOf(lamp) && isAhead(reveil, date));
    const same = planned.find((reveil) => reveil.time === time);
    return { same, others: planned.filter((reveil) => reveil !== same) };
}
const timesOn = (list, day) => [...new Set(list.filter(({ skipped }) => !skipped.includes(day)).map(({ time }) => time))].sort();
// { replaced, isNew } : les heures que remplacerait ce réveil, et false s'il est déjà réglé ainsi. Ne change rien.
exports.lookOnce = function (asked) {
    const { same, others } = planOnce(asked);
    const [date] = asked.moment.split(' ');
    return { replaced: timesOn(others, date), isNew: !same || same.skipped.includes(date) };
};

// Un réveil pour une seule fois, à la place de ceux de cette lampe ce jour-là. moment : « AAAA-MM-JJ HH:MM » ; by : { how, user }.
exports.setOnce = async function ({ lamp, moment }, by) {
    const [date, time] = moment.split(' ');
    if (moment <= momentOf(Date.now())) fail(409, 'Cette heure est passée.');
    const { same, others } = planOnce({ lamp, moment });
    // Confirmé deux fois.
    if (same && !same.skipped.includes(date) && timesOn(others, date).length === 0) return;
    if (same) {
        change(same, { skipped: same.skipped.filter((day) => day !== date) });
    } else {
        // Réglé comme celui de tous les jours, s'il y en a un.
        const onLamp = [...reveils.values()].filter((reveil) => keyOf(reveil.lamp) === keyOf(lamp));
        const { brightness = 80, minutes = 30 } = onLamp.find((reveil) => reveil.isEnabled && !reveil.date) ?? onLamp.at(-1) ?? {};
        const { id } = await create({ ...read({ lamp, brightness, minutes, time, days: [weekday(date)] }), date });
        // Ce qu'un réveil remplacé doit encore rendre à la lampe s'écrit avec celui-ci.
        dirty.add(id);
    }
    // Relu : la base a pu prendre son temps.
    for (const reveil of planOnce({ lamp, moment }).others) {
        skip(reveil, date);
        if (reveil.date) drop(reveil);
    }
    Journal.note({ text: `Réveil réglé pour ${dayText(date)} à ${time} : ${Lumos.nameOf(lamp)}`, ...by });
    exports.flush();
};

// Les prochains réveils, celui qui monte compris, sans les jours sautés : [{ moment, lamp, isRising }], dans l'ordre. day null : la prochaine
// fois de chacun ; sinon, ceux de ce jour-là. Ne change rien.
exports.findNext = function (day = null) {
    const now = momentOf(Date.now());
    const first = today();
    return [...reveils.values()].flatMap((reveil) => {
        const { lamp, time, date, skipped, climb, handled } = reveil;
        const rising = climb && (day === null || climb.moment.startsWith(day)) ? [{ moment: climb.moment, lamp, isRising: true }] : [];
        if (day === null && climb) return rising;
        // Autant de semaines que de jours sautés, au pire, et une de plus.
        const candidates = day ? [day] : date ? [date] : Array.from({ length: 7 * (skipped.length + 1) + 1 }, (_, i) => shiftDay(first, i));
        const next = candidates.find((one) => {
            const moment = `${one} ${time}`;
            return isPlanned(reveil, one) && !skipped.includes(one) && moment > now && moment > handled && moment !== climb?.moment;
        });
        return next ? [...rising, { moment: `${next} ${time}`, lamp, isRising: false }] : rising;
    }).sort((a, b) => (a.moment < b.moment ? -1 : a.moment > b.moment ? 1 : 0));
};
// Tout ce qui montera d'ici cet instant, dans aucun ordre : [{ at, id, on, lamp, brightness, time, state }]. on : son jour, à rendre à setSkipped. at : la première lueur, ou, s'il
// monte déjà (« rising »), son heure. « late » : elle aurait dû commencer, sa carte ne répond pas ; « skipped » : jour sauté. Ne change rien.
exports.findUntil = function (end) {
    const now = Date.now();
    const days = [];
    // La montée du dernier jour peut être celle d'un réveil du lendemain.
    for (let day = shiftDay(today(), -1); day <= shiftDay(momentOf(end).slice(0, 10), 1); day = shiftDay(day, 1)) days.push(day);
    return [...reveils.values()].flatMap((reveil) => {
        const { id, lamp, brightness, minutes, time, skipped, handled, climb } = reveil;
        const tell = (at, moment, state) => ({ at, id, on: moment.slice(0, 10), lamp, brightness, time, state });
        // Serveur arrêté trop longtemps : raté, il ne montera plus.
        const rising = climb && now < climb.endsAt.getTime() + LATE_MS ? [tell(climb.endsAt.getTime(), climb.moment, 'rising')] : [];
        return [...rising, ...days.filter((day) => isPlanned(reveil, day)).map((day) => `${day} ${time}`)
            .filter((moment) => moment > handled && moment !== climb?.moment)
            .flatMap((moment) => {
                const endsAt = dateOf(moment);
                const at = endsAt - minutes * MINUTE_MS;
                if (at > end) return [];
                if (skipped.includes(moment.slice(0, 10))) return endsAt > now ? [tell(at, moment, 'skipped')] : [];
                if (now >= endsAt + LATE_MS) return [];
                return [tell(at, moment, at < now && !Lumos.isCardOnline(lamp.card) ? 'late' : 'planned')];
            })];
    });
};
// Les heures encore à venir ce jour-là, mais sautées.
exports.findSkipped = (day) => [...new Set([...reveils.values()].filter((reveil) => reveil.skipped.includes(day) && !reveil.climb && isAhead(reveil, day))
    .map(({ time }) => time))].sort();

const plannedOn = (day) => [...reveils.values()].filter((reveil) => isAhead(reveil, day) && !reveil.skipped.includes(day));
// Ce que sauterait skipDay : { day, times }. asked null : le jour du prochain réveil ; day null : aucun n'est prévu. Ne change rien.
exports.lookSkip = function (asked) {
    if (asked === null && ![...reveils.values()].some(({ climb }) => climb)) {
        const ended = [...reveils.values()].find(({ last }) => last && !last.problem && Date.now() - last.at < JUST_ENDED_MS);
        if (ended) fail(409, `Le réveil de ${ended.time} est déjà fini. Pour couper le prochain, dites son jour : « pas de réveil demain ».`);
    }
    const day = asked ?? nextDay();
    return { day, times: day === null ? [] : timesOn(plannedOn(day), day) };
};

// Aucun réveil ce jour-là (« AAAA-MM-JJ »), pour toute la maison ; les jours suivants ne changent pas. Rend les heures sautées.
exports.skipDay = function (day, by) {
    const planned = plannedOn(day);
    const times = timesOn(planned, day);
    planned.forEach((reveil) => skip(reveil, day));
    if (times.length > 0) {
        Journal.note({ text: `Pas de réveil ${dayText(day)} (${times.join(', ')})`, ...by });
        exports.flush();
    }
    return times;
};

// Saute un seul réveil ce jour-là, ou le rétablit. S'il monte déjà, il s'arrête et sa lampe s'éteint. by : comment et par qui, pour le journal.
exports.setSkipped = async function (id, { day, isSkipped } = {}, by) {
    if (!isDay(day)) fail(400, 'day : un jour AAAA-MM-JJ');
    if (typeof isSkipped !== 'boolean') fail(400, 'isSkipped : true ou false');
    const reveil = found(reveils.get(id));
    if (!isPlanned(reveil, day)) fail(409, "Ce réveil n'est pas prévu ce jour-là");
    const moment = `${day} ${reveil.time}`;
    const isRising = reveil.climb?.moment === moment;
    // Carte muette, il peut encore commencer un peu après l'heure : il se saute, mais ne se rétablit plus.
    const isPast = isSkipped ? Date.now() >= dateOf(moment) + LATE_MS : moment <= momentOf(Date.now());
    if (!isRising && (isPast || moment <= reveil.handled)) fail(409, "Trop tard : l'heure de ce réveil est passée");
    if (reveil.skipped.includes(day) !== isSkipped) {
        if (isSkipped && reveil.skipped.filter((one) => one >= today()).length >= MAX_SKIPPED) fail(409, `${MAX_SKIPPED} jours sautés au plus`);
        if (isSkipped) skip(reveil, day);
        else change(reveil, { skipped: reveil.skipped.filter((one) => one !== day) });
        Journal.note({ text: `Réveil ${isSkipped ? 'sauté' : 'rétabli'}, ${dayText(day)} à ${reveil.time} : ${Lumos.nameOf(reveil.lamp)}`, ...by });
        await exports.flush();
        // Une écriture déjà commencée a pu passer avant ce changement.
        if (dirty.has(id)) await exports.flush();
    }
    return toReveil(reveil);
};

// Ceux qui montent en ce moment : arrêtés, lampe éteinte. Rend leurs heures.
exports.stop = function () {
    const rising = [...reveils.values()].filter(({ climb }) => climb);
    rising.forEach(putOut);
    if (rising.length > 0) exports.flush();
    return rising.map(({ time }) => time);
};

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
    // Encore allumée par celui qu'on vient d'arrêter : elle allait s'éteindre.
    if (settings.isActive && !borrowed.get(keyOf(lamp))?.offUntil) return finish(reveil, moment, { note: 'Lampe déjà allumée' });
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

// Encore allumée après l'arrêt de son réveil : l'éteindre, sauf si quelqu'un s'en est servi depuis.
function putOutLate(key, lamp) {
    const { offUntil, ...kept } = borrowed.get(key);
    if (lamp.wanted?.isActive === false) return;
    const isWanted = Lumos.refusalsOf(lamp) !== (wishes.get(key) ?? 0) && Lumos.isWished(lamp);
    if (Date.now() < offUntil && !lamp.wanted && !isWanted && [kept.given, kept.last].includes(lamp.brightness)) {
        Lumos.order(lamp.card, lamp.id, { isActive: false });
        return;
    }
    noteOff(key, kept);
}
// Vue éteinte, ou à quelqu'un : il ne reste que son intensité à rendre.
function noteOff(key, kept) {
    borrowed.set(key, kept);
    wishes.delete(key);
    saveBorrowed(key);
}

// Une fois la lampe vraiment éteinte, par n'importe qui : plus tôt, elle changerait sous les yeux de quelqu'un. Redemandé tant que la
// carte n'a pas suivi ; une intensité choisie entre-temps par quelqu'un n'est pas touchée.
function giveBack(lamps) {
    for (const [key, { given, last, before, offUntil }] of borrowed) {
        const lamp = lamps.get(key);
        if (!lamp?.isOnline) continue;
        if (offUntil && lamp.isActive) putOutLate(key, lamp);
        if (lamp.isActive || lamp.wanted?.isActive) continue;
        if (offUntil) noteOff(key, { card: lamp.card, id: lamp.id, given, last, before });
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

// Un réveil d'une seule fois reste visible jusqu'au lendemain, et tant que sa lampe n'a pas retrouvé son intensité : elle est retenue avec lui.
const isOver = ({ date, lamp }) => date !== null && date < shiftDay(today(), -1) && !borrowed.has(keyOf(lamp));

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
        if (isOver(reveil)) {
            drop(reveil);
            continue;
        }
        const due = dueOf(reveil, now);
        if (due && isAway) change(reveil, { handled: due.moment });
        else if (due) start(reveil, due, lamp, now);
    }
    if (dirty.size + returned.size + gone.size + orphans.size > 0) exports.flush();
};

exports.clear = async function () {
    await writing;
    for (const known of [reveils, borrowed, dirty, returned, gone, orphans, wishes]) known.clear();
    await Promise.all([Reveil.deleteMany({}), Reste.deleteMany({})]);
};
