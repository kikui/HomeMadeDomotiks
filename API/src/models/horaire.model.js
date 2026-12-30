// Les horaires : une ambiance ou le robot aspirateur, lancés seuls, à une heure fixe ou d'après le soleil, certains jours. En base, et tous en mémoire (load).
// Pendant une absence, ils passent leur tour : rien ne se rattrape au retour.
const mongoose = require('mongoose');
const { momentOf } = require('../helpers/clock');
const fail = require('../helpers/fail');
const Soleil = require('../helpers/soleil');
const Absence = require('./absence.model');
const Ambiance = require('./ambiance.model');
const Journal = require('./journal.model');
const Porte = require('./porte.model');
const Robot = require('./robot.model');

const MAX_HORAIRES = 50;
// API arrêtée, carte débranchée ou robot empêché à l'heure dite : le lancement part encore si le retard ne dépasse pas ce délai.
const LATE_MS = 10 * 60_000;
const RETRY_MS = 30_000;
const DAY_MS = 24 * 60 * 60_000;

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
    // « AAAA-MM-JJ HH:MM » : tout ce qui était prévu jusque-là est réglé, lancé ou passé.
    handled: { type: String, required: true },
    // Le dernier lancement, ou null. problem : ce qui n'a pas suivi, ou null.
    last: { type: new mongoose.Schema({ at: Date, problem: String }, { _id: false }), default: null },
}, { versionKey: false }));

// id → horaire, avec nextTryAt et failed, le dernier moment dont l'échec est au journal (en mémoire seulement).
const horaires = new Map();
let isRunning = false;

// Sans action : enregistré avant que le robot ait ses horaires.
function keep({ _id, action = 'ambiance', ambiance, time, days, isEnabled, handled, last }) {
    const horaire = {
        id: _id.toString(), action, ambiance, time, days: [...days], isEnabled, handled, nextTryAt: 0,
        last: last && { at: last.at, problem: last.problem ?? null },
    };
    horaires.set(horaire.id, horaire);
    return toHoraire(horaire);
}

const toHoraire = ({ id, action, ambiance, time, days, isEnabled, last }) =>
    ({ id, action, ambiance, time, days, isEnabled, last: last && { at: last.at.toISOString(), problem: last.problem } });

const weekday = (day) => new Date(day).getUTCDay() || 7;
const shiftDay = (day, days) => new Date(Date.parse(day) + days * DAY_MS).toISOString().slice(0, 10);

async function read(source) {
    const { action = 'ambiance', ambiance = null, time, days, isEnabled = true } = source ?? {};
    if (action !== 'ambiance' && action !== 'robot') fail(400, 'action : ambiance ou robot');
    if (action === 'ambiance' && typeof ambiance !== 'string') fail(400, "ambiance : l'identifiant d'une ambiance");
    if (action === 'robot' && ambiance !== null) fail(400, 'ambiance : null pour un horaire du robot');
    if (!Soleil.isMoment(time)) fail(400, 'Heure : HH:MM, ou sunrise ou sunset, à 180 minutes près (sunset+15)');
    if (!Array.isArray(days) || days.length === 0 || new Set(days).size !== days.length
        || !days.every((day) => Number.isInteger(day) && day >= 1 && day <= 7)) {
        fail(400, 'Jours : au moins un, de 1 (lundi) à 7 (dimanche)');
    }
    if (typeof isEnabled !== 'boolean') fail(400, 'isEnabled : true ou false');
    // Éteint, il s'enregistre quand même : c'est ainsi qu'on l'arrête.
    if (isEnabled) Soleil.requirePosition(time);
    if (action === 'ambiance' && !await Ambiance.exists(ambiance)) fail(400, "Cette ambiance n'existe plus");
    // L'heure déjà passée aujourd'hui attend le prochain jour : enregistrer ne lance jamais rien.
    return { action, ambiance, time, days: days.toSorted(), isEnabled, handled: momentOf(Date.now()) };
}

const byId = (id) => ({ _id: mongoose.isObjectIdOrHexString(id) ? id : null });
const found = (horaire) => horaire ?? fail(404, "Cet horaire n'existe plus");

exports.load = async function () {
    const saved = await Horaire.find().sort({ _id: 1 }).lean();
    horaires.clear();
    saved.forEach(keep);
};

