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
const Capteur = require('../src/models/capteur.model');
const Lumos = require('../src/models/lumos.model');
const Journal = require('../src/models/journal.model');
const Pause = require('../src/models/pause.model');
const Regle = require('../src/models/regle.model');
const Robot = require('../src/models/robot.model');
const User = require('../src/models/user.model');
const { SimulatedRobot } = require('../src/robots/simule');
const { SimulatedCard } = require('../scripts/carte-simulee');

const SECONDE = 1000;
const MINUTE = 60 * SECONDE;
const HEURE = 60 * MINUTE;
const JOUR = 24 * HEURE;
// Un jour d'hiver à midi, heure de Paris (UTC+1).
const MIDI = Date.parse('2030-01-15T11:00:00Z');

let mongo, server, url, carte, presence, robot;
User.trust({ x: false, chef: true });

before(async () => {
    mongo = await MongoMemoryServer.create();
    await mongoose.connect(mongo.getUri('test'));
    await Capteur.init();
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
    await Promise.all([Capteur.clear(), Regle.clear(), Absence.clear(), Pause.clear(), Journal.clear()]);
    robot = new SimulatedRobot();
    Robot.use(robot);
    presence = { salon: false, chambre: false };
    carte = nouvelleCarte('demo');
    await passer();
});

