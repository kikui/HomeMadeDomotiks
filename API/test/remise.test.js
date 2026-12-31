// Un fichier de réglages remis pendant que la maison vit : ce qu'elle a commencé se finit, rien ne reste allumé, rien ne part deux fois.
// La même chose, au hasard et des semaines entières : maison-simulee.js.
const { test, before, after, beforeEach, mock } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');

process.env.TOKEN_SECRET = crypto.randomBytes(32).toString('hex');
process.env.TIME_ZONE = 'Europe/Paris';
const Cartes = require('../src/controllers/card.controller');
const Horloge = require('../src/horloge');
const Absence = require('../src/models/absence.model');
const Air = require('../src/models/air.model');
const Alerte = require('../src/models/alerte.model');
const Ambiance = require('../src/models/ambiance.model');
const Capteur = require('../src/models/capteur.model');
const Horaire = require('../src/models/horaire.model');
const Journal = require('../src/models/journal.model');
const Lumos = require('../src/models/lumos.model');
const Pause = require('../src/models/pause.model');
const Porte = require('../src/models/porte.model');
const Prise = require('../src/models/prise.model');
const Regle = require('../src/models/regle.model');
const Reglages = require('../src/models/reglages.model');
const Reveil = require('../src/models/reveil.model');
const Robot = require('../src/models/robot.model');
const { SimulatedRobot } = require('../src/robots/simule');
const { SimulatedLock } = require('../src/serrures/simule');
const { SimulatedCard } = require('../scripts/carte-simulee');

const SECONDE = 1000;
const MINUTE = 60 * SECONDE;
const TOUS = [1, 2, 3, 4, 5, 6, 7];
const BANDE = { card: 'demo', id: 'bande' };
const REVEIL = { lamp: BANDE, brightness: 80, minutes: 30, time: '07:00', days: TOUS };

let mongo, carte, robot, enLigne, present;

class Carte extends SimulatedCard {
    async exchange(message) {
        if (!enLigne) throw new Error('injoignable');
        let reponse;
        Cartes.sync({ body: message }, { send: (corps) => { reponse = corps; } });
        return reponse;
    }
}

before(async () => {
    mongo = await MongoMemoryServer.create();
    await mongoose.connect(mongo.getUri('test'));
    await Ambiance.init();
    mock.timers.enable({ apis: ['Date'] });
});
after(async () => {
    mock.timers.reset();
    await mongoose.disconnect();
    await mongo?.stop();
});
beforeEach(async () => {
    mock.timers.setTime(Date.parse('2030-01-15T05:00:00Z'));
    Lumos.clear();
    for (const modele of [Absence, Air, Alerte, Ambiance, Capteur, Horaire, Journal, Pause, Porte, Prise, Regle, Reveil]) await modele.clear();
    Porte.use(new SimulatedLock());
    robot = new SimulatedRobot();
    Robot.use(robot);
    [enLigne, present] = [true, false];
    carte = new Carte({ id: 'demo', sensors: [{ id: 'salon', room: 'Salon', read: () => ({ presence: present }) }] });
    await seconde();
});

const lampe = (id) => carte.lamps.find((une) => une.id === id);
const lueur = () => (lampe('bande').isActive ? lampe('bande').brightness : 0);
// Une seconde de la maison : la carte échange, les horloges tournent, la carte exécute et confirme.
async function seconde() {
    mock.timers.tick(SECONDE);
    if (enLigne) await carte.sync();
    for (const run of Horloge.RUNS) await run();
    if (enLigne) for (let i = 0; i < 2; i++) await carte.sync();
}
// Laisse passer ce temps, par pas de 5 secondes.
async function passer(duree) {
    for (const fin = Date.now() + duree; Date.now() < fin;) {
        mock.timers.tick(Math.min(4 * SECONDE, Math.max(0, fin - Date.now() - SECONDE)));
        await seconde();
    }
}
async function jusqua(date) {
    await passer(Date.parse(date) - Date.now());
}
async function redemarrer() {
    for (const modele of [Regle, Reveil, Absence]) { await modele.flush(); await modele.flush(); }
    Lumos.clear();
    await Horloge.load();
}
const remettre = async (changer) => Reglages.restore(changer(await Reglages.save()), { how: 'Au doigt' });
const textes = async () => (await Journal.read({ id: 'x', isAdmin: true })).events.map(({ text }) => text);

