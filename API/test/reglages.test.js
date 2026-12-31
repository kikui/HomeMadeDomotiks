// Les réglages dans un fichier : tout y est, rien de personnel, et ils se remettent sur la même base comme sur une neuve.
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
process.env.POSITION = '48.85,2.35';
const app = require('../src/app');
const Absence = require('../src/models/absence.model');
const Air = require('../src/models/air.model');
const Alerte = require('../src/models/alerte.model');
const Ambiance = require('../src/models/ambiance.model');
const Capteur = require('../src/models/capteur.model');
const Horaire = require('../src/models/horaire.model');
const Journal = require('../src/models/journal.model');
const Lumos = require('../src/models/lumos.model');
const Oubli = require('../src/models/oubli.model');
const Passage = require('../src/models/passage.model');
const Porte = require('../src/models/porte.model');
const Regle = require('../src/models/regle.model');
const Reveil = require('../src/models/reveil.model');
const User = require('../src/models/user.model');
const { SimulatedCard, PLUGS } = require('../scripts/carte-simulee');

const MODELES = [Absence, Air, Alerte, Ambiance, Capteur, Horaire, Journal, Oubli, Passage, Porte, Regle, Reveil];
let mongo, server, url, chef, membre;

before(async () => {
    mongo = await MongoMemoryServer.create();
    await mongoose.connect(mongo.getUri('test'));
    await Promise.all([Alerte.init(), Ambiance.init(), Journal.init(), User.init()]);
    chef = await User.createUser('chef@exemple.test', 'Zoé la cheffe', 'hache-du-mot-de-passe', true);
    membre = await User.createUser('membre@exemple.test', 'Membre', 'x');
    server = app.listen(0, '127.0.0.1');
    await new Promise((resolve) => server.once('listening', resolve));
    url = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
    server?.close();
    await mongoose.disconnect();
    await mongo?.stop();
});

// Une base neuve : plus aucun réglage, plus aucune carte entendue. Les comptes restent.
async function vider() {
    for (const modele of MODELES) await modele.clear();
    Lumos.clear();
}
beforeEach(vider);

const jeton = (compte) => ({ Authorization: `Bearer ${jwt.sign({ id: String(compte._id ?? compte.id), isAdmin: true, expiresAt: Date.now() + 3_600_000 }, SECRET)}` });
async function appeler(method, chemin = '', corps, entetes = jeton(chef)) {
    const res = await fetch(`${url}/api/v1/reglages${chemin}`, {
        method, headers: { ...(corps !== undefined && { 'Content-Type': 'application/json' }), ...entetes },
        body: corps === undefined ? undefined : typeof corps === 'string' ? corps : JSON.stringify(corps),
    });
    const texte = await res.text();
    return { status: res.status, texte, corps: texte.startsWith('{') ? JSON.parse(texte) : null };
}
const enregistrer = async () => (await appeler('GET')).corps;
async function remettre(fichier) {
    const { status, texte, corps } = await appeler('PUT', '', fichier);
    assert.equal(status, 200, texte);
    return corps;
}
const sansDate = ({ savedAt, ...reste }) => reste;
const lignes = async () => (await Journal.read({ id: String(chef._id), isAdmin: true })).events;

const SALON = { card: 'demo', id: 'salon' };
const TOUS = [1, 2, 3, 4, 5, 6, 7];

