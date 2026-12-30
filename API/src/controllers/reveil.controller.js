const Journal = require('../models/journal.model');
const Reveil = require('../models/reveil.model');
const { confirm } = require('../voix/reveiller');

exports.getAll = function (req, res) {
    res.set('Cache-Control', 'no-store').send({ reveils: Reveil.findAll() });
};

exports.create = async function (req, res) {
    res.status(201).send(await Reveil.create(req.body));
};

// Un réveil demandé à la voix, une fois son jour et son heure lus.
exports.confirm = async function (req, res) {
    res.send(await confirm(req.body, { ...Journal.touchedBy(req.user), how: 'À la voix' }));
};

exports.replace = async function (req, res) {
    res.send(await Reveil.replace(req.params.id, req.body));
};

exports.setSkipped = async function (req, res) {
    res.send(await Reveil.setSkipped(req.params.id, req.body, Journal.touchedBy(req.user)));
};

exports.remove = async function (req, res) {
    await Reveil.remove(req.params.id);
    res.sendStatus(204);
};
