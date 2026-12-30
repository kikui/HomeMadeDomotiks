// Les minuteries : éteindre une lampe ou une pièce au bout d'un temps choisi. Avec une base et de vraies cartes simulées ; seule l'heure est simulée.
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
const Journal = require('../src/models/journal.model');
const Lumos = require('../src/models/lumos.model');
const Minuterie = require('../src/models/minuterie.model');
const User = require('../src/models/user.model');
const { SimulatedCard } = require('../scripts/carte-simulee');

const SECONDE = 1000;
const MINUTE = 60 * SECONDE;
const MIDI = Date.parse('2030-01-15T11:00:00Z');
const PLAFOND = { card: 'demo', id: 'plafond' };
const BANDE = { card: 'demo', id: 'bande' };

let mongo, server, url, carte, cartes;
User.trust({ x: false });

before(async () => {
    mongo = await MongoMemoryServer.create();
    await mongoose.connect(mongo.getUri('test'));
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
    await Promise.all([Minuterie.clear(), Journal.clear()]);
    carte = new SimulatedCard({ url, key: KEY, id: 'demo' });
    cartes = [carte];
    for (const { id } of carte.lamps) carte.press(id);
    await carte.sync();
});

const entetes = () => ({
    Authorization: `Bearer ${jwt.sign({ id: 'x', isAdmin: false, expiresAt: Date.now() + 1000 * MINUTE }, SECRET)}`,
});
const appeler = (method, chemin, corps, headers = entetes()) => fetch(`${url}/api/v1${chemin}`, {
    method, headers: { 'Content-Type': 'application/json', ...headers }, body: corps && JSON.stringify(corps),
});
async function creer(corps) {
    const res = await appeler('POST', '/minuteries', corps);
    assert.equal(res.status, 201);
    return res.json();
}
const lister = async () => (await (await appeler('GET', '/lumos')).json()).minuteries;
const enBase = () => mongoose.connection.collection('minuteries').countDocuments();
const allumees = () => cartes.flatMap(({ lamps }) => lamps).filter((l) => l.isActive).map(({ id }) => id);
const lignes = async () => (await Journal.read({ id: 'x', isAdmin: true })).events.map((e) => [e.text, e.how, e.problem]).reverse();

// Avance l'heure, puis fait ce qui se passe en une seconde : les cartes échangent, server.js appelle run().
async function passer(duree = SECONDE) {
    mock.timers.tick(duree);
    for (const c of cartes) await c.sync();
    Minuterie.run();
    for (let i = 0; i < 2; i++) for (const c of cartes) await c.sync();
}
// Le serveur redémarre : il ne garde que la base.
async function redemarrer() {
    await Minuterie.flush();
    Lumos.clear();
    await Minuterie.load();
}

test('une lampe : le temps qui reste se lit avec les lampes, puis elle seule s’éteint', async () => {
    const minuterie = await creer({ lamp: PLAFOND, minutes: 30 });
    assert.deepEqual(minuterie, { id: minuterie.id, lamp: PLAFOND, room: null, minutesLeft: 30 });
    assert.deepEqual(await lister(), [minuterie]);
    await passer(29 * MINUTE + SECONDE);
    assert.equal((await lister())[0].minutesLeft, 1);
    assert.deepEqual(allumees(), ['plafond', 'chevet', 'bande']);
    await passer(59 * SECONDE);
    assert.deepEqual(allumees(), ['chevet', 'bande']);
    assert.deepEqual(await lister(), []);
    await Minuterie.flush();
    assert.equal(await enBase(), 0);
    assert.deepEqual(await lignes(), [['Éteint : Plafonnier', 'Minuterie de 30 min', null]]);
});

test('toute une pièce : les lampes qui y sont à l’heure dite, et une seule ligne au journal', async () => {
    assert.equal((await creer({ room: ' salon ', minutes: 1 })).room, 'salon');
    await passer();
    carte.lamps.push({ id: 'lampadaire', name: 'Lampadaire', room: 'Salon', isActive: true });
    await passer(MINUTE);
    assert.deepEqual(allumees(), ['chevet']);
    assert.deepEqual(await lignes(), [['Éteint : Plafonnier, Bande LED, Lampadaire', 'Minuterie de 1 min', null]]);
});

