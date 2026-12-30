const Minuterie = require('../models/minuterie.model');

exports.create = async function (req, res) {
    res.status(201).send(await Minuterie.create(req.body));
};

exports.remove = function (req, res) {
    Minuterie.remove(req.params.id);
    res.sendStatus(204);
};
