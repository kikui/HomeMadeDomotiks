// Une ambiance : un nom et l'état voulu de plusieurs lampes. En base, contrairement aux lampes : aucune carte ne la connaît.
const mongoose = require('mongoose');
const fail = require('../helpers/fail');
const Lumos = require('./lumos.model');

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
});
// strength 2 : « Bonne nuit » et « bonne nuit » sont le même nom.
const BY_NAME = { locale: 'fr', strength: 2 };
ambianceSchema.index({ name: 1 }, { unique: true, collation: BY_NAME });

const Ambiance = mongoose.model('ambiances', ambianceSchema);

const toAmbiance = ({ _id, name, lamps }) => ({
    id: _id.toString(),
    name,
    lamps: lamps.map(({ card, id, isActive, color, brightness }) => ({ card, id, isActive, color, brightness })),
});

// Ce que le client envoie, vérifié. Une lampe absente en ce moment est acceptée : sa carte peut être débranchée.
function read(source) {
    const name = typeof source?.name === 'string' ? source.name.trim() : '';
    if (name === '' || name.length > MAX_NAME) fail(400, `Nom : 1 à ${MAX_NAME} caractères`);
    const lamps = source.lamps;
    if (!Array.isArray(lamps) || lamps.length === 0 || lamps.length > MAX_LAMPS) fail(400, `Lampes : 1 à ${MAX_LAMPS}`);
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

exports.init = () => Ambiance.init();
exports.clear = () => Ambiance.deleteMany({});

exports.findAll = async () => (await Ambiance.find().sort({ name: 1 }).collation(BY_NAME).lean()).map(toAmbiance);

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

// Donne l'ordre à chaque lampe. Une lampe injoignable n'empêche pas les autres : elle est rendue dans `missed`.
exports.launch = async function (id) {
    const { lamps } = toAmbiance(found(await Ambiance.findOne(byId(id)).lean()));
    const missed = [];
    for (const { card, id: lamp, ...settings } of lamps) {
        try {
            Lumos.order(card, lamp, settings);
        } catch (err) {
            if (!err.status) throw err;
            missed.push({ card, id: lamp, message: err.message });
        }
    }
    if (missed.length === lamps.length) fail(409, "Aucune lampe de l'ambiance n'est joignable");
    return { ordered: lamps.length - missed.length, missed };
};
