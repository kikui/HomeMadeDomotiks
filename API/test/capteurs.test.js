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
const User = require('../src/models/user.model');
const { SimulatedCard } = require('../scripts/carte-simulee');

const MINUTE = 60_000;
// Le début d'un point de 5 minutes, et même de 30.
const DEBUT = Date.now() - Date.now() % (30 * MINUTE);

let mongo, server, url, carte, mesures;
User.trust({ x: false, chef: true });

before(async () => {
    mongo = await MongoMemoryServer.create();
    await mongoose.connect(mongo.getUri('test'));
    await Capteur.init();
    // Seule l'heure est simulée : les délais du réseau et de la base restent réels.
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
    await Capteur.clear();
    mesures = { presence: false, temperature: 20, humidity: 45 };
    carte = new SimulatedCard({ url, key: KEY, id: 'demo', sensors: [{ id: 'salon', room: 'Salon', read: () => ({ ...mesures }) }] });
});

const connexion = (contenu, secret = SECRET) => ({
    Authorization: `Bearer ${jwt.sign({ id: 'x', isAdmin: false, expiresAt: Date.now() + 30 * 86_400_000, ...contenu }, secret)}`,
});
const appeler = (chemin = '', headers = connexion()) => fetch(`${url}/api/v1/capteurs${chemin}`, { headers });
const capteurs = async () => (await (await appeler()).json()).capteurs;
const historique = async (period) => (await appeler(`/demo/salon/history${period ? `?period=${period}` : ''}`)).json();
const synchroniser = (modifs) => fetch(`${url}/api/v1/card/sync`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Card-Key': KEY },
    body: JSON.stringify({ protocol: 1, card: 'demo', lamps: [], ...modifs }),
});
const iso = (minutes) => new Date(DEBUT + minutes * MINUTE).toISOString();
async function relever(minutes, valeurs) {
    mock.timers.setTime(DEBUT + minutes * MINUTE);
    mesures = { ...mesures, ...valeurs };
    await carte.sync();
    await Capteur.flush();
}

test('une carte annonce ses capteurs : tout compte connecté voit les mesures', async () => {
    assert.deepEqual(await capteurs(), []);
    await carte.sync();
    const res = await appeler();
    assert.equal(res.headers.get('cache-control'), 'no-store');
    assert.deepEqual((await res.json()).capteurs, [{
        card: 'demo', id: 'salon', room: 'Salon', measures: { presence: false, temperature: 20, humidity: 45 }, presenceAt: null, isOnline: true,
    }]);
});

test('sans connexion valable : ni mesures ni historique, et la clé d’une carte n’y change rien', async () => {
    await carte.sync();
    for (const entetes of [{}, connexion({ expiresAt: Date.now() - 1 }), connexion({}, 'autre'), { 'X-Card-Key': KEY }]) {
        for (const chemin of ['', '/demo/salon/history']) {
            const res = await appeler(chemin, entetes);
            assert.equal(res.status, 401);
            assert.doesNotMatch(await res.text(), /salon|temperature/i);
        }
    }
});

test('dernière présence : gardée une fois la pièce vide ; carte muette : hors ligne', async () => {
    await relever(0, { presence: true });
    await relever(2, { presence: false });
    const [salon] = await capteurs();
    assert.deepEqual([salon.measures.presence, salon.presenceAt, salon.isOnline], [false, iso(0), true]);
    mock.timers.tick(5000);
    assert.equal((await capteurs())[0].isOnline, false);
});

test('un capteur donne ce qu’il a : mesure absente, mesure en panne, arrondi au dixième', async () => {
    const res = await synchroniser({ sensors: [{ id: 'cave', room: 'Cave', temperature: 12.345, humidity: null }] });
    assert.equal(res.status, 200);
    assert.deepEqual((await capteurs())[0].measures, { temperature: 12.3, humidity: null });
    assert.deepEqual((await (await appeler('/demo/cave/history')).json()).points,
        [{ at: iso(0), presence: null, temperature: 12.3, humidity: null }]);
});

