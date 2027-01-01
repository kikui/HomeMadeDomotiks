const Ambiance = require('../models/ambiance.model');
const Horaire = require('../models/horaire.model');
const Journal = require('../models/journal.model');
const { confirm } = require('../voix/lancer');

exports.getAll = async function (req, res) {
    res.set('Cache-Control', 'no-store').send({ ambiances: await Ambiance.findAll() });
};

exports.create = async function (req, res) {
    res.status(201).send(await Ambiance.create(req.body));
};

exports.replace = async function (req, res) {
    res.send(await Ambiance.replace(req.params.id, req.body));
};

exports.remove = async function (req, res) {
    await Ambiance.remove(req.params.id);
    await Horaire.forgetAmbiance(req.params.id);
    res.sendStatus(204);
};

// 202, comme pour une seule lampe : les ordres sont notés, chaque carte les exécute à son prochain passage. La porte, elle, a déjà répondu.
exports.launch = async function (req, res) {
    res.status(202).send(await Ambiance.launch(req.params.id, Journal.touchedBy(req.user)));
};

// Une ambiance demandée à la voix et mal entendue, une fois son nom lu.
exports.confirm = async function (req, res) {
    res.status(202).send(await confirm(req.body, { ...Journal.touchedBy(req.user), how: 'À la voix' }));
};
