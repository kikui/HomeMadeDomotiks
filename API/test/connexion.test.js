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
    await User.clear();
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
    jwt.sign({ id: String(admin.id), isAdmin: true, expiresAt: Date.now() + JOUR_MS, ...contenu }, secret, options);
const bearer = (token) => ({ Authorization: `Bearer ${token}` });
const nouveau = { email: 'nouveau@exemple.test', pseudo: 'nouveau', password: 'mdp-neuf' };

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
    for (const [champ, valeur] of [
        ['email', undefined], ['email', 'sans-arobase'], ['email', 'deux mots@exemple.test'], ['email', { $gt: '' }], ['email', `${'a'.repeat(250)}@b.fr`],
        ['pseudo', undefined], ['pseudo', '  '], ['pseudo', 'a'.repeat(41)],
        ['password', undefined], ['password', 'sept-7c'], ['password', 'é'.repeat(40)], ['password', 12345678],
    ]) {
        const res = await post('/create', { ...nouveau, [champ]: valeur }, entetes);
        assert.equal(res.status, 400, `${champ} ${JSON.stringify(valeur)}`);
        assert.ok((await res.json()).message);
    }
    assert.equal(await User.countDocuments(), 2);
});

// Les routes réservées aux administrateurs refusent tous ces appels.
const refus = () => [
    ['sans jeton', {}, 401],
    ['compte simple', bearer(jeton({ id: String(membre.id), isAdmin: false })), 403],
    ['compte simple au jeton d’administrateur', bearer(jeton({ id: String(membre.id) })), 403],
    ['compte inconnu', bearer(jeton({ id: '0123456789abcdef01234567' })), 401],
    ['jeton sans compte', bearer(jeton({ id: undefined })), 401],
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
    await User.deleteUser(admin.id);
    const res = await post('/login/auto', {});
    assert.equal(res.status, 409);
    assert.match((await res.json()).message, /creer-admin/);
});

const ouvrir = async (email, password = 'bon-mdp', remember) => (await (await post('/login', { email, password, remember })).json()).token;
const lire = (token) => fetch(url + '/all', { headers: bearer(token) });
const moi = (token) => fetch(url + '/me', { headers: bearer(token) });
const envoyer = (method, chemin, token, corps) => fetch(url + chemin, {
    method, headers: { 'Content-Type': 'application/json', ...(token && bearer(token)) }, body: corps && JSON.stringify(corps),
});
const changer = (id, token, corps) => envoyer('PUT', `/${id}/password`, token, corps);
const supprimer = (id, token) => envoyer('DELETE', `/${id}`, token);

test('changer le mot de passe d’un autre, supprimer un compte : refusés sans jeton d’administrateur valable', async () => {
    const autre = await User.createUser('autre@exemple.test', 'autre', await bcrypt.hash('bon-mdp', 4));
    for (const [nom, entetes, statut] of refus()) {
        for (const [method, chemin] of [['PUT', `/${autre.id}/password`], ['DELETE', `/${autre.id}`]]) {
            const res = await fetch(url + chemin, {
                method, headers: { 'Content-Type': 'application/json', ...entetes }, body: JSON.stringify({ password: 'nouveau-mdp', current: 'bon-mdp' }),
            });
            assert.equal(res.status, statut, `${method} ${nom}`);
        }
    }
    assert.equal((await post('/login', { email: autre.email, password: 'bon-mdp' })).status, 200);
});

