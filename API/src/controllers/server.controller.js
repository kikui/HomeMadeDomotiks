const mongoose = require('mongoose');

const PING_TIMEOUT_MS = 2000;

// Une vraie question posée à la base : readyState seul met plusieurs secondes à voir une panne.
async function isDatabaseUp() {
    const { connection } = mongoose;
    if (connection.readyState !== mongoose.ConnectionStates.connected) return false;
    let timer;
    const timeout = new Promise((resolve) => {
        timer = setTimeout(resolve, PING_TIMEOUT_MS, false);
    });
    const ping = connection.db.command({ ping: 1 }).then(() => true, () => false);
    try {
        return await Promise.race([ping, timeout]);
    } finally {
        clearTimeout(timer);
    }
}

// uptime : secondes depuis le démarrage de l'API.
exports.infos = async function (req, res) {
    const database = (await isDatabaseUp()) ? 'up' : 'down';
    res.set('Cache-Control', 'no-store').send({ uptime: Math.floor(process.uptime()), database });
};
