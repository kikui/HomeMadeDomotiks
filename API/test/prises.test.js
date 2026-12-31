// Les prises commandées et les règles d'air : une base, une carte simulée ; seule l'heure est simulée, `passer(minutes)` l'avance en
// échangeant et en appelant Air.run() toutes les dix secondes.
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
const Absence = require('../src/models/absence.model');
const Air = require('../src/models/air.model');
const Ambiance = require('../src/models/ambiance.model');
const Capteur = require('../src/models/capteur.model');
const Carte = require('../src/models/carte.model');
const Journal = require('../src/models/journal.model');
const Lumos = require('../src/models/lumos.model');
const Oubli = require('../src/models/oubli.model');
const Pause = require('../src/models/pause.model');
const Prise = require('../src/models/prise.model');
const Regle = require('../src/models/regle.model');
const Robot = require('../src/models/robot.model');
const User = require('../src/models/user.model');
const { SimulatedRobot } = require('../src/robots/simule');
const { SimulatedCard, PLUGS } = require('../scripts/carte-simulee');

const MINUTE = 60_000;
const MIDI = Date.parse('2030-07-15T10:00:00Z');
const CHAUD = { sensor: { card: 'demo', id: 'salon' }, plug: { card: 'demo', id: 'ventilateur' }, measure: 'temperature', above: 26, isEnabled: true };
const HUMIDE = { sensor: { card: 'demo', id: 'bain' }, plug: { card: 'demo', id: 'deshumidificateur' }, measure: 'humidity', above: 65, isEnabled: true };

let mongo, server, url, carte, air;
User.trust({ x: false });

