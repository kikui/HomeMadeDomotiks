const Soleil = require('../helpers/soleil');

// Seulement les heures : la position, elle, ne sort pas du serveur.
exports.get = function (req, res) {
    res.set('Cache-Control', 'no-store').send(Soleil.today());
};
