// L'API sans rien installer : un MongoDB jetable en mémoire et deux comptes d'exemple, perdus à l'arrêt.
const crypto = require('node:crypto');
const { MongoMemoryServer } = require('mongodb-memory-server');

const COMPTES = [
    { email: 'admin@exemple.test', pseudo: 'admin', isAdmin: true },
    { email: 'membre@exemple.test', pseudo: 'membre', isAdmin: false },
];
const MOT_DE_PASSE = 'demo';

async function main() {
    const mongo = await MongoMemoryServer.create();
    process.env.MONGO_URL = mongo.getUri('api');
    process.env.TOKEN_SECRET ||= crypto.randomBytes(32).toString('hex');
    // Mot de passe public : ne pas écouter le réseau, sauf demande explicite.
    process.env.HOST ||= '127.0.0.1';

    for (const signal of ['SIGINT', 'SIGTERM']) {
        process.once(signal, async () => {
            await mongo.stop();
            process.exit(0);
        });
    }

    const bcrypt = require('bcryptjs');
    const User = require('../src/models/user.model');
    require('../server');
    for (const { email, pseudo, isAdmin } of COMPTES) {
        await User.createUser(email, pseudo, await bcrypt.hash(MOT_DE_PASSE, 10), isAdmin);
        console.log(`Compte d'exemple : ${email} / ${MOT_DE_PASSE}`);
    }
}

main().catch((err) => {
    console.error(err);
    process.exit(1);
});
