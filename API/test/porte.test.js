// La porte : voix reconnue, puis téléphone. L'oreille et le téléphone sont simulés ; les signatures, elles, sont vraies.
const { test, before, after, beforeEach, mock } = require('node:test');
const assert = require('node:assert/strict');
const { execFile } = require('node:child_process');
const crypto = require('node:crypto');
const path = require('node:path');
const { promisify } = require('node:util');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');

const SECRET = crypto.randomBytes(32).toString('hex');
process.env.TOKEN_SECRET = SECRET;
const app = require('../src/app');
const Absence = require('../src/models/absence.model');
const Ambiance = require('../src/models/ambiance.model');
const Porte = require('../src/models/porte.model');
const User = require('../src/models/user.model');
const Voix = require('../src/models/voix.model');
const { SimulatedLock } = require('../src/serrures/simule');

const CHEF = [1, 0.1, 0];
const MEMBRE = [0, 1, 0.1];
const INCONNU = [0.1, 0, 1];
const SITE = 'https://maison.exemple.test:8444';
let mongo, server, url, chef, chef2, membre, serrure, entendu;

before(async () => {
    mongo = await MongoMemoryServer.create();
    await mongoose.connect(mongo.getUri('test'));
    await Promise.all([Ambiance.init(), User.init(), Voix.init()]);
    chef = await User.createUser('chef@exemple.test', 'Chef', 'x', true);
    chef2 = await User.createUser('chef2@exemple.test', 'Chef 2', 'x', true);
    membre = await User.createUser('membre@exemple.test', 'Membre', 'x');
    server = app.listen(0, '127.0.0.1');
    await new Promise((resolve) => server.once('listening', resolve));
    url = `http://127.0.0.1:${server.address().port}/api/v1`;
});

after(async () => {
    server?.close();
    await mongoose.disconnect();
    await mongo?.stop();
});

beforeEach(async () => {
    await Promise.all([Absence.clear(), Ambiance.clear(), Porte.clear(), Voix.clear()]);
    serrure = new SimulatedLock();
    Porte.use(serrure);
    Voix.use({ isInstalled: () => true, wake: () => {}, listen: async () => entendu });
    for (const [compte, print] of [[chef, CHEF], [membre, MEMBRE]]) {
        await mongoose.connection.collection('voix').insertOne({
            user: idDe(compte), speakerModel: require('../src/voix/modeles').SPEAKER_MODEL, prints: Voix.PHRASES.map(() => print),
        });
    }
});

const idDe = (compte) => String(compte.id ?? compte._id);
const jeton = (compte, contenu, secret = SECRET) => ({
    Authorization: `Bearer ${jwt.sign({ id: idDe(compte), isAdmin: compte.isAdmin, expiresAt: Date.now() + 3_600_000, ...contenu }, secret)}`,
});
async function appeler(method, chemin, { compte = chef, corps, entetes = jeton(compte) } = {}) {
    const res = await fetch(`${url}/porte${chemin}`, {
        method, headers: { ...(corps && { 'Content-Type': 'application/json' }), ...entetes }, body: corps && JSON.stringify(corps),
    });
    const texte = await res.text();
    return { status: res.status, ...(texte.startsWith('{') ? JSON.parse(texte) : { texte }) };
}
const lire = (compte) => appeler('GET', '', { compte });

// 1,5 s de son : ce qu'il contient, c'est `entendu`.
function wav() {
    const n = 24000;
    const b = Buffer.alloc(44 + 2 * n);
    b.write('RIFF', 0); b.writeUInt32LE(b.length - 8, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16);
    b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(16000, 24); b.writeUInt32LE(32000, 28);
    b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(2 * n, 40);
    for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(9000 * Math.sin(i / 5)), 44 + 2 * i);
    return b;
}
async function dire(text, print = CHEF, compte = chef) {
    entendu = { text, print };
    const res = await fetch(`${url}/voix/ordre`, { method: 'POST', headers: { 'Content-Type': 'audio/wav', ...jeton(compte) }, body: wav() });
    return { status: res.status, ...await res.json() };
}

