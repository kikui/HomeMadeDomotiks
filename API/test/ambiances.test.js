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
const Ambiance = require('../src/models/ambiance.model');
const Lumos = require('../src/models/lumos.model');
const Porte = require('../src/models/porte.model');
const Prise = require('../src/models/prise.model');
const User = require('../src/models/user.model');
const { SimulatedLock } = require('../src/serrures/simule');
const { SimulatedCard, PLUGS } = require('../scripts/carte-simulee');

let mongo, server, url, salon, chambre, serrure;
User.trust({ x: false, chef: true });

before(async () => {
    mongo = await MongoMemoryServer.create();
    await mongoose.connect(mongo.getUri('test'));
    await Ambiance.init();
    server = app.listen(0, '127.0.0.1');
    await new Promise((resolve) => server.once('listening', resolve));
    url = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
    server?.close();
    await mongoose.disconnect();
    await mongo?.stop();
});

beforeEach(async () => {
    await Ambiance.clear();
    Lumos.clear();
    Prise.clear();
    await Porte.clear();
    serrure = new SimulatedLock();
    serrure.unlock();
    Porte.use(serrure);
    salon = new SimulatedCard({ url, key: KEY, id: 'salon', plugs: PLUGS });
    chambre = new SimulatedCard({ url, key: KEY, id: 'chambre' });
    await salon.sync();
    await chambre.sync();
});

