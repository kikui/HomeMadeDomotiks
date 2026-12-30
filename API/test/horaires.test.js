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
process.env.TIME_ZONE = 'Europe/Paris';
process.env.POSITION = '48.85,2.35';
const config = require('../config');
const app = require('../src/app');
const Absence = require('../src/models/absence.model');
const Ambiance = require('../src/models/ambiance.model');
const Horaire = require('../src/models/horaire.model');
const Lumos = require('../src/models/lumos.model');
const Porte = require('../src/models/porte.model');
const Robot = require('../src/models/robot.model');
const User = require('../src/models/user.model');
const { SimulatedRobot } = require('../src/robots/simule');
const { SimulatedLock } = require('../src/serrures/simule');
const { SimulatedCard } = require('../scripts/carte-simulee');

const SECONDE = 1000;
const MINUTE = 60 * SECONDE;
const HEURE = 60 * MINUTE;
const JOUR = 24 * HEURE;
// Un mardi d'hiver à midi, heure de Paris (UTC+1).
const MIDI = Date.parse('2030-01-15T11:00:00Z');
const TOUS = [1, 2, 3, 4, 5, 6, 7];

let mongo, server, url, carte, serrure, robot, nuit;
User.trust({ x: false, chef: true });

before(async () => {
    mongo = await MongoMemoryServer.create();
    await mongoose.connect(mongo.getUri('test'));
    await Ambiance.init();
    // Seule l'heure est simulée : les délais du réseau et de la base restent réels.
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

beforeEach(async () => {
    mock.timers.setTime(MIDI);
    Lumos.clear();
    await Promise.all([Horaire.clear(), Ambiance.clear(), Absence.clear(), Porte.clear()]);
    serrure = new SimulatedLock();
    serrure.unlock();
    Porte.use(serrure);
    robot = new SimulatedRobot();
    Robot.use(robot);
    carte = new SimulatedCard({ url, key: KEY, id: 'demo' });
    await carte.sync();
    nuit = await Ambiance.create({
        name: 'Bonne nuit', lamps: ['plafond', 'bande'].map((id) => ({ card: 'demo', id, isActive: false })), locksDoor: true,
    });
});

const connexion = (contenu, secret = SECRET) => ({
    Authorization: `Bearer ${jwt.sign({ id: 'x', isAdmin: false, expiresAt: Date.now() + 1000 * JOUR, ...contenu }, secret)}`,
});
const appeler = (method, chemin = '', corps, headers = connexion()) => fetch(`${url}/api/v1${chemin}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...headers },
    body: corps === undefined ? undefined : JSON.stringify(corps),
});
const lister = async () => (await (await appeler('GET', '/horaires')).json()).horaires;
async function creer(modifs) {
    const res = await appeler('POST', '/horaires', { ambiance: nuit.id, time: '23:00', days: TOUS, ...modifs });
    assert.equal(res.status, 201);
    return res.json();
}
const creerRobot = (modifs) => creer({ action: 'robot', ambiance: null, time: '10:00', ...modifs });
const nettoie = () => robot.read().status === 'cleaning';
const fermee = () => serrure.read().isLocked;
const allumee = () => carte.lamps.find((l) => l.id === 'plafond').isActive;
// Quelqu'un rallume et rouvre : ce qu'un lancement de « Bonne nuit » défait.
async function veiller() {
    serrure.unlock();
    await carte.sync();
    Lumos.order('demo', 'plafond', { isActive: true });
    await carte.sync();
    await carte.sync();
    assert.deepEqual([allumee(), fermee()], [true, false]);
}
// Va à cette heure (UTC), carte en ligne ou non, et fait ce que server.js fait chaque seconde. Rend si l'ambiance est partie.
async function aller(date, { enLigne = true } = {}) {
    mock.timers.setTime(Date.parse(date));
    if (enLigne) await carte.sync();
    await Horaire.run();
    if (enLigne) for (let i = 0; i < 2; i++) await carte.sync();
    return !allumee();
}

test('horaires : créer, lister, remplacer, supprimer ; gardés après un redémarrage', async () => {
    const soir = await creer({ days: [7, 1, 3] });
    assert.deepEqual(soir, { id: soir.id, action: 'ambiance', ambiance: nuit.id, time: '23:00', days: [1, 3, 7], isEnabled: true, last: null });
    const autre = await creer({ time: '07:05', isEnabled: false });
    assert.deepEqual(await lister(), [soir, autre]);
    const res = await appeler('PUT', `/horaires/${soir.id}`, { ambiance: nuit.id, time: '22:30', days: [5] });
    assert.deepEqual(await res.json(), { ...soir, time: '22:30', days: [5] });
    assert.equal((await appeler('DELETE', `/horaires/${autre.id}`)).status, 204);
    const avant = await lister();
    assert.deepEqual(avant, [{ ...soir, time: '22:30', days: [5] }]);
    await Horaire.load();
    assert.deepEqual(await lister(), avant);
});

test('horaire mal formé 400, inconnu 404, trop nombreux 409, sans connexion 401', async () => {
    const bon = { ambiance: nuit.id, time: '23:00', days: [1] };
    const { id } = await creer();
    const mauvais = [
        undefined, [], {}, { ...bon, isEnabled: 'oui' },
        ...[null, 'x', '0123456789abcdef01234567', { $ne: null }].map((ambiance) => ({ ...bon, ambiance })),
        ...['robots', null, ['robot']].map((action) => ({ ...bon, action })),
        { ...bon, action: 'robot' }, { ...bon, action: 'ambiance', ambiance: null },
        ...[null, '24:00', '7:00', 23, ['23:00'], 'sunset+0', 'sunset+181', 'noon'].map((time) => ({ ...bon, time })),
        ...[null, [], [0], [8], [1, 1], [1.5], ['1'], 1].map((days) => ({ ...bon, days })),
    ];
    for (const corps of mauvais) {
        assert.equal((await appeler('POST', '/horaires', corps)).status, 400, JSON.stringify(corps));
        assert.equal((await appeler('PUT', `/horaires/${id}`, corps)).status, 400, JSON.stringify(corps));
    }
    for (const inconnu of ['0123456789abcdef01234567', 'x']) {
        assert.equal((await appeler('PUT', `/horaires/${inconnu}`, bon)).status, 404);
        assert.equal((await appeler('DELETE', `/horaires/${inconnu}`)).status, 404);
    }
    for (const [method, chemin] of [['GET', ''], ['POST', ''], ['PUT', `/${id}`], ['DELETE', `/${id}`]]) {
        for (const headers of [{}, connexion({}, 'autre')]) {
            assert.equal((await appeler(method, `/horaires${chemin}`, method === 'GET' ? undefined : bon, headers)).status, 401);
        }
    }
    for (let i = 1; i < 50; i++) await Horaire.create(bon);
    assert.equal((await appeler('POST', '/horaires', bon)).status, 409);
});

test('à l’heure dite, l’ambiance part une seule fois : lampes éteintes, porte verrouillée', async () => {
    await creer();
    await veiller();
    assert.equal(await aller('2030-01-15T21:59:59Z'), false);
    assert.equal(await aller('2030-01-15T22:00:00Z'), true);
    assert.equal(fermee(), true);
    assert.deepEqual((await lister())[0].last, { at: '2030-01-15T22:00:00.000Z', problem: null });
    // Qui se relève peut rallumer, redémarrage de l'API compris.
    await veiller();
    assert.equal(await aller('2030-01-15T22:00:30Z'), false);
    await Horaire.load();
    assert.equal(await aller('2030-01-15T22:01:00Z'), false);
    assert.equal(fermee(), false);
    assert.equal(await aller('2030-01-16T22:00:10Z'), true, 'et de nouveau le lendemain');
});

test('seulement les jours choisis, à l’heure de la maison ; désactivé : jamais', async () => {
    // Mercredi, à 00:30 à Paris : encore mardi en UTC.
    const { id, last, ...horaire } = await creer({ time: '00:30', days: [3] });
    await veiller();
    assert.equal(await aller('2030-01-14T23:30:00Z'), false, 'mardi');
    assert.equal(await aller('2030-01-15T23:30:00Z'), true, 'mercredi');
    await veiller();
    assert.equal(await aller('2030-01-16T23:30:00Z'), false, 'jeudi');
    await appeler('PUT', `/horaires/${id}`, { ...horaire, isEnabled: false });
    assert.equal(await aller('2030-01-22T23:30:00Z'), false, 'désactivé');
    // Réactivé juste après l'heure : attendre la semaine suivante.
    mock.timers.setTime(Date.parse('2030-01-22T23:31:00Z'));
    await appeler('PUT', `/horaires/${id}`, horaire);
    assert.equal(await aller('2030-01-22T23:32:00Z'), false, 'réactivé trop tard');
    assert.equal(await aller('2030-01-29T23:30:00Z'), true);
});

test('enregistrer un horaire déjà passé ne lance rien ce jour-là', async () => {
    await veiller();
    await creer({ time: '11:55' });
    await creer({ time: '12:00' });
    assert.equal(await aller('2030-01-15T11:00:30Z'), false);
    assert.equal(await aller('2030-01-16T10:55:00Z'), true);
});

test('API arrêtée à l’heure dite : rattrapé jusqu’à 10 minutes, minuit compris, pas au-delà', async () => {
    await creer({ time: '23:55', days: [2] });
    await veiller();
    await Horaire.load();
    assert.equal(await aller('2030-01-15T23:04:00Z'), true, 'mercredi 00:04, pour mardi 23:55');
    await veiller();
    assert.equal(await aller('2030-01-22T23:05:00Z'), false, 'dix minutes : trop tard');
});

test('redémarrage à l’heure dite : l’ambiance attend que toutes les cartes soient revenues', async () => {
    const autre = new SimulatedCard({ url, key: KEY, id: 'autre', lamps: [{ id: 'spot', name: 'Spot', room: 'Chambre', isActive: true }] });
    await autre.sync();
    const tout = await Ambiance.create({
        name: 'Tout éteindre', lamps: [{ card: 'demo', id: 'plafond', isActive: false }, { card: 'autre', id: 'spot', isActive: false }], locksDoor: true,
    });
    await creer({ ambiance: tout.id });
    carte.press('plafond');
    mock.timers.setTime(Date.parse('2030-01-15T22:00:00Z'));
    Lumos.clear();
    await Horaire.load();
    // Aucune carte, puis une seule : la porte seule, ou une lampe sur deux, ne suffit pas.
    await Horaire.run();
    assert.equal(fermee(), false);
    assert.equal(await aller('2030-01-15T22:00:01Z'), false);
    mock.timers.setTime(Date.parse('2030-01-15T22:00:05Z'));
    await autre.sync();
    assert.equal(await aller('2030-01-15T22:00:05Z'), false);
    assert.equal(await aller('2030-01-15T22:00:08Z'), true);
    await autre.sync();
    assert.deepEqual([autre.lamps[0].isActive, fermee()], [false, true]);
    assert.equal((await lister())[0].last.problem, null);
});

test('absence : l’horaire passe son tour, et rien ne se rattrape au retour', async () => {
    await creer();
    await appeler('PUT', '/absence', { isActive: true, simulates: false, cleans: false });
    await carte.sync();
    await carte.sync();
    await veiller();
    assert.equal(await aller('2030-01-15T22:00:00Z'), false);
    assert.equal(fermee(), false);
    await appeler('PUT', '/absence', { isActive: false });
    assert.equal(await aller('2030-01-15T22:02:00Z'), false, 'de retour deux minutes après');
    await Horaire.load();
    assert.equal(await aller('2030-01-15T22:03:00Z'), false, 'redémarrage compris');
    assert.equal((await lister())[0].last, null);
    assert.equal(await aller('2030-01-16T22:00:00Z'), true, 'le lendemain, il reprend');
});

test('aucune lampe joignable : nouvel essai toutes les 30 secondes, pendant 10 minutes', async () => {
    const lecture = await Ambiance.create({ name: 'Lecture', lamps: [{ card: 'demo', id: 'plafond', isActive: false }] });
    await creer({ ambiance: lecture.id });
    await veiller();
    await aller('2030-01-15T22:00:00Z', { enLigne: false });
    const { last } = (await lister())[0];
    assert.deepEqual(last, { at: '2030-01-15T22:00:00.000Z', problem: "Aucune lampe de l'ambiance n'est joignable" });
    assert.equal(await aller('2030-01-15T22:00:29Z'), false, 'trop tôt');
    assert.equal(await aller('2030-01-15T22:00:30Z'), true);
    assert.equal((await lister())[0].last.problem, null);

    await veiller();
    await aller('2030-01-16T22:09:59Z', { enLigne: false });
    assert.equal(await aller('2030-01-16T22:10:29Z'), false, 'abandonné jusqu’au lendemain');
    assert.match((await lister())[0].last.problem, /joignable/);
});

test('une partie n’a pas suivi : la page le saura, et la porte continue d’essayer seule', async () => {
    const lampes = [{ card: 'demo', id: 'plafond', isActive: false }, { card: 'garage', id: 'neon', isActive: false }];
    const garage = await Ambiance.create({ name: 'Tout', lamps: lampes, locksDoor: true });
    await creer({ ambiance: garage.id });
    await veiller();
    const lock = mock.method(serrure, 'lock', () => { throw new Error('muette'); });
    mock.method(console, 'error', () => {});
    assert.equal(await aller('2030-01-15T22:00:00Z'), true);
    assert.equal((await lister())[0].last.problem, 'Pas réglé : neon (carte garage). La serrure ne répondait pas');
    lock.mock.restore();
    mock.timers.tick(10 * SECONDE);
    await Porte.run();
    assert.equal(fermee(), true);
    console.error.mock.restore();
});

test('supprimer une ambiance emporte ses horaires, et seulement les siens', async () => {
    await creer();
    await creer({ time: '22:00' });
    const autre = await Ambiance.create({ name: 'Réveil', lamps: [{ card: 'demo', id: 'plafond', isActive: true }] });
    const reste = await creer({ ambiance: autre.id, time: '07:00' });
    assert.equal((await appeler('DELETE', `/ambiances/${nuit.id}`)).status, 204);
    assert.deepEqual(await lister(), [reste]);
    await Horaire.load();
    assert.deepEqual(await lister(), [reste]);
});

test('changement d’heure : 02:30 part une fois, qu’il n’existe pas ou qu’il passe deux fois', async () => {
    await creer({ time: '02:30' });
    mock.timers.setTime(Date.parse('2030-03-31T00:50:00Z'));
    await veiller();
    assert.equal(await aller('2030-03-31T00:59:59Z'), false, '01:59');
    assert.equal(await aller('2030-03-31T01:00:00Z'), true, '03:00, juste après');
    mock.timers.setTime(Date.parse('2030-10-27T00:20:00Z'));
    await veiller();
    assert.equal(await aller('2030-10-27T00:30:00Z'), true, '02:30, la première fois');
    await veiller();
    assert.equal(await aller('2030-10-27T01:30:00Z'), false, '02:30, la seconde');
});

// À Paris le 15 janvier 2030, le soleil se couche à 17:21.
test('d’après le soleil : 15 minutes après le coucher, une fois par jour, et plus tard le mois suivant', async () => {
    const { time } = await creer({ time: 'sunset+15' });
    assert.equal(time, 'sunset+15');
    await Horaire.load();
    await veiller();
    assert.equal(await aller('2030-01-15T16:32:00Z'), false, '17:32');
    assert.equal(await aller('2030-01-15T16:39:00Z'), true, '17:39');
    await veiller();
    assert.equal(await aller('2030-01-15T16:41:00Z'), false, 'une seule fois');
    assert.equal(await aller('2030-02-15T16:41:00Z'), false, 'un mois après, le soleil se couche vers 18:11');
    assert.equal(await aller('2030-02-15T17:29:00Z'), true);
});

test('d’après le soleil : le jour choisi est celui du coucher, même si l’heure passe minuit', async () => {
    // Vendredi 21 juin, coucher à 21:58 : trois heures après, il est 0:58 samedi.
    mock.timers.setTime(Date.parse('2030-06-20T10:00:00Z'));
    await creer({ time: 'sunset+180', days: [5] });
    await veiller();
    assert.equal(await aller('2030-06-20T23:00:00Z'), false, 'dans la nuit de jeudi');
    assert.equal(await aller('2030-06-21T23:00:00Z'), true, 'dans la nuit de vendredi');
    await veiller();
    assert.equal(await aller('2030-06-22T23:00:00Z'), false, 'dans la nuit de samedi');
});

test('position pas réglée : l’horaire est refusé, sauf éteint ; déjà en base, il ne part pas et n’empêche pas les autres', async (t) => {
    const soir = await creer({ time: 'sunset' });
    const position = config.POSITION;
    config.POSITION = null;
    t.after(() => { config.POSITION = position; });
    const corps = { ambiance: nuit.id, time: 'sunset', days: TOUS };
    const res = await appeler('POST', '/horaires', corps);
    assert.equal(res.status, 409);
    assert.match((await res.json()).message, /POSITION/);
    await veiller();
    assert.equal(await aller('2030-01-15T16:25:00Z'), false);
    await creer({ time: '18:00' });
    assert.equal(await aller('2030-01-15T17:00:00Z'), true);
    assert.equal((await appeler('PUT', `/horaires/${soir.id}`, { ...corps, isEnabled: false })).status, 200);
});

// Le 15 janvier 2030 est un mardi ; 10:00 à Paris, 09:00 UTC.
test('robot : il part à l’heure dite, les jours choisis, une seule fois, même arrêté aussitôt ou API redémarrée', async () => {
    const { id } = await creerRobot({ days: [3, 5] });
    assert.deepEqual(await lister(), [{ id, action: 'robot', ambiance: null, time: '10:00', days: [3, 5], isEnabled: true, last: null }]);
    await Horaire.load();
    await aller('2030-01-16T08:59:59Z');
    assert.equal(nettoie(), false);
    await aller('2030-01-16T09:00:00Z');
    assert.equal(nettoie(), true, 'mercredi');
    assert.deepEqual((await lister())[0].last, { at: '2030-01-16T09:00:00.000Z', problem: null });
    robot.stop();
    await aller('2030-01-16T09:00:31Z');
    await Horaire.load();
    await aller('2030-01-16T09:05:00Z');
    assert.equal(robot.read().status, 'idle', 'arrêté à la main, il ne repart pas');
    await aller('2030-01-17T09:00:00Z');
    assert.equal(nettoie(), false, 'jeudi');
    await aller('2030-01-18T09:00:00Z', { enLigne: false });
    assert.equal(nettoie(), true, 'vendredi, sans carte en ligne');
});

test('robot : muet pendant l’absence, sans rattrapage au retour', async () => {
    await creerRobot();
    await appeler('PUT', '/absence', { isActive: true, simulates: false, cleans: false });
    await aller('2030-01-16T09:00:00Z');
    assert.equal(nettoie(), false);
    await appeler('PUT', '/absence', { isActive: false });
    await aller('2030-01-16T09:02:00Z');
    await Horaire.load();
    await aller('2030-01-16T09:03:00Z');
    assert.equal(nettoie(), false, 'de retour deux minutes après');
    assert.equal((await lister())[0].last, null);
    await aller('2030-01-17T09:00:00Z');
    assert.equal(nettoie(), true, 'le lendemain, il reprend');
});

test('robot empêché : la page dit pourquoi, il réessaie toutes les 30 secondes pendant 10 minutes', async () => {
    await creerRobot();
    robot.block('une chaussette');
    await aller('2030-01-16T09:00:00Z');
    assert.deepEqual((await lister())[0].last, { at: '2030-01-16T09:00:00.000Z', problem: 'Robot bloqué : une chaussette' });
    robot.release();
    await aller('2030-01-16T09:00:29Z');
    assert.equal(nettoie(), false, 'trop tôt');
    await aller('2030-01-16T09:00:30Z');
    assert.equal(nettoie(), true);
    assert.deepEqual((await lister())[0].last, { at: '2030-01-16T09:00:30.000Z', problem: null });

    robot.block('un câble');
    await aller('2030-01-17T09:09:59Z');
    robot.release();
    await aller('2030-01-17T09:10:29Z');
    assert.equal(nettoie(), false, 'abandonné jusqu’au lendemain');
    assert.match((await lister())[0].last.problem, /un câble/);
    await aller('2030-01-18T09:00:00Z');
    assert.equal(nettoie(), true);
});

test('robot empêché puis départ : les essais s’arrêtent', async () => {
    await creerRobot();
    robot.block('une chaussette');
    await aller('2030-01-16T09:00:00Z');
    await appeler('PUT', '/absence', { isActive: true, simulates: false, cleans: false });
    robot.release();
    await aller('2030-01-16T09:01:00Z');
    await appeler('PUT', '/absence', { isActive: false });
    await aller('2030-01-16T09:02:00Z');
    assert.equal(nettoie(), false);
});

test('un horaire passe d’une ambiance au robot ; supprimer l’ambiance ne l’emporte plus', async () => {
    const { id, last, ...horaire } = await creer({ time: '10:00' });
    const res = await appeler('PUT', `/horaires/${id}`, { ...horaire, action: 'robot', ambiance: null });
    assert.deepEqual(await res.json(), { ...horaire, id, last, action: 'robot', ambiance: null });
    await appeler('DELETE', `/ambiances/${nuit.id}`);
    assert.equal((await lister()).length, 1);
    await veiller();
    assert.equal(await aller('2030-01-16T09:00:00Z'), false, 'l’ambiance ne part pas');
    assert.equal(nettoie(), true);
});

test('un horaire enregistré avant ceux du robot lance toujours son ambiance', async () => {
    const { id } = await creer();
    await mongoose.model('horaires').collection.updateOne({}, { $unset: { action: '' } });
    await Horaire.load();
    assert.deepEqual((await lister()).map((h) => [h.id, h.action]), [[id, 'ambiance']]);
    await veiller();
    assert.equal(await aller('2030-01-15T22:00:00Z'), true);
});