const nouvelleCarte = (id) => new SimulatedCard({
    url, key: KEY, id,
    sensors: ['salon', 'chambre'].map((piece) => ({ id: piece, room: piece, read: () => ({ presence: presence[piece] }) })),
});
const connexion = (contenu, secret = SECRET) => ({
    Authorization: `Bearer ${jwt.sign({ id: 'x', isAdmin: false, expiresAt: Date.now() + 365 * JOUR, ...contenu }, secret)}`,
});
const appeler = (method, chemin, corps, headers = connexion()) => fetch(`${url}/api/v1${chemin}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...headers },
    body: corps === undefined ? undefined : JSON.stringify(corps),
});
const lire = async (chemin) => (await appeler('GET', chemin)).json();
const REGLE = {
    sensor: { card: 'demo', id: 'salon' }, lamp: { card: 'demo', id: 'plafond' }, room: null,
    brightness: null, color: null, offAfterMinutes: 5, from: null, to: null, isEnabled: true,
};
// Tout le salon : le plafonnier et la bande LED.
const PIECE = { ...REGLE, lamp: null, room: 'Salon' };
const CHAMBRE = { ...REGLE, sensor: { card: 'demo', id: 'chambre' } };
async function creer(modifs) {
    const res = await appeler('POST', '/regles', { ...REGLE, ...modifs });
    assert.equal(res.status, 201);
    return res.json();
}
const allumees = (c = carte) => c.lamps.filter((l) => l.isActive).map((l) => l.id);
// Avance l'heure puis laisse la carte échanger : annoncer, recevoir l'ordre, le confirmer.
async function passer(duree = 0) {
    mock.timers.tick(duree);
    for (let i = 0; i < 3; i++) await carte.sync();
}
async function occuper(piece, quelquUn) {
    presence[piece] = quelquUn;
    await passer(SECONDE);
}
const partir = async (corps) => {
    const res = await appeler('PUT', '/absence', { isActive: true, ...corps });
    assert.equal(res.status, 200);
    return res.json();
};

test('règles : créer, lister, remplacer, supprimer ; gardées après un redémarrage', async () => {
    const regle = await creer();
    assert.deepEqual(regle, { id: regle.id, ...REGLE });
    const autre = await creer({ lamp: { card: 'demo', id: 'bande' }, offAfterMinutes: null, from: '18:00', to: '08:00' });
    await Regle.load();
    assert.deepEqual((await lire('/regles')).regles, [regle, autre]);

    const res = await appeler('PUT', `/regles/${regle.id}`, { ...REGLE, isEnabled: false });
    assert.deepEqual(await res.json(), { ...regle, isEnabled: false });
    assert.equal((await appeler('DELETE', `/regles/${autre.id}`)).status, 204);
    const avant = await lire('/regles');
    assert.deepEqual(avant.regles, [{ ...regle, isEnabled: false }]);
    await Regle.load();
    assert.deepEqual(await lire('/regles'), avant);
});

test('règle mal formée 400, inconnue 404, trop nombreuses 409', async () => {
    const regle = await creer();
    const mauvais = [
        undefined, [], {}, { ...REGLE, sensor: null }, { ...REGLE, lamp: { card: '../x', id: 'a' } }, { ...REGLE, lamp: { card: 'demo' } },
        ...[0, 241, 1.5, '5'].map((offAfterMinutes) => ({ ...REGLE, offAfterMinutes })),
        ...[['18:00', null], [null, '08:00'], ['24:00', '08:00'], ['8:00', '09:00'], ['18:00', '18:00'], [18, 20], [{ $gt: '' }, '08:00'], ['sunset', null], ['sunset', 'sunset'], ['sunset+0', '08:00'], ['noon', '08:00']]
            .map(([from, to]) => ({ ...REGLE, from, to })),
        { ...REGLE, isEnabled: 'oui' },
        ...[0, 101, 1.5, '20', { $gt: 0 }].map((brightness) => ({ ...REGLE, brightness })),
        ...['', 'rouge', '#FF0000', '#f00', 3, { $gt: '' }].map((color) => ({ ...REGLE, color })),
        { ...REGLE, room: 'Salon' }, { ...REGLE, lamp: null }, ...['', ' ', 'x'.repeat(41), 3, { $gt: '' }].map((room) => ({ ...PIECE, room })),
    ];
    for (const corps of mauvais) {
        assert.equal((await appeler('POST', '/regles', corps)).status, 400, JSON.stringify(corps));
        assert.equal((await appeler('PUT', `/regles/${regle.id}`, corps)).status, 400, JSON.stringify(corps));
    }
    for (const id of ['0123456789abcdef01234567', 'x']) {
        assert.equal((await appeler('PUT', `/regles/${id}`, REGLE)).status, 404);
        assert.equal((await appeler('DELETE', `/regles/${id}`)).status, 404);
    }
    assert.deepEqual((await lire('/regles')).regles, [regle]);
    for (let i = 1; i < 50; i++) await creer();
    assert.equal((await appeler('POST', '/regles', REGLE)).status, 409);
});

test('quelqu’un entre : la lampe s’allume ; elle s’éteint une fois la pièce vide depuis 5 minutes', async () => {
    await creer();
    await occuper('salon', true);
    assert.deepEqual(allumees(), ['plafond']);
    for (let i = 0; i < 20; i++) await passer(MINUTE);
    assert.deepEqual(allumees(), ['plafond'], 'toujours là');
    await occuper('salon', false);
    await passer(4 * MINUTE + 50 * SECONDE);
    assert.deepEqual(allumees(), ['plafond']);
    await passer(10 * SECONDE);
    assert.deepEqual(allumees(), []);
});

test('une arrivée fait revenir la carte tout de suite chercher son ordre', async () => {
    await creer();
    assert.equal(await carte.sync(), 1000);
    presence.salon = true;
    assert.equal(await carte.sync(), 0);
    await carte.sync();
    assert.deepEqual(allumees(), ['plafond']);
    assert.equal(await carte.sync(), 1000);
});

test('revenir avant la fin du délai le remet à zéro', async () => {
    await creer();
    await occuper('salon', true);
    await occuper('salon', false);
    for (let i = 0; i < 4; i++) await passer(MINUTE);
    await occuper('salon', true);
    await occuper('salon', false);
    for (let i = 0; i < 4; i++) await passer(MINUTE);
    assert.deepEqual(allumees(), ['plafond']);
    await passer(MINUTE);
    assert.deepEqual(allumees(), []);
});

test('sans délai, la lampe reste allumée ; règle désactivée ou autre pièce : rien', async () => {
    await creer({ offAfterMinutes: null });
    await creer({ lamp: { card: 'demo', id: 'chevet' }, isEnabled: false });
    await creer({ ...CHAMBRE, lamp: { card: 'demo', id: 'bande' } });
    await occuper('salon', true);
    await occuper('salon', false);
    for (let i = 0; i < 10; i++) await passer(HEURE);
    assert.deepEqual(allumees(), ['plafond']);
});

test('la main garde le dernier mot : lampe allumée à la main jamais éteinte, lampe éteinte à la main pas rallumée', async () => {
    await creer();
    carte.press('plafond');
    await passer();
    await occuper('salon', true);
    await occuper('salon', false);
    for (let i = 0; i < 10; i++) await passer(MINUTE);
    assert.deepEqual(allumees(), ['plafond'], 'allumée avant d’entrer');

    carte.press('plafond');
    await passer();
    await occuper('salon', true);
    assert.deepEqual(allumees(), ['plafond']);
    carte.press('plafond');
    for (let i = 0; i < 3; i++) await passer(MINUTE);
    assert.deepEqual(allumees(), [], 'éteinte à l’interrupteur, avec quelqu’un dans la pièce');
    carte.press('plafond');
    await occuper('salon', false);
    for (let i = 0; i < 10; i++) await passer(MINUTE);
    assert.deepEqual(allumees(), ['plafond'], 'rallumée à la main : elle n’est plus à la règle');
});

// Le capteur perd quelqu'un d'immobile, puis le revoit.
async function perdre(piece, duree) {
    await occuper(piece, false);
    await passer(duree);
    await occuper(piece, true);
}

test('éteinte à l’interrupteur : elle ne se rallume pas tant que la pièce n’est pas restée vide', async () => {
    await creer();
    await occuper('salon', true);
    carte.press('plafond');
    await passer();
    for (const duree of [0, 2 * MINUTE, 4 * MINUTE, 4 * MINUTE]) {
        await perdre('salon', duree);
        assert.deepEqual(allumees(), [], `${duree / MINUTE} min sans être vu`);
    }
    await perdre('salon', 5 * MINUTE);
    assert.deepEqual(allumees(), ['plafond'], 'pièce restée vide');
    await occuper('salon', false);
    await passer(5 * MINUTE);
    assert.deepEqual(allumees(), [], 'elle est de nouveau à la règle');
    await perdre('salon', 0);
    assert.deepEqual(allumees(), ['plafond'], 'éteinte par la règle : elle se rallume aussitôt');
});

test('éteinte depuis la page ou par une ambiance : pareil ; les autres lampes de la pièce suivent la règle', async () => {
    await creer(PIECE);
    await occuper('salon', true);
    assert.equal((await appeler('PUT', '/lumos/demo/plafond', { isActive: false })).status, 202);
    await passer();
    await perdre('salon', MINUTE);
    assert.deepEqual(allumees(), ['bande']);

    // Rallumée puis reprise par la main : oubliée une fois rallumée, retenue une fois éteinte.
    carte.press('plafond');
    await passer();
    const ambiance = await (await appeler('POST', '/ambiances', {
        name: 'Film', lamps: [{ card: 'demo', id: 'plafond', isActive: false }, { card: 'demo', id: 'bande', isActive: true }],
    })).json();
    assert.equal((await appeler('POST', `/ambiances/${ambiance.id}/launch`)).status, 202);
    await passer();
    await perdre('salon', MINUTE);
    assert.deepEqual(allumees(), ['bande']);
    await perdre('salon', 5 * MINUTE);
    assert.deepEqual(allumees(), ['plafond', 'bande']);
});

test('éteinte à la main, règle qui n’éteint jamais : la pièce compte comme vide après 5 minutes', async () => {
    await creer({ offAfterMinutes: null });
    await occuper('salon', true);
    carte.press('plafond');
    await passer();
    await perdre('salon', 4 * MINUTE);
    assert.deepEqual(allumees(), []);
    await perdre('salon', 5 * MINUTE);
    assert.deepEqual(allumees(), ['plafond']);
});

test('éteinte à la main dans une pièce : entrer dans l’autre, vide jusque-là, l’allume', async () => {
    await creer();
    await creer(CHAMBRE);
    await passer(5 * MINUTE);
    await occuper('salon', true);
    carte.press('plafond');
    await passer();
    await perdre('salon', MINUTE);
    assert.deepEqual(allumees(), []);
    await occuper('chambre', true);
    assert.deepEqual(allumees(), ['plafond']);
});

test('un ordre d’allumer que la carte n’a pas suivi ne passe pas pour une lampe éteinte à la main', async () => {
    await creer();
    presence.salon = true;
    await carte.sync();
    // L'ordre attendait : oublié après 5 secondes, avant que la carte ne revienne.
    mock.timers.tick(10 * SECONDE);
    await passer();
    assert.deepEqual(allumees(), []);
    await perdre('salon', 0);
    assert.deepEqual(allumees(), ['plafond']);
});

test('une absence fait oublier les lampes éteintes à la main', async () => {
    await creer();
    await occuper('salon', true);
    carte.press('plafond');
    await passer();
    await partir();
    await passer();
    await appeler('PUT', '/absence', { isActive: false });
    await passer();
    await perdre('salon', 0);
    assert.deepEqual(allumees(), ['plafond']);
});

test('deux pièces pour une lampe : elle attend que les deux soient vides', async () => {
    await creer();
    await creer({ ...CHAMBRE, offAfterMinutes: 1 });
    await occuper('salon', true);
    await occuper('chambre', true);
    await occuper('salon', false);
    for (let i = 0; i < 10; i++) await passer(MINUTE);
    assert.deepEqual(allumees(), ['plafond']);
    await occuper('chambre', false);
    await passer(MINUTE);
    assert.deepEqual(allumees(), []);
});

test('les heures d’une règle suivent la maison, et passent minuit', async () => {
    await creer({ from: '18:00', to: '08:00' });
    // Heure de Paris → s'allume ou non. En été, Paris est à UTC+2.
    for (const [date, attendu] of [
        ['2030-01-15T16:59:00Z', []], ['2030-01-15T17:00:00Z', ['plafond']], ['2030-01-16T02:00:00Z', ['plafond']],
        ['2030-01-16T07:00:00Z', []], ['2030-07-15T16:00:00Z', ['plafond']], ['2030-07-16T06:00:00Z', []],
    ]) {
        mock.timers.setTime(Date.parse(date));
        await passer();
        await occuper('salon', true);
        assert.deepEqual(allumees(), attendu, date);
        await occuper('salon', false);
        await passer(5 * MINUTE);
        assert.deepEqual(allumees(), [], date);
    }
});

test('dans le doute, ne pas allumer : quelqu’un déjà là au démarrage, ou capteur muet entre-temps', async () => {
    await creer();
    mock.timers.tick(HEURE);
    await occuper('salon', true);
    assert.deepEqual(allumees(), [], 'carte muette depuis une heure');
    await occuper('salon', false);
    await occuper('salon', null);
    await occuper('salon', true);
    assert.deepEqual(allumees(), ['plafond'], 'une mesure ratée ne cache pas une arrivée');
});

test('capteur sur une carte, lampe sur une autre ; carte de la lampe hors ligne : rien, même à son retour', async () => {
    const garage = new SimulatedCard({ url, key: KEY, id: 'garage', sensors: [] });
    await garage.sync();
    await creer({ lamp: { card: 'garage', id: 'plafond' } });
    await occuper('salon', true);
    await garage.sync();
    await garage.sync();
    assert.deepEqual(allumees(garage), ['plafond']);
    garage.press('plafond');
    await garage.sync();
    await occuper('salon', false);
    await passer(5 * MINUTE);
    await occuper('salon', true);
    await garage.sync();
    await garage.sync();
    assert.deepEqual(allumees(garage), []);
});

test('supprimer une règle laisse sa lampe comme elle est', async () => {
    const { id } = await creer();
    await occuper('salon', true);
    await appeler('DELETE', `/regles/${id}`);
    await occuper('salon', false);
    for (let i = 0; i < 10; i++) await passer(MINUTE);
    assert.deepEqual(allumees(), ['plafond']);
});

test('toute une pièce : tout s’allume en entrant ; en partant, seulement ce que la règle a allumé s’éteint', async () => {
    const { lamp, ...sansLampe } = PIECE;
    const regle = await (await appeler('POST', '/regles', { ...sansLampe, room: ' salon ' })).json();
    assert.deepEqual(regle, { id: regle.id, ...PIECE, room: 'salon' }, 'une pièce se reconnaît sans ses majuscules');
    await Regle.load();
    await passer();
    assert.deepEqual((await lire('/regles')).regles, [regle]);

    await occuper('salon', true);
    assert.deepEqual(allumees(), ['plafond', 'bande'], 'pas la lampe de la chambre');
    await occuper('salon', false);
    await passer(5 * MINUTE);
    assert.deepEqual(allumees(), []);

    carte.press('bande');
    carte.press('chevet');
    await passer();
    await occuper('salon', true);
    assert.deepEqual(allumees(), ['plafond', 'chevet', 'bande']);
    await occuper('salon', false);
    await passer(5 * MINUTE);
    assert.deepEqual(allumees(), ['chevet', 'bande'], 'allumées à la main avant d’entrer');
});

test('toute une pièce : une lampe éteinte puis rallumée à la main n’est plus à la règle, les autres si', async () => {
    await creer(PIECE);
    await occuper('salon', true);
    for (let i = 0; i < 2; i++) {
        carte.press('bande');
        await passer();
    }
    await occuper('salon', false);
    await passer(5 * MINUTE);
    assert.deepEqual(allumees(), ['bande']);
});

test('toute une pièce, sur deux cartes : celle hors ligne n’empêche pas l’autre, et ne s’allume pas à son retour', async () => {
    const lampe = { id: 'applique', name: 'Applique', room: 'SALON', isActive: false };
    const garage = new SimulatedCard({ url, key: KEY, id: 'garage', sensors: [], lamps: [lampe] });
    await garage.sync();
    await creer(PIECE);
    await occuper('salon', true);
    for (let i = 0; i < 2; i++) await garage.sync();
    assert.deepEqual([allumees(), allumees(garage)], [['plafond', 'bande'], ['applique']]);
    await occuper('salon', false);
    await garage.sync();
    await passer(5 * MINUTE);
    assert.deepEqual([allumees(), allumees(garage)], [[], ['applique']], 'carte muette au moment d’éteindre');
    for (let i = 0; i < 2; i++) await garage.sync();
    await passer();
    for (let i = 0; i < 2; i++) await garage.sync();
    assert.deepEqual(allumees(garage), [], 'éteinte à son retour');

    await passer(MINUTE);
    await occuper('salon', true);
    for (let i = 0; i < 2; i++) await garage.sync();
    assert.deepEqual([allumees(), allumees(garage)], [['plafond', 'bande'], []]);
});

test('une lampe servie par la règle d’une pièce et par la sienne attend que les deux pièces soient vides', async () => {
    await creer(PIECE);
    await creer({ ...CHAMBRE, offAfterMinutes: 1 });
    await occuper('salon', true);
    await occuper('chambre', true);
    await occuper('salon', false);
    for (let i = 0; i < 5; i++) await passer(MINUTE);
    assert.deepEqual(allumees(), ['plafond']);
    await occuper('chambre', false);
    await passer(MINUTE);
    assert.deepEqual(allumees(), []);
});

// L'intensité et la couleur de la bande : 60 % et #ffb066 au départ.
const bande = () => {
    const { isActive, brightness, color } = carte.lamps.find(({ id }) => id === 'bande');
    return [isActive, brightness, color];
};
const NORMAL = [60, '#ffb066'];
const BANDE = { ...REGLE, lamp: { card: 'demo', id: 'bande' } };
const DOUCE = { brightness: 10, color: '#ff8a3d' };
// Le salon se vide, la règle éteint, puis les réglages sont rendus.
async function vider() {
    await occuper('salon', false);
    await passer(5 * MINUTE);
    await passer();
}

test('lumière douce : la règle donne son intensité et sa couleur, puis la lampe éteinte retrouve les siennes', async () => {
    const regle = await creer({ ...BANDE, ...DOUCE });
    assert.deepEqual(regle, { id: regle.id, ...BANDE, ...DOUCE });
    await Regle.load();
    await passer();
    assert.deepEqual((await lire('/regles')).regles, [regle]);
    for (let i = 0; i < 2; i++) {
        await occuper('salon', true);
        assert.deepEqual(bande(), [true, 10, '#ff8a3d']);
        await vider();
        assert.deepEqual(bande(), [false, ...NORMAL]);
    }
    // Éteinte à l'interrupteur : pareil.
    await occuper('salon', true);
    carte.press('bande');
    await passer();
    await passer();
    assert.deepEqual(bande(), [false, ...NORMAL]);
});

test('lumière douce : les réglages ne sont rendus qu’une fois la lampe éteinte, pas avec l’ordre d’éteindre', async () => {
    await creer({ ...BANDE, ...DOUCE });
    await occuper('salon', true);
    await occuper('salon', false);
    mock.timers.tick(5 * MINUTE);
    const vus = [];
    for (let i = 0; i < 6; i++) {
        await carte.sync();
        vus.push(bande());
    }
    assert.ok(vus.some(([isActive, brightness]) => !isActive && brightness === 10));
    assert.ok(vus.every(([isActive, brightness]) => !isActive || brightness === 10));
    assert.deepEqual(vus.at(-1), [false, ...NORMAL]);
});

test('lumière douce : un seul des deux réglages laisse l’autre, et ce que quelqu’un change ensuite est gardé', async () => {
    await creer({ ...BANDE, brightness: 10 });
    await occuper('salon', true);
    assert.deepEqual(bande(), [true, 10, '#ffb066']);
    assert.equal((await appeler('PUT', '/lumos/demo/bande', { brightness: 35, color: '#0040ff' })).status, 202);
    await passer();
    await vider();
    assert.deepEqual(bande(), [false, 35, '#0040ff']);
});

test('lumière douce : une lampe déjà allumée garde ses réglages', async () => {
    await creer({ ...BANDE, ...DOUCE });
    carte.press('bande');
    await passer();
    await occuper('salon', true);
    assert.deepEqual(bande(), [true, ...NORMAL]);
});

test('lumière douce dans toute une pièce : chaque lampe prend les réglages qu’elle a', async () => {
    await creer({ ...PIECE, ...DOUCE });
    await occuper('salon', true);
    assert.deepEqual(allumees(), ['plafond', 'bande']);
    assert.deepEqual(bande(), [true, 10, '#ff8a3d']);
    const plafond = carte.lamps.find(({ id }) => id === 'plafond');
    assert.ok(!('brightness' in plafond) && !('color' in plafond));
    await vider();
    assert.deepEqual(allumees(), []);
});

// L'API s'arrête puis revient : il ne lui reste que la base. `duree` : le temps d'arrêt.
async function redemarrer(duree = SECONDE) {
    await Regle.flush();
    Lumos.clear();
    mock.timers.tick(duree);
    await Promise.all([Regle.load(), Pause.load()]);
}

test('redémarrage : la lampe allumée par une règle s’éteint quand la pièce se vide, celle allumée à la main reste', async () => {
    await creer(PIECE);
    carte.press('bande');
    await passer();
    await occuper('salon', true);
    await redemarrer();
    await passer();
    assert.deepEqual(allumees(), ['plafond', 'bande'], 'quelqu’un est encore là');
    await occuper('salon', false);
    await passer(4 * MINUTE);
    assert.deepEqual(allumees(), ['plafond', 'bande']);
    await passer(MINUTE);
    assert.deepEqual(allumees(), ['bande']);
    // C'est la règle qui l'a éteinte : revenir la rallume.
    await redemarrer();
    await passer();
    await perdre('salon', 0);
    assert.deepEqual(allumees(), ['plafond', 'bande']);
});

test('redémarrage : une pièce déjà vide garde son compte de minutes', async () => {
    await creer();
    await occuper('salon', true);
    await occuper('salon', false);
    await passer(3 * MINUTE);
    await redemarrer();
    await passer(MINUTE);
    assert.deepEqual(allumees(), ['plafond']);
    await passer(MINUTE);
    assert.deepEqual(allumees(), []);
});

test('redémarrage : la lampe éteinte à la main ne se rallume qu’une fois la pièce restée vide', async () => {
    await creer();
    await occuper('salon', true);
    carte.press('plafond');
    await passer();
    await redemarrer();
    await passer();
    await perdre('salon', MINUTE);
    assert.deepEqual(allumees(), []);
    // Vide 3 minutes avant le redémarrage et 2 après.
    await occuper('salon', false);
    await passer(3 * MINUTE);
    await redemarrer();
    await passer(2 * MINUTE);
    await occuper('salon', true);
    assert.deepEqual(allumees(), ['plafond']);
});

test('redémarrage : la lampe éteinte retrouve l’intensité et la couleur d’avant la règle', async () => {
    await creer({ ...BANDE, ...DOUCE });
    await occuper('salon', true);
    await redemarrer();
    await passer();
    assert.deepEqual(bande(), [true, 10, '#ff8a3d']);
    await vider();
    assert.deepEqual(bande(), [false, ...NORMAL]);
});

test('redémarrage : revoir quelqu’un n’est pas une arrivée, et une carte revenue éteinte n’est pas un geste', async () => {
    await creer();
    await redemarrer();
    presence.salon = true;
    await passer();
    assert.deepEqual(allumees(), [], 'entré pendant l’arrêt, ou déjà là : dans le doute, ne pas allumer');
    await perdre('salon', 0);
    assert.deepEqual(allumees(), ['plafond']);

    await Regle.flush();
    carte = nouvelleCarte('demo');
    await redemarrer();
    await passer();
    assert.deepEqual(allumees(), []);
    await perdre('salon', 0);
    assert.deepEqual(allumees(), ['plafond']);
});

test('redémarrage : la carte de la lampe revient avant celle du capteur, rien ne s’éteint sous les yeux de quelqu’un', async () => {
    const garage = new SimulatedCard({ url, key: KEY, id: 'garage', sensors: [] });
    const echanger = async (duree) => {
        await passer(duree);
        for (let i = 0; i < 3; i++) await garage.sync();
    };
    await garage.sync();
    await creer({ lamp: { card: 'garage', id: 'plafond' } });
    await occuper('salon', true);
    await echanger();
    assert.deepEqual(allumees(garage), ['plafond']);
    presence.salon = false;
    await echanger(4 * MINUTE);
    // Pendant l'arrêt, les 5 minutes passent et quelqu'un entre.
    presence.salon = true;
    await redemarrer(2 * MINUTE);
    for (let i = 0; i < 3; i++) await garage.sync();
    assert.deepEqual(allumees(garage), ['plafond']);
    await echanger(10 * MINUTE);
    assert.deepEqual(allumees(garage), ['plafond']);

    // Un capteur qui ne revient jamais ne la laisse pas allumée pour toujours.
    await redemarrer();
    for (let i = 0; i < 3; i++) await garage.sync();
    assert.deepEqual(allumees(garage), ['plafond']);
    mock.timers.tick(5 * MINUTE);
    for (let i = 0; i < 3; i++) await garage.sync();
    assert.deepEqual(allumees(garage), []);
});

test('redémarrage après une absence : les règles ne reprennent pas les lampes d’avant le départ', async () => {
    await creer();
    await occuper('salon', true);
    await partir({ simulates: false, cleans: false });
    await passer();
    assert.deepEqual(allumees(), []);
    await redemarrer();
    assert.equal((await appeler('PUT', '/absence', { isActive: false })).status, 200);
    presence.salon = false;
    carte.press('plafond');
    await passer();
    await passer(10 * MINUTE);
    assert.deepEqual(allumees(), ['plafond']);
});

test('ce que les règles retiennent n’est écrit que s’il change, et attend une base qui refuse', async (t) => {
    await creer();
    await occuper('salon', true);
    await Regle.flush();
    const memoires = mongoose.model('memoires');
    const ecrire = memoires.replaceOne;
    let essais = 0, enPanne = false;
    t.mock.method(memoires, 'replaceOne', (...args) => {
        essais++;
        if (enPanne) throw new Error('panne');
        return ecrire.apply(memoires, args);
    });
    const erreurs = t.mock.method(console, 'error', () => {});
    for (let i = 0; i < 10; i++) await passer(SECONDE);
    await Regle.flush();
    assert.equal(essais, 0);

    enPanne = true;
    carte.press('plafond');
    await passer();
    await passer(SECONDE);
    await Regle.flush();
    assert.ok(essais > 1);
    assert.equal(erreurs.mock.callCount(), 1);
    enPanne = false;
    await redemarrer();
    await passer();
    await perdre('salon', MINUTE);
    assert.deepEqual(allumees(), []);
});

test('deux règles pour la même lampe : celle qui a des heures d’abord, puis celle de la lampe, puis celle de la pièce', async () => {
    await creer({ ...PIECE, brightness: 80 });
    await creer({ ...BANDE, brightness: 50 });
    await creer({ ...PIECE, brightness: 10, from: '22:00', to: '07:00' });
    for (const [date, attendu] of [['2030-01-15T12:00:00Z', 50], ['2030-01-15T22:00:00Z', 10], ['2030-01-16T12:00:00Z', 50]]) {
        mock.timers.setTime(Date.parse(date));
        await passer();
        await occuper('salon', true);
        assert.deepEqual(bande(), [true, attendu, '#ffb066'], date);
        await vider();
        assert.deepEqual(bande(), [false, ...NORMAL], date);
    }
});

test('lumière douce : réglages rendus au retour d’une carte muette, et après une absence', async () => {
    await creer({ ...BANDE, ...DOUCE });
    await occuper('salon', true);
    // L'ordre de rendre est donné mais oublié : la carte ne vient plus.
    carte.press('bande');
    await carte.sync();
    mock.timers.tick(MINUTE);
    await passer();
    assert.deepEqual(bande(), [false, ...NORMAL]);

    await occuper('salon', false);
    await passer(5 * MINUTE);
    await occuper('salon', true);
    assert.deepEqual(bande(), [true, 10, '#ff8a3d']);
    await partir({ simulates: false });
    await passer();
    assert.equal(bande()[0], false);
    await appeler('PUT', '/absence', { isActive: false });
    await passer();
    assert.deepEqual(bande(), [false, ...NORMAL]);
});

test('revenue avant que ses réglages soient rendus : « avant » reste celui de départ', async () => {
    await creer({ ...BANDE, ...DOUCE });
    await occuper('salon', true);
    await occuper('salon', false);
    mock.timers.tick(5 * MINUTE);
    // Éteinte, mais encore à 10 % au moment où quelqu'un revient.
    await carte.sync();
    await carte.sync();
    assert.deepEqual(bande(), [false, 10, '#ff8a3d']);
    presence.salon = true;
    await passer();
    assert.deepEqual(bande(), [true, 10, '#ff8a3d']);
    await vider();
    assert.deepEqual(bande(), [false, ...NORMAL]);
});

test('une règle enregistrée avant les pièces marche encore', async () => {
    const { room, brightness, color, ...ancienne } = REGLE;
    await mongoose.connection.collection('regles').insertOne({ ...ancienne });
    await Regle.load();
    await passer();
    const [{ id, ...regle }] = (await lire('/regles')).regles;
    assert.deepEqual(regle, REGLE);
    await occuper('salon', true);
    assert.deepEqual(allumees(), ['plafond']);
});

test('absence : tout s’éteint, les règles se taisent, elles reprennent au retour', async () => {
    assert.deepEqual(await lire('/absence'), {
        isActive: false, simulates: true, cleans: true, since: null, backAt: null, stillOn: [], robotProblem: null, doorProblem: null,
    });
    await creer();
    await occuper('salon', true);
    carte.press('bande');
    await passer();
    const depart = await partir();
    assert.deepEqual([depart.isActive, depart.since], [true, new Date(Date.now()).toISOString()]);
    assert.deepEqual(depart.stillOn.map((l) => l.name), ['Plafonnier', 'Bande LED']);
    await passer();
    assert.deepEqual(allumees(), []);
    assert.deepEqual((await lire('/absence')).stillOn, []);

    await occuper('salon', false);
    await occuper('salon', true);
    assert.deepEqual(allumees(), [], 'présence pendant l’absence');

    await appeler('PUT', '/absence', { isActive: false });
    await passer();
    assert.deepEqual(allumees(), []);
    await occuper('salon', false);
    await occuper('salon', true);
    assert.deepEqual(allumees(), ['plafond']);
});

test('absence : une lampe injoignable est nommée, puis éteinte au retour de sa carte', async () => {
    const garage = new SimulatedCard({ url, key: KEY, id: 'garage', sensors: [] });
    garage.press('chevet');
    await garage.sync();
    await passer(MINUTE);
    await partir();
    await passer(HEURE);
    assert.deepEqual((await lire('/absence')).stillOn, [{ card: 'garage', id: 'chevet', name: 'Lampe de chevet' }]);
    for (let i = 0; i < 3; i++) await garage.sync();
    assert.deepEqual(allumees(garage), []);
    assert.deepEqual((await lire('/absence')).stillOn, []);
});

test('absence : un visiteur peut allumer, la lampe ne lui est pas reprise', async () => {
    await partir({ simulates: false });
    await passer();
    carte.press('chevet');
    for (let i = 0; i < 5; i++) await passer(HEURE);
    assert.deepEqual(allumees(), ['chevet']);
});

test('présence simulée : le soir, une lampe à la fois, dans plusieurs pièces ; la nuit et le jour, aucune', async () => {
    await partir();
    const vues = new Set();
    const debuts = new Set();
    for (let jour = 0; jour < 4; jour++) {
        let debut = null;
        for (let minute = 0; minute < 24 * 60; minute += 10) {
            mock.timers.setTime(MIDI + jour * JOUR + minute * MINUTE);
            await passer();
            const paris = (12 * 60 + minute) % (24 * 60);
            const ids = allumees();
            assert.ok(ids.length <= 1, ids.join());
            if (paris >= 18 * 60 + 45 && paris < 22 * 60 + 30) assert.equal(ids.length, 1, `allumée à ${paris / 60} h`);
            if (paris < 18 * 60 || paris >= 23 * 60 + 15) assert.equal(ids.length, 0, `éteinte à ${paris / 60} h`);
            if (ids.length > 0) debut ??= paris;
            ids.forEach((id) => vues.add(id));
        }
        debuts.add(debut);
    }
    assert.ok(vues.size > 1, [...vues].join());
    assert.equal(debuts.has(null), false);
});

test('partir en pleine soirée : tout reste éteint 15 minutes avant la simulation ; la couper éteint', async () => {
    mock.timers.setTime(Date.parse('2030-01-15T19:00:00Z'));
    await passer();
    const { since } = await partir();
    for (let i = 0; i < 14; i++) {
        await passer(MINUTE);
        assert.deepEqual(allumees(), []);
    }
    await passer(MINUTE);
    assert.equal(allumees().length, 1);
    const sans = await partir({ simulates: false });
    assert.deepEqual([sans.simulates, sans.since], [false, since], 'la même absence continue');
    await passer();
    assert.deepEqual(allumees(), []);
});

test('absence : un redémarrage ne reprend pas non plus la lampe du visiteur', async () => {
    await partir({ simulates: false });
    await passer();
    carte.press('chevet');
    await passer(MINUTE);
    await Absence.flush();
    Lumos.clear();
    await Absence.load();
    for (let i = 0; i < 5; i++) await passer(HEURE);
    assert.deepEqual(allumees(), ['chevet']);
    // Revenir puis repartir : une autre absence, tout s'éteint.
    await appeler('PUT', '/absence', { isActive: false });
    await partir({ simulates: false });
    await passer();
    assert.deepEqual(allumees(), []);
});

// Part l'après-midi et rend la lampe que la présence simulée a allumée le soir.
async function soireeSimulee() {
    await partir();
    mock.timers.setTime(Date.parse('2030-01-15T19:00:00Z'));
    await passer();
    const [lampe, ...autres] = allumees();
    assert.deepEqual([typeof lampe, autres], ['string', []]);
    return lampe;
}

test('retour en pleine soirée simulée : la lampe d’une pièce sans règle s’éteint', async () => {
    await soireeSimulee();
    await appeler('PUT', '/absence', { isActive: false });
    await passer();
    assert.deepEqual(allumees(), []);
});

test('retour en pleine soirée simulée : la lampe d’une règle attend que la pièce soit vide', async () => {
    presence.salon = true;
    for (const id of ['plafond', 'bande', 'chevet']) await creer({ lamp: { card: 'demo', id } });
    const lampe = await soireeSimulee();
    await appeler('PUT', '/absence', { isActive: false });
    for (let i = 0; i < 10; i++) await passer(MINUTE);
    assert.deepEqual(allumees(), [lampe], 'quelqu’un est dessous');
    await occuper('salon', false);
    for (let i = 0; i < 5; i++) await passer(MINUTE);
    assert.deepEqual(allumees(), []);
});

// La carte se tait `duree`, pendant que l'API continue ; puis elle reparle.
function seTaire(duree) {
    mock.timers.tick(duree);
    Absence.handBack();
}
async function reparler() {
    for (let i = 0; i < 3; i++) {
        await carte.sync();
        Absence.handBack();
    }
}
const revenir = async () => assert.equal((await appeler('PUT', '/absence', { isActive: false })).status, 200);
// L'API s'arrête puis revient, sans aucune carte annoncée.
async function relancer() {
    await Promise.all([Absence.flush(), Regle.flush()]);
    Lumos.clear();
    await Promise.all([Absence.load(), Regle.load()]);
}
const lignesDeRetour = async () => {
    await Journal.flush();
    return (await lire('/journal')).events.filter(({ how }) => how?.includes('présence simulée'));
};

test('retour, carte muette : la lampe simulée s’éteint quand la carte reparle, et le journal le dit une fois', async () => {
    const lampe = await soireeSimulee();
    mock.timers.tick(MINUTE);
    await revenir();
    seTaire(3 * HEURE);
    assert.deepEqual(allumees(), [lampe]);
    await reparler();
    assert.deepEqual(allumees(), []);
    const nom = carte.lamps.find(({ id }) => id === lampe).name;
    assert.deepEqual((await lignesDeRetour()).map(({ text }) => text), [`Éteint : ${nom}`]);
    // Suivie jusque-là seulement : rallumée ensuite, elle est à quelqu'un.
    carte.press(lampe);
    await reparler();
    assert.deepEqual(allumees(), [lampe]);
});

test('retour, carte qui vient de se taire : encore dite en ligne, l’ordre se perd, il repart à son retour', async () => {
    const lampe = await soireeSimulee();
    mock.timers.tick(2 * SECONDE);
    await revenir();
    seTaire(SECONDE);
    seTaire(20 * MINUTE);
    assert.deepEqual(allumees(), [lampe]);
    await reparler();
    assert.deepEqual(allumees(), []);
});

test('retour juste après un redémarrage de l’API, ou suivi d’un autre : la lampe simulée s’éteint quand même', async () => {
    for (const quand of ['avant', 'après', 'les deux']) {
        await Absence.clear();
        mock.timers.setTime(MIDI);
        await passer();
        await soireeSimulee();
        if (quand !== 'après') await relancer();
        await revenir();
        if (quand !== 'avant') await relancer();
        seTaire(HEURE);
        await reparler();
        assert.deepEqual(allumees(), [], quand);
        assert.equal((await lignesDeRetour()).length, 1, quand);
        await Journal.clear();
    }
    // Un redémarrage plus court que l'absence de nouvelles de la carte : le journal le dit aussi.
    await Absence.clear();
    mock.timers.setTime(MIDI);
    await passer();
    await soireeSimulee();
    mock.timers.tick(MINUTE);
    await revenir();
    await relancer();
    await reparler();
    assert.deepEqual(allumees(), []);
    assert.equal((await lignesDeRetour()).length, 1);
});

test('retour, ordre d’allumer parti mais jamais confirmé : la lampe est éteinte aussi, redémarrage compris', async () => {
    await partir();
    await passer();
    mock.timers.setTime(Date.parse('2030-01-15T19:00:00Z'));
    // Deux échanges : le premier fait naître l'ordre, le second le donne à la carte, qui ne pourra plus le confirmer.
    await carte.sync();
    await carte.sync();
    assert.equal(allumees().length, 1);
    await relancer();
    await revenir();
    seTaire(HEURE);
    await reparler();
    assert.deepEqual(allumees(), []);
});

test('retour, carte muette, API redémarrée : la lampe d’une règle, même de toute une pièce, attend que la pièce soit vide', async () => {
    presence.salon = true;
    await creer(PIECE);
    await creer({ lamp: { card: 'demo', id: 'chevet' } });
    const lampe = await soireeSimulee();
    await relancer();
    await revenir();
    seTaire(HEURE);
    await reparler();
    for (let i = 0; i < 10; i++) { await passer(MINUTE); Absence.handBack(); }
    assert.deepEqual(allumees(), [lampe], 'quelqu’un est dessous');
    await occuper('salon', false);
    for (let i = 0; i < 6; i++) await passer(MINUTE);
    assert.deepEqual(allumees(), []);
});

test('retour, carte muette : voulue allumée entre-temps, la lampe reste ; voulue éteinte en dernier, elle s’éteint', async () => {
    for (const [voulus, reste] of [[[true], true], [[false], false], [[true, false], false], [[false, true], true]]) {
        await Absence.clear();
        mock.timers.setTime(MIDI);
        for (const id of allumees()) carte.press(id);
        await passer();
        const lampe = await soireeSimulee();
        mock.timers.tick(MINUTE);
        await revenir();
        for (const isActive of voulus) {
            seTaire(MINUTE);
            assert.throws(() => Lumos.order('demo', lampe, { isActive }), /hors ligne/);
        }
        seTaire(MINUTE);
        await reparler();
        assert.deepEqual(allumees(), reste ? [lampe] : [], voulus.join());
    }
});

test('retour, carte muette plus d’une demi-journée : quelqu’un a vécu là, la lampe reste', async () => {
    const lampe = await soireeSimulee();
    mock.timers.tick(MINUTE);
    await revenir();
    seTaire(13 * HEURE);
    await reparler();
    assert.deepEqual(allumees(), [lampe]);
});

test('retour : la lampe d’un visiteur reste, carte muette ou non', async () => {
    await partir({ simulates: false });
    await passer();
    carte.press('chevet');
    await passer(MINUTE);
    mock.timers.tick(MINUTE);
    await revenir();
    seTaire(HEURE);
    await reparler();
    assert.deepEqual(allumees(), ['chevet']);
});

test('un redémarrage de l’API pendant l’absence ne l’arrête pas et garde la même soirée', async () => {
    await partir();
    mock.timers.setTime(Date.parse('2030-01-15T20:00:00Z'));
    await passer();
    const [avant, lampe] = [await lire('/absence'), allumees()];
    assert.equal(lampe.length, 1);
    Lumos.clear();
    await Absence.load();
    await passer();
    assert.deepEqual([await lire('/absence'), allumees()], [avant, lampe]);
});

// Le départ du robot s'enregistre après la réponse.
async function departEnregistre() {
    for (let i = 0; i < 100; i++) {
        if ((await mongoose.model('absences').findById('maison').lean()).robotDue === false) return;
        await new Promise((resolve) => setTimeout(resolve, 10));
    }
    assert.fail('départ du robot jamais enregistré');
}

test('absence : le robot part une fois, au départ ; ni un réglage ni un redémarrage ne le relancent', async () => {
    await partir();
    await passer();
    assert.equal(robot.read().status, 'cleaning');
    await passer(3 * HEURE);
    assert.equal(robot.read().status, 'docked');
    await departEnregistre();
    await Absence.load();
    await passer(HEURE);
    await partir({ simulates: false });
    await partir({ cleans: false });
    await partir({ cleans: true });
    await passer(HEURE);
    assert.equal(robot.read().status, 'docked');

    await appeler('PUT', '/absence', { isActive: false });
    await passer();
    assert.equal(robot.read().status, 'docked', 'le retour ne le lance pas');
    await partir();
    await passer();
    assert.equal(robot.read().status, 'cleaning', 'le départ suivant, si');
});

test('absence sans robot : le choix est gardé d’une fois sur l’autre, redémarrage compris', async () => {
    assert.equal((await partir({ cleans: false })).cleans, false);
    await appeler('PUT', '/absence', { isActive: false });
    await Absence.load();
    assert.equal((await partir()).cleans, false);
    await passer(HEURE);
    assert.equal(robot.read().status, 'docked');
});

test('robot empêché au départ : l’absence dit pourquoi, et il part dès qu’il peut, redémarrage compris', async () => {
    robot = new SimulatedRobot({ battery: 5 });
    Robot.use(robot);
    await partir();
    await passer();
    assert.equal((await lire('/absence')).robotProblem, 'Batterie trop faible (5 %)');
    await Absence.load();
    await passer(10 * MINUTE);
    assert.equal(robot.read().status, 'docked');
    assert.equal((await lire('/absence')).robotProblem, 'Batterie trop faible (10 %)');
    await passer(30 * MINUTE);
    assert.equal(robot.read().status, 'cleaning');
    assert.equal((await lire('/absence')).robotProblem, null);
});

test('robot empêché puis retour à la maison : il ne part plus', async () => {
    robot.block('brosse coincée');
    await partir();
    await passer();
    assert.equal((await lire('/absence')).robotProblem, 'Robot bloqué : brosse coincée');
    await appeler('PUT', '/absence', { isActive: false });
    robot.release();
    await passer(HEURE);
    assert.equal(robot.read().status, 'idle');
    assert.equal((await lire('/absence')).robotProblem, null);
});

test('absence mal demandée : 400, rien ne change', async () => {
    for (const corps of [undefined, {}, { isActive: 'true' }, { isActive: 1 }, { isActive: true, simulates: null }, { isActive: true, cleans: 'oui' }]) {
        assert.equal((await appeler('PUT', '/absence', corps)).status, 400, JSON.stringify(corps));
    }
    assert.equal((await lire('/absence')).isActive, false);
});

test('sans connexion valable : ni règles ni absence ne se lisent ou ne changent', async () => {
    const { id } = await creer();
    for (const entetes of [{}, connexion({ expiresAt: Date.now() - 1 }), connexion({}, 'autre'), { 'X-Card-Key': KEY }]) {
        for (const [method, chemin, corps] of [
            ['GET', '/regles'], ['POST', '/regles', REGLE], ['PUT', `/regles/${id}`, CHAMBRE], ['DELETE', `/regles/${id}`],
            ['PUT', '/regles/pause', { room: 'Salon', minutes: 60 }], ['GET', '/absence'], ['PUT', '/absence', { isActive: true }],
        ]) {
            const res = await appeler(method, chemin, corps, entetes);
            assert.equal(res.status, 401, `${method} ${chemin}`);
            assert.doesNotMatch(await res.text(), /salon|since/);
        }
    }
    assert.deepEqual([Absence.isActive(), Regle.findAll().length, Pause.findAll()], [false, 1, []]);
});

// À Paris le 15 janvier 2030, le soleil se couche à 17:21 et se lève à 8:38.
test('du coucher au lever du soleil : la règle attend la nuit, et se tait sans position', async (t) => {
    const regle = await creer({ from: 'sunset+15', to: 'sunrise', offAfterMinutes: 1 });
    assert.deepEqual([regle.from, regle.to], ['sunset+15', 'sunrise']);
    await Regle.load();
    // Entre dans la pièce à cette heure (UTC), et dit si la lampe s'allume.
    const entrer = async (date) => {
        await occuper('salon', false);
        await passer(5 * MINUTE);
        mock.timers.setTime(Date.parse(date));
        await passer();
        await occuper('salon', true);
        return allumees().includes('plafond');
    };
    assert.equal(await entrer('2030-01-15T16:30:00Z'), false, '17:30');
    assert.equal(await entrer('2030-01-15T16:45:00Z'), true, '17:45');
    assert.equal(await entrer('2030-01-16T07:20:00Z'), true, '8:20');
    assert.equal(await entrer('2030-01-16T07:50:00Z'), false, '8:50');

    const position = config.POSITION;
    config.POSITION = null;
    t.after(() => { config.POSITION = position; });
    assert.equal(await entrer('2030-01-16T20:00:00Z'), false);
    const corps = { ...REGLE, from: 'sunset', to: '23:00' };
    assert.equal((await appeler('POST', '/regles', corps)).status, 409);
    assert.equal((await appeler('PUT', `/regles/${regle.id}`, { ...corps, isEnabled: false })).status, 200);
});

const pauser = async (minutes, room = 'Salon') => {
    const res = await appeler('PUT', '/regles/pause', { room, minutes });
    assert.equal(res.status, 200);
    return (await res.json()).rooms;
};

test('pause : personne n’allume ni n’éteint le salon pendant ce temps, puis les règles reprennent', async () => {
    const { id } = await creer();
    const { id: autre } = await creer({ ...CHAMBRE, lamp: { card: 'demo', id: 'chevet' } });
    await creer({ ...CHAMBRE, isEnabled: false });
    assert.deepEqual(await lire('/regles').then(({ rooms }) => rooms), [
        { room: 'chambre', minutesLeft: null, regles: [autre] }, { room: 'salon', minutesLeft: null, regles: [id] },
    ]);
    assert.deepEqual((await pauser(60, ' SALON '))[1], { room: 'salon', minutesLeft: 60, regles: [id] });
    await occuper('salon', true);
    await occuper('chambre', true);
    assert.deepEqual(allumees(), ['chevet'], 'les autres pièces suivent leurs règles');
    await passer(59 * MINUTE);
    assert.equal((await lire('/regles')).rooms[1].minutesLeft, 1);
    await passer(MINUTE);
    assert.equal((await lire('/regles')).rooms[1].minutesLeft, null);
    assert.deepEqual(allumees(), ['chevet'], 'déjà là à la fin : ce n’est pas une arrivée');
    await perdre('salon', 0);
    assert.deepEqual(allumees(), ['plafond', 'chevet']);
});

test('pause : ce qu’une règle avait allumé reste allumé, et ne s’éteint qu’une fois la pièce vide après la fin', async () => {
    await creer();
    await occuper('salon', true);
    await pauser(60);
    await occuper('salon', false);
    for (let i = 0; i < 59; i++) await passer(MINUTE);
    assert.deepEqual(allumees(), ['plafond']);
    await passer(MINUTE);
    await passer(4 * MINUTE);
    assert.deepEqual(allumees(), ['plafond'], 'cinq minutes comptées depuis la fin de la pause');
    await passer(MINUTE);
    assert.deepEqual(allumees(), []);
});

test('pause annulée, remplacée ou déjà finie ; tout est au journal', async () => {
    await creer();
    await pauser(30);
    assert.equal((await pauser(180, 'SALON'))[0].minutesLeft, 180);
    assert.equal((await pauser(null))[0].minutesLeft, null);
    await pauser(null);
    await occuper('salon', true);
    assert.deepEqual(allumees(), ['plafond']);
    await pauser(90);
    await passer(90 * MINUTE);
    Pause.run();
    Pause.run();
    await Journal.flush();
    const { events } = await lire('/journal');
    assert.deepEqual(events.filter(({ text }) => /ause/.test(text)).map(({ text, how }) => `${how} | ${text}`).sort(), [
        'Au bout de 1 h 30 | Pause des règles finie : salon', 'Au doigt | Pause des règles annulée : salon',
        'Au doigt | Règles en pause pendant 1 h 30 : salon', 'Au doigt | Règles en pause pendant 3 h : salon',
        'Au doigt | Règles en pause pendant 30 min : salon',
    ]);
});

test('pause : la pièce où l’on entre ou celle de la lampe, l’une ou l’autre suffit', async () => {
    await creer({ ...CHAMBRE, lamp: { card: 'demo', id: 'plafond' } });
    for (const room of ['Chambre', 'Salon']) {
        await pauser(60, room);
        await perdre('chambre', 0);
        assert.deepEqual(allumees(), [], room);
        await pauser(null, room);
    }
    await perdre('chambre', 0);
    assert.deepEqual(allumees(), ['plafond']);
});

test('pause d’une pièce : la règle d’une autre éteint encore la lampe qu’elles partagent, une fois les deux vides', async () => {
    await creer();
    await creer({ ...CHAMBRE, lamp: { card: 'demo', id: 'plafond' } });
    await occuper('salon', true);
    await occuper('chambre', true);
    await pauser(60, 'Chambre');
    await occuper('salon', false);
    await passer(6 * MINUTE);
    assert.deepEqual(allumees(), ['plafond'], 'quelqu’un est encore dans la chambre');
    await occuper('chambre', false);
    await passer(5 * MINUTE);
    assert.deepEqual(allumees(), []);
});

test('pause : elle tient à un redémarrage, et finit à l’heure même si l’API était arrêtée', async () => {
    await creer();
    await occuper('salon', true);
    await pauser(60);
    await occuper('salon', false);
    await redemarrer(10 * MINUTE);
    await passer();
    assert.equal((await lire('/regles')).rooms[0].minutesLeft, 50);
    await passer(20 * MINUTE);
    assert.deepEqual(allumees(), ['plafond']);
    await redemarrer(40 * MINUTE);
    await passer();
    assert.equal((await lire('/regles')).rooms[0].minutesLeft, null);
    await passer(4 * MINUTE);
    assert.deepEqual(allumees(), ['plafond']);
    await passer(MINUTE);
    assert.deepEqual(allumees(), []);
});

test('pause après un redémarrage : la carte de la lampe revient avant celle du capteur, rien ne s’éteint', async () => {
    const garage = new SimulatedCard({ url, key: KEY, id: 'garage', sensors: [], lamps: [{ id: 'mur', name: 'Mur', room: 'Entrée', isActive: false }] });
    const echanger = async () => { for (let i = 0; i < 3; i++) await garage.sync(); };
    await garage.sync();
    await creer({ lamp: { card: 'garage', id: 'mur' } });
    await occuper('salon', true);
    await echanger();
    assert.deepEqual(allumees(garage), ['mur']);
    await occuper('salon', false);
    await pauser(60);
    Capteur.clear();
    await redemarrer();
    await echanger();
    mock.timers.tick(10 * MINUTE);
    await echanger();
    assert.deepEqual(allumees(garage), ['mur']);
});

test('pause d’une autre pièce, API redémarrée : le compte de la pièce vide ne repart pas de zéro', async () => {
    const garage = new SimulatedCard({ url, key: KEY, id: 'garage', sensors: [], lamps: [{ id: 'mur', name: 'Mur', room: 'Entrée', isActive: false }] });
    const echanger = async () => { for (let i = 0; i < 3; i++) await garage.sync(); };
    await garage.sync();
    await creer({ lamp: { card: 'garage', id: 'mur' } });
    await creer({ ...CHAMBRE, lamp: { card: 'demo', id: 'chevet' } });
    await pauser(120, 'Chambre');
    await occuper('salon', true);
    await echanger();
    assert.deepEqual(allumees(garage), ['mur']);
    await occuper('salon', false);
    await passer(3 * MINUTE);
    Capteur.clear();
    await redemarrer();
    // La carte de la lampe revient avant celle du capteur : la pièce en pause pourrait être la sienne.
    await echanger();
    assert.deepEqual(allumees(garage), ['mur']);
    await passer(2 * MINUTE);
    await echanger();
    assert.deepEqual(allumees(garage), [], 'cinq minutes en tout, pas cinq de plus');
});

test('pause finie pendant que la carte de la lampe se taisait : le compte part quand même de sa fin, redémarrage compris', async () => {
    for (const estRedemarree of [false, true]) {
        await Regle.clear();
        presence.salon = false;
        const garage = new SimulatedCard({ url, key: KEY, id: 'garage', sensors: [], lamps: [{ id: 'mur', name: 'Mur', room: 'Entrée', isActive: false }] });
        const echanger = async () => { for (let i = 0; i < 3; i++) await garage.sync(); };
        await garage.sync();
        await passer();
        await creer({ lamp: { card: 'garage', id: 'mur' } });
        await occuper('salon', true);
        await echanger();
        assert.deepEqual(allumees(garage), ['mur']);
        await occuper('salon', false);
        // La carte de la lampe se tait avant la pause, jusqu'après sa fin.
        await pauser(30);
        for (let i = 0; i < 32; i++) await passer(MINUTE);
        if (estRedemarree) await redemarrer();
        await passer();
        await echanger();
        assert.deepEqual(allumees(garage), ['mur'], 'finie depuis deux minutes seulement');
        await passer(3 * MINUTE);
        await echanger();
        assert.deepEqual(allumees(garage), []);
    }
});

test('pause commencée et finie sans qu’aucune carte ne parle : elle compte aussi', async () => {
    await creer();
    await occuper('salon', true);
    await occuper('salon', false);
    await pauser(10);
    Regle.followPauses();
    mock.timers.tick(10 * MINUTE);
    Regle.followPauses();
    mock.timers.tick(2 * MINUTE);
    await passer();
    assert.deepEqual(allumees(), ['plafond']);
    await passer(3 * MINUTE);
    assert.deepEqual(allumees(), []);
});

test('pause pendant une absence : l’heure tourne, le départ éteint quand même', async () => {
    await creer();
    await occuper('salon', true);
    await pauser(60);
    await partir({ simulates: false, cleans: false });
    await passer();
    assert.deepEqual(allumees(), []);
    await appeler('PUT', '/absence', { isActive: false });
    await perdre('salon', 0);
    assert.deepEqual(allumees(), [], 'rentré avant la fin de la pause');
    await passer(60 * MINUTE);
    await perdre('salon', 0);
    assert.deepEqual(allumees(), ['plafond']);
});

test('pause mal demandée : 400 ; pièce sans règle active : 404', async () => {
    await creer();
    for (const corps of [
        undefined, {}, { room: 'Salon' }, { minutes: 30 }, ...['', ' ', 'x'.repeat(41), 3, { $gt: '' }].map((room) => ({ room, minutes: 30 })),
        ...[0, -1, 1.5, 1441, '30', { $gt: 0 }].map((minutes) => ({ room: 'Salon', minutes })),
    ]) assert.equal((await appeler('PUT', '/regles/pause', corps)).status, 400, JSON.stringify(corps));
    assert.equal((await appeler('PUT', '/regles/pause', { room: 'Chambre', minutes: 30 })).status, 404);
    assert.deepEqual(Pause.findAll(), []);
});
