const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const http = require('node:http');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');

const SECRET = crypto.randomBytes(32).toString('hex');
process.env.TOKEN_SECRET = SECRET;
const config = require('../config');
const app = require('../src/app');
const User = require('../src/models/user.model');

const JOUR_MS = 24 * 60 * 60 * 1000;
let mongo, server, url, admin, membre;

before(async () => {
    mongo = await MongoMemoryServer.create();
    await mongoose.connect(mongo.getUri('test'));
    await User.init();
    server = app.listen(0, '127.0.0.1');
    await new Promise((resolve) => server.once('listening', resolve));
    url = `http://127.0.0.1:${server.address().port}/api/v1/user`;
});

after(async () => {
    server?.close();
    await mongoose.disconnect();
    await mongo?.stop();
});

beforeEach(async () => {
    config.CONNEXION_AUTO = false;
    await User.deleteMany({});
    const hash = await bcrypt.hash('bon-mdp', 4);
    admin = await User.createUser('admin@exemple.test', 'admin', hash, true);
    membre = await User.createUser('membre@exemple.test', 'membre', hash);
});

const post = (chemin, corps, headers = {}) => fetch(url + chemin, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: typeof corps === 'string' ? corps : JSON.stringify(corps),
});
const jeton = (contenu, secret = SECRET, options) =>
    jwt.sign({ id: 'x', isAdmin: true, expiresAt: Date.now() + JOUR_MS, ...contenu }, secret, options);
const bearer = (token) => ({ Authorization: `Bearer ${token}` });
const nouveau = { email: 'nouveau@exemple.test', pseudo: 'nouveau', password: 'un-mdp' };

test('connexion : un jeton valable un jour et le compte, sans le mot de passe', async () => {
    const res = await post('/login', { email: 'membre@exemple.test', password: 'bon-mdp' });
    assert.equal(res.status, 200);
    const { token, user } = await res.json();
    assert.equal(res.headers.get('auth-token'), token);
    assert.deepEqual(user, { id: membre.id.toString(), pseudo: 'membre', email: 'membre@exemple.test', isAdmin: false });
    const contenu = jwt.verify(token, SECRET);
    assert.equal(contenu.id, membre.id.toString());
    assert.equal(contenu.isAdmin, false);
    assert.ok(Math.abs(contenu.expiresAt - Date.now() - JOUR_MS) < 60_000);
});

test('connexion : trente jours avec « rester connecté », un jour pour toute autre valeur', async () => {
    for (const [remember, jours] of [[true, 30], [false, 1], ['oui', 1], [365, 1]]) {
        const res = await post('/login', { email: 'membre@exemple.test', password: 'bon-mdp', remember });
        const contenu = jwt.verify((await res.json()).token, SECRET);
        assert.ok(Math.abs(contenu.expiresAt - Date.now() - jours * JOUR_MS) < 60_000, String(remember));
    }
});

test('connexion refusée : même réponse pour un mauvais mot de passe et un compte inconnu', async () => {
    const corps = [
        { email: 'membre@exemple.test', password: 'mauvais' },
        { email: 'inconnu@exemple.test', password: 'bon-mdp' },
        { email: 'membre@exemple.test' },
        { email: { $gt: '' }, password: 'bon-mdp' },
        {},
    ];
    for (const c of corps) {
        const res = await post('/login', c);
        assert.equal(res.status, 400, JSON.stringify(c));
        assert.equal(await res.text(), 'Email or Password is wrong');
    }
});

test('connexion sans corps ou avec un JSON cassé : 400, pas de panne', async () => {
    assert.equal((await fetch(url + '/login', { method: 'POST' })).status, 400);
    assert.equal((await post('/login', '{"email":')).status, 400);
});

test('création : un administrateur connecté crée un compte qui peut se connecter', async () => {
    const { token } = await (await post('/login', { email: 'admin@exemple.test', password: 'bon-mdp' })).json();
    const res = await post('/create', { ...nouveau, isAdmin: true }, bearer(token));
    assert.equal(res.status, 200);
    const cree = await res.json();
    assert.equal(cree.email, nouveau.email);
    assert.equal(cree.isAdmin, false);
    assert.equal(cree.password, undefined);
    assert.equal((await post('/login', nouveau)).status, 200);
});

test('création : e-mail déjà pris 409, champ manquant 400', async () => {
    const entetes = bearer(jeton());
    assert.equal((await post('/create', { ...nouveau, email: admin.email }, entetes)).status, 409);
    assert.equal((await post('/create', { email: nouveau.email }, entetes)).status, 400);
    assert.equal((await post('/create', { password: 'x' }, entetes)).status, 400);
});

// Les routes réservées aux administrateurs refusent tous ces appels.
const refus = () => [
    ['sans jeton', {}, 401],
    ['compte simple', bearer(jeton({ isAdmin: false })), 403],
    ['jeton sans rôle', bearer(jeton({ isAdmin: undefined })), 403],
    ['jeton expiré', bearer(jeton({ expiresAt: Date.now() - 1 })), 401],
    ['jeton sans date de fin', bearer(jeton({ expiresAt: undefined })), 401],
    ['autre secret', bearer(jeton({}, 'autre-secret')), 401],
    ['jeton non signé', bearer(jeton({}, '', { algorithm: 'none' })), 401],
    ['pas un jeton', bearer('nimporte-quoi'), 401],
];

