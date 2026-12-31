// Un samedi en accéléré où quelqu'un, ou un animal, passe pendant les absences, et où une fenêtre reste ouverte. À part de semaine.test.js : les deux vies se jouent en même temps.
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

test('un jour de vie en accéléré, quelqu’un passe pendant une absence, une fenêtre reste ouverte : l’appli le dit, une seule fois, à la bonne heure, et rien ne se contredit', async () => {
    const { contradictions, vecu } = await vivre({ graine: 26, lundi: '2030-10-26', jours: 1 });
    assert.deepEqual(contradictions.map(({ quand, promesse, detail }) => `${quand} ${promesse} : ${detail}`), []);
    // Sans quoi il ne prouverait rien.
    for (const quoi of ['passage pendant une absence', 'passage au journal', 'passage au journal malgré un redémarrage', 'passage vu', 'autre visite dans la même pièce', 'passage d’un animal, pas écouté', 'rentré, et rien au journal',
        'fenêtre ouverte', 'alerte : fenêtre peut-être ouverte', 'alerte malgré un redémarrage : fenêtre peut-être ouverte', 'fin d’alerte : la température remonte', 'fenêtre sur la courbe']) {
        assert.ok(vecu[quoi] > 0, `${quoi} : jamais arrivé`);
    }
});
