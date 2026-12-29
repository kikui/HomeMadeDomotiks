const router = require('express').Router();
const userController = require('../controllers/user.controller');
const { loggedIn, adminOnly } = require("../helpers/user.middleware");

router.post('/create', loggedIn, adminOnly, userController.create);
router.post('/login', userController.login);
router.post('/login/auto', userController.autoLogin);
router.get('/all', loggedIn, adminOnly, userController.getAll);
router.put('/:id/password', loggedIn, adminOnly, userController.setPassword);
router.delete('/:id', loggedIn, adminOnly, userController.remove);

module.exports = router;
