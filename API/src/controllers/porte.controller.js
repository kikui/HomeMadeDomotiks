const Absence = require('../models/absence.model');
const Journal = require('../models/journal.model');
const Porte = require('../models/porte.model');
const User = require('../models/user.model');

const sendDoor = async (req, res, status = 200) => {
    res.set('Cache-Control', 'no-store').status(status).send(await Porte.get(req.user));
};

exports.get = (req, res) => sendDoor(req, res);

exports.lock = async function (req, res) {
    await Porte.lock(Journal.touchedBy(req.user));
    await sendDoor(req, res);
};

exports.setSettings = async function (req, res) {
    await Porte.setLockAfter(req.body, Absence.isActive());
    await sendDoor(req, res);
};

exports.confirm = async function (req, res) {
    await Porte.confirm(req.user.id, req.body, Absence.isActive());
    await sendDoor(req, res);
};

exports.cancel = async function (req, res) {
    Porte.cancel(req.user.id);
    await sendDoor(req, res);
};

// Le nom : ce que le téléphone montre à côté de la clé.
exports.createSetup = async function (req, res) {
    const user = await User.findById(req.user.id);
    res.set('Cache-Control', 'no-store').send({ challenge: Porte.createSetup(req.user.id), user: { id: req.user.id, name: user?.pseudo || 'Maison' } });
};

exports.addPhone = async function (req, res) {
    await Porte.addPhone(req.user.id, req.body);
    await sendDoor(req, res, 201);
};

exports.removePhone = async function (req, res) {
    await Porte.removePhone(req.user.id, req.body);
    await sendDoor(req, res);
};
