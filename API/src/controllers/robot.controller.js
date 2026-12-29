const Robot = require('../models/robot.model');

exports.get = async function (req, res) {
    res.set('Cache-Control', 'no-store').send(await Robot.get());
};

// 202 : l'ordre est donné ; un vrai robot peut mettre un moment à changer d'état.
const order = (action) => async function (req, res) {
    await Robot[action]();
    res.status(202).send(await Robot.get());
};

exports.start = order('start');
exports.stop = order('stop');
exports.dock = order('dock');