test('un compte simple change son mot de passe : l’actuel est demandé, il reste simple et connecté ici seulement', async () => {
    const [ici, ailleurs] = [await ouvrir(membre.email, 'bon-mdp', true), await ouvrir(membre.email)];
    for (const current of [undefined, '', 'mauvais', { $gt: '' }]) {
        const res = await changer(membre.id, ici, { password: 'nouveau-mdp', current });
        assert.equal(res.status, 403);
        assert.match((await res.json()).message, /actuel/);
    }
    assert.equal((await changer(membre.id, ici, { password: 'court', current: 'bon-mdp' })).status, 400);
    assert.equal((await moi(ailleurs)).status, 200, 'un refus ne déconnecte personne');

    const res = await changer(membre.id, ici, { password: 'nouveau-mdp', current: 'bon-mdp', isAdmin: true });
    assert.equal(res.status, 200);
    const { token } = await res.json();
    const [avant, apres] = [jwt.verify(ici, SECRET), jwt.verify(token, SECRET)];
    assert.deepEqual([apres.id, apres.isAdmin, apres.expiresAt], [avant.id, false, avant.expiresAt]);
    assert.equal((await moi(token)).status, 200);
    assert.equal((await lire(token)).status, 403);
    for (const vieux of [ici, ailleurs]) assert.equal((await moi(vieux)).status, 401);
    assert.equal((await post('/login', { email: membre.email, password: 'bon-mdp' })).status, 400);
    assert.equal((await post('/login', { email: membre.email, password: 'nouveau-mdp' })).status, 200);
});

test('un compte simple ne touche à aucun autre mot de passe, et n’apprend pas quels comptes existent', async () => {
    const sien = await ouvrir(membre.email);
    const reponses = [];
    for (const id of [admin.id, '0123456789abcdef01234567']) {
        const res = await changer(id, sien, { password: 'nouveau-mdp', current: 'bon-mdp' });
        reponses.push([res.status, await res.text()]);
    }
    assert.equal(reponses[0][0], 403);
    assert.deepEqual(reponses[0], reponses[1]);
    assert.equal((await post('/login', { email: admin.email, password: 'bon-mdp' })).status, 200);
});

test('son compte : chacun lit le sien, sans le mot de passe ; rien sans connexion', async () => {
    const res = await moi(await ouvrir(membre.email));
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { id: String(membre.id), pseudo: 'membre', email: membre.email, isAdmin: false });
    assert.equal((await fetch(url + '/me')).status, 401);
});

test('mot de passe d’un membre changé : l’ancien et ses jetons sont refusés aussitôt, les autres comptes gardent les leurs', async () => {
    const [chef, avant] = [await ouvrir(admin.email), await ouvrir(membre.email, 'bon-mdp', true)];
    assert.equal((await lire(avant)).status, 403);
    const res = await changer(membre.id, chef, { password: 'nouveau-mdp' });
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { token: null });
    assert.equal((await lire(avant)).status, 401);
    assert.equal((await post('/login', { email: membre.email, password: 'bon-mdp' })).status, 400);
    assert.equal((await lire(await ouvrir(membre.email, 'nouveau-mdp'))).status, 403);
    assert.equal((await lire(chef)).status, 200);
});

test('son propre mot de passe : l’actuel est demandé, cet appareil reste connecté et pas les autres', async () => {
    const [ici, ailleurs] = [await ouvrir(admin.email, 'bon-mdp', true), await ouvrir(admin.email)];
    for (const current of [undefined, 'mauvais', { $gt: '' }]) {
        const res = await changer(admin.id, ici, { password: 'nouveau-mdp', current });
        assert.equal(res.status, 403);
        assert.match((await res.json()).message, /actuel/);
    }
    assert.equal((await lire(ailleurs)).status, 200);
    const { token } = await (await changer(admin.id, ici, { password: 'nouveau-mdp', current: 'bon-mdp' })).json();
    assert.equal(jwt.verify(token, SECRET).expiresAt, jwt.verify(ici, SECRET).expiresAt);
    assert.equal((await lire(token)).status, 200);
    for (const vieux of [ici, ailleurs]) assert.equal((await lire(vieux)).status, 401);
});

test('connexion automatique : changer le mot de passe demande aussi l’actuel, et le jeton rendu reste automatique', async () => {
    config.CONNEXION_AUTO = true;
    const { token: auto } = await (await post('/login/auto', {})).json();
    assert.equal((await changer(admin.id, auto, { password: 'nouveau-mdp' })).status, 403);
    const { token } = await (await changer(admin.id, auto, { password: 'nouveau-mdp', current: 'bon-mdp' })).json();
    assert.equal((await lire(token)).status, 200);
    config.CONNEXION_AUTO = false;
    assert.equal((await lire(token)).status, 401, 'il ne survit pas à la connexion automatique');
});

