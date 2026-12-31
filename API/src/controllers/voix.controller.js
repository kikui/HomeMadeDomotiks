const Voix = require('../models/voix.model');

exports.get = async function (req, res) {
    res.set('Cache-Control', 'no-store').send(await Voix.read(req.user.id));
};

exports.learn = async function (req, res) {
    res.status(201).send(await Voix.learn(req.user.id, req.body));
};

exports.forget = async function (req, res) {
    await Voix.forget(req.user.id);
    res.sendStatus(204);
};

// 202, comme pour une lampe : les ordres sont notés, chaque carte les exécute à son prochain passage.
exports.order = async function (req, res) {
    res.status(202).send(await Voix.order(req.body, req.user));
};
