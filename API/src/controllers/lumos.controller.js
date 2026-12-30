const Air = require('../models/air.model');
const Lumos = require('../models/lumos.model');
const Minuterie = require('../models/minuterie.model');
const Prise = require('../models/prise.model');

exports.getAll = function (req, res) {
    res.set('Cache-Control', 'no-store').send({ lumos: Lumos.findAll(), minuteries: Minuterie.findAll(), prises: Prise.findAll().map(Air.explain) });
};

// 202 : l'ordre est noté, la lampe ne change qu'une fois la carte passée.
exports.order = function (req, res) {
    res.status(202).send(Lumos.order(req.params.card, req.params.id, req.body));
};
