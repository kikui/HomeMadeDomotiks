const Absence = require('../models/absence.model');
const Journal = require('../models/journal.model');
const { tellJournal } = require('../voix/raconter');

exports.get = function (req, res) {
    res.set('Cache-Control', 'no-store').send(Absence.get());
};

// Au retour : la réponse à « qu'est-ce qui s'est passé en mon absence ? », sans la demander. backAt et text : null s'il n'y a pas de retour récent.
exports.getRecap = async function (req, res) {
    const backAt = Absence.backAt();
    const text = backAt && await tellJournal({ period: 'away' }, { isAdmin: req.user.isAdmin });
    res.set('Cache-Control', 'no-store').send({ backAt, text });
};

exports.set = async function (req, res) {
    res.send(await Absence.set(req.body, Journal.touchedBy(req.user)));
};
