const router = require('express').Router();
const reveilController = require('../controllers/reveil.controller');
const { loggedIn } = require('../helpers/user.middleware');

// Comme les ambiances : les réveils de toute la maison, pour tout compte connecté.
router.get('/', loggedIn, reveilController.getAll);
router.post('/', loggedIn, reveilController.create);
router.post('/confirm', loggedIn, reveilController.confirm);
router.put('/:id', loggedIn, reveilController.replace);
router.put('/:id/skipped', loggedIn, reveilController.setSkipped);
router.delete('/:id', loggedIn, reveilController.remove);

module.exports = router;