const b64 = (data) => Buffer.from(data).toString('base64url');
const sha256 = (data) => crypto.createHash('sha256').update(data).digest();
// Un téléphone : sa clé, et ce que le navigateur en rend. drapeaux : 0x01 touché, 0x04 personne vérifiée.
class Telephone {
    constructor(type = 'ec', options = { namedCurve: 'prime256v1' }) {
        Object.assign(this, crypto.generateKeyPairSync(type, options), { id: b64(crypto.randomBytes(16)) });
    }

    #affirme(type, challenge, { site = SITE, hote = new URL(site).hostname, drapeaux = 0x05, client = {} } = {}) {
        const clientData = Buffer.from(JSON.stringify({ type, challenge, origin: site, crossOrigin: false, ...client }));
        const appareil = Buffer.concat([sha256(hote), Buffer.from([drapeaux]), Buffer.alloc(4)]);
        return { clientData, appareil, reponse: { id: this.id, clientDataJSON: b64(clientData), authenticatorData: b64(appareil) } };
    }

    creer(challenge, options) {
        return { ...this.#affirme('webauthn.create', challenge, options).reponse, publicKey: b64(this.publicKey.export({ format: 'der', type: 'spki' })) };
    }

    signer(challenge, options) {
        const { clientData, appareil, reponse } = this.#affirme('webauthn.get', challenge, options);
        return { ...reponse, signature: b64(crypto.sign('sha256', Buffer.concat([appareil, sha256(clientData)]), this.privateKey)) };
    }
}
const defi = async (compte) => (await appeler('POST', '/phone/challenge', { compte })).challenge;
async function enregistrer(telephone = new Telephone(), compte = chef) {
    const res = await appeler('POST', '/phone', { compte, corps: telephone.creer(await defi(compte)) });
    assert.equal(res.status, 201, res.message);
    return telephone;
}
const confirmer = (corps, compte) => appeler('POST', '/confirm', { corps, compte });
const fermee = () => serrure.read().isLocked;

test('ouvrir : la voix, puis le téléphone ; l’ouverture est notée', async () => {
    assert.deepEqual(await lire(), {
        status: 200, name: "Porte d'entrée", isSimulated: true, isLocked: true, isOnline: true, lockAfterMinutes: 5, lockAt: null, lockProblem: null, canOpen: true,
        phone: null, request: null, openings: [],
    });
    const telephone = await enregistrer();
    assert.deepEqual(await dire('Ouvre la porte.'), {
        status: 202, text: 'Ouvre la porte.', person: 'Chef', done: 'Confirmez sur votre téléphone, dans la minute.', missed: [], isDoorLocked: null, needsPhone: true,
    });
    assert.equal(fermee(), true, 'la voix seule n’ouvre pas');
    const { request, phone } = await lire();
    assert.equal(request.person, 'Chef');
    assert.equal(phone.id, telephone.id);

    const avant = Date.now();
    const ouverte = await confirmer(telephone.signer(request.challenge));
    assert.deepEqual([ouverte.status, ouverte.isLocked, ouverte.request], [200, false, null]);
    assert.equal(fermee(), false);
    assert.equal(ouverte.openings.length, 1);
    const [{ at, ...reste }] = ouverte.openings;
    assert.deepEqual(reste, { person: 'Chef', isConfirmed: true });
    assert.ok(Date.parse(at) >= avant && Date.parse(at) <= Date.now());
});

test('verrouiller ne demande rien : au doigt par tout compte, à la voix par n’importe qui', async () => {
    serrure.unlock();
    const res = await appeler('POST', '/lock', { compte: membre });
    assert.deepEqual([res.status, res.isLocked, fermee()], [200, true, true]);
    for (const print of [INCONNU, MEMBRE]) {
        serrure.unlock();
        const { status, done, person } = await dire('Ferme la porte à clé', print);
        assert.deepEqual([status, done, person, fermee()], [202, 'Porte verrouillée.', null, true]);
    }
    await Voix.clear();
    serrure.unlock();
    assert.equal((await dire('Verrouille la porte')).status, 202, 'même sans aucune voix apprise');
    assert.deepEqual((await lire()).openings, []);
});

