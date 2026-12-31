// Quand les prises ont tourné, joint à l'historique d'une pièce : une base, une carte simulée ; seule l'heure est simulée,
// `passer(minutes)` l'avance en échangeant toutes les dix secondes.
const { test, before, after, beforeEach, mock } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');

const SECRET = crypto.randomBytes(32).toString('hex');
const KEY = crypto.randomBytes(32).toString('hex');
process.env.TOKEN_SECRET = SECRET;
process.env.CARD_KEY = KEY;
const app = require('../src/app');
const Capteur = require('../src/models/capteur.model');
const Lumos = require('../src/models/lumos.model');
const Marche = require('../src/models/marche.model');
const Prise = require('../src/models/prise.model');
const User = require('../src/models/user.model');
const { SimulatedCard, PLUGS } = require('../scripts/carte-simulee');

const MINUTE = 60_000;
const JOUR = 24 * 60;
const MIDI = Date.parse('2030-07-15T10:00:00Z');

let mongo, server, url, carte;
User.trust({ x: false });

before(async () => {
    mongo = await MongoMemoryServer.create();
    await mongoose.connect(mongo.getUri('test'));
    await Promise.all([Capteur.init(), Marche.init()]);
    mock.timers.enable({ apis: ['Date'], now: MIDI });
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

const brancher = (plugs = PLUGS) => new SimulatedCard({
    url, key: KEY, id: 'demo', plugs,
    sensors: [['salon', 'Salon'], ['bain', 'Salle de bain']].map(([id, room]) => ({ id, room, read: () => ({ temperature: 22, humidity: 50 }) })),
});

beforeEach(async () => {
    mock.timers.setTime(MIDI);
    Lumos.clear();
    Prise.clear();
    await Promise.all([Capteur.clear(), Marche.clear()]);
    carte = brancher();
    await carte.sync();
});

async function echanger() {
    await carte.sync();
    await Marche.flush();
}
async function passer(minutes) {
    for (let i = 0; i < minutes * 6; i++) {
        mock.timers.tick(10_000);
        await echanger();
    }
}
async function appuyer(id = 'ventilateur') {
    carte.press(id);
    await echanger();
}
// L'API oublie tout ce qui n'est pas en base.
async function redemarrer() {
    await Marche.flush();
    Lumos.clear();
    Prise.clear();
    await Marche.load();
}
async function prises(capteur = 'salon', period = 'day') {
    const res = await fetch(`${url}/api/v1/capteurs/demo/${capteur}/history?period=${period}`, {
        headers: { Authorization: `Bearer ${jwt.sign({ id: 'x', isAdmin: false, expiresAt: Date.now() + 30 * JOUR * MINUTE }, SECRET)}` },
    });
    assert.equal(res.status, 200);
    return (await res.json()).plugs;
}
// [début, fin, tourne encore], en minutes depuis midi, à la minute près : la fin est la dernière fois où elle a été vue en marche.
const marches = async (...args) => (await prises(...args)).flatMap(({ runs }) =>
    runs.map(({ from, to, isNow }) => [...[from, to].map((at) => Math.round((Date.parse(at) - MIDI) / MINUTE)), isNow]));

test('chaque marche se lit avec l’historique de sa pièce, et pas avec celui d’une autre', async () => {
    assert.deepEqual(await prises(), [{ card: 'demo', id: 'ventilateur', name: 'Ventilateur', runs: [] }]);
    await appuyer();
    await passer(20);
    assert.deepEqual(await prises(), [{
        card: 'demo', id: 'ventilateur', name: 'Ventilateur', runs: [{ from: new Date(MIDI).toISOString(), to: new Date(MIDI + 20 * MINUTE).toISOString(), isNow: true }],
    }]);
    await appuyer();
    await passer(10);
    await appuyer();
    await passer(5);
    await appuyer();
    assert.deepEqual(await marches(), [[0, 20, false], [30, 35, false]]);
    assert.deepEqual(await prises('bain'), [{ card: 'demo', id: 'deshumidificateur', name: 'Déshumidificateur', runs: [] }]);
});

test('allumée depuis l’appli : la marche commence quand la carte le confirme', async () => {
    Prise.order('demo', 'ventilateur', { isActive: true });
    assert.deepEqual(await marches(), []);
    await echanger();
    await echanger();
    await passer(3);
    assert.deepEqual(await marches(), [[0, 3, true]]);
});

test('un redémarrage de l’API ne coupe pas une marche, et n’en reprend pas une finie', async () => {
    await appuyer();
    await passer(20);
    await redemarrer();
    await passer(5);
    assert.deepEqual(await marches(), [[0, 25, true]]);
    await appuyer();
    await redemarrer();
    await passer(1);
    await appuyer();
    await passer(1);
    assert.deepEqual(await marches(), [[0, 25, false], [26, 27, true]]);
});

test('carte muette : un court silence ne coupe rien ; après un long, un trou', async () => {
    await appuyer();
    await passer(10);
    mock.timers.tick(3 * MINUTE);
    assert.deepEqual(await marches(), [[0, 10, false]], 'muette : on ne sait plus');
    await passer(7);
    assert.deepEqual(await marches(), [[0, 20, true]]);
    mock.timers.tick(30 * MINUTE);
    await passer(5);
    assert.deepEqual(await marches(), [[0, 20, false], [50, 55, true]]);
    // Revenue éteinte d'une coupure de courant : finie quand on l'a vue pour la dernière fois.
    mock.timers.tick(2 * MINUTE);
    carte = brancher();
    await passer(1);
    assert.deepEqual(await marches(), [[0, 20, false], [50, 55, false]]);
});

test('la période : une marche commencée avant y est, une finie avant n’y est plus', async () => {
    await appuyer();
    await passer(30);
    await appuyer();
    mock.timers.setTime(MIDI + (JOUR + 10) * MINUTE);
    await echanger();
    assert.deepEqual(await marches(), [[0, 30, false]]);
    mock.timers.tick(30 * MINUTE);
    await echanger();
    assert.deepEqual(await marches(), []);
    assert.deepEqual(await marches('salon', 'week'), [[0, 30, false]]);
});

test('prise changée de pièce, retirée ou sans pièce', async () => {
    const [ventilateur, autre] = PLUGS;
    await appuyer();
    await passer(10);
    carte = brancher([{ ...ventilateur, isActive: true, room: 'salle de bain', name: 'Ventilo' }, autre]);
    await passer(10);
    assert.deepEqual(await marches(), [[0, 10, false]]);
    assert.deepEqual((await prises('bain')).map(({ name, runs }) => [name, runs.length]), [['Ventilo', 1], ['Déshumidificateur', 0]]);
    // Plus annoncée : la marche s'arrête là, et reste lisible.
    carte = brancher([autre]);
    await passer(10);
    assert.deepEqual(await marches('bain'), [[10, 20, false]]);
    carte = brancher([{ ...ventilateur, isActive: true, room: null }]);
    await passer(1);
    assert.deepEqual([await marches(), await marches('bain')], [[[0, 10, false]], [[10, 20, false]]]);
});

test('base arrêtée : la carte continue, et les marches sont enregistrées au retour de la base', async (t) => {
    const Modele = mongoose.model('marches');
    const panne = t.mock.method(Modele, 'bulkWrite', async () => { throw new Error('base arrêtée'); });
    t.mock.method(console, 'error', () => {});
    await appuyer();
    await passer(0.5);
    await appuyer();
    assert.equal(panne.mock.callCount(), 1, 'nouvel essai au bout d’une minute seulement');
    assert.deepEqual((await marches()).length, 1);
    panne.mock.restore();
    await passer(1);
    assert.deepEqual((await Modele.find().lean()).map(({ id, isOver }) => [id, isOver]), [['ventilateur', true]]);
});

test('les vieilles marches s’effacent seules, et en base une prise qui tourne n’écrit qu’une fois par minute', async (t) => {
    const index = await mongoose.model('marches').collection.indexes();
    assert.equal(index.find((i) => i.key.until).expireAfterSeconds, 8 * 86_400);
    await appuyer();
    const ecrire = t.mock.method(mongoose.model('marches'), 'bulkWrite');
    await passer(10);
    assert.ok(ecrire.mock.callCount() <= 10, `${ecrire.mock.callCount()} écritures`);
});
