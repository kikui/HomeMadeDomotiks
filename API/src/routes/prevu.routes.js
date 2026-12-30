const router = require('express').Router();
const prevuController = require('../controllers/prevu.controller');
const { loggedIn } = require('../helpers/user.middleware');

router.get('/', loggedIn, prevuController.get);

module.exports = router;
