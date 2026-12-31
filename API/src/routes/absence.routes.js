const router = require('express').Router();
const absenceController = require('../controllers/absence.controller');
const { loggedIn } = require('../helpers/user.middleware');

router.get('/', loggedIn, absenceController.get);
router.get('/resume', loggedIn, absenceController.getRecap);
router.put('/', loggedIn, absenceController.set);

module.exports = router;
