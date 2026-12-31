// Les horaires : une ambiance ou le robot aspirateur, lancés seuls, à une heure fixe ou d'après le soleil, certains jours. En base, et tous en mémoire (load).
// Pendant une absence, ils passent leur tour : rien ne se rattrape au retour.
const mongoose = require('mongoose');
const { datesOf, dayText, isDay, isDays, momentOf, shiftDay, weekday } = require('../helpers/clock');
const fail = require('../helpers/fail');
const Soleil = require('../helpers/soleil');
const Absence = require('./absence.model');
const Ambiance = require('./ambiance.model');
const Journal = require('./journal.model');
const Lumos = require('./lumos.model');
const Porte = require('./porte.model');
const Rattrapage = require('./rattrapage');
const Robot = require('./robot.model');

const MAX_HORAIRES = 50;
// API arrêtée ou robot empêché à l'heure dite : le lancement part encore si le retard ne dépasse pas ce délai. De même pour les lampes dont la carte ne répondait pas.
const LATE_MS = 10 * 60_000;
const RETRY_MS = 30_000;
const MAX_SKIPPED = 31;

const Horaire = mongoose.model('horaires', new mongoose.Schema({
    // Ce qui se lance : « ambiance » ou « robot ».
    action: { type: String, default: 'ambiance' },
    // null : pas une ambiance.
    ambiance: { type: String, default: null },
    // « HH:MM », heure de la maison, ou « sunset+15 » : voir helpers/soleil.js.
    time: { type: String, required: true },
    // 1 : lundi … 7 : dimanche.
    days: { type: [Number], required: true },
    isEnabled: { type: Boolean, required: true },
    // Les jours à sauter, « AAAA-MM-JJ » : ceux de days, même si le soleil fait tomber l'heure le lendemain. Les derniers passés y restent.
    skipped: { type: [String], default: [] },
    // « AAAA-MM-JJ HH:MM » : tout ce qui était prévu jusque-là est réglé, lancé ou passé.
    handled: { type: String, required: true },
    // Le dernier lancement, ou null. problem : ce qui n'a pas suivi, ou null.
    last: { type: new mongoose.Schema({ at: Date, problem: String }, { _id: false }), default: null },
    // Les lampes et les prises que le dernier lancement n'a pas encore réglées, ou null : { name, moment, time, isDoorLocked, missed, lamps }. name : l'ambiance ;
    // missed : celles que problem nomme ; lamps : celles à suivre (rattrapage.js).
    late: { type: mongoose.Schema.Types.Mixed, default: null },
}, { versionKey: false }));

// id → horaire, avec nextTryAt, failed, le dernier moment dont l'échec est au journal, et launching, celui qui part à l'instant (en mémoire seulement).
const horaires = new Map();
let isRunning = false;
// Au démarrage, attendre les cartes : l'ambiance ne réglerait que les lampes déjà annoncées.
let startsAt = 0;

// Sans action, ou sans skipped : enregistré par une version d'avant.
function keep({ _id, action = 'ambiance', ambiance, time, days, isEnabled, skipped = [], handled, last, late }) {
    const horaire = {
        id: _id.toString(), action, ambiance, time, days: [...days], isEnabled, skipped: [...skipped], handled, nextTryAt: 0,
        last: last && { at: last.at, problem: last.problem ?? null },
        late: late ? { ...late, lamps: Rattrapage.recall(late.lamps) } : null,
    };
    horaires.set(horaire.id, horaire);
    return toHoraire(horaire);
}

// Sauté, et pas encore passé.
function isSkipAhead({ time, handled }, day) {
    const moment = Soleil.momentOn(day, time);
    return moment !== null && moment > momentOf(Date.now()) && moment > handled;
}

const toHoraire = (horaire) => {
    const { id, action, ambiance, time, days, isEnabled, skipped, last } = horaire;
    return {
        id, action, ambiance, time, days, isEnabled, skipped: skipped.filter((day) => days.includes(weekday(day)) && isSkipAhead(horaire, day)),
        last: last && { at: last.at.toISOString(), problem: last.problem },
    };
};