// Une maison où chaque sorte de réglage sert, loin des valeurs par défaut.
async function meubler() {
    const carte = new SimulatedCard({ url, key: KEY, id: 'demo', plugs: PLUGS });
    await carte.sync();
    Alerte.run();
    const nuit = await Ambiance.create({ name: 'Bonne nuit', lamps: [{ card: 'demo', id: 'plafond', isActive: false }], plugsOff: [{ card: 'demo', id: 'ventilateur' }], locksDoor: true });
    const film = await Ambiance.create({ name: 'Soirée film', lamps: [{ card: 'demo', id: 'bande', isActive: true, color: '#5a2ca0', brightness: 20 }] });
    await Regle.create({ sensor: SALON, lamp: { card: 'demo', id: 'plafond' }, offAfterMinutes: 5 });
    await Regle.create({ sensor: SALON, room: 'Salon', brightness: 30, color: '#ffb066', from: 'sunset+15', to: '23:30', isEnabled: false });
    await Air.create({ sensor: { card: 'demo', id: 'salle-de-bain' }, plug: { card: 'demo', id: 'deshumidificateur' }, measure: 'humidity', above: 65 });
    await Horaire.create({ ambiance: nuit.id, time: '23:00', days: TOUS });
    await Horaire.create({ action: 'robot', time: 'sunrise-30', days: [1, 3], isEnabled: false });
    await Reveil.create({ lamp: { card: 'demo', id: 'bande' }, brightness: 80, minutes: 20, time: '07:00', days: [1, 2, 3, 4, 5] });
    await Alerte.replace('demo', 'salon', { minTemperature: 17.5, maxTemperature: null, maxHumidity: 60, maxDrop: 4.5 });
    await Absence.set({ isActive: false, simulates: false, cleans: false });
    await Porte.setLockAfter({ lockAfterMinutes: 12 }, false);
    await Oubli.replace({ hours: 9 });
    await Passage.replace({ ignored: [SALON] });
    return { carte, nuit, film };
}

test('réservé à l’administrateur, le fichier d’un autre n’est même pas lu', async () => {
    for (const [method, chemin] of [['GET', ''], ['POST', '/apercu'], ['PUT', '']]) {
        const corps = method === 'GET' ? undefined : '{pas du json';
        assert.equal((await appeler(method, chemin, corps, {})).status, 401, `${method} ${chemin}`);
        const refus = await appeler(method, chemin, corps, jeton(membre));
        assert.equal(refus.status, 403, `${method} ${chemin}`);
        assert.doesNotMatch(refus.texte, /maison-reglages/);
    }
});

test('le fichier contient tous les réglages, avec le nom des ambiances et aucun identifiant de la base', async () => {
    await meubler();
    const { savedAt, seuils, ...fichier } = await enregistrer();
    assert.ok(Math.abs(Date.parse(savedAt) - Date.now()) < 60_000);
    assert.deepEqual(fichier, {
        type: 'maison-reglages', version: 1,
        ambiances: [
            { name: 'Bonne nuit', lamps: [{ card: 'demo', id: 'plafond', isActive: false }], plugsOff: [{ card: 'demo', id: 'ventilateur' }], locksDoor: true },
            { name: 'Soirée film', lamps: [{ card: 'demo', id: 'bande', isActive: true, color: '#5a2ca0', brightness: 20 }], plugsOff: [], locksDoor: false },
        ],
        regles: [
            { sensor: SALON, lamp: { card: 'demo', id: 'plafond' }, room: null, brightness: null, color: null, offAfterMinutes: 5, from: null, to: null, isEnabled: true },
            { sensor: SALON, lamp: null, room: 'Salon', brightness: 30, color: '#ffb066', offAfterMinutes: null, from: 'sunset+15', to: '23:30', isEnabled: false },
        ],
        air: [{ sensor: { card: 'demo', id: 'salle-de-bain' }, plug: { card: 'demo', id: 'deshumidificateur' }, measure: 'humidity', above: 65, isEnabled: true }],
        horaires: [
            { action: 'ambiance', ambiance: 'Bonne nuit', time: '23:00', days: TOUS, isEnabled: true },
            { action: 'robot', ambiance: null, time: 'sunrise-30', days: [1, 3], isEnabled: false },
        ],
        reveils: [{ lamp: { card: 'demo', id: 'bande' }, brightness: 80, minutes: 20, time: '07:00', days: [1, 2, 3, 4, 5], isEnabled: true }],
        absence: { simulates: false, cleans: false },
        porte: { lockAfterMinutes: 12 },
        prises: { hours: 9 },
        passages: { ignored: [SALON] },
    });
    assert.deepEqual(seuils.find(({ id }) => id === 'salon'), { ...SALON, room: 'Salon', minTemperature: 17.5, maxTemperature: null, maxHumidity: 60, maxDrop: 4.5 });
    assert.deepEqual(seuils.map(({ id }) => id).sort(), ['chambre', 'salle-de-bain', 'salon']);
});

