// Lance les vraies commandes, chacune dans son processus.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const crypto = require('node:crypto');
const path = require('node:path');
const { MongoClient } = require('mongoose').mongo;
const { MongoMemoryServer } = require('mongodb-memory-server');

let mongo, env;
before(async () => {
    mongo = await MongoMemoryServer.create();
    env = {
        ...process.env,
        MONGO_URL: mongo.getUri('demarrage'),
        TOKEN_SECRET: crypto.randomBytes(32).toString('hex'),
        PORT: '0',
        HOST: '127.0.0.1',
    };
    delete env.MAISON_CONNEXION_AUTO;
    delete env.POSITION;
    delete env.NODE_TEST_CONTEXT;
});
after(() => mongo?.stop());

// Attend la fin du processus, ou le texte `jusqua` s'il est donné. `seulement` : ces variables-là, et aucune autre.
function lancer(script, { args = [], variables = {}, seulement, jusqua } = {}) {
    const enfant = spawn(process.execPath, [path.join(__dirname, '..', script), ...args], { env: seulement ?? { ...env, ...variables } });
    let sortie = '';
    const fini = new Promise((resolve) => {
        const lire = (bout) => {
            sortie += bout;
            if (jusqua && jusqua.test(sortie)) resolve({ sortie, enfant });
        };
        enfant.stdout.on('data', lire);
        enfant.stderr.on('data', lire);
        enfant.on('close', (code) => resolve({ sortie, code, enfant }));
    });
    return fini;
}

const DEMARRE = /démarré sur le port : (\d+)/;
const connecter = (sortie, email, password) => fetch(`http://127.0.0.1:${sortie.match(DEMARRE)[1]}/api/v1/user/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
});

test('creer-admin puis server.js : le premier administrateur se connecte', async () => {
    const admin = { args: ['chef@exemple.test', 'chef'], variables: { MOT_DE_PASSE: 'mdp-chef' } };
    const premier = await lancer('scripts/creer-admin.js', admin);
    assert.equal(premier.code, 0, premier.sortie);
    const second = await lancer('scripts/creer-admin.js', admin);
    assert.equal(second.code, 1);
    assert.match(second.sortie, /déjà un compte/);

    const { sortie, enfant } = await lancer('server.js', { jusqua: DEMARRE });
    try {
        assert.match(sortie, DEMARRE);
        const res = await connecter(sortie, 'chef@exemple.test', 'mdp-chef');
        assert.equal(res.status, 200);
        assert.equal((await res.json()).user.isAdmin, true);
    } finally {
        enfant.kill();
    }
});

// Les mêmes gestes, avec les mêmes variables : un échec ici est une version que la maison ne recevra pas (CLAUDE.md, « Mise en service »).
test('mise en service : compte créé, API et carte simulée lancées, connexion et lampes en ligne', async () => {
    const base = { PATH: process.env.PATH, NODE_ENV: 'production', MONGO_URL: mongo.getUri('service') };
    const CARD_KEY = crypto.randomBytes(32).toString('hex');
    const email = 'service@exemple.test';
    const compte = await lancer('scripts/creer-admin.js', { args: [email, 'Service'], seulement: { ...base, MOT_DE_PASSE: 'mdp-service' } });
    assert.equal(compte.code, 0, compte.sortie);

    const enfants = [];
    try {
        const { sortie, enfant } = await lancer('server.js', {
            jusqua: DEMARRE,
            seulement: { ...base, TOKEN_SECRET: env.TOKEN_SECRET, CARD_KEY, PORT: '0', HOST: '127.0.0.1', MAISON_CONNEXION_AUTO: '1' },
        });
        enfants.push(enfant);
        assert.match(sortie, DEMARRE);
        const url = `http://127.0.0.1:${sortie.match(DEMARRE)[1]}`;
        const carte = await lancer('scripts/carte-simulee.js', { jusqua: /Carte simulée/, seulement: { ...base, CARD_KEY, CARD_ID: 'simulee', API_URL: url } });
        enfants.push(carte.enfant);

        assert.equal((await connecter(sortie, email, 'un autre')).status, 400);
        const connexion = await connecter(sortie, email, 'mdp-service');
        assert.equal(connexion.status, 200);
        const { token } = await connexion.json();
        assert.ok(token);
        let lumos = [];
        for (let i = 0; i < 100 && !lumos.some((l) => l.isOnline); i++) {
            await new Promise((resolve) => setTimeout(resolve, 100));
            ({ lumos } = await (await fetch(`${url}/api/v1/lumos`, { headers: { Authorization: `Bearer ${token}` } })).json());
        }
        assert.ok(lumos.some((l) => l.isOnline), 'aucune lampe en ligne');
    } finally {
        for (const enfant of enfants) enfant.kill();
    }
});

