const Regle = require('../models/regle.model');

exports.getAll = function (req, res) {
    res.set('Cache-Control', 'no-store').send({ regles: Regle.findAll() });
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
