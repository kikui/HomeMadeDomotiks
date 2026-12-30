// Ce que la maison va faire seule d'ici demain soir, avec une base et une vraie carte simulée ; seule l'heure est simulée.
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
const { momentOf } = require('../src/helpers/clock');
const Absence = require('../src/models/absence.model');
const Ambiance = require('../src/models/ambiance.model');
const Horaire = require('../src/models/horaire.model');
const Journal = require('../src/models/journal.model');
const Lumos = require('../src/models/lumos.model');
const Minuterie = require('../src/models/minuterie.model');
const Pause = require('../src/models/pause.model');
const Porte = require('../src/models/porte.model');
const Reveil = require('../src/models/reveil.model');
const Robot = require('../src/models/robot.model');
const User = require('../src/models/user.model');
const { SimulatedRobot } = require('../src/robots/simule');
const { SimulatedLock } = require('../src/serrures/simule');
const { SimulatedCard } = require('../scripts/carte-simulee');

const MINUTE = 60_000;
const HEURE = 60 * MINUTE;
// Un mardi d'hiver à midi, heure de Paris (UTC+1).
const MIDI = Date.parse('2030-01-15T11:00:00Z');
const TOUS = [1, 2, 3, 4, 5, 6, 7];
const PLAFOND = { card: 'demo', id: 'plafond' };
const BANDE = { card: 'demo', id: 'bande' };

let mongo, server, url, carte, robot, nuit, film;
User.trust({ x: false });

before(async () => {
    mongo = await MongoMemoryServer.create();
    await mongoose.connect(mongo.getUri('test'));
    await Ambiance.init();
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
    await Promise.all([Horaire, Reveil, Minuterie, Pause, Ambiance, Absence, Porte, Journal].map((model) => model.clear()));
    Porte.use(new SimulatedLock());
    robot = new SimulatedRobot();
    Robot.use(robot);
    carte = new SimulatedCard({ url, key: KEY, id: 'demo', sensors: [] });
    await carte.sync();
    nuit = await Ambiance.create({ name: 'Bonne nuit', lamps: [PLAFOND, BANDE].map((lamp) => ({ ...lamp, isActive: false })) });
    film = await Ambiance.create({ name: 'Soirée film', lamps: [{ ...PLAFOND, isActive: true }] });
});

const connexion = () => ({ Authorization: `Bearer ${jwt.sign({ id: 'x', isAdmin: false, expiresAt: Date.now() + HEURE }, SECRET)}` });
async function lire() {
    const res = await fetch(`${url}/api/v1/prevu`, { headers: connexion() });
    assert.equal(res.status, 200);
    return res.json();
}
// « 2030-01-15 23:00 horaire planned »
const resume = async () => (await lire()).events.map(({ day, time, kind, state }) => `${day} ${time} ${kind} ${state}`);
const lancer = (ambiance, time, modifs) => Horaire.create({ ambiance: ambiance.id, time, days: TOUS, ...modifs });
const lancerRobot = (time, days = TOUS) => Horaire.create({ action: 'robot', time, days });
const reveiller = (time, modifs) => Reveil.create({ lamp: BANDE, brightness: 80, minutes: 30, time, days: TOUS, ...modifs });
async function allumer(id) {
    Lumos.order('demo', id, { isActive: true });
    await carte.sync();
    await carte.sync();
}

test('rien de prévu ; sans connexion 401', async () => {
    assert.deepEqual(await lire(), { today: '2030-01-15', isAway: false, events: [] });
    assert.equal((await fetch(`${url}/api/v1/prevu`)).status, 401);
});

