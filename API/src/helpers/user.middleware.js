const jwt = require('jsonwebtoken');
const config = require('../../config');
const User = require('../models/user.model');

// 401 : pas de connexion valable, il faut se reconnecter ; 403 : connecté, mais pas le droit.
exports.loggedIn = async function (req, res, next) {
    let token = req.header('Authorization');
    if (!token) return res.status(401).send('Access Denied');
    if (token.startsWith('Bearer ')) token = token.slice(7).trim();

    let verified;
    try {
        verified = jwt.verify(token, config.TOKEN_SECRET, { algorithms: ['HS256'] });
    } catch (err) {
        return res.status(401).send('Invalid Token');
    }

    if (!(Date.now() < verified.expiresAt)) return res.status(401).send('Unauthorized!');
    // Retirer MAISON_CONNEXION_AUTO rend aussitôt le mot de passe obligatoire, sans attendre la fin des jetons donnés seuls.
    if (verified.isAuto && !config.CONNEXION_AUTO) return res.status(401).send('Unauthorized!');
    // Compte supprimé, ou mot de passe changé depuis (un jeton d'avant ce contrôle n'a pas de numéro : zéro).
    const account = await User.access(verified.id);
    if (!account || account.session !== (verified.session ?? 0)) return res.status(401).send('Unauthorized!');
    // Le compte fait foi, pas ce que le jeton en disait.
    req.user = { ...verified, isAdmin: account.isAdmin };
    next();
};

exports.adminOnly = function (req, res, next) {
    if (req.user.isAdmin !== true) return res.status(403).send('Access Denied');
    next();
};
