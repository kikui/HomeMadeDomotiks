const router = require('express').Router();
const capteurController = require('../controllers/capteur.controller');
const { loggedIn } = require('../helpers/user.middleware');

// Comme les lampes, les capteurs sont ceux de toute la maison.
router.get('/', loggedIn, capteurController.getAll);
router.get('/:card/:id/history', loggedIn, capteurController.history);

module.exports = router;
