const mongoose = require('mongoose');
const config = require('./config');
const app = require('./src/app');
const Absence = require('./src/models/absence.model');
const Alerte = require('./src/models/alerte.model');
const Horaire = require('./src/models/horaire.model');
const Minuterie = require('./src/models/minuterie.model');
const Pause = require('./src/models/pause.model');
const Porte = require('./src/models/porte.model');
const Regle = require('./src/models/regle.model');
const Reveil = require('./src/models/reveil.model');
const User = require('./src/models/user.model');

async function start() {
    try {
        await mongoose.connect(config.MONGO_URL, { serverSelectionTimeoutMS: 5000 });
    } catch (err) {
        console.error('MongoDB injoignable (variable MONGO_URL, voir API/README.md) :', err.message);
        process.exit(1);
    }
    console.log('Database Connected');
    // Avant la première carte : après un redémarrage, une absence en cours continue.
    await Promise.all([Absence.load(), Regle.load(), Porte.load(), Horaire.load(), Reveil.load(), Minuterie.load(), Pause.load(), Alerte.load(), User.load()]);
    setInterval(Porte.run, 1000).unref();
    setInterval(Horaire.run, 1000).unref();
    setInterval(Reveil.run, 1000).unref();
    setInterval(Minuterie.run, 1000).unref();
    setInterval(Pause.run, 1000).unref();
    setInterval(Alerte.run, 1000).unref();

    return new Promise((resolve) => {
        const server = app.listen(config.PORT, config.HOST, (err) => {
            if (err) {
                console.error('Le serveur ne peut pas écouter :', err.message);
                process.exit(1);
            }
            if (config.CONNEXION_AUTO) {
                console.log('Connexion automatique : quiconque joint cette adresse est administrateur (MAISON_CONNEXION_AUTO).');
            }
            console.log('Serveur démarré sur le port :', server.address().port);
            resolve(server);
        });
    });
}

// Le serveur, une fois à l'écoute (utilisé par scripts/demo.js).
module.exports = start().catch((err) => {
    console.error('Le serveur ne peut pas démarrer :', err.message);
    process.exit(1);
});