test('ni compte, ni mot de passe, ni téléphone, ni voix, ni position dans le fichier', async () => {
    await meubler();
    const base = mongoose.connection;
    const id = String(chef._id);
    await base.collection('telephones').insertOne({ _id: id, id: 'cle-du-telephone', publicKey: 'CLE-PUBLIQUE', origin: 'https://maison.exemple.test', addedAt: new Date() });
    await base.collection('voix').insertOne({ user: id, speakerModel: 'modele-de-voix', prints: [[0.123456, 0.654321]] });
    await base.collection('ouvertures').insertOne({ at: new Date(), user: id, person: 'Zoé la cheffe', isConfirmed: true });
    Journal.note({ text: 'Porte ouverte', user: id, isPrivate: true });
    const { texte } = await appeler('GET');
    for (const secret of [id, String(membre._id), 'exemple.test', 'Zoé', 'Membre', 'hache-du-mot-de-passe', 'cle-du-telephone', 'CLE-PUBLIQUE', 'modele-de-voix',
        '0.123456', 'Porte ouverte', '48.85', '2.35', KEY, SECRET]) {
        assert.ok(!texte.includes(secret), secret);
    }
    // Et ce qu'on y ajouterait à la main n'entre pas.
    const fichier = JSON.parse(texte);
    const { before } = await remettre({ ...fichier, users: [{ email: 'intrus@exemple.test', isAdmin: true }], porte: { lockAfterMinutes: 7, phone: 'x', isLocked: false } });
    assert.equal(before.porte.lockAfterMinutes, 12);
    assert.deepEqual((await enregistrer()).porte, { lockAfterMinutes: 7 });
    assert.equal(await User.countDocuments(), 2);
    assert.equal(await base.collection('telephones').countDocuments(), 1);
    await base.collection('telephones').deleteMany({});
    await base.collection('voix').deleteMany({});
});

test('remis sur une base neuve, avant toute carte : tout revient, et tient à un redémarrage', async () => {
    await meubler();
    const fichier = await enregistrer();
    await vider();
    assert.deepEqual((await enregistrer()).ambiances, []);
    const { changes } = await remettre(fichier);
    assert.deepEqual(changes.ambiances, { same: 0, changed: 0, added: 2, removed: 0 });
    assert.deepEqual(changes.seuils, { same: 0, changed: 0, added: 3, removed: 0 });
    assert.deepEqual(changes.porte, { same: 0, changed: 1, added: 0, removed: 0 });
    assert.deepEqual(sansDate(await enregistrer()), sansDate(fichier));

    await Alerte.flush();
    for (const modele of [Absence, Air, Alerte, Horaire, Oubli, Passage, Porte, Regle, Reveil]) await modele.load();
    assert.deepEqual(sansDate(await enregistrer()), sansDate(fichier));
    // L'horaire lance bien la nouvelle ambiance, pas l'identifiant de l'ancienne base.
    const [nuit] = await Ambiance.findAll();
    assert.equal(Horaire.findAll()[0].ambiance, nuit.id);

    // La carte revient : ses capteurs reprennent leurs seuils.
    await new SimulatedCard({ url, key: KEY, id: 'demo', plugs: PLUGS }).sync();
    await Alerte.run();
    assert.deepEqual(sansDate(await enregistrer()), sansDate(fichier));
});

test('le même fichier deux fois : rien ne bouge, rien au journal', async () => {
    await meubler();
    const avant = [await Ambiance.findAll(), Regle.findAll(), Air.findAll(), Horaire.findAll(), Reveil.findAll()];
    const { changes } = await remettre(await enregistrer());
    for (const [partie, { changed, added, removed }] of Object.entries(changes)) assert.equal(changed + added + removed, 0, partie);
    assert.deepEqual([await Ambiance.findAll(), Regle.findAll(), Air.findAll(), Horaire.findAll(), Reveil.findAll()], avant);
    assert.ok(!(await lignes()).some(({ text }) => text.startsWith('Réglages')));
});

