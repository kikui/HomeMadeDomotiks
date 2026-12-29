// Oublie le téléphone qui confirme l'ouverture de la porte, quand il est perdu ou cassé : le compte peut en enregistrer un autre.
//   npm run oublier-telephone -- <email>
const mongoose = require('mongoose');

async function main() {
    const [email] = process.argv.slice(2);
    if (!email) {
        console.error('Usage : npm run oublier-telephone -- <email>');
        process.exitCode = 2;
        return;
    }
    const Porte = require('../src/models/porte.model');
    const User = require('../src/models/user.model');
    await mongoose.connect(process.env.MONGO_URL || 'mongodb://127.0.0.1:27017/api', { serverSelectionTimeoutMS: 5000 });
    try {
        const user = await User.findUserByEmail(email);
        if (!user) throw new Error('Aucun compte avec cet e-mail.');
        console.log(await Porte.forgetPhone(String(user._id)) ? 'Téléphone oublié.' : "Ce compte n'avait pas de téléphone enregistré.");
    } finally {
        await mongoose.disconnect();
    }
}

main().catch((err) => {
    console.error(err.message);
    process.exitCode = 1;
});
