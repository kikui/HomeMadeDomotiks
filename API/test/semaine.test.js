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

test('deux jours de vie en accéléré, réglages remis au milieu : règles, prises, horaires, réveils, minuteries et absence ne se contredisent jamais, tout arrive comme annoncé, et les alertes sont justes', async () => {
    // Les passants ont leur propre vie, dans semaine-passages.test.js.
    const { contradictions, vecu } = await vivre({ graine: 26, lundi: '2030-10-26', jours: 2, avecPassants: false });
    assert.deepEqual(contradictions.map(({ quand, promesse, detail }) => `${quand} ${promesse} : ${detail}`), []);
    // Sans quoi il ne prouverait rien.
    for (const quoi of ['redémarrage', 'carte débranchée', 'coupure de courant', 'horaire lancé', 'réveil jugé', 'réveil dicté', 'départ', 'retour', 'minuterie', 'pause',
        'allumée : règle', 'éteinte : règle', 'éteinte : minuterie', 'éteinte : absence', 'allumée : absence', 'lampe simulée au retour, carte muette', 'éteinte : retour, carte revenue',
        'prise allumée : règle', 'prise allumée : main', 'prise éteinte : règle', 'prise éteinte : départ', 'prise éteinte : ambiance', 'minuterie de prise', 'prise allumée pour un temps', 'prise éteinte : sa carte seule', 'prise éteinte : minuterie', 'prise éteinte à la main, encore demandée', 'prise à l’appli', 'bouton de prise', 'règle de prise changée',
        'marche commencée', 'marche finie', 'prise oubliée', 'prise oubliée, arrêtée', 'prise oubliée malgré un redémarrage', 'prise oubliée malgré une carte muette',
        'réglages remis', 'la maison vit au milieu d’une remise', 'règle retirée, lampe allumée', 'éteinte : réveil retiré',
        'annoncé, arrivé : horaire', 'annoncé, arrivé : reveil', 'annoncé, arrivé : minuterie', 'annoncé, arrivé : pause',
        'alerte : ne répond plus', 'alerte : capteur muet', 'alerte : trop froid', 'alerte : trop chaud', 'alerte : trop humide', 'alerte : fenêtre peut-être ouverte', 'alerte malgré un redémarrage : fenêtre peut-être ouverte', 'fin d’alerte : la température remonte',
        'alerte : Serrure : ne répond plus', 'alerte : Robot aspirateur : bloqué', 'fin d’alerte : Serrure : répond à nouveau', 'fin d’alerte : Robot aspirateur : débloqué',
        'fin d’alerte : répond à nouveau', 'fin d’alerte : le capteur répond à nouveau', 'fin d’alerte : température revenue à la normale', 'fin d’alerte : température redescendue à la normale', 'fin d’alerte : humidité revenue à la normale']) {
        assert.ok(vecu[quoi] > 0, `${quoi} : jamais arrivé`);
    }
});
