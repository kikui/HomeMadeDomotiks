const { test, before, after, beforeEach, mock } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const jwt = require('jsonwebtoken');

const SECRET = crypto.randomBytes(32).toString('hex');
process.env.TOKEN_SECRET = SECRET;
const app = require('../src/app');
const Robot = require('../src/models/robot.model');
const User = require('../src/models/user.model');
const { createRobot } = require('../src/robots');
const { SimulatedRobot } = require('../src/robots/simule');

const MINUTE = 60_000;
const HEURE = 60 * MINUTE;
let server, url, robot;
User.trust({ x: false, chef: true });

before(async () => {
    // Seule l'heure est simulée : les délais du réseau restent réels.
    mock.timers.enable({ apis: ['Date'], now: Date.parse('2030-01-15T11:00:00Z') });
    server = app.listen(0, '127.0.0.1');
    await new Promise((resolve) => server.once('listening', resolve));
    url = `http://127.0.0.1:${server.address().port}/api/v1/robot`;
});

after(() => {
    mock.timers.reset();
    server?.close();
});

beforeEach(() => {
    robot = new SimulatedRobot();
    Robot.use(robot);
});

const connexion = (contenu, secret = SECRET) => ({
    Authorization: `Bearer ${jwt.sign({ id: 'x', isAdmin: false, expiresAt: Date.now() + HEURE, ...contenu }, secret)}`,
});
const lire = async () => (await fetch(url, { headers: connexion() })).json();
const ordonner = (ordre, headers = connexion()) => fetch(`${url}/${ordre}`, { method: 'POST', headers });
const etat = ({ status, battery }) => [status, battery];
const passer = (minutes) => mock.timers.tick(minutes * MINUTE);

test('robot : lancer, arrêter, renvoyer à la base ; état et batterie suivent', async () => {
    const base = { name: 'Robot aspirateur', isSimulated: true, status: 'docked', battery: 100, problem: null, isOnline: true };
    assert.deepEqual(await lire(), base);

    const lance = await ordonner('start');
    assert.equal(lance.status, 202);
    assert.deepEqual(await lance.json(), { ...base, status: 'cleaning' });
    passer(10);
    assert.deepEqual(etat(await lire()), ['cleaning', 90]);

    assert.deepEqual(etat(await (await ordonner('stop')).json()), ['idle', 90]);
    passer(60);
    assert.deepEqual(etat(await lire()), ['idle', 90], 'arrêté, il reste sur place');

    assert.deepEqual(etat(await (await ordonner('dock')).json()), ['returning', 90]);
    passer(2);
    assert.deepEqual(etat(await lire()), ['docked', 88]);
    passer(24);
    assert.deepEqual(etat(await lire()), ['docked', 100]);
    passer(600);
    assert.deepEqual(etat(await lire()), ['docked', 100]);
});

test('nettoyage fini : il rentre seul et se recharge, même si personne ne l’a regardé entre-temps', () => {
    robot.start();
    passer(45);
    assert.deepEqual(etat(robot.read()), ['returning', 55]);
    passer(2);
    assert.deepEqual(etat(robot.read()), ['docked', 53]);

    const seul = new SimulatedRobot();
    seul.start();
    passer(45 + 2 + 10);
    assert.deepEqual(etat(seul.read()), ['docked', 58]);
});

test('batterie faible : au travail il rentre avant la fin ; trop faible, il refuse de partir', async () => {
    robot = new SimulatedRobot({ battery: 25 });
    Robot.use(robot);
    await ordonner('start');
    passer(11);
    assert.deepEqual(etat(await lire()), ['returning', 14]);
    passer(1);
    const refus = await ordonner('start');
    assert.equal(refus.status, 409);
    assert.equal((await refus.json()).message, 'Batterie trop faible (13 %)');
    passer(14);
    assert.equal((await ordonner('start')).status, 202, 'rechargé à 20 %');
});

test('un ordre déjà exécuté ne change rien : relancer ne recommence pas le nettoyage', () => {
    robot.stop();
    robot.dock();
    assert.equal(robot.read().status, 'docked');
    robot.start();
    passer(40);
    robot.start();
    passer(5);
    assert.equal(robot.read().status, 'returning');
    robot.dock();
    passer(2);
    assert.equal(robot.read().status, 'docked');
});

test('bloqué : il dit pourquoi et refuse de partir, jusqu’à sa libération', async () => {
    await ordonner('start');
    robot.block('brosse coincée');
    const { status, problem } = await lire();
    assert.deepEqual([status, problem], ['error', 'brosse coincée']);
    for (const ordre of ['start', 'dock']) {
        const refus = await ordonner(ordre);
        assert.deepEqual([refus.status, (await refus.json()).message], [409, 'Robot bloqué : brosse coincée']);
    }
    robot.release();
    assert.equal((await ordonner('dock')).status, 202);
    assert.equal((await lire()).problem, null);
});

test('robot injoignable : dernier état connu, ordre refusé sans montrer le détail', async (t) => {
    const journal = t.mock.method(console, 'error', () => {});
    let enPanne = true;
    const joindre = async (resultat) => {
        if (enPanne) throw new Error('détail interne de robot.exemple.test');
        return resultat;
    };
    Robot.use({
        name: 'Vrai robot', isSimulated: false,
        read: () => joindre({ status: 'cleaning', battery: 64, problem: null, interne: 'détail interne' }), start: joindre, stop: joindre, dock: joindre,
    });
    const inconnu = { name: 'Vrai robot', isSimulated: false, status: null, battery: null, problem: null, isOnline: false };
    assert.deepEqual(await lire(), inconnu);
    enPanne = false;
    const connu = { ...inconnu, status: 'cleaning', battery: 64, isOnline: true };
    assert.deepEqual(await lire(), connu);
    enPanne = true;
    assert.deepEqual(await lire(), { ...connu, isOnline: false });

    const refus = await ordonner('stop');
    assert.equal(refus.status, 409);
    assert.deepEqual(await refus.json(), { message: 'Le robot ne répond pas', status: 409 });
    assert.match(String(journal.mock.calls[0].arguments[0]), /détail interne/);
});

test('robot muet : la réponse arrive quand même, avant les 5 secondes que la page attend', async () => {
    Robot.use({ name: 'Muet', isSimulated: false, read: () => new Promise(() => {}) });
    const debut = performance.now();
    assert.equal((await lire()).isOnline, false);
    assert.ok(performance.now() - debut < 4900);
});

test('sans connexion valable : le robot ne se lit ni ne se commande ; ordre inconnu 404', async () => {
    for (const entetes of [{}, connexion({ expiresAt: Date.now() - 1 }), connexion({}, 'autre')]) {
        const res = await fetch(url, { headers: entetes });
        assert.equal(res.status, 401);
        assert.doesNotMatch(await res.text(), /battery/);
        for (const ordre of ['start', 'stop', 'dock']) assert.equal((await ordonner(ordre, entetes)).status, 401, ordre);
    }
    assert.equal(robot.read().status, 'docked');
    assert.equal((await ordonner('block')).status, 404);
});

test('ROBOT : une valeur inconnue se dit au démarrage', () => {
    assert.equal(createRobot('simule').isSimulated, true);
    for (const inconnu of ['dreame', 'toString']) assert.throws(() => createRobot(inconnu), /Variable ROBOT : .* attendu : simule/);
});
