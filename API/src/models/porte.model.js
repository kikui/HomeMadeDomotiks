// La porte. La verrouiller ne demande rien. L'ouvrir demande deux choses : la voix reconnue d'un administrateur (voix.model.js), puis,
// dans la minute, la confirmation de son téléphone (helpers/passkey.js). Être connecté ne suffit pour aucune des deux : avec la
// connexion automatique, quiconque joint l'API l'est.
const mongoose = require('mongoose');
const answer = require('../helpers/answer');
const fail = require('../helpers/fail');
const passkey = require('../helpers/passkey');
const { SimulatedLock } = require('../serrures/simule');

// Moins que ce qu'attend la page (5 s).
const ANSWER_MS = 4000;
const REQUEST_MS = 60_000;
const SETUP_MS = 5 * 60_000;
const SHOWN = 20;

// Un seul téléphone par compte (_id) : en changer demande l'accord de l'ancien, ou le script du serveur.
const Telephone = mongoose.model('telephones', new mongoose.Schema({
    _id: String,
    id: { type: String, required: true },
    publicKey: { type: String, required: true },
    origin: { type: String, required: true },
    addedAt: { type: Date, required: true },
}, { versionKey: false, id: false }));

const Ouverture = mongoose.model('ouvertures', new mongoose.Schema({
    at: { type: Date, required: true, index: true },
    user: { type: String, required: true },
    person: String,
    // false : l'ordre est parti, la serrure n'a pas répondu.
    isConfirmed: { type: Boolean, required: true },
}, { versionKey: false }));

let lock = new SimulatedLock();
let lastLocked = null;
// En mémoire : un redémarrage les oublie, il suffit de redemander. user → { challenge, person, expiresAt }
const requests = new Map();
// Les défis pour enregistrer ou retirer un téléphone : user → { challenge, expiresAt }
const setups = new Map();

const ask = (method) => answer(() => lock[method](), ANSWER_MS, `serrure, ${method}()`);

function pending(store, user) {
    const found = store.get(user);
    if (found && Date.now() < found.expiresAt) return found;
    store.delete(user);
    return null;
}

async function send(method) {
    try {
        await ask(method);
    } catch (err) {
        // Le détail reste dans le journal du serveur.
        console.error(err);
        fail(409, 'La serrure ne répond pas');
    }
}

// Un compte simple ne voit que l'état de la porte et ses propres ouvertures.
exports.get = async function ({ id: user, isAdmin }) {
    let isOnline = true;
    try {
        lastLocked = (await ask('read')).isLocked;
    } catch {
        isOnline = false;
    }
    const phone = isAdmin ? await Telephone.findById(user).lean() : null;
    const request = isAdmin ? pending(requests, user) : null;
    const openings = await Ouverture.find(isAdmin ? {} : { user }).sort({ at: -1 }).limit(SHOWN).lean();
    return {
        name: lock.name,
        isSimulated: lock.isSimulated,
        isLocked: lastLocked,
        isOnline,
        canOpen: isAdmin === true,
        phone: phone && { id: phone.id, addedAt: phone.addedAt },
        request: request && { challenge: request.challenge, person: request.person },
        openings: openings.map(({ at, person, isConfirmed }) => ({ at, person, isConfirmed })),
    };
};

exports.lock = () => send('lock');

// Une voix reconnue demande l'ouverture. person : le compte de cette voix, lu en base.
exports.request = async function (person) {
    const user = String(person._id);
    if (!person.isAdmin) fail(403, 'Seul un administrateur peut ouvrir la porte.');
    if (!await Telephone.exists({ _id: user })) fail(409, "Enregistrez d'abord votre téléphone, page Porte.");
    requests.set(user, { challenge: passkey.createChallenge(), person: person.pseudo, expiresAt: Date.now() + REQUEST_MS });
};

exports.cancel = (user) => requests.delete(user);

exports.confirm = async function (user, source) {
    const phone = await Telephone.findById(user).lean();
    const request = pending(requests, user);
    if (!phone || !request) fail(409, 'Aucune ouverture à confirmer : redemandez à voix haute.');
    passkey.verify(source, request.challenge, phone);
    // Une confirmation n'ouvre qu'une fois. Rien d'asynchrone depuis la lecture de la demande.
    requests.delete(user);
    // Noter d'abord : base en panne, la porte reste fermée plutôt que de s'ouvrir sans trace.
    const opening = await Ouverture.create({ at: Date.now(), user, person: request.person, isConfirmed: false });
    await send('unlock');
    await Ouverture.updateOne({ _id: opening._id }, { isConfirmed: true });
};

exports.createSetup = function (user) {
    const challenge = passkey.createChallenge();
    setups.set(user, { challenge, expiresAt: Date.now() + SETUP_MS });
    return challenge;
};

function takeSetup(user) {
    const setup = pending(setups, user);
    if (!setup) fail(409, 'Trop tard : recommencez.');
    setups.delete(user);
    return setup.challenge;
}

exports.addPhone = async function (user, source) {
    const key = passkey.readNewKey(source, takeSetup(user));
    try {
        // create, jamais une mise à jour : un second téléphone ne remplace pas le premier.
        await Telephone.create({ _id: user, ...key, addedAt: Date.now() });
    } catch (err) {
        if (err.code === 11000) fail(409, "Un téléphone est déjà enregistré ; retirez-le d'abord, depuis ce téléphone.");
        throw err;
    }
};

exports.removePhone = async function (user, source) {
    const challenge = takeSetup(user);
    const phone = await Telephone.findById(user).lean();
    if (!phone) fail(404, 'Aucun téléphone enregistré.');
    passkey.verify(source, challenge, phone);
    await exports.forgetPhone(user);
};

// Sans l'accord du téléphone (perdu, cassé) : seulement depuis le serveur, scripts/oublier-telephone.js. Rend s'il y en avait un.
exports.forgetPhone = async function (user) {
    requests.delete(user);
    return (await Telephone.deleteOne({ _id: user })).deletedCount > 0;
};

// Pour les tests.
exports.use = (other) => { lock = other; lastLocked = null; };
exports.clear = async function () {
    exports.use(new SimulatedLock());
    requests.clear();
    setups.clear();
    await Promise.all([Telephone.deleteMany({}), Ouverture.deleteMany({})]);
};
