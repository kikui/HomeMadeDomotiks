const router = require('express').Router();
const journalController = require('../controllers/journal.controller');
const { loggedIn } = require('../helpers/user.middleware');

router.get('/', loggedIn, journalController.get);

module.exports = router;
