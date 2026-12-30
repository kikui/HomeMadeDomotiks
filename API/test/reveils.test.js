// Les réveils en lumière, avec une base et de vraies cartes simulées ; seule l'heure est simulée.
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
const app = require('../src/app');
const { dateOf } = require('../src/helpers/clock');
const Absence = require('../src/models/absence.model');
const Journal = require('../src/models/journal.model');
const Lumos = require('../src/models/lumos.model');
const Porte = require('../src/models/porte.model');
const Reveil = require('../src/models/reveil.model');
const Robot = require('../src/models/robot.model');
const User = require('../src/models/user.model');
const { SimulatedRobot } = require('../src/robots/simule');
const { SimulatedLock } = require('../src/serrures/simule');
const { SimulatedCard } = require('../scripts/carte-simulee');

const SECONDE = 1000;
const MINUTE = 60 * SECONDE;
const HEURE = 60 * MINUTE;
const JOUR = 24 * HEURE;
// Un mardi d'hiver, 6 h 20 à Paris (UTC+1). Le réveil d'essai sonne à 7 h et commence à 6 h 30.
const DEPART = Date.parse('2030-01-15T05:20:00Z');
const TOUS = [1, 2, 3, 4, 5, 6, 7];
const BANDE = { card: 'demo', id: 'bande' };
const BON = { lamp: BANDE, brightness: 80, minutes: 30, time: '07:00', days: TOUS };

let mongo, server, url, carte;
User.trust({ x: false });

before(async () => {
    mongo = await MongoMemoryServer.create();
    await mongoose.connect(mongo.getUri('test'));
    mock.timers.enable({ apis: ['Date'], now: DEPART });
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
    mock.timers.setTime(DEPART);
    Lumos.clear();
    await Promise.all([Reveil.clear(), Absence.clear(), Porte.clear(), Journal.clear()]);
    Porte.use(new SimulatedLock());
    Robot.use(new SimulatedRobot());
    // Sans capteurs : aucune règle ici.
    carte = new SimulatedCard({ url, key: KEY, id: 'demo', sensors: [] });
    await carte.sync();
});

const entetes = (secret = SECRET) => ({
    Authorization: `Bearer ${jwt.sign({ id: 'x', isAdmin: false, expiresAt: Date.now() + 1000 * JOUR }, secret)}`,
});
const appeler = (method, chemin = '', corps, headers = entetes()) => fetch(`${url}/api/v1${chemin}`, {
    method, headers: { 'Content-Type': 'application/json', ...headers }, body: corps && JSON.stringify(corps),
});
const lister = async () => (await (await appeler('GET', '/reveils')).json()).reveils;
async function creer(modifs) {
    const res = await appeler('POST', '/reveils', { ...BON, ...modifs });
    assert.equal(res.status, 201);
    return res.json();
}
const bande = () => carte.lamps.find(({ id }) => id === 'bande');
// L'intensité vue dans la pièce, 0 éteinte.
const lueur = () => (bande().isActive ? bande().brightness : 0);
const lignes = async () => (await Journal.read({ id: 'x', isAdmin: true })).events.map((e) => [e.text, e.how, e.problem]).reverse();

// Une seconde de la maison, à cette heure : la carte échange, server.js appelle run(), la carte exécute et confirme.
async function seconde(date, { enLigne = true } = {}) {
    mock.timers.setTime(date);
    if (enLigne) await carte.sync();
    Reveil.run();
    if (enLigne) for (let i = 0; i < 2; i++) await carte.sync();
}
// Va jusqu'à cette heure de Paris (« 06:45 », le jour où l'on est), par pas de 20 secondes. Rend les intensités traversées.
async function jusqua(heure, options) {
    const fin = dateOf(`${new Date(Date.now() + HEURE).toISOString().slice(0, 10)} ${heure}`);
    const vues = [];
    while (Date.now() < fin) {
        await seconde(Math.min(fin, Date.now() + 20 * SECONDE), options);
        vues.push(lueur());
    }
    return vues;
}
const aller = (date, options) => seconde(Date.parse(date), options);
// Le serveur redémarre : il ne garde que la base.
async function redemarrer() {
    await Reveil.flush();
    await Reveil.flush();
    Lumos.clear();
    await Reveil.load();
    Reveil.run();
}
async function commander(changes) {
    assert.equal((await appeler('PUT', '/lumos/demo/bande', changes)).status, 202);
    // La carte prend l'ordre dans la seconde.
    await seconde(Date.now() + SECONDE);
}

