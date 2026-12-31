// Le journal : chaque chose qui se passe dans la maison y laisse une ligne, et une seule. L'oreille et le téléphone sont simulés.
const { test, before, after, beforeEach, mock } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');

const SECRET = crypto.randomBytes(32).toString('hex');
const KEY = crypto.randomBytes(32).toString('hex');
process.env.TOKEN_SECRET = SECRET;
process.env.CARD_KEY = KEY;
process.env.TIME_ZONE = 'Europe/Paris';
process.env.POSITION = '48.85,2.35';
process.env.MAISON_CONNEXION_AUTO = '1';
const Soleil = require('../src/helpers/soleil');
const app = require('../src/app');
const Absence = require('../src/models/absence.model');
const Ambiance = require('../src/models/ambiance.model');
const Capteur = require('../src/models/capteur.model');
const Horaire = require('../src/models/horaire.model');
const Journal = require('../src/models/journal.model');
const Lumos = require('../src/models/lumos.model');
const Porte = require('../src/models/porte.model');
const Regle = require('../src/models/regle.model');
const Robot = require('../src/models/robot.model');
const User = require('../src/models/user.model');
const Voix = require('../src/models/voix.model');
const { SPEAKER_MODEL } = require('../src/voix/modeles');
const { SimulatedLock } = require('../src/serrures/simule');
const { SimulatedRobot } = require('../src/robots/simule');
const { SimulatedCard } = require('../scripts/carte-simulee');

const SECONDE = 1000;
const MINUTE = 60 * SECONDE;
const JOUR = 24 * 60 * MINUTE;
// Un mardi d'hiver à midi, heure de Paris (UTC+1).
const MIDI = Date.parse('2030-01-15T11:00:00Z');
const CHEF = [1, 0.1, 0];
const MEMBRE = [0, 1, 0.1];
const INCONNU = [0.1, 0, 1];
const SITE = 'https://maison.exemple.test';

let mongo, server, url, chef, membre, carte, serrure, robot, salon, entendu, nuit;

before(async () => {
    mongo = await MongoMemoryServer.create();
    await mongoose.connect(mongo.getUri('test'));
    await Promise.all([Ambiance.init(), Capteur.init(), Journal.init(), User.init(), Voix.init()]);
    chef = await User.createUser('chef@exemple.test', 'Chef', 'x', true);
    membre = await User.createUser('membre@exemple.test', 'Membre', 'x');
    // Seule l'heure est simulée : les délais du réseau et de la base restent réels.
    mock.timers.enable({ apis: ['Date'], now: MIDI });
    server = app.listen(0, '127.0.0.1');
    await new Promise((resolve) => server.once('listening', resolve));
    url = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
    mock.timers.reset();
    server?.close();
    await mongoose.disconnect();
    await mongo?.stop();
});

beforeEach(async () => {
    mock.timers.setTime(MIDI);
    Lumos.clear();
    await Promise.all([Absence, Ambiance, Capteur, Horaire, Porte, Regle, Voix].map((modele) => modele.clear()));
    serrure = new SimulatedLock();
    Porte.use(serrure);
    robot = new SimulatedRobot();
    Robot.use(robot);
    Voix.use({ isInstalled: () => true, wake: () => {}, listen: async () => entendu });
    for (const [compte, print] of [[chef, CHEF], [membre, MEMBRE]]) {
        await mongoose.connection.collection('voix').insertOne({ user: String(compte.id), speakerModel: SPEAKER_MODEL, prints: Voix.PHRASES.map(() => print) });
    }
    salon = false;
    carte = new SimulatedCard({ url, key: KEY, id: 'demo', sensors: [{ id: 'salon', room: 'Salon', read: () => ({ presence: salon }) }] });
    await carte.sync();
    nuit = await Ambiance.create({ name: 'Bonne nuit', lamps: [{ card: 'demo', id: 'plafond', isActive: false }], locksDoor: true });
    await Journal.clear();
});

