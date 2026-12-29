// Le secret de signature des jetons se donne au lancement, jamais dans le code (voir README.md).
if (!process.env.TOKEN_SECRET) {
    throw new Error("Variable d'environnement TOKEN_SECRET manquante (voir API/README.md)");
}

module.exports = {
    TOKEN_SECRET: process.env.TOKEN_SECRET,
    // La clé que les cartes présentent. Vide : aucune carte acceptée.
    CARD_KEY: process.env.CARD_KEY || '',
    // 127.0.0.1 et pas localhost : Node peut lire localhost en IPv6, où MongoDB n'écoute pas par défaut.
    MONGO_URL: process.env.MONGO_URL || 'mongodb://127.0.0.1:27017/api',
    PORT: process.env.PORT || 7000,
    // Vide : toutes les interfaces.
    HOST: process.env.HOST || undefined,
};
