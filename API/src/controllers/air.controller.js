const Air = require('../models/air.model');

// Elles se lisent avec les règles de présence, dans GET /regles.
exports.create = async function (req, res) {
    res.status(201).send(await Air.create(req.body));
};

exports.replace = async function (req, res) {
    res.send(await Air.replace(req.params.id, req.body));
};

exports.remove = async function (req, res) {
    await Air.remove(req.params.id);
    res.sendStatus(204);
};
