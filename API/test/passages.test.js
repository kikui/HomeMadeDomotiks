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
const { tellPresence } = require('../src/voix/apercevoir');
const { tellVisits } = require('../src/voix/guetter');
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

const demander = (asked = 'any', ...ids) => tellVisits({ asked, sensors: ids.length === 0 ? null : ids.map((id) => ({ card: 'demo', id, room: id === 'salon' ? 'Salon' : 'Chambre' })) });
const PENDANT = 'Depuis le départ, mardi 15 janvier à 12 h';

test('« est-ce que quelqu’un est passé ? » : où et quand, pendant l’absence, au retour et après un redémarrage', async () => {
    assert.match(await demander(), /^Aucune absence connue/);
    await partir();
    await passer(1);
    assert.match(await demander(), /^Je ne sais pas\. .*trop court/);
    la.salon = false;
    await passer(9);
    assert.equal(await demander(), `Non. ${PENDANT}, je n'ai vu passer personne.`);
    assert.equal(await demander('who'), `Personne. ${PENDANT}, je n'ai vu passer personne.`);

    // Avant même la ligne du journal, et une seule fois ensuite.
    la.salon = true;
    await passer(1);
    const LA = `Oui. ${PENDANT}, quelqu'un est passé. Salon : à 12 h 11 (encore là en ce moment).`;
    assert.equal(await demander(), LA);
    await passer(9);
    assert.equal(await demander(), LA);
    la.salon = false;
    await passer(20);
    la.chambre = true;
    await passer(1);
    la.chambre = false;
    await passer(30);
    const LIEUX = 'Salon : à 12 h 11 (vu la dernière fois : 12 h 20). Chambre : à 12 h 41.';
    assert.equal(await demander('where'), `${PENDANT}, quelqu'un est passé. ${LIEUX}`);
    assert.equal(await demander('who'), `Je ne sais pas qui : un capteur ne reconnaît personne. ${PENDANT}, quelqu'un est passé. ${LIEUX}`);
    // « J'ai vu » efface l'alerte, pas la réponse.
    assert.equal((await appeler('DELETE', '/passages/demo/salon')).status, 204);
    assert.equal(await demander('where'), `${PENDANT}, quelqu'un est passé. ${LIEUX}`);
    // Une pièce.
    assert.equal(await demander('any', 'chambre'), `Oui. ${PENDANT}, quelqu'un est passé. Chambre : à 12 h 41. Ailleurs, quelqu'un est passé. Salon : à 12 h 11 (vu la dernière fois : 12 h 20).`);

    la.salon = true;
    await passer(2);
    // Celui qui rentre et le dit n'est pas un visiteur ; la première visite du salon reste.
    await rentrer();
    const FINI = "Oui. Pendant la dernière absence, mardi 15 janvier de 12 h à 13 h 13, quelqu'un est passé. Salon : à 12 h 11. Chambre : à 12 h 41.";
    assert.equal(await demander(), FINI);
    await Promise.all([Journal.flush(), Capteur.flush()]);
    await redemarrer();
    assert.equal(await demander(), FINI);
});

