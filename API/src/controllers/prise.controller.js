const Air = require('../models/air.model');
const Prise = require('../models/prise.model');

// Elles se lisent avec les lampes, dans GET /lumos. 202 : l'ordre est noté, la prise ne change qu'une fois la carte passée.
exports.order = function (req, res) {
    res.status(202).send(Air.explain(Prise.order(req.params.card, req.params.id, req.body)));
};
