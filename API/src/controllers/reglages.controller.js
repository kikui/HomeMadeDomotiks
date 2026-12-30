const Journal = require('../models/journal.model');
const Reglages = require('../models/reglages.model');

exports.get = async function (req, res) {
    res.set('Cache-Control', 'no-store').send(await Reglages.save());
};

// Ce qui changerait, sans rien changer.
exports.look = async function (req, res) {
    res.set('Cache-Control', 'no-store').send({ changes: await Reglages.look(req.body) });
};

exports.restore = async function (req, res) {
    res.set('Cache-Control', 'no-store').send(await Reglages.restore(req.body, Journal.touchedBy(req.user)));
};
