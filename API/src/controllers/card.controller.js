const Capteur = require('../models/capteur.model');
const Lumos = require('../models/lumos.model');

// Tout vérifier avant de noter quoi que ce soit : un message refusé ne change ni les lampes ni les capteurs.
exports.sync = function (req, res) {
    const message = req.body || {};
    const sensors = Capteur.read(message);
    const answer = Lumos.sync(message);
    Capteur.record(message.card, sensors);
    res.send(answer);
};