const jeton = (compte, contenu) => ({
    Authorization: `Bearer ${jwt.sign({ id: String(compte.id), isAdmin: compte.isAdmin, expiresAt: Date.now() + 1000 * JOUR, ...contenu }, SECRET)}`,
});
const appeler = (method, chemin, corps, { compte = membre, entetes = jeton(compte) } = {}) => fetch(`${url}/api/v1${chemin}`, {
    method, headers: { ...(corps && { 'Content-Type': 'application/json' }), ...entetes }, body: corps && JSON.stringify(corps),
});
async function lire(compte = chef, suite = '') {
    const res = await appeler('GET', `/journal${suite}`, undefined, { compte });
    assert.equal(res.status, 200);
    return res.json();
}
// Les lignes, de la plus ancienne à la plus récente : [texte, comment, qui, problème].
const lignes = async (compte, suite) => (await lire(compte, suite)).events.map((e) => [e.text, e.how, e.person, e.problem]).reverse();

// Avance l'heure puis laisse la carte échanger : annoncer, recevoir l'ordre, le confirmer.
async function passer(duree = SECONDE) {
    mock.timers.tick(duree);
    for (let i = 0; i < 3; i++) await carte.sync();
}
async function attendre(condition) {
    for (let i = 0; i < 200 && !await condition(); i++) await new Promise((resolve) => setTimeout(resolve, 10));
}
const muette = () => { serrure.lock = serrure.unlock = () => { throw new Error('serrure muette (voulu par le test)'); }; };

function wav() {
    const n = 24000;
    const b = Buffer.alloc(44 + 2 * n);
    b.write('RIFF', 0); b.writeUInt32LE(b.length - 8, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16);
    b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(16000, 24); b.writeUInt32LE(32000, 28);
    b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(2 * n, 40);
    for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(9000 * Math.sin(i / 5)), 44 + 2 * i);
    return b;
}
// Ce que répond la maison ; compte : celui de l'appareil, qui n'est pas forcément celui de la voix.
async function demander(text, print, compte, contenu) {
    entendu = { text, print };
    const res = await fetch(`${url}/api/v1/voix/ordre`, { method: 'POST', headers: { 'Content-Type': 'audio/wav', ...jeton(compte, contenu) }, body: wav() });
    return res.status === 202 ? (await res.json()).done : res.status;
}
async function dire(text, print) {
    entendu = { text, print };
    return (await fetch(`${url}/api/v1/voix/ordre`, { method: 'POST', headers: { 'Content-Type': 'audio/wav', ...jeton(membre) }, body: wav() })).status;
}

const b64 = (data) => Buffer.from(data).toString('base64url');
const sha256 = (data) => crypto.createHash('sha256').update(data).digest();
// Un téléphone enregistré pour le chef ; rend ce qu'il répond à un défi.
async function enregistrer() {
    const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
    const id = b64(crypto.randomBytes(16));
    const appareil = Buffer.concat([sha256(new URL(SITE).hostname), Buffer.from([0x05]), Buffer.alloc(4)]);
    const affirmer = (type, challenge) => {
        const client = Buffer.from(JSON.stringify({ type, challenge, origin: SITE, crossOrigin: false }));
        const signature = crypto.sign('sha256', Buffer.concat([appareil, sha256(client)]), privateKey);
        return { id, clientDataJSON: b64(client), authenticatorData: b64(appareil), signature: b64(signature) };
    };
    const { challenge } = await (await appeler('POST', '/porte/phone/challenge', {}, { compte: chef })).json();
    const corps = { ...affirmer('webauthn.create', challenge), publicKey: b64(publicKey.export({ format: 'der', type: 'spki' })) };
    assert.equal((await appeler('POST', '/porte/phone', corps, { compte: chef })).status, 201);
    return (defi) => affirmer('webauthn.get', defi);
}
const defiEnAttente = async () => (await (await appeler('GET', '/porte', undefined, { compte: chef })).json()).request.challenge;
const confirmer = async (corps) => (await appeler('POST', '/porte/confirm', corps, { compte: chef })).status;

