const router = require('express').Router();
const regleController = require('../controllers/regle.controller');
const { loggedIn } = require('../helpers/user.middleware');

// Comme les ambiances : les règles de toute la maison, pour tout compte connecté.
router.get('/', loggedIn, regleController.getAll);
router.post('/', loggedIn, regleController.create);
// Avant /:id.
router.put('/pause', loggedIn, regleController.setPause);
router.post('/pause/confirm', loggedIn, regleController.confirmPause);
router.put('/:id', loggedIn, regleController.replace);
router.delete('/:id', loggedIn, regleController.remove);

module.exports = router;