test('réveils : créer, lister, remplacer, supprimer ; gardés après un redémarrage', async () => {
    const un = await creer({ days: [7, 1] });
    assert.deepEqual(un, { ...BON, id: un.id, days: [1, 7], isEnabled: true, date: null, skipped: [], isRising: false, last: null });
    const autre = await creer({ time: '09:30', isEnabled: false });
    assert.deepEqual(await lister(), [un, autre]);
    const res = await appeler('PUT', `/reveils/${un.id}`, { ...BON, time: '06:15', minutes: 10 });
    assert.deepEqual(await res.json(), { ...un, time: '06:15', minutes: 10, days: TOUS });
    assert.equal((await appeler('DELETE', `/reveils/${autre.id}`)).status, 204);
    const avant = await lister();
    assert.equal(avant.length, 1);
    await redemarrer();
    assert.deepEqual(await lister(), avant);
});

test('réveil mal formé ou lampe sans intensité 400, inconnu 404, trop nombreux 409, sans connexion 401', async () => {
    const { id } = await creer();
    const mauvais = [
        {}, [], { ...BON, isEnabled: 'oui' },
        ...[null, 'bande', { card: 'demo' }, { card: { $ne: 1 }, id: 'bande' }, { card: 'demo', id: 'chevet' }].map((lamp) => ({ ...BON, lamp })),
        ...[undefined, null, 0, 101, 50.5, '50'].map((brightness) => ({ ...BON, brightness })),
        ...[null, 0, 121, 1.5, '30'].map((minutes) => ({ ...BON, minutes })),
        ...[null, '24:00', '7:00', 'sunrise', ['07:00']].map((time) => ({ ...BON, time })),
        ...[null, [], [0], [8], [1, 1], ['1']].map((days) => ({ ...BON, days })),
    ];
    for (const corps of mauvais) {
        assert.equal((await appeler('POST', '/reveils', corps)).status, 400, JSON.stringify(corps));
        assert.equal((await appeler('PUT', `/reveils/${id}`, corps)).status, 400, JSON.stringify(corps));
    }
    for (const inconnu of ['0123456789abcdef01234567', 'x']) {
        assert.equal((await appeler('PUT', `/reveils/${inconnu}`, BON)).status, 404);
        assert.equal((await appeler('DELETE', `/reveils/${inconnu}`)).status, 404);
    }
    for (const [method, chemin] of [['GET', ''], ['POST', ''], ['PUT', `/${id}`], ['DELETE', `/${id}`]]) {
        for (const headers of [{}, entetes('autre')]) {
            assert.equal((await appeler(method, `/reveils${chemin}`, method === 'GET' ? undefined : BON, headers)).status, 401);
        }
    }
    // Carte jamais vue : débranchée, peut-être.
    for (let i = 1; i < 20; i++) await Reveil.create({ ...BON, lamp: { card: 'grenier', id: 'lampe' } });
    assert.equal((await appeler('POST', '/reveils', BON)).status, 409);
});

test('la lampe monte doucement de 1 % à l’intensité voulue, atteinte à l’heure réglée', async () => {
    await creer();
    assert.ok((await jusqua('06:29')).every((vue) => vue === 0), 'rien avant');
    const vues = [0, ...await jusqua('06:59')];
    // De 6 h 29 à 6 h 59 : une marche à la fois, jamais en arrière.
    vues.slice(1).forEach((vue, i) => assert.ok(vue - vues[i] === 0 || vue - vues[i] === 1, `${vues[i]} → ${vue}`));
    assert.ok(vues.at(-1) >= 75 && vues.at(-1) < 80, `${vues.at(-1)} %`);
    assert.equal((await lister())[0].isRising, true);
    assert.equal(bande().color, '#ffb066', 'la couleur ne change pas');
    await jusqua('07:01');
    assert.equal(lueur(), 80);
    const [{ isRising, last }] = await lister();
    assert.deepEqual([isRising, last.note, last.problem], [false, null, null]);
    assert.ok(last.at.startsWith('2030-01-15T06:00:'));
    assert.deepEqual(await lignes(), [['Réveil en lumière : Bande LED', 'Réveil : 07:00', null]]);
});