test('une ambiance : au doigt, à la voix, à heure fixe, et par qui', async () => {
    assert.deepEqual(await lire(), { events: [], hasMore: false });
    await appeler('POST', `/ambiances/${nuit.id}/launch`);
    mock.timers.tick(SECONDE);
    assert.equal(await dire('Bonne nuit', MEMBRE), 202);
    await Horaire.create({ ambiance: nuit.id, time: '12:05', days: [2] });
    await passer(5 * MINUTE);
    await Horaire.run();
    await Horaire.run();
    const lancee = 'Ambiance « Bonne nuit » lancée, porte verrouillée';
    assert.deepEqual(await lignes(), [
        [lancee, 'Au doigt', 'Membre', null], [lancee, 'À la voix', 'Membre', null], [lancee, 'Horaire : 12:05', null, null],
    ]);
    assert.equal((await lire()).events[0].at, new Date(MIDI + 5 * MINUTE + SECONDE).toISOString());
});

test('connexion automatique : le journal ne prétend pas savoir qui a touché l’écran', async () => {
    await appeler('POST', `/ambiances/${nuit.id}/launch`, undefined, { entetes: jeton(chef, { isAuto: true }) });
    assert.deepEqual((await lignes()).map(([, comment, qui]) => [comment, qui]), [['Au doigt', null]]);
});

test('une ambiance qui échoue, en partie ou tout à fait', async (t) => {
    t.mock.method(console, 'error', () => {});
    const film = await Ambiance.create({ name: 'Film', lamps: ['plafond', 'cave'].map((id) => ({ card: 'demo', id, isActive: false })) });
    await appeler('POST', `/ambiances/${film.id}/launch`);
    muette();
    await appeler('POST', `/ambiances/${nuit.id}/launch`);
    mock.timers.tick(MINUTE);
    assert.equal((await appeler('POST', `/ambiances/${film.id}/launch`)).status, 409);
    assert.deepEqual(await lignes(), [
        ['Ambiance « Film » lancée', 'Au doigt', 'Membre', 'Pas réglé : cave (carte demo)'],
        ['Ambiance « Bonne nuit » lancée', 'Au doigt', 'Membre', 'La serrure ne répondait pas'],
        ['Ambiance « Film » pas lancée', 'Au doigt', 'Membre', "Aucune lampe de l'ambiance n'est joignable"],
    ]);
});

test('un horaire dont la carte est débranchée : l’échec une fois, puis le rattrapage ; et de même le lendemain', async () => {
    const film = await Ambiance.create({ name: 'Film', lamps: [{ card: 'demo', id: 'plafond', isActive: true }] });
    await Horaire.create({ ambiance: film.id, time: '12:05', days: [2, 3] });
    for (const jour of [0, 1]) {
        mock.timers.setTime(MIDI + jour * JOUR + 5 * MINUTE);
        for (let i = 0; i < 4; i++) {
            await Horaire.run();
            mock.timers.tick(31 * SECONDE);
        }
        await carte.sync();
        await Horaire.run();
    }
    const echec = ['Ambiance « Film » pas lancée', 'Horaire : 12:05', null, "Aucune lampe de l'ambiance n'est joignable"];
    const succes = ['Ambiance « Film » rattrapée au retour de la carte : Plafonnier', 'Horaire : 12:05', null, null];
    assert.deepEqual(await lignes(), [echec, succes, echec, succes]);
});

test('un horaire qui suit le soleil se lit en français', async () => {
    for (const time of ['sunset+15', 'sunset', 'sunrise-90']) {
        const { id } = await Horaire.create({ ambiance: nuit.id, time, days: [3] });
        mock.timers.setTime(Date.parse(`${Soleil.momentOn('2030-01-16', time).replace(' ', 'T')}:00+01:00`));
        await Horaire.run();
        await Horaire.remove(id);
        mock.timers.setTime(MIDI);
    }
    assert.deepEqual((await lignes()).map(([, comment]) => comment).sort(), [
        'Horaire : 15 min après le coucher du soleil', 'Horaire : 90 min avant le lever du soleil', 'Horaire : coucher du soleil',
    ]);
});