test('une voix inconnue, d’un compte simple ou sans téléphone ne demande rien', async () => {
    assert.deepEqual([(await dire('Ouvre la porte')).status, (await lire()).request], [409, null]);
    await enregistrer();
    const inconnue = await dire('Ouvre la porte', INCONNU);
    assert.equal(inconnue.status, 403);
    assert.match(inconnue.message, /Voix non reconnue/);
    const simple = await dire('Ouvre la porte', MEMBRE);
    assert.equal(simple.status, 403);
    assert.match(simple.message, /administrateur/);
    assert.equal((await lire()).request, null);
});

test('une ambiance à la voix verrouille la porte, si la voix est connue ; aucune ne l’ouvre', async (t) => {
    await enregistrer();
    await Ambiance.create({ name: 'Bonne nuit', lamps: [], locksDoor: true });
    serrure.unlock();
    assert.equal((await dire('Bonne nuit', INCONNU)).status, 403);
    assert.equal(fermee(), false, 'une voix inconnue ne lance pas l’ambiance');
    assert.deepEqual(await dire('Bonne nuit', MEMBRE), {
        status: 202, text: 'Bonne nuit', person: 'Membre', done: 'Ambiance « Bonne nuit » lancée, porte verrouillée.', missed: [], isDoorLocked: true, needsPhone: false,
    });
    assert.equal(fermee(), true);

    // Même nommée ainsi : la phrase demande l'ouverture, donc le téléphone.
    await Ambiance.create({ name: 'Ouvre la porte', lamps: [], locksDoor: true });
    assert.equal((await dire('Ouvre la porte')).needsPhone, true);
    assert.equal(fermee(), true);

    t.mock.method(console, 'error', () => {});
    serrure.unlock();
    serrure.lock = () => { throw new Error('débranchée'); };
    const muette = await dire('Bonne nuit');
    assert.equal(muette.status, 409);
    assert.match(muette.message, /pas verrouillée/);
});

test('une ambiance verrouille avant l’heure : l’échéance de l’ouverture est tenue', async (t) => {
    figer(t);
    const telephone = await enregistrer();
    await dire('Ouvre la porte');
    await confirmer(telephone.signer((await lire()).request.challenge));
    assert.notEqual((await lire()).lockAt, null);
    const { id } = await Ambiance.create({ name: 'Au lit', lamps: [], locksDoor: true });
    await Ambiance.launch(id);
    assert.deepEqual([(await lire()).isLocked, (await lire()).lockAt, fermee()], [true, null, true]);
});

test('le téléphone sans demande, trop tard, annulé ou deux fois : la porte ne s’ouvre pas', async () => {
    const telephone = await enregistrer();
    assert.equal((await confirmer(telephone.signer('x'))).status, 409, 'sans demande');

    await dire('Ouvre la porte');
    const vieux = (await lire()).request.challenge;
    mock.timers.enable({ apis: ['Date'], now: Date.now() + 61_000 });
    try {
        assert.equal((await lire()).request, null);
        assert.equal((await confirmer(telephone.signer(vieux))).status, 409, 'trop tard');
    } finally {
        mock.timers.reset();
    }
    await dire('Ouvre la porte');
    assert.equal((await confirmer(telephone.signer(vieux))).status, 403, 'une ancienne confirmation ne sert pas à la demande suivante');
    const { challenge } = (await lire()).request;
    assert.equal((await appeler('DELETE', '/request')).request, null);
    assert.equal((await confirmer(telephone.signer(challenge))).status, 409, 'annulée');
    assert.equal(fermee(), true);

    await dire('Ouvre la porte');
    const signature = telephone.signer((await lire()).request.challenge);
    const deux = await Promise.all([confirmer(signature), confirmer(signature)]);
    assert.deepEqual(deux.map((r) => r.status).sort(), [200, 409]);
    serrure.lock();
    assert.equal((await confirmer(signature)).status, 409, 'rejouée');
    assert.equal(fermee(), true);
    assert.equal((await lire()).openings.length, 1);
});