test('à mi-chemin, la moitié de l’intensité', async () => {
    await creer();
    await jusqua('06:45');
    assert.ok(Math.abs(lueur() - 40) <= 1, `${lueur()} %`);
});

test('une fois fini, il n’y touche plus ; éteinte, la lampe retrouve l’intensité d’avant ; et de nouveau le lendemain', async () => {
    await creer();
    await jusqua('07:01');
    carte.press('bande');
    await jusqua('07:02');
    assert.deepEqual([lueur(), bande().brightness], [0, 60]);
    // Rallumée : c'est la lumière habituelle, et elle reste.
    carte.press('bande');
    assert.ok((await jusqua('07:20')).every((vue) => vue === 60));
    carte.press('bande');
    await aller('2030-01-16T05:29:50Z');
    assert.equal(lueur(), 0);
    await aller('2030-01-16T05:30:00Z');
    assert.equal(lueur(), 1);
});

const GESTES = {
    'éteinte à l’interrupteur': [() => carte.press('bande'), () => 0],
    'éteinte dans l’application': [() => commander({ isActive: false }), () => 0],
    'plus forte': [() => commander({ brightness: 100 }), () => 100],
    'plus douce': [() => commander({ brightness: 5 }), () => 5],
    'réglée sur la carte': [() => { bande().brightness = 33; }, () => 33],
    'autre couleur': [() => commander({ color: '#0000ff' }), (avant) => avant],
};
for (const [nom, [geste, attendue]] of Object.entries(GESTES)) {
    test(`arrêté dès que quelqu’un y touche : ${nom}`, async () => {
        await creer();
        await jusqua('06:40');
        const avant = lueur();
        assert.ok(avant > 20, `${avant} %`);
        await geste();
        const vues = await jusqua('07:15');
        assert.deepEqual([...new Set(vues)], [attendue(avant)]);
        const [{ isRising, last }] = await lister();
        assert.deepEqual([isRising, last.note, last.problem], [false, 'Arrêté : la lampe a été changée pendant la montée', null]);
        assert.deepEqual((await lignes()).at(-1), [`Réveil en lumière arrêté à ${avant} % : Bande LED`, 'Lampe changée pendant la montée', null]);
        // Éteinte pendant la montée, elle ne garde pas la lueur du réveil pour le soir.
        if (attendue(avant) === 0) assert.equal(bande().brightness, 60);
        // Le lendemain, il recommence.
        if (lueur() > 0) carte.press('bande');
        await aller('2030-01-16T05:20:00Z');
        await aller('2030-01-16T05:30:00Z');
        assert.equal(lueur(), 1);
    });
}

test('une intensité choisie par quelqu’un n’est pas rendue à celle d’avant', async () => {
    await creer();
    await jusqua('07:01');
    await commander({ brightness: 25 });
    await jusqua('07:02');
    carte.press('bande');
    await jusqua('07:03');
    assert.deepEqual([lueur(), bande().brightness], [0, 25]);
});

test('éteinte pendant la montée, un redémarrage ne la rallume pas', async () => {
    await creer();
    await jusqua('06:40');
    carte.press('bande');
    await jusqua('06:41');
    await redemarrer();
    assert.ok((await jusqua('07:15')).every((vue) => vue === 0));
});

test('déjà allumée : le réveil la laisse comme elle est', async () => {
    await creer();
    await commander({ isActive: true, brightness: 10 });
    assert.ok((await jusqua('06:21')).at(-1) === 10);
    assert.deepEqual([...new Set(await jusqua('07:15'))], [10]);
    assert.equal((await lister())[0].last.note, 'Lampe déjà allumée');
    assert.deepEqual(await lignes(), []);
});

test('mode absence : il passe son tour, sans rattrapage au retour', async () => {
    await creer();
    await Absence.set({ isActive: true, simulates: false, cleans: false });
    assert.ok((await jusqua('06:40')).every((vue) => vue === 0));
    await Absence.set({ isActive: false });
    assert.ok((await jusqua('07:15')).every((vue) => vue === 0));
    assert.equal((await lister())[0].last, null);
    await aller('2030-01-16T05:30:00Z');
    assert.equal(lueur(), 1);
});

