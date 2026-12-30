const Prevu = require('../models/prevu.model');

exports.get = function (req, res) {
    res.set('Cache-Control', 'no-store').send(Prevu.get());
};
