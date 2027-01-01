const router = require('express').Router();
const lumosController = require('../controllers/lumos.controller');
const { loggedIn } = require('../helpers/user.middleware');

// Les lampes sont celles de toute la maison : un compte simple les commande aussi.
router.get('/', loggedIn, lumosController.getAll);
router.post('/confirm', loggedIn, lumosController.confirm);
router.put('/:card/:id', loggedIn, lumosController.order);

module.exports = router;
