// Attend un appareil, mais pas plus de `ms` : un vrai peut passer par Internet. action : une fonction, avec ou sans promesse.
module.exports = async function answer(action, ms, name) {
    let timer;
    const timeout = new Promise((resolve, reject) => {
        timer = setTimeout(() => reject(new Error(`${name} : pas de réponse en ${ms} ms`)), ms);
    });
    try {
        return await Promise.race([(async () => action())(), timeout]);
    } finally {
        clearTimeout(timer);
    }
};