test('une règle : allumé, puis éteint une seule fois, même si la carte tarde', async () => {
    await Regle.create({ sensor: { card: 'demo', id: 'salon' }, lamp: { card: 'demo', id: 'plafond' }, offAfterMinutes: 5 });
    await Regle.create({ sensor: { card: 'demo', id: 'salon' }, lamp: { card: 'autre', id: 'cave' } });
    await passer();
    salon = true;
    await passer();
    await passer();
    salon = false;
    await passer();
    await passer(6 * MINUTE);
    // La carte annonce encore la lampe allumée : l'ordre repart, sans nouvelle ligne.
    carte.lamps.find(({ id }) => id === 'plafond').isActive = true;
    const attendu = [
        ['Allumé : Plafonnier', "Règle : quelqu'un est entré (Salon)", null, null],
        ['Pas allumé : cave (carte autre)', "Règle : quelqu'un est entré (Salon)", null, 'Sa carte est hors ligne'],
        ['Éteint : Plafonnier', 'Règle : plus personne (Salon)', null, null],
    ];
    assert.deepEqual(await lignes(), attendu);
});

test('une règle pour toute une pièce : une seule ligne pour toutes ses lampes', async () => {
    const salonEntre = { sensor: { card: 'demo', id: 'salon' }, offAfterMinutes: 5 };
    await Regle.create({ ...salonEntre, room: 'Salon', brightness: 10 });
    await Regle.create({ ...salonEntre, room: 'Cave' });
    await passer();
    salon = true;
    await passer();
    salon = false;
    await passer();
    await passer(6 * MINUTE);
    assert.deepEqual(await lignes(), [
        ['Allumé : Plafonnier, Bande LED (10 %)', "Règle : quelqu'un est entré (Salon)", null, null],
        ['Pas allumé : Cave', "Règle : quelqu'un est entré (Salon)", null, 'Aucune lampe connue dans cette pièce'],
        ['Éteint : Plafonnier, Bande LED', 'Règle : plus personne (Salon)', null, null],
    ]);
});

test('une lampe qui n’obéit pas à l’extinction : une seule ligne', async () => {
    await Regle.create({ sensor: { card: 'demo', id: 'salon' }, lamp: { card: 'demo', id: 'plafond' }, offAfterMinutes: 1 });
    await passer();
    salon = true;
    await passer();
    salon = false;
    await passer();
    for (let i = 0; i < 4; i++) {
        mock.timers.tick(MINUTE);
        carte.lamps.find(({ id }) => id === 'plafond').isActive = true;
        await carte.sync();
    }
    assert.equal((await lignes()).filter(([texte]) => texte.startsWith('Éteint')).length, 1);
});

test('robot à heure fixe : son premier échec et son départ, pas chaque essai', async () => {
    await Horaire.create({ action: 'robot', time: '12:05', days: [2] });
    robot.block('une chaussette');
    mock.timers.tick(5 * MINUTE);
    for (let i = 0; i < 4; i++) {
        await Horaire.run();
        mock.timers.tick(30 * SECONDE);
    }
    robot.release();
    await Horaire.run();
    assert.deepEqual(await lignes(), [
        ['Robot aspirateur pas lancé', 'Horaire : 12:05', null, 'Robot bloqué : une chaussette'],
        ['Robot aspirateur lancé', 'Horaire : 12:05', null, null],
    ]);
});

test('départ et retour, robot et porte compris ; changer un réglage n’est pas un départ', async () => {
    await appeler('PUT', '/absence', { isActive: true });
    await attendre(async () => (await lignes()).length === 3);
    await appeler('PUT', '/absence', { isActive: true, simulates: false });
    await passer();
    await appeler('PUT', '/absence', { isActive: false });
    const [depart, ...reste] = await lignes();
    const retour = reste.pop();
    assert.deepEqual([depart, retour], [
        ['Départ : mode absence activé', 'Au doigt', 'Membre', null], ['Retour : mode absence terminé', 'Au doigt', 'Membre', null],
    ]);
    assert.deepEqual(reste.sort(), [['Porte verrouillée', 'Au départ', null, null], ['Robot aspirateur lancé', 'Au départ', null, null]]);
});