test('une fausse confirmation est refusée, et la vraie marche encore après', async () => {
    const telephone = await enregistrer();
    await dire('Ouvre la porte');
    const { challenge } = (await lire()).request;
    const bonne = telephone.signer(challenge);
    for (const [nom, corps, status] of [
        ['rien', undefined, 400], ['vide', {}, 400], ['illisible', { ...bonne, clientDataJSON: b64('{') }, 400], ['pas du texte', { ...bonne, signature: 3 }, 400],
        ['autre téléphone', new Telephone().signer(challenge), 403], ['autre défi', telephone.signer('x'), 403],
        ['signature abîmée', { ...bonne, signature: b64('x') }, 403],
        ['une création', telephone.creer(challenge), 403],
        ['autre site', telephone.signer(challenge, { site: 'https://voleur.exemple.test' }), 403],
        ['autre port', telephone.signer(challenge, { site: 'https://maison.exemple.test:9000' }), 403],
        ['appareil d’un autre site', telephone.signer(challenge, { hote: 'voleur.exemple.test' }), 403],
        ['dans un cadre', telephone.signer(challenge, { client: { crossOrigin: true } }), 403],
        ['personne pas vérifiée', telephone.signer(challenge, { drapeaux: 0x01 }), 403],
        ['pas touché', telephone.signer(challenge, { drapeaux: 0x04 }), 403],
        ['drapeaux changés après coup', { ...bonne, authenticatorData: telephone.signer(challenge, { drapeaux: 0x0d }).authenticatorData }, 403],
    ]) {
        assert.equal((await confirmer(corps)).status, status, nom);
        assert.equal(fermee(), true, nom);
    }
    assert.deepEqual((await lire()).openings, []);
    assert.equal((await confirmer(bonne)).status, 200);
});

test('le téléphone d’un autre compte ne confirme pas à sa place', async () => {
    await enregistrer();
    const autre = await enregistrer(new Telephone(), chef2);
    await dire('Ouvre la porte');
    assert.equal((await lire(chef2)).request, null);
    const signature = autre.signer((await lire()).request.challenge);
    assert.equal((await confirmer(signature, chef2)).status, 409);
    assert.equal((await confirmer(signature)).status, 403);
    assert.equal(fermee(), true);
});

