const router = require('express').Router();
const priseController = require('../controllers/prise.controller');
const { loggedIn } = require('../helpers/user.middleware');

router.put('/:card/:id', loggedIn, priseController.order);

module.exports = router;