test('annuler : rien ne s’éteint, même après un redémarrage', async () => {
    const { id } = await creer({ lamp: PLAFOND, minutes: 5 });
    assert.equal((await appeler('DELETE', `/minuteries/${id}`)).status, 204);
    assert.equal((await appeler('DELETE', `/minuteries/${id}`)).status, 404);
    await redemarrer();
    for (let i = 0; i < 3; i++) await passer(5 * MINUTE);
    assert.equal(allumees().length, 3);
    assert.deepEqual(await lignes(), []);
});

test('la dernière demandée remplace la précédente, pour cette lampe ou cette pièce seulement', async () => {
    await creer({ lamp: PLAFOND, minutes: 5 });
    const autres = [await creer({ lamp: BANDE, minutes: 60 }), await creer({ room: 'Salon', minutes: 90 })];
    const longue = await creer({ lamp: PLAFOND, minutes: 120 });
    assert.deepEqual(await lister(), [...autres, longue]);
    await creer({ room: 'SALON', minutes: 100 });
    assert.deepEqual((await lister()).map(({ minutesLeft }) => minutesLeft), [60, 120, 100]);
    await redemarrer();
    assert.equal((await lister()).length, 3);
    await passer(10 * MINUTE);
    assert.equal(allumees().length, 3);
});

test('déjà éteinte entre-temps : la minuterie s’en va, une lampe rallumée reste allumée', async () => {
    await creer({ lamp: PLAFOND, minutes: 10 });
    await creer({ room: 'Salon', minutes: 10 });
    carte.press('plafond');
    await passer();
    // Il reste une lampe allumée au salon.
    assert.deepEqual((await lister()).map(({ room }) => room), ['Salon']);
    carte.press('bande');
    await passer();
    assert.deepEqual(await lister(), []);
    carte.press('plafond');
    await passer(10 * MINUTE);
    assert.deepEqual(allumees(), ['plafond', 'chevet']);
});

test('redémarrage : le temps continue ; en retard de moins de dix minutes, elle éteint encore', async () => {
    await creer({ lamp: PLAFOND, minutes: 30 });
    await redemarrer();
    assert.equal((await lister())[0].minutesLeft, 30);
    mock.timers.tick(39 * MINUTE);
    await redemarrer();
    await passer(7 * SECONDE);
    assert.deepEqual(allumees(), ['chevet', 'bande']);
    assert.deepEqual(await lister(), []);
});

test('redémarrage : elle attend que toutes les cartes de la pièce se soient annoncées', async () => {
    const autre = new SimulatedCard({ url, key: KEY, id: 'autre', lamps: [{ id: 'spot', name: 'Spot', room: 'Salon', isActive: true }] });
    cartes.push(autre);
    await autre.sync();
    for (const { id } of carte.lamps) carte.press(id);
    await carte.sync();
    await creer({ room: 'Salon', minutes: 5 });
    await redemarrer();
    // La première carte revient seule, tout éteint : ce n'est pas encore toute la pièce.
    cartes = [carte];
    await passer();
    assert.equal((await lister()).length, 1);
    cartes = [carte, autre];
    await passer(5 * MINUTE);
    assert.deepEqual(allumees(), []);
});

test('serveur arrêté trop longtemps : la lampe reste allumée et le journal le dit', async () => {
    await creer({ lamp: PLAFOND, minutes: 30 });
    mock.timers.tick(8 * 60 * MINUTE);
    await redemarrer();
    // La carte n'est pas encore revenue.
    mock.timers.tick(8 * SECONDE);
    Minuterie.run();
    Minuterie.run();
    assert.deepEqual(await lister(), []);
    await passer();
    assert.equal(allumees().length, 3);
    assert.deepEqual(await lignes(), [['Pas éteint : plafond (carte demo)', 'Minuterie de 30 min', "Carte hors ligne ou serveur arrêté à l'heure dite"]]);
});

test('serveur arrêté trop longtemps, cartes revenues avant lui : rien ne s’éteint des heures après', async () => {
    await creer({ room: 'Salon', minutes: 30 });
    mock.timers.tick(3 * 60 * MINUTE);
    await redemarrer();
    for (let i = 0; i < 10; i++) await passer();
    assert.equal(allumees().length, 3);
    assert.deepEqual(await lister(), []);
    assert.deepEqual(await lignes(), [['Pas éteint : Plafonnier, Bande LED', 'Minuterie de 30 min', "Carte hors ligne ou serveur arrêté à l'heure dite"]]);
});

