const mongoose = require('mongoose');
const config = require('./config');
const app = require('./src/app');

async function start() {
    try {
        await mongoose.connect(config.MONGO_URL, { serverSelectionTimeoutMS: 5000 });
    } catch (err) {
        console.error('MongoDB injoignable (variable MONGO_URL, voir API/README.md) :', err.message);
        process.exit(1);
    }
    console.log('Database Connected');

    return new Promise((resolve) => {
        const server = app.listen(config.PORT, config.HOST, (err) => {
            if (err) {
                console.error('Le serveur ne peut pas écouter :', err.message);
                process.exit(1);
            }
            console.log('Serveur démarré sur le port :', server.address().port);
            resolve(server);
        });
    });
}

// Le serveur, une fois à l'écoute (utilisé par scripts/demo.js).
module.exports = start();
