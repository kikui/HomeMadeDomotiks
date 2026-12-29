const Lumos = require('../models/lumos.model');

exports.getAll = function (req, res) {
    res.set('Cache-Control', 'no-store').send({ lumos: Lumos.findAll() });
};

// 202 : l'ordre est noté, la lampe ne change (isActive) qu'une fois la carte passée.
exports.order = function (req, res) {
    res.status(202).send(Lumos.order(req.params.card, req.params.id, req.body?.isActive));
};

exports.sync = function (req, res) {
    res.send(Lumos.sync(req.body || {}));
};
