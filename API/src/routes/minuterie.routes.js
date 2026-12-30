const router = require('express').Router();
const minuterieController = require('../controllers/minuterie.controller');
const { loggedIn } = require('../helpers/user.middleware');

// Comme les lampes, pour tout compte connecté. Elles se lisent avec elles : GET /lumos.
router.post('/', loggedIn, minuterieController.create);
router.delete('/:id', loggedIn, minuterieController.remove);

module.exports = router;
