const router = require('express').Router();
const alerteController = require('../controllers/alerte.controller');
const { loggedIn } = require('../helpers/user.middleware');

// Comme les capteurs : les alertes et les seuils de toute la maison, pour tout compte connecté.
router.get('/', loggedIn, alerteController.getAll);
router.put('/prises', loggedIn, alerteController.replacePlugs);
router.put('/passages/:card/:id', loggedIn, alerteController.setWatched);
router.delete('/passages/:card/:id', loggedIn, alerteController.dismissPassage);
router.put('/:card/:id', loggedIn, alerteController.replace);
router.delete('/:card', loggedIn, alerteController.forgetCard);
router.delete('/:card/:id', loggedIn, alerteController.forget);

module.exports = router;