test('horaires, réveils, minuteries et pauses, dans l’ordre, avec de quoi les nommer', async () => {
    const bonneNuit = { kind: 'horaire', time: '23:00', state: 'planned', id: '', action: 'ambiance', ambiance: nuit.id, moment: '23:00' };
    bonneNuit.id = (await lancer(nuit, '23:00')).id;
    const { id: propre } = await lancerRobot('10:00', [3]);
    const { id: reveil } = await reveiller('07:00');
    await allumer('plafond');
    await Minuterie.create({ lamp: PLAFOND, minutes: 90 });
    await Pause.start('Salon', 180, {});
    assert.deepEqual(await lire(), { today: '2030-01-15', isAway: false, events: [
        { kind: 'minuterie', day: '2030-01-15', time: '13:30', state: 'planned', lamp: PLAFOND, room: null, plug: null },
        { kind: 'pause', day: '2030-01-15', time: '15:00', state: 'planned', room: 'Salon' },
        { ...bonneNuit, day: '2030-01-15', on: '2030-01-15' },
        { kind: 'reveil', day: '2030-01-16', time: '06:30', state: 'planned', id: reveil, on: '2030-01-16', lamp: BANDE, brightness: 80, until: '07:00' },
        { kind: 'horaire', day: '2030-01-16', time: '10:00', state: 'planned', id: propre, on: '2030-01-16', action: 'robot', ambiance: null, moment: '10:00' },
        { ...bonneNuit, day: '2030-01-16', on: '2030-01-16' },
    ] });
});

test('ce qui est annoncé arrive, à la minute dite, et rien d’autre', async () => {
    await lancer(film, 'sunset+15');
    await lancer(nuit, '23:00');
    await lancerRobot('10:00', [3]);
    await lancerRobot('sunrise-30', [2, 3]);
    await reveiller('07:00', { days: [3, 5] });
    // La nuit de mercredi à jeudi : la montée commence mercredi soir.
    await reveiller('00:15', { days: [4] });
    await allumer('plafond');
    await Minuterie.create({ lamp: PLAFOND, minutes: 90 });
    await Pause.start('Salon', 25 * 60 - 61, {});
    await Journal.clear();
    const NOMS = {
        horaire: ({ action, ambiance }) => (action === 'robot' ? 'Robot aspirateur lancé' : `Ambiance « ${ambiance === nuit.id ? 'Bonne nuit' : 'Soirée film'} » lancée`),
        reveil: () => 'Réveil en lumière : Bande LED',
        minuterie: () => 'Éteint : Plafonnier',
        pause: () => 'Pause des règles finie : Salon',
    };
    const annonce = (await lire()).events.map((event) => `${event.day} ${event.time} ${NOMS[event.kind](event)}`);
    assert.equal(annonce.length, 10, annonce.join('\n'));

    // Chaque minute jusqu'à demain, 23 h 59.
    for (let now = MIDI; now < Date.parse('2030-01-16T23:00:00Z'); now += MINUTE) {
        mock.timers.setTime(now);
        await carte.sync();
        await Horaire.run();
        Reveil.run();
        Minuterie.run();
        Pause.run();
        // La carte exécute l'ordre, et le confirme à l'échange suivant.
        await carte.sync();
    }
    const { events } = await Journal.read({ id: 'x', isAdmin: true });
    assert.deepEqual(events.map(({ at, text }) => `${momentOf(new Date(at))} ${text}`).sort(), annonce.toSorted());
    assert.deepEqual(annonce, annonce.toSorted((a, b) => (a.slice(0, 16) < b.slice(0, 16) ? -1 : 1)));
    // Et demain est devenu aujourd'hui : plus rien de passé, seulement la suite.
    assert.ok((await resume()).every((line) => line.includes(' rising') || line >= momentOf(Date.now())));
});

test('éteint, déjà passé, un autre jour ou après demain soir : pas annoncé', async () => {
    await lancer(nuit, '23:00', { isEnabled: false });
    await lancer(nuit, '22:00', { days: [4] });
    await reveiller('07:00', { isEnabled: false });
    // Commence jeudi à 0 h 00, une minute trop tard.
    await reveiller('00:30', { days: [4] });
    // L'heure d'aujourd'hui est passée : seulement demain.
    await lancer(film, '11:59');
    await lancer(film, '12:00');
    assert.deepEqual(await resume(), ['2030-01-16 11:59 horaire planned', '2030-01-16 12:00 horaire planned']);
});

