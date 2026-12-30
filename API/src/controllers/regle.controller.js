const Air = require('../models/air.model');
const Journal = require('../models/journal.model');
const Regle = require('../models/regle.model');
const { confirm } = require('../voix/suspendre');

exports.getAll = function (req, res) {
    res.set('Cache-Control', 'no-store').send({ regles: Regle.findAll(), rooms: Regle.findRooms(), air: Air.findAll() });
};

exports.setPause = async function (req, res) {
    await Regle.setPause(req.body, Journal.touchedBy(req.user));
    res.send({ rooms: Regle.findRooms() });
};

// Une pause demandée à la voix, une fois sa durée lue.
exports.confirmPause = async function (req, res) {
    res.send(await confirm(req.body, { ...Journal.touchedBy(req.user), how: 'À la voix' }));
};

exports.create = async function (req, res) {
    res.status(201).send(await Regle.create(req.body));
};

exports.replace = async function (req, res) {
    res.send(await Regle.replace(req.params.id, req.body));
};

exports.remove = async function (req, res) {
    await Regle.remove(req.params.id);
    res.sendStatus(204);
};
