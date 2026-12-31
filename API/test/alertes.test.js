// Les alertes : une base, une carte simulée ; seule l'heure est simulée, `passer(minutes)` l'avance en échangeant chaque minute.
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
const Alerte = require('../src/models/alerte.model');
const Capteur = require('../src/models/capteur.model');
const Journal = require('../src/models/journal.model');
const Lumos = require('../src/models/lumos.model');
const User = require('../src/models/user.model');
const { SimulatedCard } = require('../scripts/carte-simulee');

const MINUTE = 60_000;
const DEBUT = Date.parse('2030-01-15T11:00:00Z');

let mongo, server, url, carte, mesures;
User.trust({ x: false });

before(async () => {
    mongo = await MongoMemoryServer.create();
    await mongoose.connect(mongo.getUri('test'));
    await Promise.all([Alerte.init(), Capteur.init(), Journal.init()]);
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
    Lumos.clear();
    await Promise.all([Alerte, Capteur, Journal].map((modele) => modele.clear()));
    mesures = { temperature: 20, humidity: 45 };
    carte = new SimulatedCard({ url, key: KEY, id: 'demo', sensors: [{ id: 'cave', room: 'Cave', read: () => ({ ...mesures }) }] });
    await carte.sync();
    await Alerte.run();
    // Le froid arrive ici d'un coup : les chutes de température ont leurs propres essais (chutes.test.js).
    await Alerte.replace('demo', 'cave', { minTemperature: 15, maxTemperature: 28, maxHumidity: 70, maxDrop: null });
});

const appeler = (method = 'GET', chemin = '', corps, connecte = true) => fetch(`${url}/api/v1/alertes${chemin}`, {
    method,
    headers: {
        ...(corps !== undefined && { 'Content-Type': 'application/json' }),
        ...(connecte && { Authorization: `Bearer ${jwt.sign({ id: 'x', isAdmin: false, expiresAt: Date.now() + 86_400_000 }, SECRET)}` }),
    },
    body: corps && JSON.stringify(corps),
});
const lire = async () => (await appeler()).json();
const alertes = async () => (await lire()).alertes.map(({ kind, detail }) => [kind, detail]);
const regler = (minTemperature, maxHumidity, maxTemperature = 28) => appeler('PUT', '/demo/cave', { minTemperature, maxTemperature, maxHumidity });
const iso = (minutes) => new Date(DEBUT + minutes * MINUTE).toISOString();
async function lignes() {
    await Journal.flush();
    const { events } = await Journal.read({ id: 'x', isAdmin: true });
    return events.map(({ text, how, problem }) => [text, how, problem]).reverse();
}
async function passer(minutes, { echange = true } = {}) {
    for (let i = 0; i < minutes; i++) {
        mock.timers.tick(MINUTE);
        if (echange) await carte.sync();
        await Alerte.run();
    }
}
// L'API redémarre : la mémoire est perdue, la base reste.
async function redemarrer() {
    await Capteur.flush();
    await Alerte.flush();
    Lumos.clear();
    Capteur.forget('demo', 'cave');
    await Alerte.load();
}

test('une pièce ordinaire : aucune alerte, des seuils par défaut', async () => {
    await passer(60);
    assert.deepEqual(await lire(), { alertes: [], seuils: [{ card: 'demo', id: 'cave', minTemperature: 15, maxTemperature: 28, maxHumidity: 70, maxDrop: null }], prises: { hours: 6 }, passages: { ignored: [] } });
    assert.deepEqual(await lignes(), []);
});

test('trop humide : prévient après 30 minutes, une seule fois, et dit quand c’est fini', async () => {
    mesures.humidity = 78;
    await passer(30);
    assert.deepEqual(await alertes(), [], 'mesuré trop humide depuis 29 minutes');
    await passer(1);
    assert.deepEqual((await lire()).alertes, [{
        card: 'demo', id: 'cave', room: 'Cave', kind: 'humid', label: 'trop humide', detail: '78 %, 70 % au plus', since: iso(1), canForget: false,
    }]);
    mesures.humidity = 74;
    await passer(20);
    assert.deepEqual(await alertes(), [['humid', '74 %, 70 % au plus']], 'la mesure du moment');
    // Juste sous le seuil : l'alerte ne clignote pas.
    mesures.humidity = 69;
    await passer(5);
    assert.equal((await alertes()).length, 1);
    mesures.humidity = 67;
    await passer(1);
    assert.deepEqual(await alertes(), []);
    assert.deepEqual(await lignes(), [
        ['Cave : trop humide', '78 %, 70 % au plus', null], ['Cave : humidité revenue à la normale', '67 %', null],
    ]);
});