// hasAmbiance : dit si cette ambiance existe ; en remettant des réglages, elle n'est encore que dans le fichier.
async function read(source, hasAmbiance = Ambiance.exists) {
    const { action = 'ambiance', ambiance = null, time, days, isEnabled = true } = source ?? {};
    if (action !== 'ambiance' && action !== 'robot') fail(400, 'action : ambiance ou robot');
    if (action === 'ambiance' && typeof ambiance !== 'string') fail(400, "ambiance : l'identifiant d'une ambiance");
    if (action === 'robot' && ambiance !== null) fail(400, 'ambiance : null pour un horaire du robot');
    if (!Soleil.isMoment(time)) fail(400, 'Heure : HH:MM, ou sunrise ou sunset, à 180 minutes près (sunset+15)');
    if (!isDays(days)) fail(400, 'Jours : au moins un, de 1 (lundi) à 7 (dimanche)');
    if (typeof isEnabled !== 'boolean') fail(400, 'isEnabled : true ou false');
    // Éteint, il s'enregistre quand même : c'est ainsi qu'on l'arrête.
    if (isEnabled) Soleil.requirePosition(time);
    if (action === 'ambiance' && !await hasAmbiance(ambiance)) fail(400, "Cette ambiance n'existe plus");
    // L'heure déjà passée aujourd'hui attend le prochain jour : enregistrer ne lance jamais rien, et arrête ce qui restait à rattraper.
    return { action, ambiance, time, days: days.toSorted(), isEnabled, handled: momentOf(Date.now()), late: null };
}

const byId = (id) => ({ _id: mongoose.isObjectIdOrHexString(id) ? id : null });
const found = (horaire) => horaire ?? fail(404, "Cet horaire n'existe plus");

exports.load = async function () {
    const saved = await Horaire.find().sort({ _id: 1 }).lean();
    horaires.clear();
    saved.forEach(keep);
    startsAt = Date.now() + Lumos.WAIT_CARDS_MS;
};

// Pour remettre des réglages enregistrés (reglages.model.js) : tout y est vérifié avant de rien changer.
Object.assign(exports, { read, MAX: MAX_HORAIRES });

exports.findAll = () => [...horaires.values()].map(toHoraire);

exports.create = async function (source) {
    const horaire = await read(source);
    if (horaires.size >= MAX_HORAIRES) fail(409, `${MAX_HORAIRES} horaires au plus`);
    return keep(await Horaire.create(horaire));
};

// isRestored : par des réglages remis. Personne ne regardait cet horaire : ce qu'il a commencé ce soir, ou devait lancer à l'instant à cette même heure,
// se finit quand même.
exports.replace = async function (id, source, { isRestored = false } = {}) {
    const wanted = await read(source);
    const saved = found(await Horaire.findOneAndUpdate(byId(id), { $set: wanted }, { returnDocument: 'after' }).lean());
    // Lu après l'enregistrement : run() a pu le lancer entre-temps, et à l'heure d'hiver l'horloge a pu reculer. Jamais deux fois.
    const before = horaires.get(id);
    if (!before) return keep(saved);
    const { handled, launching, last, late, failed, nextTryAt } = before;
    const due = isRestored && !launching ? dueMoment(before) : null;
    const isStillDue = due !== null && dueMoment({ ...before, ...wanted, handled }) === due;
    const kept = keep({
        ...saved, last,
        handled: isStillDue ? handled : [saved.handled, handled, launching ?? ''].sort().at(-1),
    });
    const horaire = horaires.get(id);
    if (isStillDue) Object.assign(horaire, { failed, nextTryAt });
    if (isRestored && wanted.isEnabled) horaire.late = late;
    await note(horaire, {});
    return kept;
};

exports.remove = async function (id) {
    found(await Horaire.findOneAndDelete(byId(id)).lean());
    horaires.delete(id);
};