test('soleil : l’heure de chaque jour, la nuit d’après comprise ; sans position, rien', async () => {
    await lancer(film, 'sunset+180', { days: [2] });
    await lancer(nuit, 'sunset');
    const [mardi, tard, mercredi] = (await lire()).events;
    assert.deepEqual([mardi.day, mercredi.day, mercredi.moment, tard.moment], ['2030-01-15', '2030-01-16', 'sunset', 'sunset+180']);
    // Le soleil se couche une à deux minutes plus tard chaque jour de janvier.
    assert.match(mardi.time, /^17:(19|2[0-3])$/);
    assert.ok(mercredi.time > mardi.time, `${mardi.time} puis ${mercredi.time}`);
    const { POSITION } = config;
    config.POSITION = null;
    try {
        assert.deepEqual(await resume(), []);
    } finally {
        config.POSITION = POSITION;
    }
});

test('réveil : jour sauté dit comme tel, une seule fois, puis en train de monter', async () => {
    await reveiller('07:00');
    Reveil.skipDay('2030-01-16', {});
    await Reveil.setOnce({ lamp: BANDE, moment: '2030-01-16 08:00' }, {});
    assert.deepEqual(await resume(), ['2030-01-16 06:30 reveil skipped', '2030-01-16 07:30 reveil planned']);

    mock.timers.setTime(Date.parse('2030-01-16T06:40:00Z'));
    await carte.sync();
    Reveil.run();
    await carte.sync();
    const [monte, demain] = (await lire()).events;
    // Il monte déjà : ce qui vient est son heure.
    assert.deepEqual([monte.time, monte.state, monte.until], ['08:00', 'rising', '08:00']);
    assert.deepEqual([demain.day, demain.time, demain.state], ['2030-01-17', '06:30', 'planned']);
});

test('carte muette ou robot empêché à l’heure dite : en retard, tant que la maison essaie', async () => {
    await lancerRobot('12:30');
    await reveiller('13:00');
    await allumer('plafond');
    await Minuterie.create({ lamp: PLAFOND, minutes: 30 });
    robot.block('Bloqué');
    // La carte ne répond plus depuis longtemps.
    mock.timers.setTime(MIDI + 32 * MINUTE);
    await Horaire.run();
    Reveil.run();
    Minuterie.run();
    const demain = ['2030-01-16 12:30 horaire planned', '2030-01-16 12:30 reveil planned'];
    assert.deepEqual(await resume(), [
        '2030-01-15 12:30 horaire late', '2030-01-15 12:30 reveil late', '2030-01-15 12:30 minuterie late', ...demain,
    ]);
    // Dix minutes après l'heure de chacun, elle renonce.
    mock.timers.setTime(MIDI + 41 * MINUTE);
    await Horaire.run();
    Reveil.run();
    Minuterie.run();
    assert.deepEqual(await resume(), ['2030-01-15 12:30 reveil late', ...demain]);
    mock.timers.setTime(MIDI + 70 * MINUTE);
    assert.deepEqual(await resume(), demain);
});

test('mode absence : ni horaire ni réveil ; la pause et la minuterie finissent quand même', async () => {
    await lancer(nuit, '23:00');
    await reveiller('07:00');
    await Pause.start('Salon', 60, {});
    await Absence.set({ isActive: true, cleans: false }, {});
    const { isAway, events } = await lire();
    assert.deepEqual([isAway, events.map(({ kind }) => kind)], [true, ['pause']]);
    await Absence.set({ isActive: false }, {});
    assert.equal((await lire()).events.length, 4);
});

