const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const config = require('../../config');
const fail = require('../helpers/fail');
const Porte = require('../models/porte.model');
const User = require('../models/user.model');
const Voix = require('../models/voix.model');
const { userMapper } = require('../mappers/user.mapper');

const DAY_MS = 24 * 60 * 60 * 1000;
// « Rester connecté » : l'application installée sur un téléphone ne redemande le mot de passe qu'une fois par mois.
const REMEMBERED_MS = 30 * DAY_MS;
const WRONG_CREDENTIALS = 'Email or Password is wrong';
const MIN_PASSWORD = 8;
const MAX_NAME = 40;
const MAX_EMAIL = 254;

// extra : ce que le jeton dit de plus que le compte.
const createToken = (user, expiresAt, extra) =>
    jwt.sign({ id: user._id.toString(), isAdmin: user.isAdmin, session: user.session, expiresAt, ...extra }, config.TOKEN_SECRET);

const sendToken = (res, user, extra, lifetime = DAY_MS) => {
    const token = createToken(user, Date.now() + lifetime, extra);
    res.header('auth-token', token).send({ token, user: userMapper(user) });
};

const isFilledString = (value) => typeof value === 'string' && value !== '';

// Rend le mot de passe haché.
function hashPassword(password) {
    if (!isFilledString(password) || password.length < MIN_PASSWORD) fail(400, `Le mot de passe doit avoir au moins ${MIN_PASSWORD} caractères.`);
    // bcrypt ignorerait la fin sans rien dire.
    if (bcrypt.truncates(password)) fail(400, 'Ce mot de passe est trop long.');
    return bcrypt.hash(password, 10);
}

// Toujours un compte simple : un administrateur ne se crée que sur le serveur (npm run creer-admin), voir la porte.
exports.create = async function (req, res) {
    const { password, ...source } = req.body || {};
    const [email, pseudo] = [source.email, source.pseudo].map((value) => typeof value === 'string' ? value.trim() : '');
    if (email.length > MAX_EMAIL || !/^[^\s@]+@[^\s@]+$/.test(email)) fail(400, 'Cette adresse e-mail n’est pas valable.');
    if (!pseudo || pseudo.length > MAX_NAME) fail(400, `Il faut un nom, de ${MAX_NAME} caractères au plus.`);
    const hash = await hashPassword(password);
    try {
        res.send(await User.createUser(email, pseudo, hash));
    } catch (err) {
        if (err.code === 11000) fail(409, 'Cette adresse e-mail a déjà un compte.');
        throw err;
    }
};

exports.login = async function (req, res) {
    const { email, password, remember } = req.body || {};
    if (!isFilledString(email) || !isFilledString(password)) return res.status(400).send(WRONG_CREDENTIALS);

    const user = await User.findUserByEmail(email);
    if (!user || !(await bcrypt.compare(password, user.password))) return res.status(400).send(WRONG_CREDENTIALS);

    sendToken(res, user, {}, remember === true ? REMEMBERED_MS : DAY_MS);
};

// Sans mot de passe, le compte du premier administrateur, si le serveur l'autorise.
exports.autoLogin = async function (req, res) {
    // Aucun autre site ouvert dans le même navigateur ne doit obtenir ce jeton : pas de CORS ici, et un refus si le navigateur
    // dit que la demande vient d'ailleurs (un proxy pourrait remettre l'en-tête CORS).
    res.removeHeader('Access-Control-Allow-Origin');
    if ((req.get('Sec-Fetch-Site') || 'same-origin') !== 'same-origin') fail(403, 'Demande venue d’un autre site');
    if (!config.CONNEXION_AUTO) fail(403, 'Connexion automatique désactivée');
    const user = await User.findFirstAdmin();
    if (!user) fail(409, "Aucun compte administrateur : le créer d'abord sur le serveur (npm run creer-admin)");
    sendToken(res, user, { isAuto: true });
};

exports.getAll = async function (req, res) {
    res.send({ users: await User.findAll() });
};

// Le compte connecté, pour lui-même.
exports.getMine = async function (req, res) {
    const user = await User.findById(req.user.id);
    if (!user) fail(404, 'Ce compte n’existe plus.');
    res.send(userMapper(user));
};

// L'identifiant de l'adresse, écrit comme dans les jetons : MongoDB accepte aussi les majuscules, une comparaison non.
function readId({ params: { id } }) {
    if (!mongoose.isObjectIdOrHexString(id)) fail(404, 'Ce compte n’existe plus.');
    return id.toLowerCase();
}

// Le changement déconnecte ce compte partout ; pour le sien, la réponse donne un jeton neuf à l'appareil qui l'a demandé.
exports.setPassword = async function (req, res) {
    const id = readId(req);
    const isMine = id === req.user.id;
    // Avant de lire la base : un compte simple n'apprend pas quels comptes existent.
    if (!isMine && !req.user.isAdmin) fail(403, 'Vous ne pouvez changer que votre propre mot de passe.');
    const { password, current } = req.body || {};
    const user = await User.findById(id);
    if (!user) fail(404, 'Ce compte n’existe plus.');
    // Avec la connexion automatique, quiconque joint l'API est administrateur : il ne doit ni garder un accès une fois cette connexion
    // retirée, ni entrer dans le compte d'un autre administrateur pour y enregistrer sa voix et son téléphone, et ouvrir la porte.
    if (isMine && !(isFilledString(current) && await bcrypt.compare(current, user.password))) {
        fail(403, 'Le mot de passe actuel n’est pas le bon.');
    }
    if (!isMine && user.isAdmin) fail(403, 'Seul cet administrateur peut changer son mot de passe.');
    const changed = await User.setPassword(id, await hashPassword(password));
    if (!changed) fail(404, 'Ce compte n’existe plus.');
    const { expiresAt, isAuto } = req.user;
    res.set('Cache-Control', 'no-store').send({ token: isMine ? createToken(changed, expiresAt, isAuto && { isAuto }) : null });
};

exports.remove = async function (req, res) {
    const id = readId(req);
    // Il reste ainsi toujours un administrateur : celui qui supprime.
    if (id === req.user.id) fail(409, 'Vous ne pouvez pas supprimer votre propre compte.');
    await User.deleteUser(id, req.user.id, async () => {
        await Voix.forget(id);
        await Porte.forgetPhone(id);
    });
    res.sendStatus(204);
};
