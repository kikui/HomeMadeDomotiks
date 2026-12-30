const express = require('express');
const absenceRoute = require('./routes/absence.routes');
const airRoute = require('./routes/air.routes');
const alerteRoute = require('./routes/alerte.routes');
const ambianceRoute = require('./routes/ambiance.routes');
const capteurRoute = require('./routes/capteur.routes');
const cardRoute = require('./routes/card.routes');
const horaireRoute = require('./routes/horaire.routes');
const journalRoute = require('./routes/journal.routes');
const lumosRoute = require('./routes/lumos.routes');
const minuterieRoute = require('./routes/minuterie.routes');
const porteRoute = require('./routes/porte.routes');
const prevuRoute = require('./routes/prevu.routes');
const priseRoute = require('./routes/prise.routes');
const reglagesRoute = require('./routes/reglages.routes');
const regleRoute = require('./routes/regle.routes');
const reveilRoute = require('./routes/reveil.routes');
const robotRoute = require('./routes/robot.routes');
const serverRoute = require('./routes/server.routes');
const soleilRoute = require('./routes/soleil.routes');
const userRoute = require('./routes/user.routes');
const voixRoute = require('./routes/voix.routes');

const app = express();

// Le back-office de développement tourne sur un autre port : le navigateur demande d'abord la permission (OPTIONS).
function cors(req, res, next) {
    res.header('Access-Control-Allow-Origin', '*');
    res.header('Access-Control-Allow-Headers', 'Origin, X-Requested-With, Content-Type, Accept, Authorization');
    res.header('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE');
    if (req.method === 'OPTIONS') return res.sendStatus(204);
    next();
}

app.use('/api/v1', cors);
// Avant la lecture commune (100 Ko au plus) : un fichier de réglages peut être plus gros, et n'est lu qu'une fois l'administrateur reconnu.
app.use('/api/v1/reglages', reglagesRoute);
app.use(express.json());
app.use('/api/v1/user', userRoute);
app.use('/api/v1/server', serverRoute);
app.use('/api/v1/lumos', lumosRoute);
app.use('/api/v1/prises', priseRoute);
app.use('/api/v1/minuteries', minuterieRoute);
app.use('/api/v1/ambiances', ambianceRoute);
app.use('/api/v1/capteurs', capteurRoute);
app.use('/api/v1/alertes', alerteRoute);
app.use('/api/v1/regles', regleRoute);
app.use('/api/v1/air', airRoute);
app.use('/api/v1/horaires', horaireRoute);
app.use('/api/v1/reveils', reveilRoute);
app.use('/api/v1/soleil', soleilRoute);
app.use('/api/v1/prevu', prevuRoute);
app.use('/api/v1/absence', absenceRoute);
app.use('/api/v1/journal', journalRoute);
app.use('/api/v1/robot', robotRoute);
app.use('/api/v1/porte', porteRoute);
app.use('/api/v1/voix', voixRoute);
app.use('/api/v1/card', cardRoute);

app.use(function (req, res, next) {
    const err = new Error('Not Found');
    err.status = 404;
    next(err);
});

app.use(function (err, req, res, next) {
    if (res.headersSent) return next(err);
    const status = err.status || 500;
    // Le détail d'une panne reste dans le journal du serveur.
    if (status >= 500) console.error(err);
    res.status(status).json({ message: status >= 500 ? 'Internal Server Error' : err.message, status });
});

module.exports = app;
