const jwt = require('jsonwebtoken');
const config = require('../../config');

exports.loggedIn = function (req, res, next) {
    let token = req.header('Authorization');
    if (!token) return res.status(401).send('Access Denied');
    if (token.startsWith('Bearer ')) token = token.slice(7).trim();

    let verified;
    try {
        verified = jwt.verify(token, config.TOKEN_SECRET, { algorithms: ['HS256'] });
    } catch (err) {
        return res.status(400).send('Invalid Token');
    }

    if (!(Date.now() < verified.expiresAt)) return res.status(401).send('Unauthorized!');
    if (verified.isAdmin === false) {
        const req_url = req.baseUrl + req.route.path;
        if (req_url.includes('user/:id') && req.params.id !== verified.id) {
            return res.status(401).send('Unauthorized!');
        }
    }
    req.user = verified;
    next();
};

exports.adminOnly = function (req, res, next) {
    if (req.user.isAdmin !== true) return res.status(401).send('Access Denied');
    next();
};
