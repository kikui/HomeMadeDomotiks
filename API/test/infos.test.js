const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');

const SECRET = crypto.randomBytes(32).toString('hex');
process.env.TOKEN_SECRET = SECRET;
const app = require('../src/app');
const User = require('../src/models/user.model');

let mongo, server, url;
User.trust({ x: false, chef: true });

before(async () => {
    mongo = await MongoMemoryServer.create();
    await mongoose.connect(mongo.getUri('test'), { serverSelectionTimeoutMS: 5000 });
    server = app.listen(0, '127.0.0.1');
    await new Promise((resolve) => server.once('listening', resolve));
    url = `http://127.0.0.1:${server.address().port}/api/v1/server/infos`;
});

after(async () => {
    server?.close();
    await mongoose.disconnect();
    await mongo?.stop();
});

const lire = (contenu, secret = SECRET) => fetch(url, {
    headers: {
        Authorization: `Bearer ${jwt.sign({ id: 'x', isAdmin: false, expiresAt: Date.now() + 60_000, ...contenu }, secret)}`,
    },
});

test('infos : refusées sans connexion valable, sans rien en montrer', async () => {
    const reponses = [
        ['sans jeton', await fetch(url)],
        ['jeton expiré', await lire({ expiresAt: Date.now() - 1 })],
        ['autre secret', await lire({}, 'autre-secret')],
    ];
    for (const [nom, res] of reponses) {
        assert.equal(res.status, 401, nom);
        assert.doesNotMatch(await res.text(), /uptime|database/, nom);
    }
});

test('infos : un compte simple et un administrateur lisent le temps de marche et l’état de la base', async () => {
    for (const isAdmin of [false, true]) {
        const res = await lire({ id: isAdmin ? 'chef' : 'x', isAdmin });
        assert.equal(res.status, 200);
        assert.equal(res.headers.get('cache-control'), 'no-store');
        const { uptime, ...reste } = await res.json();
        assert.ok(Number.isInteger(uptime) && uptime >= 0 && uptime <= process.uptime(), String(uptime));
        assert.deepEqual(reste, { database: 'up' });
    }
});

// En dernier : ce test arrête la base.
test('infos : base arrêtée, l’API répond quand même, en moins de 4 s', async () => {
    await mongo.stop();
    const debut = Date.now();
    const res = await lire();
    assert.equal(res.status, 200);
    assert.equal((await res.json()).database, 'down');
    assert.ok(Date.now() - debut < 4000);
});
