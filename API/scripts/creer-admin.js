// Crée un compte administrateur : le premier ne peut pas venir de l'API, qui exige déjà un administrateur.
//   MOT_DE_PASSE=… npm run creer-admin -- <email> <pseudo>
const bcrypt = require('bcryptjs');
const mongoose = require('mongoose');

async function main() {
    const [email, pseudo] = process.argv.slice(2);
    const password = process.env.MOT_DE_PASSE;
    if (!email || !pseudo || !password) {
        console.error('Usage : MOT_DE_PASSE=… npm run creer-admin -- <email> <pseudo>');
        process.exitCode = 2;
        return;
    }
    const User = require('../src/models/user.model');
    // Pas de config.js ici : ce script ne signe aucun jeton, il n'a pas besoin de TOKEN_SECRET.
    await mongoose.connect(process.env.MONGO_URL || 'mongodb://127.0.0.1:27017/api', { serverSelectionTimeoutMS: 5000 });
    try {
        await User.init(); // attend l'index qui refuse deux fois le même e-mail
        await User.createUser(email, pseudo, await bcrypt.hash(password, 10), true);
        console.log('Administrateur créé :', email);
    } finally {
        await mongoose.disconnect();
    }
}

main().catch((err) => {
    console.error(err.code === 11000 ? 'Cet e-mail a déjà un compte.' : err.message);
    process.exitCode = 1;
});
