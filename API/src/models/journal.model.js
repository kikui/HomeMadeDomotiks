// Le journal de la maison : ce qui s'est passé seul ou par quelqu'un, et ce qui a échoué. En base, effacé après 8 jours : il dit
// quand la maison est vide. Noter ne fait jamais attendre ni échouer l'action notée ; base arrêtée, les lignes attendent en mémoire.
const mongoose = require('mongoose');
const fail = require('../helpers/fail');
const User = require('./user.model');

const KEEP_MS = 8 * 24 * 60 * 60_000;
const RETRY_MS = 10_000;
const MAX_PENDING = 500;
const DEFAULT_SHOWN = 100;
const MAX_SHOWN = 2000;

const eventSchema = new mongoose.Schema({
    at: { type: Date, required: true },
    // Ce qui s'est passé : « Porte ouverte ».
    text: { type: String, required: true },
    // Comment : « Au doigt », « Horaire : 23:00 ».
    how: { type: String, default: null },
    // Le compte qui l'a fait, s'il est connu. Son nom est lu à l'affichage : un compte supprimé n'en laisse pas ici.
    user: { type: String, default: null },
    // Ce qui n'a pas suivi, ou null.
    problem: { type: String, default: null },
    // Pour les administrateurs et ce compte seulement.
    isPrivate: { type: Boolean, default: false },
    // Seulement le comment (how) : la porte verrouillée se voit de tous, « après une ouverture » non.
    isHowPrivate: { type: Boolean, default: false },
}, { versionKey: false });
eventSchema.index({ at: 1 }, { expireAfterSeconds: KEEP_MS / 1000 });

const Event = mongoose.model('evenements', eventSchema);

// Pas encore en base : id → ligne.
const pending = new Map();
let flushing = null;
let retry = null;

async function write() {
    while (pending.size > 0) {
        if (mongoose.connection.readyState !== mongoose.ConnectionStates.connected) throw new Error('base injoignable');
        const lines = [...pending];
        // Et non insertMany : après un échec à moitié passé, réessayer n'écrit rien deux fois.
        await Event.bulkWrite(lines.map(([, { _id, ...line }]) => ({ updateOne: { filter: { _id }, update: { $set: line }, upsert: true } })));
        for (const [id] of lines) pending.delete(id);
    }
}

// Met en base ce qui attend. Ne lève jamais d'erreur.
exports.flush = () => flushing ??= write().catch((err) => {
    // Une seule fois au journal du serveur, pas à chaque essai.
    if (!retry) console.error('Journal de la maison pas encore enregistré :', err.message);
    clearTimeout(retry);
    retry = setTimeout(exports.flush, RETRY_MS).unref();
}).then(() => {
    flushing = null;
    if (pending.size === 0) {
        clearTimeout(retry);
        retry = null;
    }
});

// at : quand c'est arrivé, si on ne le note qu'après.
exports.note = function ({ at = new Date(), text, how = null, user = null, problem = null, isPrivate = false, isHowPrivate = false }) {
    const _id = new mongoose.Types.ObjectId();
    pending.set(String(_id), { _id, at, text, how, user: user && String(user), problem, isPrivate, isHowPrivate });
    if (pending.size > MAX_PENDING) pending.delete(pending.keys().next().value);
    exports.flush();
};

// Un geste dans l'application, pour note(). Connecté sans mot de passe : personne ne sait qui tient l'appareil.
exports.touchedBy = ({ id, isAuto }) => ({ how: 'Au doigt', user: isAuto ? null : id });

async function namesOf(users) {
    const known = [...new Set(users)].filter((id) => mongoose.isObjectIdOrHexString(id));
    return new Map((await User.find({ _id: { $in: known } }, 'pseudo').lean()).map(({ _id, pseudo }) => [String(_id), pseudo]));
}

// Les dernières lignes que ce compte peut voir, la plus récente d'abord. Un compte simple n'apprend pas qui d'autre a fait quoi.
exports.read = async function ({ id: user, isAdmin }, { limit = DEFAULT_SHOWN, failed } = {}) {
    const count = Number(limit);
    if (!Number.isInteger(count) || count < 1 || count > MAX_SHOWN) fail(400, `limit : un nombre entier de 1 à ${MAX_SHOWN}`);
    if (failed !== undefined && failed !== '1') fail(400, 'failed : 1, ou rien');
    // La mémoire d'abord : une ligne enregistrée pendant la lecture de la base serait sinon perdue entre les deux.
    const waiting = [...pending.values()]
        .filter((line) => (isAdmin || !line.isPrivate || line.user === user) && (!failed || line.problem !== null));
    const saved = await Event.find({
        at: { $gte: new Date(Date.now() - KEEP_MS) },
        ...(!isAdmin && { $or: [{ isPrivate: false }, { user }] }),
        ...(failed && { problem: { $ne: null } }),
    }).sort({ at: -1, _id: -1 }).limit(count + 1).lean();
    const lines = [...new Map([...saved, ...waiting].map((line) => [String(line._id), line])).values()]
        .sort((a, b) => b.at - a.at || (String(a._id) < String(b._id) ? 1 : -1));
    const shown = lines.slice(0, count);
    const canName = (line) => line.user && (isAdmin || line.user === user);
    const names = await namesOf(shown.filter(canName).map((line) => line.user));
    return {
        events: shown.map((line) => ({
            id: String(line._id), at: line.at.toISOString(), text: line.text, how: line.isHowPrivate && !canName(line) && !isAdmin ? null : line.how,
            person: canName(line) ? names.get(line.user) ?? null : null, problem: line.problem,
        })),
        hasMore: lines.length > count && count < MAX_SHOWN,
    };
};

// Les lignes de from à to (ms), la plus ancienne d'abord, sans dire qui : { lines: [{ at, text, how, problem }], isCut (les plus anciennes manquent) }. Pas pour un administrateur :
// rien de ce qui touche à l'ouverture de la porte, pas même ses propres demandes.
exports.findBetween = async function (from, to, { isAdmin }) {
    // La mémoire d'abord, comme dans read.
    const waiting = [...pending.values()].filter((line) => line.at >= from && line.at <= to && (isAdmin || !line.isPrivate));
    const saved = await Event.find({ at: { $gte: new Date(Math.max(from, Date.now() - KEEP_MS)), $lte: new Date(to) }, ...(!isAdmin && { isPrivate: false }) })
        .sort({ at: -1, _id: -1 }).limit(MAX_SHOWN + 1).lean();
    const lines = [...new Map([...saved, ...waiting].map((line) => [String(line._id), line])).values()]
        .sort((a, b) => b.at - a.at || (String(a._id) < String(b._id) ? 1 : -1));
    return {
        lines: lines.slice(0, MAX_SHOWN).reverse().map(({ at, text, how, problem, isHowPrivate }) => ({ at: at.getTime(), text, how: isHowPrivate && !isAdmin ? null : how, problem })),
        isCut: lines.length > MAX_SHOWN,
    };
};

exports.KEEP_MS = KEEP_MS;
exports.init = () => Event.init();
exports.clear = async function () {
    await flushing;
    pending.clear();
    await Event.deleteMany({});
};
