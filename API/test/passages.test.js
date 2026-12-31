// Quelqu'un vu pendant une absence : une base, une carte simulée ; seule l'heure est simulée, `passer(minutes)` l'avance en échangeant chaque minute.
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
const Absence = require('../src/models/absence.model');
const Alerte = require('../src/models/alerte.model');
const Capteur = require('../src/models/capteur.model');
const Journal = require('../src/models/journal.model');
const Lumos = require('../src/models/lumos.model');
const Passage = require('../src/models/passage.model');
const User = require('../src/models/user.model');
const { tellJournal } = require('../src/voix/raconter');
const { tellAlerts } = require('../src/voix/signaler');
const { SimulatedCard } = require('../scripts/carte-simulee');

const MINUTE = 60_000;
// Midi à Paris.
const DEBUT = Date.parse('2030-01-15T11:00:00Z');
const VU = "Quelqu'un vu : Salon";
const PROBLEME = 'La maison devait être vide';

let mongo, server, url, carte, la;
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

const vivre = async () => {
    await carte.sync();
    await Alerte.run();
    await Passage.run();
};

beforeEach(async () => {
    mock.timers.setTime(DEBUT);
    Lumos.clear();
    for (const modele of [Passage, Absence, Alerte, Capteur, Journal]) await modele.clear();
    la = { salon: true, chambre: false };
    const capteur = (id, room) => ({ id, room, read: () => ({ presence: la[id], temperature: 20 }) });
    carte = new SimulatedCard({ url, key: KEY, id: 'demo', lamps: [], sensors: [capteur('salon', 'Salon'), capteur('chambre', 'Chambre'), { id: 'cave', room: 'Cave', read: () => ({ temperature: 12 }) }] });
    await vivre();
});

const appeler = (method = 'GET', chemin = '', corps, connecte = true) => fetch(`${url}/api/v1/alertes${chemin}`, {
    method,
    headers: {
        ...(corps !== undefined && { 'Content-Type': 'application/json' }),
        ...(connecte && { Authorization: `Bearer ${jwt.sign({ id: 'x', isAdmin: false, expiresAt: Date.now() + 86_400_000 }, SECRET)}` }),
    },
    body: corps && JSON.stringify(corps),
});
const vues = async () => (await (await appeler()).json()).alertes.filter(({ kind }) => kind === 'presence');
const qui = async () => (await vues()).map(({ id, label }) => `${id} : ${label}`);
const iso = (minutes) => new Date(DEBUT + minutes * MINUTE).toISOString();
async function lignes() {
    await Journal.flush();
    const { events } = await Journal.read({ id: 'x', isAdmin: false });
    return events.filter(({ text }) => text.startsWith('Quelqu')).map(({ text, problem, at }) => [text, problem, at]).reverse();
}
async function passer(minutes, { echange = true } = {}) {
    for (let i = 0; i < minutes; i++) {
        mock.timers.tick(MINUTE);
        if (echange) await carte.sync();
        await Passage.run();
    }
}
const partir = () => Absence.set({ isActive: true, simulates: false, cleans: false }, { how: 'Au doigt' });
const rentrer = async () => { await Absence.set({ isActive: false }, { how: 'Au doigt' }); await Passage.run(); };
// Parti depuis dix minutes, la maison vide.
async function partirPourDeBon() {
    await partir();
    await passer(1);
    la.salon = false;
    await passer(9);
}
// L'API redémarre : la mémoire est perdue, la base reste.
async function redemarrer() {
    await Promise.all([Passage.flush(), Absence.flush(), Alerte.flush()]);
    Lumos.clear();
    for (const id of Object.keys(la)) Capteur.forget('demo', id);
    await Promise.all([Absence, Alerte, Passage].map((modele) => modele.load()));
}

test('à la maison, personne n’est un visiteur', async () => {
    la.salon = false;
    await passer(20);
    la.salon = true;
    await passer(20);
    assert.deepEqual(await vues(), []);
    assert.deepEqual(await lignes(), []);
});