test('une carte sans capteur marche comme avant ; un capteur débranché disparaît', async () => {
    await carte.sync();
    assert.equal((await synchroniser()).status, 200);
    assert.deepEqual(await capteurs(), []);
    assert.equal((await appeler('/demo/salon/history')).status, 404);
});

test('message mal formé : 400, et ni les capteurs ni les lampes ne changent', async () => {
    await carte.sync();
    const avant = [await capteurs(), Lumos.findAll()];
    const bon = { id: 'salon', room: 'Salon', temperature: 20 };
    const mauvais = [
        null, 'salon', {}, [null], [{ ...bon, id: 'Salon !' }], [{ ...bon, room: ' ' }], [{ id: 'salon', room: 'Salon' }],
        [{ ...bon, temperature: '20' }], [{ ...bon, temperature: 90 }], [{ ...bon, humidity: 101 }], [{ ...bon, humidity: -1 }],
        [{ ...bon, presence: 1 }], [bon, bon], Array.from({ length: 17 }, (_, i) => ({ ...bon, id: `c${i}` })),
    ];
    for (const sensors of mauvais) assert.equal((await synchroniser({ sensors })).status, 400, JSON.stringify(sensors));
    // Capteurs justes mais lampes fausses : rien non plus.
    assert.equal((await synchroniser({ lamps: [null], sensors: [{ ...bon, temperature: 5 }] })).status, 400);
    assert.deepEqual([await capteurs(), Lumos.findAll()], avant);
});

test('historique : un point toutes les 5 minutes, moyenne des mesures, en base une fois terminé', async () => {
    await relever(0, { temperature: 20, humidity: 40 });
    await relever(1, { temperature: 21, humidity: 50, presence: true });
    await relever(2, { temperature: null, humidity: 60, presence: false });
    await relever(5, { temperature: 22 });
    const { from, to, stepMinutes, points } = await historique();
    assert.deepEqual([from, to, stepMinutes], [iso(5 - 24 * 60), iso(5), 5]);
    assert.deepEqual(points, [
        { at: iso(0), presence: true, temperature: 20.5, humidity: 50 },
        { at: iso(5), presence: false, temperature: 22, humidity: 60 },
    ]);
    assert.equal(await mongoose.model('mesures').countDocuments(), 1, 'le point en cours reste en mémoire');
});

test('historique d’une semaine : points de 30 minutes ; au-delà de la période, rien', async () => {
    await relever(0, { temperature: 10 });
    await relever(25, { temperature: 20, presence: true });
    await relever(30, { temperature: 30, presence: false });
    const { stepMinutes, points } = await historique('week');
    assert.equal(stepMinutes, 30);
    assert.deepEqual(points.map((p) => [p.at, p.temperature, p.presence]), [[iso(0), 15, true], [iso(30), 30, false]]);

    await relever(2 * 24 * 60);
    assert.equal((await historique('day')).points.length, 1);
    assert.equal((await historique('week')).points.length, 3);
});

test('historique : le plus bas et le plus haut avec leur heure, sur les points de 5 minutes, même pour une semaine', async () => {
    for (const [minutes, temperature] of [[0, 20], [5, 24], [10, 18], [15, 18], [20, 24], [25, 20]]) await relever(minutes, { temperature });
    for (const period of ['day', 'week']) {
        const { extremes } = await historique(period);
        // À égalité, la première fois.
        assert.deepEqual([extremes.temperature.min, extremes.temperature.max], [{ at: iso(10), value: 18 }, { at: iso(5), value: 24 }], period);
        assert.deepEqual([extremes.presence.min, extremes.presence.max], [null, null]);
    }
    assert.deepEqual((await historique('week')).points.map((p) => p.temperature), [20.7], 'la courbe, elle, est une moyenne');
});

