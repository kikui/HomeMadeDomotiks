const Absence = require('../models/absence.model');

exports.get = function (req, res) {
    res.set('Cache-Control', 'no-store').send(Absence.get());
};

exports.set = async function (req, res) {
    res.send(await Absence.set(req.body));
};
