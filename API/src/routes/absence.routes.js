const router = require('express').Router();
const absenceController = require('../controllers/absence.controller');
const { loggedIn } = require('../helpers/user.middleware');

router.get('/', loggedIn, absenceController.get);
router.put('/', loggedIn, absenceController.set);

module.exports = router;