test('un départ pendant la montée l’arrête et éteint', async () => {
    await creer();
    await jusqua('06:40');
    await Absence.set({ isActive: true, simulates: false, cleans: false });
    await jusqua('06:41');
    assert.deepEqual([lueur(), bande().brightness], [0, 60]);
    await Absence.set({ isActive: false });
    assert.ok((await jusqua('07:15')).every((vue) => vue === 0));
    assert.equal((await lister())[0].last.note, 'Arrêté par le mode absence');
});

test('seulement les jours choisis, à l’heure de la maison ; désactivé : jamais', async () => {
    // Le mercredi à 0 h 10 : la montée commence le mardi soir.
    const { id, last, isRising, date, skipped, ...reveil } = await creer({ time: '00:10', days: [3] });
    await aller('2030-01-14T23:05:00Z');
    assert.equal(lueur(), 0, 'dans la nuit de lundi à mardi');
    await aller('2030-01-15T22:39:00Z');
    assert.equal(lueur(), 0);
    await aller('2030-01-15T22:41:00Z');
    assert.ok(lueur() > 0, 'mardi à 23 h 41');
    await aller('2030-01-15T23:10:00Z');
    await aller('2030-01-15T23:10:01Z');
    assert.equal(lueur(), 80);
    carte.press('bande');
    await aller('2030-01-15T23:12:00Z');
    await aller('2030-01-16T23:05:00Z');
    assert.equal(lueur(), 0, 'jeudi');
    await appeler('PUT', `/reveils/${id}`, { ...reveil, isEnabled: false });
    await aller('2030-01-22T23:05:00Z');
    assert.equal(lueur(), 0, 'désactivé');
});

test('réglé pendant le temps de la montée : il commence aussitôt, et monte plus vite', async () => {
    await jusqua('06:50');
    await creer();
    await seconde(Date.now() + SECONDE);
    assert.equal(lueur(), 1);
    await jusqua('06:55');
    assert.ok(Math.abs(lueur() - 40) <= 2, `${lueur()} %`);
    await jusqua('07:01');
    assert.equal(lueur(), 80);
});

test('l’heure déjà passée attend le lendemain', async () => {
    await creer({ time: '06:15' });
    await creer({ time: '06:20' });
    assert.ok((await jusqua('06:40')).every((vue) => vue === 0));
});

test('le modifier pendant la montée l’arrête pour ce jour-là ; après un arrêt à la main aussi', async () => {
    const { id } = await creer();
    await jusqua('06:40');
    const avant = lueur();
    await appeler('PUT', `/reveils/${id}`, { ...BON, brightness: 90 });
    assert.deepEqual([...new Set(await jusqua('06:45'))], [avant]);
    carte.press('bande');
    await jusqua('06:46');
    await appeler('PUT', `/reveils/${id}`, BON);
    assert.ok((await jusqua('07:15')).every((vue) => vue === 0));
    // Une autre heure, plus tard ce matin : c'est un nouveau réveil.
    await appeler('PUT', `/reveils/${id}`, { ...BON, time: '08:00' });
    await jusqua('07:31');
    assert.ok(lueur() > 0);
});

test('supprimé pendant la montée : elle s’arrête, et la lampe éteinte retrouve son intensité', async () => {
    const { id } = await creer();
    await jusqua('06:40');
    const avant = lueur();
    await appeler('DELETE', `/reveils/${id}`);
    assert.deepEqual([...new Set(await jusqua('07:10'))], [avant]);
    carte.press('bande');
    await jusqua('07:11');
    assert.deepEqual([lueur(), bande().brightness], [0, 60]);
});

test('un redémarrage pendant la montée la reprend, et l’intensité d’avant est rendue', async () => {
    await creer();
    await jusqua('06:40');
    const avant = lueur();
    await redemarrer();
    const vues = await jusqua('06:45');
    assert.ok(vues[0] >= avant && Math.abs(vues.at(-1) - 40) <= 1, vues.join(' '));
    await jusqua('07:01');
    assert.equal(lueur(), 80);
    await redemarrer();
    carte.press('bande');
    await jusqua('07:02');
    assert.deepEqual([lueur(), bande().brightness], [0, 60]);
    await Reveil.flush();
    await Reveil.flush();
    assert.equal(await mongoose.connection.collection('reveils').countDocuments({ borrowed: { $ne: null } }), 0);
});

