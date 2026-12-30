// L'alerte d'une carte de lampes muette : une base, une carte simulée ; seule l'heure est simulée, `passer(minutes)` l'avance en
// échangeant chaque minute.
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
const Carte = require('../src/models/carte.model');
const Horloge = require('../src/horloge');
const Journal = require('../src/models/journal.model');
const Lumos = require('../src/models/lumos.model');
const User = require('../src/models/user.model');
const { SimulatedCard } = require('../scripts/carte-simulee');

const MINUTE = 60_000;
const DEBUT = Date.parse('2030-01-15T11:00:00Z');
const PLAFOND = { id: 'plafond', name: 'Plafonnier', room: 'Salon', isActive: true };
const APPLIQUE = { id: 'applique', name: 'Applique', isActive: false };

let mongo, server, url, carte;
User.trust({ x: false });

before(async () => {
    mongo = await MongoMemoryServer.create();
    await mongoose.connect(mongo.getUri('test'));
    await Promise.all([Alerte, Capteur, Carte, Journal].map((modele) => modele.init()));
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

const brancher = (id, lamps, sensors = []) => new SimulatedCard({ url, key: KEY, id, lamps, sensors });

beforeEach(async () => {
    mock.timers.setTime(DEBUT);
    Lumos.clear();
    await Promise.all([Alerte, Capteur, Carte, Journal].map((modele) => modele.clear()));
    carte = brancher('bas', [PLAFOND, APPLIQUE]);
    await carte.sync();
    await Carte.run();
});

const appeler = (method = 'GET', chemin = '', connecte = true) => fetch(`${url}/api/v1/alertes${chemin}`, {
    method,
    headers: connecte ? { Authorization: `Bearer ${jwt.sign({ id: 'x', isAdmin: false, expiresAt: Date.now() + 86_400_000 }, SECRET)}` } : {},
});
const alertes = async () => (await (await appeler()).json()).alertes;
const muettes = async () => (await alertes()).map(({ kind, card, id }) => [kind, card, id]);
const iso = (minutes) => new Date(DEBUT + minutes * MINUTE).toISOString();
async function lignes() {
    await Journal.flush();
    const { events } = await Journal.read({ id: 'x', isAdmin: true });
    return events.map(({ text, problem }) => [text, problem]).reverse();
}
async function passer(minutes, ...cartes) {
    for (let i = 0; i < minutes; i++) {
        mock.timers.tick(MINUTE);
        for (const une of cartes) await une.sync();
        await Promise.all([Alerte.run(), Carte.run()]);
    }
}
// L'API redémarre : la mémoire est perdue, la base reste.
async function redemarrer() {
    await Carte.flush();
    Lumos.clear();
    await Carte.load();
}

test('sans aucun capteur : prévient après 10 minutes, avec ses lampes, et cesse à son retour', async () => {
    await passer(30, carte);
    assert.deepEqual(await alertes(), []);
    await passer(9);
    assert.deepEqual(await alertes(), []);
    await passer(1);
    assert.deepEqual(await alertes(), [{
        card: 'bas', id: null, room: null, kind: 'card', label: 'ne répond plus', detail: null, since: iso(30), canForget: true,
        lamps: [{ id: 'plafond', name: 'Plafonnier', room: 'Salon' }, { id: 'applique', name: 'Applique', room: null }],
    }]);
    await passer(60);
    assert.equal((await alertes()).length, 1);
    await passer(1, carte);
    assert.deepEqual(await alertes(), []);
    assert.deepEqual(await lignes(), [
        ['Carte « bas » : ne répond plus', 'Lampes injoignables : Plafonnier, Applique'], ['Carte « bas » : répond à nouveau', null],
    ]);
});

test('des coupures courtes ne préviennent pas, et le compte repart de zéro', async () => {
    for (let i = 0; i < 4; i++) {
        await passer(9);
        await passer(1, carte);
    }
    assert.deepEqual(await alertes(), []);
    assert.deepEqual(await lignes(), []);
});

test('une carte sur deux : seule la muette prévient ; les capteurs gardent leur propre alerte', async () => {
    const haut = brancher('haut', [{ ...PLAFOND, id: 'chevet', name: 'Chevet', room: 'Chambre' }],
        [{ id: 'chambre', room: 'Chambre', read: () => ({ temperature: 20 }) }]);
    await passer(1, carte, haut);
    await passer(10, carte);
    assert.deepEqual(await muettes(), [['card', 'haut', null], ['silent', 'haut', 'chambre']]);
});

test('une carte sans lampe, ou à qui il n’en reste aucune, ne prévient pas ici', async () => {
    const capteurs = brancher('cave', [], [{ id: 'cave', room: 'Cave', read: () => ({ temperature: 12 }) }]);
    await passer(1, carte, capteurs);
    carte.lamps = [];
    await passer(1, carte, capteurs);
    await passer(20);
    assert.deepEqual(await muettes(), [['silent', 'cave', 'cave']]);
});

test('les lampes sont celles de la dernière annonce : renommée, déplacée, retirée', async () => {
    carte.lamps = [{ ...PLAFOND, name: 'Suspension', room: 'Entrée' }];
    await passer(1, carte);
    await redemarrer();
    await passer(10);
    assert.deepEqual((await alertes())[0].lamps, [{ id: 'plafond', name: 'Suspension', room: 'Entrée' }]);
});

test('un redémarrage garde l’alerte, sans la noter deux fois, et la carte jamais revenue', async () => {
    await redemarrer();
    await passer(9);
    assert.deepEqual(await alertes(), [], 'le temps que la carte revienne');
    await passer(1);
    assert.deepEqual(await muettes(), [['card', 'bas', null]], 'jamais entendue depuis le démarrage');
    const [avant] = await alertes();
    await redemarrer();
    assert.deepEqual(await alertes(), [avant]);
    await passer(20);
    assert.equal((await lignes()).length, 1);
    await passer(1, carte);
    await redemarrer();
    assert.deepEqual(await alertes(), []);
    assert.equal((await lignes()).length, 2);
});

test('redémarrer ne fait pas repartir le compte d’une carte muette ; coupée avec l’API, elle a une minute pour revenir', async () => {
    for (let i = 0; i < 3; i++) {
        await passer(3);
        await redemarrer();
    }
    await passer(1);
    assert.deepEqual((await alertes()).map(({ kind, since }) => [kind, since]), [['card', iso(0)]]);
    await passer(1, carte);
    await passer(2);
    await redemarrer();
    mock.timers.tick(40 * MINUTE);
    await Carte.load();
    await Carte.run();
    await passer(1, carte);
    await passer(9);
    assert.deepEqual(await alertes(), [], 'revenue : le compte est effacé');
    assert.equal((await lignes()).length, 2);
});

test('oublier une carte : refusé tant qu’elle répond ; ensuite elle et ses lampes s’en vont, et elle revient neuve', async () => {
    const refus = await appeler('DELETE', '/bas');
    assert.equal(refus.status, 409);
    assert.match((await refus.json()).message, /répond/);
    assert.equal((await appeler('DELETE', '/grenier')).status, 404);
    assert.equal((await appeler('DELETE', '/bas', false)).status, 401);
    await passer(10);
    assert.equal((await appeler('DELETE', '/bas')).status, 204);
    assert.deepEqual([await alertes(), Lumos.findAll()], [[], []]);
    assert.equal(await mongoose.model('cartes').countDocuments(), 0);
    await passer(20);
    await redemarrer();
    assert.deepEqual(await alertes(), []);
    await passer(1, carte);
    assert.equal(Lumos.findAll().length, 2);
    await passer(10);
    assert.deepEqual(await muettes(), [['card', 'bas', null]]);
});

test('base en panne : l’alerte marche et s’enregistre à son retour ; rien n’est oublié à moitié', async (t) => {
    t.mock.method(console, 'error', () => {});
    const Watch = mongoose.model('cartes');
    const enPanne = async () => { throw new Error('panne voulue par le test'); };
    const pannes = ['updateOne', 'deleteOne'].map((nom) => t.mock.method(Watch, nom, enPanne));
    await passer(10);
    assert.equal((await alertes()).length, 1);
    assert.equal((await appeler('DELETE', '/bas')).status, 500);
    assert.equal((await alertes()).length, 1);
    for (const panne of pannes) panne.mock.restore();
    await passer(2);
    assert.equal((await Watch.findOne().lean()).since.toISOString(), iso(0));
});

test('le serveur s’en occupe : relu au démarrage, vérifié chaque seconde', async () => {
    assert.ok(Horloge.RUNS.includes(Carte.run));
    await passer(10);
    await Horloge.load();
    assert.equal((await alertes()).length, 1);
});
