const router = require('express').Router();
const ambianceController = require('../controllers/ambiance.controller');
const { loggedIn } = require('../helpers/user.middleware');

// Comme les lampes, les ambiances sont celles de toute la maison : un compte simple les crée et les lance aussi.
router.get('/', loggedIn, ambianceController.getAll);
router.post('/', loggedIn, ambianceController.create);
router.post('/confirm', loggedIn, ambianceController.confirm);
router.put('/:id', loggedIn, ambianceController.replace);
router.delete('/:id', loggedIn, ambianceController.remove);
router.post('/:id/launch', loggedIn, ambianceController.launch);

module.exports = router;