test('une marche donnée juste avant l’arrêt de l’API et pas encore en base n’arrête pas le réveil', async () => {
    await creer();
    await jusqua('06:40');
    const avant = lueur();
    await Reveil.flush();
    await Reveil.flush();
    await mongoose.connection.collection('reveils').updateMany({}, { $set: { 'climb.given': avant - 1, 'borrowed.given': avant - 1, 'borrowed.last': avant - 2 } });
    Lumos.clear();
    await Reveil.load();
    const vues = await jusqua('06:42');
    assert.ok(vues.every((vue) => vue >= avant), vues.join(' '));
    await jusqua('07:01');
    assert.equal(lueur(), 80);
    carte.press('bande');
    await jusqua('07:02');
    assert.equal(bande().brightness, 60);
});

test('après un redémarrage, une intensité choisie plus haut que la montée l’arrête toujours', async () => {
    await creer();
    await jusqua('06:40');
    await Reveil.flush();
    await Reveil.flush();
    bande().brightness = 90;
    Lumos.clear();
    await Reveil.load();
    assert.ok((await jusqua('07:05')).every((vue) => vue === 90));
});

test('carte débranchée avant d’avoir suivi la dernière marche : l’intensité d’avant est rendue quand même', async () => {
    await creer();
    await jusqua('06:59');
    const avant = lueur();
    // L'ordre de la marche suivante part, et la carte ne vient jamais le chercher.
    while (!Lumos.findAll().find(({ id }) => id === 'bande').wanted) {
        mock.timers.tick(SECONDE);
        await carte.sync();
        Reveil.run();
    }
    assert.equal(lueur(), avant);
    await jusqua('07:15', { enLigne: false });
    await jusqua('07:16');
    assert.equal(lueur(), avant);
    carte.press('bande');
    await jusqua('07:17');
    assert.equal(bande().brightness, 60);
});

test('éteinte pendant que l’API était arrêtée : elle le reste', async () => {
    await creer();
    await jusqua('06:40');
    carte.press('bande');
    await redemarrer();
    assert.ok((await jusqua('07:15')).every((vue) => vue === 0));
});

test('carte débranchée au début : il commence à son retour et finit à l’heure', async () => {
    await creer();
    await jusqua('06:29');
    await jusqua('06:50', { enLigne: false });
    assert.equal(lueur(), 0);
    await jusqua('07:01');
    assert.equal(lueur(), 80);
});

test('carte débranchée pendant la montée : elle reprend où l’heure en est', async () => {
    await creer();
    await jusqua('06:35');
    const avant = lueur();
    await jusqua('06:45', { enLigne: false });
    assert.equal(lueur(), avant);
    await jusqua('06:46');
    assert.ok(lueur() >= 40, `${lueur()} %`);
});

test('carte revenue trop tard : raté, noté au journal, et rien ne s’allume', async () => {
    await creer();
    await jusqua('06:29');
    await jusqua('07:10', { enLigne: false });
    assert.ok((await jusqua('07:20')).every((vue) => vue === 0));
    const probleme = "Carte hors ligne ou serveur arrêté à l'heure dite";
    assert.equal((await lister())[0].last.problem, probleme);
    assert.deepEqual(await lignes(), [['Réveil en lumière raté : Bande LED', 'Réveil : 07:00', probleme]]);
});

test('jusqu’à 10 minutes de retard, il allume encore, à l’intensité voulue', async () => {
    await creer();
    await jusqua('06:29');
    await jusqua('07:08', { enLigne: false });
    await jusqua('07:09');
    assert.equal(lueur(), 80);
});

test('un ordre perdu repart', async () => {
    await creer();
    await jusqua('06:29');
    mock.timers.setTime(dateOf('2030-01-15 06:30'));
    await carte.sync();
    Reveil.run();
    // La carte reçoit l'ordre et ne l'exécute pas, le temps qu'il soit oublié.
    const { lamps } = carte;
    carte.lamps = lamps.map((lamp) => ({ ...lamp }));
    await carte.sync();
    carte.lamps = lamps;
    await seconde(Date.now() + 6 * SECONDE);
    assert.equal(lueur(), 1);
    await jusqua('07:01');
    assert.equal(lueur(), 80);
});

