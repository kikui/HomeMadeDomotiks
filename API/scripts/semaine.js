// Fait vivre à la maison des semaines entières en accéléré et dit ce qui s'est contredit (voir test/maison-simulee.js).
//   npm run semaine                 dix semaines, graines 1 à 10
//   npm run semaine -- 30 100       trente semaines, graines 100 à 129
//   npm run semaine -- 1 107        rejouer une seule semaine, avec tout ce qui a précédé chaque contradiction
// Un troisième nombre : les jours par semaine, 7 sinon.
const crypto = require('node:crypto');
const { mock } = require('node:test');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');

process.env.TOKEN_SECRET ||= crypto.randomBytes(32).toString('hex');
process.env.TIME_ZONE = 'Europe/Paris';
process.env.POSITION = '48.85,2.35';
const { vivre } = require('../test/maison-simulee');

// L'hiver, le passage à l'heure d'été, l'été, le passage à l'heure d'hiver.
const LUNDIS = ['2030-01-14', '2030-03-25', '2030-06-17', '2030-10-21'];

async function main() {
    const [nombre = 10, premiere = 1, jours = 7] = process.argv.slice(2).map(Number);
    const mongo = await MongoMemoryServer.create();
    const total = {};
    const promesses = {};
    const debut = performance.now();
    try {
        await mongoose.connect(mongo.getUri('semaine'));
        mock.timers.enable({ apis: ['Date'], now: Date.parse(LUNDIS[0]) });
        for (let graine = premiere; graine < premiere + nombre; graine++) {
            const lundi = process.env.LUNDI || LUNDIS[graine % LUNDIS.length];
            const { contradictions, vecu } = await vivre({ graine, lundi, jours });
            for (const [quoi, fois] of Object.entries(vecu)) total[quoi] = (total[quoi] ?? 0) + fois;
            console.log(`Graine ${graine}, semaine du ${lundi} : ${contradictions.length} contradiction(s)`);
            for (const { promesse, detail, quand, trace } of contradictions) {
                promesses[promesse] = (promesses[promesse] ?? 0) + 1;
                console.log(`  ${quand}  ${promesse} : ${detail}`);
                console.log(trace.slice(nombre === 1 ? 0 : -25).map((ligne) => `      ${ligne}`).join('\n'));
            }
        }
    } finally {
        mock.timers.reset();
        await mongoose.disconnect();
        await mongo.stop();
    }
    console.log(`\n${Math.round((performance.now() - debut) / 1000)} s. Vécu :`, total);
    console.log('Contradictions :', promesses);
    if (Object.keys(promesses).length > 0) process.exitCode = 1;
}

main();