test('quelqu’un pendant une absence : prévient aussitôt, au journal cinq minutes après, à l’heure où il a été vu, une seule fois', async () => {
    await partirPourDeBon();
    la.salon = true;
    await passer(1);
    assert.deepEqual(await vues(), [{
        card: 'demo', id: 'salon', room: 'Salon', kind: 'presence', label: "quelqu'un est là", detail: null, since: iso(11), until: null, canForget: false,
    }]);
    assert.deepEqual(await lignes(), []);
    await passer(4);
    assert.deepEqual(await lignes(), []);
    await passer(1);
    assert.deepEqual(await lignes(), [[VU, PROBLEME, iso(11)]]);
    la.salon = false;
    await passer(20);
    // Il est parti : l'alerte reste, et dit quand on l'a vu.
    assert.deepEqual(await vues(), [{
        card: 'demo', id: 'salon', room: 'Salon', kind: 'presence', label: "quelqu'un est passé", detail: null, since: iso(11), until: iso(16), canForget: false,
    }]);
    assert.equal((await lignes()).length, 1);
});

test('le temps de sortir ne compte pas, même en revenant chercher ses clés', async () => {
    await partir();
    await passer(1);
    la.salon = false;
    await passer(1);
    la.salon = true;
    await passer(6);
    assert.deepEqual(await vues(), [], 'revenu dans les cinq minutes, resté un peu');
    la.salon = false;
    await passer(1);
    la.salon = true;
    await passer(1);
    assert.deepEqual(await qui(), ["salon : quelqu'un est là"], 'revenu ensuite');
});

test('qui n’a jamais quitté sa pièce n’est pas un visiteur', async () => {
    await partir();
    await passer(60);
    assert.deepEqual(await vues(), []);
});

test('celui qui rentre puis le dit à l’appli ne laisse rien au journal ; vu depuis plus longtemps, si', async () => {
    await partirPourDeBon();
    la.salon = true;
    await passer(4);
    await rentrer();
    assert.deepEqual(await vues(), []);
    assert.deepEqual(await lignes(), []);

    await partirPourDeBon();
    la.chambre = true;
    await passer(7);
    await rentrer();
    await passer(3);
    assert.deepEqual(await vues(), []);
    assert.deepEqual((await lignes()).map(([text]) => text), ["Quelqu'un vu : Chambre"]);
});

test('une autre visite, après une demi-heure sans personne, prévient encore ; un aller-retour non', async () => {
    await partirPourDeBon();
    la.salon = true;
    await passer(6);
    la.salon = false;
    await passer(28);
    la.salon = true;
    await passer(6);
    assert.equal((await lignes()).length, 1);
    la.salon = false;
    await passer(30);
    la.salon = true;
    await passer(6);
    assert.equal((await lignes()).length, 2);
    assert.equal((await vues()).length, 1, 'la page montre la dernière');
});

test('« J’ai vu » : l’alerte s’en va, pas la ligne du journal, et la visite suivante prévient', async () => {
    await partirPourDeBon();
    la.salon = true;
    await passer(1);
    assert.equal((await appeler('DELETE', '/passages/demo/salon')).status, 204);
    await passer(6);
    assert.deepEqual(await vues(), []);
    assert.equal((await lignes()).length, 1);
    await redemarrer();
    await passer(1);
    assert.deepEqual(await vues(), [], 'après un redémarrage aussi');
    la.salon = false;
    await passer(30);
    la.salon = true;
    await passer(1);
    assert.deepEqual(await qui(), ["salon : quelqu'un est là"]);
    assert.equal((await appeler('DELETE', '/passages/demo/chambre')).status, 404);
});

test('une pièce qu’on n’écoute pas ne prévient pas ; les autres, si', async () => {
    const res = await appeler('PUT', '/passages/demo/salon', { isWatched: false });
    assert.deepEqual([res.status, await res.json()], [200, { ignored: [{ card: 'demo', id: 'salon' }] }]);
    await redemarrer();
    assert.deepEqual((await (await appeler()).json()).passages, { ignored: [{ card: 'demo', id: 'salon' }] });
    await partirPourDeBon();
    la = { salon: true, chambre: true };
    await passer(6);
    assert.deepEqual(await qui(), ["chambre : quelqu'un est là"]);
    assert.deepEqual((await lignes()).map(([text]) => text), ["Quelqu'un vu : Chambre"]);
    // Coupée pendant qu'elle prévient : l'alerte s'en va.
    await appeler('PUT', '/passages/demo/chambre', { isWatched: false });
    assert.deepEqual(await vues(), []);
    await appeler('PUT', '/passages/demo/salon', { isWatched: true });
    await passer(1);
    assert.deepEqual(await qui(), ["salon : quelqu'un est là"]);
});

