const Absence = require('../models/absence.model');
const Capteur = require('../models/capteur.model');
const Lumos = require('../models/lumos.model');
const Marche = require('../models/marche.model');
const Minuterie = require('../models/minuterie.model');
const Passage = require('../models/passage.model');
const Prise = require('../models/prise.model');
const Regle = require('../models/regle.model');

// Tout vérifier avant de noter quoi que ce soit : un message refusé ne change ni les lampes, ni les prises, ni les capteurs.
exports.sync = function (req, res) {
    const message = req.body || {};
    const sensors = Capteur.read(message);
    const plugs = Prise.read(message);
    const answer = Lumos.sync(message);
    const plugOrders = Prise.record(message.card, plugs);
    Marche.record(message.card, plugs);
    // Seulement à une carte qui a des prises : les autres ne connaissent pas ces champs.
    if (plugs.length > 0) Object.assign(answer, { plugOrders, plugStops: Minuterie.stopsOf(message.card) });
    Capteur.record(message.card, sensors);
    automate(message.card, sensors);
    // Un ordre vient de naître pour cette carte : qu'elle revienne le chercher tout de suite. Entrer dans le noir n'attend pas.
    const isAwaited = answer.orders.length === 0 && Lumos.findAll().some((lamp) => lamp.card === message.card && lamp.wanted);
    res.send(isAwaited ? { ...answer, nextSyncMs: 0 } : answer);
};

// Les ordres déposés ici partent à l'échange suivant de chaque carte.
function automate(card, sensors) {
    const arrivals = Regle.notice(card, sensors);
    Passage.notice(card, sensors);
    if (Absence.isActive()) {
        Regle.leave();
        Absence.run();
    } else {
        Regle.run(arrivals);
    }
}
