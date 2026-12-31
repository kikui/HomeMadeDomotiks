const Alerte = require('../models/alerte.model');
const Capteur = require('../models/capteur.model');
const Fenetre = require('../models/fenetre.model');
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
    // Celui qui dure d'abord : fini pendant la lecture de la base, il serait sinon perdu entre les deux.
    const open = Alerte.findDrop({ card, id });
    const done = (await Fenetre.findOf({ card, id }, from)).map((drop) => ({ ...drop, isNow: false }));
    const iso = (at) => new Date(at).toISOString();
    const drops = [...done, ...(open && open.to >= from && !done.some((drop) => drop.from === open.from) ? [open] : [])]
        .map((drop) => ({ ...drop, from: iso(drop.from), to: iso(drop.to) }));
    res.set('Cache-Control', 'no-store').send({ ...history, plugs, drops });
};
