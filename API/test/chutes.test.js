// Une pièce qui se refroidit d'un coup, comme fenêtre restée ouverte : une base, une carte simulée ; seule l'heure est simulée, `passer(minutes)` l'avance en échangeant chaque minute.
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
const Fenetre = require('../src/models/fenetre.model');
const Journal = require('../src/models/journal.model');
const Lumos = require('../src/models/lumos.model');
const User = require('../src/models/user.model');
const { answer } = require('../src/voix/repondre');
const { SimulatedCard } = require('../scripts/carte-simulee');

const MINUTE = 60_000;
const DEBUT = Date.parse('2030-01-15T11:00:00Z');

let mongo, server, url, carte, mesures;
User.trust({ x: false });

before(async () => {
    mongo = await MongoMemoryServer.create();
    await mongoose.connect(mongo.getUri('test'));
    await Promise.all([Alerte.init(), Capteur.init(), Fenetre.init(), Journal.init()]);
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

beforeEach(async () => {
    mock.timers.setTime(DEBUT);
    Lumos.clear();
    await Promise.all([Alerte, Capteur, Fenetre, Journal].map((modele) => modele.clear()));
    mesures = { temperature: 20, humidity: 45 };
    carte = new SimulatedCard({ url, key: KEY, id: 'demo', sensors: [{ id: 'cave', room: 'Cave', read: () => ({ ...mesures }) }] });
    await carte.sync();
    await Alerte.run();
});

const appeler = (method = 'GET', chemin = '', corps, connecte = true) => fetch(`${url}/api/v1/alertes${chemin}`, {
    method,
    headers: {
        ...(corps !== undefined && { 'Content-Type': 'application/json' }),
        ...(connecte && { Authorization: `Bearer ${jwt.sign({ id: 'x', isAdmin: false, expiresAt: Date.now() + 86_400_000 }, SECRET)}` }),
    },
    body: corps && JSON.stringify(corps),
});
const lire = async () => (await appeler()).json();
const alertes = async () => (await lire()).alertes.filter(({ kind }) => kind === 'drop').map(({ detail }) => detail);
const regler = (maxDrop) => appeler('PUT', '/demo/cave', { minTemperature: null, maxTemperature: null, maxHumidity: null, maxDrop });
const iso = (minutes) => new Date(DEBUT + minutes * MINUTE).toISOString();
async function lignes() {
    await Journal.flush();
    const { events } = await Journal.read({ id: 'x', isAdmin: true });
    return events.map(({ text, how, problem }) => [text, how, problem]).reverse();
}
async function passer(minutes, { echange = true } = {}) {
    for (let i = 0; i < minutes; i++) {
        mock.timers.tick(MINUTE);
        if (echange) await carte.sync();
        await Alerte.run();
    }
}
// L'API redémarre : la mémoire est perdue, la base reste.
async function redemarrer() {
    await Capteur.flush();
    await Alerte.flush();
    await Fenetre.flush();
    Lumos.clear();
    Capteur.forget('demo', 'cave');
    await Alerte.load();
}

// La température va jusque-là, un peu chaque minute.
async function aller(vers, minutes, options) {
    const depart = mesures.temperature;
    for (let i = 1; i <= minutes; i++) {
        mesures.temperature = Math.round((depart + (vers - depart) * i / minutes) * 10) / 10;
        await passer(1, options);
    }
}
beforeEach(() => regler(3));

test('fenêtre restée ouverte : prévient dix minutes après, une seule fois, puis dit que la température remonte', async () => {
    await passer(40);
    await aller(16, 10);
    assert.deepEqual(await alertes(), [], '3 °C perdus depuis 2 minutes : peut-être quelqu’un qui aère');
    await passer(7);
    assert.deepEqual(await alertes(), []);
    await passer(1);
    const [alerte] = (await lire()).alertes;
    assert.deepEqual({ ...alerte, since: null }, { card: 'demo', id: 'cave', room: 'Cave', kind: 'drop', label: 'fenêtre peut-être ouverte', detail: 'de 20 °C à 16 °C', since: null, canForget: false });
    assert.ok(alerte.since >= iso(40) && alerte.since <= iso(43), `depuis le début de la chute : ${alerte.since}`);
    // La pièce se stabilise au froid : la fenêtre est toujours ouverte.
    await aller(9, 60);
    await passer(180);
    assert.deepEqual(await alertes(), ['de 20 °C à 9 °C']);
    assert.equal((await lire()).alertes[0].since, alerte.since, 'la même alerte');
    mesures.temperature = 9.9;
    await passer(1);
    assert.deepEqual(await alertes(), ['de 20 °C à 9,9 °C']);
    mesures.temperature = 10;
    await passer(60);
    assert.deepEqual(await alertes(), []);
    assert.deepEqual(await lignes(), [['Cave : fenêtre peut-être ouverte', 'de 20 °C à 16 °C', null], ['Cave : la température remonte', '10 °C', null]]);
});

test('aérer dix minutes, une nuit qui refroidit lentement, une soirée d’été : rien', async () => {
    await passer(40);
    for (let i = 0; i < 3; i++) {
        await aller(16, 10);
        await aller(19, 8);
        await passer(5);
    }
    await aller(20, 5);
    await passer(40);
    await aller(8, 180);
    await passer(60);
    mesures.temperature = 29;
    await passer(40);
    await aller(19, 25);
    await passer(60);
    assert.deepEqual([await alertes(), await lignes()], [[], []]);
});

test('une mesure folle ne fait ni une chute, ni son point de départ', async () => {
    await passer(20);
    mesures.temperature = 45;
    mock.timers.tick(20_000);
    await carte.sync();
    await Alerte.run();
    mesures.temperature = 20;
    mock.timers.tick(1000);
    await carte.sync();
    await Alerte.run();
    await passer(40);
    assert.deepEqual(await alertes(), []);
});

test('le seuil se règle, se coupe, et une page d’avant ne le change pas', async () => {
    assert.equal((await lire()).seuils[0].maxDrop, 3);
    await regler(5);
    await passer(40);
    await aller(16, 10);
    await passer(60);
    assert.deepEqual(await alertes(), [], '4 °C seulement');
    mesures.temperature = 20;
    await passer(40);
    await regler(2.5);
    await aller(17, 10);
    await passer(15);
    assert.deepEqual(await alertes(), ['de 20 °C à 17 °C']);
    await appeler('PUT', '/demo/cave', { minTemperature: null, maxTemperature: null, maxHumidity: null });
    assert.deepEqual([(await lire()).seuils[0].maxDrop, (await alertes()).length], [2.5, 1]);
    await regler(3.5);
    assert.deepEqual(await alertes(), [], 'le seuil a bougé, pas la pièce');
    await regler(1);
    await passer(20);
    assert.equal((await lignes()).length, 2, 'encore froid : elle prévient à nouveau');
    await regler(null);
    assert.deepEqual(await alertes(), []);
    await passer(60);
    assert.ok((await lignes()).every(([text]) => text === 'Cave : fenêtre peut-être ouverte'), 'jamais « remonte »');
    for (const faux of [0, 0.9, 11, '3', true]) assert.equal((await regler(faux)).status, 400, String(faux));
    assert.equal((await lire()).seuils[0].maxDrop, null);
});

test('l’API redémarre : la chaleur d’avant, le compte et l’alerte tiennent ; une chute finie ne revient pas', async () => {
    await passer(40);
    mesures.temperature = 19.9;
    await passer(5);
    await redemarrer();
    mesures.temperature = 16;
    await passer(6);
    await redemarrer();
    await passer(4);
    assert.deepEqual(await alertes(), []);
    await passer(1);
    assert.equal((await alertes()).length, 1, 'le compte n’est pas reparti');
    const { since } = (await lire()).alertes[0];
    mesures.temperature = 14;
    await passer(3);
    await redemarrer();
    await passer(1);
    assert.deepEqual((await lire()).alertes.map((alerte) => [alerte.since, alerte.detail]), [[since, 'de 20 °C à 14 °C']]);
    mesures.temperature = 15;
    await passer(1);
    assert.deepEqual(await alertes(), []);
    await redemarrer();
    await passer(30);
    assert.deepEqual((await lignes()).map(([text]) => text), ['Cave : fenêtre peut-être ouverte', 'Cave : la température remonte']);
});

test('capteur muet : l’alerte se cache, puis reprend ou finit sans être annoncée deux fois ; pas encore annoncée, le compte repart', async () => {
    await passer(40);
    mesures.temperature = 15;
    await passer(3);
    await passer(40, { echange: false });
    await passer(30);
    assert.deepEqual(await alertes(), [], 'plus personne ne sait quand elle a refroidi');
    mesures.temperature = 20;
    await passer(40);
    mesures.temperature = 15;
    await passer(12);
    assert.equal((await alertes()).length, 1);
    await passer(15, { echange: false });
    assert.deepEqual(await alertes(), []);
    await passer(1);
    assert.deepEqual(await alertes(), ['de 20 °C à 15 °C']);
    await passer(15, { echange: false });
    mesures.temperature = 18;
    await passer(1);
    assert.deepEqual((await lignes()).map(([text]) => text).filter((text) => !/capteur/.test(text)), ['Cave : fenêtre peut-être ouverte', 'Cave : la température remonte']);
});

test('un capteur enregistré avant cette alerte prend le seuil par défaut', async () => {
    await Alerte.flush();
    await mongoose.model('surveillances').updateOne({ id: 'cave' }, { $unset: { maxDrop: '', drop: '', steadyFrom: '' } });
    await redemarrer();
    assert.equal((await lire()).seuils[0].maxDrop, 3);
    await passer(40);
    mesures.temperature = 15;
    await passer(12);
    assert.equal((await alertes()).length, 1);
});

// La réponse à « est-ce que la fenêtre de la cave est ouverte ? » ; asked : 'well', « … est fermée ? ».
const demander = async (asked = 'any', span) => (await answer({ type: 'question', about: 'windows', asked, ...(span && { span }), sensors: [{ card: 'demo', id: 'cave', room: 'Cave' }] }, { isAdmin: false })).done;

test('à la voix, la fenêtre d’une pièce : rien vu, chute récente, alerte, puis remontée', async () => {
    assert.equal(await demander(), 'Je ne vois pas les fenêtres, seulement la température. Cave : 20 °C, pas de chute depuis 12 h, pas de mesure juste avant.');
    await passer(40);
    const RIEN = 'Je ne vois pas les fenêtres, seulement la température. Cave : 20 °C, pas de chute ces 30 dernières minutes.';
    assert.equal(await demander(), RIEN);
    assert.equal(await demander('well'), RIEN, 'jamais « elle est fermée »');
    await aller(16, 8);
    assert.match(await demander(), /^Peut-être\. Cave : la température a chuté à partir de 12 h 4\d \(de 20 °C à 16 °C\) et n'est pas remontée\. C'est récent : peut-être juste pour aérer\.$/);
    await passer(30);
    assert.deepEqual(await alertes(), ['de 20 °C à 16 °C']);
    // Bien plus tard, la chute a quitté les 30 dernières minutes, pas la réponse.
    await passer(90);
    assert.match(await demander(), /^Peut-être\. Cave : .*\(de 20 °C à 16 °C\) et n'est pas remontée\.$/);
    assert.match(await demander('well'), /^Peut-être pas\. Cave : /);
    await redemarrer();
    await passer(1);
    assert.match(await demander(), /^Peut-être\. Cave : /, 'un redémarrage n’oublie pas la chute');
    await aller(18, 4);
    assert.match(await demander(), /^Je ne vois pas les fenêtres, seulement la température\. Cave : 1[78](,\d)? °C, la température est remontée à 14 h 5\d, pas de chute depuis\.$/);
});

test('à la voix, la fenêtre d’une pièce au chaud ou au seuil coupé : la chute se dit, même sans alerte', async () => {
    mesures.temperature = 25;
    await passer(40);
    await aller(20, 10);
    await passer(12);
    assert.deepEqual(await alertes(), []);
    assert.match(await demander(), /^Peut-être\. Cave : la température a chuté à partir de 12 h 4\d \(de 25 °C à 20 °C\) et n'est pas remontée\. À 19 °C ou plus, ce peut être aussi /);
    await regler(null);
    await passer(40);
    await aller(15, 10);
    await passer(12);
    assert.deepEqual(await alertes(), []);
    assert.match(await demander(), /^Peut-être\. Cave : la température a chuté à partir de 13 h \d+ \(de 20 °C à 15 °C\) et n'est pas remontée\.$/);
});

test('à la voix, la fenêtre d’une pièce au capteur muet : ne sait pas, et dit ce qu’il voyait avant', async () => {
    await passer(40);
    await passer(3, { echange: false });
    assert.equal(await demander(), 'Je ne sais pas. Cave : le capteur ne répond pas en ce moment.');
    await passer(1);
    await aller(16, 8);
    await passer(12);
    assert.equal((await alertes()).length, 1);
    await passer(12, { echange: false });
    assert.match(await demander(), /^Je ne sais pas\. Cave : le capteur ne répond plus depuis 13 h \d+\. Avant, la température a chuté à partir de 12 h 4\d \(de 20 °C à 16 °C\)\.$/);
    await redemarrer();
    assert.match(await demander(), /^Je ne sais pas\. Cave : .* Avant, la température a chuté /);
    await Alerte.clear();
    assert.equal(await demander(), 'Je ne sais pas. Cave : le capteur ne répond pas en ce moment.', 'un capteur pas encore suivi');
});

// Il est midi à la maison au début : 13 h 00 après une heure. `jusqua(heure)` y va sans rien changer.
const jusqua = (heure) => passer((Date.parse(heure) - Date.now()) / MINUTE);

test('à la voix, une fenêtre restée ouverte cette nuit, aujourd’hui ou hier : ce que la courbe montre, la même chose un redémarrage plus tard', async () => {
    await jusqua('2030-01-16T01:00:00Z');
    await aller(16, 10);
    await passer(50);
    assert.match(await demander('any', 'night'), /^Peut-être\. Cette nuit, depuis 22 h\. Cave : la température a chuté depuis 2 h 0\d sans remonter \(de 20 °C à 16 °C\)\.$/);
    await aller(20, 5);
    await jusqua('2030-01-16T09:00:00Z');
    const NUIT = /^Peut-être\. Cette nuit, de 22 h à 8 h\. Cave : la température a chuté de 2 h 0\d à 3 h 02 \(de 20 °C à 16 °C\)\.$/;
    assert.match(await demander('any', 'night'), NUIT);
    assert.match(await demander('well', 'night'), /^Peut-être pas\. Cette nuit, /);
    assert.match(await demander('any', 'today'), /^Peut-être\. Aujourd'hui, depuis minuit\. Cave : la température a chuté de 2 h 0\d à 3 h 02 /);
    const HIER = "Je ne vois pas les fenêtres, seulement la température. Hier, de minuit à minuit. Cave : aucune chute durable de la température. Pas de mesure de minuit à 12 h.";
    assert.equal(await demander('any', 'yesterday'), HIER);
    assert.equal(await demander('well', 'yesterday'), HIER, 'jamais « elle était fermée »');
    await redemarrer();
    assert.match(await demander('any', 'night'), NUIT, 'pas encore réentendu : son passé reste');
});

test('à la voix, le passé d’une fenêtre : à cheval sur minuit, plusieurs fois, récente, toujours ouverte', async () => {
    await jusqua('2030-01-15T22:30:00Z');
    await aller(16, 10);
    await passer(60);
    await aller(20, 5);
    assert.match(await demander('any', 'today'), /^Peut-être\. Aujourd'hui, depuis minuit\. Cave : la température a chuté du mardi 15 janvier, 23 h 3\d, à 0 h 42 \(de 20 °C à 16 °C\)\.$/);
    assert.match(await demander('any', 'yesterday'), /Cave : la température a chuté de 23 h 3\d à 0 h 42 \(de 20 °C à 16 °C\)\./);
    for (let i = 0; i < 4; i++) {
        await passer(40);
        await aller(16, 5);
        await passer(20);
        await aller(20, 5);
    }
    assert.match(await demander('any', 'night'), /^Peut-être\. .* a chuté (de \d+ h( \d+)? à \d h( \d+)? \(de 20 °C à 16 °C\)(, | et )){3}2 autres fois\.$/);
    await passer(40);
    await aller(16, 5);
    assert.match(await demander('any', 'today'), / 2 autres fois\. En ce moment, la température a chuté à partir de \d h \d+ \(de 20 °C à 16 °C\) et n'est pas remontée\. C'est récent/);
    await jusqua('2030-01-17T07:30:00Z');
    assert.match(await demander('any', 'night'), /^Peut-être\. Cette nuit, de 22 h à 8 h\. Cave : la température a chuté depuis le mercredi 16 janvier, \d h \d+ sans remonter \(de 20 °C à 16 °C\)\.$/);
});

test('à la voix, le passé d’une fenêtre que la maison n’a pas pu voir : trou de mesure, pièce chaude, seuil coupé, aucune mesure', async () => {
    await passer(40);
    await aller(16, 10);
    await passer(12);
    await passer(60, { echange: false });
    assert.match(await demander('any', 'today'), /^Peut-être\. Aujourd'hui, depuis minuit\. Cave : la température a chuté de 12 h 4\d à 13 h 02 au moins, sans mesure ensuite \(de 20 °C à 16 °C\)\. Pas de mesure de minuit à 12 h et depuis 13 h 05\.$/);
    // Elle est remontée pendant le silence : personne ne sait quand, et le trou se dit toujours.
    mesures.temperature = 20;
    await passer(1);
    assert.match(await demander('any', 'today'), / à 14 h 03 \(de 20 °C à 16 °C\)\. Pas de mesure de minuit à 12 h et de 13 h 05 à 14 h\.$/);
    await jusqua('2030-01-16T01:00:00Z');
    await passer(60, { echange: false });
    await jusqua('2030-01-16T09:00:00Z');
    assert.equal(await demander('any', 'night'), 'Je ne vois pas les fenêtres, seulement la température. Cette nuit, de 22 h à 8 h. Cave : aucune chute durable de la température. Pas de mesure de 2 h 05 à 3 h.');
    // Au chaud, une chute ne s'annonce pas : la courbe n'en garde rien.
    await jusqua('2030-01-16T12:00:00Z');
    mesures.temperature = 25;
    await passer(40);
    await aller(20, 10);
    await passer(60);
    assert.match(await demander('any', 'today'), /^Je ne vois pas les fenêtres.* Cave : aucune chute durable de la température\. À 19 °C ou plus, une chute n'est pas gardée\. Pas de mesure de 2 h 05 à 3 h\.$/);
    await regler(null);
    assert.equal(await demander('any', 'yesterday').then((dit) => dit.slice(0, 12)), 'Peut-être. H', 'seuil coupé depuis : hier reste');
    assert.equal(await demander('any', 'today'), "Je ne sais pas. Aujourd'hui, depuis minuit. Cave : la surveillance des fenêtres y est coupée, aucune chute n'est gardée. Pas de mesure de 2 h 05 à 3 h.");
    await Promise.all([Capteur.clear(), Fenetre.clear()]);
    assert.equal(await demander('any', 'night'), 'Je ne sais pas. Cette nuit, de 22 h à 8 h. Cave : aucune mesure de température.');
});

test('à la voix, le passé de toutes les fenêtres : celle qui a chuté d’abord, les autres ensemble', async () => {
    carte = new SimulatedCard({ url, key: KEY, id: 'demo', sensors: [['cellier', 'Cellier'], ['cave', 'Cave'], ['grenier', 'Grenier']].map(([id, room]) => ({ id, room, read: () => (id === 'cave' ? { ...mesures } : { temperature: 15 }) })) });
    await jusqua('2030-01-16T01:00:00Z');
    await aller(16, 10);
    await passer(50);
    await aller(20, 5);
    const sensors = [['cellier', 'Cellier'], ['cave', 'Cave'], ['grenier', 'Grenier']].map(([id, room]) => ({ card: 'demo', id, room }));
    assert.match((await answer({ type: 'question', about: 'windows', asked: null, span: 'night', sensors }, { isAdmin: false })).done,
        /^Peut-être\. Cette nuit, depuis 22 h\. Cave : la température a chuté de 2 h 0\d à 3 h 02 \(de 20 °C à 16 °C\)\. Cellier et Grenier : aucune chute durable de la température\.$/);
});

// Ce que la courbe de la pièce montre : les moments où une fenêtre a semblé ouverte, en minutes depuis le début, [début, fin, de, à, dure encore].
async function fenetres(period = 'day') {
    const res = await fetch(`${url}/api/v1/capteurs/demo/cave/history?period=${period}`, {
        headers: { Authorization: `Bearer ${jwt.sign({ id: 'x', isAdmin: false, expiresAt: Date.now() + 86_400_000 }, SECRET)}` },
    });
    const minutes = (at) => (Date.parse(at) - DEBUT) / MINUTE;
    return (await res.json()).drops.map(({ from, to, high, low, isNow }) => [minutes(from), minutes(to), high, low, isNow]);
}

test('sur la courbe : la chute annoncée dès l’alerte, jusqu’à maintenant, puis de la chute à la remontée, la semaine aussi', async () => {
    await passer(40);
    assert.deepEqual(await fenetres(), []);
    await aller(16, 10);
    await passer(7);
    assert.deepEqual(await fenetres(), [], 'pas encore annoncée : peut-être quelqu’un qui aère');
    await passer(1);
    const { since } = (await lire()).alertes[0];
    const debut = (Date.parse(since) - DEBUT) / MINUTE;
    assert.deepEqual(await fenetres(), [[debut, 58, 20, 16, true]], 'comme l’alerte');
    await aller(14, 30);
    assert.deepEqual(await fenetres(), [[debut, 88, 20, 14, true]]);
    await aller(15, 5);
    assert.deepEqual(await alertes(), []);
    assert.deepEqual(await fenetres(), [[debut, 93, 20, 14, false]], 'finie à la remontée, sans attendre la base');
    await Fenetre.flush();
    assert.deepEqual(await fenetres(), [[debut, 93, 20, 14, false]], 'une seule fois, base comprise');
    await redemarrer();
    await passer(1);
    assert.deepEqual(await fenetres('week'), [[debut, 93, 20, 14, false]]);
    // Une seconde, le lendemain : la première n'est plus dans les 24 heures, mais reste dans la semaine.
    mesures.temperature = 20;
    await passer(24 * 60);
    await aller(16, 5);
    await passer(20);
    mesures.temperature = 18;
    await passer(1);
    const [seconde, ...autres] = await fenetres();
    assert.deepEqual([autres, seconde.slice(2)], [[], [20, 16, false]]);
    assert.ok(seconde[0] > 1500 && seconde[1] === seconde[0] + 25, `de la chute à la remontée : ${seconde}`);
    assert.deepEqual(await fenetres('week'), [[debut, 93, 20, 14, false], seconde]);
});

test('sur la courbe : rien pour qui aère dix minutes, ni au seuil changé ou coupé ; l’alerte gardée par un redémarrage y reste', async () => {
    await passer(40);
    await aller(16, 10);
    await aller(19, 8);
    await passer(40);
    assert.deepEqual(await fenetres(), []);
    mesures.temperature = 20;
    await passer(40);
    await aller(16, 10);
    await passer(10);
    const [[debut]] = await fenetres();
    await redemarrer();
    await passer(1);
    assert.deepEqual(await fenetres(), [[debut, (Date.now() - DEBUT) / MINUTE, 20, 16, true]]);
    await regler(5);
    assert.deepEqual(await fenetres(), [], 'le seuil a bougé : l’alerte s’en va, sans rien laisser');
    await regler(3);
    await passer(15);
    assert.equal((await fenetres()).length, 1, 'encore froid : elle prévient à nouveau');
    await regler(null);
    mesures.temperature = 20;
    await passer(40);
    assert.deepEqual(await fenetres(), []);
});

test('sur la courbe : capteur muet, la chute s’arrête à la dernière mesure ; base arrêtée à la remontée, elle est écrite après', async () => {
    await passer(40);
    await aller(16, 10);
    await passer(12);
    await passer(15, { echange: false });
    const [muette] = await fenetres();
    assert.deepEqual(muette.slice(1), [62, 20, 16, false], 'on ne sait rien de la suite');
    await passer(1);
    assert.deepEqual((await fenetres())[0].slice(1), [78, 20, 16, true]);
    // La base s'arrête, la température remonte, puis la base revient.
    const ecrire = mock.method(mongoose.model('fenetres'), 'bulkWrite', async () => { throw new Error('base arrêtée'); });
    const erreurs = mock.method(console, 'error', () => {});
    mesures.temperature = 18;
    await passer(1);
    await Fenetre.flush();
    assert.equal(erreurs.mock.calls.length, 1);
    assert.deepEqual((await fenetres())[0].slice(1), [79, 20, 16, false], 'en mémoire en attendant');
    ecrire.mock.restore();
    erreurs.mock.restore();
    await passer(2);
    await Fenetre.flush();
    assert.equal(await mongoose.model('fenetres').countDocuments(), 1);
    assert.deepEqual((await fenetres())[0].slice(1), [79, 20, 16, false]);
});