exports.findAll = () => [...horaires.values()].map(toHoraire);

exports.create = async function (source) {
    const horaire = await read(source);
    if (horaires.size >= MAX_HORAIRES) fail(409, `${MAX_HORAIRES} horaires au plus`);
    return keep(await Horaire.create(horaire));
};

exports.replace = async function (id, source) {
    const horaire = await read(source);
    return keep(found(await Horaire.findOneAndUpdate(byId(id), { $set: horaire }, { returnDocument: 'after' }).lean()));
};

exports.remove = async function (id) {
    found(await Horaire.findOneAndDelete(byId(id)).lean());
    horaires.delete(id);
};

// Une ambiance supprimée emporte ses horaires.
exports.forgetAmbiance = async function (ambiance) {
    await Horaire.deleteMany({ ambiance });
    for (const horaire of horaires.values()) if (horaire.ambiance === ambiance) horaires.delete(horaire.id);
};

// Le moment prévu qui vient d'arriver et n'est pas encore réglé, ou null.
function dueMoment({ time, days, isEnabled, handled }, from, now) {
    if (!isEnabled) return null;
    // La veille aussi : le délai de retard peut passer minuit, et « 3 h après le coucher » aussi. Le lendemain : « 3 h avant
    // le lever ». Au passage à l'heure d'été, 02:30 n'existe pas, mais tombe bien entre 01:50 et 03:00.
    const today = now.slice(0, 10);
    const due = [today, shiftDay(today, -1), shiftDay(today, 1)]
        .filter((day) => days.includes(weekday(day)))
        .map((day) => Soleil.momentOn(day, time))
        .find((moment) => moment && moment > from && moment <= now);
    return due && due > handled ? due : null;
}

async function note(horaire, changes) {
    Object.assign(horaire, changes);
    const { handled, last } = horaire;
    try {
        // Seulement si personne ne l'a remplacé entre-temps.
        if (horaires.get(horaire.id) === horaire) await Horaire.updateOne({ _id: horaire.id }, { $set: { handled, last } });
    } catch (err) {
        // Gardé en mémoire : au pire, un redémarrage dans les dix minutes relance l'ambiance ou le robot.
        console.error(err);
    }
}

const NOT_LAUNCHED = { ambiance: 'Ambiance pas lancée', robot: 'Robot aspirateur pas lancé' };

// Chaque lancement réussit et rend ce qui n'a pas suivi (problem, ou null), ou lève une erreur : il sera réessayé.
const LAUNCHES = {
    async ambiance({ ambiance }, how, isRetry) {
        const result = await Ambiance.launch(ambiance, { how, isRetry });
        // Personne ne regarde : la porte continue d'essayer seule, comme au départ en mode absence.
        return { problem: Ambiance.problemOf(result), after: () => result.isDoorLocked === false && Porte.leave(how) };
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

async function launch(horaire, moment) {
    const at = new Date();
    const how = `Horaire : ${Soleil.textOf(horaire.time)}`;
    try {
        // Un essai toutes les 30 secondes : au journal, le premier échec et le succès, pas chaque essai.
        const { problem, after } = await LAUNCHES[horaire.action](horaire, how, horaire.failed === moment);
        await note(horaire, { handled: moment, last: { at, problem } });
        await after?.();
    } catch (err) {
        if (!err.status) {
            console.error(err);
            if (horaire.failed !== moment) Journal.note({ text: NOT_LAUNCHED[horaire.action], how, problem: 'Panne du serveur ou de sa base' });
        }
        horaire.failed = moment;
        horaire.nextTryAt = Date.now() + RETRY_MS;
        await note(horaire, { last: { at, problem: err.status ? err.message : 'Panne du serveur ou de sa base' } });
    }
}

// Lance ce dont l'heure est venue. Appelé chaque seconde par server.js, et pas par les échanges des cartes : une ambiance
// peut verrouiller la porte, une carte débranchée ne doit pas l'en empêcher.
exports.run = async function () {
    if (isRunning) return;
    isRunning = true;
    try {
        const now = momentOf(Date.now());
        const from = momentOf(Date.now() - LATE_MS);
        for (const horaire of [...horaires.values()]) {
            const moment = dueMoment(horaire, from, now);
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
    await Horaire.deleteMany({});
};