test('un fichier d’avant l’alerte « fenêtre peut-être ouverte » laisse ce seuil comme il est', async () => {
    await meubler();
    const fichier = await enregistrer();
    for (const seuil of fichier.seuils) delete seuil.maxDrop;
    const { changes } = await remettre(fichier);
    assert.deepEqual(changes.seuils, { same: 3, changed: 0, added: 0, removed: 0 });
    assert.equal((await enregistrer()).seuils.find(({ id }) => id === 'salon').maxDrop, 4.5);
});

test('l’aperçu annonce exactement ce qui change, sans rien changer ; puis revenir en arrière', async () => {
    const { nuit, film } = await meubler();
    const fichier = await enregistrer();
    // Depuis : une ambiance changée, une supprimée, une de plus et son horaire, un réveil et un seuil changés, une règle de plus.
    await Ambiance.replace(nuit.id, { name: 'bonne nuit', lamps: [], locksDoor: true });
    await Ambiance.remove(film.id);
    const fete = await Ambiance.create({ name: 'Fête', lamps: [{ card: 'demo', id: 'bande', isActive: true }] });
    await Horaire.create({ ambiance: fete.id, time: '20:00', days: [6] });
    const [reveil] = Reveil.findAll();
    await Reveil.replace(reveil.id, { ...reveil, time: '06:30' });
    await Regle.create({ sensor: { card: 'demo', id: 'chambre' }, lamp: { card: 'demo', id: 'chevet' } });
    await Alerte.replace('demo', 'salon', { minTemperature: null, maxTemperature: null, maxHumidity: null, maxDrop: null });
    const depuis = await enregistrer();

    const { corps: { changes: annonce } } = await appeler('POST', '/apercu', fichier);
    assert.deepEqual(sansDate(await enregistrer()), sansDate(depuis), "l'aperçu ne change rien");
    assert.deepEqual(annonce.ambiances, { same: 0, changed: 1, added: 1, removed: 1 });
    assert.deepEqual(annonce.regles, { same: 2, changed: 0, added: 0, removed: 1 });
    assert.deepEqual(annonce.reveils, { same: 0, changed: 1, added: 0, removed: 0 });
    assert.deepEqual(annonce.seuils, { same: 2, changed: 1, added: 0, removed: 0 });
    assert.equal(annonce.horaires.removed, 1);

    const { changes, before } = await remettre(fichier);
    assert.deepEqual(changes, annonce);
    assert.deepEqual(sansDate(await enregistrer()), sansDate(fichier));
    // Changés sur place : les mêmes, avec ce que la maison en retient.
    assert.ok((await Ambiance.findAll()).some(({ id }) => id === nuit.id));
    assert.equal(Reveil.findAll()[0].id, reveil.id);
    const [ligne] = await lignes();
    assert.equal(ligne.text, 'Réglages remis depuis un fichier');
    assert.equal(ligne.person, 'Zoé la cheffe');

    await remettre(before);
    const revenu = await enregistrer();
    const trier = (liste) => liste.map((un) => JSON.stringify(un)).sort();
    for (const partie of ['ambiances', 'regles', 'air', 'horaires', 'reveils', 'seuils']) assert.deepEqual(trier(revenu[partie]), trier(depuis[partie]), partie);
});