test('une douche de 20 minutes ne prévient pas, et le compte repart de zéro', async () => {
    for (let i = 0; i < 3; i++) {
        mesures.humidity = 85;
        await passer(20);
        mesures.humidity = 60;
        await passer(1);
    }
    assert.deepEqual(await alertes(), []);
});

test('trop froid, en même temps que trop humide', async () => {
    mesures = { temperature: 12.4, humidity: 80 };
    await passer(31);
    assert.deepEqual(await alertes(), [['cold', '12,4 °C, 15 °C au moins'], ['humid', '80 %, 70 % au plus']]);
    mesures.temperature = 15.4;
    await passer(1);
    assert.equal((await alertes()).length, 2);
    mesures.temperature = 15.5;
    await passer(1);
    assert.deepEqual(await alertes(), [['humid', '80 %, 70 % au plus']]);
});

test('trop chaud : prévient après 30 minutes, ne clignote pas, et le seuil se règle ou se coupe', async () => {
    mesures.temperature = 31.2;
    await passer(30);
    assert.deepEqual(await alertes(), []);
    await passer(1);
    assert.deepEqual((await lire()).alertes, [{
        card: 'demo', id: 'cave', room: 'Cave', kind: 'hot', label: 'trop chaud', detail: '31,2 °C, 28 °C au plus', since: iso(1), canForget: false,
    }]);
    mesures.temperature = 27.6;
    await passer(5);
    assert.equal((await alertes()).length, 1, 'juste sous le seuil');
    mesures.temperature = 27.5;
    await passer(1);
    assert.deepEqual(await alertes(), []);
    assert.deepEqual(await lignes(), [
        ['Cave : trop chaud', '31,2 °C, 28 °C au plus', null], ['Cave : température redescendue à la normale', '27,5 °C', null],
    ]);
    assert.deepEqual(await (await regler(15, 70, 25)).json(), { card: 'demo', id: 'cave', minTemperature: 15, maxTemperature: 25, maxHumidity: 70, maxDrop: null });
    await passer(31);
    assert.deepEqual(await alertes(), [['hot', '27,5 °C, 25 °C au plus']]);
    await redemarrer();
    assert.deepEqual([await alertes(), (await lire()).seuils[0].maxTemperature], [[['hot', '27,5 °C, 25 °C au plus']], 25]);
    await regler(15, 70, null);
    await passer(40);
    assert.deepEqual(await alertes(), []);
});

test('du trop froid au trop chaud : l’une finit, l’autre a ses 30 minutes', async () => {
    mesures.temperature = 12;
    await passer(31);
    mesures.temperature = 33;
    await passer(1);
    assert.deepEqual(await alertes(), []);
    await passer(30);
    assert.deepEqual(await alertes(), [['hot', '33 °C, 28 °C au plus']]);
    assert.deepEqual((await lignes()).map(([text]) => text), ['Cave : trop froid', 'Cave : température revenue à la normale', 'Cave : trop chaud']);
});

test('un capteur enregistré avant le seuil « trop chaud » prend celui par défaut', async () => {
    await Alerte.flush();
    await mongoose.model('surveillances').updateOne({ id: 'cave' }, { $set: { minTemperature: 12, maxHumidity: null }, $unset: { maxTemperature: '' } });
    await redemarrer();
    assert.deepEqual((await lire()).seuils, [{ card: 'demo', id: 'cave', minTemperature: 12, maxTemperature: 28, maxHumidity: null, maxDrop: null }]);
});

test('carte muette : prévient après 10 minutes, puis dit que le capteur répond', async () => {
    await passer(9, { echange: false });
    assert.deepEqual(await alertes(), []);
    await passer(1, { echange: false });
    const [alerte] = (await lire()).alertes;
    assert.deepEqual([alerte.kind, alerte.label, alerte.detail, alerte.since, alerte.canForget], ['silent', 'capteur muet', null, iso(0), true]);
    await passer(30, { echange: false });
    await passer(1);
    assert.deepEqual(await alertes(), []);
    assert.deepEqual(await lignes(), [['Cave : capteur muet', null, 'Aucune nouvelle du capteur'], ['Cave : le capteur répond à nouveau', null, null]]);
});

test('une mesure en panne : muet pour elle, l’autre reste surveillée', async () => {
    mesures = { temperature: null, humidity: 80 };
    await passer(31);
    assert.deepEqual(await alertes(), [['silent', 'pas de mesure : température'], ['humid', '80 %, 70 % au plus']]);
    assert.equal((await lire()).alertes[0].canForget, false, 'il répond encore');
    assert.deepEqual((await lignes())[0], ['Cave : capteur muet', null, 'Pas de mesure : température']);
});

