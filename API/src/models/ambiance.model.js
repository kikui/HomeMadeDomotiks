// Une ambiance : un nom, l'état voulu de plusieurs lampes, les prises à éteindre, et la porte à verrouiller ou non. En base, contrairement aux lampes :
// aucune carte ne la connaît.
const mongoose = require('mongoose');
const fail = require('../helpers/fail');
const Journal = require('./journal.model');
const Lumos = require('./lumos.model');
const Porte = require('./porte.model');
const Prise = require('./prise.model');

const MAX_AMBIANCES = 50;
const MAX_LAMPS = 64;
const MAX_PLUGS = 64;
const MAX_NAME = 40;

const lampSchema = new mongoose.Schema({
    card: { type: String, required: true },
    id: { type: String, required: true },
    isActive: { type: Boolean, required: true },
    color: String,
    brightness: Number,
}, { _id: false, id: false });

const plugSchema = new mongoose.Schema({
    card: { type: String, required: true },
    id: { type: String, required: true },
}, { _id: false, id: false });

const ambianceSchema = new mongoose.Schema({
    name: { type: String, required: true },
    lamps: [lampSchema],
    // Les prises à éteindre. Sans état, exprès : rien ici ne doit pouvoir vouloir dire « allumer » (prise.model.js).
    plugsOff: [plugSchema],
    // Un oui ou non, et rien d'autre : aucune valeur ne doit vouloir dire « ouvrir ». Ouvrir passe par la voix et le téléphone (porte.model.js).
    locksDoor: { type: Boolean, default: false },
});
// strength 2 : « Bonne nuit » et « bonne nuit » sont le même nom.
const BY_NAME = { locale: 'fr', strength: 2 };
// La même comparaison, sans la base.
const NAMES = new Intl.Collator('fr', { sensitivity: 'accent' });
exports.isSameName = (a, b) => NAMES.compare(a, b) === 0;
ambianceSchema.index({ name: 1 }, { unique: true, collation: BY_NAME });

const Ambiance = mongoose.model('ambiances', ambianceSchema);

const toAmbiance = ({ _id, name, lamps, plugsOff = [], locksDoor = false }) => ({
    id: _id.toString(),
    name,
    lamps: lamps.map(({ card, id, isActive, color, brightness }) => ({ card, id, isActive, color, brightness })),
    plugsOff: plugsOff.map(({ card, id }) => ({ card, id })),
    locksDoor,
});

// Une prise d'une ambiance s'éteint, rien d'autre : tout champ de plus (« isActive ») est refusé plutôt qu'ignoré.
function readPlugsOff(plugsOff = []) {
    if (!Array.isArray(plugsOff) || plugsOff.length > MAX_PLUGS) fail(400, `Prises à éteindre : ${MAX_PLUGS} au plus`);
    const seen = new Set();
    return plugsOff.map((plug) => {
        const { card, id, ...rest } = plug ?? {};
        if (!Lumos.isId(card) || !Lumos.isId(id)) fail(400, 'plugsOff.card et plugsOff.id : 1 à 32 caractères parmi a-z, 0-9 et -');
        if (Object.keys(rest).length > 0) fail(400, 'plugsOff : card et id seulement, une ambiance ne fait qu’éteindre une prise');
        if (seen.has(`${card}/${id}`)) fail(400, `Prise « ${card}/${id} » en double`);
        seen.add(`${card}/${id}`);
        return { card, id };
    });
}

// Ce que le client envoie, vérifié. Une lampe ou une prise absente en ce moment est acceptée : sa carte peut être débranchée.
function read(source) {
    const name = typeof source?.name === 'string' ? source.name.trim() : '';
    if (name === '' || name.length > MAX_NAME) fail(400, `Nom : 1 à ${MAX_NAME} caractères`);
    const { lamps, locksDoor = false } = source;
    const plugsOff = readPlugsOff(source.plugsOff);
    if (typeof locksDoor !== 'boolean') fail(400, 'locksDoor : true ou false');
    if (!Array.isArray(lamps) || lamps.length > MAX_LAMPS) fail(400, `Lampes : ${MAX_LAMPS} au plus`);
    if (lamps.length === 0 && plugsOff.length === 0 && !locksDoor) fail(400, 'Au moins une lampe, une prise à éteindre ou la porte à verrouiller');
    const seen = new Set();
    return {
        name,
        lamps: lamps.map((lamp) => {
            const { card, id } = lamp ?? {};
            if (!Lumos.isId(card) || !Lumos.isId(id)) fail(400, 'lamps.card et lamps.id : 1 à 32 caractères parmi a-z, 0-9 et -');
            if (seen.has(`${card}/${id}`)) fail(400, `Lampe « ${card}/${id} » en double`);
            seen.add(`${card}/${id}`);
            const settings = Lumos.readSettings(lamp, 'lamps.');
            if (settings.isActive === undefined) fail(400, 'lamps.isActive : true ou false');
            return { card, id, ...settings };
        }),
        plugsOff,
        locksDoor,
    };
}