test('un fichier abîmé est refusé en entier, en disant où : rien n’a bougé', async () => {
    await meubler();
    const bon = await enregistrer();
    const [regle] = bon.regles;
    const cas = [
        [[], /pas un fichier de réglages/],
        [{}, /pas un fichier de réglages/],
        [{ ...bon, type: 'autre' }, /pas un fichier de réglages/],
        [{ ...bon, version: 2 }, /version plus récente/],
        [{ ...bon, version: '1' }, /version inconnue/],
        [{ ...bon, horaires: undefined }, /il manque « horaires »/],
        [{ ...bon, reveils: {} }, /il manque « reveils »/],
        [{ ...bon, porte: null }, /il manque « porte »/],
        [{ ...bon, ambiances: [...bon.ambiances, null] }, /Ambiance n° 3 du fichier : Nom/],
        [{ ...bon, ambiances: [...bon.ambiances, { ...bon.ambiances[0], name: 'BONNE NUIT' }] }, /Ambiance n° 3 du fichier : « BONNE NUIT » en double/],
        [{ ...bon, ambiances: [bon.ambiances[1]] }, /Horaire n° 1 du fichier : Cette ambiance n'existe plus/],
        [{ ...bon, regles: [regle, { ...regle, offAfterMinutes: 0 }] }, /Règle n° 2 du fichier : offAfterMinutes/],
        [{ ...bon, regles: Array(51).fill(regle) }, /Règle : 50 au plus, le fichier en a 51/],
        [{ ...bon, air: [{ ...bon.air[0], measure: 'temperature', above: 25 }] }, /Règle de prise n° 1 du fichier : Un déshumidificateur réchauffe/],
        [{ ...bon, reveils: [{ ...bon.reveils[0], time: '25:00' }] }, /Réveil n° 1 du fichier : Heure/],
        [{ ...bon, seuils: [bon.seuils[0], bon.seuils[0]] }, /Seuils n° 2 du fichier : capteur .* en double/],
        [{ ...bon, seuils: [{ ...bon.seuils[0], maxHumidity: 500 }] }, /Seuils n° 1 du fichier : Seuil « trop humide »/],
        [{ ...bon, seuils: [{ ...bon.seuils[0], id: { $gt: '' } }] }, /Seuils n° 1 du fichier : card et id/],
        [{ ...bon, absence: { simulates: 'oui', cleans: true } }, /Mode absence, simulates/],
        [{ ...bon, porte: { lockAfterMinutes: 0 } }, /lockAfterMinutes/],
        [{ ...bon, prises: { hours: 0 } }, /hours/],
        [{ ...bon, prises: null }, /hours/],
        [{ ...bon, passages: null }, /ignored/],
        [{ ...bon, passages: { ignored: [{ card: 'Démo', id: 'salon' }] } }, /ignored/],
    ];
    for (const [fichier, message] of cas) {
        // Une ambiance de moins : si quoi que ce soit était appliqué avant le refus, cela se verrait.
        for (const [method, chemin] of [['POST', '/apercu'], ['PUT', '']]) {
            const refus = await appeler(method, chemin, fichier);
            assert.equal(refus.status, 400, `${message} : ${refus.texte}`);
            assert.match(refus.corps.message, message);
        }
    }
    assert.deepEqual(sansDate(await enregistrer()), sansDate(bon));
});

test('un réveil d’une seule fois n’est pas dans le fichier, et le reste de la maison ne l’efface pas', async () => {
    await meubler();
    const demain = new Date(Date.now() + 24 * 3_600_000).toISOString().slice(0, 10);
    await Reveil.setOnce({ lamp: { card: 'demo', id: 'bande' }, moment: `${demain} 09:10` });
    const fichier = await enregistrer();
    assert.equal(fichier.reveils.length, 1);
    await remettre({ ...fichier, reveils: [] });
    assert.deepEqual(Reveil.findAll().map(({ date }) => date), [demain]);
    // Vingt réveils en tout : refusé avant de rien supprimer.
    const plein = await appeler('PUT', '', { ...fichier, ambiances: [], horaires: [], reveils: Array(20).fill(fichier.reveils[0]) });
    assert.equal(plein.status, 409);
    assert.match(plein.corps.message, /20 réveils au plus/);
    assert.equal((await Ambiance.findAll()).length, 2);
});

test('un capteur arrivé depuis garde ses seuils ; un jour sauté le reste', async () => {
    await meubler();
    const fichier = await enregistrer();
    const [horaire] = Horaire.findAll();
    const demain = new Date(Date.now() + 2 * 24 * 3_600_000).toISOString().slice(0, 10);
    await Horaire.setSkipped(horaire.id, { day: demain, isSkipped: true });
    const { changes } = await remettre({ ...fichier, seuils: [], horaires: fichier.horaires.map((un) => ({ ...un, isEnabled: true, time: un.action === 'robot' ? '10:00' : '22:30' })) });
    assert.deepEqual(changes.seuils, { same: 0, changed: 0, added: 0, removed: 0 });
    assert.deepEqual(changes.horaires, { same: 0, changed: 2, added: 0, removed: 0 });
    assert.equal((await enregistrer()).seuils.length, 3);
    const change = Horaire.findAll().find(({ id }) => id === horaire.id);
    assert.deepEqual([change.time, change.skipped], ['22:30', [demain]]);
});

test('pendant une absence : elle continue, et ne recommence pas', async () => {
    await meubler();
    const fichier = await enregistrer();
    await Absence.set({ isActive: true, simulates: true, cleans: true });
    const { since } = Absence.get();
    await remettre(fichier);
    const { isActive, simulates, cleans, since: apres } = Absence.get();
    assert.deepEqual([isActive, simulates, cleans, apres], [true, false, false, since]);
});

test('un fichier de toutes les limites passe, un plus gros est refusé', async () => {
    const lamps = Array.from({ length: 64 }, (_, i) => ({ card: 'c'.repeat(32), id: `${'l'.repeat(29)}-${i}`, isActive: true, color: '#ffffff', brightness: 100 }));
    const vide = await enregistrer();
    const gros = { ...vide, ambiances: Array.from({ length: 50 }, (_, i) => ({ name: `${'n'.repeat(37)} ${i}`, lamps, locksDoor: true })) };
    assert.ok(JSON.stringify(gros, null, 2).length > 100_000);
    const { status, texte } = await appeler('PUT', '', JSON.stringify(gros));
    assert.equal(status, 200, texte);
    assert.equal((await enregistrer()).ambiances.length, 50);
    assert.equal((await appeler('POST', '/apercu', { ...vide, reste: 'x'.repeat(1_100_000) })).status, 413);
});

test('base en panne au milieu : le dit, et le même fichier finit le travail', async () => {
    await meubler();
    const fichier = await enregistrer();
    await vider();
    const erreurs = mock.method(console, 'error', () => {});
    const panne = mock.method(Regle, 'create', async () => { throw new Error('base injoignable'); });
    const rate = await appeler('PUT', '', fichier);
    panne.mock.restore();
    erreurs.mock.restore();
    assert.equal(rate.status, 409);
    assert.match(rate.corps.message, /recommencer avec le même fichier/);
    assert.match((await lignes())[0].problem, /Une partie seulement/);
    await remettre(fichier);
    assert.deepEqual(sansDate(await enregistrer()), sansDate(fichier));
});

test('deux à la fois : le second est refusé', async () => {
    await meubler();
    const fichier = { ...await enregistrer(), ambiances: [], horaires: [] };
    const statuts = (await Promise.all([appeler('PUT', '', fichier), appeler('PUT', '', fichier)])).map(({ status }) => status);
    assert.ok(statuts.includes(200) && statuts.every((status) => [200, 409].includes(status)), String(statuts));
});

test('un fichier d’avant, sans la durée des prises oubliées, est accepté et ne la change pas', async () => {
    await meubler();
    const { prises, ...ancien } = await enregistrer();
    assert.deepEqual((await remettre(ancien)).changes.prises, { same: 1, changed: 0, added: 0, removed: 0 });
    assert.deepEqual((await enregistrer()).prises, prises);
    assert.deepEqual((await remettre({ ...ancien, prises: { hours: null } })).changes.prises, { same: 0, changed: 1, added: 0, removed: 0 });
    assert.deepEqual((await enregistrer()).prises, { hours: null });
});

test('un fichier d’avant, sans les pièces écoutées pendant une absence, est accepté et ne les change pas', async () => {
    await meubler();
    const { passages, ...ancien } = await enregistrer();
    assert.deepEqual((await remettre(ancien)).changes.passages, { same: 1, changed: 0, added: 0, removed: 0 });
    assert.deepEqual((await enregistrer()).passages, passages);
    assert.deepEqual((await remettre({ ...ancien, passages: { ignored: [] } })).changes.passages, { same: 0, changed: 1, added: 0, removed: 0 });
    assert.deepEqual((await enregistrer()).passages, { ignored: [] });
});
