// La porte. La verrouiller ne demande rien. L'ouvrir demande deux choses : la voix reconnue d'un administrateur (voix.model.js), puis,
// dans la minute, la confirmation de son téléphone (helpers/passkey.js). Être connecté ne suffit pour aucune des deux : avec la
// connexion automatique, quiconque joint l'API l'est.
// Elle se verrouille aussi seule : au départ en mode absence, et quelques minutes après chaque ouverture (`due`, plus bas).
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
const DEFAULT_LOCK_MINUTES = 5;
const MAX_LOCK_MINUTES = 60;
// La serrure n'a pas obéi au verrouillage automatique : réessayer après ce délai.
const LOCK_RETRY_MS = 10_000;
const ONLY_ID = 'maison';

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

const Reglage = mongoose.model('portes', new mongoose.Schema({
    _id: String,
    // null : jamais après une ouverture.
    lockAfterMinutes: Number,
    // L'échéance, pour qu'un redémarrage de l'API ne laisse pas la porte ouverte.
    lockAt: Date,
}, { versionKey: false }));

let lock = new SimulatedLock();
let lockAfterMinutes = DEFAULT_LOCK_MINUTES;
// Le verrouillage automatique à venir, ou null. problem : pourquoi le dernier essai a échoué, ou null.
let due = null;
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
        lastLocked = method === 'lock';
    } catch (err) {
        // Le détail reste dans le journal du serveur.
        console.error(err);
        fail(409, 'La serrure ne répond pas');
    }
}

const newDue = (at) => ({ at, nextTryAt: at, isRunning: false, problem: null });
const saveSettings = (changes) => Reglage.updateOne({ _id: ONLY_ID }, { $set: changes }, { upsert: true });

// La porte est verrouillée : l'échéance mine est tenue, sauf si une ouverture en a posé une autre entre-temps.
async function settle(mine) {
    if (!mine || due !== mine) return;
    due = null;
    try {
        await Reglage.updateOne({ _id: ONLY_ID, lockAt: mine.at }, { $set: { lockAt: null } });
    } catch (err) {
        // Au pire, un redémarrage verrouillera une porte déjà verrouillée.
        console.error(err);
    }
}

// L'échéance d'une porte ouverte maintenant, ou null. Maison vide : jamais « jamais ».
function nextLock(isAway) {
    const minutes = lockAfterMinutes ?? (isAway ? DEFAULT_LOCK_MINUTES : null);
    return minutes === null ? null : newDue(Date.now() + minutes * 60_000);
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
        lockAfterMinutes,
        lockAt: due && lastLocked !== true ? new Date(due.at).toISOString() : null,
        lockProblem: exports.lockProblem(),
        canOpen: isAdmin === true,
        phone: phone && { id: phone.id, addedAt: phone.addedAt },
        request: request && { challenge: request.challenge, person: request.person },
        openings: openings.map(({ at, person, isConfirmed }) => ({ at, person, isConfirmed })),
    };
};

exports.lock = async function () {
    const mine = due;
    await send('lock');
    await settle(mine);
};

exports.load = async function () {
    const saved = await Reglage.findById(ONLY_ID).lean();
    lockAfterMinutes = saved?.lockAfterMinutes === undefined ? DEFAULT_LOCK_MINUTES : saved.lockAfterMinutes;
    due = saved?.lockAt ? newDue(saved.lockAt.getTime()) : null;
};

exports.lockProblem = () => due?.problem ?? null;

// Verrouille si l'heure est venue. Appelé chaque seconde par server.js, et pas par les échanges des cartes comme les règles :
// une carte débranchée ne doit pas laisser la porte ouverte.
exports.run = async function () {
    const mine = due;
    if (!mine || mine.isRunning || Date.now() < mine.nextTryAt) return;
    mine.isRunning = true;
    try {
        await ask('lock');
        lastLocked = true;
        await settle(mine);
    } catch (err) {
        // Une seule fois au journal, pas à chaque essai.
        if (!mine.problem) console.error(err);
        mine.problem = 'La serrure ne répond pas';
        mine.nextTryAt = Date.now() + LOCK_RETRY_MS;
    } finally {
        mine.isRunning = false;
    }
};

// Tout le monde part : verrouiller maintenant, ou dès que la serrure répond. Sans attendre ici.
exports.leave = async function () {
    const mine = due = newDue(Date.now());
    exports.run();
    try {
        // Déjà verrouillée : rien à retenir.
        if (due === mine) await saveSettings({ lockAt: mine.at });
        if (due !== mine) await Reglage.updateOne({ _id: ONLY_ID, lockAt: mine.at }, { $set: { lockAt: null } });
    } catch (err) {
        console.error(err);
    }
};

exports.setLockAfter = async function (source, isAway) {
    const minutes = source?.lockAfterMinutes;
    if (minutes !== null && !(Number.isInteger(minutes) && minutes >= 1 && minutes <= MAX_LOCK_MINUTES)) {
        fail(400, `lockAfterMinutes : un nombre entier de 1 à ${MAX_LOCK_MINUTES}, ou null pour jamais`);
    }
    await saveSettings({ lockAfterMinutes: minutes });
    lockAfterMinutes = minutes;
    // Porte ouverte : le nouveau délai part de maintenant. Une échéance déjà passée (départ, serrure muette) tient toujours.
    if (due ? Date.now() < due.at : lastLocked === false) {
        due = nextLock(isAway);
        await saveSettings({ lockAt: due && due.at });
    }
};

// Une voix reconnue demande l'ouverture. person : le compte de cette voix, lu en base.
exports.request = async function (person) {
    const user = String(person._id);
    if (!person.isAdmin) fail(403, 'Seul un administrateur peut ouvrir la porte.');
    if (!await Telephone.exists({ _id: user })) fail(409, "Enregistrez d'abord votre téléphone, page Porte.");
    requests.set(user, { challenge: passkey.createChallenge(), person: person.pseudo, expiresAt: Date.now() + REQUEST_MS });
};

exports.cancel = (user) => requests.delete(user);

// isAway : le mode absence est actif.
exports.confirm = async function (user, source, isAway = false) {
    const phone = await Telephone.findById(user).lean();
    const request = pending(requests, user);
    if (!phone || !request) fail(409, 'Aucune ouverture à confirmer : redemandez à voix haute.');
    passkey.verify(source, request.challenge, phone);
    // Une confirmation n'ouvre qu'une fois. Rien d'asynchrone depuis la lecture de la demande.
    requests.delete(user);
    // Noter d'abord : base en panne, la porte reste fermée plutôt que de s'ouvrir sans trace.
    const opening = await Ouverture.create({ at: Date.now(), user, person: request.person, isConfirmed: false });
    // L'échéance aussi : si l'API s'arrête juste après, elle verrouillera en redémarrant.
    const mine = due = nextLock(isAway);
    await saveSettings({ lockAt: mine && mine.at });
    try {
        await send('unlock');
    } finally {
        // Un verrouillage parti pendant l'ouverture a pu passer avant elle. En échec aussi : la serrure a pu ouvrir sans le dire.
        if (mine && !due) {
            due = newDue(mine.at);
            await saveSettings({ lockAt: due.at });
        }
    }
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
    lockAfterMinutes = DEFAULT_LOCK_MINUTES;
    due = null;
    await Promise.all([Reglage.deleteMany({}), Telephone.deleteMany({}), Ouverture.deleteMany({})]);
};