for (const [cas, apres] of [
    ['', async () => {}],
    [', API redémarrée juste après', redemarrer],
    [', carte muette à cet instant, puis API redémarrée', async () => { enLigne = false; await passer(MINUTE); await redemarrer(); enLigne = true; }],
]) {
    test(`règle retirée par le fichier : la lampe qu’elle a allumée s’éteint une fois la pièce vide${cas}`, async () => {
        await Regle.create({ sensor: { card: 'demo', id: 'salon' }, room: 'Salon', offAfterMinutes: 5 });
        await seconde();
        present = true;
        await seconde();
        assert.equal(lampe('plafond').isActive, true);
        await remettre((fichier) => ({ ...fichier, regles: [] }));
        await apres();
        await passer(MINUTE);
        assert.equal(lampe('plafond').isActive, true, 'quelqu’un est dessous');
        present = false;
        await passer(4 * MINUTE);
        assert.equal(lampe('plafond').isActive, true);
        await passer(2 * MINUTE);
        assert.equal(lampe('plafond').isActive, false);
        present = true;
        await passer(MINUTE);
        assert.equal(lampe('plafond').isActive, false, 'la règle n’existe plus');
    });
}

test('règle retirée, API redémarrée et carte pas encore revenue : sa pièce se retrouve quand même', async () => {
    await Regle.create({ sensor: { card: 'demo', id: 'salon' }, room: 'Salon', offAfterMinutes: 5 });
    await seconde();
    present = true;
    await seconde();
    enLigne = false;
    await redemarrer();
    await remettre((fichier) => ({ ...fichier, regles: [] }));
    [enLigne, present] = [true, false];
    await passer(7 * MINUTE);
    assert.equal(lampe('plafond').isActive, false);
});

test('règle remplacée par une autre pour la même lampe : la nouvelle l’éteint, à son délai', async () => {
    await Regle.create({ sensor: { card: 'demo', id: 'salon' }, lamp: { card: 'demo', id: 'plafond' }, offAfterMinutes: 5 });
    await seconde();
    present = true;
    await seconde();
    await remettre((fichier) => ({ ...fichier, regles: [{ ...fichier.regles[0], lamp: null, room: 'Salon', offAfterMinutes: 2 }] }));
    present = false;
    await passer(3 * MINUTE);
    assert.equal(lampe('plafond').isActive, false);
});

// 6 h 45 à Paris : le réveil de 7 h monte depuis un quart d'heure.
async function monter() {
    await Reveil.create(REVEIL);
    await jusqua('2030-01-15T05:45:00Z');
    assert.ok(lueur() > 20 && lueur() < 60, String(lueur()));
}

test('réveil retiré pendant la montée : la lampe s’éteint et retrouve son intensité', async () => {
    await monter();
    await remettre((fichier) => ({ ...fichier, reveils: [] }));
    await passer(20 * SECONDE);
    assert.deepEqual([lampe('bande').isActive, lampe('bande').brightness], [false, 60]);
});

test('réveil retiré pendant la montée, carte muette, puis API redémarrée : pareil au retour de la carte', async () => {
    await monter();
    enLigne = false;
    await passer(MINUTE);
    await remettre((fichier) => ({ ...fichier, reveils: [] }));
    await redemarrer();
    await passer(5 * MINUTE);
    enLigne = true;
    await passer(20 * SECONDE);
    assert.deepEqual([lampe('bande').isActive, lampe('bande').brightness], [false, 60]);
    // Rallumée ensuite, elle est à lui.
    carte.press('bande');
    await passer(5 * MINUTE);
    assert.deepEqual([lampe('bande').isActive, lampe('bande').brightness], [true, 60]);
});

test('réveil retiré pendant la montée, carte muette : voulue allumée entre-temps, la lampe reste', async () => {
    await monter();
    enLigne = false;
    await passer(MINUTE);
    await remettre((fichier) => ({ ...fichier, reveils: [] }));
    assert.throws(() => Lumos.order('demo', 'bande', { isActive: true }), /hors ligne/);
    enLigne = true;
    await passer(MINUTE);
    assert.equal(lampe('bande').isActive, true);
});

