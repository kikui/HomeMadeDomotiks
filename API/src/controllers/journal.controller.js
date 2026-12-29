const Journal = require('../models/journal.model');

exports.get = async function (req, res) {
    res.set('Cache-Control', 'no-store').send(await Journal.read(req.user, req.query));
};
