const Air = require('../models/air.model');
const Lumos = require('../models/lumos.model');
const Minuterie = require('../models/minuterie.model');
const Prise = require('../models/prise.model');
const { confirm: confirmSwitch } = require('../voix/commuter');
const { confirm: confirmRooms } = require('../voix/eteindre');

exports.getAll = function (req, res) {
    res.set('Cache-Control', 'no-store').send({ lumos: Lumos.findAll(), minuteries: Minuterie.findAll(), prises: Prise.findAll().map(Air.explain) });
};

// 202 : l'ordre est noté, la lampe ne change qu'une fois la carte passée.
exports.order = function (req, res) {
    res.status(202).send(Lumos.order(req.params.card, req.params.id, req.body));
};

// Une pièce à éteindre, ou une lampe ou une prise à allumer ou à éteindre, demandée à la voix et mal entendue, une fois son nom lu.
exports.confirm = function (req, res) {
    res.status(202).send((req.body?.action === 'switch' ? confirmSwitch : confirmRooms)(req.body));
};
