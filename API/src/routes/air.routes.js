const router = require('express').Router();
const airController = require('../controllers/air.controller');
const { loggedIn } = require('../helpers/user.middleware');

// Comme les règles de présence : celles de toute la maison, pour tout compte connecté.
router.post('/', loggedIn, airController.create);
router.put('/:id', loggedIn, airController.replace);
router.delete('/:id', loggedIn, airController.remove);

module.exports = router;