test('réveil changé pendant la montée, même heure : il finit à l’heure, à la nouvelle intensité', async () => {
    await monter();
    await remettre((fichier) => ({ ...fichier, reveils: [{ ...REVEIL, brightness: 95 }] }));
    await passer(MINUTE);
    assert.ok(lueur() > 20, 'il monte toujours');
    await jusqua('2030-01-15T06:00:30Z');
    assert.equal(lueur(), 95);
    await passer(30 * MINUTE);
    assert.equal((await textes()).filter((text) => text.startsWith('Réveil en lumière')).length, 1);
});

for (const [time, quand] of [['06:55', '2030-01-15T05:55:30Z'], ['07:40', '2030-01-15T06:40:30Z']]) {
    test(`réveil déplacé à ${time} pendant la montée : il arrive à la nouvelle heure, et une seule fois`, async () => {
        await monter();
        await remettre((fichier) => ({ ...fichier, reveils: [{ ...fichier.reveils[0], time }] }));
        await passer(20 * SECONDE);
        assert.ok(lueur() < 10, String(lueur()));
        await jusqua(quand);
        assert.equal(lueur(), 80);
        carte.press('bande');
        await passer(30 * MINUTE);
        assert.deepEqual([lampe('bande').isActive, lampe('bande').brightness], [false, 60]);
    });
}

test('deux réveils pour une lampe, tous deux changés : celui qui monte reste celui de son heure, et continue', async () => {
    await Reveil.create({ ...REVEIL, time: '09:00', days: [6, 7] });
    await monter();
    const avant = lueur();
    await remettre((fichier) => ({ ...fichier, reveils: [{ ...REVEIL, days: [2, 3] }, { ...REVEIL, time: '09:30', days: [6, 7] }] }));
    await passer(20 * SECONDE);
    assert.ok(lueur() >= avant, `${avant} → ${lueur()}`);
    assert.equal((await textes()).filter((text) => text.startsWith('Réveil en lumière')).length, 1);
});

test('réveil arrêté à la main ce matin : le remettre ne le relance pas', async () => {
    await monter();
    carte.press('bande');
    await passer(10 * SECONDE);
    await remettre((fichier) => ({ ...fichier, reveils: [{ ...REVEIL, brightness: 95 }] }));
    await passer(20 * MINUTE);
    assert.equal(lueur(), 0);
});

test('lampe déjà allumée à la première lueur, réveil déplacé à une heure passée, puis remis à la sienne : il ne recommence pas ce matin, mais demain', async () => {
    await Reveil.create(REVEIL);
    await jusqua('2030-01-15T05:29:00Z');
    carte.press('bande');
    await jusqua('2030-01-15T05:40:00Z');
    await remettre((fichier) => ({ ...fichier, reveils: [{ ...fichier.reveils[0], time: '05:03' }] }));
    await passer(5 * MINUTE);
    carte.press('bande');
    await passer(MINUTE);
    await remettre((fichier) => ({ ...fichier, reveils: [{ ...fichier.reveils[0], time: REVEIL.time }] }));
    assert.deepEqual(Reveil.findNext().map(({ moment }) => moment), ['2030-01-16 07:00']);
    await jusqua('2030-01-15T06:05:00Z');
    assert.equal(lueur(), 0);
});

test('réveil supprimé depuis la page, lampe encore allumée, API redémarrée : son intensité d’avant est rendue quand même', async () => {
    await monter();
    await Reveil.remove(Reveil.findAll()[0].id);
    await redemarrer();
    await passer(20 * SECONDE);
    assert.ok(lueur() > 20, 'la page la laisse comme elle est');
    carte.press('bande');
    await passer(20 * SECONDE);
    assert.equal(lampe('bande').brightness, 60);
});