// Saute un seul lancement, ou le rétablit. day : le jour réglé (« AAAA-MM-JJ »). Un lancement en retard se saute encore, mais ne se rétablit plus : il
// partirait aussitôt. by : comment et par qui, pour le journal.
exports.setSkipped = async function (id, { day, isSkipped } = {}, by) {
    if (!isDay(day)) fail(400, 'day : un jour AAAA-MM-JJ');
    if (typeof isSkipped !== 'boolean') fail(400, 'isSkipped : true ou false');
    const horaire = found(horaires.get(id));
    const { time, days, isEnabled, handled, launching, skipped } = horaire;
    const moment = isEnabled && days.includes(weekday(day)) ? Soleil.momentOn(day, time) : null;
    if (!moment) fail(409, "Cet horaire n'est pas prévu ce jour-là");
    if (moment <= handled || moment === launching || moment <= momentOf(Date.now() - (isSkipped ? LATE_MS : 0))) fail(409, "Trop tard : l'heure de cet horaire est passée");
    if (skipped.includes(day) === isSkipped) return toHoraire(horaire);
    if (isSkipped && skipped.filter((one) => isSkipAhead(horaire, one)).length >= MAX_SKIPPED) fail(409, `${MAX_SKIPPED} jours sautés au plus`);
    // Avant d'attendre la base : l'heure peut arriver entre-temps.
    const setDay = (one, isIn) => { one.skipped = [...one.skipped.filter((known) => known !== day), ...(isIn ? [day] : [])].sort(); };
    setDay(horaire, isSkipped);
    try {
        // $slice : les jours passés s'en vont d'eux-mêmes, les plus anciens d'abord.
        found(await Horaire.findOneAndUpdate(byId(id), isSkipped
            ? { $push: { skipped: { $each: [day], $sort: 1, $slice: -MAX_SKIPPED } } } : { $pull: { skipped: day } }).lean());
    } catch (err) {
        setDay(horaire, !isSkipped);
        throw err;
    }
    // Remplacé pendant ce temps : la base a pu être relue juste avant.
    const current = found(horaires.get(id));
    setDay(current, isSkipped);
    const what = current.action === 'robot' ? 'robot aspirateur' : `ambiance « ${await Ambiance.nameOf(current.ambiance) ?? 'supprimée'} »`;
    Journal.note({ text: `Horaire ${isSkipped ? 'sauté' : 'rétabli'}, ${dayText(day)}, ${Soleil.textOf(current.time)} : ${what}`, ...by });
    return toHoraire(current);
};

// Une ambiance supprimée emporte ses horaires.
exports.forgetAmbiance = async function (ambiance) {
    await Horaire.deleteMany({ ambiance });
    for (const horaire of horaires.values()) if (horaire.ambiance === ambiance) horaires.delete(horaire.id);
};

// Le lancement réglé pour ce jour, s'il reste à faire : { moment, at }, ou null. at : l'instant où il part, ou aurait dû partir il y a moins de dix
// minutes. Au passage à l'heure d'hiver, une heure manquée à son premier passage a le second.
function launchOf({ time, handled }, day) {
    const moment = Soleil.momentOn(day, time);
    if (!moment || moment <= handled) return null;
    const at = datesOf(moment).find((date) => Date.now() < date + LATE_MS);
    return at === undefined ? null : { moment, at };
}

// Le moment prévu qui vient d'arriver et n'est pas encore réglé, ou null.
function dueMoment(horaire) {
    if (!horaire.isEnabled) return null;
    // La veille aussi : le délai de retard peut passer minuit, et « 3 h après le coucher » aussi. Le lendemain : « 3 h avant le lever ».
    const today = momentOf(Date.now()).slice(0, 10);
    return [today, shiftDay(today, -1), shiftDay(today, 1)]
        .filter((day) => horaire.days.includes(weekday(day)) && !horaire.skipped.includes(day))
        .map((day) => launchOf(horaire, day))
        .find((launch) => launch && launch.at <= Date.now())?.moment ?? null;
}