test('un téléphone enregistré ne se remplace pas : il faut son accord, ou le serveur', async () => {
    const premier = await enregistrer();
    const second = new Telephone();
    const refus = await appeler('POST', '/phone', { corps: second.creer(await defi()) });
    assert.equal(refus.status, 409);
    assert.equal((await appeler('POST', '/phone/remove', { corps: second.signer(await defi()) })).status, 403);
    assert.equal((await appeler('POST', '/phone/remove', { corps: premier.signer('x') })).status, 409, 'sans défi');
    assert.equal((await lire()).phone.id, premier.id);

    const retire = await appeler('POST', '/phone/remove', { corps: premier.signer(await defi()) });
    assert.deepEqual([retire.status, retire.phone], [200, null]);
    await enregistrer(second);

    const oublier = (...args) => promisify(execFile)(process.execPath, [path.join(__dirname, '../scripts/oublier-telephone.js'), ...args],
        { env: { ...process.env, MONGO_URL: mongo.getUri('test') } });
    await assert.rejects(oublier(), { code: 2 });
    await assert.rejects(oublier('personne@exemple.test'), /Aucun compte/);
    assert.match((await oublier('chef@exemple.test')).stdout, /Téléphone oublié/);
    assert.equal((await lire()).phone, null);
    assert.match((await oublier('chef@exemple.test')).stdout, /n'avait pas/);
});

test('enregistrer : clés acceptées et refusées, défi à usage unique', async () => {
    for (const [nom, telephone, status] of [
        ['RSA 2048', new Telephone('rsa', { modulusLength: 2048 }), 201], ['RSA 1024', new Telephone('rsa', { modulusLength: 1024 }), 400],
        ['autre courbe', new Telephone('ec', { namedCurve: 'secp384r1' }), 400],
    ]) {
        const challenge = await defi();
        assert.equal((await appeler('POST', '/phone', { corps: telephone.creer(challenge) })).status, status, nom);
        assert.equal((await appeler('POST', '/phone', { corps: new Telephone().creer(challenge) })).status, 409, `${nom}, défi déjà servi`);
        await Porte.forgetPhone(idDe(chef));
    }
    const telephone = new Telephone();
    assert.equal((await appeler('POST', '/phone', { corps: telephone.creer(await defi(), { drapeaux: 0x01 }) })).status, 403);
    assert.equal((await appeler('POST', '/phone', { corps: { ...telephone.creer(await defi()), publicKey: b64('x') } })).status, 400);
    assert.equal((await lire()).phone, null);
});

test('serrure injoignable : l’ordre est refusé, l’essai reste noté ; base en panne : la porte reste fermée', async (t) => {
    const telephone = await enregistrer();
    const journal = t.mock.method(console, 'error', () => {});
    const panne = () => { throw new Error('détail interne'); };
    Porte.use({ name: 'Vraie', isSimulated: false, read: panne, unlock: panne, lock: panne });
    const { isLocked, isOnline } = await lire();
    assert.deepEqual([isLocked, isOnline], [null, false]);
    await dire('Ouvre la porte');
    const refus = await confirmer(telephone.signer((await lire()).request.challenge));
    assert.deepEqual([refus.status, refus.message], [409, 'La serrure ne répond pas']);
    assert.equal((await lire()).openings[0].isConfirmed, false);
    assert.equal((await appeler('POST', '/lock')).status, 409);
    assert.match(String(journal.mock.calls[0].arguments[0]), /détail interne/);

    Porte.use(serrure);
    await dire('Ouvre la porte');
    const signature = telephone.signer((await lire()).request.challenge);
    const creer = t.mock.method(mongoose.model('ouvertures'), 'create', async () => panne());
    assert.equal((await confirmer(signature)).status, 500);
    creer.mock.restore();
    assert.equal(fermee(), true);
});

test('un compte simple voit la porte et ses ouvertures, pas celles des autres, et ne peut que verrouiller', async () => {
    const telephone = await enregistrer();
    await dire('Ouvre la porte');
    await confirmer(telephone.signer((await lire()).request.challenge));
    await dire('Ouvre la porte');
    const { canOpen, phone, request, openings, isLocked } = await lire(membre);
    assert.deepEqual({ canOpen, phone, request, openings, isLocked }, { canOpen: false, phone: null, request: null, openings: [], isLocked: false });
    for (const [method, chemin] of [['PUT', '/settings'], ['POST', '/confirm'], ['DELETE', '/request'], ['POST', '/phone/challenge'], ['POST', '/phone'], ['POST', '/phone/remove']]) {
        assert.equal((await appeler(method, chemin, { compte: membre })).status, 403, chemin);
    }
    assert.notEqual((await lire()).request, null);
});

test('sans connexion valable : rien ne se lit ni ne se commande', async () => {
    for (const entetes of [{}, jeton(chef, { expiresAt: Date.now() - 1 }), jeton(chef, {}, 'autre')]) {
        for (const [method, chemin] of [['GET', ''], ['PUT', '/settings'], ['POST', '/lock'], ['POST', '/confirm'], ['DELETE', '/request'], ['POST', '/phone/challenge'], ['POST', '/phone'], ['POST', '/phone/remove']]) {
            assert.equal((await appeler(method, chemin, { entetes })).status, 401, `${method} ${chemin}`);
        }
    }
    assert.equal((await appeler('POST', '/unlock')).status, 404, 'aucune route n’ouvre directement');
});

const MINUTE = 60_000;
const reglerDelai = (lockAfterMinutes, compte) => appeler('PUT', '/settings', { corps: { lockAfterMinutes }, compte });
async function ouvrir(telephone) {
    await dire('Ouvre la porte');
    const res = await confirmer(telephone.signer((await lire()).request.challenge));
    assert.equal(res.status, 200, res.message);
    return res;
}
async function partir(isActive = true) {
    const res = await fetch(`${url}/absence`, {
        method: 'PUT', headers: { 'Content-Type': 'application/json', ...jeton(membre) }, body: JSON.stringify({ isActive, cleans: false }),
    });
    assert.equal(res.status, 200);
}
const lireAbsence = async () => (await fetch(`${url}/absence`, { headers: jeton(membre) })).json();
const echeance = async () => (await mongoose.model('portes').findById('maison').lean())?.lockAt ?? null;
// L'heure figée ; avancer(durée) l'avance puis fait ce que server.js fait chaque seconde.
function figer(t) {
    mock.timers.enable({ apis: ['Date'], now: Date.now() });
    t.after(() => mock.timers.reset());
    return async (duree) => {
        mock.timers.tick(duree);
        await Porte.run();
    };
}

test('après une ouverture, la porte se verrouille seule au bout de 5 minutes, une seule fois', async (t) => {
    const avancer = figer(t);
    const telephone = await enregistrer();
    const debut = Date.now();
    assert.equal((await ouvrir(telephone)).lockAt, new Date(debut + 5 * MINUTE).toISOString());
    await avancer(5 * MINUTE - 1);
    assert.equal(fermee(), false);
    await avancer(1);
    assert.deepEqual([fermee(), (await lire()).lockAt, await echeance()], [true, null, null]);
    serrure.unlock();
    await avancer(60 * MINUTE);
    assert.equal(fermee(), false, 'une ouverture à la clé n’est pas la sienne');
});

test('verrouillée à la main puis rouverte : le délai repart de la dernière ouverture', async (t) => {
    const avancer = figer(t);
    const telephone = await enregistrer();
    await ouvrir(telephone);
    await avancer(3 * MINUTE);
    await appeler('POST', '/lock');
    assert.equal(await echeance(), null);
    await ouvrir(telephone);
    await avancer(4 * MINUTE);
    assert.equal(fermee(), false);
    await avancer(MINUTE);
    assert.equal(fermee(), true);
});

test('le délai se règle, repart de maintenant porte ouverte, et survit à un redémarrage ; « jamais » laisse ouvert', async (t) => {
    const avancer = figer(t);
    const telephone = await enregistrer();
    await ouvrir(telephone);
    await avancer(4 * MINUTE);
    const { lockAfterMinutes, lockAt } = await reglerDelai(2);
    assert.deepEqual([lockAfterMinutes, lockAt], [2, new Date(Date.now() + 2 * MINUTE).toISOString()]);
    await avancer(2 * MINUTE);
    assert.equal(fermee(), true);

    await ouvrir(telephone);
    assert.equal((await reglerDelai(null)).lockAt, null);
    await Porte.load();
    assert.equal((await lire()).lockAfterMinutes, null);
    await avancer(60 * MINUTE);
    assert.equal(fermee(), false);
    assert.notEqual((await reglerDelai(1)).lockAt, null, 'remettre un délai compte aussi pour la porte déjà ouverte');
    await avancer(MINUTE);
    assert.equal(fermee(), true);

    for (const faux of [0, 61, 1.5, '5', undefined, true]) assert.equal((await reglerDelai(faux)).status, 400, String(faux));
    assert.equal((await reglerDelai(3, membre)).status, 403);
    assert.equal((await lire()).lockAfterMinutes, 1);
});

test('l’API redémarre porte ouverte : l’échéance tient toujours', async (t) => {
    const avancer = figer(t);
    await ouvrir(await enregistrer());
    await Porte.load();
    await avancer(5 * MINUTE - 1);
    assert.equal(fermee(), false);
    await avancer(1);
    assert.equal(fermee(), true);
});

test('départ en mode absence : verrouillée aussitôt ; ni un réglage ni le retour n’y touchent', async (t) => {
    const avancer = figer(t);
    await reglerDelai(null);
    serrure.unlock();
    await partir();
    await avancer(0);
    assert.deepEqual([fermee(), await echeance(), (await lireAbsence()).doorProblem], [true, null, null]);
    serrure.unlock();
    await partir();
    await avancer(MINUTE);
    assert.equal(fermee(), false, 'déjà parti');
    await partir(false);
    await avancer(MINUTE);
    assert.equal(fermee(), false, 'le retour ne verrouille pas');
});

test('pendant l’absence, « jamais » ne vaut pas : une porte ouverte se verrouille au bout de 5 minutes', async (t) => {
    const avancer = figer(t);
    const telephone = await enregistrer();
    await reglerDelai(null);
    await partir();
    await avancer(0);
    await ouvrir(telephone);
    await avancer(5 * MINUTE);
    assert.equal(fermee(), true);
});

test('serrure muette au départ : l’absence le dit, un nouvel essai toutes les 10 secondes, redémarrage compris', async (t) => {
    const avancer = figer(t);
    const journal = t.mock.method(console, 'error', () => {});
    serrure.unlock();
    let essais = 0;
    const panne = () => { throw new Error('détail interne'); };
    Porte.use({ name: 'Vraie', isSimulated: false, read: panne, unlock: panne, lock: () => { essais++; panne(); } });
    await partir();
    await avancer(0);
    assert.equal(essais, 1);
    assert.equal((await lireAbsence()).doorProblem, 'La serrure ne répond pas');
    assert.equal((await lire()).lockProblem, 'La serrure ne répond pas');
    await avancer(9_000);
    assert.equal(essais, 1);
    await avancer(1_000);
    assert.equal(essais, 2);
    assert.equal(journal.mock.callCount(), 1, 'une panne qui dure ne remplit pas le journal');
    assert.equal((await reglerDelai(null)).status, 200);

    await Porte.load();
    Porte.use(serrure);
    await avancer(0);
    assert.deepEqual([fermee(), (await lireAbsence()).doorProblem, await echeance()], [true, null, null]);
});

test('un verrouillage encore en route quand la porte est ouverte n’annule pas l’échéance de cette ouverture', async (t) => {
    const avancer = figer(t);
    const telephone = await enregistrer();
    let finir;
    Porte.use({ name: 'Lente', isSimulated: false, read: () => serrure.read(), unlock: () => serrure.unlock(), lock: () => new Promise((resolve) => { finir = resolve; }) });
    const verrouiller = appeler('POST', '/lock');
    while (!finir) await new Promise((resolve) => setTimeout(resolve, 5));
    await ouvrir(telephone);
    finir();
    await verrouiller;
    assert.notEqual(await echeance(), null);
    Porte.use(serrure);
    await avancer(5 * MINUTE);
    assert.equal(fermee(), true);
});

test('compte supprimé : plus de jeton, de voix, de téléphone ni d’ouverture en attente ; celui qui reste ouvre toujours', async () => {
    const parti = await User.createUser('parti@exemple.test', 'Parti', 'x', true);
    await mongoose.connection.collection('voix').insertOne({
        user: idDe(parti), speakerModel: require('../src/voix/modeles').SPEAKER_MODEL, prints: Voix.PHRASES.map(() => INCONNU),
    });
    const [sien, mien] = [await enregistrer(new Telephone(), parti), await enregistrer()];
    assert.equal((await dire('Ouvre la porte.', INCONNU)).person, 'Parti');
    const { challenge } = (await lire(parti)).request;

    const res = await fetch(`${url}/user/${idDe(parti)}`, { method: 'DELETE', headers: jeton(chef) });
    assert.equal(res.status, 204);
    assert.equal((await confirmer(sien.signer(challenge), parti)).status, 401);
    assert.equal((await lire(parti)).status, 401);
    assert.equal((await dire('Ouvre la porte.', INCONNU)).status, 403);
    assert.equal(fermee(), true);
    for (const [table, filtre] of [['voix', { user: idDe(parti) }], ['telephones', { _id: idDe(parti) }]]) {
        assert.equal(await mongoose.connection.collection(table).countDocuments(filtre), 0, table);
    }

    await dire('Ouvre la porte.');
    assert.equal((await confirmer(mien.signer((await lire()).request.challenge))).isLocked, false);
});
