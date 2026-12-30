const router = require('express').Router();
const horaireController = require('../controllers/horaire.controller');
const { loggedIn } = require('../helpers/user.middleware');

// Comme les ambiances : les horaires de toute la maison, pour tout compte connecté.
router.get('/', loggedIn, horaireController.getAll);
router.post('/', loggedIn, horaireController.create);
router.post('/confirm', loggedIn, horaireController.confirm);
router.put('/:id', loggedIn, horaireController.replace);
router.put('/:id/skipped', loggedIn, horaireController.setSkipped);
router.delete('/:id', loggedIn, horaireController.remove);

module.exports = router;