test('un départ et un retour dits à voix haute : par qui, sans ce qui a été dit', async () => {
    assert.equal(await dire('Je m’en vais', MEMBRE), 202);
    await attendre(async () => (await lignes()).length === 3);
    mock.timers.tick(SECONDE);
    assert.equal(await dire('Je suis de retour', MEMBRE), 202);
    const toutes = await lignes();
    assert.deepEqual(toutes.filter(([, comment]) => comment === 'À la voix'), [
        ['Départ : mode absence activé', 'À la voix', 'Membre', null], ['Retour : mode absence terminé', 'À la voix', 'Membre', null],
    ]);
    assert.equal(toutes.length, 4);
});

test('au départ, ce qui échoue est noté une fois, pas à chaque essai', async (t) => {
    t.mock.method(console, 'error', () => {});
    muette();
    robot.block('une chaussette');
    carte.lamps.find(({ id }) => id === 'plafond').isActive = true;
    await carte.sync();
    mock.timers.tick(MINUTE);
    await appeler('PUT', '/absence', { isActive: true });
    await attendre(async () => (await lignes()).length === 3);
    for (let i = 0; i < 3; i++) {
        await passer(61 * SECONDE);
        await Porte.run();
    }
    const echecs = (await lignes(chef, '?failed=1')).filter(([texte]) => !texte.startsWith('Robot'));
    assert.deepEqual(echecs, [
        ['Départ : mode absence activé', 'Au doigt', 'Membre', 'Encore allumé, carte hors ligne : Plafonnier'],
        ['Porte pas verrouillée', 'Au départ', null, 'La serrure ne répond pas'],
    ]);
    assert.equal((await lignes()).filter(([texte]) => texte === 'Robot aspirateur pas lancé').length, 1);
});

test('la porte : demandée, ouverte, reverrouillée seule ; l’ouverture ne se montre qu’aux administrateurs', async () => {
    const signer = await enregistrer();
    assert.equal(await dire('Ouvre la porte', CHEF), 202);
    const defi = await defiEnAttente();
    assert.equal(await confirmer({ ...signer(defi), signature: signer('autre').signature }), 403);
    assert.equal(await confirmer(signer(defi)), 200);
    mock.timers.tick(5 * MINUTE);
    await Porte.run();
    await appeler('POST', '/porte/lock');
    await dire('Verrouille la porte', INCONNU);
    const verrouillee = [
        ['Porte verrouillée', 'Seule, après une ouverture', null, null], ['Porte verrouillée', 'Au doigt', 'Membre', null], ['Porte verrouillée', 'À la voix', null, null],
    ];
    assert.deepEqual(await lignes(), [
        ['Ouverture de la porte demandée', 'À la voix', 'Chef', null],
        ['Porte pas ouverte', 'Sur le téléphone', 'Chef', "Ce n'est pas le téléphone enregistré"],
        ['Porte ouverte', 'À la voix, confirmé sur le téléphone', 'Chef', null],
        ...verrouillee,
    ]);
    // Un compte simple ne lit pas qu'elle avait été ouverte.
    assert.deepEqual(await lignes(membre), [verrouillee[0].with(1, null), ...verrouillee.slice(1)]);
});

test('la porte : voix inconnue, compte simple, serrure muette', async (t) => {
    t.mock.method(console, 'error', () => {});
    const signer = await enregistrer();
    assert.equal(await dire('Ouvre la porte', INCONNU), 403);
    assert.equal(await dire('Ouvre la porte', MEMBRE), 403);
    assert.equal(await dire('Ouvre la porte', CHEF), 202);
    muette();
    assert.equal(await confirmer(signer(await defiEnAttente())), 409);
    await appeler('POST', '/porte/lock');
    assert.equal(await dire('Allume tout', INCONNU), 403);
    const refus = ['Ouverture de la porte demandée', 'À la voix', 'Membre', 'Seul un administrateur peut ouvrir la porte.'];
    const muet = ['Porte pas verrouillée', 'Au doigt', 'Membre', 'La serrure ne répond pas'];
    assert.deepEqual(await lignes(chef, '?failed=1'), [
        ['Ouverture de la porte demandée', 'À la voix', null, 'Voix non reconnue'], refus,
        ['Porte pas ouverte', 'À la voix, confirmé sur le téléphone', 'Chef', 'La serrure ne répond pas'], muet,
    ]);
    // Le sien, et ce qui regarde toute la maison.
    assert.deepEqual(await lignes(membre), [refus, muet]);
});

