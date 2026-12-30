// Les alertes du robot aspirateur et de la serrure : une base, des appareils simulés qu'on rend muets ; seule l'heure est simulée,
// `passer(minutes)` l'avance de trente secondes en trente secondes.
const { test, before, after, beforeEach, mock } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');

const SECRET = crypto.randomBytes(32).toString('hex');
process.env.TOKEN_SECRET = SECRET;
const app = require('../src/app');
const Appareil = require('../src/models/appareil.model');
const Horloge = require('../src/horloge');
const Journal = require('../src/models/journal.model');
const Porte = require('../src/models/porte.model');
const Robot = require('../src/models/robot.model');
const User = require('../src/models/user.model');
const { SimulatedRobot } = require('../src/robots/simule');
const { SimulatedLock } = require('../src/serrures/simule');

const MINUTE = 60_000;
const DEBUT = Date.parse('2030-01-15T11:00:00Z');
let mongo, server, url, robot, muets, lectures;
User.trust({ x: false });

// Le même appareil, qui se tait tant que son nom est dans `muets`.
const taisable = (nom, appareil) => new Proxy(appareil, {
    get(cible, cle) {
        const valeur = cible[cle];
        if (typeof valeur !== 'function') return valeur;
        return (...args) => {
            if (cle === 'read') lectures++;
            if (muets.has(nom)) throw new Error('muet');
            return valeur.apply(cible, args);
        };
    },
});

before(async () => {
    mongo = await MongoMemoryServer.create();
    await mongoose.connect(mongo.getUri('test'));
    await Promise.all([Appareil.init(), Journal.init()]);
    mock.timers.enable({ apis: ['Date'], now: DEBUT });
    server = app.listen(0, '127.0.0.1');
    await new Promise((resolve) => server.once('listening', resolve));
    url = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
    mock.timers.reset();
    server?.close();
    await mongoose.disconnect();
    await mongo?.stop();
});

beforeEach(async () => {
    mock.timers.setTime(DEBUT);
    await Promise.all([Appareil, Journal, Porte].map((modele) => modele.clear()));
    muets = new Set();
    lectures = 0;
    robot = new SimulatedRobot();
    Robot.use(taisable('robot', robot));
    Porte.use(taisable('serrure', new SimulatedLock()));
    await Appareil.run();
});

async function alertes() {
    const Authorization = `Bearer ${jwt.sign({ id: 'x', isAdmin: false, expiresAt: Date.now() + 86_400_000 }, SECRET)}`;
    return (await (await fetch(`${url}/api/v1/alertes`, { headers: { Authorization } })).json()).alertes;
}
const dites = async () => (await alertes()).map(({ id, label, detail }) => [id, label, detail]);
const iso = (minutes) => new Date(DEBUT + minutes * MINUTE).toISOString();
async function lignes() {
    await Journal.flush();
    const { events } = await Journal.read({ id: 'x', isAdmin: false });
    return events.map(({ text, problem }) => [text, problem]).reverse();
}
async function passer(minutes) {
    for (let i = 0; i < minutes * 2; i++) {
        mock.timers.tick(MINUTE / 2);
        await Appareil.run();
    }
}
// L'API redémarre : la mémoire est perdue, la base reste.
async function redemarrer() {
    await Appareil.flush();
    await Appareil.load();
}

test('robot bloqué : prévient après 2 minutes, dit par quoi, et cesse une fois dégagé', async () => {
    await passer(5);
    robot.block('brosse coincée');
    await passer(2);
    assert.deepEqual(await alertes(), []);
    await passer(0.5);
    assert.deepEqual(await alertes(), [{
        card: null, id: 'robot', room: null, kind: 'robot', name: 'Robot aspirateur', label: 'bloqué', detail: 'brosse coincée', since: iso(5.5), canForget: false,
    }]);
    robot.block('roue bloquée');
    await passer(30);
    assert.deepEqual(await dites(), [['robot', 'bloqué', 'roue bloquée']], 'autre chose le bloque : la même alerte, à jour');
    robot.release();
    await passer(0.5);
    assert.deepEqual(await alertes(), []);
    assert.deepEqual(await lignes(), [['Robot aspirateur : bloqué', 'Brosse coincée'], ['Robot aspirateur : débloqué', null]]);
});

