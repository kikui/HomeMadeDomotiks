const { test, before, after, beforeEach, mock } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const jwt = require('jsonwebtoken');

const SECRET = crypto.randomBytes(32).toString('hex');
const KEY = crypto.randomBytes(32).toString('hex');
process.env.TOKEN_SECRET = SECRET;
process.env.CARD_KEY = KEY;
const config = require('../config');
const app = require('../src/app');
const Lumos = require('../src/models/lumos.model');
const User = require('../src/models/user.model');
const { SimulatedCard } = require('../scripts/carte-simulee');

// Aucune base ici : les lampes n'en ont pas besoin.
let server, url, carte;
User.trust({ x: false, chef: true });

before(async () => {
    // Seule l'heure est simulée : les délais du réseau restent réels.
    mock.timers.enable({ apis: ['Date'], now: Date.now() });
    server = app.listen(0, '127.0.0.1');
    await new Promise((resolve) => server.once('listening', resolve));
    url = `http://127.0.0.1:${server.address().port}`;
});

after(() => {
    mock.timers.reset();
    server?.close();
});

beforeEach(() => {
    Lumos.clear();
    carte = new SimulatedCard({ url, key: KEY, id: 'salon' });
});

const connexion = (contenu, secret = SECRET) => ({
    Authorization: `Bearer ${jwt.sign({ id: 'x', isAdmin: false, expiresAt: Date.now() + 3_600_000, ...contenu }, secret)}`,
});
const lister = (headers = connexion()) => fetch(`${url}/api/v1/lumos`, { headers });
const lampes = async () => (await (await lister()).json()).lumos;
const lampe = async (id) => (await lampes()).find((l) => l.id === id);
const regler = (chemin, reglages, headers = connexion()) => fetch(`${url}/api/v1/lumos/${chemin}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(reglages),
});
const ordonner = (chemin, isActive, headers) => regler(chemin, { isActive }, headers);
const synchroniser = (corps, headers = { 'X-Card-Key': KEY }) => fetch(`${url}/api/v1/card/sync`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(corps),
});
const message = (modifs) => ({
    protocol: 1, card: 'salon', lamps: [{ id: 'plafond', name: 'Plafonnier', isActive: false }], ...modifs,
});

test('une carte annonce ses lampes : tout compte connecté les voit', async () => {
    assert.deepEqual(await lampes(), []);
    await carte.sync();
    for (const isAdmin of [false, true]) {
        const res = await lister(connexion({ id: isAdmin ? 'chef' : 'x', isAdmin }));
        assert.equal(res.status, 200);
        assert.equal(res.headers.get('cache-control'), 'no-store');
        assert.deepEqual((await res.json()).lumos, [
            { card: 'salon', id: 'plafond', name: 'Plafonnier', room: 'Salon', isActive: false, color: null, brightness: null, wanted: null, isOnline: true },
            { card: 'salon', id: 'chevet', name: 'Lampe de chevet', room: 'Chambre', isActive: false, color: null, brightness: null, wanted: null, isOnline: true },
            { card: 'salon', id: 'bande', name: 'Bande LED', room: 'Salon', isActive: false, color: '#ffb066', brightness: 60, wanted: null, isOnline: true },
        ]);
    }
});

test('la pièce d’une lampe est facultative, et suit ce que dit la carte', async () => {
    const bonne = { id: 'plafond', name: 'Plafonnier', isActive: false };
    for (const [room, attendue] of [[undefined, null], [' Salon ', 'Salon'], ['Cuisine', 'Cuisine'], [null, null]]) {
        assert.equal((await synchroniser(message({ lamps: [{ ...bonne, room }] }))).status, 200);
        assert.equal((await lampe('plafond')).room, attendue);
    }
});

test('allumer puis éteindre : l’ordre attend la carte, qui l’exécute puis le confirme', async () => {
    await carte.sync();
    for (const isActive of [true, false]) {
        const res = await ordonner('salon/plafond', isActive);
        assert.equal(res.status, 202);
        const notee = await res.json();
        assert.equal(notee.isActive, !isActive);
        assert.deepEqual(notee.wanted, { isActive });

        assert.equal(await carte.sync(), 0, 'confirmation immédiate');
        assert.equal(carte.lamps[0].isActive, isActive);
        assert.deepEqual((await lampe('plafond')).wanted, { isActive }, 'pas encore confirmé');

        assert.equal(await carte.sync(), 1000);
        const confirmee = await lampe('plafond');
        assert.equal(confirmee.isActive, isActive);
        assert.equal(confirmee.wanted, null);
        assert.equal((await lampe('chevet')).isActive, false, 'l’autre lampe ne bouge pas');
    }
});

test('un ordre contraire remplace celui qui attendait', async () => {
    await carte.sync();
    await ordonner('salon/plafond', true);
    await ordonner('salon/plafond', false);
    await carte.sync();
    assert.equal(carte.lamps[0].isActive, false);
    assert.equal((await lampe('plafond')).wanted, null);
});

test('bande LED : couleur et intensité, ensemble ou seules, sans l’allumer', async () => {
    await carte.sync();
    const bande = carte.lamps.find((l) => l.id === 'bande');
    const res = await regler('salon/bande', { color: '#0040ff', brightness: 25 });
    assert.equal(res.status, 202);
    const notee = await res.json();
    assert.deepEqual([notee.color, notee.brightness], ['#ffb066', 60], 'état réel inchangé');
    assert.deepEqual(notee.wanted, { color: '#0040ff', brightness: 25 });
    assert.equal(await carte.sync(), 0, 'confirmation immédiate');
    await carte.sync();
    assert.deepEqual(await lampe('bande'), {
        card: 'salon', id: 'bande', name: 'Bande LED', room: 'Salon', isActive: false, color: '#0040ff', brightness: 25, wanted: null, isOnline: true,
    });

    await regler('salon/bande', { brightness: 100 });
    await carte.sync();
    assert.deepEqual([bande.isActive, bande.color, bande.brightness], [false, '#0040ff', 100]);
    carte.press('bande');
    assert.deepEqual([bande.isActive, bande.color, bande.brightness], [true, '#0040ff', 100], 'l’interrupteur garde les réglages');
});

test('des ordres sur des réglages différents s’ajoutent, chacun confirmé séparément', async () => {
    await carte.sync();
    await regler('salon/bande', { isActive: true, brightness: 10 });
    await regler('salon/bande', { brightness: 80 });
    await regler('salon/bande', { color: '#00ff00' });
    assert.deepEqual((await lampe('bande')).wanted, { isActive: true, brightness: 80, color: '#00ff00' });

    // Une carte qui n'a encore exécuté que l'allumage.
    const bande = { id: 'bande', name: 'Bande LED', room: 'Salon', isActive: true, color: '#ffb066', brightness: 60 };
    const { orders } = await (await synchroniser(message({ lamps: [bande] }))).json();
    assert.deepEqual(orders, [{ id: 'bande', color: '#00ff00', brightness: 80 }]);
});

test('un réglage récent ne prolonge pas un ordre plus ancien sur un autre', async () => {
    await carte.sync();
    await regler('salon/bande', { isActive: true });
    mock.timers.tick(3000);
    await regler('salon/bande', { brightness: 5 });
    mock.timers.tick(2000);
    assert.deepEqual((await lampe('bande')).wanted, { brightness: 5 });
    await carte.sync();
    const bande = carte.lamps.find((l) => l.id === 'bande');
    assert.deepEqual([bande.isActive, bande.brightness], [false, 5]);
});

test('réglages refusés : valeur hors bornes, lampe sans ce réglage, rien à régler ; rien n’est noté', async () => {
    await carte.sync();
    const mauvais = [
        {}, [], { couleur: '#ffffff' },
        { color: '#fff' }, { color: 'red' }, { color: '#FFFFFF' }, { color: null },
        { brightness: 0 }, { brightness: 101 }, { brightness: 1.5 }, { brightness: '50' }, { brightness: null },
        { isActive: true, brightness: 101 },
    ];
    for (const reglages of mauvais) {
        assert.equal((await regler('salon/bande', reglages)).status, 400, JSON.stringify(reglages));
    }
    const refus = await regler('salon/plafond', { isActive: true, color: '#ffffff' });
    assert.equal(refus.status, 400);
    assert.match((await refus.json()).message, /^color : cette lampe/);
    assert.ok((await lampes()).every((l) => l.wanted === null));
});

test('une lampe qui n’annonce plus un réglage n’en reçoit plus l’ordre', async () => {
    await carte.sync();
    await regler('salon/bande', { color: '#00ff00' });
    const { orders } = await (await synchroniser(message({ lamps: [{ id: 'bande', name: 'Bande', isActive: false }] }))).json();
    assert.deepEqual(orders, []);
    assert.equal((await lampe('bande')).wanted, null);
});

test('l’interrupteur mural garde la main : l’API suit l’état de la carte', async () => {
    await carte.sync();
    await ordonner('salon/plafond', true);
    await carte.sync();
    await carte.sync();
    assert.equal(carte.press('plafond'), true);
    assert.equal(carte.press('inconnue'), false);
    await carte.sync();
    assert.equal(carte.lamps[0].isActive, false);
    assert.equal((await lampe('plafond')).isActive, false);
});

test('carte muette 5 s : hors ligne, ordres refusés, puis tout revient avec elle', async () => {
    await carte.sync();
    mock.timers.tick(4999);
    assert.equal((await lampe('plafond')).isOnline, true);
    mock.timers.tick(1);
    assert.equal((await lampe('plafond')).isOnline, false);
    const refus = await ordonner('salon/plafond', true);
    assert.equal(refus.status, 409);
    assert.equal((await refus.json()).message, 'Carte hors ligne');
    await carte.sync();
    assert.equal((await lampe('plafond')).isOnline, true);
    assert.equal(carte.lamps[0].isActive, false);
});

test('un ordre jamais confirmé est oublié : la lampe ne s’allume pas au retour de la carte', async () => {
    await carte.sync();
    await ordonner('salon/plafond', true);
    mock.timers.tick(5000);
    assert.equal((await lampe('plafond')).wanted, null);
    await carte.sync();
    assert.equal(carte.lamps[0].isActive, false);
});

test('deux cartes peuvent avoir une lampe du même nom', async () => {
    const chambre = new SimulatedCard({ url, key: KEY, id: 'chambre' });
    await carte.sync();
    await chambre.sync();
    await ordonner('chambre/plafond', true);
    await carte.sync();
    await chambre.sync();
    assert.equal(carte.lamps[0].isActive, false);
    assert.equal(chambre.lamps[0].isActive, true);
});

test('une lampe débranchée de la carte disparaît de la liste', async () => {
    await carte.sync();
    carte.lamps.pop();
    await carte.sync();
    assert.deepEqual((await lampes()).map((l) => l.id), ['plafond', 'chevet']);
});

test('ordres refusés : lampe ou carte inconnue 404, valeur qui n’est pas un booléen 400', async () => {
    await carte.sync();
    for (const chemin of ['salon/inconnue', 'inconnue/plafond', 'salon/__proto__']) {
        assert.equal((await ordonner(chemin, true)).status, 404, chemin);
    }
    for (const valeur of ['true', 1, null, undefined]) {
        assert.equal((await ordonner('salon/plafond', valeur)).status, 400, String(valeur));
    }
    const sansCorps = await fetch(`${url}/api/v1/lumos/salon/plafond`, { method: 'PUT', headers: connexion() });
    assert.equal(sansCorps.status, 400);
    assert.equal((await lampe('plafond')).wanted, null);
});

test('sans connexion valable : ni liste ni ordre, et la clé d’une carte n’y change rien', async () => {
    await carte.sync();
    const refus = {
        'sans jeton': {},
        'jeton expiré': connexion({ expiresAt: Date.now() - 1 }),
        'autre secret': connexion({}, 'autre-secret'),
        'clé de carte': { 'X-Card-Key': KEY },
    };
    for (const [nom, entetes] of Object.entries(refus)) {
        const res = await lister(entetes);
        assert.equal(res.status, 401, nom);
        assert.doesNotMatch(await res.text(), /plafond/i, nom);
        assert.equal((await ordonner('salon/plafond', true, entetes)).status, 401, nom);
    }
    assert.equal((await lampe('plafond')).wanted, null);
});

test('carte refusée : sans clé, mauvaise clé, jeton d’administrateur, ou API sans CARD_KEY', async () => {
    for (const entetes of [{}, { 'X-Card-Key': 'autre' }, connexion({ id: 'chef', isAdmin: true })]) {
        assert.equal((await synchroniser(message(), entetes)).status, 401);
    }
    config.CARD_KEY = '';
    try {
        assert.equal((await synchroniser(message(), { 'X-Card-Key': '' })).status, 503);
    } finally {
        config.CARD_KEY = KEY;
    }
    assert.deepEqual(await lampes(), []);
    await assert.rejects(new SimulatedCard({ url, key: 'autre' }).sync(), /401/);
});

test('message de carte mal formé : 400, et l’état connu ne change pas', async () => {
    await carte.sync();
    const avant = await lampes();
    const bonne = message().lamps[0];
    const mauvais = [
        {},
        message({ protocol: 2 }),
        message({ card: 'Salon !' }),
        message({ lamps: undefined }),
        message({ lamps: [null] }),
        message({ lamps: [{ ...bonne, id: '../x' }] }),
        message({ lamps: [{ ...bonne, name: ' ' }] }),
        ...[' ', 3, 'x'.repeat(41)].map((room) => message({ lamps: [{ ...bonne, room }] })),
        message({ lamps: [{ ...bonne, isActive: 'false' }] }),
        message({ lamps: [{ ...bonne, color: 'rouge' }] }),
        message({ lamps: [{ ...bonne, color: '#FF0000' }] }),
        message({ lamps: [{ ...bonne, color: null }] }),
        message({ lamps: [{ ...bonne, brightness: 0 }] }),
        message({ lamps: [{ ...bonne, brightness: '50' }] }),
        message({ lamps: [bonne, bonne] }),
        message({ lamps: Array.from({ length: 17 }, (_, i) => ({ ...bonne, id: `l${i}` })) }),
    ];
    for (const corps of mauvais) {
        assert.equal((await synchroniser(corps)).status, 400, JSON.stringify(corps));
    }
    assert.deepEqual(await lampes(), avant);
});

test('32 cartes au plus, les connues continuent', async () => {
    for (let i = 0; i < 32; i++) assert.equal((await synchroniser(message({ card: `c${i}` }))).status, 200);
    assert.equal((await synchroniser(message({ card: 'de-trop' }))).status, 409);
    assert.equal((await synchroniser(message({ card: 'c0' }))).status, 200);
});

test('en boucle, la carte exécute un ordre seule puis s’arrête', async () => {
    carte.start();
    try {
        const attendre = async (condition) => {
            for (let i = 0; i < 100; i++) {
                if (await condition()) return;
                await new Promise((resolve) => setTimeout(resolve, 50));
            }
            assert.fail('rien au bout de 5 s');
        };
        await attendre(() => lampe('chevet'));
        assert.equal((await ordonner('salon/chevet', true)).status, 202);
        await attendre(async () => (await lampe('chevet')).isActive);
    } finally {
        carte.stop();
    }
});