test('base en panne pendant la montée : la lampe monte quand même, et l’état s’enregistre à son retour', async () => {
    await creer();
    await jusqua('06:35');
    const erreurs = mock.method(console, 'error', () => {});
    const panne = mock.method(mongoose.model('reveils'), 'updateOne', async () => { throw new Error('base arrêtée'); });
    await jusqua('07:01');
    assert.equal(lueur(), 80);
    assert.equal(erreurs.mock.callCount(), 1);
    panne.mock.restore();
    erreurs.mock.restore();
    await jusqua('07:02');
    await redemarrer();
    const [{ isRising, last }] = await lister();
    assert.deepEqual([isRising, last.problem], [false, null]);
});

test('l’instant d’une heure de la maison, changements d’heure compris', () => {
    for (const [moment, instant] of [
        ['2030-01-15 07:00', '2030-01-15T06:00:00.000Z'], ['2030-07-15 00:10', '2030-07-14T22:10:00.000Z'],
        // Passage à l'heure d'été le 31 mars à 2 h, à l'heure d'hiver le 27 octobre à 3 h.
        ['2030-03-31 01:30', '2030-03-31T00:30:00.000Z'], ['2030-03-31 03:30', '2030-03-31T01:30:00.000Z'],
        ['2030-03-31 02:30', '2030-03-31T01:30:00.000Z'], ['2030-10-27 07:00', '2030-10-27T06:00:00.000Z'],
    ]) assert.equal(new Date(dateOf(moment)).toISOString(), instant, moment);
});

const PAR = { how: 'À la voix', user: 'x' };
const DEMAIN = '2030-01-16';

test('demandé pour une seule fois : il monte ce jour-là, à la place de l’habituel, puis s’efface', async () => {
    await creer({ time: '07:30' });
    await Reveil.setOnce({ lamp: BANDE, moment: `${DEMAIN} 07:00` }, PAR);
    assert.deepEqual((await lister()).map(({ time, date, skipped }) => [time, date, skipped]), [['07:30', null, [DEMAIN]], ['07:00', DEMAIN, []]]);
    // Aujourd'hui, l'habituel sonne encore.
    await aller('2030-01-15T06:00:10Z');
    assert.ok(lueur() > 0);
    await aller('2030-01-15T06:31:00Z');
    carte.press('bande');
    await aller('2030-01-16T05:29:00Z');
    assert.equal(lueur(), 0);
    await redemarrer();
    await jusqua('07:01');
    assert.equal(lueur(), 80);
    carte.press('bande');
    // 7 h 30 est sauté.
    assert.deepEqual([...new Set(await jusqua('07:45'))], [0]);
    assert.equal((await lister()).length, 2, 'visible jusqu’au lendemain, avec ce qu’il est devenu');
    await aller('2030-01-17T06:00:10Z');
    assert.ok(lueur() > 0, 'le lendemain, l’habituel reprend');
    carte.press('bande');
    await aller('2030-01-18T04:00:00Z');
    await aller('2030-01-18T04:00:01Z');
    assert.deepEqual((await lister()).map(({ time, skipped }) => [time, skipped]), [['07:30', []]]);
    await Reveil.flush();
    await Reveil.flush();
    assert.equal(await mongoose.connection.collection('reveils').countDocuments(), 1);
});

test('un jour sauté : rien ne monte, même quand la montée commence la veille ; rétabli depuis la page, il monte', async () => {
    const { id } = await creer();
    const nuit = await creer({ time: '00:10' });
    assert.deepEqual(Reveil.skipDay(DEMAIN, PAR), ['00:10', '07:00']);
    await redemarrer();
    await jusqua('06:21');
    await aller('2030-01-15T22:45:00Z');
    await aller('2030-01-15T23:11:00Z');
    assert.equal(lueur(), 0);
    await aller('2030-01-16T05:20:00Z');
    assert.equal((await appeler('PUT', `/reveils/${nuit.id}`, { ...BON, time: '00:10' })).status, 200);
    assert.deepEqual((await lister()).map(({ skipped }) => skipped), [[DEMAIN], [DEMAIN]], 'modifié sans en parler, le jour reste sauté');
    assert.ok((await jusqua('06:40')).every((vue) => vue === 0));
    assert.deepEqual((await (await appeler('PUT', `/reveils/${id}`, { ...BON, skipped: [] })).json()).skipped, []);
    await jusqua('07:01');
    assert.equal(lueur(), 80);
    for (const skipped of ['2030-01-16', ['demain'], ['2030-02-30'], [null], null]) {
        assert.equal((await appeler('PUT', `/reveils/${id}`, { ...BON, skipped })).status, 400, JSON.stringify(skipped));
    }
});