test('un compte simple ne lit pas le nom des autres ; un compte supprimé n’en a plus', async () => {
    const lea = await User.createUser('lea@exemple.test', 'Léa', 'x');
    await appeler('POST', `/ambiances/${nuit.id}/launch`, undefined, { compte: lea });
    const qui = async (compte) => (await lignes(compte))[0][2];
    assert.deepEqual([await qui(chef), await qui(lea), await qui(membre)], ['Léa', 'Léa', null]);
    await User.deleteOne({ _id: lea.id });
    assert.equal(await qui(chef), null);
});

test('les plus récentes d’abord, par morceaux ; rien de plus de 8 jours', async () => {
    Journal.note({ text: 'ancienne' });
    await Journal.flush();
    mock.timers.tick(8 * JOUR + SECONDE);
    for (let i = 1; i <= 5; i++) Journal.note({ text: `${i}`, problem: i % 2 ? 'raté' : null });
    const textes = async (suite) => {
        const { events, hasMore } = await lire(chef, suite);
        return [events.map(({ text }) => text).join(''), hasMore];
    };
    assert.deepEqual(await textes('?limit=2'), ['54', true]);
    assert.deepEqual(await textes('?limit=5'), ['54321', false]);
    assert.deepEqual(await textes('?limit=2&failed=1'), ['53', true]);
    assert.deepEqual(await textes('?failed=1'), ['531', false]);
    for (const suite of ['?limit=0', '?limit=2001', '?limit=1.5', '?limit=x', '?failed=oui', '?failed=1&failed=1']) {
        assert.equal((await appeler('GET', `/journal${suite}`)).status, 400, suite);
    }
    assert.equal((await appeler('GET', '/journal', undefined, { entetes: {} })).status, 401);
    const { expireAfterSeconds } = (await mongoose.connection.collection('evenements').indexes()).find(({ key }) => key.at);
    assert.equal(expireAfterSeconds, 8 * 24 * 3600);
});

test('base en panne : l’action se fait, la ligne attend puis s’écrit une seule fois', async (t) => {
    const erreurs = t.mock.method(console, 'error', () => {});
    const { collection } = mongoose.model('evenements');
    const panne = t.mock.method(collection, 'bulkWrite', async () => { throw new Error('panne voulue par le test'); });
    Journal.note({ text: 'pendant' });
    await Journal.flush();
    await Journal.flush();
    assert.equal(erreurs.mock.callCount(), 1);
    assert.deepEqual(await lignes(), [['pendant', null, null, null]], 'visible sans attendre la base');
    assert.equal(await collection.countDocuments(), 0);
    panne.mock.restore();
    Journal.note({ text: 'après' });
    await Journal.flush();
    await Journal.flush();
    assert.equal(await collection.countDocuments(), 2);
    assert.deepEqual((await lignes()).map(([texte]) => texte), ['pendant', 'après']);
});

const JOURNEE = 'Qu’est-ce qui s’est passé aujourd’hui ?';
const ABSENCE = 'Qu’est-ce qui s’est passé en mon absence ?';
const RESERVE = "\nLes ouvertures de la porte ne se disent qu'à un administrateur.";

