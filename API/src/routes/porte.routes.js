const router = require('express').Router();
const porteController = require('../controllers/porte.controller');
const { loggedIn, adminOnly } = require('../helpers/user.middleware');

// Aucune route n'ouvre la porte d'elle-même : /confirm répond à une demande faite à voix haute (POST /voix/ordre).
router.get('/', loggedIn, porteController.get);
router.post('/lock', loggedIn, porteController.lock);
router.put('/settings', loggedIn, adminOnly, porteController.setSettings);
router.post('/confirm', loggedIn, adminOnly, porteController.confirm);
router.delete('/request', loggedIn, adminOnly, porteController.cancel);
router.post('/phone/challenge', loggedIn, adminOnly, porteController.createSetup);
router.post('/phone', loggedIn, adminOnly, porteController.addPhone);
router.post('/phone/remove', loggedIn, adminOnly, porteController.removePhone);

module.exports = router;