test('changement d’heure : l’heure sautée part à 03:00, l’heure doublée à son premier passage, dans l’ordre réel', async () => {
    mock.timers.setTime(Date.parse('2030-03-30T11:00:00Z'));
    await lancer(nuit, '02:30');
    await lancerRobot('03:10');
    assert.deepEqual(await resume(), ['2030-03-31 03:00 horaire planned', '2030-03-31 03:10 horaire planned']);

    await Promise.all([Horaire.clear(), Reveil.clear()]);
    mock.timers.setTime(Date.parse('2030-10-26T10:00:00Z'));
    await lancer(nuit, '02:50');
    // La montée commence au second passage de 02:40, une demi-heure avant 03:10.
    await reveiller('03:10', { days: [7] });
    assert.deepEqual(await resume(), ['2030-10-27 02:50 horaire planned', '2030-10-27 02:40 reveil planned']);
});

test('horaire ou réveil sauté : reste dans la liste, dit comme tel, et se rétablit avec ce qu’elle donne', async () => {
    await lancer(nuit, '23:00');
    // Mercredi soir pour jeudi : le jour à sauter est celui de l'heure, pas celui de la première lueur.
    await reveiller('00:15', { days: [4] });
    const attendu = (etat) => [`2030-01-15 23:00 horaire ${etat}`, '2030-01-16 23:00 horaire planned', `2030-01-16 23:45 reveil ${etat}`];
    assert.deepEqual(await resume(), attendu('planned'));
    const [soir, , reveil] = (await lire()).events;
    assert.deepEqual([soir.on, reveil.on], ['2030-01-15', '2030-01-17']);
    for (const [isSkipped, etat] of [[true, 'skipped'], [false, 'planned'], [true, 'skipped']]) {
        for (const { kind, id, on } of [soir, reveil]) {
            const res = await fetch(`${url}/api/v1/${kind}s/${id}/skipped`, {
                method: 'PUT', headers: { ...connexion(), 'Content-Type': 'application/json' }, body: JSON.stringify({ day: on, isSkipped }),
            });
            assert.equal(res.status, 200);
        }
        assert.deepEqual(await resume(), attendu(etat));
        await Promise.all([Horaire.load(), Reveil.load()]);
        assert.deepEqual(await resume(), attendu(etat), 'après un redémarrage');
    }
    mock.timers.setTime(Date.parse('2030-01-15T22:00:00Z'));
    assert.ok(!(await resume()).some((line) => line.startsWith('2030-01-15')), 'l’heure passée, il n’y est plus');
});

test('l’API revient trois minutes après l’heure : ce qu’elle va encore faire est annoncé, en retard, avant même d’être tenté', async () => {
    await lancer(nuit, '12:30');
    await allumer('plafond');
    await Minuterie.create({ lamp: PLAFOND, minutes: 30 });
    mock.timers.setTime(MIDI + 33 * MINUTE);
    await Promise.all([Horaire.load(), Minuterie.load()]);
    await carte.sync();
    // Elle attend les cartes quelques secondes.
    await Horaire.run();
    Minuterie.run();
    assert.deepEqual(await resume(), ['2030-01-15 12:30 horaire late', '2030-01-15 12:30 minuterie late', '2030-01-16 12:30 horaire planned']);
    mock.timers.tick(Lumos.WAIT_CARDS_MS);
    await carte.sync();
    await Horaire.run();
    Minuterie.run();
    await carte.sync();
    assert.deepEqual(await resume(), ['2030-01-16 12:30 horaire planned']);
});

test('à l’heure dite, un horaire reste annoncé jusqu’à ce qu’il parte', async () => {
    await lancer(nuit, '12:30', { days: [2] });
    mock.timers.setTime(MIDI + 30 * MINUTE);
    assert.deepEqual(await resume(), ['2030-01-15 12:30 horaire planned']);
    await carte.sync();
    await Horaire.run();
    assert.deepEqual(await resume(), []);
});