test('« qu’est-ce qui s’est passé aujourd’hui ? » : quelques lignes, les échecs d’abord, les répétitions regroupées, rien d’hier', async () => {
    const rien = "Aujourd'hui : rien au journal. Les lampes commandées à la main n'y sont pas.";
    assert.equal(await demander(JOURNEE, CHEF, chef), rien);
    mock.timers.setTime(MIDI - JOUR);
    Journal.note({ text: 'Robot aspirateur lancé', how: 'Horaire : 12:00' });
    mock.timers.setTime(MIDI);
    assert.equal(await demander(JOURNEE, CHEF, chef), rien);
    assert.equal(await demander('Qu’est-ce qui s’est passé hier ?', CHEF, chef), 'Hier, lundi 14 janvier : 1 ligne au journal.\n12 h – Robot aspirateur lancé (horaire : 12:00).');

    for (let i = 0; i < 3; i++) {
        Journal.note({ text: 'Allumé : Plafonnier', how: "Règle : quelqu'un est entré (Salon)" });
        mock.timers.tick(10 * MINUTE);
    }
    Journal.note({ text: 'Robot aspirateur pas lancé', how: 'Horaire : 12:30', problem: 'Batterie trop faible' });
    mock.timers.tick(MINUTE);
    assert.equal(await demander(JOURNEE, CHEF, chef), ["Aujourd'hui : 4 lignes au journal, dont 1 problème.",
        '12 h – Allumé : Plafonnier (3 fois, la dernière à 12 h 20).', '12 h 30 – Robot aspirateur pas lancé (horaire : 12:30) : Batterie trop faible.'].join('\n'));

    for (const nom of ['A', 'B', 'C', 'D', 'E']) {
        Journal.note({ text: `Ambiance « ${nom} » lancée`, how: 'Au doigt', user: membre.id });
        mock.timers.tick(MINUTE);
    }
    const reponse = await demander(JOURNEE, CHEF, chef);
    // Cinq au plus : l'échec, même ancien, puis le plus récent ; la règle qui se répète passe en dernier.
    assert.deepEqual(reponse.split('\n').map((ligne) => ligne.replace(/^.* – /, '')), ["Aujourd'hui : 9 lignes au journal, dont 1 problème.",
        'Robot aspirateur pas lancé (horaire : 12:30) : Batterie trop faible.', ...['B', 'C', 'D', 'E'].map((nom) => `Ambiance « ${nom} » lancée (au doigt).`), 'Et 4 autres lignes dans le journal (page Règles).']);
    assert.ok(!reponse.includes('Membre'));
    assert.equal(await demander(JOURNEE, INCONNU, chef), 403);
    assert.equal((await lire()).events.length, 10, 'demander ne note rien');
});

test('ce qui touche à l’ouverture de la porte ne se dit que si la voix et le compte sont d’un administrateur', async () => {
    const signer = await enregistrer();
    assert.equal(await dire('Ouvre la porte', INCONNU), 403);
    assert.equal(await dire('Ouvre la porte', MEMBRE), 403);
    assert.equal(await dire('Ouvre la porte', CHEF), 202);
    assert.equal(await confirmer(signer(await defiEnAttente())), 200);
    mock.timers.tick(6 * MINUTE);
    await Porte.run();
    const verrou = ['Porte verrouillée', 'Seule, après une ouverture', null, null];
    assert.deepEqual((await lignes()).at(-1), verrou);
    // La page non plus ne dit pas à un compte simple pourquoi elle s'est verrouillée.
    assert.deepEqual((await lignes(membre)).at(-1), verrou.with(1, null));

    const complet = await demander(JOURNEE, CHEF, chef);
    assert.match(complet, /Porte ouverte.*\n12 h 06 – Porte verrouillée \(seule, après une ouverture\)\./s);
    assert.match(complet, /Voix non reconnue/);
    assert.equal(await demander(JOURNEE, CHEF, chef, { isAuto: true }), complet);
    const reduit = `Aujourd'hui : 1 ligne au journal.\n12 h 06 – Porte verrouillée.${RESERVE}`;
    for (const [voix, compte] of [[MEMBRE, membre], [MEMBRE, chef], [CHEF, membre]]) assert.equal(await demander(JOURNEE, voix, compte), reduit);
    // La même phrase, qu'il y ait eu une ouverture ou non : elle n'apprend rien.
    await Journal.clear();
    assert.equal(await demander(JOURNEE, MEMBRE, membre), `Aujourd'hui : rien au journal. Les lampes commandées à la main n'y sont pas.${RESERVE}`);
});

