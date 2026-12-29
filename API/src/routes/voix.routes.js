const express = require('express');
const voixController = require('../controllers/voix.controller');
const { loggedIn } = require('../helpers/user.middleware');

const router = express.Router();
// 10 secondes à 16 kHz font 320 Ko ; src/helpers/wav.js refuse plus long. Lu après loggedIn : rien n'est reçu d'un inconnu.
const wav = express.raw({ type: ['audio/wav', 'audio/x-wav', 'audio/wave', 'audio/vnd.wave'], limit: '500kb' });

// Chacun n'apprend et n'efface que sa propre voix ; un ordre est accepté de toute voix apprise.
router.get('/', loggedIn, voixController.get);
router.post('/phrases', loggedIn, wav, voixController.learn);
router.delete('/', loggedIn, voixController.forget);
router.post('/ordre', loggedIn, wav, voixController.order);

module.exports = router;