test('arrêté pendant la montée : la lampe s’éteint et retrouve son intensité ; le lendemain il revient', async () => {
    await creer();
    await jusqua('06:40');
    assert.deepEqual(Reveil.stop(), ['07:00']);
    await seconde(Date.now() + SECONDE);
    assert.deepEqual([...new Set(await jusqua('07:15'))], [0]);
    assert.equal(bande().brightness, 60);
    assert.equal((await lister())[0].last.note, 'Arrêté à la demande');
    assert.deepEqual(Reveil.stop(), []);
    // « Annule le réveil » dit juste après ne coupe pas celui de demain.
    assert.throws(() => Reveil.lookSkip(null), { status: 409 });
    await aller('2030-01-16T05:20:00Z');
    await aller('2030-01-16T05:30:00Z');
    assert.equal(lueur(), 1);
    // Pendant qu'il monte, c'est lui.
    assert.deepEqual(Reveil.lookSkip(null), { day: DEMAIN, times: ['07:00'] });
    Reveil.skipDay(DEMAIN, PAR);
    await seconde(Date.now() + SECONDE);
    assert.deepEqual([...new Set(await jusqua('07:15'))], [0]);
});

test('repoussé pendant la montée : il repart de 1 %, arrive à la nouvelle heure, et l’intensité d’avant est rendue', async () => {
    await creer();
    await jusqua('06:50');
    assert.ok(lueur() > 40);
    assert.deepEqual(Reveil.lookOnce({ lamp: BANDE, moment: '2030-01-15 07:10' }), { replaced: ['07:00'], isNew: true });
    await Reveil.setOnce({ lamp: BANDE, moment: '2030-01-15 07:10' }, PAR);
    await seconde(Date.now() + SECONDE);
    await jusqua('06:52');
    assert.ok(lueur() < 15, `${lueur()} %`);
    await jusqua('07:05');
    assert.ok(lueur() > 40 && lueur() < 80, `${lueur()} %`);
    // Encore : celui d'une seule fois est remplacé, pas gardé.
    await Reveil.setOnce({ lamp: BANDE, moment: '2030-01-15 07:20' }, PAR);
    await seconde(Date.now() + SECONDE);
    assert.deepEqual((await lister()).map(({ time }) => time), ['07:00', '07:20']);
    await redemarrer();
    await jusqua('07:21');
    assert.equal(lueur(), 80);
    carte.press('bande');
    await jusqua('07:22');
    assert.deepEqual([lueur(), bande().brightness], [0, 60]);
});

test('confirmer un réveil demandé à la voix : heure passée 409, mal formé 400, sans connexion 401 ; deux fois, un seul', async () => {
    const reveil = { action: 'set', lamp: BANDE, date: DEMAIN, time: '07:00' };
    const confirmer = async (corps, headers) => (await appeler('POST', '/reveils/confirm', corps, headers)).status;
    for (const corps of [
        {}, [], { ...reveil, action: 'open' }, { ...reveil, date: 'demain' }, { ...reveil, date: '2030-02-30' }, { ...reveil, date: '2030-02-15' }, { ...reveil, time: '7 h' }, { ...reveil, time: undefined }, { ...reveil, lamp: null },
        { ...reveil, lamp: { card: { $ne: 1 }, id: 'bande' } }, { ...reveil, lamp: { card: 'demo', id: 'chevet' } }, { action: 'cancel' }, { action: 'cancel', date: { $gt: '' } },
    ]) assert.equal(await confirmer(corps), 400, JSON.stringify(corps));
    for (const passe of [{ date: '2030-01-14' }, { date: '2030-01-15', time: '06:20' }]) assert.equal(await confirmer({ ...reveil, ...passe }), 409);
    for (const headers of [{}, entetes('autre')]) assert.equal(await confirmer(reveil, headers), 401);
    assert.deepEqual(await lister(), []);
    assert.deepEqual([await confirmer(reveil), await confirmer(reveil)], [200, 200]);
    assert.deepEqual((await lister()).map(({ date, time }) => [date, time]), [[DEMAIN, '07:00']]);
    assert.equal((await lignes()).length, 1);
    assert.deepEqual([await confirmer({ action: 'cancel', date: DEMAIN }), await confirmer({ action: 'cancel', date: DEMAIN })], [200, 200]);
    assert.deepEqual((await lister()).map(({ skipped }) => skipped), [[DEMAIN]]);
});

