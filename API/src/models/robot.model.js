// Le robot aspirateur de la maison, quel qu'il soit (voir ../robots/index.js). Rien en base : le robot fait foi.
const config = require('../../config');
const fail = require('../helpers/fail');
const { createRobot } = require('../robots');

// Un vrai robot peut passer par Internet : ne pas faire attendre la page plus longtemps qu'elle ne patiente (5 s).
const ANSWER_MS = 4000;

let robot = createRobot(config.ROBOT);
const UNKNOWN = { status: null, battery: null, problem: null };
let last = UNKNOWN;

async function ask(method) {
    let timer;
    const timeout = new Promise((resolve, reject) => {
        timer = setTimeout(() => reject(new Error(`robot : pas de réponse à ${method}() en ${ANSWER_MS} ms`)), ANSWER_MS);
    });
    try {
        return await Promise.race([(async () => robot[method]())(), timeout]);
    } finally {
        clearTimeout(timer);
    }
}

// Injoignable : le dernier état connu, isOnline à false.
exports.get = async function () {
    let isOnline = true;
    try {
        const { status, battery, problem } = await ask('read');
        last = { status, battery, problem };
    } catch {
        isOnline = false;
    }
    return { name: robot.name, isSimulated: robot.isSimulated, ...last, isOnline };
};

async function order(method) {
    try {
        await ask(method);
    } catch (err) {
        if (err.status) throw err;
        // Le détail reste dans le journal du serveur.
        console.error(err);
        fail(409, 'Le robot ne répond pas');
    }
}

exports.start = () => order('start');
exports.stop = () => order('stop');
exports.dock = () => order('dock');

// Change de robot : la démo et les tests.
exports.use = function (other) {
    robot = other;
    last = UNKNOWN;
};