test('mot de passe refusé : autre administrateur 403, trop court ou trop long 400, compte inconnu 404', async () => {
    const second = await User.createUser('second@exemple.test', 'second', await bcrypt.hash('mdp-second', 4), true);
    const chef = await ouvrir(admin.email);
    assert.equal((await changer(second.id, chef, { password: 'nouveau-mdp', current: 'bon-mdp' })).status, 403);
    assert.equal((await post('/login', { email: second.email, password: 'mdp-second' })).status, 200);
    for (const password of [undefined, '', 'court', 'a'.repeat(73), { $gt: '' }]) {
        assert.equal((await changer(membre.id, chef, { password })).status, 400, JSON.stringify(password));
    }
    for (const id of ['0123456789abcdef01234567', 'nimporte-quoi']) {
        assert.equal((await changer(id, chef, { password: 'nouveau-mdp' })).status, 404);
        assert.equal((await supprimer(id, chef)).status, 404);
    }
});

test('suppression : le compte perd aussitôt sa connexion, même après un redémarrage de l’API', async () => {
    const [chef, sien] = [await ouvrir(admin.email), await ouvrir(membre.email, 'bon-mdp', true)];
    assert.equal((await supprimer(membre.id, chef)).status, 204);
    assert.equal((await lire(sien)).status, 401);
    assert.equal((await post('/login', { email: membre.email, password: 'bon-mdp' })).status, 400);
    assert.equal((await supprimer(membre.id, chef)).status, 404);
    assert.deepEqual((await (await lire(chef)).json()).users.map((u) => u.pseudo), ['admin']);
    User.restart();
    await User.load();
    assert.equal((await lire(sien)).status, 401);
    // L'adresse est libre : un compte recréé avec elle n'hérite de rien.
    assert.equal((await post('/create', { ...nouveau, email: membre.email }, bearer(chef))).status, 200);
    assert.equal((await lire(sien)).status, 401);
});

test('suppression : jamais son propre compte, même écrit en majuscules', async () => {
    const chef = await ouvrir(admin.email);
    for (const id of [String(admin.id), String(admin.id).toUpperCase()]) assert.equal((await supprimer(id, chef)).status, 409);
    assert.equal((await lire(chef)).status, 200);
});

test('deux administrateurs qui se suppriment en même temps : il en reste un', async () => {
    const second = await User.createUser('second@exemple.test', 'second', await bcrypt.hash('bon-mdp', 4), true);
    const [a, b] = [await ouvrir(admin.email), await ouvrir(second.email)];
    const statuts = (await Promise.all([supprimer(second.id, a), supprimer(admin.id, b)])).map((r) => r.status);
    assert.deepEqual(statuts.sort(), [204, 401]);
    assert.equal(await User.countDocuments({ isAdmin: true }), 1);
});

test('suppression ratée en route : le compte reste entier, à supprimer de nouveau', async () => {
    await assert.rejects(User.deleteUser(membre.id, String(admin.id), async () => { throw new Error('base en panne'); }), /en panne/);
    const sien = await ouvrir(membre.email);
    assert.equal((await lire(sien)).status, 403);
});

test('compte créé par un autre processus (creer-admin) : reconnu sans redémarrer l’API', async () => {
    const { insertedId } = await User.collection.insertOne({ email: 'tiers@exemple.test', pseudo: 'tiers', password: await bcrypt.hash('bon-mdp', 4), isAdmin: true });
    assert.equal((await lire(await ouvrir('tiers@exemple.test'))).status, 200);
    // Un jeton d'avant les numéros de session, sur un compte d'avant eux.
    assert.equal((await lire(jeton({ id: String(insertedId) }))).status, 200);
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