test('MAISON_CONNEXION_AUTO : seul « 1 » ouvre la connexion sans mot de passe, et le journal le dit', async () => {
    const admin = { args: ['auto@exemple.test', 'auto'], variables: { MOT_DE_PASSE: 'mdp-auto' } };
    await lancer('scripts/creer-admin.js', admin);
    for (const [valeur, statut] of [['', 403], ['0', 403], ['1', 200]]) {
        const { sortie, enfant } = await lancer('server.js', { variables: { MAISON_CONNEXION_AUTO: valeur }, jusqua: DEMARRE });
        try {
            assert.match(sortie, DEMARRE);
            const res = await fetch(`http://127.0.0.1:${sortie.match(DEMARRE)[1]}/api/v1/user/login/auto`, { method: 'POST' });
            assert.equal(res.status, statut, `« ${valeur} »`);
            assert.equal(/Connexion automatique/.test(sortie), statut === 200);
        } finally {
            enfant.kill();
        }
    }
});

test('sans TOKEN_SECRET ou sans MongoDB, server.js s’arrête en disant pourquoi', async () => {
    const sansSecret = await lancer('server.js', { variables: { TOKEN_SECRET: '' } });
    assert.equal(sansSecret.code, 1);
    assert.match(sansSecret.sortie, /TOKEN_SECRET manquante/);
    const sansBase = await lancer('server.js', { variables: { MONGO_URL: 'mongodb://127.0.0.1:1/api' } });
    assert.equal(sansBase.code, 1);
    assert.match(sansBase.sortie, /MongoDB injoignable/);
});

test('POSITION mal écrite : server.js s’arrête en disant comment l’écrire, sans la répéter', async () => {
    for (const POSITION of ['48.85', '48,85 2,35', '2.35;48.85', '70.1,20', '48.85,181']) {
        const { code, sortie } = await lancer('server.js', { variables: { POSITION } });
        assert.equal(code, 1, POSITION);
        assert.match(sortie, /POSITION mal écrite.*48\.85,2\.35/);
        assert.doesNotMatch(sortie, /70\.1|181/);
    }
});

test('carte-simulee.js : sans CARD_KEY, s’arrête en disant pourquoi', async () => {
    const { code, sortie } = await lancer('scripts/carte-simulee.js', { variables: { CARD_KEY: '' } });
    assert.equal(code, 2);
    assert.match(sortie, /CARD_KEY manquante/);
});

