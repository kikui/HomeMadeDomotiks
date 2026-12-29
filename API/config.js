// Le secret de signature des jetons se donne au lancement, jamais dans le code (voir README.md).
if (!process.env.TOKEN_SECRET) {
    throw new Error("Variable d'environnement TOKEN_SECRET manquante (voir API/README.md)");
}

module.exports = {
    TOKEN_SECRET: process.env.TOKEN_SECRET,
};
