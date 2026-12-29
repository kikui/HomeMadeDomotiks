const router = require('express').Router();
const cardController = require('../controllers/card.controller');
const { cardOnly } = require('../helpers/card.middleware');

router.post('/sync', cardOnly, cardController.sync);

module.exports = router;