// Les prochains lancements, sans les jours sautés, dans l'ordre : [{ moment, time, action, ambiance }]. day null : le prochain de chaque horaire ; sinon, ceux qui
// tombent ce jour-là, « 3 h après le coucher » de la veille compris.
exports.findNext = function (day = null) {
    const now = momentOf(Date.now());
    const from = shiftDay(day ?? now.slice(0, 10), -1);
    return [...horaires.values()].filter(({ isEnabled }) => isEnabled).flatMap(({ time, days, action, ambiance, skipped, handled }) => {
        // Autant de semaines de plus que de jours sautés, au pire.
        const around = Array.from({ length: day ? 3 : 10 + 7 * skipped.length }, (_, i) => shiftDay(from, i));
        const moments = around.filter((one) => days.includes(weekday(one)) && !skipped.includes(one)).map((one) => Soleil.momentOn(one, time))
            .filter((moment) => moment && moment > now && moment > handled && (!day || moment.startsWith(day)));
        return moments.slice(0, 1).map((moment) => ({ moment, time, action, ambiance }));
    }).sort((a, b) => (a.moment < b.moment ? -1 : a.moment > b.moment ? 1 : 0));
};

// Tout ce qui se lancera d'ici la fin de ce jour (« AAAA-MM-JJ »), dans aucun ordre : [{ at, id, on, action, ambiance, time, state }]. on : le
// jour réglé, à rendre à setSkipped. state : « planned », « skipped » (sauté) ou « late » (le lancement a échoué et se réessaie).
// Celui dont l'heure vient d'arriver y est jusqu'à ce qu'il parte. Ne change rien.
exports.findUntil = function (lastDay) {
    // La veille et le lendemain aussi : le soleil peut faire tomber un moment le jour d'à côté.
    const around = [];
    for (let day = shiftDay(momentOf(Date.now()).slice(0, 10), -1); day <= shiftDay(lastDay, 1); day = shiftDay(day, 1)) around.push(day);
    return [...horaires.values()].filter(({ isEnabled }) => isEnabled).flatMap((horaire) => {
        const { id, time, days, action, ambiance, skipped, failed } = horaire;
        return around.filter((day) => days.includes(weekday(day))).flatMap((on) => {
            const { moment, at } = launchOf(horaire, on) ?? {};
            if (!moment || moment.slice(0, 10) > lastDay) return [];
            const [isDue, isSkipped] = [at <= Date.now(), skipped.includes(on)];
            // Sauté, et l'heure est passée : plus rien à en dire, même si elle doit repasser (heure d'hiver).
            if (isSkipped && datesOf(moment)[0] <= Date.now()) return [];
            return [{ at, id, on, action, ambiance, time, state: isSkipped ? 'skipped' : isDue && moment === failed ? 'late' : 'planned' }];
        });
    });
};

async function note(horaire, changes) {
    Object.assign(horaire, changes);
    const { handled, last, late } = horaire;
    try {
        // Seulement si personne ne l'a remplacé entre-temps.
        if (horaires.get(horaire.id) === horaire) await Horaire.updateOne({ _id: horaire.id }, { $set: { handled, last, late } });
    } catch (err) {
        // Gardé en mémoire : au pire, un redémarrage dans les dix minutes relance l'ambiance ou le robot.
        console.error(err);
    }
}

const NOT_LAUNCHED = { ambiance: 'Ambiance pas lancée', robot: 'Robot aspirateur pas lancé' };

// Chaque lancement réussit et rend ce qui n'a pas suivi (problem, ou null), ou lève une erreur : il sera réessayé.
const LAUNCHES = {
    async ambiance(horaire, how, isRetry, moment) {
        let late = null;
        const result = await Ambiance.launch(horaire.ambiance, {
            how, isRetry,
            follow({ name, targets, missed }) {
                late = { name, moment, time: horaire.time, missed: missed.map(({ card, id, isPlug }) => ({ card, id, ...(isPlug && { isPlug }) })), lamps: Rattrapage.follow(targets, missed) };
                leaveTo(horaire, targets);
            },
        });
        const { isDoorLocked, problem = Ambiance.problemOf(result) } = result;
        // Personne ne regarde : la porte continue d'essayer seule, comme au départ en mode absence.
        return { problem, late: late && { ...late, isDoorLocked }, after: () => isDoorLocked === false && Porte.leave(how) };
    },
    async robot(horaire, how, isRetry) {
        try {
            await Robot.start();
        } catch (err) {
            if (err.status && !isRetry) Journal.note({ text: NOT_LAUNCHED.robot, how, problem: err.message });
            throw err;
        }
        Journal.note({ text: 'Robot aspirateur lancé', how });
        return { problem: null };
    },
};

