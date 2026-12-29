const Capteur = require('../models/capteur.model');

exports.getAll = function (req, res) {
    res.set('Cache-Control', 'no-store').send({ capteurs: Capteur.findAll() });
};

exports.history = async function (req, res) {
    res.set('Cache-Control', 'no-store').send(await Capteur.history(req.params.card, req.params.id, req.query.period));
};