test('demo.js : démarre sans base installée et ses comptes, sa carte, ses capteurs, sa règle, son robot et ses ambiances marchent', async () => {
    const { sortie, enfant } = await lancer('scripts/demo.js', {
        jusqua: /Carte simulée en ligne/,
    });
    try {
        assert.match(sortie, DEMARRE);
        assert.equal((await connecter(sortie, 'admin@exemple.test', 'demo')).status, 200);
        const membre = await connecter(sortie, 'membre@exemple.test', 'demo');
        assert.equal(membre.status, 200);
        const { token } = await membre.json();
        const lumos = `http://127.0.0.1:${sortie.match(DEMARRE)[1]}/api/v1/lumos`;
        const { lumos: lampes } = await (await fetch(lumos, { headers: { Authorization: `Bearer ${token}` } })).json();
        assert.deepEqual(lampes.map((l) => `${l.card}/${l.id}`), ['demo/plafond', 'demo/chevet', 'demo/bande']);
        const capteurs = lumos.replace('lumos', 'capteurs');
        const mesures = await (await fetch(capteurs, { headers: { Authorization: `Bearer ${token}` } })).json();
        assert.deepEqual(mesures.capteurs.map((c) => c.room), ['Salon', 'Chambre', 'Salle de bain']);
        const semaine = await (await fetch(`${capteurs}/demo/salon/history?period=week`, { headers: { Authorization: `Bearer ${token}` } })).json();
        assert.ok(semaine.points.length >= 336, `${semaine.points.length} points`);
        const bain = await (await fetch(`${capteurs}/demo/salle-de-bain/history?period=week`, { headers: { Authorization: `Bearer ${token}` } })).json();
        assert.deepEqual(bain.plugs.map(({ id }) => id), ['deshumidificateur']);
        assert.ok(bain.plugs[0].runs.length >= 7, 'une marche après chaque douche');
        const { regles } = await (await fetch(lumos.replace('lumos', 'regles'), { headers: { Authorization: `Bearer ${token}` } })).json();
        assert.deepEqual(regles.map((r) => [r.sensor.id, r.lamp.id, r.isEnabled]), [['salon', 'plafond', true]]);
        const soleil = await (await fetch(lumos.replace('lumos', 'soleil'), { headers: { Authorization: `Bearer ${token}` } })).json();
        assert.match(soleil.sunset, /^\d\d:\d\d$/);
        const robot = await (await fetch(lumos.replace('lumos', 'robot'), { headers: { Authorization: `Bearer ${token}` } })).json();
        assert.deepEqual([robot.isSimulated, robot.status, robot.isOnline], [true, 'docked', true]);
        const ambiances = lumos.replace('lumos', 'ambiances');
        const liste = await (await fetch(ambiances, { headers: { Authorization: `Bearer ${token}` } })).json();
        assert.deepEqual(liste.ambiances.map((a) => a.name), ['Bonne nuit', 'Soirée film']);
        assert.deepEqual(liste.ambiances.map((a) => a.locksDoor), [true, false]);
        const lancee = await fetch(`${ambiances}/${liste.ambiances[1].id}/launch`, { method: 'POST', headers: { Authorization: `Bearer ${token}` } });
        assert.deepEqual(await lancee.json(), { ordered: 3, missed: [], isDoorLocked: null });
    } finally {
        const arrete = new Promise((resolve) => enfant.once('close', resolve));
        enfant.kill();
        assert.equal(await arrete, 0);
    }
});

test('server.js verrouille seul la porte dont l’heure est passée pendant un arrêt', async () => {
    const client = await new MongoClient(env.MONGO_URL).connect();
    const portes = client.db().collection('portes');
    await portes.insertOne({ _id: 'maison', lockAt: new Date(Date.now() - 1000) });
    const { sortie, enfant } = await lancer('server.js', { jusqua: DEMARRE });
    try {
        assert.match(sortie, DEMARRE);
        for (let i = 0; i < 100 && (await portes.findOne()).lockAt; i++) await new Promise((resolve) => setTimeout(resolve, 100));
        assert.equal((await portes.findOne()).lockAt, null);
    } finally {
        enfant.kill();
        await client.close();
    }
});

test('server.js reprend les minuteries et finit celle dont l’heure est passée pendant un arrêt', async () => {
    const client = await new MongoClient(env.MONGO_URL).connect();
    const minuteries = client.db().collection('minuteries');
    // Passée depuis trop longtemps, et aucune carte : elle est abandonnée, l'autre reste.
    const [passee, future] = [-3_600_000, 3_600_000].map((delai, i) => (
        { lamp: null, room: `Pièce ${i}`, minutes: 30, at: new Date(Date.now() + delai) }));
    await minuteries.insertMany([passee, future]);
    const { sortie, enfant } = await lancer('server.js', { jusqua: DEMARRE });
    try {
        assert.match(sortie, DEMARRE);
        for (let i = 0; i < 100 && await minuteries.countDocuments() > 1; i++) await new Promise((resolve) => setTimeout(resolve, 100));
        assert.deepEqual((await minuteries.find().toArray()).map(({ room }) => room), ['Pièce 1']);
    } finally {
        enfant.kill();
        await client.close();
    }
});