const sauter = (id, day, isSkipped = true) => appeler('PUT', `/reveils/${id}/skipped`, { day, isSkipped });

test('sauté une seule fois depuis la page, puis rétabli ; gardé après un redémarrage, et les autres réveils sonnent', async () => {
    const { id } = await creer();
    const autre = await creer({ time: '08:00' });
    assert.deepEqual((await (await sauter(id, '2030-01-15')).json()).skipped, ['2030-01-15']);
    assert.deepEqual((await (await sauter(id, DEMAIN)).json()).skipped, ['2030-01-15', DEMAIN]);
    assert.equal((await sauter(id, DEMAIN)).status, 200, 'deux fois : pareil');
    assert.deepEqual((await (await sauter(id, DEMAIN, false)).json()).skipped, ['2030-01-15']);
    assert.deepEqual((await lignes()).map(([text, how]) => [text, how]), [
        ['Réveil sauté, mardi 15 janvier à 07:00 : Bande LED', 'Au doigt'], ['Réveil sauté, mercredi 16 janvier à 07:00 : Bande LED', 'Au doigt'],
        ['Réveil rétabli, mercredi 16 janvier à 07:00 : Bande LED', 'Au doigt'],
    ]);
    // Tel quel en base, sans attendre le tour suivant.
    await Reveil.load();
    assert.deepEqual((await lister()).map(({ skipped }) => skipped), [['2030-01-15'], []]);
    assert.deepEqual([...new Set(await jusqua('07:20'))], [0]);
    await jusqua('07:40');
    assert.ok(lueur() > 0, 'celui de 8 h monte');
    await sauter(autre.id, '2030-01-15');
    await seconde(Date.now() + SECONDE);
    assert.equal(lueur(), 0, 'sauté pendant qu’il monte : la lampe s’éteint');
    assert.deepEqual([...new Set(await jusqua('08:10'))], [0]);
    await aller('2030-01-16T05:29:00Z');
    await jusqua('07:01');
    assert.equal(lueur(), 80, 'le lendemain, il sonne');
});

test('sauter demain pendant que celui d’aujourd’hui monte : la lampe continue', async () => {
    const { id } = await creer();
    await jusqua('06:45');
    assert.ok(lueur() > 0);
    assert.equal((await sauter(id, DEMAIN)).status, 200);
    await jusqua('07:01');
    assert.equal(lueur(), 80);
});

test('rétabli pendant le temps de la montée : il commence aussitôt et finit à l’heure', async () => {
    const { id } = await creer();
    await sauter(id, '2030-01-15');
    assert.deepEqual([...new Set(await jusqua('06:45'))], [0]);
    assert.equal((await sauter(id, '2030-01-15', false)).status, 200);
    await jusqua('07:01');
    assert.equal(lueur(), 80);
});

test('sauter un réveil : trop tard, un autre jour ou éteint 409, mal formé 400, inconnu 404, sans connexion 401', async () => {
    const { id } = await creer({ days: [2] });
    const eteint = await creer({ isEnabled: false });
    const statut = async (...saut) => (await sauter(...saut)).status;
    assert.deepEqual([await statut(id, DEMAIN), await statut(eteint.id, DEMAIN), await statut(id, '2030-01-08')], [409, 409, 409]);
    assert.equal(await statut('0123456789abcdef01234567', '2030-01-15'), 404);
    for (const corps of [undefined, {}, { day: '2030-02-30', isSkipped: true }, { day: '2030-01-15' }, { day: '2030-01-15', isSkipped: 1 }]) {
        assert.equal((await appeler('PUT', `/reveils/${id}/skipped`, corps)).status, 400, JSON.stringify(corps));
    }
    assert.equal((await appeler('PUT', `/reveils/${id}/skipped`, { day: '2030-01-15', isSkipped: true }, {})).status, 401);
    await sauter(id, '2030-01-15');
    await aller('2030-01-15T06:00:30Z');
    assert.equal(await statut(id, '2030-01-15', false), 409, 'l’heure est passée : il ne part pas en retard');
    assert.equal(lueur(), 0);
});
