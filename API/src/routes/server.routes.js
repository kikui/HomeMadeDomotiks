const router = require('express').Router();
const serverController = require('../controllers/server.controller');
const { loggedIn } = require('../helpers/user.middleware');

router.get('/infos', loggedIn, serverController.infos);

module.exports = router;