test('« est-ce que quelqu’un est passé ? » juste au retour : celui que le journal n’avait pas encore noté y est', async () => {
    await partirPourDeBon();
    la.chambre = true;
    await passer(4);
    mock.timers.tick(2 * MINUTE);
    await Absence.set({ isActive: false }, { how: 'Au doigt' });
    assert.match(await demander('any', 'chambre'), /^Oui\. .*Chambre : à 12 h 11\.$/);
    assert.match(await demander('any', 'salon'), /^Non\. .*personne \(Salon\)\. Ailleurs, quelqu'un est passé\. Chambre : à 12 h 11\.$/);
});

test('« est-ce que quelqu’un est passé ? » : jamais « non » quand un capteur n’a pas tout vu', async () => {
    await partirPourDeBon();
    await passer(20, { echange: false });
    await passer(20);
    const TROU = /^Pas d'après les capteurs\. .*je n'ai vu passer personne\. Capteur sans réponse : Salon, Chambre, de 12 h 1[05] à 12 h 30\.$/;
    assert.match(await demander(), TROU);
    // Pas réentendu depuis le démarrage : son passé dit encore qu'il voyait les gens.
    await Capteur.flush();
    await redemarrer();
    assert.match(await demander(), /^Pas d'après les capteurs\. .*Capteur sans réponse : Salon, Chambre, /);
    await passer(1);
    assert.equal((await appeler('PUT', '/passages/demo/chambre', { isWatched: false })).status, 200);
    assert.match(await demander(), /^Pas d'après les capteurs\. .*Capteur sans réponse : Salon, de .*\. Pas guetté, d'après la page Règles : Chambre\.$/);
    assert.match(await demander('any', 'chambre'), /^Pas d'après les capteurs\. .*personne \(Chambre\)\. Pas guetté, d'après la page Règles : Chambre\.$/);
});

test('« est-ce que quelqu’un est passé ? » : quelqu’un resté là au départ se dit, sans être un visiteur', async () => {
    await partir();
    await passer(30);
    assert.match(await demander(), /^Pas d'après les capteurs\. .*Salon : déjà quelqu'un à la première mesure, jusqu'à 12 h 25 au moins ; peut-être resté là au départ\.$/);
    la.salon = false;
    await passer(60);
    await rentrer();
    assert.match(await demander(), /^Pas d'après les capteurs\. .*Salon : déjà quelqu'un à la première mesure, jusqu'à 12 h 35 au moins/);
});

test('« est-ce que quelqu’un est passé ? » : une longue absence donne les jours, et le journal s’arrête à huit', async () => {
    await partirPourDeBon();
    for (let i = 0; i < 6; i++) {
        la.salon = true;
        await passer(1);
        la.salon = false;
        await passer(39);
    }
    mock.timers.tick(24 * 60 * MINUTE);
    await passer(1);
    assert.match(await demander(), /Salon : mardi 15 à 12 h 11, mardi 15 à 12 h 51, mardi 15 à 13 h 31, mardi 15 à 14 h 11 et 2 autres fois\. Capteur sans réponse : Salon, Chambre, de mardi 15 à 16 h 15 à mercredi 16 à 16 h 10\.$/);
    mock.timers.tick(9 * 24 * 60 * MINUTE);
    await passer(1);
    assert.match(await demander(), /Le journal ne garde que huit jours\.$/);
});

test('refus : sans connexion, capteur inconnu, demande mal formée', async () => {
    assert.equal((await appeler('PUT', '/passages/demo/salon', { isWatched: false }, false)).status, 401);
    assert.equal((await appeler('DELETE', '/passages/demo/salon', undefined, false)).status, 401);
    assert.equal((await appeler('PUT', '/passages/demo/grenier', { isWatched: false })).status, 404);
    for (const corps of [{}, { isWatched: 'non' }, { isWatched: null }]) assert.equal((await appeler('PUT', '/passages/demo/salon', corps)).status, 400);
    assert.deepEqual(Passage.getSettings(), { ignored: [] });
});

// La réponse à « y a-t-il quelqu'un en ce moment ? ».
const maintenant = (asked = 'any', ...ids) => tellPresence({ asked, sensors: ids.length === 0 ? null : ids.map((id) => ({ card: 'demo', id, room: { salon: 'Salon', chambre: 'Chambre', cave: 'Cave' }[id] })) });

test('à la voix, quelqu’un en ce moment : où, et la dernière fois si personne', async () => {
    assert.equal(await maintenant(), "Oui. Quelqu'un en ce moment : Salon. C'est peut-être vous.");
    assert.equal(await maintenant('none'), "Non. Quelqu'un en ce moment : Salon. C'est peut-être vous.");
    assert.equal(await maintenant('where'), "Quelqu'un en ce moment : Salon. C'est peut-être vous.");
    assert.equal(await maintenant('who', 'salon'), "Je ne sais pas qui : un capteur ne reconnaît personne. Quelqu'un en ce moment : Salon.");
    assert.equal(await maintenant('any', 'chambre'), "Non. Je ne vois personne en ce moment : Chambre. Ailleurs, quelqu'un en ce moment : Salon.");
    assert.equal(await maintenant('any', 'salon', 'chambre'), "Oui. Quelqu'un en ce moment : Salon. Personne de vu : Chambre.");
    assert.equal(await maintenant('any', 'cave'), "Je ne sais pas : aucun capteur de présence (Cave). Ailleurs, quelqu'un en ce moment : Salon.");
    la = { salon: false, chambre: false };
    await passer(2);
    assert.equal(await maintenant(), "Non. Je ne vois personne en ce moment : Salon et Chambre. Quelqu'un vu la dernière fois : 12 h (Salon). C'est récent : quelqu'un d'immobile ne se voit pas toujours.");
    await passer(10);
    assert.equal(await maintenant('any', 'salon'), "Non. Je ne vois personne en ce moment : Salon. Quelqu'un vu la dernière fois : 12 h.");
    assert.equal(await maintenant('none', 'chambre'), 'Oui. Je ne vois personne en ce moment : Chambre.');
    la = { salon: true, chambre: true };
    await partir();
    await passer(1);
    assert.equal(await maintenant(), "Oui. Quelqu'un en ce moment : Salon et Chambre.");
    la.chambre = false;
    await passer(1);
    assert.equal(await maintenant(), "Oui. Quelqu'un en ce moment : Salon.", 'pendant une absence, ce n’est pas vous');
});

test('à la voix, quelqu’un en ce moment : un capteur muet n’est jamais « personne »', async () => {
    la = { salon: false, chambre: false };
    await passer(20);
    la.chambre = null;
    await passer(1);
    assert.equal(await maintenant(), "Je ne sais pas. Je ne vois personne en ce moment : Salon. Chambre : le capteur n'arrive pas à voir s'il y a quelqu'un. Quelqu'un vu la dernière fois : 12 h (Salon).");
    la.salon = true;
    await passer(1);
    assert.equal(await maintenant(), "Oui. Quelqu'un en ce moment : Salon. C'est peut-être vous. Chambre : le capteur n'arrive pas à voir s'il y a quelqu'un.");
    la.chambre = false;
    await passer(1);
    // Toute la carte se tait, alors qu'elle voyait quelqu'un au salon.
    await passer(2, { echange: false });
    for (const asked of ['any', 'none', 'where', 'who']) {
        assert.equal(await maintenant(asked), "Je ne sais pas. Salon et Chambre : le capteur ne répond pas en ce moment. Quelqu'un vu la dernière fois : 12 h 23 (Salon).", asked);
    }
    assert.equal(await maintenant('none', 'chambre'), 'Je ne sais pas. Chambre : le capteur ne répond pas en ce moment.');
    await passer(10, { echange: false });
    await Alerte.run();
    await passer(10, { echange: false });
    await Alerte.run();
    assert.match(await maintenant('any', 'chambre'), /^Je ne sais pas\. Chambre : le capteur ne répond plus depuis 12 h\.$/);
    // Un redémarrage : la carte n'est pas revenue, l'historique dit que ces capteurs voient les gens.
    await Capteur.flush();
    Lumos.clear();
    Capteur.record('demo', []);
    assert.match(await maintenant(), /^Je ne sais pas\. .*Salon.*Chambre.* : le capteur ne répond plus depuis /);
});

test('à la voix, quelqu’un en ce moment : deux capteurs dans une pièce', async () => {
    let autre = false;
    carte = new SimulatedCard({ url, key: KEY, id: 'demo', lamps: [], sensors: [{ id: 'salon', room: 'Salon', read: () => ({ presence: la.salon }) }, { id: 'canape', room: 'salon', read: () => ({ presence: autre }) }] });
    la.salon = false;
    await passer(1);
    assert.match(await maintenant('any', 'salon'), /^Non\. Je ne vois personne en ce moment : Salon\./);
    autre = null;
    await passer(1);
    assert.match(await maintenant('any', 'salon'), /^Je ne sais pas\. Salon : le capteur n'arrive pas/);
    la.salon = true;
    await passer(1);
    assert.equal(await maintenant('any', 'salon'), "Oui. Quelqu'un en ce moment : Salon.");
});
