// Une ambiance : un nom, l'état voulu de plusieurs lampes, et la porte à verrouiller ou non. En base, contrairement aux lampes :
// aucune carte ne la connaît.
const mongoose = require('mongoose');
const fail = require('../helpers/fail');
const Journal = require('./journal.model');
const Lumos = require('./lumos.model');
const Porte = require('./porte.model');

const MAX_AMBIANCES = 50;
const MAX_LAMPS = 64;
const MAX_NAME = 40;

const lampSchema = new mongoose.Schema({
    card: { type: String, required: true },
    id: { type: String, required: true },
    isActive: { type: Boolean, required: true },
    color: String,
    brightness: Number,
}, { _id: false, id: false });

const ambianceSchema = new mongoose.Schema({
    name: { type: String, required: true },
    lamps: [lampSchema],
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

const toAmbiance = ({ _id, name, lamps, locksDoor = false }) => ({
    id: _id.toString(),
    name,
    lamps: lamps.map(({ card, id, isActive, color, brightness }) => ({ card, id, isActive, color, brightness })),
    locksDoor,
});

// Ce que le client envoie, vérifié. Une lampe absente en ce moment est acceptée : sa carte peut être débranchée.
function read(source) {
    const name = typeof source?.name === 'string' ? source.name.trim() : '';
    if (name === '' || name.length > MAX_NAME) fail(400, `Nom : 1 à ${MAX_NAME} caractères`);
    const { lamps, locksDoor = false } = source;
    if (typeof locksDoor !== 'boolean') fail(400, 'locksDoor : true ou false');
    if (!Array.isArray(lamps) || lamps.length > MAX_LAMPS) fail(400, `Lampes : ${MAX_LAMPS} au plus`);
    if (lamps.length === 0 && !locksDoor) fail(400, 'Au moins une lampe, ou la porte à verrouiller');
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

// Ce qui n'a pas suivi un lancement, en une phrase, ou null.
exports.problemOf = ({ missed, isDoorLocked }) =>
    [missed.length > 0 && `Pas réglé : ${missed.map(Lumos.nameOf).join(', ')}`, isDoorLocked === false && 'La serrure ne répondait pas']
        .filter(Boolean).join('. ') || null;

// Donne l'ordre à chaque lampe, puis verrouille la porte si l'ambiance le veut. `missed` : les lampes qui n'ont pas suivi ;
// `isDoorLocked` : null si l'ambiance ne touche pas à la porte. by : comment et par qui, pour le journal ;
// isRetry : un échec y est déjà. follow : reçoit { name, lamps, missed } dès les ordres donnés ; celui qui le donne s'occupera des lampes
// injoignables, et le lancement n'échoue plus parce qu'aucune ne l'est.
exports.launch = async function (id, { isRetry = false, follow, ...by } = {}) {
    const { name, lamps, locksDoor } = toAmbiance(found(await Ambiance.findOne(byId(id)).lean()));
    const { ordered, missed } = Lumos.orderAll(lamps);
    follow?.({ name, lamps, missed });
    const isDoorLocked = locksDoor ? await lockDoor() : null;
    if (ordered === 0 && !isDoorLocked) {
        const problem = [lamps.length > 0 && "Aucune lampe de l'ambiance n'est joignable", locksDoor && "La porte n'est pas verrouillée : la serrure ne répond pas"]
            .filter(Boolean).join('. ');
        if (!isRetry) Journal.note({ ...by, text: `Ambiance « ${name} » pas lancée`, problem });
        if (!follow || lamps.length === 0) fail(409, problem);
        return { ordered, missed, isDoorLocked, problem };
    }
    const result = { ordered, missed, isDoorLocked };
    Journal.note({ ...by, text: `Ambiance « ${name} » lancée${isDoorLocked ? ', porte verrouillée' : ''}`, problem: exports.problemOf(result) });
    return result;
};