// Une « Bonne nuit » à 7 h, et le plafonnier allumé.
async function coucher() {
    const { id } = await Ambiance.create({ name: 'Bonne nuit', lamps: [{ card: 'demo', id: 'plafond', isActive: false }], locksDoor: true });
    await Horaire.create({ ambiance: id, time: '07:00', days: TOUS });
    carte.press('plafond');
    await jusqua('2030-01-15T05:59:30Z');
    assert.equal(lampe('plafond').isActive, true);
}
const lancements = async () => (await textes()).filter((text) => /« Bonne nuit » lancée/.test(text)).length;
const autresJours = (fichier) => ({ ...fichier, horaires: fichier.horaires.map((un) => ({ ...un, days: [2, 3] })) });

test('horaire parti carte muette, puis changé par le fichier : la lampe manquée s’éteint au retour, une seule fois', async () => {
    await coucher();
    enLigne = false;
    await passer(MINUTE);
    await remettre(autresJours);
    await passer(2 * MINUTE);
    enLigne = true;
    await passer(20 * SECONDE);
    assert.equal(lampe('plafond').isActive, false);
    assert.equal(await lancements(), 1);
    carte.press('plafond');
    await passer(5 * MINUTE);
    assert.equal(lampe('plafond').isActive, true, 'rallumée, elle est à lui');
});

test('horaire éteint par le fichier : plus rien à rattraper', async () => {
    await coucher();
    enLigne = false;
    await passer(MINUTE);
    await remettre((fichier) => ({ ...fichier, horaires: fichier.horaires.map((un) => ({ ...un, isEnabled: false })) }));
    enLigne = true;
    await passer(MINUTE);
    assert.equal(lampe('plafond').isActive, true);
});

test('fichier remis à la seconde où l’horaire part : il part, et une seule fois', async () => {
    await coucher();
    // L'heure arrive pendant l'enregistrement : l'horaire part avant que la base réponde.
    const { findOneAndUpdate } = mongoose.Model;
    const lent = mock.method(mongoose.model('horaires'), 'findOneAndUpdate', function (...args) {
        const requete = findOneAndUpdate.apply(this, args);
        const { lean } = requete;
        requete.lean = async function () {
            const rendu = await lean.call(requete).exec();
            await passer(40 * SECONDE);
            return rendu;
        };
        return requete;
    });
    await remettre(autresJours);
    lent.mock.restore();
    assert.equal(await lancements(), 1);
    await passer(5 * MINUTE);
    assert.equal(await lancements(), 1);

    // L'heure vient d'arriver, l'horaire n'est pas encore parti.
    mock.timers.setTime(Date.parse('2030-01-16T06:00:00Z'));
    await remettre((fichier) => ({ ...fichier, horaires: fichier.horaires.map((un) => ({ ...un, days: TOUS })) }));
    await passer(5 * MINUTE);
    assert.equal(await lancements(), 2);
});

test('robot bloqué à l’heure dite : le fichier remis ne lui fait pas manquer son tour, ni ne le note deux fois', async () => {
    await Horaire.create({ action: 'robot', time: '07:00', days: TOUS });
    robot.block('brosse coincée');
    await jusqua('2030-01-15T06:01:00Z');
    await remettre(autresJours);
    await passer(MINUTE);
    robot.release();
    robot.dock();
    await passer(2 * MINUTE);
    const lus = (await textes()).filter((text) => text.startsWith('Robot aspirateur')).reverse();
    assert.deepEqual(lus.filter((text) => /lancé/.test(text)), ['Robot aspirateur pas lancé', 'Robot aspirateur lancé']);
});

test('à l’heure d’hiver, remis pendant l’heure doublée : un horaire déjà parti ne repart pas', async () => {
    mock.timers.setTime(Date.parse('2030-10-27T00:00:00Z'));
    await seconde();
    const { id } = await Ambiance.create({ name: 'Bonne nuit', lamps: [{ card: 'demo', id: 'plafond', isActive: false }] });
    await Horaire.create({ ambiance: id, time: '02:30', days: TOUS });
    await jusqua('2030-10-27T00:31:00Z');
    assert.equal(await lancements(), 1);
    // 02:10 pour la seconde fois.
    mock.timers.setTime(Date.parse('2030-10-27T01:10:00Z'));
    await seconde();
    await remettre((fichier) => ({ ...fichier, horaires: fichier.horaires.map((un) => ({ ...un, days: [1, 7] })) }));
    await jusqua('2030-10-27T01:35:00Z');
    assert.equal(await lancements(), 1);
});
