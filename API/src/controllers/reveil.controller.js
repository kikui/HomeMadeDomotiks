const Reveil = require('../models/reveil.model');

exports.getAll = function (req, res) {
    res.set('Cache-Control', 'no-store').send({ reveils: Reveil.findAll() });
};

exports.create = async function (req, res) {
    res.status(201).send(await Reveil.create(req.body));
};

exports.replace = async function (req, res) {
    res.send(await Reveil.replace(req.params.id, req.body));
};

exports.remove = async function (req, res) {
    await Reveil.remove(req.params.id);
    res.sendStatus(204);
};