const connexion = (contenu, secret = SECRET) => ({
    Authorization: `Bearer ${jwt.sign({ id: 'x', isAdmin: false, expiresAt: Date.now() + 3_600_000, ...contenu }, secret)}`,
});
const appeler = (method, chemin = '', corps, headers = connexion()) => fetch(`${url}/api/v1/ambiances${chemin}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...headers },
    body: corps === undefined ? undefined : JSON.stringify(corps),
});
const lister = async () => (await (await appeler('GET')).json()).ambiances;
const creer = async (corps) => (await appeler('POST', '', corps)).json();
const etat = (carte, id) => {
    const { name, room, id: _, ...reste } = carte.lamps.find((l) => l.id === id);
    return reste;
};
const FILM = {
    name: 'Soirée film', lamps: [
        { card: 'salon', id: 'plafond', isActive: false },
        { card: 'salon', id: 'bande', isActive: true, color: '#5a2ca0', brightness: 20 },
        { card: 'chambre', id: 'chevet', isActive: true },
    ], plugsOff: [], locksDoor: false,
};
const VENTILATEUR = { card: 'salon', id: 'ventilateur' };
const enMarche = () => salon.plugs.filter(({ isActive }) => isActive).map(({ id }) => id);
const fermee = () => serrure.read().isLocked;

test('créer, lister par nom, remplacer, supprimer', async () => {
    const res = await appeler('POST', '', { ...FILM, name: '  Soirée film ' });
    assert.equal(res.status, 201);
    const film = await res.json();
    assert.deepEqual(film, { id: film.id, ...FILM });
    const nuit = await creer({ name: 'bonne nuit', lamps: [FILM.lamps[0]], plugsOff: [VENTILATEUR], locksDoor: true });
    assert.deepEqual(await lister(), [nuit, film]);
    assert.equal((await appeler('GET')).headers.get('cache-control'), 'no-store');

    const remplacee = await appeler('PUT', `/${film.id}`, { name: 'soirée film', lamps: [FILM.lamps[2]] });
    assert.equal(remplacee.status, 200, 'changer la casse de son propre nom est permis');
    assert.deepEqual(await remplacee.json(), { id: film.id, name: 'soirée film', lamps: [FILM.lamps[2]], plugsOff: [], locksDoor: false });
    assert.equal((await lister())[1].lamps.length, 1);

    assert.equal((await appeler('DELETE', `/${film.id}`)).status, 204);
    assert.deepEqual(await lister(), [nuit]);
});

test('lancer : toutes les lampes, sur deux cartes, prennent leur état ; les autres ne bougent pas', async () => {
    salon.press('plafond');
    await salon.sync();
    const { id } = await creer(FILM);
    const res = await appeler('POST', `/${id}/launch`);
    assert.equal(res.status, 202);
    assert.deepEqual(await res.json(), { ordered: 3, missed: [], isDoorLocked: null });
    assert.equal(fermee(), false, 'une ambiance sans la porte n’y touche pas');
    await salon.sync();
    await chambre.sync();
    assert.deepEqual(etat(salon, 'plafond'), { isActive: false });
    assert.deepEqual(etat(salon, 'bande'), { isActive: true, color: '#5a2ca0', brightness: 20 });
    assert.deepEqual(etat(chambre, 'chevet'), { isActive: true });
    assert.deepEqual(etat(salon, 'chevet'), { isActive: false });
    assert.deepEqual(etat(chambre, 'bande'), { isActive: false, color: '#ffb066', brightness: 60 });
});

test('lancer avec des lampes injoignables : les autres changent, celles-ci sont nommées', async () => {
    const { id } = await creer({
        name: 'Mélange', lamps: [
            FILM.lamps[2],
            { card: 'grenier', id: 'spot', isActive: true },
            { card: 'chambre', id: 'plafond', isActive: true, brightness: 10 },
        ],
    });
    const res = await appeler('POST', `/${id}/launch`);
    assert.equal(res.status, 202);
    assert.deepEqual(await res.json(), {
        ordered: 1, missed: [
            { card: 'grenier', id: 'spot', message: 'Lampe inconnue' },
            { card: 'chambre', id: 'plafond', message: "brightness : cette lampe n'a pas ce réglage" },
        ], isDoorLocked: null,
    });
    await chambre.sync();
    assert.deepEqual([etat(chambre, 'chevet').isActive, etat(chambre, 'plafond').isActive], [true, false]);
});

test('lancer, toutes cartes hors ligne : 409', async () => {
    const { id } = await creer(FILM);
    const entetes = connexion();
    mock.timers.enable({ apis: ['Date'], now: Date.now() + 5000 });
    try {
        const res = await appeler('POST', `/${id}/launch`, undefined, entetes);
        assert.equal(res.status, 409);
        assert.match((await res.json()).message, /Aucune lampe/);
    } finally {
        mock.timers.reset();
    }
});

test('verrouiller la porte : avec les lampes ou sans, même toutes cartes hors ligne', async () => {
    const nuit = await creer({ ...FILM, name: 'Bonne nuit', locksDoor: true });
    const porte = await creer({ name: 'Au lit', lamps: [], locksDoor: true });
    const lancer = async (id, entetes) => {
        const res = await appeler('POST', `/${id}/launch`, undefined, entetes);
        return { status: res.status, ...await res.json() };
    };
    assert.deepEqual([await lancer(nuit.id), fermee()], [{ status: 202, ordered: 3, missed: [], isDoorLocked: true }, true]);
    assert.equal((await lancer(nuit.id)).isDoorLocked, true, 'déjà verrouillée : rien de plus');
    assert.equal(fermee(), true, 'relancer n’ouvre pas');
    serrure.unlock();
    assert.deepEqual([await lancer(porte.id), fermee()], [{ status: 202, ordered: 0, missed: [], isDoorLocked: true }, true]);

    serrure.unlock();
    const entetes = connexion();
    mock.timers.enable({ apis: ['Date'], now: Date.now() + 5000 });
    try {
        const { status, missed, isDoorLocked } = await lancer(nuit.id, entetes);
        assert.deepEqual([status, missed.length, isDoorLocked, fermee()], [202, 3, true, true]);
    } finally {
        mock.timers.reset();
    }
});

test('prises à éteindre : elles seules s’arrêtent, et lancer deux fois n’en allume aucune', async () => {
    for (const plug of salon.plugs) plug.isActive = true;
    await salon.sync();
    const { id } = await creer({ ...FILM, plugsOff: [VENTILATEUR] });
    for (let i = 0; i < 2; i++) {
        const res = await appeler('POST', `/${id}/launch`);
        assert.deepEqual([res.status, await res.json()], [202, { ordered: 4, missed: [], isDoorLocked: null }]);
        await salon.sync();
        await salon.sync();
        assert.deepEqual(enMarche(), ['deshumidificateur']);
    }
    assert.equal(etat(salon, 'bande').isActive, true, 'les lampes suivent aussi');
});

test('prises seules, inconnues ou carte hors ligne : nommées, sans empêcher le reste', async () => {
    const seule = await creer({ name: 'Silence', lamps: [], plugsOff: [VENTILATEUR] });
    salon.plugs[0].isActive = true;
    await salon.sync();
    assert.deepEqual(await (await appeler('POST', `/${seule.id}/launch`)).json(), { ordered: 1, missed: [], isDoorLocked: null });
    await salon.sync();
    assert.deepEqual(enMarche(), []);

    const melange = await creer({ ...FILM, plugsOff: [{ card: 'grenier', id: 'ventilateur' }, VENTILATEUR] });
    assert.deepEqual(await (await appeler('POST', `/${melange.id}/launch`)).json(),
        { ordered: 4, missed: [{ card: 'grenier', id: 'ventilateur', isPlug: true, message: 'Prise inconnue' }], isDoorLocked: null });

    Lumos.clear();
    for (const [id, message] of [[seule.id, "Aucune prise de l'ambiance n'est joignable"], [melange.id, "Aucune lampe ni prise de l'ambiance n'est joignable"]]) {
        const res = await appeler('POST', `/${id}/launch`);
        assert.deepEqual([res.status, (await res.json()).message], [409, message]);
    }
});

test('une base où une prise serait marquée « allumer » l’éteint quand même', async () => {
    const { insertedId } = await mongoose.connection.collection('ambiances')
        .insertOne({ name: 'Trafiquée', lamps: [], plugsOff: [{ ...VENTILATEUR, isActive: true }] });
    assert.deepEqual((await lister())[0].plugsOff, [VENTILATEUR]);
    assert.equal((await appeler('POST', `/${insertedId}/launch`)).status, 202);
    assert.deepEqual(Prise.findAll().map(({ wanted }) => wanted), [{ isActive: false }, null]);
    await salon.sync();
    assert.deepEqual(enMarche(), []);
});

test('serrure muette : les lampes suivent quand même, et la réponse le dit', async (t) => {
    t.mock.method(console, 'error', () => {});
    serrure.lock = () => { throw new Error('débranchée'); };
    const nuit = await creer({ ...FILM, name: 'Bonne nuit', locksDoor: true });
    const res = await appeler('POST', `/${nuit.id}/launch`);
    assert.deepEqual([res.status, await res.json()], [202, { ordered: 3, missed: [], isDoorLocked: false }]);
    await chambre.sync();
    assert.equal(etat(chambre, 'chevet').isActive, true);

    Lumos.clear();
    const rien = await appeler('POST', `/${nuit.id}/launch`);
    assert.equal(rien.status, 409);
    assert.match((await rien.json()).message, /Aucune lampe.*pas verrouillée/);
});

test('une ambiance d’avant la porte et les prises n’y touche pas', async () => {
    const { insertedId } = await mongoose.connection.collection('ambiances').insertOne({ name: 'Ancienne', lamps: [FILM.lamps[2]] });
    assert.deepEqual((({ plugsOff, locksDoor }) => [plugsOff, locksDoor])((await lister())[0]), [[], false]);
    assert.equal((await (await appeler('POST', `/${insertedId}/launch`)).json()).isDoorLocked, null);
    assert.equal(fermee(), false);
});

test('un nom ne sert qu’une fois, majuscules ou pas : 409 à la création et au renommage', async () => {
    await creer(FILM);
    const nuit = await creer({ ...FILM, name: 'Bonne nuit' });
    for (const res of [
        await appeler('POST', '', { ...FILM, name: 'SOIRÉE FILM' }),
        await appeler('PUT', `/${nuit.id}`, FILM),
    ]) {
        assert.equal(res.status, 409);
        assert.match((await res.json()).message, /s'appelle déjà/);
    }
    assert.deepEqual((await lister()).map((a) => a.name), ['Bonne nuit', 'Soirée film']);
});

test('ambiance mal formée : 400, rien n’est créé ni changé', async () => {
    const film = await creer(FILM);
    const [lampe] = FILM.lamps;
    const mauvais = [
        undefined, [], {}, { ...FILM, name: ' ' }, { ...FILM, name: 'x'.repeat(41) }, { ...FILM, name: { $gt: '' } },
        ...['true', 1, null, 'open', { open: true }].map((locksDoor) => ({ ...FILM, name: 'x', locksDoor })),
        { name: 'x', locksDoor: true }, { name: 'x' }, { name: 'x', lamps: [] }, { name: 'x', lamps: [], locksDoor: false }, { name: 'x', lamps: {} }, { name: 'x', lamps: [null] },
        ...[
            [{ ...lampe, card: '../x' }], [{ ...lampe, id: undefined }], [{ ...lampe, isActive: undefined }],
            [{ ...lampe, isActive: 'true' }], [{ ...lampe, color: 'red' }], [{ ...lampe, brightness: 0 }], [lampe, lampe],
            Array.from({ length: 65 }, (_, i) => ({ ...lampe, id: `l${i}` })),
        ].map((lamps) => ({ name: 'x', lamps })),
        // Rien ne permet d'y dire « allumer ».
        ...[
            {}, null, 'ventilateur', [null], ['ventilateur'], [{ card: 'salon' }], [{ ...VENTILATEUR, id: '../x' }], [VENTILATEUR, VENTILATEUR],
            [{ ...VENTILATEUR, isActive: true }], [{ ...VENTILATEUR, isActive: false }], [{ ...VENTILATEUR, wanted: { isActive: true } }],
            Array.from({ length: 65 }, (_, i) => ({ ...VENTILATEUR, id: `p${i}` })),
        ].map((plugsOff) => ({ ...FILM, name: 'x', plugsOff })),
    ];
    for (const corps of mauvais) {
        assert.equal((await appeler('POST', '', corps)).status, 400, JSON.stringify(corps));
        assert.equal((await appeler('PUT', `/${film.id}`, corps)).status, 400, JSON.stringify(corps));
    }
    assert.deepEqual(await lister(), [film]);
});

test('ambiance inconnue : 404', async () => {
    for (const id of ['0123456789abcdef01234567', 'x', 'douze-lettre']) {
        assert.equal((await appeler('PUT', `/${id}`, FILM)).status, 404, id);
        assert.equal((await appeler('DELETE', `/${id}`)).status, 404, id);
        assert.equal((await appeler('POST', `/${id}/launch`)).status, 404, id);
    }
});

test('50 ambiances au plus', async () => {
    for (let i = 0; i < 50; i++) assert.equal((await appeler('POST', '', { ...FILM, name: `a${i}` })).status, 201);
    const res = await appeler('POST', '', FILM);
    assert.equal(res.status, 409);
    assert.match((await res.json()).message, /50 ambiances/);
});

test('sans connexion valable : rien ne se lit, ne change ni ne se lance', async () => {
    const film = await creer(FILM);
    const refus = {
        'sans jeton': {},
        'jeton expiré': connexion({ expiresAt: Date.now() - 1 }),
        'autre secret': connexion({}, 'autre-secret'),
        'clé de carte': { 'X-Card-Key': KEY },
    };
    for (const [nom, entetes] of Object.entries(refus)) {
        for (const [method, chemin, corps] of [
            ['GET', ''], ['POST', '', { ...FILM, name: 'autre' }], ['PUT', `/${film.id}`, { ...FILM, name: 'autre' }],
            ['DELETE', `/${film.id}`], ['POST', `/${film.id}/launch`],
        ]) {
            const res = await appeler(method, chemin, corps, entetes);
            assert.equal(res.status, 401, `${nom} : ${method} ${chemin}`);
            assert.doesNotMatch(await res.text(), /film/i, nom);
        }
    }
    assert.deepEqual(await lister(), [film]);
    assert.ok(Lumos.findAll().every((l) => l.wanted === null));
});