test('une carte hors ligne à l’heure dite : le reste de la pièce s’éteint, puis ses lampes à son retour', async () => {
    const autre = new SimulatedCard({ url, key: KEY, id: 'autre', lamps: [{ id: 'spot', name: 'Spot', room: 'Salon', isActive: true }] });
    await autre.sync();
    await creer({ room: 'Salon', minutes: 5 });
    await passer(5 * MINUTE);
    assert.deepEqual(allumees(), ['chevet']);
    assert.equal((await lister())[0].minutesLeft, 0);
    // Rallumée pendant l'attente : la minuterie n'y revient pas.
    carte.press('plafond');
    await passer(MINUTE);
    cartes.push(autre);
    await passer(MINUTE);
    assert.deepEqual(allumees(), ['plafond', 'chevet']);
    assert.deepEqual(await lister(), []);
    assert.deepEqual((await lignes()).map(([texte]) => texte), ['Éteint : Plafonnier, Bande LED', 'Éteint : Spot']);
});

test('une carte qui ne revient pas : abandon au bout de dix minutes, une seule ligne', async () => {
    await creer({ lamp: PLAFOND, minutes: 1 });
    for (let i = 0; i < 12; i++) {
        mock.timers.tick(MINUTE);
        Minuterie.run();
    }
    assert.deepEqual((await lignes()).map(([texte]) => texte), ['Pas éteint : Plafonnier']);
    assert.deepEqual(await lister(), []);
    await passer();
    assert.equal(allumees().length, 3);
});

test('base en panne à l’effacement : rien ne casse, l’effacement est refait', async (t) => {
    const erreurs = t.mock.method(console, 'error', () => {});
    const effacer = t.mock.method(mongoose.model('minuteries'), 'deleteMany', async () => { throw new Error('base arrêtée (voulu par le test)'); });
    await creer({ lamp: PLAFOND, minutes: 1 });
    await passer(MINUTE);
    assert.deepEqual(allumees(), ['chevet', 'bande']);
    await Minuterie.flush();
    await passer();
    await Minuterie.flush();
    assert.equal(erreurs.mock.callCount(), 1);
    assert.equal(await enBase(), 1);
    effacer.mock.restore();
    await passer();
    await Minuterie.flush();
    assert.equal(await enBase(), 0);
});

test('refus : connexion, demande mal formée, lampe inconnue, éteinte ou hors ligne', async () => {
    assert.equal((await appeler('POST', '/minuteries', { lamp: PLAFOND, minutes: 5 }, { Authorization: '' })).status, 401);
    assert.equal((await appeler('DELETE', '/minuteries/x', undefined, { Authorization: '' })).status, 401);
    const statut = async (corps) => (await appeler('POST', '/minuteries', corps)).status;
    for (const minutes of [undefined, null, 0, -5, 1.5, 721, '30']) assert.equal(await statut({ lamp: PLAFOND, minutes }), 400, String(minutes));
    for (const cible of [{}, { lamp: PLAFOND, room: 'Salon' }, { room: ' ' }, { room: 3 }, { lamp: 'plafond' }, { lamp: { card: 'demo', id: { $ne: 1 } } }]) {
        assert.equal(await statut({ ...cible, minutes: 5 }), 400, JSON.stringify(cible));
    }
    assert.equal(await statut({ lamp: { card: 'demo', id: 'cave' }, minutes: 5 }), 404);
    assert.equal(await statut({ room: 'Cave', minutes: 5 }), 404);
    carte.press('plafond');
    await carte.sync();
    assert.equal(await statut({ lamp: PLAFOND, minutes: 5 }), 409);
    assert.equal(await statut({ room: 'Salon', minutes: 720 }), 201);
    mock.timers.tick(MINUTE);
    const res = await appeler('POST', '/minuteries', { lamp: BANDE, minutes: 5 });
    assert.deepEqual([res.status, (await res.json()).message], [409, 'Carte hors ligne']);
    assert.equal(await enBase(), 1);
});
