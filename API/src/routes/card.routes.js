const router = require('express').Router();
const lumosController = require('../controllers/lumos.controller');
const { cardOnly } = require('../helpers/card.middleware');

router.post('/sync', cardOnly, lumosController.sync);

module.exports = router;
