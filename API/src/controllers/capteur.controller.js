const Alerte = require('../models/alerte.model');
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
    const from = Date.parse(history.from);
    const plugs = room ? await Marche.findInRoom(room, from) : [];
    // Les moments où une fenêtre a semblé ouverte, de la chute à la remontée : ceux que la maison a annoncés, pas un calcul refait sur les points.
    const iso = (at) => new Date(at).toISOString();
    const drops = (await Alerte.findDrops({ card, id }, from)).map(({ from, to, high, low, isNow }) => ({ from: iso(from), to: iso(to), high, low, isNow }));
    res.set('Cache-Control', 'no-store').send({ ...history, plugs, drops });
};
