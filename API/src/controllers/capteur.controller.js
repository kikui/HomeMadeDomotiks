const Capteur = require('../models/capteur.model');
const Marche = require('../models/marche.model');

exports.getAll = function (req, res) {
    res.set('Cache-Control', 'no-store').send({ capteurs: Capteur.findAll() });
};

exports.history = async function (req, res) {
    const { card, id } = req.params;
    const history = await Capteur.history(card, id, req.query.period);
    // Les prises de la même pièce : la courbe montre quand elles ont tourné.
    const room = Capteur.findRoom({ card, id });
    const plugs = room ? await Marche.findInRoom(room, Date.parse(history.from)) : [];
    res.set('Cache-Control', 'no-store').send({ ...history, plugs });
};