test('un redémarrage n’oublie ni la visite, ni ce qui est déjà au journal, ni les pièces déjà vides', async () => {
    await partirPourDeBon();
    la.salon = true;
    await passer(2);
    await redemarrer();
    await passer(4);
    assert.deepEqual(await lignes(), [[VU, PROBLEME, iso(11)]]);
    await redemarrer();
    la.chambre = true;
    await passer(10);
    assert.deepEqual((await lignes()).map(([text]) => text), [VU, "Quelqu'un vu : Chambre"]);
    assert.deepEqual(await qui(), ["salon : quelqu'un est là", "chambre : quelqu'un est là"]);
});

test('rentré pendant que l’API était arrêtée au mauvais moment : la visite est notée au retour', async () => {
    await partirPourDeBon();
    la.salon = true;
    await passer(1);
    la.salon = false;
    await passer(1);
    await redemarrer();
    mock.timers.tick(60 * MINUTE);
    await Absence.set({ isActive: false }, { how: 'Au doigt' });
    await Passage.run();
    assert.deepEqual(await lignes(), [[VU, PROBLEME, iso(11)]]);
});

test('carte muette : on ne sait plus si quelqu’un est là, seulement quand il a été vu', async () => {
    await partirPourDeBon();
    la.salon = true;
    await passer(2);
    await passer(3, { echange: false });
    assert.deepEqual((await vues()).map(({ label, until }) => [label, until]), [["quelqu'un est passé", iso(12)]]);
});

test('base en panne : prévient quand même, et s’enregistre à son retour', async (t) => {
    const erreur = t.mock.method(console, 'error', () => {});
    await partirPourDeBon();
    const panne = t.mock.method(mongoose.Collection.prototype, 'updateOne', async () => { throw new Error('en panne'); });
    la.salon = true;
    await passer(1);
    assert.deepEqual(await qui(), ["salon : quelqu'un est là"]);
    assert.ok(erreur.mock.callCount() > 0);
    panne.mock.restore();
    await passer(2);
    await redemarrer();
    assert.equal((await vues()).length, 1);
});

test('le résumé du retour en parle, comme d’un problème, et « est-ce que tout va bien ? » aussi', async () => {
    await partirPourDeBon();
    la.salon = true;
    await passer(3);
    assert.match(await tellAlerts({ asked: 'well', only: null }), /^Non, 1 alerte\. Salon : quelqu'un est là depuis 12 h 11\./);
    la.salon = false;
    await passer(10);
    assert.match(await tellAlerts({ asked: 'well', only: null }), /^Non, 1 alerte\. Salon : quelqu'un est passé \(vu la dernière fois : 12 h 13\)\./);
    await rentrer();
    await Journal.flush();
    // Un compte simple l'apprend aussi : rien là de l'ouverture de la porte.
    assert.match(await tellJournal({ period: 'away' }, { isAdmin: false }), /dont 1 problème\.\n[^]*12 h 11 – Quelqu'un vu : Salon : La maison devait être vide\./);
});

test('refus : sans connexion, capteur inconnu, demande mal formée', async () => {
    assert.equal((await appeler('PUT', '/passages/demo/salon', { isWatched: false }, false)).status, 401);
    assert.equal((await appeler('DELETE', '/passages/demo/salon', undefined, false)).status, 401);
    assert.equal((await appeler('PUT', '/passages/demo/grenier', { isWatched: false })).status, 404);
    for (const corps of [{}, { isWatched: 'non' }, { isWatched: null }]) assert.equal((await appeler('PUT', '/passages/demo/salon', corps)).status, 400);
    assert.deepEqual(Passage.getSettings(), { ignored: [] });
});
