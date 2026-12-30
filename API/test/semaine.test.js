// La fin de semaine du passage à l'heure d'hiver, pannes et départ compris. Pour des semaines entières : npm run semaine.
const { test, before, after, mock } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');

process.env.TOKEN_SECRET = crypto.randomBytes(32).toString('hex');
process.env.TIME_ZONE = 'Europe/Paris';
process.env.POSITION = '48.85,2.35';
const { vivre } = require('./maison-simulee');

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

test('deux jours de vie en accéléré : règles, horaires, réveils, minuteries et absence ne se contredisent jamais, et tout arrive comme annoncé', async () => {
    const { contradictions, vecu } = await vivre({ graine: 9, lundi: '2030-10-26', jours: 2 });
    assert.deepEqual(contradictions.map(({ quand, promesse, detail }) => `${quand} ${promesse} : ${detail}`), []);
    // Sans quoi il ne prouverait rien.
    for (const quoi of ['redémarrage', 'carte débranchée', 'coupure de courant', 'horaire lancé', 'réveil jugé', 'réveil dicté', 'départ', 'retour', 'minuterie', 'pause',
        'allumée : règle', 'éteinte : règle', 'éteinte : minuterie', 'éteinte : absence', 'allumée : absence',
        'annoncé, arrivé : horaire', 'annoncé, arrivé : reveil', 'annoncé, arrivé : minuterie', 'annoncé, arrivé : pause']) {
        assert.ok(vecu[quoi] > 0, `${quoi} : jamais arrivé`);
    }
});
