// Les minuteries : éteindre une lampe, une pièce ou une prise au bout d'un temps choisi. Avec une base et de vraies cartes simulées ; seule l'heure est simulée.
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
const Air = require('../src/models/air.model');
const Capteur = require('../src/models/capteur.model');
const Journal = require('../src/models/journal.model');
const Lumos = require('../src/models/lumos.model');
const Minuterie = require('../src/models/minuterie.model');
const Prise = require('../src/models/prise.model');
const User = require('../src/models/user.model');
const { SimulatedCard, PLUGS } = require('../scripts/carte-simulee');

const SECONDE = 1000;
const MINUTE = 60 * SECONDE;
const MIDI = Date.parse('2030-01-15T11:00:00Z');
const PLAFOND = { card: 'demo', id: 'plafond' };
const BANDE = { card: 'demo', id: 'bande' };
const VENTILATEUR = { card: 'demo', id: 'ventilateur' };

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
    Prise.clear();
    await Promise.all([Minuterie, Journal, Air, Capteur].map((modele) => modele.clear()));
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
    await Promise.all([Minuterie.flush(), Air.flush()]);
    Lumos.clear();
    Prise.clear();
    await Promise.all([Minuterie.load(), Air.load()]);
}

test('une lampe : le temps qui reste se lit avec les lampes, puis elle seule s’éteint', async () => {
    const minuterie = await creer({ lamp: PLAFOND, minutes: 30 });
    assert.deepEqual(minuterie, { id: minuterie.id, lamp: PLAFOND, room: null, plug: null, minutesLeft: 30 });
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

// ---- Les prises : le ventilateur tourne, sur la même carte que les lampes ou sur la sienne.
const enMarche = () => cartes.flatMap(({ plugs }) => plugs).filter((p) => p.isActive).map(({ id }) => id);
const basculer = (isActive) => appeler('PUT', '/prises/demo/ventilateur', { isActive });
// Comme passer(), avec les règles d'air qui tournent juste après, comme dans horloge.js.
async function vivre(duree = SECONDE, estBranchee = true) {
    mock.timers.tick(duree);
    if (estBranchee) await carte.sync();
    Minuterie.run();
    await Air.run(false);
    for (let i = 0; estBranchee && i < 2; i++) await carte.sync();
}
async function ventiler({ sensors } = {}) {
    carte = new SimulatedCard({ url, key: KEY, id: 'demo', plugs: PLUGS, sensors });
    cartes = [carte];
    for (const { id } of carte.lamps) carte.press(id);
    carte.press('ventilateur');
    await carte.sync();
    await vivre();
}

test('une prise : elle seule s’arrête, à l’heure dite, et une seule ligne au journal', async () => {
    await ventiler();
    carte.press('deshumidificateur');
    const minuterie = await creer({ plug: VENTILATEUR, minutes: 30 });
    assert.deepEqual(minuterie, { id: minuterie.id, lamp: null, room: null, plug: VENTILATEUR, minutesLeft: 30 });
    assert.deepEqual(await lister(), [minuterie]);
    await vivre(29 * MINUTE);
    assert.deepEqual(enMarche(), ['ventilateur', 'deshumidificateur']);
    for (let i = 0; i < 65; i++) await vivre();
    assert.deepEqual(enMarche(), ['deshumidificateur']);
    assert.equal(allumees().length, 3);
    assert.deepEqual(await lister(), []);
    await Minuterie.flush();
    assert.equal(await enBase(), 0);
    assert.deepEqual(await lignes(), [['Éteint : Ventilateur', 'Minuterie de 30 min', null]]);
    // Rallumé ensuite, il le reste.
    carte.press('ventilateur');
    for (let i = 0; i < 5; i++) await vivre(MINUTE);
    assert.ok(enMarche().includes('ventilateur'));
});

test('la minuterie d’une pièce ne touche pas à ses prises, et celle d’une prise ne se confond pas avec une lampe du même identifiant', async () => {
    await ventiler();
    carte.lamps.push({ id: 'ventilateur', name: 'Lampe du ventilateur', room: 'Salon', isActive: true });
    await vivre();
    await creer({ plug: VENTILATEUR, minutes: 60 });
    await creer({ lamp: VENTILATEUR, minutes: 90 });
    await creer({ room: 'Salon', minutes: 1 });
    assert.equal((await lister()).length, 3);
    await creer({ plug: VENTILATEUR, minutes: 40 });
    assert.deepEqual((await lister()).map(({ minutesLeft }) => minutesLeft), [90, 1, 40], 'la dernière remplace celle de la prise');
    await vivre(MINUTE);
    await vivre();
    assert.deepEqual([allumees(), enMarche()], [['chevet'], ['ventilateur']]);
    assert.deepEqual((await lister()).map(({ plug }) => plug), [VENTILATEUR]);
});

test('prise arrêtée ou annulée avant l’heure : rien ne l’arrête plus ensuite', async () => {
    await ventiler();
    await creer({ plug: VENTILATEUR, minutes: 10 });
    carte.press('ventilateur');
    await vivre();
    assert.deepEqual(await lister(), []);
    carte.press('ventilateur');
    await vivre();
    const { id } = await creer({ plug: VENTILATEUR, minutes: 5 });
    assert.equal((await appeler('DELETE', `/minuteries/${id}`)).status, 204);
    await redemarrer();
    for (let i = 0; i < 12; i++) await vivre(MINUTE);
    assert.deepEqual(enMarche(), ['ventilateur']);
    assert.deepEqual(await lignes(), []);
});

test('un arrêt demandé à la main mais perdu en route ne fait pas partir la minuterie de la prise', async () => {
    await ventiler();
    await creer({ plug: VENTILATEUR, minutes: 5 });
    assert.equal((await basculer(false)).status, 202);
    // La carte se tait avant d'avoir pris l'ordre, qui expire.
    for (let i = 0; i < 10; i++) await vivre(SECONDE, false);
    await vivre();
    assert.deepEqual([enMarche(), (await lister()).length], [['ventilateur'], 1]);
    await vivre(5 * MINUTE);
    assert.deepEqual(enMarche(), []);
});

test('prise : l’ordre d’arrêt se perd avec la carte, il repart à son retour, sans autre ligne au journal', async () => {
    await ventiler();
    await creer({ plug: VENTILATEUR, minutes: 5 });
    await vivre(5 * MINUTE - 2 * SECONDE);
    // La carte vient de parler ; l'ordre part, elle ne le prend jamais.
    await vivre(2 * SECONDE, false);
    assert.deepEqual(Prise.findAll()[0].wanted, { isActive: false });
    for (let i = 0; i < 60; i++) await vivre(SECONDE, false);
    assert.deepEqual(enMarche(), ['ventilateur']);
    assert.equal((await lister())[0].minutesLeft, 0);
    await vivre();
    assert.deepEqual(enMarche(), []);
    await vivre();
    assert.deepEqual(await lister(), []);
    assert.deepEqual(await lignes(), [['Éteint : Ventilateur', 'Minuterie de 5 min', null]]);
});

test('prise rallumée pendant l’arrêt : elle est à qui l’a demandée', async () => {
    await ventiler();
    await creer({ plug: VENTILATEUR, minutes: 1 });
    await vivre(MINUTE, false);
    await carte.sync();
    Minuterie.run();
    assert.equal((await basculer(true)).status, 202);
    for (let i = 0; i < 10; i++) await vivre();
    assert.deepEqual([enMarche(), await lister()], [['ventilateur'], []]);
});

test('prise, redémarrage : le temps continue, et elle s’arrête même si l’API était arrêtée à l’heure dite', async () => {
    await ventiler();
    await creer({ plug: VENTILATEUR, minutes: 30 });
    await redemarrer();
    assert.deepEqual((await lister()).map(({ plug, minutesLeft }) => [plug, minutesLeft]), [[VENTILATEUR, 30]]);
    mock.timers.tick(38 * MINUTE);
    await redemarrer();
    // La carte ne revient qu'une minute après.
    for (let i = 0; i < 60; i++) await vivre(SECONDE, false);
    assert.equal((await lister()).length, 1);
    await vivre();
    await vivre();
    assert.deepEqual([enMarche(), await lister()], [[], []]);
});

test('prise, carte muette avant de connaître l’heure, et plus de dix minutes : elle tourne encore, et le journal le dit une fois', async () => {
    await ventiler();
    await creer({ plug: VENTILATEUR, minutes: 1 });
    for (let i = 0; i < 12; i++) await vivre(MINUTE, false);
    for (let i = 0; i < 5; i++) await vivre();
    assert.deepEqual([enMarche(), await lister()], [['ventilateur'], []]);
    assert.deepEqual(await lignes(), [['Pas éteint : Ventilateur', 'Minuterie de 1 min', "Carte hors ligne ou serveur arrêté à l'heure dite"]]);
});

test('prise, carte muette plus de dix minutes : la carte l’arrête seule, et le journal dit une fois que l’arrêt n’a pas été vu', async () => {
    await ventiler();
    await creer({ plug: VENTILATEUR, minutes: 1 });
    await vivre();
    for (let i = 0; i < 12; i++) await vivre(MINUTE, false);
    for (let i = 0; i < 5; i++) await vivre();
    assert.deepEqual([enMarche(), await lister()], [[], []]);
    assert.deepEqual(await lignes(), [['Arrêt pas vu : Ventilateur', 'Minuterie de 1 min', "Carte hors ligne : elle a dû couper seule à l'heure"]]);
});

test('prise lancée par une règle : arrêtée à l’heure, la règle ne la relance pas tant que la pièce n’est pas redescendue', async () => {
    let temperature = 28;
    await ventiler({ sensors: [{ id: 'salon', room: 'Salon', read: () => ({ temperature }) }] });
    carte.press('ventilateur');
    await vivre();
    await Air.create({ sensor: { card: 'demo', id: 'salon' }, plug: VENTILATEUR, measure: 'temperature', above: 26 });
    const passerMinutes = async (minutes) => { for (let i = 0; i < 20 * minutes; i++) await vivre(3 * SECONDE); };
    await passerMinutes(2);
    assert.deepEqual(enMarche(), ['ventilateur']);
    await creer({ plug: VENTILATEUR, minutes: 5 });
    await passerMinutes(6);
    assert.deepEqual([enMarche(), await lister()], [[], []]);
    await redemarrer();
    await passerMinutes(10);
    assert.deepEqual(enMarche(), []);
    temperature = 22;
    await passerMinutes(3);
    temperature = 28;
    await passerMinutes(3);
    assert.deepEqual(enMarche(), ['ventilateur']);
});

test('prise, refus : mal formée, inconnue, à l’arrêt, hors ligne, ou deux cibles', async () => {
    await ventiler();
    const refus = async (corps) => {
        const res = await appeler('POST', '/minuteries', { minutes: 5, ...corps });
        return [res.status, (await res.json()).message];
    };
    for (const corps of [{ plug: 'ventilateur' }, { plug: { card: 'demo' } }, { plug: { card: 'demo', id: { $ne: 1 } } }, { plug: VENTILATEUR, room: 'Salon' }, { plug: VENTILATEUR, lamp: PLAFOND }]) {
        assert.equal((await refus(corps))[0], 400, JSON.stringify(corps));
    }
    assert.deepEqual(await refus({ plug: PLAFOND }), [404, 'Prise inconnue']);
    assert.deepEqual(await refus({ plug: { card: 'demo', id: 'deshumidificateur' } }), [409, 'Déjà éteint']);
    mock.timers.tick(MINUTE);
    assert.deepEqual(await refus({ plug: VENTILATEUR }), [409, 'Carte hors ligne']);
    assert.equal(await enBase(), 0);
});

// ---- Allumer une prise pour un temps choisi, en une seule fois.
const POUR = (minutes) => ({ plug: VENTILATEUR, minutes, turnsOn: true });
async function auRepos() {
    await ventiler();
    carte.press('ventilateur');
    await vivre();
    assert.deepEqual(enMarche(), []);
}
// Le réseau de la carte ne marche plus, mais elle vit : elle réessaie, en vain.
async function seule(duree) {
    const { exchange } = carte;
    carte.exchange = async () => { throw new Error('injoignable'); };
    for (let passe = 0; passe < duree; passe += 5 * SECONDE) {
        mock.timers.tick(5 * SECONDE);
        await carte.sync().catch(() => {});
    }
    carte.exchange = exchange;
}

test('allumer une prise pour un temps : elle part aussitôt, puis s’arrête à l’heure, une seule ligne au journal', async () => {
    await auRepos();
    const minuterie = await creer(POUR(30));
    assert.deepEqual(minuterie, { id: minuterie.id, lamp: null, room: null, plug: VENTILATEUR, minutesLeft: 30 });
    for (let i = 0; i < 10; i++) await vivre();
    assert.deepEqual([enMarche(), (await lister()).length], [['ventilateur'], 1]);
    await vivre(29 * MINUTE);
    assert.deepEqual(enMarche(), ['ventilateur']);
    for (let i = 0; i < 55; i++) await vivre();
    assert.deepEqual([enMarche(), await lister()], [[], []]);
    assert.deepEqual(await lignes(), [['Éteint : Ventilateur', 'Minuterie de 30 min', null]]);
    // Déjà en marche : elle continue, et s'arrête à l'heure dite.
    carte.press('ventilateur');
    await vivre();
    await creer(POUR(1));
    for (let i = 0; i < 62; i++) await vivre();
    assert.deepEqual(enMarche(), []);
});

test('allumée pour un temps, la carte prend l’ordre et se tait aussitôt : la minuterie tient, la carte coupe seule à l’heure', async () => {
    await auRepos();
    await creer(POUR(5));
    // Un seul échange : elle a l'ordre et l'heure, et l'API ne sait pas encore qu'elle tourne.
    await carte.sync();
    assert.deepEqual(enMarche(), ['ventilateur']);
    for (let i = 0; i < 20; i++) await vivre(250, false);
    for (let i = 0; i < 20; i++) await vivre(SECONDE, false);
    assert.equal((await lister()).length, 1, 'pas prise pour une prise à l’arrêt');
    await seule(4 * MINUTE);
    assert.deepEqual(enMarche(), ['ventilateur'], 'pas avant l’heure');
    await seule(MINUTE);
    assert.deepEqual(enMarche(), []);
    await vivre();
    await vivre();
    assert.deepEqual(await lister(), []);
    assert.deepEqual(await lignes(), [["À l'arrêt : Ventilateur", 'Minuterie de 5 min, au retour de sa carte', null]]);
});

test('allumée pour un temps, la carte revient avant l’heure : la minuterie continue', async () => {
    await auRepos();
    await creer(POUR(5));
    await carte.sync();
    for (let i = 0; i < 60; i++) await vivre(SECONDE, false);
    await vivre();
    assert.deepEqual([enMarche(), (await lister()).length], [['ventilateur'], 1]);
    for (let i = 0; i < 4 * 60; i++) await vivre();
    assert.deepEqual([enMarche(), await lister()], [[], []]);
});

test('allumer pour un temps, l’ordre se perd : rien ne part au retour de la carte, et la minuterie s’en va', async () => {
    await auRepos();
    await creer(POUR(5));
    for (let i = 0; i < 20; i++) await vivre(SECONDE, false);
    for (let i = 0; i < 5; i++) await vivre();
    assert.deepEqual([enMarche(), await lister(), await lignes()], [[], [], []]);
});

test('allumée pour un temps, l’API s’arrête : la carte coupe à l’heure ; revenue avant, l’API finit elle-même', async () => {
    await auRepos();
    await creer(POUR(5));
    await vivre();
    await redemarrer();
    assert.equal((await lister()).length, 1);
    for (let i = 0; i < 5 * 60; i++) await vivre();
    assert.deepEqual([enMarche(), await lister()], [[], []]);
    await creer(POUR(5));
    await vivre();
    // Arrêtée une heure.
    await seule(60 * MINUTE);
    assert.deepEqual(enMarche(), []);
    // Quelqu'un la rallume avant le retour de l'API : elle reste.
    carte.press('ventilateur');
    await redemarrer();
    for (let i = 0; i < 60; i++) await vivre();
    assert.deepEqual([enMarche(), await lister()], [['ventilateur'], []]);
});

test('minuterie annulée ou changée : la carte l’apprend ; arrêtée au bouton puis rallumée, elle ne la coupe plus', async () => {
    await auRepos();
    const { id } = await creer(POUR(5));
    await vivre();
    assert.equal((await appeler('DELETE', `/minuteries/${id}`)).status, 204);
    await vivre();
    await seule(10 * MINUTE);
    assert.deepEqual(enMarche(), ['ventilateur']);
    await vivre();
    await creer(POUR(5));
    await vivre();
    await creer({ plug: VENTILATEUR, minutes: 20 });
    await vivre();
    await seule(10 * MINUTE);
    assert.deepEqual(enMarche(), ['ventilateur']);
    carte.press('ventilateur');
    carte.press('ventilateur');
    await seule(20 * MINUTE);
    assert.deepEqual(enMarche(), ['ventilateur']);
});

test('allumer pour un temps, refus : une lampe, une pièce, une valeur fausse, une carte hors ligne ; la minuterie d’avant reste', async () => {
    await ventiler();
    const refus = async (corps) => {
        const res = await appeler('POST', '/minuteries', { minutes: 5, ...corps });
        return [res.status, (await res.json()).message];
    };
    for (const corps of [{ lamp: PLAFOND, turnsOn: true }, { room: 'Salon', turnsOn: true }]) assert.deepEqual(await refus(corps), [400, 'turnsOn : seulement pour une prise']);
    assert.equal((await refus({ plug: VENTILATEUR, turnsOn: 'oui' }))[0], 400);
    await creer({ plug: VENTILATEUR, minutes: 60 });
    mock.timers.tick(MINUTE);
    assert.deepEqual(await refus(POUR(5)), [409, 'Carte hors ligne']);
    // La carte se tait pendant l'écriture en base.
    await vivre();
    const { order } = Prise;
    mock.method(Prise, 'order', (...args) => { mock.timers.tick(MINUTE); return order(...args); });
    assert.deepEqual(await refus(POUR(5)), [409, 'Carte hors ligne']);
    Prise.order.mock.restore();
    await Minuterie.flush();
    assert.deepEqual([(await lister()).map(({ minutesLeft }) => minutesLeft), await enBase()], [[58], 1]);
});

test('une minuterie écrite par la version d’avant, sans prise, est relue et suivie', async () => {
    await mongoose.connection.collection('minuteries').insertOne({ lamp: PLAFOND, room: null, minutes: 5, at: new Date(MIDI + 5 * MINUTE) });
    await redemarrer();
    assert.deepEqual((await lister()).map(({ lamp, plug }) => [lamp, plug]), [[PLAFOND, null]]);
    await passer(5 * MINUTE);
    assert.deepEqual(allumees(), ['chevet', 'bande']);
});