test('server.js arrêté net puis relancé : la règle éteint encore ce qu’elle avait allumé, et pas ce qu’elle n’a pas allumé', async () => {
    const CARD_KEY = crypto.randomBytes(32).toString('hex');
    const { SimulatedCard } = require('../scripts/carte-simulee');
    const presence = { salon: false };
    const carte = new SimulatedCard({ url: '', key: CARD_KEY, id: 'relance', sensors: [{ id: 'salon', room: 'Salon', read: () => ({ presence: presence.salon }) }] });
    const allumees = () => carte.lamps.filter((l) => l.isActive).map((l) => l.id);
    const echanger = async () => { for (let i = 0; i < 3; i++) await carte.sync(); };
    const client = await new MongoClient(env.MONGO_URL).connect();
    const base = client.db();
    await base.collection('regles').insertOne({
        sensor: { card: 'relance', id: 'salon' }, lamp: { card: 'relance', id: 'plafond' }, offAfterMinutes: 1, from: null, to: null, isEnabled: true });
    const demarrer = async () => {
        const { sortie, enfant } = await lancer('server.js', { variables: { CARD_KEY }, jusqua: DEMARRE });
        assert.match(sortie, DEMARRE);
        carte.url = `http://127.0.0.1:${sortie.match(DEMARRE)[1]}`;
        return enfant;
    };
    const arreter = (enfant) => new Promise((resolve) => { enfant.once('close', resolve); enfant.kill('SIGKILL'); });
    let enfant = await demarrer();
    try {
        await echanger();
        carte.press('bande');
        presence.salon = true;
        await echanger();
        assert.deepEqual(allumees(), ['plafond', 'bande']);
        presence.salon = false;
        await echanger();
        const memoires = base.collection('memoires');
        const lire = async () => (await memoires.findOne())?.memory;
        for (let i = 0; i < 100 && !(await lire())?.empty.length; i++) await new Promise((resolve) => setTimeout(resolve, 50));
        const memoire = await lire();
        assert.deepEqual(memoire.lit, ['relance/plafond']);
        await arreter(enfant);
        // Plutôt que d'attendre une minute : la pièce s'est vidée il y a une minute.
        await memoires.updateOne({}, { $set: { 'memory.empty.0.1': memoire.empty[0][1] - 60_000 } });
        enfant = await demarrer();
        await echanger();
        assert.deepEqual(allumees(), ['bande']);
    } finally {
        await arreter(enfant);
        await client.close();
    }
});

test('server.js reprend les réveils et finit celui dont l’heure est passée pendant un arrêt', async () => {
    const client = await new MongoClient(env.MONGO_URL).connect();
    const reveils = client.db().collection('reveils');
    const endsAt = new Date(Date.now() - 3_600_000);
    await reveils.insertOne({
        lamp: { card: 'demo', id: 'bande' }, brightness: 80, minutes: 30, time: '07:00', days: [1], isEnabled: true, handled: '2020-01-01 00:00',
        climb: { moment: '2020-01-06 07:00', startedAt: new Date(endsAt - 1_800_000), endsAt, given: 12, color: null },
    });
    const { sortie, enfant } = await lancer('server.js', { jusqua: DEMARRE });
    try {
        assert.match(sortie, DEMARRE);
        for (let i = 0; i < 100 && (await reveils.findOne()).climb; i++) await new Promise((resolve) => setTimeout(resolve, 100));
        const { climb, handled, last } = await reveils.findOne();
        assert.deepEqual([climb, handled, last.problem], [null, '2020-01-06 07:00', 'Carte hors ligne ou serveur arrêté avant la fin']);
    } finally {
        enfant.kill();
        await client.close();
    }
});
