const router = require('express').Router();
const soleilController = require('../controllers/soleil.controller');
const { loggedIn } = require('../helpers/user.middleware');

router.get('/', loggedIn, soleilController.get);

module.exports = router;
