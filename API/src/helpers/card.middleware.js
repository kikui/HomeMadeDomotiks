const crypto = require('node:crypto');
const config = require('../../config');

const digest = (value) => crypto.createHash('sha256').update(value).digest();

// Une carte n'a pas de compte : elle donne la clé partagée CARD_KEY. Sans clé configurée, aucune carte n'entre.
exports.cardOnly = function (req, res, next) {
    if (!config.CARD_KEY) return res.status(503).send('CARD_KEY manquante');
    // Comparer des empreintes de même longueur, en temps constant : la durée ne dit rien de la clé.
    if (!crypto.timingSafeEqual(digest(req.header('X-Card-Key') || ''), digest(config.CARD_KEY))) {
        return res.status(401).send('Access Denied');
    }
    next();
};
