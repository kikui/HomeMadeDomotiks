const path = require('node:path');

// Le secret de signature des jetons se donne au lancement, jamais dans le code (voir README.md).
if (!process.env.TOKEN_SECRET) {
    throw new Error("Variable d'environnement TOKEN_SECRET manquante (voir API/README.md)");
}

module.exports = {
    TOKEN_SECRET: process.env.TOKEN_SECRET,
    // « 1 », et rien d'autre : quiconque joint l'API est administrateur, sans mot de passe (voir README.md).
    CONNEXION_AUTO: process.env.MAISON_CONNEXION_AUTO === '1',
    // La clé que les cartes présentent. Vide : aucune carte acceptée.
    CARD_KEY: process.env.CARD_KEY || '',
    // 127.0.0.1 et pas localhost : Node peut lire localhost en IPv6, où MongoDB n'écoute pas par défaut.
    MONGO_URL: process.env.MONGO_URL || 'mongodb://127.0.0.1:27017/api',
    // Le fuseau de la maison, pour les heures des règles et de la présence simulée.
    TIME_ZONE: process.env.TIME_ZONE || 'Europe/Paris',
    // Le robot aspirateur : voir src/robots/index.js.
    ROBOT: process.env.ROBOT || 'simule',
    // Les modèles de la commande vocale : voir src/voix/modeles.js.
    VOIX_MODELES: process.env.VOIX_MODELES || path.join(__dirname, 'modeles'),
    PORT: process.env.PORT || 7000,
    // Vide : toutes les interfaces.
    HOST: process.env.HOST || undefined,
};
