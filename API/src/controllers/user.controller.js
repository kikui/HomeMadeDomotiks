const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const config = require('../../config');
const fail = require('../helpers/fail');
const User = require('../models/user.model');
const { userMapper } = require('../mappers/user.mapper');

const DAY_MS = 24 * 60 * 60 * 1000;
// « Rester connecté » : l'application installée sur un téléphone ne redemande le mot de passe qu'une fois par mois.
const REMEMBERED_MS = 30 * DAY_MS;
const WRONG_CREDENTIALS = 'Email or Password is wrong';

// extra : ce que le jeton dit de plus que le compte.
const sendToken = (res, user, extra, lifetime = DAY_MS) => {
    const token = jwt.sign(
        { id: user._id.toString(), isAdmin: user.isAdmin, expiresAt: Date.now() + lifetime, ...extra },
        config.TOKEN_SECRET
    );
    res.header('auth-token', token).send({ token, user: userMapper(user) });
};

const isFilledString = (value) => typeof value === 'string' && value !== '';

// Express 5 passe seul au gestionnaire d'erreurs une promesse rejetée.
exports.create = async function (req, res) {
    const { email, pseudo, password } = req.body || {};
    if (!isFilledString(email) || !isFilledString(password)) {
        return res.status(400).send('Email and Password are required');
    }
    try {
        const user = await User.createUser(email, pseudo, await bcrypt.hash(password, 10));
        res.send(user);
    } catch (err) {
        if (err.code === 11000) return res.status(409).send('Email already used');
        if (err.name === 'ValidationError') return res.status(400).send(err.message);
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
