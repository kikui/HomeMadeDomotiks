const Absence = require('../models/absence.model');
const Journal = require('../models/journal.model');

exports.get = function (req, res) {
    res.set('Cache-Control', 'no-store').send(Absence.get());
};

exports.set = async function (req, res) {
    res.send(await Absence.set(req.body, Journal.touchedBy(req.user)));
};