// Une ambiance lancée depuis règle ces lampes et ces prises autrement : les horaires d'avant ne s'en occupent plus.
function leaveTo(newest, targets) {
    for (const horaire of horaires.values()) {
        if (horaire === newest || !horaire.late) continue;
        horaire.late = { ...horaire.late, lamps: Rattrapage.without(horaire.late.lamps, targets), isUnsaved: true };
    }
}

const howOf = ({ time }) => `Horaire : ${Soleil.textOf(time)}`;

// Règle les lampes et éteint les prises dont la carte est revenue. Rend true s'il y a de quoi écrire en base.
function catchUp(horaire) {
    const { late: { isUnsaved = false, ...late }, last } = horaire;
    // last.at aussi : à l'heure d'hiver, la même heure passe deux fois.
    const isInTime = datesOf(late.moment).some((at) => Date.now() >= at && Date.now() < at + LATE_MS);
    if (Absence.isActive() || !isInTime || Date.now() - last.at >= LATE_MS || late.lamps.length === 0) {
        horaire.late = null;
        return true;
    }
    const { left, ordered, settled } = Rattrapage.run(late.lamps);
    if (ordered.length > 0) {
        Journal.note({ text: `Ambiance « ${late.name} » rattrapée au retour de la carte : ${ordered.map(Ambiance.targetNameOf).join(', ')}`, how: howOf({ time: late.time ?? horaire.time }) });
    }
    const missed = Rattrapage.without(late.missed, settled);
    if (missed.length < late.missed.length) {
        horaire.last = { ...last, problem: Ambiance.problemOf({ missed, isDoorLocked: late.isDoorLocked }) };
    }
    horaire.late = left.length > 0 ? { ...late, missed, lamps: left } : null;
    return isUnsaved || left.length < late.lamps.length || missed.length < late.missed.length;
}

async function launch(horaire, moment) {
    const at = new Date();
    const how = howOf(horaire);
    horaire.launching = moment;
    try {
        // Un essai toutes les 30 secondes : au journal, le premier échec et le succès, pas chaque essai.
        const { problem, late = null, after } = await LAUNCHES[horaire.action](horaire, how, horaire.failed === moment, moment);
        await note(horaire, { handled: moment, last: { at, problem }, late });
        await after?.();
    } catch (err) {
        if (!err.status) {
            console.error(err);
            if (horaire.failed !== moment) Journal.note({ text: NOT_LAUNCHED[horaire.action], how, problem: 'Panne du serveur ou de sa base' });
        }
        horaire.failed = moment;
        horaire.nextTryAt = Date.now() + RETRY_MS;
        await note(horaire, { last: { at, problem: err.status ? err.message : 'Panne du serveur ou de sa base' } });
    } finally {
        horaire.launching = null;
    }
}

// Lance ce dont l'heure est venue. Appelé chaque seconde par server.js, et pas par les échanges des cartes : une ambiance
// peut verrouiller la porte, une carte débranchée ne doit pas l'en empêcher.
exports.run = async function () {
    if (isRunning || Date.now() < startsAt) return;
    isRunning = true;
    try {
        // Avant les lancements : ce qui part maintenant l'emporte sur ce qui restait à rattraper.
        const changed = [...horaires.values()].filter((horaire) => horaire.late && catchUp(horaire));
        for (const horaire of changed) await note(horaire, {});
        for (const horaire of [...horaires.values()]) {
            const moment = dueMoment(horaire);
            // Supprimé ou remplacé pendant le lancement d'un autre.
            if (!moment || horaires.get(horaire.id) !== horaire) continue;
            if (Absence.isActive()) await note(horaire, { handled: moment });
            else if (Date.now() >= horaire.nextTryAt) await launch(horaire, moment);
        }
    } finally {
        isRunning = false;
    }
};

exports.clear = async function () {
    horaires.clear();
    startsAt = 0;
    await Horaire.deleteMany({});
};