before(async () => {
    mongo = await MongoMemoryServer.create();
    await mongoose.connect(mongo.getUri('test'));
    await Capteur.init();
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

const brancher = (plugs = PLUGS) => new SimulatedCard({
    url, key: KEY, id: 'demo', plugs,
    sensors: [['salon', 'Salon'], ['bain', 'Salle de bain']].map(([id, room]) => ({ id, room, read: () => ({ ...air[id] }) })),
});

beforeEach(async () => {
    mock.timers.setTime(MIDI);
    Lumos.clear();
    Prise.clear();
    await Promise.all([Capteur, Regle, Absence, Pause, Journal, Air, Carte, Oubli].map((modele) => modele.clear()));
    Robot.use(new SimulatedRobot());
    air = { salon: { temperature: 22, humidity: 50 }, bain: { temperature: 22, humidity: 50 } };
    carte = brancher();
    await passer(0.5);
});

const appeler = (method, chemin, corps, connecte = true) => fetch(`${url}/api/v1${chemin}`, {
    method,
    headers: {
        'Content-Type': 'application/json',
        ...(connecte && { Authorization: `Bearer ${jwt.sign({ id: 'x', isAdmin: false, expiresAt: Date.now() + 86_400_000 }, SECRET)}` }),
    },
    body: corps === undefined ? undefined : JSON.stringify(corps),
});
const lire = async (chemin) => (await appeler('GET', chemin)).json();
async function creer(regle) {
    const res = await appeler('POST', '/air', regle);
    assert.equal(res.status, 201);
    return res.json();
}
async function echanger() {
    for (let i = 0; i < 3; i++) await carte.sync();
    await Air.run(Absence.isActive());
    for (let i = 0; i < 2; i++) await carte.sync();
}
async function passer(minutes, estBranchee = true) {
    for (let i = 0; i < minutes * 6; i++) {
        mock.timers.tick(10_000);
        if (estBranchee) await echanger();
        else await Air.run(Absence.isActive());
        await Carte.run();
        await Oubli.run();
    }
}
const allumees = () => carte.plugs.filter(({ isActive }) => isActive).map(({ id }) => id);
const commander = (isActive, id = 'ventilateur') => appeler('PUT', `/prises/demo/${id}`, { isActive });
// La carte prend l'ordre avant qu'il n'expire.
async function basculer(isActive, id) {
    assert.equal((await commander(isActive, id)).status, 202);
    await echanger();
}
async function lignes() {
    await Journal.flush();
    const { events } = await Journal.read({ id: 'x', isAdmin: true });
    return events.map(({ text, how }) => [text, how]).reverse();
}
// L'API redémarre : la mémoire est perdue, la base reste.
async function redemarrer() {
    await Promise.all([Air, Carte, Oubli].map((modele) => modele.flush()));
    Lumos.clear();
    Prise.clear();
    await Promise.all([Air, Absence, Pause, Carte, Oubli].map((modele) => modele.load()));
}
const envoyer = (plugs) => fetch(`${url}/api/v1/card/sync`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Card-Key': KEY },
    body: JSON.stringify({ protocol: 1, card: 'autre', lamps: [], plugs }),
});

test('prises : lues avec les lampes, allumées et éteintes, l’état réel venant de la carte', async () => {
    assert.deepEqual((await lire('/lumos')).prises, PLUGS.map((prise) => ({ card: 'demo', ...prise, wanted: null, isOnline: true, running: null })));
    const res = await commander(true);
    assert.equal(res.status, 202);
    assert.deepEqual((({ isActive, wanted }) => ({ isActive, wanted }))(await res.json()), { isActive: false, wanted: { isActive: true } });
    await echanger();
    assert.deepEqual(allumees(), ['ventilateur']);
    assert.deepEqual((await lire('/lumos')).prises[0].wanted, null);
    carte.press('ventilateur');
    await echanger();
    assert.equal((await lire('/lumos')).prises[0].isActive, false);
    // Les prises ne sont pas des lampes : ni « tout allumer », ni les ambiances, ni la voix ne les voient.
    assert.ok(!Lumos.findAll().some(({ id }) => id === 'ventilateur'));
});

test('prises : ordres refusés', async () => {
    assert.equal((await appeler('PUT', '/prises/demo/ventilateur', { isActive: true }, false)).status, 401);
    assert.equal((await commander('oui')).status, 400);
    assert.equal((await commander(true, 'inconnue')).status, 404);
    mock.timers.tick(6000);
    assert.equal((await commander(true)).status, 409);
});

test('protocole : jamais un chauffage, et un message refusé ne change rien', async () => {
    const [prise] = PLUGS;
    assert.deepEqual(await (await envoyer([prise])).json(), { orders: [], nextSyncMs: 1000, plugOrders: [], plugStops: [] });
    for (const fausse of [{ ...prise, kind: 'heater' }, { ...prise, kind: undefined }, { ...prise, kind: 'toString' }, { ...prise, id: 'É' },
        { ...prise, name: '' }, { ...prise, room: '' }, { ...prise, isActive: 1 }, null]) {
        assert.equal((await envoyer([fausse])).status, 400, JSON.stringify(fausse));
    }
    assert.match((await (await envoyer([{ ...prise, kind: 'heater' }])).json()).message, /jamais un chauffage/);
    assert.equal((await envoyer([prise, prise])).status, 400);
    assert.equal((await envoyer(Array.from({ length: 17 }, (_, i) => ({ ...prise, id: `p${i}` })))).status, 400);
    assert.equal(Prise.findAll().filter(({ card }) => card === 'autre').length, 1);
});

test('règles d’air : créer, lister, remplacer, supprimer ; gardées après un redémarrage', async () => {
    const regle = await creer(CHAUD);
    assert.deepEqual(regle, { id: regle.id, ...CHAUD });
    const changee = await (await appeler('PUT', `/air/${regle.id}`, { ...CHAUD, above: 27.5 })).json();
    assert.equal(changee.above, 27.5);
    await redemarrer();
    assert.deepEqual((await lire('/regles')).air, [changee]);
    assert.equal((await appeler('DELETE', `/air/${regle.id}`)).status, 204);
    assert.equal((await appeler('DELETE', `/air/${regle.id}`)).status, 404);
    assert.equal((await appeler('PUT', `/air/${regle.id}`, CHAUD)).status, 404);
    assert.deepEqual((await lire('/regles')).air, []);
});

test('règles d’air : refus, dont un déshumidificateur pour une pièce trop chaude', async () => {
    assert.equal((await appeler('POST', '/air', CHAUD, false)).status, 401);
    for (const fausse of [{ sensor: null }, { plug: { card: 'demo' } }, { measure: 'presence' }, { measure: 'toString' }, { above: 14 }, { above: 41 }, { above: '26' },
        { above: null }, { isEnabled: 'oui' }, { plug: HUMIDE.plug }]) {
        assert.equal((await appeler('POST', '/air', { ...CHAUD, ...fausse })).status, 400, JSON.stringify(fausse));
    }
    assert.deepEqual(Air.findAll(), []);
});

test('trop chaud : le ventilateur part au bout d’une minute, s’arrête un degré sous le seuil, une ligne au journal chacun', async () => {
    await creer(CHAUD);
    air.salon.temperature = 26;
    await passer(3);
    assert.deepEqual(allumees(), []);
    air.salon.temperature = 27.4;
    await passer(0.5);
    assert.deepEqual(allumees(), []);
    // Une mesure isolée ne compte pas.
    air.salon.temperature = 25;
    await passer(1);
    air.salon.temperature = 27.4;
    await passer(1.5);
    assert.deepEqual(allumees(), ['ventilateur']);
    // Autour du seuil, il ne clignote pas.
    air.salon.temperature = 25.5;
    await passer(5);
    assert.deepEqual(allumees(), ['ventilateur']);
    air.salon.temperature = 25;
    await passer(1.5);
    assert.deepEqual(allumees(), []);
    assert.deepEqual(await lignes(), [['Allumé : Ventilateur', 'Règle : trop chaud (Salon, 27,4 °C)'], ['Éteint : Ventilateur', 'Règle : plus trop chaud (Salon)']]);
});

test('trop humide : le déshumidificateur seul, l’autre prise ne bouge pas', async () => {
    await creer(CHAUD);
    await creer(HUMIDE);
    air.bain.humidity = 80;
    await passer(1.5);
    assert.deepEqual(allumees(), ['deshumidificateur']);
    air.bain.humidity = 60;
    await passer(1.5);
    assert.deepEqual(allumees(), []);
});

test('deux règles pour une prise : elle tourne tant que l’une la demande', async () => {
    await creer(CHAUD);
    await creer({ ...CHAUD, measure: 'humidity', above: 65 });
    Object.assign(air.salon, { temperature: 28, humidity: 80 });
    await passer(1.5);
    air.salon.temperature = 20;
    await passer(2);
    assert.deepEqual(allumees(), ['ventilateur']);
    air.salon.humidity = 50;
    await passer(2);
    assert.deepEqual(allumees(), []);
});

test('à la main : ce qui est allumé le reste, ce qui est éteint ne repart qu’à la prochaine fois', async () => {
    await creer(CHAUD);
    await basculer(true);
    air.salon.temperature = 28;
    await passer(2);
    air.salon.temperature = 22;
    await passer(2);
    assert.deepEqual(allumees(), ['ventilateur']);
    await basculer(false);

    air.salon.temperature = 28;
    await passer(2);
    assert.deepEqual(allumees(), ['ventilateur']);
    // Par le bouton de la prise, puis par la page.
    for (const eteindre of [() => carte.press('ventilateur'), () => basculer(false)]) {
        await eteindre();
        await passer(5);
        assert.deepEqual(allumees(), []);
        await redemarrer();
        await passer(2);
        assert.deepEqual(allumees(), []);
        air.salon.temperature = 22;
        await passer(2);
        air.salon.temperature = 28;
        await passer(2);
        assert.deepEqual(allumees(), ['ventilateur']);
    }
});

test('capteur muet : dix minutes, puis la prise s’éteint', async () => {
    await creer(CHAUD);
    air.salon.temperature = 28;
    await passer(1.5);
    air.salon.temperature = null;
    await passer(9);
    assert.deepEqual(allumees(), ['ventilateur']);
    await passer(1.5);
    assert.deepEqual(allumees(), []);
    assert.deepEqual((await lignes()).at(-1), ['Éteint : Ventilateur', 'Règle : plus aucune mesure (Salon)']);
});

test('redémarrage de l’API : ce que la règle avait allumé s’éteint encore ; coupure de courant : il repart', async () => {
    await creer(CHAUD);
    air.salon.temperature = 28;
    await passer(1.5);
    await redemarrer();
    air.salon.temperature = 22;
    await passer(1.5);
    assert.deepEqual(allumees(), []);

    air.salon.temperature = 28;
    await passer(1.5);
    await passer(1, false);
    // La carte revient, relais ouverts.
    carte = brancher();
    await passer(0.5);
    assert.deepEqual(allumees(), ['ventilateur']);
    assert.equal((await lignes()).filter(([text]) => text.startsWith('Allumé')).length, 2);
});

test('règle désactivée, supprimée ou changée : ce qu’elle avait allumé s’éteint', async () => {
    const { id } = await creer(CHAUD);
    air.salon.temperature = 28;
    await passer(1.5);
    await appeler('PUT', `/air/${id}`, { ...CHAUD, isEnabled: false });
    await passer(0.5);
    assert.deepEqual(allumees(), []);
    assert.deepEqual((await lignes()).at(-1), ['Éteint : Ventilateur', 'Règle arrêtée']);
    await appeler('PUT', `/air/${id}`, CHAUD);
    await passer(1.5);
    assert.deepEqual(allumees(), ['ventilateur']);
    // Un seuil encore dépassé ne coupe rien ; relevé au-dessus de la mesure, il éteint.
    await appeler('PUT', `/air/${id}`, { ...CHAUD, above: 27 });
    await passer(0.5);
    assert.deepEqual(allumees(), ['ventilateur']);
    await appeler('PUT', `/air/${id}`, { ...CHAUD, above: 30 });
    await passer(0.5);
    assert.deepEqual(allumees(), []);
    await appeler('PUT', `/air/${id}`, CHAUD);
    await passer(1.5);
    await appeler('DELETE', `/air/${id}`);
    await passer(0.5);
    assert.deepEqual(allumees(), []);
});

test('mode absence : tout s’éteint au départ, la règle se tait, et reprend au retour', async () => {
    await creer(CHAUD);
    await basculer(true, 'deshumidificateur');
    air.salon.temperature = 28;
    await passer(1.5);
    assert.deepEqual(allumees(), ['ventilateur', 'deshumidificateur']);
    assert.equal((await appeler('PUT', '/absence', { isActive: true })).status, 200);
    await passer(0.5);
    assert.deepEqual(allumees(), []);
    await passer(5);
    await redemarrer();
    await passer(5);
    assert.deepEqual(allumees(), []);
    // Qui vient arroser les plantes peut allumer, redémarrage compris.
    await basculer(true);
    await passer(1);
    await redemarrer();
    await passer(1);
    assert.deepEqual(allumees(), ['ventilateur']);
    await basculer(false);
    await passer(1);
    assert.deepEqual((await lignes()).filter(([text]) => text.startsWith('Éteint')),
        [['Éteint : Ventilateur', 'Au départ'], ['Éteint : Déshumidificateur', 'Au départ']]);

    await appeler('PUT', '/absence', { isActive: false });
    await passer(0.5);
    assert.deepEqual(allumees(), ['ventilateur']);
});

test('mode absence : une carte débranchée au départ éteint à son retour', async () => {
    await basculer(true);
    await appeler('PUT', '/absence', { isActive: true });
    await passer(3, false);
    assert.deepEqual(allumees(), ['ventilateur']);
    await passer(0.5);
    assert.deepEqual(allumees(), []);
});

test('pause de la pièce : la règle n’allume ni n’éteint, puis reprend', async () => {
    const { id } = await creer(HUMIDE);
    assert.deepEqual((await lire('/regles')).rooms, [{ room: 'Salle de bain', minutesLeft: null, regles: [id] }]);
    const pause = (minutes) => appeler('PUT', '/regles/pause', { room: 'Salle de bain', minutes });
    assert.equal((await pause(10)).status, 200);
    air.bain.humidity = 80;
    await passer(5);
    assert.deepEqual(allumees(), []);
    await passer(5.5);
    assert.deepEqual(allumees(), ['deshumidificateur']);
    await pause(10);
    air.bain.humidity = 50;
    await passer(5);
    assert.deepEqual(allumees(), ['deshumidificateur']);
    await pause(null);
    await passer(0.5);
    assert.deepEqual(allumees(), []);
});

test('éteindre demandé à l’appli, ordre perdu : la prise reste à la règle, qui l’éteint une fois la pièce redescendue', async () => {
    await creer(CHAUD);
    air.salon.temperature = 28;
    await passer(1.5);
    // La carte ne vient pas chercher l'ordre.
    assert.equal((await commander(false)).status, 202);
    await Air.run(false);
    await passer(0.5, false);
    await passer(1);
    assert.deepEqual(allumees(), ['ventilateur']);
    air.salon.temperature = 22;
    await passer(1.5);
    assert.deepEqual(allumees(), []);
});

test('éteindre demandé juste avant de partir, ordre perdu : la prise s’éteint au retour de la carte', async () => {
    await basculer(true);
    await commander(false);
    await appeler('PUT', '/absence', { isActive: true });
    await Air.run(true);
    await passer(1, false);
    await passer(0.5);
    assert.deepEqual(allumees(), []);
});

test('capteur muet et API redémarrée : le silence d’avant compte, avec une minute pour laisser revenir la carte', async () => {
    await creer(CHAUD);
    air.salon.temperature = 28;
    await passer(1.5);
    air.salon.temperature = null;
    await passer(8);
    await redemarrer();
    await passer(1);
    assert.deepEqual(allumees(), ['ventilateur']);
    await passer(1.5);
    assert.deepEqual(allumees(), []);
    // Arrêtée une heure : pas éteinte avant d'avoir réécouté.
    air.salon.temperature = 28;
    await passer(1.5);
    air.salon.temperature = null;
    await passer(3);
    mock.timers.tick(60 * MINUTE);
    await redemarrer();
    air.salon.temperature = 28;
    await passer(3);
    assert.deepEqual(allumees(), ['ventilateur']);
    assert.equal((await lignes()).filter(([text]) => text.startsWith('Éteint')).length, 1);
});

test('coupure de courant, et la pièce est redescendue pendant ce temps : rien ne se rallume, rien au journal', async () => {
    await creer(CHAUD);
    air.salon.temperature = 28;
    await passer(1.5);
    for (const temperature of [22, null]) {
        await passer(1, false);
        carte = brancher();
        air.salon.temperature = temperature;
        await passer(0.5);
        assert.deepEqual(allumees(), []);
        await passer(12);
        assert.deepEqual(allumees(), []);
        assert.equal((await lignes()).length, 1);
    }
});

test('coupure de courant pendant une pause : rallumée à la main, la prise le reste', async () => {
    await creer(CHAUD);
    air.salon.temperature = 28;
    await passer(1.5);
    await appeler('PUT', '/regles/pause', { room: 'Salon', minutes: 10 });
    await passer(1, false);
    carte = brancher();
    await passer(1);
    assert.deepEqual(allumees(), []);
    carte.press('ventilateur');
    air.salon.temperature = 22;
    await passer(15);
    assert.deepEqual(allumees(), ['ventilateur']);
});

test('API redémarrée pendant une pause, capteur muet : la pause de sa pièce tient, celle d’une autre ne retient rien', async () => {
    const [ventilateur, deshumidificateur] = PLUGS;
    // La prise est dans une autre pièce que le capteur, sur une autre carte.
    const loin = new SimulatedCard({ url, key: KEY, id: 'loin', lamps: [], sensors: [], plugs: [{ ...ventilateur, room: 'Couloir' }] });
    carte = brancher([deshumidificateur]);
    await loin.sync();
    await creer({ ...CHAUD, plug: { card: 'loin', id: 'ventilateur' } });
    const vivre = async (minutes, avecCapteur = true) => {
        for (let i = 0; i < minutes * 20; i++) {
            mock.timers.tick(3000);
            await loin.sync();
            if (avecCapteur) await carte.sync();
            await Air.run(false);
            await loin.sync();
        }
    };
    air.salon.temperature = 28;
    await vivre(1.5);
    assert.equal(loin.plugs[0].isActive, true);
    const pause = (minutes) => appeler('PUT', '/regles/pause', { room: 'Salon', minutes });
    await pause(30);
    await redemarrer();
    Capteur.forget('demo', 'salon');
    // Au-delà des dix minutes de silence.
    await vivre(12, false);
    assert.equal(loin.plugs[0].isActive, true);
    await pause(null);
    await appeler('PUT', '/regles/pause', { room: 'Salle de bain', minutes: 30 });
    await vivre(0.2, false);
    assert.equal(loin.plugs[0].isActive, false);
});

const pourquoi = async (id = 'ventilateur') => (await lire('/lumos')).prises.find((prise) => prise.id === id).running;
const MAIN = { by: 'hand', measure: null, room: null, isPaused: false };

test('pourquoi elle tourne : la règle, la pièce de son capteur et depuis quand, redémarrage compris', async () => {
    const { id } = await creer({ ...CHAUD, plug: { card: 'demo', id: 'ventilateur' }, sensor: HUMIDE.sensor, measure: 'humidity', above: 65 });
    air.bain.humidity = 80;
    await passer(1.5);
    const regle = { by: 'rule', measure: 'humidity', room: 'Salle de bain', isPaused: false };
    assert.deepEqual(await pourquoi(), { ...regle, minutes: 0 });
    await passer(40);
    assert.deepEqual(await pourquoi(), { ...regle, minutes: 40 });
    await redemarrer();
    assert.deepEqual((await lire('/lumos')).prises, []);
    await passer(5);
    assert.deepEqual(await pourquoi(), { ...regle, minutes: 45 });
    // Redescendue pendant une pause : ce n'est plus l'humidité qui la fait tourner.
    await appeler('PUT', '/regles/pause', { room: 'Salle de bain', minutes: 30 });
    assert.equal((await pourquoi()).isPaused, false);
    air.bain.humidity = 50;
    await passer(2);
    assert.deepEqual(await pourquoi(), { ...regle, isPaused: true, minutes: 47 });
    await appeler('DELETE', `/air/${id}`);
    await passer(0.5);
    assert.equal(await pourquoi(), null);
});

test('pourquoi elle tourne : à la main, par l’appli ou le bouton, même si une règle la demande ensuite', async () => {
    await creer(CHAUD);
    await basculer(true);
    assert.deepEqual(await pourquoi(), { ...MAIN, minutes: 0 });
    air.salon.temperature = 28;
    await passer(3);
    assert.deepEqual(await pourquoi(), { ...MAIN, minutes: 3 });
    await basculer(false);
    assert.equal(await pourquoi(), null);
    // Rallumée, le compte repart.
    carte.press('ventilateur');
    await passer(1);
    assert.equal((await pourquoi()).by, 'hand');
    assert.equal((await pourquoi()).minutes, 0);
});

test('pourquoi elle tourne : à la voix, redémarrage compris', async () => {
    Prise.order('demo', 'ventilateur', { isActive: true }, 'voice');
    await echanger();
    await passer(2);
    assert.deepEqual(await pourquoi(), { ...MAIN, by: 'voice', minutes: 2 });
    await redemarrer();
    await passer(1);
    assert.deepEqual(await pourquoi(), { ...MAIN, by: 'voice', minutes: 3 });
});

test('pourquoi elle tourne : allumée sans que l’API le voie, pas de durée inventée ; carte muette, rien', async () => {
    await passer(1, false);
    carte.press('ventilateur');
    await passer(5);
    assert.deepEqual(await pourquoi(), { ...MAIN, minutes: null });
    await passer(1, false);
    assert.equal(await pourquoi(), null);
});

test('carte muette qui ne porte que des prises : elle prévient et les nomme', async () => {
    Lumos.clear();
    await Carte.clear();
    carte = new SimulatedCard({ url, key: KEY, id: 'prises', lamps: [], sensors: [], plugs: PLUGS });
    await carte.sync();
    await Carte.run();
    mock.timers.tick(11 * MINUTE);
    await Carte.run();
    const [alerte] = (await lire('/alertes')).alertes;
    assert.deepEqual([alerte.card, alerte.lamps.map(({ name }) => name)], ['prises', ['Ventilateur', 'Déshumidificateur']]);
    assert.equal((await appeler('DELETE', '/alertes/prises')).status, 204);
    assert.deepEqual((await lire('/lumos')).prises.filter(({ card }) => card === 'prises'), []);
});

const HEURE = 60;
const alertes = async () => (await lire('/alertes')).alertes;
const oubliees = async () => (await alertes()).filter(({ kind }) => kind === 'plug');
const regler = (hours) => appeler('PUT', '/alertes/prises', { hours });
const OUBLI = { card: 'demo', id: 'ventilateur', room: 'Salon', kind: 'plug', name: 'Ventilateur', label: 'toujours en marche', detail: 'à la main', isAtLeast: false, canForget: false };

test('prise oubliée : prévient après six heures, une seule fois, sans l’arrêter ; finit une fois éteinte', async () => {
    await basculer(true);
    const since = new Date().toISOString();
    await passer(6 * HEURE - 1);
    assert.deepEqual(await alertes(), []);
    await passer(1);
    assert.deepEqual(await alertes(), [{ ...OUBLI, since }]);
    await passer(2 * HEURE);
    assert.deepEqual(await alertes(), [{ ...OUBLI, since }]);
    assert.deepEqual(allumees(), ['ventilateur']);
    await basculer(false);
    await passer(0.5);
    assert.deepEqual(await alertes(), []);
    assert.deepEqual(await lignes(), [['Ventilateur (Salon) : toujours en marche', 'À la main, depuis plus de 6 h'], ["Ventilateur (Salon) : à l'arrêt", null]]);
    // Rallumée, le compte repart de zéro.
    await basculer(true);
    await passer(5 * HEURE);
    assert.deepEqual(await alertes(), []);
});

test('prise oubliée : à la voix aussi, jamais quand une règle la fait tourner', async () => {
    await creer(HUMIDE);
    await regler(1);
    air.bain.humidity = 80;
    Prise.order('demo', 'ventilateur', { isActive: true }, 'voice');
    await echanger();
    await passer(3 * HEURE);
    assert.deepEqual(allumees(), ['ventilateur', 'deshumidificateur']);
    assert.deepEqual((await alertes()).map(({ id, detail }) => [id, detail]), [['ventilateur', 'à la voix']]);
});

test('prise oubliée : reprise à une règle qui l’éteignait, elle compte à partir de là', async () => {
    await creer(CHAUD);
    await regler(1);
    air.salon.temperature = 29;
    await passer(2 * HEURE);
    air.salon.temperature = 22;
    // La règle vient de demander l'arrêt, la carte ne l'a pas encore suivi : quelqu'un la rallume.
    for (let i = 0; i < 12 && Prise.findAll()[0].wanted === null; i++) {
        mock.timers.tick(10_000);
        await carte.sync();
        await Air.run(false);
    }
    assert.deepEqual(Prise.findAll()[0].wanted, { isActive: false });
    await commander(true);
    await Air.run(false);
    await echanger();
    assert.deepEqual(allumees(), ['ventilateur']);
    await passer(HEURE - 1);
    assert.deepEqual(await alertes(), []);
    await passer(1.5);
    assert.deepEqual((await alertes()).map(({ id }) => id), ['ventilateur']);
});

test('prise oubliée : un redémarrage n’oublie ni le temps passé, ni l’alerte, et ne prévient pas deux fois', async () => {
    await basculer(true);
    const since = new Date().toISOString();
    await passer(4 * HEURE);
    await redemarrer();
    await passer(2 * HEURE);
    assert.deepEqual(await alertes(), [{ ...OUBLI, since }]);
    await redemarrer();
    // Avant même le retour de la carte.
    assert.deepEqual(await alertes(), [{ ...OUBLI, since }]);
    await passer(HEURE);
    assert.deepEqual(await alertes(), [{ ...OUBLI, since }]);
    assert.equal((await lignes()).length, 1);
});

test('prise oubliée : carte muette, rien d’affirmé ; à son retour, le temps du silence compte', async () => {
    await basculer(true);
    const since = new Date().toISOString();
    await passer(5 * HEURE);
    await passer(2 * HEURE, false);
    assert.deepEqual((await alertes()).map(({ kind }) => kind), ['card']);
    await redemarrer();
    await passer(0.5, false);
    assert.deepEqual((await alertes()).map(({ kind }) => kind), ['card']);
    await passer(0.5);
    assert.deepEqual(await alertes(), [{ ...OUBLI, since }]);
    // Déjà dite, elle se cache avec la carte et revient avec elle, sans autre ligne au journal.
    await passer(5, false);
    assert.equal((await oubliees()).length, 1);
    await passer(6, false);
    assert.deepEqual((await alertes()).map(({ kind }) => kind), ['card']);
    await passer(0.5);
    assert.deepEqual(await alertes(), [{ ...OUBLI, since }]);
    assert.equal((await lignes()).filter(([text]) => text.endsWith('toujours en marche')).length, 1);
    // Revenue éteinte d'une coupure de courant.
    await passer(1, false);
    carte = brancher();
    await passer(0.5);
    assert.deepEqual([await alertes(), (await lignes()).at(-1)], [[], ["Ventilateur (Salon) : à l'arrêt", null]]);
});

test('prise oubliée : carte muette puis oubliée, ou qui ne porte plus la prise : l’alerte s’en va sans rien inventer', async () => {
    await regler(1);
    await basculer(true);
    await passer(HEURE + 1);
    assert.equal((await oubliees()).length, 1);
    carte = brancher([PLUGS[1]]);
    await passer(0.5);
    assert.deepEqual(await alertes(), []);
    carte = brancher();
    await passer(0.5);
    await basculer(true);
    await passer(HEURE + 1);
    await passer(11, false);
    assert.equal((await appeler('DELETE', '/alertes/demo')).status, 204);
    await passer(1, false);
    assert.deepEqual(await alertes(), []);
    assert.ok(!(await lignes()).some(([text]) => text.endsWith("à l'arrêt")));
});

test('prise oubliée : déjà en marche quand l’API la découvre, « au moins » depuis cet instant', async () => {
    await passer(1, false);
    carte.press('ventilateur');
    await passer(6 * HEURE + 1);
    const [alerte] = await alertes();
    assert.deepEqual([alerte.id, alerte.isAtLeast], ['ventilateur', true]);
});

test('prise oubliée : la durée se règle, se coupe, tient à un redémarrage ; refus', async () => {
    assert.deepEqual((await lire('/alertes')).prises, { hours: 6 });
    await basculer(true);
    await passer(2 * HEURE + 1);
    const res = await regler(2);
    assert.deepEqual([res.status, await res.json()], [200, { hours: 2 }]);
    assert.equal((await alertes()).length, 1, 'aussitôt');
    // Plus longue, ou coupée : l'alerte s'en va sans dire « à l'arrêt ».
    await regler(3);
    assert.deepEqual(await alertes(), []);
    await regler(null);
    await redemarrer();
    assert.deepEqual((await lire('/alertes')).prises, { hours: null });
    await passer(6 * HEURE);
    assert.deepEqual(await alertes(), []);
    assert.deepEqual(await lignes(), [['Ventilateur (Salon) : toujours en marche', 'À la main, depuis plus de 2 h']]);
    for (const hours of [0, 73, 1.5, '6', undefined, { $gt: 0 }]) assert.equal((await regler(hours)).status, 400, String(hours));
    assert.equal((await appeler('PUT', '/alertes/prises', { hours: 6 }, false)).status, 401);
    assert.deepEqual((await lire('/alertes')).prises, { hours: null });
});

test('éteinte par une ambiance alors qu’une règle la demande : elle attend la fois suivante, comme éteinte à la main', async () => {
    await creer(CHAUD);
    const { id } = await Ambiance.create({ name: 'Bonne nuit', lamps: [], plugsOff: [CHAUD.plug] });
    air.salon.temperature = 28;
    await passer(3);
    assert.deepEqual(allumees(), ['ventilateur']);
    assert.equal((await appeler('POST', `/ambiances/${id}/launch`)).status, 202);
    await echanger();
    assert.deepEqual(allumees(), []);
    await passer(20);
    assert.deepEqual(allumees(), [], 'la pièce est restée trop chaude');
    air.salon.temperature = 22;
    await passer(3);
    air.salon.temperature = 28;
    await passer(3);
    assert.deepEqual(allumees(), ['ventilateur']);
    await Ambiance.clear();
});

test('oubliée, puis éteinte par une ambiance : l’alerte finit, le journal dit l’ambiance et l’arrêt', async () => {
    const { id } = await Ambiance.create({ name: 'Bonne nuit', lamps: [], plugsOff: [CHAUD.plug] });
    await Oubli.replace({ hours: 1 });
    await basculer(true);
    await passer(61);
    assert.equal(Oubli.findAll().length, 1);
    await appeler('POST', `/ambiances/${id}/launch`);
    await echanger();
    await passer(1);
    assert.deepEqual([allumees(), Oubli.findAll()], [[], []]);
    assert.deepEqual((await lignes()).slice(-2).map(([text]) => text), ['Ambiance « Bonne nuit » lancée', 'Ventilateur (Salon) : à l\'arrêt']);
    await Ambiance.clear();
});
