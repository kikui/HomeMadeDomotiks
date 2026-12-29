const router = require('express').Router();
const robotController = require('../controllers/robot.controller');
const { loggedIn } = require('../helpers/user.middleware');

// Comme les lampes, le robot est celui de toute la maison.
router.get('/', loggedIn, robotController.get);
router.post('/start', loggedIn, robotController.start);
router.post('/stop', loggedIn, robotController.stop);
router.post('/dock', loggedIn, robotController.dock);

module.exports = router;