test('un capteur que sa carte n’annonce plus est muet, lui aussi', async () => {
    carte.sensors = [];
    await passer(10);
    assert.deepEqual(await alertes(), [['silent', null]]);
});

test('une carte qui se tait un instant ne ferme pas l’alerte ; muette pour de bon, si', async () => {
    mesures.humidity = 80;
    await passer(31);
    await passer(5, { echange: false });
    assert.deepEqual(await alertes(), [['humid', '80 %, 70 % au plus']]);
    await passer(5, { echange: false });
    assert.deepEqual(await alertes(), [['silent', null]]);
    assert.equal((await lignes()).length, 2, 'rien n’est dit « revenu à la normale »');
});

test('un redémarrage garde les seuils, l’alerte en cours et un capteur jamais revenu', async () => {
    assert.equal((await regler(null, 60)).status, 200);
    mesures.humidity = 65;
    await passer(31);
    await redemarrer();
    assert.deepEqual(await alertes(), [['humid', '65 %, 60 % au plus']]);
    await passer(5);
    assert.equal((await lignes()).length, 1, 'pas notée deux fois');
    assert.deepEqual((await lire()).seuils, [{ card: 'demo', id: 'cave', minTemperature: null, maxTemperature: 28, maxHumidity: 60, maxDrop: null }]);

    await redemarrer();
    await passer(9, { echange: false });
    assert.deepEqual((await alertes()).map(([kind]) => kind), ['humid'], 'le temps que la carte revienne');
    await passer(1, { echange: false });
    assert.deepEqual(await alertes(), [['silent', null]]);
});

test('redémarrer ne fait pas repartir le compte : ni celui d’une pièce trop froide, ni celui d’un capteur muet', async () => {
    mesures.temperature = 12;
    await passer(20);
    await redemarrer();
    await passer(10);
    assert.deepEqual(await alertes(), []);
    await passer(1);
    assert.deepEqual((await lire()).alertes.map(({ kind, since }) => [kind, since]), [['cold', iso(1)]]);
    mesures.temperature = 20;
    await passer(1);
    for (let i = 0; i < 3; i++) {
        await passer(3, { echange: false });
        await redemarrer();
    }
    await passer(1, { echange: false });
    assert.deepEqual((await lire()).alertes.map(({ kind, since }) => [kind, since]), [['silent', iso(32)]]);
    assert.equal((await lignes()).length, 3);
});

test('l’API arrêtée longtemps : rien n’est affirmé de ce qu’elle n’a pas pu entendre', async () => {
    mesures.temperature = 12;
    await passer(20);
    await redemarrer();
    mock.timers.tick(40 * MINUTE);
    await Alerte.load();
    await passer(30);
    assert.deepEqual(await alertes(), [], 'le compte repart de zéro');
    await passer(1);
    assert.deepEqual((await alertes()).map(([kind]) => kind), ['cold']);
});

test('une carte coupée juste avant l’API a une minute pour revenir avec elle', async () => {
    await passer(2, { echange: false });
    await redemarrer();
    mock.timers.tick(40 * MINUTE);
    await Alerte.load();
    await Alerte.run();
    assert.deepEqual(await alertes(), []);
    await passer(1);
    assert.deepEqual([await alertes(), await lignes()], [[], []]);
});

test('trop humide, muet, puis de retour : la même alerte reprend, ou finit, sans être annoncée deux fois', async () => {
    mesures.humidity = 80;
    await passer(31);
    await passer(20, { echange: false });
    await redemarrer();
    assert.deepEqual(await alertes(), [['silent', null]]);
    await passer(1);
    assert.deepEqual(await alertes(), [['humid', '80 %, 70 % au plus']]);
    await passer(20, { echange: false });
    mesures.humidity = 50;
    await passer(1);
    assert.deepEqual(await alertes(), []);
    assert.deepEqual((await lignes()).map(([text]) => text), ['Cave : trop humide', 'Cave : capteur muet', 'Cave : le capteur répond à nouveau',
        'Cave : capteur muet', 'Cave : le capteur répond à nouveau', 'Cave : humidité revenue à la normale']);
});

