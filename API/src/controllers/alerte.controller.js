const Alerte = require('../models/alerte.model');

exports.getAll = function (req, res) {
    res.set('Cache-Control', 'no-store').send({ alertes: Alerte.findAll(), seuils: Alerte.thresholds() });
};

exports.replace = async function (req, res) {
    res.send(await Alerte.replace(req.params.card, req.params.id, req.body));
};

exports.forget = async function (req, res) {
    await Alerte.forget(req.params.card, req.params.id);
    res.sendStatus(204);
};
