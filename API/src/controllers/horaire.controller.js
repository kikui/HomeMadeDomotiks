const Horaire = require('../models/horaire.model');
const Journal = require('../models/journal.model');

exports.getAll = function (req, res) {
    res.set('Cache-Control', 'no-store').send({ horaires: Horaire.findAll() });
};

exports.create = async function (req, res) {
    res.status(201).send(await Horaire.create(req.body));
};

exports.replace = async function (req, res) {
    res.send(await Horaire.replace(req.params.id, req.body));
};

exports.setSkipped = async function (req, res) {
    res.send(await Horaire.setSkipped(req.params.id, req.body, Journal.touchedBy(req.user)));
};

exports.remove = async function (req, res) {
    await Horaire.remove(req.params.id);
    res.sendStatus(204);
};