test('historique : les trous de mesure, mesure par mesure', async () => {
    const JOUR = 24 * 60;
    // Un point manque : pas un trou. Puis 20 min de silence, et un thermomètre en panne 10 min.
    for (const minutes of [0, 10, 35]) await relever(minutes);
    await relever(40, { temperature: null });
    await relever(45);
    await relever(50, { temperature: 21 });
    const trous = async (name, period) => (await historique(period)).extremes[name].gaps.slice(1).map(({ from, to }) => [from, to]);
    for (const period of ['day', 'week']) {
        assert.deepEqual(await trous('humidity', period), [[iso(15), iso(35)]], period);
        assert.deepEqual(await trous('presence', period), [[iso(15), iso(35)]], period);
        assert.deepEqual(await trous('temperature', period), [[iso(15), iso(35)], [iso(40), iso(50)]], period);
    }
    // Avant la première mesure : un trou depuis le début de la période.
    assert.deepEqual((await historique()).extremes.humidity.gaps[0], { from: iso(50 - JOUR), to: iso(0) });
    // Muet jusqu'à maintenant.
    mock.timers.setTime(DEBUT + 90 * MINUTE);
    assert.deepEqual((await trous('humidity')).at(-1), [iso(55), iso(90)]);
    // Rien sur la période : ni bas ni haut, un seul trou.
    mock.timers.setTime(DEBUT + 3 * JOUR * MINUTE);
    assert.deepEqual((await historique()).extremes.temperature, { min: null, max: null, gaps: [{ from: iso(2 * JOUR), to: iso(3 * JOUR) }] });
});

test('historique refusé : période inconnue 400, capteur inconnu 404', async () => {
    await carte.sync();
    for (const period of ['month', '__proto__', 'toString']) {
        assert.equal((await appeler(`/demo/salon/history?period=${period}`)).status, 400, period);
    }
    assert.equal((await appeler('/demo/inconnu/history')).status, 404);
    assert.equal((await appeler('/inconnue/salon/history')).status, 404);
});

test('base arrêtée : la carte continue, et les points sont enregistrés au retour de la base', async (t) => {
    const Point = mongoose.model('mesures');
    const panne = t.mock.method(Point, 'bulkWrite', async () => { throw new Error('base arrêtée'); });
    t.mock.method(console, 'error', () => {});
    await relever(0);
    await relever(5);
    await relever(5.5);
    assert.equal(panne.mock.callCount(), 1, 'nouvel essai au bout d’une minute seulement');
    assert.equal((await historique()).points.length, 2, 'rien de perdu en attendant');
    panne.mock.restore();
    await relever(6.5);
    assert.equal(await Point.countDocuments(), 1);
});

test('les vieilles mesures s’effacent seules, et un point n’existe qu’une fois', async () => {
    const index = await mongoose.model('mesures').collection.indexes();
    assert.equal(index.find((i) => i.key.at && !i.key.card).expireAfterSeconds, 8 * 86_400);
    assert.equal(index.find((i) => i.key.card).unique, true);
});

test('carte simulée : des mesures plausibles à toute heure, et on entre ou sort d’une pièce', async () => {
    const simulee = new SimulatedCard({ url, key: KEY });
    for (let heure = 0; heure < 24 * 7; heure++) {
        mock.timers.setTime(DEBUT + heure * 60 * MINUTE);
        for (const { room, temperature, humidity } of simulee.measure()) {
            assert.ok(temperature > 14 && temperature < 27 && humidity > 30 && humidity < 95, `${room} ${temperature} ${humidity}`);
        }
    }
    const presence = () => simulee.measure().find((s) => s.id === 'salon').presence;
    const avant = presence();
    assert.equal(simulee.walk('salon'), true);
    assert.equal(presence(), !avant);
    assert.equal(simulee.walk('grenier'), false);
    await simulee.sync();
    assert.equal((await capteurs()).find((c) => c.id === 'salon').measures.presence, !avant);
});
