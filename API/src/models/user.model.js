const mongoose = require('mongoose');
const fail = require('../helpers/fail');
const { userMapper } = require('../mappers/user.mapper');

const userSchema = new mongoose.Schema({
    uid: mongoose.Schema.ObjectId,
    pseudo: String,
    email: { type: String, required: true, unique: true },
    password: { type: String, required: true },
    isAdmin: { type: Boolean, default: false },
    // Monte d'un à chaque changement de mot de passe : un jeton qui porte un autre numéro ne vaut plus rien.
    session: { type: Number, default: 0 },
});

const User = mongoose.model('users', userSchema);

// Ce que chaque requête vérifie (helpers/user.middleware.js), recopié en mémoire : une panne de la base ne doit pas empêcher
// d'allumer une lampe. id → { isAdmin, session }
const accounts = new Map();
// Les comptes supprimés, ou en train de l'être : refusés avant même que la base ait répondu.
const removed = new Set();

function keep(user) {
    const account = { isAdmin: user.isAdmin, session: user.session };
    accounts.set(String(user._id), account);
    return account;
}

User.load = async () => { (await User.find()).forEach(keep); };

// Le compte d'un jeton, tel qu'il est maintenant : { isAdmin, session }, ou null s'il n'existe plus.
User.access = async function (id) {
    if (!accounts.has(id) && !removed.has(id) && mongoose.isObjectIdOrHexString(id)) {
        // Créé depuis le démarrage par un autre processus (npm run creer-admin).
        const user = await User.findById(id);
        // Un mot de passe a pu changer pendant la lecture : ce qui est déjà noté est plus récent.
        if (user && !accounts.has(id)) keep(user);
    }
    return removed.has(id) ? null : accounts.get(id) ?? null;
};

// password : déjà haché (bcrypt), jamais en clair.
User.createUser = async (email, pseudo, password, isAdmin = false) => {
    const user = await User.create({ email, pseudo, password, isAdmin });
    keep(user);
    return userMapper(user);
};

User.findAll = async () => (await User.find()).map(userMapper);

// Rend le document complet (mot de passe haché compris), ou null.
User.findUserByEmail = (email) => User.findOne({ email: String(email) });

// Le plus ancien administrateur (un _id commence par sa date de création), ou null.
User.findFirstAdmin = () => User.findOne({ isAdmin: true }).sort({ _id: 1 });

// password : déjà haché. Rend le document à jour, ou null ; tous les jetons donnés avant sont refusés.
User.setPassword = async function (id, password) {
    const user = await User.findOneAndUpdate({ _id: id }, { $set: { password }, $inc: { session: 1 } }, { returnDocument: 'after' });
    if (user) keep(user);
    return user;
};

// by : l'administrateur qui supprime ; clean : efface ce que le compte possède ailleurs (voix, téléphone).
User.deleteUser = async function (_id, by, clean = async () => {}) {
    const id = String(_id);
    // Rien d'asynchrone jusqu'à removed.add : deux administrateurs qui se suppriment l'un l'autre ne réussissent pas tous les deux.
    if (removed.has(by)) fail(401, 'Ce compte vient d’être supprimé.');
    if (removed.has(id)) fail(404, 'Ce compte n’existe plus.');
    removed.add(id);
    try {
        // Le compte en dernier : si la base tombe en route, il reste dans la liste, à supprimer de nouveau.
        await clean();
        if ((await User.deleteOne({ _id: id })).deletedCount === 0) fail(404, 'Ce compte n’existe plus.');
        accounts.delete(id);
    } catch (err) {
        removed.delete(id);
        throw err;
    }
};

// Pour les tests. known : des comptes sans base, { id: isAdmin }.
User.trust = (known) => Object.entries(known).forEach(([_id, isAdmin]) => keep({ _id, isAdmin, session: 0 }));
User.restart = () => {
    accounts.clear();
    removed.clear();
};
User.clear = async () => {
    User.restart();
    await User.deleteMany({});
};

module.exports = User;
