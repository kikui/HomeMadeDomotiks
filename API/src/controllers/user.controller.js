const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const config = require('../../config');
const User = require('../models/user.model');
const { userMapper } = require('../mappers/user.mapper');

const TOKEN_LIFETIME_MS = 24 * 60 * 60 * 1000;
const WRONG_CREDENTIALS = 'Email or Password is wrong';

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
    const { email, password } = req.body || {};
    if (!isFilledString(email) || !isFilledString(password)) return res.status(400).send(WRONG_CREDENTIALS);

    const user = await User.findUserByEmail(email);
    if (!user || !(await bcrypt.compare(password, user.password))) return res.status(400).send(WRONG_CREDENTIALS);

    const token = jwt.sign(
        { id: user._id.toString(), isAdmin: user.isAdmin, expiresAt: Date.now() + TOKEN_LIFETIME_MS },
        config.TOKEN_SECRET
    );
    res.header('auth-token', token).send({ token, user: userMapper(user) });
};

exports.getAll = async function (req, res) {
    res.send({ users: await User.findAll() });
};
