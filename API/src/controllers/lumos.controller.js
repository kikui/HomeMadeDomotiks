const Lumos = require('../models/lumos.model');
const Minuterie = require('../models/minuterie.model');

exports.getAll = function (req, res) {
    res.set('Cache-Control', 'no-store').send({ lumos: Lumos.findAll(), minuteries: Minuterie.findAll() });
};

// 202 : l'ordre est noté, la lampe ne change qu'une fois la carte passée.
exports.order = function (req, res) {
    res.status(202).send(Lumos.order(req.params.card, req.params.id, req.body));
};
