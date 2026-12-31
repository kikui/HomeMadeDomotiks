// Un réveil déplacé par un fichier de réglages pendant le temps de sa montée, puis remis à son heure par un autre : des samedis écrits, pas tirés au sort. L'arbitre est celui de semaine.test.js.
const { test, before, after, mock } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');

process.env.TOKEN_SECRET = crypto.randomBytes(32).toString('hex');
process.env.TIME_ZONE = 'Europe/Paris';
process.env.POSITION = '48.85,2.35';
const { vivre } = require('./maison-simulee');

const SAMEDI = '2030-10-26';
const CHEVET = 'haut/chevet';

let mongo;
before(async () => {
    mongo = await MongoMemoryServer.create();
    await mongoose.connect(mongo.getUri('test'));
    mock.timers.enable({ apis: ['Date'], now: Date.parse('2030-10-25T12:00:00Z') });
});
after(async () => {
    mock.timers.reset();
    await mongoose.disconnect();
    await mongo?.stop();
});

// Le réveil de 9 h monte 30 minutes avec cette graine. gestes : { 'HH:MM': (maison) => … }, ce samedi-là.
async function samedi(gestes) {
    const faits = [];
    const { contradictions, vecu } = await vivre({
        graine: 44, lundi: SAMEDI, jours: 1,
        scene: (maison) => {
            // Personne : aucune règle n'allume rien.
            maison.prevoir(0, () => maison.aller(null));
            for (const [heure, geste] of Object.entries(gestes)) {
                maison.prevoir(maison.moment(`${SAMEDI} ${heure}`), async () => { await geste(maison); faits.push(heure); });
            }
            return maison.moment(`${SAMEDI} 09:02`);
        },
    });
    assert.deepEqual(faits, Object.keys(gestes));
    assert.deepEqual(contradictions.map(({ quand, promesse, detail }) => `${quand} ${promesse} : ${detail}`), []);
    return vecu;
}
const appuyer = ({ appuyer: presser }) => presser(CHEVET);
const deplacer = (time) => ({ remettre }) => remettre((fichier) => {
    const reveil = fichier.reveils.find((un) => un.time === '09:00');
    assert.equal(reveil.minutes, 30);
    reveil.time = time;
    return fichier;
});
const remettre = (maison) => maison.remettre((fichier) => fichier);
const estEteinte = ({ vraie }) => assert.equal(vraie(CHEVET).isActive, false);
const monte = ({ vraie }) => assert.ok(vraie(CHEVET).isActive && vraie(CHEVET).brightness < 75, JSON.stringify(vraie(CHEVET)));
const estArrive = ({ vraie }) => assert.deepEqual([vraie(CHEVET).isActive, vraie(CHEVET).brightness], [true, 75]);

test('lampe déjà allumée à la première lueur, réveil déplacé à une heure passée, puis remis à 9 h : il ne recommence pas ce matin-là', async () => {
    const vecu = await samedi({
        '08:25': appuyer, '08:39': deplacer('07:03'), '08:50': appuyer, '08:53': remettre, '08:54': estEteinte, '08:59': estEteinte, '09:01': estEteinte,
    });
    assert.ok(vecu['réveil empêché, puis changé'] > 0);
});

test('pareil, déplacé deux fois avant d’être remis', async () => {
    await samedi({ '08:25': appuyer, '08:39': deplacer('07:03'), '08:45': deplacer('06:03'), '08:50': appuyer, '08:53': remettre, '08:54': estEteinte, '09:01': estEteinte });
});

test('réveil arrêté à la main pendant la montée, déplacé, puis remis : il ne recommence pas non plus', async () => {
    await samedi({ '08:35': monte, '08:36': appuyer, '08:39': deplacer('07:03'), '08:53': remettre, '08:54': estEteinte, '09:01': estEteinte });
});

test('réveil qui montait, arrêté par le premier fichier, puis remis : il repart aussitôt et arrive à 9 h', async () => {
    const vecu = await samedi({ '08:38': monte, '08:39': deplacer('07:03'), '08:41': estEteinte, '08:53': remettre, '08:55': monte, '09:01': estArrive });
    assert.ok(vecu['réveil déplacé pendant la montée'] > 0);
});