async function save(name, write) {
    try {
        return await write();
    } catch (err) {
        if (err.code === 11000) fail(409, `Une ambiance s'appelle déjà « ${name} »`);
        throw err;
    }
}

// Un identifiant mal formé ne désigne aucune ambiance.
const byId = (id) => ({ _id: mongoose.isObjectIdOrHexString(id) ? id : null });
const found = (ambiance) => ambiance ?? fail(404, "Cette ambiance n'existe plus");

// Pour remettre des réglages enregistrés (reglages.model.js) : tout y est vérifié avant de rien changer.
Object.assign(exports, { read, MAX: MAX_AMBIANCES });

exports.init = () => Ambiance.init();
exports.clear = () => Ambiance.deleteMany({});

exports.findAll = async () => (await Ambiance.find().sort({ name: 1 }).collation(BY_NAME).lean()).map(toAmbiance);

exports.exists = async (id) => await Ambiance.exists(byId(id)) !== null;

// Son nom, ou null si elle n'existe plus.
exports.nameOf = async (id) => (await Ambiance.findOne(byId(id), 'name').lean())?.name ?? null;

exports.create = async function (source) {
    const ambiance = read(source);
    if (await Ambiance.countDocuments() >= MAX_AMBIANCES) fail(409, `${MAX_AMBIANCES} ambiances au plus`);
    return toAmbiance(await save(ambiance.name, () => Ambiance.create(ambiance)));
};

// Remplace tout : une lampe absente de la liste sort de l'ambiance.
exports.replace = async function (id, source) {
    const ambiance = read(source);
    return toAmbiance(found(await save(ambiance.name, () =>
        Ambiance.findOneAndReplace(byId(id), ambiance, { returnDocument: 'after' }).lean())));
};

exports.remove = async function (id) {
    found(await Ambiance.findOneAndDelete(byId(id)).lean());
};

// false : la serrure n'a pas obéi. Les lampes, elles, sont déjà parties.
async function lockDoor() {
    try {
        await Porte.lock();
        return true;
    } catch (err) {
        if (!err.status) throw err;
        return false;
    }
}

// Une lampe ou une prise (isPlug) d'un lancement.
exports.targetNameOf = (target) => (target.isPlug ? Prise : Lumos).nameOf(target);

// Éteint chaque prise ; celles qui n'ont pas pu sont rendues, comme par Lumos.orderAll.
function stopPlugs(plugs) {
    const missed = [];
    for (const { card, id } of plugs) {
        try {
            Prise.order(card, id, { isActive: false });
        } catch (err) {
            if (!err.status) throw err;
            missed.push({ card, id, isPlug: true, message: err.message });
        }
    }
    return missed;
}

// Ce qui n'a pas suivi un lancement, en une phrase, ou null.
exports.problemOf = ({ missed, isDoorLocked }) =>
    [missed.length > 0 && `Pas réglé : ${missed.map(exports.targetNameOf).join(', ')}`, isDoorLocked === false && 'La serrure ne répondait pas']
        .filter(Boolean).join('. ') || null;

const NONE = { 1: 'Aucune lampe', 2: 'Aucune prise', 3: 'Aucune lampe ni prise' };

// Donne l'ordre à chaque lampe, éteint ses prises, puis verrouille la porte si l'ambiance le veut. `missed` : ce qui n'a pas suivi, `isPlug` pour une prise ;
// `isDoorLocked` : null si l'ambiance ne touche pas à la porte. by : comment et par qui, pour le journal ;
// isRetry : un échec y est déjà. follow : reçoit { name, targets, missed } dès les ordres donnés ; celui qui le donne s'occupera de ce qui est
// injoignable, et le lancement n'échoue plus parce que rien ne répond.
exports.launch = async function (id, { isRetry = false, follow, ...by } = {}) {
    const { name, lamps, plugsOff, locksDoor } = toAmbiance(found(await Ambiance.findOne(byId(id)).lean()));
    const targets = [...lamps, ...plugsOff.map((plug) => ({ ...plug, isPlug: true, isActive: false }))];
    const missed = [...Lumos.orderAll(lamps).missed, ...stopPlugs(plugsOff)];
    const ordered = targets.length - missed.length;
    follow?.({ name, targets, missed });
    const isDoorLocked = locksDoor ? await lockDoor() : null;
    if (ordered === 0 && !isDoorLocked) {
        const problem = [targets.length > 0 && `${NONE[(lamps.length > 0) + 2 * (plugsOff.length > 0)]} de l'ambiance n'est joignable`, locksDoor && "La porte n'est pas verrouillée : la serrure ne répond pas"]
            .filter(Boolean).join('. ');
        if (!isRetry) Journal.note({ ...by, text: `Ambiance « ${name} » pas lancée`, problem });
        if (!follow || targets.length === 0) fail(409, problem);
        return { ordered, missed, isDoorLocked, problem };
    }
    const result = { ordered, missed, isDoorLocked };
    Journal.note({ ...by, text: `Ambiance « ${name} » lancée${isDoorLocked ? ', porte verrouillée' : ''}`, problem: exports.problemOf(result) });
    return result;
};