test('« … en mon absence ? » : du départ au retour, en cours ou finie, et après un redémarrage', async () => {
    assert.match(await demander(ABSENCE, CHEF, chef), /^Aucune absence connue/);
    Journal.note({ text: 'Avant le départ' });
    mock.timers.tick(MINUTE);
    await Absence.set({ isActive: true, simulates: false, cleans: false }, { how: 'Au doigt' });
    await attendre(async () => (await lignes()).length === 3);
    assert.equal(await demander(ABSENCE, CHEF, chef), 'Depuis le départ, mardi 15 janvier à 12 h 01 : 1 ligne au journal.\n12 h 01 – Porte verrouillée (au départ).');
    mock.timers.tick(JOUR);
    Journal.note({ text: 'Cave : trop froid', how: '12 °C, 15 °C au moins' });
    mock.timers.tick(MINUTE);
    await Absence.set({ isActive: false }, { how: 'Au doigt' });
    mock.timers.tick(MINUTE);
    Journal.note({ text: 'Après le retour' });
    const attendu = ['Pendant la dernière absence, du mardi 15 janvier à 12 h 01 au mercredi 16 janvier à 12 h 02 : 2 lignes au journal.',
        'mardi 15, 12 h 01 – Porte verrouillée (au départ).', 'mercredi 16, 12 h 01 – Cave : trop froid (12 °C, 15 °C au moins).'].join('\n');
    assert.equal(await demander(ABSENCE, CHEF, chef), attendu);
    await Absence.load();
    assert.equal(await demander(ABSENCE, CHEF, chef), attendu);
    mock.timers.tick(10 * JOUR);
    assert.match(await demander(ABSENCE, CHEF, chef), /huit jours\.$/);
});

test('au retour, le résumé de l’absence se lit sans le demander : un jour, jamais pendant une autre absence, sans la porte pour un compte simple', async () => {
    const resume = async (compte) => {
        const res = await appeler('GET', '/absence/resume', undefined, { compte });
        assert.equal(res.status, 200);
        const { backAt, text } = await res.json();
        assert.equal(backAt, Absence.get().backAt);
        return text;
    };
    assert.equal((await fetch(`${url}/api/v1/absence/resume`)).status, 401);
    assert.equal(await resume(chef), null, 'jamais parti');
    await Absence.set({ isActive: true, simulates: false, cleans: false }, { how: 'Au doigt' });
    await attendre(async () => (await lignes()).some(([texte]) => texte === 'Porte verrouillée'));
    assert.equal(await resume(chef), null, 'pas encore rentré');

    // Quelqu'un ouvre pendant l'absence ; la porte se reverrouille seule.
    const signer = await enregistrer();
    assert.equal(await dire('Ouvre la porte', INCONNU), 403);
    assert.equal(await dire('Ouvre la porte', CHEF), 202);
    assert.equal(await confirmer(signer(await defiEnAttente())), 200);
    mock.timers.tick(6 * MINUTE);
    await Porte.run();
    mock.timers.tick(MINUTE);
    await Absence.set({ isActive: false }, { how: 'Au doigt' });
    const retour = new Date().toISOString();
    assert.equal(Absence.get().backAt, retour);

    const complet = await resume(chef);
    assert.match(complet, /^Pendant la dernière absence, mardi 15 janvier de 12 h à 12 h 07 : /);
    assert.match(complet, /Porte ouverte/);
    assert.equal(complet, await demander(ABSENCE, CHEF, chef), 'la même réponse qu’à la voix');
    const reduit = await resume(membre);
    assert.equal(reduit, await demander(ABSENCE, MEMBRE, membre));
    assert.ok(reduit.endsWith(RESERVE));
    assert.doesNotMatch(reduit.slice(0, -RESERVE.length), /ouver|voix|téléphone|Chef/i);

    await Absence.load();
    assert.equal(await resume(chef), complet, 'après un redémarrage');
    mock.timers.tick(JOUR - MINUTE);
    assert.equal(await resume(chef), complet);
    mock.timers.tick(MINUTE);
    assert.equal(await resume(chef), null, 'trop ancien');
    await Absence.set({ isActive: true, simulates: false, cleans: false }, { how: 'Au doigt' });
    assert.equal(await resume(chef), null, 'reparti');
    await attendre(async () => (await lignes()).at(-1)[0] === 'Porte verrouillée');
});