test('une sonde en panne, et la carte se tait un instant : l’alerte de l’autre mesure reste', async () => {
    mesures = { temperature: null, humidity: 80 };
    await passer(15);
    await passer(1, { echange: false });
    await passer(15);
    assert.deepEqual((await alertes()).map(([kind]) => kind), ['silent', 'humid'], 'le compte n’est pas reparti');
    await passer(1, { echange: false });
    assert.deepEqual((await alertes()).map(([kind]) => kind), ['silent', 'humid']);
    await passer(5);
    assert.equal((await lignes()).length, 2);
});

test('changer un seuil : l’alerte suit, sans rien dire de faux au journal', async () => {
    mesures = { temperature: 12, humidity: 75 };
    await passer(31);
    assert.deepEqual(await (await regler(10, 80)).json(), { card: 'demo', id: 'cave', minTemperature: 10, maxTemperature: 28, maxHumidity: 80, maxDrop: null });
    assert.deepEqual(await alertes(), []);
    await regler(12.5, 72);
    assert.deepEqual(await alertes(), [], '30 minutes de nouveau');
    await passer(31);
    assert.deepEqual(await alertes(), [['cold', '12 °C, 12,5 °C au moins'], ['humid', '75 %, 72 % au plus']]);
    await regler(null, 74);
    assert.deepEqual(await alertes(), [['humid', '75 %, 74 % au plus']], 'toujours dépassé : elle reste');
    await regler(null, null);
    await passer(60);
    assert.deepEqual(await alertes(), []);
    assert.equal((await lignes()).length, 4);
});

test('refus : seuil mal formé 400, capteur inconnu 404, sans connexion 401', async () => {
    const bons = { minTemperature: 15, maxTemperature: 28, maxHumidity: 70 };
    for (const corps of [{}, { minTemperature: 15 }, { minTemperature: 15, maxHumidity: 70 }, { ...bons, minTemperature: '15' }, { ...bons, minTemperature: 36 },
        { ...bons, maxTemperature: 9 }, { ...bons, maxTemperature: 51 }, { ...bons, maxHumidity: 101 }, { ...bons, maxHumidity: 19 }, []]) {
        const res = await appeler('PUT', '/demo/cave', corps);
        assert.equal(res.status, 400, JSON.stringify(corps));
        assert.match((await res.json()).message, /^Seuil « trop /);
    }
    for (const minTemperature of [28, 30]) {
        const res = await appeler('PUT', '/demo/cave', { ...bons, minTemperature });
        assert.equal(res.status, 400);
        assert.match((await res.json()).message, /plus bas/, 'trop froid et trop chaud à la fois');
    }
    assert.equal((await appeler('PUT', '/demo/cave')).status, 400);
    assert.equal((await appeler('PUT', '/demo/grenier', bons)).status, 404);
    assert.equal((await appeler('DELETE', '/demo/grenier')).status, 404);
    for (const [method, chemin] of [['GET', ''], ['PUT', '/demo/cave'], ['DELETE', '/demo/cave']]) {
        const res = await appeler(method, chemin, undefined, false);
        assert.equal(res.status, 401);
        assert.doesNotMatch(await res.text(), /cave/i);
    }
    assert.deepEqual((await lire()).seuils[0].minTemperature, 15);
});

test('oublier un capteur : refusé tant qu’il répond ; ensuite il disparaît, et revient neuf', async () => {
    await regler(5, 90);
    assert.equal((await appeler('DELETE', '/demo/cave')).status, 409);
    await passer(10, { echange: false });
    assert.equal((await appeler('DELETE', '/demo/cave')).status, 204);
    await passer(20, { echange: false });
    assert.deepEqual(await lire(), { alertes: [], seuils: [], prises: { hours: 6 }, passages: { ignored: [] } });
    assert.deepEqual(Capteur.findAll(), []);
    assert.equal(await mongoose.model('surveillances').countDocuments(), 0);
    await passer(1);
    assert.deepEqual((await lire()).seuils, [{ card: 'demo', id: 'cave', minTemperature: 15, maxTemperature: 28, maxHumidity: 70, maxDrop: 3 }]);
});

test('base en panne : les alertes marchent, et s’enregistrent à son retour', async (t) => {
    t.mock.method(console, 'error', () => {});
    const Watch = mongoose.model('surveillances');
    const panne = t.mock.method(Watch, 'updateOne', async () => { throw new Error('panne voulue par le test'); });
    mesures.humidity = 80;
    await passer(31);
    assert.equal((await alertes()).length, 1);
    assert.equal((await regler(15, 90)).status, 500);
    assert.equal((await lire()).seuils[0].maxHumidity, 70, 'pas enregistré : pas changé');
    panne.mock.restore();
    await passer(2);
    assert.equal((await Watch.findOne().lean()).alerts.humid.detail, '80 %, 70 % au plus');
});