test('serrure ou robot muets : préviennent après 10 minutes, chacun pour soi, et cessent au retour', async () => {
    muets.add('serrure');
    await passer(9.5);
    assert.deepEqual(await alertes(), []);
    await passer(0.5);
    assert.deepEqual(await alertes(), [{
        card: null, id: 'serrure', room: null, kind: 'lock', name: 'Serrure', label: 'ne répond plus', detail: null, since: iso(0), canForget: false,
    }]);
    muets.add('robot');
    await passer(10);
    assert.deepEqual(await dites(), [['serrure', 'ne répond plus', null], ['robot', 'ne répond plus', null]]);
    muets.delete('serrure');
    await passer(0.5);
    assert.deepEqual(await dites(), [['robot', 'ne répond plus', null]]);
    muets.clear();
    await passer(0.5);
    assert.deepEqual(await alertes(), []);
    assert.deepEqual(await lignes(), [
        ['Serrure : ne répond plus', "La porte ne peut être ni verrouillée ni ouverte depuis l'application"],
        ['Robot aspirateur : ne répond plus', 'Aucune nouvelle du robot'], ['Serrure : répond à nouveau', null], ['Robot aspirateur : répond à nouveau', null],
    ]);
});

test('des coupures courtes et une brosse dégagée aussitôt ne préviennent pas, et le compte repart de zéro', async () => {
    for (let i = 0; i < 4; i++) {
        muets.add('serrure');
        robot.block('brosse coincée');
        await passer(1.5);
        robot.release();
        await passer(7);
        muets.clear();
        await passer(0.5);
    }
    assert.deepEqual([await alertes(), await lignes()], [[], []]);
});

test('bloqué puis muet : une seule alerte, le silence ; au retour, bloqué reprend sans nouvelle ligne, ou finit', async () => {
    robot.block('brosse coincée');
    await passer(5);
    muets.add('robot');
    await passer(5);
    assert.deepEqual(await dites(), [['robot', 'bloqué', 'brosse coincée']]);
    await passer(10);
    assert.deepEqual(await dites(), [['robot', 'ne répond plus', null]]);
    muets.clear();
    await passer(0.5);
    assert.deepEqual((await alertes()).map(({ label, since }) => [label, since]), [['bloqué', iso(0.5)]]);
    muets.add('robot');
    await passer(15);
    robot.release();
    muets.clear();
    await passer(0.5);
    assert.deepEqual(await alertes(), []);
    assert.deepEqual((await lignes()).map(([text]) => text.split(' : ')[1]), ['bloqué', 'ne répond plus', 'répond à nouveau', 'ne répond plus', 'répond à nouveau', 'débloqué']);
});

test('un redémarrage garde les alertes sans les noter deux fois, ni faire repartir le compte', async () => {
    robot.block('brosse coincée');
    muets.add('serrure');
    for (let i = 0; i < 3; i++) {
        await passer(3);
        await redemarrer();
    }
    assert.deepEqual(await dites(), [['robot', 'bloqué', 'brosse coincée']]);
    await passer(1);
    const avant = await alertes();
    assert.deepEqual(avant.map(({ id, since }) => [id, since]), [['serrure', iso(0)], ['robot', iso(0.5)]]);
    await redemarrer();
    assert.deepEqual(await alertes(), avant);
    await passer(20);
    assert.equal((await lignes()).length, 2);
    robot.release();
    muets.clear();
    await passer(0.5);
    await redemarrer();
    assert.deepEqual(await alertes(), []);
    assert.equal((await lignes()).length, 4);
});

test('coupée avec l’API pendant des heures, la serrure a une minute pour revenir', async () => {
    muets.add('serrure');
    await passer(3);
    await Appareil.flush();
    mock.timers.tick(180 * MINUTE);
    await Appareil.load();
    await Appareil.run();
    assert.deepEqual(await alertes(), []);
    muets.clear();
    await passer(15);
    assert.deepEqual([await alertes(), await lignes()], [[], []]);
});

test('n’interroge les appareils que toutes les 30 secondes, et jamais deux fois à la fois', async () => {
    lectures = 0;
    for (let i = 0; i < 60; i++) {
        mock.timers.tick(1000);
        await Promise.all([Appareil.run(), Appareil.run()]);
    }
    assert.equal(lectures, 4, 'deux appareils, deux fois');
});

test('base en panne : l’alerte marche et s’enregistre à son retour', async (t) => {
    t.mock.method(console, 'error', () => {});
    const Watch = mongoose.model('appareils');
    const panne = t.mock.method(Watch, 'updateOne', async () => { throw new Error('panne voulue par le test'); });
    muets.add('serrure');
    await passer(10);
    assert.equal((await alertes()).length, 1);
    panne.mock.restore();
    await passer(2);
    const { faults } = await Watch.findById('serrure').lean();
    assert.deepEqual([faults.silent.isAlert, faults.silent.since.toISOString()], [true, iso(0)]);
});

test('le serveur s’en occupe : relu au démarrage, vérifié chaque seconde', async () => {
    assert.ok(Horloge.RUNS.includes(Appareil.run));
    robot.block('brosse coincée');
    await passer(3);
    await Horloge.load();
    assert.deepEqual(await dites(), [['robot', 'bloqué', 'brosse coincée']]);
});