test('réveil interrompu par une carte muette : passé son heure, il est en retard, plus en train de monter', async () => {
    await reveiller('13:00', { days: [2] });
    mock.timers.setTime(MIDI + 45 * MINUTE);
    await carte.sync();
    Reveil.run();
    await carte.sync();
    assert.deepEqual(await resume(), ['2030-01-15 13:00 reveil rising']);
    mock.timers.setTime(MIDI + 61 * MINUTE);
    Reveil.run();
    assert.deepEqual(await resume(), ['2030-01-15 13:00 reveil late']);
    // La carte revient : la lampe atteint son intensité, plus rien n'est à venir.
    for (let i = 0; i < 4; i++) {
        await carte.sync();
        Reveil.run();
    }
    assert.equal(Lumos.findAll().find(({ id }) => id === 'bande').brightness, 80);
    assert.deepEqual(await resume(), []);
});

// 02:00 à 02:59 passe deux fois : d'abord à l'heure d'été (minuit et demi UTC), puis à l'heure d'hiver (une heure et demie UTC).
test('heure doublée : manqué au premier passage, il est annoncé pour le second, et part à la minute dite', async () => {
    mock.timers.setTime(Date.parse('2030-10-26T22:00:00Z'));
    await lancer(nuit, '02:05', { days: [7] });
    const annonce = ['2030-10-27 02:05 horaire planned'];
    assert.deepEqual(await resume(), annonce);
    // L'API revient au premier passage, bien trop tard : le second reste.
    mock.timers.setTime(Date.parse('2030-10-27T00:40:00Z'));
    await Horaire.load();
    assert.deepEqual(await resume(), annonce);
    const lance = [];
    for (let now = Date.parse('2030-10-27T00:41:00Z'); now < Date.parse('2030-10-27T02:30:00Z'); now += MINUTE) {
        mock.timers.setTime(now);
        await carte.sync();
        await Horaire.run();
        const { last } = Horaire.findAll()[0];
        if (last && lance.at(-1) !== last.at) lance.push(last.at);
    }
    assert.deepEqual(lance, ['2030-10-27T01:05:00.000Z']);
    assert.deepEqual(await resume(), []);
});

test('heure doublée : robot empêché à 02:55, dix minutes d’essais, puis de nouveau au second passage', async () => {
    mock.timers.setTime(Date.parse('2030-10-27T00:54:00Z'));
    await lancerRobot('02:55', [7]);
    robot.block('Bloqué');
    const etats = {};
    for (const heure of ['00:55', '01:04', '01:06', '01:54', '01:55', '02:04', '02:06']) {
        mock.timers.setTime(Date.parse(`2030-10-27T${heure}:00Z`));
        await Horaire.run();
        etats[heure] = (await resume()).join();
    }
    const [late, planned] = ['late', 'planned'].map((etat) => `2030-10-27 02:55 horaire ${etat}`);
    assert.deepEqual(etats, { '00:55': late, '01:04': late, '01:06': planned, '01:54': planned, '01:55': late, '02:04': late, '02:06': '' });
});

test('l’API revient bien après l’heure : ce qu’elle ne fera plus n’est pas annoncé', async () => {
    await reveiller('13:00', { days: [2] });
    await allumer('plafond');
    await Minuterie.create({ lamp: PLAFOND, minutes: 60 });
    mock.timers.setTime(MIDI + 45 * MINUTE);
    await carte.sync();
    Reveil.run();
    await Reveil.flush();
    mock.timers.setTime(MIDI + 90 * MINUTE);
    await Promise.all([Reveil.load(), Minuterie.load()]);
    assert.deepEqual(await resume(), []);
});

test('heure doublée : sauté, il ne revient pas dans la liste pour le second passage', async () => {
    mock.timers.setTime(Date.parse('2030-10-26T22:00:00Z'));
    const { id } = await lancer(nuit, '02:30', { days: [7] });
    await Horaire.setSkipped(id, { day: '2030-10-27', isSkipped: true }, {});
    assert.deepEqual(await resume(), ['2030-10-27 02:30 horaire skipped']);
    for (const heure of ['00:30', '00:45', '01:15', '01:30']) {
        mock.timers.setTime(Date.parse(`2030-10-27T${heure}:00Z`));
        await Horaire.run();
        assert.deepEqual(await resume(), [], heure);
    }
    assert.equal(Horaire.findAll()[0].last, null);
});
