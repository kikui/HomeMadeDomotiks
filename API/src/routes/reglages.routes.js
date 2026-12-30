const express = require('express');
const reglagesController = require('../controllers/reglages.controller');
const { loggedIn, adminOnly } = require('../helpers/user.middleware');

const router = express.Router();
// Toutes les limites atteintes (50 ambiances de 64 lampes, 512 capteurs), un fichier fait moins de 700 Ko.
const json = express.json({ limit: '1mb' });

// Remettre des réglages remplace ceux de toute la maison d'un coup : pour l'administrateur seulement.
router.get('/', loggedIn, adminOnly, reglagesController.get);
router.post('/apercu', loggedIn, adminOnly, json, reglagesController.look);
router.put('/', loggedIn, adminOnly, json, reglagesController.restore);

module.exports = router;