test('création refusée sans jeton d’administrateur valable', async () => {
    for (const [nom, entetes, statut] of refus()) {
        assert.equal((await post('/create', nouveau, entetes)).status, statut, nom);
    }
    assert.equal(await User.countDocuments(), 2);
});

test('liste des comptes refusée sans jeton d’administrateur valable, sans rien en montrer', async () => {
    for (const [nom, entetes, statut] of refus()) {
        const res = await fetch(url + '/all', { headers: entetes });
        assert.equal(res.status, statut, nom);
        assert.doesNotMatch(await res.text(), /exemple\.test/, nom);
    }
});

test('liste des comptes : l’administrateur connecté la lit, un membre connecté non', async () => {
    const lire = async (email) => {
        const { token } = await (await post('/login', { email, password: 'bon-mdp' })).json();
        return fetch(url + '/all', { headers: bearer(token) });
    };
    assert.equal((await lire(membre.email)).status, 403);
    const res = await lire(admin.email);
    assert.equal(res.status, 200);
    const { users } = await res.json();
    assert.equal(users.length, 2);
    for (const u of users) assert.deepEqual(Object.keys(u).sort(), ['email', 'id', 'isAdmin', 'pseudo']);
});

test('connexion automatique : fermée par défaut, aucun jeton donné', async () => {
    const res = await post('/login/auto', {});
    assert.equal(res.status, 403);
    assert.equal(res.headers.get('auth-token'), null);
    assert.deepEqual(await res.json(), { message: 'Connexion automatique désactivée', status: 403 });
});

test('connexion automatique autorisée : un jeton d’un jour, au nom du premier administrateur', async () => {
    config.CONNEXION_AUTO = true;
    await User.createUser('second@exemple.test', 'second', 'x', true);
    const res = await post('/login/auto', {});
    assert.equal(res.status, 200);
    const { token, user } = await res.json();
    assert.deepEqual(user, { id: admin.id.toString(), pseudo: 'admin', email: 'admin@exemple.test', isAdmin: true });
    const contenu = jwt.verify(token, SECRET);
    assert.equal(contenu.isAuto, true);
    assert.ok(Math.abs(contenu.expiresAt - Date.now() - JOUR_MS) < 60_000);
    assert.equal((await fetch(url + '/all', { headers: bearer(token) })).status, 200);
    // Le reste ne s'ouvre pas pour autant : il faut toujours un jeton, et le mot de passe marche encore.
    assert.equal((await fetch(url + '/all')).status, 401);
    assert.equal((await post('/login', { email: admin.email, password: 'mauvais' })).status, 400);
    assert.equal((await post('/login', { email: admin.email, password: 'bon-mdp' })).status, 200);
});

test('connexion automatique : un autre site ne peut pas lire le jeton', async () => {
    config.CONNEXION_AUTO = true;
    const res = await post('/login/auto', {}, { Origin: 'https://autre-site.test' });
    assert.equal(res.headers.get('access-control-allow-origin'), null);
    // http.request plutôt que fetch : l'en-tête part tel quel.
    const statut = (site) => new Promise((resolve, reject) => {
        http.request(url + '/login/auto', { method: 'POST', headers: { 'Sec-Fetch-Site': site } }, (r) => {
            r.resume();
            resolve(r.statusCode);
        }).on('error', reject).end();
    });
    assert.equal(await statut('cross-site'), 403);
    assert.equal(await statut('same-site'), 403);
    assert.equal(await statut('same-origin'), 200);
});

test('connexion automatique retirée : ses jetons sont refusés aussitôt, ceux du mot de passe non', async () => {
    config.CONNEXION_AUTO = true;
    const { token } = await (await post('/login/auto', {})).json();
    config.CONNEXION_AUTO = false;
    assert.equal((await fetch(url + '/all', { headers: bearer(token) })).status, 401);
    assert.equal((await fetch(url + '/all', { headers: bearer(jeton()) })).status, 200);
});

test('connexion automatique sans administrateur : 409 qui dit quoi faire, jamais un compte simple', async () => {
    config.CONNEXION_AUTO = true;
    await User.deleteOne({ _id: admin.id });
    const res = await post('/login/auto', {});
    assert.equal(res.status, 409);
    assert.match((await res.json()).message, /creer-admin/);
});

test('modèle : modifier ne touche que les champs donnés, supprimer retire le compte', async () => {
    await User.updateUser(membre.id, { pseudo: 'renommé' });
    const lu = await User.findUserByEmail('membre@exemple.test');
    assert.equal(lu.pseudo, 'renommé');
    assert.equal(lu.isAdmin, false);
    await User.deleteUser(membre.id);
    assert.equal(await User.findUserByEmail('membre@exemple.test'), null);
});

test('le navigateur peut appeler l’API depuis le back-office (CORS)', async () => {
    const res = await fetch(url + '/create', { method: 'OPTIONS' });
    assert.equal(res.status, 204);
    assert.equal(res.headers.get('access-control-allow-origin'), '*');
    assert.match(res.headers.get('access-control-allow-headers'), /Content-Type.*Authorization/);
});

test('adresse inconnue : 404 en JSON', async () => {
    const res = await fetch(url + '/nulle-part');
    assert.equal(res.status, 404);
    assert.deepEqual(await res.json(), { message: 'Not Found', status: 404 });
});
