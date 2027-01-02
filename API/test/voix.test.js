// La commande vocale : ce qui est compris, qui est reconnu, et ce que les lampes en font. L'oreille est simulée (aucun modèle à
// télécharger) ; `npm run voix:mesurer` essaie les vrais modèles sur de vraies voix.
const { test, before, after, beforeEach, mock } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');

const SECRET = crypto.randomBytes(32).toString('hex');
const KEY = crypto.randomBytes(32).toString('hex');
process.env.TOKEN_SECRET = SECRET;
process.env.CARD_KEY = KEY;
// Un dossier vide : le test ne dépend pas de modèles installés ou non.
process.env.VOIX_MODELES = fs.mkdtempSync(path.join(os.tmpdir(), 'voix-'));
const config = require('../config');
const app = require('../src/app');
const Absence = require('../src/models/absence.model');
const Air = require('../src/models/air.model');
const Alerte = require('../src/models/alerte.model');
const Ambiance = require('../src/models/ambiance.model');
const Appareil = require('../src/models/appareil.model');
const Capteur = require('../src/models/capteur.model');
const Carte = require('../src/models/carte.model');
const Horaire = require('../src/models/horaire.model');
const Lumos = require('../src/models/lumos.model');
const Minuterie = require('../src/models/minuterie.model');
const Journal = require('../src/models/journal.model');
const Oubli = require('../src/models/oubli.model');
const Pause = require('../src/models/pause.model');
const Porte = require('../src/models/porte.model');
const Prise = require('../src/models/prise.model');
const Regle = require('../src/models/regle.model');
const Reveil = require('../src/models/reveil.model');
const Robot = require('../src/models/robot.model');
const User = require('../src/models/user.model');
const Voix = require('../src/models/voix.model');
const { SimulatedRobot } = require('../src/robots/simule');
const { SimulatedLock } = require('../src/serrures/simule');
const { understand } = require('../src/voix/comprendre');
const { hear } = require('../src/voix/entendre');
const { LocalEar } = require('../src/voix/local');
const { PLUGS, SimulatedCard } = require('../scripts/carte-simulee');

// Deux voix qui ne se ressemblent pas, et une troisième, inconnue.
const LEA = [1, 0.1, 0];
const TOM = [0, 1, 0.1];
const INCONNU = [0.1, 0, 1];
// Ce que l'oreille entendra au prochain enregistrement.
let entendu, installe, reveils, ecoutes;
// Ce que donnera une seconde écoute du même son ; null : la même chose.
let reentendu = null;
const oreille = {
    isInstalled: () => installe,
    wake: () => { reveils++; },
    listen: async (samples, { isSecond = false } = {}) => {
        ecoutes++;
        if (entendu instanceof Error) throw entendu;
        return isSecond ? { text: reentendu ?? entendu.text, print: null } : entendu;
    },
};

let mongo, server, url, carte, robot, serrure, lea, tom;

before(async () => {
    mongo = await MongoMemoryServer.create();
    await mongoose.connect(mongo.getUri('test'));
    await Promise.all([Ambiance.init(), Voix.init(), User.init()]);
    lea = await User.createUser('lea@exemple.test', 'Léa', 'x');
    tom = await User.createUser('tom@exemple.test', 'Tom', 'x');
    server = app.listen(0, '127.0.0.1');
    await new Promise((resolve) => server.once('listening', resolve));
    url = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
    server?.close();
    await mongoose.disconnect();
    await mongo?.stop();
    fs.rmSync(process.env.VOIX_MODELES, { recursive: true });
});

beforeEach(async () => {
    await Promise.all([Absence, Air, Alerte, Ambiance, Appareil, Capteur, Carte, Horaire, Minuterie, Oubli, Pause, Porte, Prise, Regle, Reveil, Voix].map((modele) => modele.clear()));
    robot = new SimulatedRobot();
    Robot.use(robot);
    serrure = new SimulatedLock();
    Porte.use(serrure);
    Voix.use(oreille);
    installe = true;
    reveils = 0;
    ecoutes = 0;
    reentendu = null;
    Lumos.clear();
    carte = new SimulatedCard({ url, key: KEY, id: 'demo' });
    await carte.sync();
});

// Un WAV : `secondes` de son, au volume donné.
function wav({ secondes = 1.5, volume = 0.3, taux = 16000, canaux = 1, bits = 16, format = 1 } = {}) {
    const n = Math.round(secondes * taux);
    const b = Buffer.alloc(44 + 2 * n);
    b.write('RIFF', 0); b.writeUInt32LE(b.length - 8, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16);
    b.writeUInt16LE(format, 20); b.writeUInt16LE(canaux, 22); b.writeUInt32LE(taux, 24); b.writeUInt32LE(2 * taux, 28);
    b.writeUInt16LE(2, 32); b.writeUInt16LE(bits, 34); b.write('data', 36); b.writeUInt32LE(2 * n, 40);
    for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(volume * 32767 * Math.sin(i / 5)), 44 + 2 * i);
    return b;
}

const jeton = (compte, contenu, secret = SECRET) => ({
    Authorization: `Bearer ${jwt.sign({ id: compte.id ?? String(compte._id), isAdmin: false, expiresAt: Date.now() + 3_600_000, ...contenu }, secret)}`,
});
const appeler = (method, chemin, { compte = lea, corps, entetes = jeton(compte), type = 'audio/wav' } = {}) =>
    fetch(`${url}/api/v1/voix${chemin}`, { method, headers: { ...(corps && { 'Content-Type': type }), ...entetes }, body: corps });
const lire = async (compte) => (await appeler('GET', '', { compte })).json();
async function apprendre(compte, print) {
    for (let i = 0; i < Voix.PHRASES.length; i++) {
        entendu = { text: null, print };
        assert.equal((await appeler('POST', '/phrases', { compte, corps: wav() })).status, 201);
    }
}
async function dire(text, print = LEA, options = {}) {
    entendu = { text, print };
    const res = await appeler('POST', '/ordre', { corps: wav(), ...options });
    return { status: res.status, ...await res.json() };
}
const allumees = async () => {
    await carte.sync();
    return carte.lamps.filter((l) => l.isActive).map((l) => l.id);
};

const lampe = (id, name, reste) => ({ card: 'demo', id, name, isActive: false, color: null, brightness: null, wanted: null, isOnline: true, ...reste });
const MAISON = {
    lamps: [
        lampe('plafond', 'Plafonnier'),
        lampe('chevet', 'Lampe de chevet', { isActive: true, brightness: 50 }),
        lampe('bande', 'Bande LED', { isActive: true, color: '#ffb066', brightness: 60 }),
        lampe('bain', 'Lumière de la salle de bain'),
    ],
    ambiances: [{ id: 'nuit', name: 'Bonne nuit' }, { id: 'film', name: 'Soirée film' }],
};
const comprendre = (text, maison = MAISON) => {
    const ordre = understand(text, maison);
    if (ordre.type === 'refused') return null;
    if (ordre.type === 'ambiance') return ordre.id;
    return Object.fromEntries(ordre.orders.map(({ card, id, ...reglages }) => [id, reglages]));
};
const ON = { isActive: true };
const OFF = { isActive: false };

test('comprend les ordres simples, tels que la reconnaissance les écrit', () => {
    for (const [phrase, attendu] of [
        ['Allumez le plafonnier.', { plafond: ON }],
        ['Alllume la lampe de chevet, s’il te plaît.', { chevet: ON }],
        ['Peux-tu éteindre le chevet ?', { chevet: OFF }],
        ['Éteint la lumière dans la salle de bain', { bain: OFF }],
        ['Éteins le plafonnier et la bande', { plafond: OFF, bande: OFF }],
        ['éteins toutes les lumières de la maison', { plafond: OFF, chevet: OFF, bande: OFF, bain: OFF }],
        ['était le plafonnier', { plafond: OFF }],
        ['est un tout.', { plafond: OFF, chevet: OFF, bande: OFF, bain: OFF }],
        ['Mais la bande en bleu.', { bande: { ...ON, color: '#0000ff' } }],
        ['Mets les lumières en rouge', { bande: { ...ON, color: '#ff0000' } }],
        ['passe la bande du rouge au vert', { bande: { ...ON, color: '#00ff00' } }],
        ['la bande à quatre-vingt-dix pourcent', { bande: { ...ON, brightness: 90 } }],
        ['règle le chevet à 20 %', { chevet: { ...ON, brightness: 20 } }],
        ['la bande au maximum', { bande: { ...ON, brightness: 100 } }],
        ['bande à zéro pour cent', { bande: OFF }],
        ['allume la bande en jaune à dix pour cent', { bande: { ...ON, color: '#ffd000', brightness: 10 } }],
        ['Baisse la lumière.', { chevet: { ...ON, brightness: 25 }, bande: { ...ON, brightness: 35 } }],
        ['plus de lumière', { chevet: { ...ON, brightness: 75 }, bande: { ...ON, brightness: 85 } }],
        ['la bande moins fort', { bande: { ...ON, brightness: 35 } }],
        ['augmente la bande de dix pour cent', { bande: { ...ON, brightness: 70 } }],
        ['Bonne nuit.', 'nuit'], ['Lance l’ambiance soirée film', 'film'], ['Mais l’ambiance bonne nuit', 'nuit'], ['Soirée fine.', 'film'],
    ]) assert.deepEqual(comprendre(phrase), attendu, phrase);
});

test('une question mal entendue, ou finie par un petit mot de trop, a sa réponse ; un ordre fini ainsi reste à redire', () => {
    const { DEMO, effect } = require('../scripts/mesurer-voix');
    const lire = (phrase) => effect(understand(phrase, DEMO));
    for (const [phrase, attendu] of [
        ['Est-ce que les capteurs répondent à', 'question:alerts::well:silent'], ['Y a-t-il un capteur en panne qui', 'question:alerts::any:silent'], ['Y a-t-il un capteur en peine?', 'question:alerts::any:silent'],
        ['Dans combien de temps le ventilateur s’éteint et', 'question:timers:prise ventilateur:'], ['Est-ce que la serrure ne répond plus ou', 'question:device::silent:serrure'],
        ['Est-ce que la cellule répond?', 'question:device::answers:serrure'], ['Est-ce que la CSE est en panne?', 'question:device::trouble:serrure'], ['Est-ce que la CVE ne répond plus', 'question:device::silent:serrure'],
        ['Est-ce que tout ait été dans le salon', 'question:lamps+prises:Salon:off'], ['Est-ce que toutes est éteint dans le salon?', 'question:lamps+prises:Salon:off'], ['Quelles langues sont allumées dans la chambre', 'question:lamps:Chambre:'],
        ['À quelle leur passe l’aspirateur?', 'question:schedules:::robot'], ['Quel est mon prochain t’éveil', 'question:alarms::'], ['Est-ce que j’ai un réveil le dit?', 'question:alarms:1:any'], ['C’est ce qui est prévu ce soir', 'question:schedules:today::'],
        ['Est-ce que quelqu’un a passé en mon absence?', 'passages:any:'], ['Quelqu’un a-t-il passé à mon absence?', 'passages:any:'], ['Hercul n’y a personne dans le salon', 'presence:none:Salon'], ['Est-ce que quelqu’un l’est dans la salle de bain', 'presence:any:Salle de bain'],
        ['Il a fait combien sept nuits dans la chambre', 'night température:Chambre'], ['Où est-ce qui fait le plus froid?', 'le plus:cold'], ['Que s’est-il passé au jour DI?', 'journal:today'], ['Raconte-moi à la journée', 'journal:today'],
        ['Pourquoi le déshumidificateur est en match?', 'question:plugs:deshumidificateur:why'],
        // Des ordres qu'une autre phrase ne peut pas dire, ou seulement proposés.
        ['Annule la minutie', 'annuler:la seule'], ['Annule la minutie de la bande', 'annuler:bande'], ['Mais le ventilateur à marche', 'prise:ventilateur:on'],
        ['Allume le ventilateur pendant d’une heure', 'pendant:60:prise ventilateur'], ['Pas d’aspilateur samedi', 'sauter:robot:6:'], ['Lance l’aspilateur', 'robot:start'], ['Peux-tu lancer l’aspectateur?', 'robot:start'], ['Démarre l’astillateur', 'robot:start'],
        ['À l’homme, le ventilateur pendant trente minutes', 'pendant:30:prise ventilateur'], ['Alu le déshumidificateur pendant deux heures', 'pendant:120:prise deshumidificateur'], ['Allume le ventilateur pendant une heure cinq', 'pendant:65:prise ventilateur'], ['Mais leur réveil à sept heures', 'réveil:07:00::'],
    ]) assert.equal(lire(phrase), attendu, phrase);
    for (const phrase of [
        'Éteint le déshumidificateur dans deux heures trois', 'éteins le salon dans une heure deux', 'à l’homme', 'donne à l’homme le ventilateur', 'à l’homme le salon', 'j’ai passé l’aspilateur', 'éteins le salon et', 'allume la bande en', 'lance bonne nuit à', 'éteins le salon dans', 'allume le ventilateur pour', 'allume le ventilateur pendant d’une', 'mets le ventilateur à marcher',
        'est-ce que le robot est bloqué et éteins tout', 'est-ce que quelqu’un a passé l’aspirateur en mon absence', 'est-ce que les langues sont vivantes', 'est-ce que la cellule est vide',
    ]) assert.equal(lire(phrase), null, phrase);
});

test('des mots mal entendus, qui ne peuvent vouloir dire autre chose', () => {
    for (const [phrase, attendu] of [
        ['Allume le cheval', { chevet: ON }], ['Et steint nos chevets', { chevet: OFF }], ['Il eint le chevet', { chevet: OFF }],
        ['Éteint la banque', { bande: OFF }], ['Et Tintou', { plafond: OFF, chevet: OFF, bande: OFF, bain: OFF }],
        ['Mais la bande en verre', { bande: { ...ON, color: '#00ff00' } }], ['Mais l’abandon rouge', { bande: { ...ON, color: '#ff0000' } }],
        ['Daisse la bande', { bande: { ...ON, brightness: 35 } }], ['Lance ou ambiance soirée film', 'film'], ['Lance l’ambiance ou bonne nuit', 'nuit'], ['Lance sa soirée film', 'film'], ['Est-ce que tu peux mettre l’ambiance en soirée film?', 'film'],
        ...['Augumente le chevet', 'On mente le chevet', 'On mainte le cheval', 'Augmente le cheval', 'Aux demandes, le chevet', 'Au demande le chevet', 'Aux demains, le chevet', 'Aux de menthe le chevet', 'Audemment le chevet', 'Redemment le chevet, s’il te plaît', 'Aublante le chevet']
            .map((phrase) => [phrase, { chevet: { ...ON, brightness: 75 } }]),
        ['Éteint toutes les langues', { plafond: OFF, chevet: OFF, bande: OFF, bain: OFF }], ['étaient toutes les langues', { plafond: OFF, chevet: OFF, bande: OFF, bain: OFF }],
    ]) assert.deepEqual(comprendre(phrase), attendu, phrase);
    // Ces mots-là existent : sans verbe d'ordre, ils gardent leur sens.
    for (const phrase of [
        'La banque est fermée', 'Mais la banque est fermée', 'Le cheval est blanc', 'C’était le cheval', 'Et c’est tout', 'un verre', 'l’abandon',
        'toutes les langues', 'apprends toutes les langues', 'éteins la langue', 'Éteintouf la bande', 'éteins tout sauf le cheval', 'vers où il va', 'l’ambiance ou la lumière',
        'on monte le chevet', 'on monte le cheval', 'on demande le chevet', 'redemande le chevet', 'aux demandes', 'on mente', 'on mente le chevet dans la chambre', 'aux demandes de la chambre', 'j’augmente le cheval',
    ]) assert.equal(comprendre(phrase), null, phrase);
    const lamps = [lampe('c', 'Cheval'), lampe('d', 'Chevet')];
    assert.deepEqual(comprendre('allume le cheval', { lamps, ambiances: [] }), { c: ON }, 'le vrai nom d’abord');
    assert.equal(understand('allume le cheval gris', MAISON).reason, 'Je ne connais pas « cheval gris ».', 'le refus répète ce qui a été entendu');
});

test('« au blanc de chevet », c’est « augmente le chevet » mal entendu : la lampe ne devient pas blanche', () => {
    const couleurs = { ...MAISON, lamps: MAISON.lamps.map((lamp) => (lamp.id === 'chevet' ? { ...lamp, color: '#ffb066' } : lamp)) };
    for (const phrase of ['Au blanc de chevet', 'au blanc le chevet', 'le blanc du chevet', 'blanc de chevet', 'au rouge de la bande', 'au blanc de chevet, s’il te plaît']) assert.equal(comprendre(phrase, couleurs), null, phrase);
    assert.ok(!understand('Au blanc de chevet', couleurs).isFinal, 'la seconde écoute peut encore comprendre');
    const blanc = { chevet: { ...ON, color: '#ffffff' } };
    for (const phrase of ['mets du blanc sur le chevet', 'mets au blanc le chevet', 'blanc pour le chevet', 'le chevet en blanc', 'le chevet au blanc', 'du blanc sur le chevet']) {
        assert.deepEqual(comprendre(phrase, couleurs), blanc, phrase);
    }
});

test('dans le doute, ne fait rien', () => {
    for (const phrase of [
        '', '...', 'éteins', 'allume', 'la bande', 'en rouge', 'rouge', 'n’éteins pas la lumière', 'éteins tout sauf le plafonnier',
        'éteins le plafonnier et allume la bande', 'éteins la bande en rouge', 'mets la bande en rouge et bleu',
        'éteins la lumière du salon', 'allume la lumière de la cuisine', 'éteins le ventilateur', 'allume la radio', 'ouvre la porte du garage', 'ouvre la porte et éteins tout',
        'allume la lampe de', 'éteins les', 'mets le plafonnier en bleu', 'mets la bande et le plafonnier en bleu', 'baisse le plafonnier',
        'mets la bande à deux cents pour cent', 'baisse les lumières à sept', 'quelle heure est-il', 'il fait nuit', 'une bonne nuit de sommeil',
        'je regarde un film ce soir', 'laissez les lumières',
    ]) assert.equal(comprendre(phrase), null, phrase);
    assert.equal(understand('éteins le ventilateur', MAISON).reason, 'Je ne connais pas « ventilateur ».');
    assert.equal(comprendre('éteins tout', { lamps: [], ambiances: [] }), null);
});

test('la porte : ouvrir ou verrouiller, et rien d’autre dans la phrase', () => {
    const porte = (phrase) => understand(phrase, MAISON).action ?? null;
    for (const phrase of ['Ouvre la porte.', 'ouvrez la porte d’entrée', 'Peux-tu ouvrir la porte, s’il te plaît ?', 'Déverrouille la porte', 'ouvre la serrure']) {
        assert.equal(porte(phrase), 'open', phrase);
    }
    for (const phrase of ['Verrouille la porte.', 'ferme la porte', 'Ferme la porte à clé', 'verrouiller la porte de la maison', 'ferme le verrou', 'Vers où il apporte', 'Vers où il apporte d’entrée']) {
        assert.equal(porte(phrase), 'lock', phrase);
    }
    for (const phrase of [
        'n’ouvre pas la porte', 'ouvre', 'ouvre la', 'la porte', 'ouvre la porte de', 'ouvre la porte dans dix minutes', 'ouvre et ferme la porte',
        'ouvre la porte du garage', 'la porte est ouverte', 'qui a ouvert la porte', 'ouvre la porte à clé', 'ouvre les volets', 'éteins la porte',
        'ne verrouille pas la porte', 'ouvre l’entrée',
        // « Déverrouille », mal entendu : surtout pas verrouiller.
        'Je verrouille la porte', 'Des verrouille la porte', 'Le verrouille de la porte', 'Les verrouille la porte', 'il verrouille la porte', 'Vers où il apporte et éteins tout',
    ]) assert.equal(porte(phrase), null, phrase);
    const lamps = [lampe('p', 'Lampe de la porte')];
    assert.deepEqual(understand('éteins la lampe de la porte', { lamps, ambiances: [] }).orders, [{ card: 'demo', id: 'p', isActive: false }]);
});

test('les noms de la maison décident : couleurs, noms proches, noms en double, ordres qui se suivent', () => {
    const lamps = [
        lampe('a', 'Lampe rouge', { color: '#ffffff', brightness: 10 }), lampe('b', 'Salon', { card: 'x' }), lampe('b', 'Salon', { card: 'y' }),
        lampe('c', 'Lumière du bureau'), lampe('d', 'Lampe du bureau du fond'),
    ];
    const maison = { lamps, ambiances: [{ id: '1', name: 'Lecture un' }, { id: '2', name: 'Lecture deux' }, { id: '3', name: 'Chevet' }] };
    assert.deepEqual(comprendre('mets la lampe rouge en bleu', maison), { a: { ...ON, color: '#0000ff' } });
    assert.deepEqual(understand('allume le salon', maison).orders.map(({ card }) => card), ['x', 'y']);
    assert.equal(comprendre('allume la lumière du balcon', maison), null);
    assert.deepEqual(comprendre('éteins la lampe du bureau du fond', maison), { d: OFF });
    assert.deepEqual(comprendre('éteins la lumière du bureau', maison), { c: OFF });
    assert.equal(comprendre('lecture deux', maison), '2');
    assert.equal(comprendre('chevet', maison), '3');
    const enCours = { ...MAISON, lamps: [lampe('chevet', 'Lampe de chevet', { isActive: true, brightness: 50, wanted: { brightness: 75 } })] };
    assert.deepEqual(comprendre('plus fort le chevet', enCours), { chevet: { ...ON, brightness: 100 } });
    const eteinte = { ...MAISON, lamps: [lampe('chevet', 'Lampe de chevet', { brightness: 50 })] };
    assert.deepEqual(comprendre('baisse le chevet', eteinte), { chevet: { brightness: 25 } }, 'baisser n’allume pas');
    assert.equal(comprendre('baisse la lumière', eteinte), null);
});

// Deux plafonniers, une lampe qui porte le nom de sa pièce, une pièce en trois mots et une autre au nom plus long que sa voisine.
const PIECES = {
    lamps: [
        lampe('plafond', 'Plafonnier', { room: 'Salon', isActive: true }),
        lampe('bande', 'Bande LED', { room: 'Salon', isActive: true, color: '#ffb066', brightness: 60 }),
        lampe('plafond2', 'Plafonnier', { card: 'nuit', room: 'Chambre' }),
        lampe('chevet', 'Lampe de chevet', { room: 'Chambre', brightness: 50 }),
        lampe('bain', 'Lumière de la salle de bain', { room: 'Salle de bain' }), lampe('miroir', 'Miroir', { room: 'Salle de bain' }),
        lampe('amis', 'Applique', { room: 'Chambre d’amis' }), lampe('garage', 'Néon', { room: 'Garage' }),
        lampe('entree', 'Suspension', { room: 'Entrée' }), lampe('dehors', 'Guirlande', { color: '#ffffff', brightness: 40 }),
    ],
    ambiances: MAISON.ambiances,
};
const eteindre = (...ids) => Object.fromEntries(ids.map((id) => [id, OFF]));
const allumer = (...ids) => Object.fromEntries(ids.map((id) => [id, ON]));

test('toute une pièce : allumer, éteindre, régler', () => {
    for (const [phrase, attendu] of [
        ['Éteins le salon.', eteindre('plafond', 'bande')], ['Éteint le salon', eteindre('plafond', 'bande')],
        ['allume la chambre', allumer('plafond2', 'chevet')], ['Peux-tu éteindre le salon, s’il te plaît ?', eteindre('plafond', 'bande')],
        ['Est-ce que tu peux allumer la chambre', allumer('plafond2', 'chevet')], ['était le salon', eteindre('plafond', 'bande')],
        ['éteins tout de suite le salon', eteindre('plafond', 'bande')], ['éteins tout dans le salon', eteindre('plafond', 'bande')],
        ['éteins toutes les lumières du salon', eteindre('plafond', 'bande')], ['éteins la lumière dans le salon', eteindre('plafond', 'bande')],
        ['allume les lampes de la chambre', allumer('plafond2', 'chevet')], ['dans le salon éteins les lumières', eteindre('plafond', 'bande')],
        ['éteins le salon et la chambre', eteindre('plafond', 'bande', 'plafond2', 'chevet')],
        ['éteins les lumières du salon et de la chambre', eteindre('plafond', 'bande', 'plafond2', 'chevet')],
        ['éteins la chambre d’amis', eteindre('amis')], ['éteins la salle de bains', eteindre('bain', 'miroir')],
        ['éteins l’entrée', eteindre('entree')], ['ferme la lumière du garage', eteindre('garage')], ['éclaire le garage', allumer('garage')],
        ['mets le salon en bleu', { bande: { ...ON, color: '#0000ff' } }], ['mets le salon à vingt pour cent', { bande: { ...ON, brightness: 20 } }],
        ['rends le salon bleu', { bande: { ...ON, color: '#0000ff' } }],
        ['baisse la lumière du salon', { bande: { ...ON, brightness: 35 } }], ['tamise le salon', { bande: { ...ON, brightness: 35 } }],
        ['mets une lumière verte dans le salon', { bande: { ...ON, color: '#00ff00' } }],
        ['plus de lumière dans la chambre', { chevet: { ...ON, brightness: 75 } }],
    ]) assert.deepEqual(comprendre(phrase, PIECES), attendu, phrase);
    assert.equal(understand('Éteins le salon', PIECES).done, 'Éteint : Plafonnier, Bande LED.');
});

test('une lampe d’une pièce : la pièce tranche entre deux lampes du même nom', () => {
    for (const [phrase, attendu] of [
        ['éteins le plafonnier du salon', eteindre('plafond')], ['allume le plafonnier de la chambre', allumer('plafond2')],
        ['éteins le plafonnier', eteindre('plafond', 'plafond2')], ['éteins la lampe de chevet dans la chambre', eteindre('chevet')],
        ['éteins le plafonnier et la bande du salon', eteindre('plafond', 'bande')], ['dans la chambre allume le chevet', allumer('chevet')],
        ['éteins le plafonnier du salon et de la chambre', eteindre('plafond', 'plafond2')],
        // Le nom entier d'une lampe : elle seule ; la pièce, dite seule : toute la pièce.
        ['allume la lumière de la salle de bain', allumer('bain')], ['allume la salle de bain', allumer('bain', 'miroir')],
        ['allume la lampe de la salle de bain', allumer('bain')], ['éteins la lampe du garage', eteindre('garage')],
    ]) assert.deepEqual(comprendre(phrase, PIECES), attendu, phrase);
    assert.match(understand('éteins le chevet du salon', PIECES).reason, /Pas de lampe « Lampe de chevet » dans cette pièce \(Salon\)/);
    assert.match(understand('allume la lampe de la chambre', PIECES).reason, /Quelle lampe : Plafonnier, Lampe de chevet/);
});

test('une pièce dite ne suffit pas à faire un ordre', () => {
    for (const phrase of [
        // Des sons voisins, ou une pièce sans lampe.
        'éteins le ballon', 'allume le talon', 'éteins la cuisine', 'éteins le garagiste', 'allume la chambre verte', 'éteins la chambre de Léo',
        // Autre chose que la lumière.
        'ferme le garage', 'ferme la chambre', 'ferme l’entrée', 'ouvre le garage', 'coupe le garage', 'monte dans la chambre', 'monte la lampe dans la chambre',
        'monte la lampe de chevet dans la chambre', 'baisse le salon', 'monte le salon', 'mets le salon plus fort', 'mets le salon au maximum', 'éteins la télé du salon',
        'allume le chauffage de la chambre', 'baisse le ton dans le salon', 'mets la lampe rouge dans la chambre', 'mets du blanc dans le salon',
        'passe au salon', 'les allumettes dans le salon', 'change l’ampoule rouge du salon', 'baisse la puissance dans le salon',
        // Un constat.
        'il était dans le salon', 'était dans le salon', 'étant dans la chambre', 'est à la chambre', 'est un salon', 'le salon est allumé', 'le salon allumé',
        'la chambre est éteinte', 'la lumière du salon est éteinte', 'la lumière est allumée dans le salon', 'le salon est vert', 'la chambre rouge', 'la lumière du salon allumée',
        'j’ai éteint le salon', 'j’éteins le salon', 'il a allumé la chambre', 'a éteint le salon', 'il y a moins de lumière dans le salon',
        // Une condition, un mot perdu, deux choses à la fois.
        'n’éteins pas le salon', 'éteins tout sauf le salon', 'éteins le salon et', 'éteins dans le salon',
        'le salon', 'éteins et le salon', 'éteins le salon et le chevet', 'éteins toute la maison et le salon', 'éteins le salon en rouge', 'allume le salon et éteins la chambre',
        'éteins le salon de la chambre', 'éteins le plafonnier du salon et le chevet de la chambre', 'éteins le plafonnier du salon et la chambre',
    ]) assert.equal(comprendre(phrase, PIECES), null, phrase);
    // Verrouiller reste verrouiller.
    assert.equal(understand('ferme la porte d’entrée', PIECES).action, 'lock');
});

const capteur = (room, temperature, reste) => ({ card: 'demo', id: room, room, measures: { temperature }, isOnline: true, ...reste });
const CAPTEURS = {
    ...PIECES,
    sensors: [capteur('Salon', 20.4), capteur('Chambre', 18), capteur('Salle de bain', null), capteur('Chambre d’amis', 15.5, { isOnline: false }),
        capteur('Entrée', undefined, { measures: { presence: true } })],
};
// Ce qu'une phrase fait, en un mot ; null : rien.
const faire = (phrase, maison = CAPTEURS) => {
    const ordre = understand(phrase, maison);
    return { robot: ordre.action, absence: ordre.isActive ? 'départ' : 'retour', refused: null }[ordre.type];
};

test('le robot aspirateur : lancer, arrêter, renvoyer à sa base', () => {
    for (const [action, phrases] of Object.entries({
        start: ['Lance l’aspirateur.', 'Démarrez l’aspirateur', 'Passe l’aspirateur', 'Peux-tu lancer l’aspirateur, s’il te plaît ?', 'Veux-tu lancer l’aspirateur ?', 'lance le robot', 'lance le robot aspirateur maintenant',
            'Mets l’aspirateur en marche', 'mais en route le robot', 'Lince le robot', 'lance nos robots', 'Lance un roboteur', 'lance leur robot, s’il te plaît', 'Lance au robot', 'allume l’aspirateur', 'fais le ménage', 'lance le nettoyage de la maison'],
        stop: ['Arrête l’aspirateur.', 'stop l’aspirateur', 'arrêtez le robot', 'éteins l’aspirateur', 'mets l’aspirateur en pause', 'arrête le ménage'],
        dock: ['Renvoie l’aspirateur à sa base.', 'Renvoie à l’aspirateur à sa balle', 'Envoie l’aspirateur à sa base', 'ramène le robot à la base', 'mets le robot en charge'],
    })) for (const phrase of phrases) assert.equal(faire(phrase), action, phrase);
    for (const phrase of [
        'l’aspirateur', 'j’ai passé l’aspirateur', 'passé l’aspirateur', 'j’ai lancé l’aspirateur', 'n’arrête pas l’aspirateur', 'l’aspirateur est cassé', 'où est l’aspirateur',
        'lance l’aspirateur demain', 'lance l’aspirateur dans dix minutes', 'lance l’aspirateur dans le salon', 'lance l’aspirateur et éteins tout', 'range l’aspirateur',
        'répare l’aspirateur', 'passe-moi l’aspirateur', 'renvoie l’aspirateur', 'renvoie l’aspirateur au magasin', 'renvoie la balle', 'envoie l’aspirateur', 'il faut passer l’aspirateur', 'lance la balle', 'arrête la musique',
        'il fait le ménage', 'c’était l’aspirateur', 'lance le robot de cuisine', 'arrête', 'lance',
        'grâce au robot', 'lancent leur robot', 'lance la balle au robot', 'lance un robot de cuisine', 'dans le robot', 'lance le robot pour', 'lance nos robots demain', 'lance le rapport', 'j’ai lancé nos robots',
    ]) assert.equal(faire(phrase), null, phrase);
    assert.equal(understand('n’arrête pas l’aspirateur', CAPTEURS).isFinal, true, 'le « pas » ne se perd pas en réécoutant');
});

test('partir et revenir : la phrase entière, et rien d’autre', () => {
    for (const [sens, phrases] of Object.entries({
        départ: ['Je m’en vais.', 'On s’en va !', 'je quitte la maison', 'Je m’en vais, au revoir', 'je m’en vais maintenant', 'mode absence', 'Active le mode absence', 'Active le monde absence', 'active le mode d’absence', 'mets le mode absence'],
        retour: ['Je suis rentré.', 'Je suis rentrée', 'on est rentrés', 'Je suis de retour', 'Je cite de retour', 'désactive le mode absence', 'arrête le mode absence'],
    })) for (const phrase of phrases) assert.equal(faire(phrase), sens, phrase);
    for (const phrase of [
        // « Je parle » s'entend « je pars ».
        'je pars', 'on part', 'je m’en fais', 'le monde', 'le monde du départ', 'je cite', 'je m’en vais me coucher', 'je m’en vais dans la cuisine', 'je m’en vais demain', 'je m’en vais ce soir', 'je ne m’en vais pas', 'je m’en vais pas', 'quand je m’en vais', 'si je pars',
        'je pars dans dix minutes', 'je pars bientôt', 'je pars en vacances', 'il s’en va', 'elle part', 'on s’en lave les mains', 'je mangeais', 'je parle', 'j’en vais', 'je vais',
        'je suis rentré tard', 'je suis rentré dans le mur', 'elle est rentrée', 'je suis en retard', 'l’absence', 'n’active pas le mode absence', 'des active le mode absence', 'active le mode',
    ]) assert.equal(faire(phrase), null, phrase);
    assert.match(understand('je pars', CAPTEURS).reason, /je m’en vais/);
});

// « temperature Salon », « humid Salle de bain » ; null : rien. Un ordre, ou une autre question, fait échouer le test.
const relever = (phrase, maison = AIRS) => {
    const ordre = understand(phrase, maison);
    if (ordre.type === 'refused') return null;
    assert.deepEqual([ordre.type, ordre.about], ['question', 'climate'], `${phrase} : ${ordre.type} ${ordre.about}`);
    if (ordre.most) return `la plus ${ordre.most} ${ordre.sensors.map(({ room }) => room).join()}`;
    return `${ordre.asked ?? ordre.measures.join('+')} ${ordre.sensors.map(({ room }) => room).join()}`;
};
const AIRS = {
    ...PIECES,
    sensors: [...['Salon', 'Chambre', 'Salle de bain'].map((room) => capteur(room, 20, { measures: { temperature: 20, humidity: 50 } })), capteur('Chambre d’amis', 15.5), capteur('Entrée', undefined, { measures: { presence: true } }),
        // Rien entendu depuis le démarrage : on ne sait pas ce qu'il mesure.
        capteur('Cellier', undefined, { measures: {}, isOnline: false })],
};

test('demander la température ou l’humidité d’une pièce', () => {
    for (const [attendu, phrases] of Object.entries({
        'temperature Salon': ['Quelle est la température du salon ?', 'Il fait combien dans le salon ?', 'combien fait-il dans le salon', 'température salon', 'Quelle est la température dans le salon en ce moment ?', 'dis-moi la température du salon', 'Dis-moi à température du salon', 'dans le salon, il fait combien ?', 'il fait combien de degrés dans le salon', 'peux-tu me dire la température du salon, s’il te plaît'],
        'temperature Chambre': ['Quelle température fait-il dans la chambre ?', 'Il fait combien dans la chambre ?', 'Combien de degrés il y a dans la chambre'],
        'temperature Chambre d’amis': ['donne-moi la température de la chambre d’amis'], 'temperature Salle de bain': ['quelle est la température de la salle de bains'], 'temperature Cellier': ['température du cellier'],
        'temperature Salon,Chambre': ['température du salon et de la chambre'], 'temperature Salon,Chambre,Salle de bain,Chambre d’amis,Cellier': ['quelle est la température de la maison'],
        'humidity Salle de bain': ['Quelle est l’humidité de la salle de bain ?', 'quel est le taux d’humidité dans la salle de bain', 'humidité de la salle de bain', 'quelle humidité il y a dans la salle de bain', 'il y a combien d’humidité dans la salle de bain', 'combien d’humidité y a-t-il dans la salle de bain', 'dis-moi l’humidité de la salle de bain', 'c’est quoi le taux d’humidité de la salle de bain', 'Quelle est l’humilité de la salle de bain', 'il y a combien d’humilité dans la salle de bain', 'quel est le taux d’humilité dans la salle de bain'],
        'humidity Salon,Chambre,Salle de bain,Cellier': ['quelle est l’humidité de la maison'],
        'temperature+humidity Chambre': ['Quelle est la température et l’humidité de la chambre ?', 'quelles sont l’humidité et la température de la chambre'],
        'humid Salle de bain': ['Est-ce que la salle de bain est humide ?', 'est-ce que la salle de bain est trop humide', 'la salle de bain est-elle humide', 'est-ce que c’est humide dans la salle de bain', 'est-ce qu’il fait humide dans la salle de bain', 'fait-il humide dans la salle de bain', 'est-ce qu’il y a trop d’humidité dans la salle de bain', 'y a-t-il beaucoup d’humidité dans la salle de bain', 'dis-moi si la salle de bain est humide', 'est-ce que la salle de bain est encore humide', 'la salle de bain était l’humide'],
        'hot Chambre': ['Est-ce qu’il fait chaud dans la chambre ?', 'est-ce qu’il fait trop chaud dans la chambre', 'fait-il chaud dans la chambre', 'est-ce que la chambre est trop chaude', 'est-ce que dans la chambre il fait chaud', 'dis-moi s’il fait chaud dans la chambre'],
        'cold Salon': ['Est-ce qu’il fait froid dans le salon ?', 'est-ce que le salon est froid', 'le salon est-il trop froid', 'Faites-il froid dans le salon', 'Faites-y froid dans le salon'], 'cold Salon,Chambre': ['est-ce qu’il fait froid dans le salon et dans la chambre'],
        'humid Salon,Chambre,Salle de bain,Cellier': ['est-ce que la maison est humide'],
    })) for (const phrase of phrases) assert.equal(relever(phrase), attendu, phrase);
});

test('demander la pièce la plus chaude, la plus froide ou la plus humide', async () => {
    const [TEMPERATURES, HUMIDITES] = ['Salon,Chambre,Salle de bain,Chambre d’amis,Cellier', 'Salon,Chambre,Salle de bain,Cellier'];
    for (const [attendu, phrases] of Object.entries({
        [`la plus hot ${TEMPERATURES}`]: ['Où fait-il le plus chaud ?', 'où est-ce qu’il fait le plus chaud', 'où il fait le plus chaud', 'Quelle est la pièce la plus chaude ?', 'quelle pièce est la plus chaude', 'dans quelle pièce fait-il le plus chaud', 'dans quelle pièce est-ce qu’il fait le plus chaud', 'quelle est la pièce la plus chaude de la maison', 'où fait-il le plus chaud dans la maison en ce moment', 'dis-moi où il fait le plus chaud', 'dis-moi quelle est la pièce la plus chaude', 'c’est quoi la pièce la plus chaude', 'quelles sont les pièces les plus chaudes', 'peux-tu me dire quelle pièce est la plus chaude, s’il te plaît', 'dis-moi la pièce la plus chaude', 'Où fait-il du plus chaud ?', 'Elle est la pièce la plus chaude', 'Elle pièce est la plus chaude'],
        [`la plus cold ${TEMPERATURES}`]: ['Où fait-il le plus froid ?', 'quelle est la pièce la plus froide', 'dans quelle pièce il fait le plus froid', 'Dans quelle pièce fait le plus froid', 'Vous fait-il le plus froid ?', 'Où va-t-il fait le plus froid ?'],
        [`la plus humid ${HUMIDITES}`]: ['Quelle est la pièce la plus humide ?', 'où est-ce que c’est le plus humide', 'où fait-il le plus humide', 'où y a-t-il le plus d’humidité', 'quelle pièce a le plus d’humidité', 'dans quelle pièce y a-t-il le plus d’humidité', 'Où est-ce que c’est le plus humaine'],
    })) for (const phrase of phrases) assert.equal(relever(phrase), attendu, phrase);

    const oreilleQui = (premier, second) => ({ listen: async (samples, { isSecond = false } = {}) => ({ text: isSecond ? second : premier, print: LEA }) });
    for (const phrase of [
        'où fait-il le plus chaud en France', 'où fait-il le plus chaud dehors', 'où fait-il le plus froid demain', 'où est-ce qu’il fait le plus chaud dans le salon', 'quel est le mois le plus chaud', 'quelle est la pièce la plus grande', 'quelle est la pièce la moins chaude',
        'quelle est la pièce la plus chaude et éteins le salon', 'quelle pièce n’est pas la plus chaude', 'où fait-il chaud', 'où est la télécommande', 'la chambre est la plus froide', 'elle est la plus froide', 'vous êtes le plus froid', 'il fait plus chaud dans le salon', 'la pièce la plus chaude',
        'éteins la pièce la plus chaude', 'allume la pièce la plus froide', 'où est-ce qu’il y a le plus de lumière',
    ]) {
        assert.equal(relever(phrase), null, phrase);
        const mots = phrase.split(' ');
        for (let fin = 1; fin < mots.length; fin++) relever(mots.slice(0, fin).join(' '));
    }
    assert.equal(relever('éteins le salon s’il est le plus chaud'), null);
    // Mal entendue, la question ne devient pas un ordre à la seconde écoute.
    for (const phrase of ['où fait-il le plus', 'où est-ce qu’il fait le plus show', 'dans quelle pièce fait-il', 'quelle est la pièce la']) {
        assert.equal((await hear(oreilleQui(phrase, 'éteins tout'), null, AIRS)).order.type, 'refused', phrase);
        assert.equal((await hear(oreilleQui(phrase, 'où fait-il le plus chaud'), null, AIRS)).order.most, 'hot', phrase);
    }
    assert.match(understand('où fait-il le plus chaud', MAISON).reason, /Aucun capteur de température/);
    assert.match(understand('quelle est la pièce la plus humide', { ...AIRS, sensors: [capteur('Chambre d’amis', 15)] }).reason, /Aucun capteur d'humidité/);
});

test('demander combien il a fait cette nuit ou aujourd’hui dans une pièce', async () => {
    const passe = (phrase) => {
        const ordre = understand(phrase, AIRS);
        return ordre.type === 'refused' ? null : `${ordre.span} ${relever(phrase)}`;
    };
    for (const [attendu, phrases] of Object.entries({
        'night temperature Chambre': ['Combien a-t-il fait cette nuit dans la chambre ?', 'combien a-t-il fait dans la chambre cette nuit', 'Cette nuit, combien a-t-il fait dans la chambre ?', 'dans la chambre, combien a-t-il fait cette nuit', 'combien il a fait cette nuit dans la chambre', 'il a fait combien cette nuit dans la chambre', 'il a fait combien dans la chambre la nuit dernière', 'quelle température a-t-il fait cette nuit dans la chambre', 'quelle température il a fait dans la chambre la nuit dernière', 'quelle a été la température de la chambre cette nuit', 'quelle était la température dans la chambre pendant la nuit dernière', 'quelle a été la température la plus basse cette nuit dans la chambre', 'quelle est la température minimale de la chambre cette nuit', 'température de la chambre la nuit passée', 'quelle était la température de la nuit dernière dans la chambre', 'dis-moi combien il a fait cette nuit dans la chambre', 'combien de degrés a-t-il fait cette nuit dans la chambre', 'combien est-ce qu’il a fait cette nuit dans la chambre', 'il faisait combien cette nuit dans la chambre', 'Il a fait combien sept nuit dans la chambre', 'Combien qu’il a fait la nuit dernière dans la chambre?', 'Combien d’il a fait la nuit dernière dans la chambre?', 'peux-tu me dire combien il a fait cette nuit dans la chambre, s’il te plaît'],
        'today temperature Salon': ['Combien a-t-il fait aujourd’hui dans le salon ?', 'Combien l’a-t-il fait aujourd’hui dans le salon?', 'il a fait combien dans le salon aujourd’hui', 'quelle a été la température du salon aujourd’hui', 'quelles ont été la température la plus basse et la plus haute aujourd’hui dans le salon', 'quelle température a-t-il fait dans le salon dans la journée'],
        'night humidity Salle de bain': ['Quelle a été l’humidité de la salle de bain cette nuit ?', 'combien d’humidité y a-t-il eu cette nuit dans la salle de bain', 'quel était le taux d’humidité dans la salle de bain la nuit dernière'],
        'night temperature+humidity Chambre': ['quelles ont été la température et l’humidité de la chambre cette nuit'],
        'night temperature Salon,Chambre': ['combien a-t-il fait cette nuit dans le salon et dans la chambre'],
        'night temperature Salon,Chambre,Salle de bain,Chambre d’amis,Cellier': ['combien a-t-il fait cette nuit dans la maison'],
        'yesterday temperature Chambre': ['Combien a-t-il fait hier dans la chambre ?', 'il a fait combien hier dans la chambre', 'Hier, combien a-t-il fait dans la chambre ?', 'quelle était la température de la chambre hier', 'combien a-t-il fait dans la chambre dans la journée d’hier', 'température de la chambre d’hier'],
        'yesterday humidity Salle de bain': ['quelle a été l’humidité de la salle de bain hier'],
    })) for (const phrase of phrases) assert.equal(passe(phrase), attendu, phrase);
    assert.equal(understand('il fait combien dans la chambre', AIRS).span, undefined);

    const oreilleQui = (premier, second) => ({ listen: async (samples, { isSecond = false } = {}) => ({ text: isSecond ? second : premier, print: LEA }) });
    for (const phrase of [
        'combien a-t-il fait cette nuit', 'combien a-t-il fait cette nuit dehors', 'combien a-t-il fait cette nuit à Paris', 'combien a-t-il fait cette nuit dans la cuisine', 'combien a-t-il fait hier soir dans la chambre', 'combien a-t-il fait avant-hier dans la chambre', 'combien a-t-il fait dans la chambre hier après-midi', 'combien a-t-il fait hier et cette nuit dans la chambre', 'combien a-t-il fait dans la chambre', 'combien fera-t-il cette nuit dans la chambre',
        'quelle sera la température de la chambre cette nuit', 'il a fait froid cette nuit dans la chambre', 'est-ce qu’il fait froid cette nuit dans la chambre', 'j’ai bien dormi cette nuit dans la chambre', 'combien de temps a-t-il dormi cette nuit dans la chambre', 'combien a-t-il fait de bruit cette nuit dans la chambre',
        'combien a-t-il fait cette nuit dans la chambre et éteins le salon', 'cette nuit, éteins la chambre', 'combien a coûté le chauffage de la chambre cette nuit', 'la nuit dernière dans la chambre', 'combien a-t-il fait cette nuit dans l’entrée', 'quelle est l’humidité de la chambre d’amis cette nuit',
    ]) {
        const ordre = understand(phrase, AIRS);
        if (phrase !== 'cette nuit, éteins la chambre') assert.equal(ordre.type, 'refused', `${phrase} : ${ordre.type}`);
        const mots = phrase.split(' ');
        if (!phrase.includes('éteins')) for (let fin = 1; fin < mots.length; fin++) relever(mots.slice(0, fin).join(' '));
    }
    for (const phrase of ['combien a-t-il fait cette nuit dans la', 'il a fait combien cette nuit dans la', 'cette nuit il a fait combien dans', 'il a fait froid cette nuit dans la chambre']) {
        assert.equal((await hear(oreilleQui(phrase, 'éteins tout'), null, AIRS)).order.type, 'refused', phrase);
        assert.equal((await hear(oreilleQui(phrase, 'combien a-t-il fait cette nuit dans la chambre'), null, AIRS)).order.span, 'night', phrase);
    }
    assert.match(understand('combien a-t-il fait cette nuit', AIRS).reason, /Dans quelle pièce/);
    assert.match(understand('il a fait froid cette nuit dans la chambre', AIRS).reason, /combien a-t-il fait cette nuit.*est-ce qu’il a fait froid cette nuit/);
    assert.match(understand('combien a-t-il fait dans la chambre', AIRS).reason, /À quel moment/);
});

test('demander s’il a fait trop froid, trop chaud ou trop humide cette nuit, aujourd’hui ou hier', async () => {
    const passe = (phrase) => {
        const ordre = understand(phrase, AIRS);
        return ordre.type === 'refused' ? null : `${ordre.span} ${relever(phrase)}`;
    };
    for (const [attendu, phrases] of Object.entries({
        'night cold Chambre': ['Est-ce qu’il a fait froid cette nuit dans la chambre ?', 'est-ce qu’il a fait trop froid dans la chambre cette nuit', 'Cette nuit, est-ce qu’il a fait froid dans la chambre ?', 'a-t-il fait froid cette nuit dans la chambre', 'est-ce qu’il faisait froid la nuit dernière dans la chambre', 'dans la chambre, a-t-il fait froid cette nuit', 'est-ce que la chambre a été froide cette nuit', 'la chambre a-t-elle été trop froide cette nuit', 'dis-moi s’il a fait froid cette nuit dans la chambre', 'peux-tu me dire si la chambre était froide cette nuit'],
        'today hot Salon': ['Est-ce qu’il a fait trop chaud aujourd’hui dans le salon ?', 'le salon a-t-il été chaud aujourd’hui', 'est-ce que le salon a été trop chaud dans la journée'],
        'yesterday hot Salon': ['Est-ce qu’il a fait chaud hier dans le salon ?', 'a-t-il fait trop chaud dans le salon hier'],
        'yesterday humid Salle de bain': ['Est-ce que la salle de bain a été trop humide hier ?', 'est-ce que c’était humide hier dans la salle de bain', 'est-ce qu’il y a eu trop d’humidité hier dans la salle de bain', 'y a-t-il eu beaucoup d’humidité dans la salle de bain hier', 'la salle de bain était-elle humide hier'],
        'night cold Salon,Chambre': ['est-ce qu’il a fait froid cette nuit dans le salon et dans la chambre'],
        'night cold Salon,Chambre,Salle de bain,Chambre d’amis,Cellier': ['est-ce qu’il a fait froid cette nuit dans la maison'],
    })) for (const phrase of phrases) assert.equal(passe(phrase), attendu, phrase);

    const oreilleQui = (premier, second) => ({ listen: async (samples, { isSecond = false } = {}) => ({ text: isSecond ? second : premier, print: LEA }) });
    for (const phrase of [
        'est-ce qu’il a fait froid cette nuit', 'est-ce qu’il a fait froid cette nuit dehors', 'est-ce qu’il a fait froid hier à Paris', 'est-ce qu’il a fait froid cette nuit dans la cuisine', 'est-ce qu’il a fait froid hier soir dans la chambre', 'est-ce qu’il a fait froid avant-hier dans la chambre',
        'est-ce qu’il a fait froid dans la chambre', 'est-ce qu’il fera froid cette nuit dans la chambre', 'est-ce qu’il n’a pas fait froid cette nuit dans la chambre', 'est-ce qu’il a fait beau hier dans la chambre', 'est-ce que j’ai eu froid cette nuit dans la chambre', 'il a fait chaud hier dans le salon',
        'la salle de bain a été humide hier', 'est-ce que le café était chaud hier', 'est-ce qu’il a fait froid cette nuit dans la chambre et éteins le salon', 'a-t-il fait froid cette nuit dans la chambre d’enfant',
    ]) {
        const ordre = understand(phrase, AIRS);
        assert.equal(ordre.type, 'refused', phrase);
        const mots = phrase.split(' ');
        if (!phrase.includes('éteins')) for (let fin = 1; fin < mots.length; fin++) relever(mots.slice(0, fin).join(' '));
    }
    for (const phrase of ['est-ce qu’il a fait froid cette nuit dans la', 'est-ce qu’il a fait cette nuit dans la chambre', 'est-ce qu’il a fait froid dans la chambre']) {
        assert.equal((await hear(oreilleQui(phrase, 'éteins tout'), null, AIRS)).order.type, 'refused', phrase);
        assert.equal((await hear(oreilleQui(phrase, 'est-ce qu’il a fait froid cette nuit dans la chambre'), null, AIRS)).order.asked, 'cold', phrase);
    }
    assert.match(understand('est-ce qu’il a fait froid dans la chambre', AIRS).reason, /À quel moment/);
    assert.match(understand('est-ce qu’il a fait froid cette nuit', AIRS).reason, /Dans quelle pièce/);
    // Mal entendu, relevé à la mesure.
    for (const [phrase, attendu] of Object.entries({
        'Est-ce que la salle de bain a été trop humidiaire?': 'yesterday humid Salle de bain', 'Est-ce que la salle de bain a été trop humilière?': 'yesterday humid Salle de bain', 'Quelle a été l’humidité de la salle de bainière': 'yesterday humidity Salle de bain',
        'Quelle a été l’humidité de la salle de bain lierre': 'yesterday humidity Salle de bain', 'Est-ce qu’il a fait chaud pierre dans le salon?': 'yesterday hot Salon', 'Est-ce que la salle de bain a été humide au jour d’ici?': 'today humid Salle de bain',
        'A-t-il fait foi cette nuit dans la chambre?': 'night cold Chambre', 'Est-ce qu’il a fait tôt froid cette nuit dans le salon?': 'night cold Salon', 'Cette nuit à ce qu’il a fait froid dans la chambre': 'night cold Chambre',
    })) assert.equal(passe(phrase), attendu, phrase);
    for (const phrase of ['la salle de bain a été humiliaire', 'le lierre', 'éteins la chambre lierre', 'est-ce que ça fait foi', 'quelle a été l’humidité du lierre', 'il a fait chaud pierre dans le salon', 'quelle est la température de la chambre de Pierre']) assert.equal(understand(phrase, AIRS).type, 'refused', phrase);
    assert.deepEqual(understand('quelle a été la température de la chambre de Pierre hier', { ...AIRS, sensors: [capteur('Chambre de Pierre', 19)] }).sensors.map(({ room }) => room), ['Chambre de Pierre']);
    // « Il fait » : maintenant, ou la nuit qui vient ? Et sans moment, c'est toujours l'instant.
    assert.equal(understand('est-ce qu’il fait froid cette nuit dans la chambre', AIRS).type, 'refused');
    assert.equal(understand('est-ce qu’il fait froid dans la chambre', AIRS).span, undefined);
});

test('parler du temps qu’il fait, d’une autre pièce ou d’un réglage : ni réponse ni ordre', async () => {
    const refusees = [
        'quelle est la température', 'il fait combien', 'quelle est la température dehors', 'quelle est la température à Paris', 'quelle est la température de la cuisine', 'température du ballon',
        'quelle est la température de l’entrée', 'quelle sera la température du salon demain', 'quelle est la température du salon demain', 'baisse la température du salon',
        'mets la température du salon à vingt', 'la température du salon est bonne', 'j’ai de la température', 'combien de temps dans le salon', 'quelle est la température du',
        'quelle est l’humidité', 'quelle est l’humidité de la chambre d’amis', 'quelle est l’humidité dehors', 'est-ce que l’entrée est humide', 'est-ce que le linge est humide', 'est-ce que le café est chaud', 'est-ce qu’il fait chaud', 'est-ce qu’il fait froid dehors',
        'il fait chaud dans le salon', 'la salle de bain est humide', 'c’est humide dans la salle de bain', 'la chambre est trop froide', 'baisse l’humidité de la salle de bain',
        'est-ce que la salle de bain est humide éteins tout', 'il fait combien dans le salon et éteins la chambre', 'est-ce que la salle de bain est propre', 'est-ce que la salle de bain n’est pas humide', 'est-ce que la salle de bain est humide et allume le ventilateur',
    ];
    // Coupées n'importe où, et même si la seconde écoute n'entend que la fin : jamais d'ordre.
    const oreilleQui = (premier, second) => ({ listen: async (samples, { isSecond = false } = {}) => ({ text: isSecond ? second : premier, print: LEA }) });
    for (const phrase of refusees) {
        assert.equal(relever(phrase), null, phrase);
        const mots = phrase.split(' ');
        for (let fin = 1; fin < mots.length; fin++) relever(mots.slice(0, fin).join(' '));
    }
    for (const phrase of ['est-ce que la salle de bain est humide du', 'fait-il chaud au', 'quelle est la température de la cuisine', 'quelle est l’humidité', 'la salle de bain est humide']) {
        assert.equal((await hear(oreilleQui(phrase, 'éteins tout'), null, AIRS)).order.type, 'refused', phrase);
    }
    assert.equal((await hear(oreilleQui('est-ce que la salle de bain est une', 'est-ce que la salle de bain est humide'), null, AIRS)).order.asked, 'humid');

    const raison = (phrase, maison = AIRS) => understand(phrase, maison).reason;
    assert.match(raison('quelle est la température'), /Dans quelle pièce \? .*la température, Salon/);
    assert.match(raison('quelle est l’humidité'), /l’humidité, Salon/);
    assert.match(raison('quelle est la température de la cuisine'), /Pas de capteur de température de ce nom\. Les pièces : Salon, Chambre, Salle de bain, Chambre d’amis, Cellier\./);
    assert.match(raison('est-ce que la chambre d’amis est humide'), /Pas de capteur d'humidité de ce nom/);
    assert.match(raison('la salle de bain est humide'), /est-ce que/);
    assert.match(raison('température du salon', MAISON), /Aucun capteur de température/);
    const zen = { ...AIRS, ambiances: [{ id: 'chaud', name: 'Il fait chaud dans le salon' }] };
    assert.equal(comprendre('Il fait chaud dans le salon', zen), 'chaud', 'le nom d’une ambiance passe avant');
});

test('les noms de la maison passent d’abord : une ambiance ou une lampe qui s’appelle comme un ordre', () => {
    const maison = { ...CAPTEURS, ambiances: [{ id: 'depart', name: 'Je m’en vais' }, { id: 'menage', name: 'Ménage' }], lamps: [lampe('prise', 'Aspirateur')] };
    assert.deepEqual([comprendre('Je m’en vais', maison), comprendre('lance le ménage', maison)], ['depart', 'menage']);
    assert.deepEqual(comprendre('allume l’aspirateur', maison), { prise: ON });
    assert.equal(faire('lance l’aspirateur', maison), 'start');
    assert.equal(faire('mode absence', maison), 'départ');
});

// Ce que fait une phrase de minuterie : « 30 Salon », « annule toutes » ; null : rien.
const prise = (id, name, room, kind, reste) => ({ card: 'demo', id, name, room, kind, isActive: false, wanted: null, isOnline: true, ...reste });
const VENTILATEUR = prise('ventilateur', 'Ventilateur', 'Salon', 'fan');
const PRISES = { ...CAPTEURS, plugs: [VENTILATEUR, prise('sec', 'Déshumidificateur', 'Salle de bain', 'dehumidifier')] };
// { ventilateur: true } : la prise à allumer ; null : rien ; une lampe ou autre chose que des prises fait échouer.
const brancher = (phrase, maison = PRISES) => {
    const ordre = understand(phrase, maison);
    if (ordre.type === 'refused') return null;
    assert.equal(ordre.type, 'plugs', `« ${phrase} » : ${JSON.stringify(ordre)}`);
    return Object.fromEntries(ordre.orders.map(({ id, isActive }) => [id, isActive]));
};

test('allumer et éteindre une prise, par son nom', () => {
    for (const [phrase, attendu] of [
        ['Allume le ventilateur.', { ventilateur: true }], ['Éteins le ventilateur.', { ventilateur: false }], ['Éteint le ventilateur', { ventilateur: false }],
        ['Allumez le déshumidificateur', { sec: true }], ['Éteins le dés humidificateur', { sec: false }], ['Éteins le des humidificateurs', { sec: false }],
        ['Peux-tu allumer le ventilateur, s’il te plaît ?', { ventilateur: true }], ['Est-ce que tu peux éteindre le ventilateur ?', { ventilateur: false }],
        ['Mets le ventilateur en marche', { ventilateur: true }], ['Mais le ventilateur en marche', { ventilateur: true }], ['était le ventilateur', { ventilateur: false }], ['mets en route le déshumidificateur', { sec: true }], ['Lance le ventilo', { ventilateur: true }],
        ['Arrête le ventilateur maintenant', { ventilateur: false }], ['Coupe le ventilateur', { ventilateur: false }], ['Rallume le ventilateur', { ventilateur: true }],
        ['Allume le ventilateur du salon', { ventilateur: true }], ['Allume le ventilateur dans le salon', { ventilateur: true }],
        ['Éteins le déshumidificateur de la salle de bain', { sec: false }], ['Éteins le ventilateur et le déshumidificateur', { ventilateur: false, sec: false }],
    ]) assert.deepEqual(brancher(phrase), attendu, phrase);
});

test('aucune autre phrase ne touche une prise : ni « allume tout », ni une pièce, ni un nom voisin, ni un constat', () => {
    // Ce que ces phrases font sans prise dans la maison, elles le font avec, à l'identique.
    for (const phrase of [
        'allume tout', 'éteins tout', 'allume toutes les lumières', 'allume le salon', 'éteins le salon', 'éteins tout dans le salon', 'allume toute la maison',
        'éteins la salle de bain', 'lance l’aspirateur', 'bonne nuit', 'je m’en vais', 'allume le plafonnier du salon', 'éteins le salon dans dix minutes', 'éteins la chambre',
    ]) assert.deepEqual(understand(phrase, PRISES), understand(phrase, CAPTEURS), phrase);
    const refusees = [
        'allume l’humidificateur', 'éteins les humidificateurs', 'allume le radiateur', 'éteins le chauffage', 'allume la ventilation', 'allume l’ordinateur', 'allume le climatiseur',
        'n’allume pas le ventilateur', 'allume pas le ventilateur', 'n’éteins pas le déshumidificateur', 'ne lance jamais le ventilateur', 'allume le ventilateur demain',
        'allume le ventilateur s’il fait chaud', 'allume le ventilateur si la pièce est chaude', 'allume le ventilateur dans dix minutes', 'éteins le ventilateur pendant dix minutes',
        'allume le ventilateur à dix heures', 'éteins tout sauf le ventilateur', 'le ventilateur est allumé', 'le ventilateur est éteint', 'le ventilateur est en marche', 'le ventilateur allumé',
        'j’ai allumé le ventilateur', 'j’allume le ventilateur', 'j’ai éteint le ventilateur', 'j’éteins le ventilateur', 'et allumez le ventilateur', 'allumé le ventilateur', 'on allume le ventilateur',
        'est-ce que le ventilateur est', 'est-ce que le ventilateur', 'qui a allumé le ventilateur', 'c’était le ventilateur', 'mais le ventilateur est en marche', 'mais le ventilateur',
        'était-ce le ventilateur', 'il était sous le ventilateur', 'était un ventilateur', 'était au ventilateur', 'le ventilateur était',
        'le ventilateur', 'mets le ventilateur', 'allume', 'allume le', 'allume un ventilateur', 'désactive le ventilateur', 'active le ventilateur', 'répare le ventilateur', 'où est le ventilateur',
        'allume le ventilateur de la chambre', 'allume le ventilateur du', 'allume le ventilateur de la cuisine', 'allume le ventilateur et', 'allume le ventilateur et la lumière',
        'éteins le ventilateur et le plafonnier', 'allume le ventilateur et éteins le salon', 'allume le ventilateur en bleu', 'allume le ventilateur à fond', 'baisse le ventilateur',
    ];
    for (const phrase of refusees) assert.equal(brancher(phrase), null, phrase);
    // Coupées après chaque mot : rien, ou l'ordre entier que la coupure laisse, jamais son contraire ni une lampe.
    const laisses = { allume: true, eteins: false };
    for (const phrase of refusees) {
        const mots = phrase.split(' ');
        for (let n = 1; n < mots.length; n++) {
            const bout = mots.slice(0, n).join(' ');
            const ordre = understand(bout, PRISES);
            if (ordre.type !== 'plugs') continue;
            const verbe = mots[0].normalize('NFD').replace(/[\u0300-\u036f]/g, '');
            assert.match(bout, /^(allume|éteins) le ventilateur$/, bout);
            assert.deepEqual(ordre.orders, [{ card: 'demo', id: 'ventilateur', isActive: laisses[verbe] }], bout);
        }
    }
    assert.equal(understand('allume le ventilateur', { ...PRISES, plugs: [] }).reason, 'Je ne connais pas « ventilateur ».');
    assert.equal(understand('allume le ventilateur de la chambre', PRISES).reason, 'Pas de prise de ce nom à cet endroit. Il y a : Ventilateur (Salon).');
    assert.match(understand('allume le ventilateur dans dix minutes', PRISES).reason, /je ne sais qu'éteindre une lampe, une pièce ou une prise/);
});

const surPrise = (phrase, maison = PRISES) => {
    const ordre = understand(phrase, maison);
    if (ordre.type === 'refused') return null;
    assert.deepEqual([ordre.type, ordre.about], ['question', 'plugs'], `« ${phrase} » : ${JSON.stringify(ordre)}`);
    return [ordre.asked, ...ordre.plugs.map(({ id }) => id)];
};

test('demander si une prise tourne, pourquoi et depuis quand', () => {
    for (const [phrase, attendu] of [
        ['Pourquoi le ventilateur tourne ?', ['why', 'ventilateur']], ['Pourquoi est-ce que le ventilateur tourne ?', ['why', 'ventilateur']],
        ['Pourquoi le ventilateur est allumé ?', ['why', 'ventilateur']], ['Pourquoi le ventilateur est-il allumé ?', ['why', 'ventilateur']],
        ['Pourquoi le ventilateur tourne-t-il ?', ['why', 'ventilateur']],
        ['Dis-moi pourquoi le déshumidificateur est en marche', ['why', 'sec']], ['Pourquoi tourne le ventilateur ?', ['why', 'ventilateur']],
        ['Pourquoi le déshumidificateur s’est allumé ?', ['why', 'sec']], ['Pourquoi le ventilo du salon tourne ?', ['why', 'ventilateur']],
        ['Depuis quand le ventilateur tourne ?', ['since', 'ventilateur']], ['Depuis combien de temps le déshumidificateur est allumé ?', ['since', 'sec']],
        ['Est-ce que le déshumidificateur est allumé ?', ['on', 'sec']], ['Est-ce que le ventilateur tourne encore ?', ['on', 'ventilateur']],
        ['Est-ce que le ventilateur est en marche en ce moment ?', ['on', 'ventilateur']], ['Le ventilateur est-il allumé ?', ['on', 'ventilateur']],
        ['Le ventilateur tourne-t-il ?', ['on', 'ventilateur']], ['Est-ce que le ventilateur est allumé dans le salon ?', ['on', 'ventilateur']],
        ['Est-ce que le dés humidificateur est éteint ?', ['off', 'sec']], ['Le ventilateur est-il à l’arrêt ?', ['off', 'ventilateur']],
        ['Dis-moi si le ventilateur est allumé', ['on', 'ventilateur']],
        // Tels qu'ils s'entendent.
        ['Pourquoi le ventilateur tombe', ['why', 'ventilateur']], ['Pourquoi le ventilateur tourront', ['why', 'ventilateur']], ['Depuis tant le ventilateur tourne', ['since', 'ventilateur']],
        ['Pourquoi le déshumidificateur est en arche', ['why', 'sec']], ['Le déshumidificateur est-il été', ['off', 'sec']],
        ['Est-ce que le ventilateur et le déshumidificateur sont allumés ?', ['on', 'ventilateur', 'sec']],
    ]) assert.deepEqual(surPrise(phrase), attendu, phrase);
    for (const phrase of [
        'le ventilateur tourne', 'le ventilateur est allumé', 'le ventilateur du salon est éteint', 'pourquoi le radiateur tourne', 'est-ce que l’humidificateur est allumé',
        'est-ce que le ventilateur est cassé', 'pourquoi le ventilateur', 'pourquoi', 'pourquoi la terre tourne', 'est-ce que le ventilateur de la chambre est allumé',
        'est-ce que le ventilateur et le plafonnier sont allumés', 'pourquoi allume le ventilateur', 'pourquoi tu allumes le ventilateur', 'si le ventilateur tourne',
        'quand le ventilateur tourne', 'mais le ventilateur tourne', 'le ventilateur tombe', 'le ventilateur a été réparé',
    ]) assert.equal(surPrise(phrase), null, phrase);
    assert.match(understand('le ventilateur tourne', PRISES).reason, /demandez « est-ce que »/);
    assert.equal(understand('est-ce que le ventilateur de la chambre est allumé', PRISES).reason, 'Pas de prise de ce nom à cet endroit. Il y a : Ventilateur (Salon).');
    // Deux ventilateurs : la réponse parle des deux, une question ne change rien.
    const deux = { ...PRISES, plugs: [VENTILATEUR, prise('nuit', 'Ventilateur', 'Chambre', 'fan')] };
    assert.deepEqual(surPrise('est-ce que le ventilateur est allumé', deux), ['on', 'ventilateur', 'nuit']);
    assert.deepEqual(surPrise('pourquoi le ventilateur de la chambre tourne', deux), ['why', 'nuit']);
    // Les questions sur les lampes, et toute la maison sans prise, comme avant.
    assert.equal(understand('est-ce que le plafonnier est allumé', PRISES).about, 'lamps');
    assert.equal(understand('est-ce que le ventilateur est allumé', CAPTEURS).type, 'refused');
});

test('une question ou un constat sur une prise, coupé n’importe où, ne donne jamais d’ordre', () => {
    for (const phrase of [
        'pourquoi le ventilateur est allumé dans le salon', 'est-ce que le ventilateur est allumé', 'est-ce que le déshumidificateur est éteint', 'le ventilateur est-il éteint',
        'depuis combien de temps le ventilateur tourne', 'dis-moi si le ventilateur est allumé', 'le déshumidificateur de la salle de bain est éteint', 'pourquoi le ventilateur s’est allumé',
    ]) {
        const mots = phrase.split(' ');
        for (let debut = 0; debut < mots.length; debut++) {
            for (let fin = debut + 1; fin <= mots.length; fin++) {
                const bout = mots.slice(debut, fin).join(' ');
                const { type } = understand(bout, PRISES);
                assert.ok(['question', 'refused'].includes(type), `« ${bout} » : ${type}`);
            }
        }
    }
});

test('plusieurs prises qui s’appellent pareil : la pièce tranche, sinon il demande', () => {
    const deux = { ...PRISES, plugs: [VENTILATEUR, prise('nuit', 'Ventilateur', 'Chambre', 'fan')] };
    assert.equal(understand('allume le ventilateur', deux).reason, 'Quelle prise : Ventilateur (Salon), Ventilateur (Chambre) ? Dites son nom et sa pièce.');
    assert.deepEqual(brancher('allume le ventilateur de la chambre', deux), { nuit: true });
    const nommes = { ...PRISES, plugs: [prise('a', 'Brasseur d’air', 'Salon', 'fan'), prise('b', 'Ventilateur du bureau', null, 'fan')] };
    assert.deepEqual(brancher('allume le brasseur d’air', nommes), { a: true });
    assert.deepEqual(brancher('éteins le ventilateur du bureau', nommes), { b: false });
    assert.match(understand('allume le ventilateur', nommes).reason, /^Quelle prise/);
    // Une lampe du même nom : ne pas choisir à sa place ; « la lampe du ventilateur » reste une lampe.
    assert.match(understand('allume le ventilateur', { ...PRISES, lamps: [lampe('v', 'Ventilateur')] }).reason, /^Une lampe et une prise/);
    const plafond = { ...PRISES, lamps: [lampe('v', 'Lampe du ventilateur')] };
    assert.deepEqual(comprendre('allume la lampe du ventilateur', plafond), { v: ON });
    assert.deepEqual(brancher('allume le ventilateur', plafond), { ventilateur: true });
});

const minuter = (phrase, maison = CAPTEURS) => {
    const ordre = understand(phrase, maison);
    if (ordre.type === 'refused') return null;
    assert.equal(ordre.type, 'timer', `${phrase} : ${ordre.type}`);
    const cibles = Array.isArray(ordre.targets) ? ordre.targets.map(({ lamp, room, plug }) => (plug ? `prise ${plug.id}` : room ?? lamp.id)).join('+') : ordre.targets ?? 'la seule';
    return `${ordre.action === 'set' ? ordre.minutes : 'annule'} ${cibles}`;
};

test('éteindre au bout d’un temps choisi : une lampe ou une pièce', () => {
    for (const [phrase, attendu] of [
        ['Éteins le salon dans 30 minutes.', '30 Salon'], ['Éteint le salon dans trente minutes', '30 Salon'], ['était le salon dans dix minutes', '10 Salon'],
        ['Peux-tu éteindre le salon dans quarante-cinq minutes, s’il te plaît ?', '45 Salon'], ['Peux-tu l’éteindre le salon dans dix minutes', '10 Salon'],
        ['éteins la lumière du salon dans vingt minutes', '20 Salon'], ['éteins la lumière dans le salon dans vingt minutes', '20 Salon'], ['éteins tout dans le salon dans dix minutes', '10 Salon'],
        ['Dans dix minutes, éteins la chambre', '10 Chambre'], ['s’il te plaît, dans dix minutes, éteins la chambre', '10 Chambre'], ['éteins dans dix minutes la chambre', '10 Chambre'],
        ['éteins le salon et la chambre dans une heure', '60 Salon+Chambre'], ['éteins la bande et le chevet dans une heure', '60 bande+chevet'],
        ['éteins le chevet au bout de cinq minutes', '5 chevet'], ['éteins le chevet au bout d’une heure', '60 chevet'], ['éteins la bande dans dix minutes', '10 bande'],
        ['éteins le plafonnier du salon dans dix minutes', '10 plafond'], ['éteins le cheval dans dix minutes', '10 chevet'], ['Et steint le chevet dans dix minutes', '10 chevet'],
        ['éteins la salle de bains dans dix minutes', '10 Salle de bain'],
    ]) assert.equal(minuter(phrase), attendu, phrase);
});

test('la durée : dite ou écrite de bien des façons, entière ou refusée', () => {
    for (const [duree, minutes] of Object.entries({
        'une minute': 1, 'dix-sept minutes': 17, 'vingt et une minutes': 21, 'soixante et onze minutes': 71, 'quatre-vingts minutes': 80, 'quatre-vingt-dix minutes': 90, 'cent vingt minutes': 120,
        '5 min': 5, '30min': 30, '1h30': 90, '1 h': 60, '2h': 120, '1 heure 30': 90, 'une heure': 60, 'une demi-heure': 30, 'un quart d’heure': 15, 'trois quarts d’heure': 45, 'deux heures': 120,
        'douze heures': 720, 'une heure et demie': 90, 'deux heures et quart': 135, 'une heure trente': 90, 'une heure et dix minutes': 70, 'une heure cinq': 65,
    })) assert.equal(minuter(`éteins le salon dans ${duree}`), `${minutes} Salon`, duree);
    for (const duree of [
        '', 'dix', 'une', 'zéro minute', 'quelques minutes', 'dix secondes', 'une heure et', 'une heure et demie minutes', 'une heure soixante-dix', 'le mille huit cent trente minutes', 'dix vingt minutes', '1,5 heure', 'une minute ou deux',
        'une lame', 'deux jours', 'pas longtemps', 'dix minutes trente', 'moins de dix minutes', 'dix minutes demain', 'dix minutes si je dors', 'dix minutes et la chambre', 'dix minutes et dans une heure', 'dix minutes en rouge',
    ]) assert.equal(minuter(`éteins le salon dans ${duree}`), null, duree);
});

test('un temps dit sans ordre clair d’éteindre ne fait rien', () => {
    for (const phrase of [
        // Un constat, un récit, un refus.
        'le salon s’éteint dans dix minutes', 'le chevet s’éteint dans dix minutes', 'la lumière s’éteint dans une heure', 'j’éteins le chevet dans dix minutes', 'il éteint le chevet dans dix minutes', 'on éteint le salon dans dix minutes',
        'il était dans le salon dans dix minutes', 'dans dix minutes j’éteins le chevet', 'dans dix minutes le chevet est éteint', 'je suis dans le salon dans dix minutes', 'n’éteins pas le salon dans dix minutes', 'dans dix minutes n’éteins pas le salon',
        'éteins tout sauf le salon dans dix minutes', 'le chevet dans dix minutes', 'dix minutes', 'dans dix minutes', 'encore dix minutes',
        // Autre chose qu'éteindre une lampe ou une pièce.
        'allume le salon dans dix minutes', 'baisse la bande dans dix minutes', 'mets la bande en bleu dans dix minutes', 'éteins la radio dans dix minutes', 'éteins la cuisine dans dix minutes', 'éteins le ballon dans dix minutes',
        'éteins tout dans dix minutes', 'éteins la lumière dans dix minutes', 'éteins toute la maison dans une heure', 'éteins dans dix minutes', 'bonne nuit dans dix minutes', 'lance l’aspirateur dans dix minutes', 'éteins l’aspirateur dans dix minutes',
        'je m’en vais dans dix minutes', 'ouvre la porte dans dix minutes', 'ferme la porte dans dix minutes', 'ferme la chambre dans dix minutes', 'quelle est la température du salon dans dix minutes', 'éteins le salon et allume la chambre dans dix minutes',
        // Une heure, ou une durée d'une autre sorte.
        'éteins le salon à dix heures', 'éteins le salon pendant dix minutes', 'éteins le salon depuis dix minutes', 'éteins le salon après dix minutes', 'éteins le salon toutes les dix minutes', 'éteins le salon en dix minutes',
    ]) assert.equal(minuter(phrase), null, phrase);
    const raison = (phrase) => understand(phrase, CAPTEURS).reason;
    assert.match(raison('éteins la radio dans dix minutes'), /Je ne connais pas « radio »/);
    assert.match(raison('allume le salon dans dix minutes'), /je ne sais qu'éteindre/);
    assert.match(raison('éteins tout dans dix minutes'), /une lampe ou une pièce/);
    const maison = { ...CAPTEURS, ambiances: [{ id: 'sieste', name: 'Sieste dans une heure' }] };
    assert.equal(comprendre('Sieste dans une heure', maison), 'sieste', 'le nom d’une ambiance passe avant');
});

test('annuler une minuterie : la seule, celle d’une pièce ou d’une lampe, ou toutes', () => {
    for (const [phrase, attendu] of [
        ['Annule la minuterie.', 'annule la seule'], ['Peux-tu annuler la minuterie, s’il te plaît ?', 'annule la seule'], ['arrête la minuterie', 'annule la seule'], ['Arrête la minuitterie', 'annule la seule'],
        ['Annu la minuterie du salon', 'annule Salon'], ['Annul la minuterie de la bande', 'annule bande'], ['À nu la minuterie de la bande', 'annule bande'], ['supprime la minuterie de la chambre', 'annule Chambre'], ['annule la minuterie du plafonnier du salon', 'annule plafond'],
        ['annule la minuterie de la lampe de chevet', 'annule chevet'], ['annule la minuterie du salon et de la chambre', 'annule Salon+Chambre'], ['annule la minuterie de la lumière du salon', 'annule Salon'],
        ['annule toutes les minuteries', 'annule all'], ['annule les minuteries', 'annule all'],
    ]) assert.equal(minuter(phrase), attendu, phrase);
    for (const phrase of [
        'la minuterie', 'n’annule pas la minuterie', 'j’ai annulé la minuterie', 'annulé la minuterie', 'lance la minuterie', 'annule', 'annule l’alarme', 'annule le rendez-vous', 'annule la minuterie du four', 'annule la minuterie du ballon',
        'annule la minuterie du', 'annule la minuterie et éteins le salon', 'annule la minuterie dans dix minutes', 'annule la minuterie du salon sauf la bande', 'annule la minuterie du chevet du salon', 'arrête la minuterie du robot', 'si tu annules la minuterie', 'annule le salon',
    ]) assert.equal(minuter(phrase), null, phrase);
});

test('éteindre une prise au bout d’un temps choisi, et annuler', () => {
    for (const [phrase, attendu] of [
        ['Éteins le ventilateur dans 30 minutes.', '30 prise ventilateur'], ['Éteint le ventilateur dans trente minutes', '30 prise ventilateur'], ['était le ventilateur dans dix minutes', '10 prise ventilateur'],
        ['Arrête le ventilateur dans une heure', '60 prise ventilateur'], ['Coupe le ventilateur dans une heure et demie', '90 prise ventilateur'], ['stop le ventilo dans dix minutes', '10 prise ventilateur'],
        ['Dans dix minutes, éteins le déshumidificateur', '10 prise sec'], ['éteins dans dix minutes le ventilateur', '10 prise ventilateur'], ['arrête dans dix minutes le ventilateur', '10 prise ventilateur'],
        ['Peux-tu éteindre le ventilateur dans vingt minutes, s’il te plaît ?', '20 prise ventilateur'], ['éteins le ventilateur du salon au bout d’un quart d’heure', '15 prise ventilateur'],
        ['éteins le ventilateur dans le salon dans dix minutes', '10 prise ventilateur'], ['éteins le ventilateur et le déshumidificateur dans deux heures', '120 prise ventilateur+prise sec'],
        ['Annule la minuterie du ventilateur', 'annule prise ventilateur'], ['annule la minuterie pour le ventilateur', 'annule prise ventilateur'], ['arrête la minuterie du ventilateur du salon', 'annule prise ventilateur'],
        ['annule la minuterie du ventilateur et du déshumidificateur', 'annule prise ventilateur+prise sec'], ['annule la minuterie', 'annule la seule'], ['annule la minuterie du salon', 'annule Salon'],
    ]) assert.equal(minuter(phrase, PRISES), attendu, phrase);
    const refusees = [
        'allume le ventilateur dans dix minutes', 'lance le ventilateur dans dix minutes', 'n’éteins pas le ventilateur dans dix minutes', 'dans dix minutes n’éteins pas le ventilateur', 'n’arrête pas le ventilateur dans dix minutes',
        'le ventilateur s’éteint dans dix minutes', 'le ventilateur s’arrête dans dix minutes', 'j’éteins le ventilateur dans dix minutes', 'j’arrête le ventilateur dans dix minutes', 'arrêté le ventilateur dans dix minutes', 'j’ai arrêté le ventilateur dans dix minutes',
        'éteins le radiateur dans dix minutes', 'éteins l’humidificateur dans dix minutes', 'éteins le ventilateur de la chambre dans dix minutes', 'éteins le ventilateur et le salon dans dix minutes', 'éteins le ventilateur et la bande dans dix minutes',
        'éteins le ventilateur dans dix minutes et le chevet', 'éteins le ventilateur dans dix minutes et dans une heure', 'éteins le ventilateur à dix heures', 'éteins le ventilateur après dix minutes', 'éteins le ventilateur toutes les dix minutes',
        'éteins le ventilateur dans une lame', 'éteins le ventilateur dans', 'éteins le ventilateur dans dix', 'arrête le ventilateur dans une', 'arrête l’aspirateur dans dix minutes', 'arrête le salon dans dix minutes', 'arrête la bande dans dix minutes', 'arrête dans dix minutes',
        'annule le ventilateur', 'annulé la minuterie du ventilateur', 'n’annule pas la minuterie du ventilateur', 'annule la minuterie du radiateur', 'annule la minuterie du ventilateur de la chambre', 'annule la minuterie du ventilateur et du salon', 'annule la minuterie du ventilateur dans dix minutes',
    ];
    for (const phrase of refusees) assert.equal(minuter(phrase, PRISES), null, phrase);
    // Un temps dit ne se perd pas : la seconde écoute ne peut plus donner qu'une minuterie.
    for (const phrase of ['éteins le ventilateur dans', 'éteins le ventilateur dans dix', 'éteins le ventilateur dans une lame', 'éteins le ventilateur pendant dix minutes']) assert.equal(understand(phrase, PRISES).isTimed, true, phrase);
    const deux = { ...PRISES, plugs: [VENTILATEUR, prise('nuit', 'Ventilateur', 'Chambre', 'fan')] };
    for (const phrase of ['éteins le ventilateur dans dix minutes', 'annule la minuterie du ventilateur']) assert.match(understand(phrase, deux).reason, /^Quelle prise/, phrase);
    assert.equal(minuter('éteins le ventilateur de la chambre dans dix minutes', deux), '10 prise nuit');
    assert.equal(minuter('annule la minuterie du ventilateur de la chambre', deux), 'annule prise nuit');
    const plafond = { ...PRISES, lamps: [lampe('v', 'Lampe du ventilateur')] };
    assert.equal(minuter('éteins la lampe du ventilateur dans dix minutes', plafond), '10 v');
    assert.equal(minuter('annule la minuterie de la lampe du ventilateur', plafond), 'annule v');
});

test('allumer une prise pour un temps choisi', () => {
    const allumer = (phrase, maison = PRISES) => {
        const ordre = understand(phrase, maison);
        if (ordre.type === 'refused') return null;
        assert.deepEqual([ordre.type, ordre.action, ordre.turnsOn], ['timer', 'set', true], `« ${phrase} » : ${JSON.stringify(ordre)}`);
        return `${ordre.minutes} ${ordre.targets.map(({ plug }) => plug.id).join('+')}`;
    };
    for (const [phrase, attendu] of [
        ['Allume le ventilateur pendant 30 minutes.', '30 ventilateur'], ['allume le ventilateur pendant trente minutes', '30 ventilateur'], ['Allume le ventilateur pour une heure', '60 ventilateur'], ['allume le ventilateur pendant 1h30', '90 ventilateur'],
        ['Mets le ventilateur en marche pendant une demi-heure', '30 ventilateur'], ['mets en route le déshumidificateur pendant deux heures', '120 sec'], ['Lance le ventilo pendant un quart d’heure', '15 ventilateur'],
        ['Pendant dix minutes, allume le ventilateur', '10 ventilateur'], ['allume pendant dix minutes le ventilateur', '10 ventilateur'], ['Peux-tu allumer le ventilateur du salon pendant vingt minutes, s’il te plaît ?', '20 ventilateur'],
        ['allume le ventilateur et le déshumidificateur pendant une heure', '60 ventilateur+sec'],
    ]) assert.equal(allumer(phrase), attendu, phrase);
    const refusees = [
        'éteins le ventilateur pendant dix minutes', 'arrête le ventilateur pendant une heure', 'n’allume pas le ventilateur pendant dix minutes', 'allume pas le ventilateur pendant dix minutes', 'j’allume le ventilateur pendant dix minutes', 'allumé le ventilateur pendant dix minutes', 'j’ai allumé le ventilateur pendant dix minutes',
        'le ventilateur tourne pendant dix minutes', 'allume le ventilateur pendant dix minutes et le déshumidificateur', 'allume le ventilateur pendant dix minutes et pendant une heure', 'allume le ventilateur dans dix minutes pendant une heure',
        'allume le ventilateur demain pendant dix minutes', 'allume le radiateur pendant dix minutes', 'allume l’humidificateur pendant une heure', 'allume le ventilateur de la chambre pendant dix minutes', 'allume le ventilateur et le salon pendant dix minutes',
        'allume le salon pendant dix minutes', 'allume tout pendant dix minutes', 'allume le plafonnier pendant dix minutes', 'bonne nuit pendant dix minutes', 'lance l’aspirateur pendant dix minutes', 'allume pendant dix minutes',
        // Mal entendu, ou coupé : jamais l'ordre sans sa durée.
        'allume le ventilateur pendant', 'allume le ventilateur pour', 'allume le ventilateur pendant trente', 'allume le ventilateur pendant trente lames', 'allume le ventilateur pendant une lame', 'allume le ventilateur pour une lame', 'allume le ventilateur pour trente', 'allume le ventilateur pendant la nuit',
        'allume le ventilateur pendant huit cent trente minutes', 'allume le ventilateur pendant cent trente minutes',
    ];
    for (const phrase of refusees) assert.equal(allumer(phrase), null, phrase);
    for (const phrase of refusees.filter((une) => /(pendant|pour)/.test(une) && !/pas /.test(une))) assert.equal(understand(phrase, PRISES).isTimed, true, phrase);
    assert.match(understand('allume le salon pendant dix minutes', PRISES).reason, /je ne sais qu'allumer une prise/);
    assert.match(understand('éteins le ventilateur pendant dix minutes', PRISES).reason, /dans 30 minutes/);
    assert.notEqual(understand('mets la bande à cinquante pour cent', PRISES).type, 'refused');
    const deux = { ...PRISES, plugs: [VENTILATEUR, prise('nuit', 'Ventilateur', 'Chambre', 'fan')] };
    assert.match(understand('allume le ventilateur pendant dix minutes', deux).reason, /^Quelle prise/);
    assert.equal(allumer('allume le ventilateur de la chambre pendant dix minutes', deux), '10 nuit');
});

test('demander dans combien de temps une prise s’arrête', () => {
    for (const [phrase, attendu] of [
        ['Dans combien de temps le ventilateur s’éteint ?', 'minuteries prise ventilateur'], ['Dans combien de temps le ventilateur s’arrête ?', 'minuteries prise ventilateur'], ['dans combien de temps s’arrête le ventilateur', 'minuteries prise ventilateur'],
        ['Quand s’éteint le déshumidificateur ?', 'minuteries prise sec'], ['quand est-ce que le ventilateur du salon s’arrête', 'minuteries prise ventilateur'],
        ['Combien de temps reste-t-il à la minuterie du ventilateur ?', 'minuteries prise ventilateur'], ['combien de temps il reste pour le ventilateur', null], ['est-ce qu’il y a une minuterie dans le salon', 'minuteries Salon'],
        ['dans combien de temps le radiateur s’éteint', null], ['quand s’arrête le robot', null],
    ]) assert.equal(demander(phrase, PRISES), attendu, phrase);
});

test('un temps mal entendu ne devient jamais un ordre immédiat à la seconde écoute', async () => {
    await apprendre(lea, LEA);
    await dire('Allume tout');
    await allumees();
    reentendu = 'Éteins le salon';
    for (const phrase of ['Éteins le salon dans une lame', 'Éteins le salon dans', 'Éteins le salon dans dix', 'Éteins le salon dans B minutes']) {
        assert.equal((await dire(phrase)).status, 422, phrase);
    }
    assert.deepEqual([await allumees(), Minuterie.findAll()], [['plafond', 'chevet', 'bande'], []]);
    reentendu = 'Éteins le salon dans une heure';
    assert.equal((await dire('Éteins le salon dans une lame')).done, "S'éteint dans 1 h : Salon.");
    ecoutes = 0;
    for (const phrase of ['N’éteins pas le salon dans dix minutes', 'N’éteins pas le salon dans', 'Dans dix minutes n’éteins pas le salon', 'N’annule pas la minuterie']) {
        assert.equal((await dire(phrase)).status, 422, phrase);
    }
    assert.equal(ecoutes, 4, 'un « pas » entendu ne se perd pas en réécoutant');
});

test('une minuterie à la voix : gardée comme au doigt, dite, puis annulée', async () => {
    await apprendre(lea, LEA);
    const encours = () => Minuterie.findAll().map(({ lamp, room, minutesLeft }) => [room ?? lamp.id, minutesLeft]);
    assert.equal((await dire('Annule la minuterie')).done, 'Aucune minuterie en cours.');
    const eteint = await dire('Éteins le salon dans dix minutes');
    assert.deepEqual([eteint.status, eteint.message], [409, 'Salon : déjà éteint.']);
    await dire('Allume le salon');
    await allumees();
    assert.equal((await dire('Éteins le salon dans dix minutes', INCONNU)).status, 403);
    assert.deepEqual(encours(), []);

    assert.deepEqual(await dire('Éteins le salon dans une heure et demie.'),
        { status: 202, text: 'Éteins le salon dans une heure et demie.', person: 'Léa', done: "S'éteint dans 1 h 30 : Salon.", missed: [], isDoorLocked: null, needsPhone: false });
    assert.deepEqual(encours(), [['Salon', 90]]);
    assert.deepEqual(await allumees(), ['plafond', 'bande'], 'rien ne s’éteint tout de suite');
    await dire('Éteins le salon dans vingt minutes');
    assert.deepEqual(encours(), [['Salon', 20]], 'la dernière demandée remplace');
    assert.equal((await dire('Éteins la bande et le chevet dans cinq minutes')).done, "S'éteint dans 5 min : Bande LED. Lampe de chevet : déjà éteint.");
    assert.deepEqual(encours(), [['Salon', 20], ['bande', 5]]);
    const long = await dire('Éteins le salon dans treize heures');
    assert.deepEqual([long.status, long.message], [422, "13 h : une minuterie va jusqu'à 12 h."]);

    const laquelle = await dire('Annule la minuterie');
    assert.equal(laquelle.status, 409);
    assert.match(laquelle.message, /Plusieurs minuteries : Salon, Bande LED/);
    assert.match((await dire('Annule la minuterie du chevet')).message, /Pas de minuterie pour Lampe de chevet. En cours : Salon, Bande LED/);
    assert.equal((await dire('Annule la minuterie du salon', INCONNU)).status, 403);
    assert.equal((await dire('Annule la minuterie du salon')).done, 'Minuterie annulée : Salon.');
    assert.deepEqual(encours(), [['bande', 5]]);
    assert.equal((await dire('Annule la minuterie')).done, 'Minuterie annulée : Bande LED.');
    await dire('Éteins le plafonnier et la bande dans cinq minutes');
    assert.equal((await dire('Annule toutes les minuteries')).done, 'Minuteries annulées : Plafonnier, Bande LED.');
    assert.deepEqual(encours(), []);
});

// Ce que demande une phrase : « lampes », « lampes Salon on », « porte locked », « minuteries Salon » ; null : rien. Un ordre fait échouer le test.
const demander = (phrase, maison = CAPTEURS) => {
    const ordre = understand(phrase, maison);
    if (ordre.type === 'refused') return null;
    assert.equal(ordre.type, 'question', `${phrase} : ${ordre.type}`);
    const cibles = ordre.targets?.map(({ lamp, room, plug }) => (plug ? `prise ${plug.id}` : room ?? lamp.id)).join('+');
    return [{ lamps: 'lampes', door: 'porte', timers: 'minuteries' }[ordre.about], cibles, ordre.asked].filter(Boolean).join(' ');
};

test('demander ce qui est allumé : partout, dans une pièce, ou une lampe', () => {
    for (const [phrase, attendu] of [
        ['Qu’est-ce qui est allumé ?', 'lampes'], ['Dis-moi ce qui est allumé', 'lampes'], ['Peux-tu me dire ce qui est allumé, s’il te plaît ?', 'lampes'], ['qu’est-ce qui est encore allumé en ce moment', 'lampes'],
        ['Quelles lampes sont allumées ?', 'lampes'], ['Quelles lumières sont allumées dans la maison ?', 'lampes'], ['combien de lampes sont allumées', 'lampes'],
        ['Qu’est-ce qui est allumé dans le salon ?', 'lampes Salon'], ['quelles lumières sont allumées dans la chambre', 'lampes Chambre'], ['qu’est-ce qui est allumé dans le salon et dans la chambre', 'lampes Salon+Chambre'],
        ['Est-ce qu’il y a des lumières allumées ?', 'lampes on'], ['est-ce qu’il reste une lampe allumée', 'lampes on'], ['y a-t-il de la lumière dans la chambre', 'lampes Chambre on'], ['est-ce qu’il y a quelque chose d’allumé', 'lampes on'],
        ['Est-ce que tout est éteint ?', 'lampes off'], ['est-ce que les lumières sont éteintes', 'lampes off'], ['est-ce que la lumière est allumée dans le salon', 'lampes Salon on'],
        ['Est-ce que le salon est allumé ?', 'lampes Salon on'], ['le salon est-il éteint', 'lampes Salon off'], ['est-ce que toutes les lampes du salon sont allumées', 'lampes Salon on'], ['est-ce que la salle de bains est éteinte', 'lampes Salle de bain off'],
        ['Est-ce que le chevet est allumé ?', 'lampes chevet on'], ['La lampe de chevet est-elle allumée ?', 'lampes chevet on'], ['dis-moi si la bande est éteinte', 'lampes bande off'], ['est-ce que le plafonnier du salon est allumé', 'lampes plafond on'],
        ['est-ce que le cheval est allumé', 'lampes chevet on'], ['est-ce que tout est déteint', 'lampes off'], ['quelles lampes sont mallumées dans la chambre', 'lampes Chambre'],
    ]) assert.equal(demander(phrase), attendu, phrase);
});

test('« tout » et « ce qui est allumé » comptent aussi les prises ; « les lampes », ou une pièce, non', () => {
    const avecPrises = (phrase) => {
        assert.notEqual(demander(phrase, PRISES), null, phrase);
        return understand(phrase, PRISES).withPlugs;
    };
    for (const phrase of ['Qu’est-ce qui est allumé ?', 'dis-moi ce qui est allumé', 'qu’est-ce qui est allumé dans le salon', 'Est-ce que tout est éteint ?', 'tout est-il éteint', 'dis-moi si tout est éteint', 'est-ce que tout est éteint dans le salon',
        'est-ce qu’il y a quelque chose d’allumé', 'reste-t-il quelque chose d’allumé dans la chambre', 'est-ce que toute la maison est éteinte', 'est-ce que la maison est éteinte', 'est-ce que tout est allumé']) assert.equal(avecPrises(phrase), true, phrase);
    for (const phrase of ['Quelles lampes sont allumées ?', 'quelles lumières sont allumées dans la maison', 'est-ce que les lumières sont éteintes', 'est-ce que toutes les lampes sont éteintes', 'est-ce que toute la lumière est éteinte', 'est-ce qu’il y a des lumières allumées',
        'y a-t-il de la lumière dans la chambre', 'est-ce que le salon est allumé', 'le salon est-il éteint', 'est-ce que le chevet est allumé']) assert.equal(avecPrises(phrase), false, phrase);
});

test('« éteins tout » dira les prises encore en marche ; « les lumières », une pièce ou une lampe, non', () => {
    const maison = { ...PIECES, plugs: PRISES.plugs };
    const avecPrises = (phrase) => {
        const { type, orders, withPlugs } = understand(phrase, maison);
        assert.equal(type, 'lamps', phrase);
        assert.ok(orders.every(({ id }) => PIECES.lamps.some((lamp) => lamp.id === id)), `« ${phrase} » : des lampes seulement`);
        return withPlugs;
    };
    for (const phrase of ['Éteins tout', 'éteins tout s’il te plaît', 'éteins tout de suite', 'éteins toute la maison', 'éteins tout dans la maison', 'éteins partout', 'éteins tout dans le salon', 'éteins toute la chambre'])
        assert.equal(avecPrises(phrase), true, phrase);
    for (const phrase of ['Éteins toutes les lumières', 'éteins les lampes', 'éteins toutes les lumières du salon', 'éteins le salon', 'éteins tout de suite le salon', 'éteins le chevet', 'Allume tout', 'allume tout dans le salon'])
        assert.equal(avecPrises(phrase), false, phrase);
});

test('demander l’état de la porte ne la verrouille pas et ne l’ouvre pas', () => {
    for (const [attendu, phrases] of Object.entries({
        'porte locked': ['Est-ce que la porte est verrouillée ?', 'La porte est-elle verrouillée ?', 'est-ce que la porte est bien fermée', 'est-ce que la porte d’entrée est fermée à clé', 'dis-moi si la porte est fermée',
            'est-ce que j’ai fermé la porte', 'est-ce que j’ai bien verrouillé la porte', 'est-ce que le verrou est fermé'],
        'porte open': ['Est-ce que la porte est ouverte ?', 'est-ce que la porte est déverrouillée', 'est-ce que la porte est des verrouillée', 'est-ce que la porte est couverte', 'la porte est-elle ouverte'],
        porte: ['Quel est l’état de la porte ?'],
    })) for (const phrase of phrases) assert.equal(demander(phrase), attendu, phrase);
});

test('demander combien de temps il reste à une minuterie', () => {
    for (const [phrase, attendu] of [
        ['Combien de temps reste-t-il à la minuterie ?', 'minuteries'], ['Combien de temps il reste ?', 'minuteries'], ['il reste combien de temps à la minuterie', 'minuteries'], ['Il reste combien de minutes ?', 'minuteries'], ['combien de temps reste-t-il à la minterie', 'minuteries'], ['dans combien de temps le salon c’était', 'minuteries Salon'],
        ['Combien de temps reste-t-il à la minuterie du salon ?', 'minuteries Salon'], ['combien de temps il reste pour la minuterie du chevet', 'minuteries chevet'], ['combien de temps il reste dans le salon', 'minuteries Salon'],
        ['Dans combien de temps le salon s’éteint ?', 'minuteries Salon'], ['dans combien de temps le salon s’éteint-il', 'minuteries Salon'], ['dans combien de temps s’éteint la chambre', 'minuteries Chambre'], ['combien de temps avant que le salon s’éteigne', 'minuteries Salon'],
        ['dans combien de temps la lumière s’éteint', 'minuteries'], ['quand s’éteint le chevet', 'minuteries chevet'], ['quand est-ce que le salon s’éteint', 'minuteries Salon'],
        ['Où en est la minuterie ?', 'minuteries'], ['est-ce qu’il y a une minuterie en cours', 'minuteries'], ['est-ce qu’il y a une minuterie dans le salon', 'minuteries Salon'], ['quelles sont les minuteries en cours', 'minuteries'],
    ]) assert.equal(demander(phrase), attendu, phrase);
});

// Ce que demande une phrase sur l'avenir : « réveils any demain », « horaires robot » ; null : rien. Un ordre fait échouer le test.
const prevoir = (phrase, maison = CAPTEURS) => {
    const ordre = understand(phrase, maison);
    if (ordre.type === 'refused') return null;
    assert.equal(ordre.type, 'question', `${phrase} : ${ordre.type}`);
    const { about, asked, day, what } = ordre;
    return [{ alarms: 'réveils', schedules: 'horaires' }[about] ?? about, what?.id ?? what?.action, asked, { today: 'aujourd’hui', ...JOURS }[day]].filter(Boolean).join(' ');
};

test('demander le prochain réveil : à quelle heure, ou s’il y en a un', () => {
    for (const [attendu, phrases] of Object.entries({
        réveils: ['À quelle heure est mon réveil ?', 'à quelle heure est réglé mon réveil', 'quelle heure est mon réveil', 'à quelle heure et mon réveil', 'à quelle heure est le prochain réveil', 'À quelle heure sonne mon réveil ?', 'à quelle heure mon réveil sonne-t-il', 'à quelle heure est-ce que mon réveil est réglé',
            'à quelle heure mon réveil', 'à quelle heure sommes mon réveil', 'tel est mon prochain réveil', 'quel est mon prochain éveil', 'mon réveil est à quelle heure', 'le réveil est réglé à quelle heure', 'mon réveil sonne quand', 'c’est à quelle heure le réveil', 'c’est quand mon prochain réveil', 'quand est mon prochain réveil', 'Quand sonne le réveil ?', 'quelle est l’heure de mon réveil', 'dis-moi l’heure du réveil',
            'Quel est mon prochain réveil ?', 'quels sont mes réveils', 'quels réveils sont réglés', 'quelles alarmes ai-je définies en ce moment', 'quelles alarmes sont à venir', 'dis-moi mes alarmes', 'à quelle heure mon réveil est-il réglé', 'à quelle heure mon alarme est-elle réglée', 'à quelle heure tu me réveilles', 'à quelle heure est-ce que tu me réveilles', 'à quelle heure me réveilles-tu', 'à quelle heure je me réveille', 'à quelle heure est mon alarme', 'peux-tu me dire à quelle heure est mon réveil, s’il te plaît'],
        'réveils demain': ['À quelle heure est mon réveil demain ?', 'à quelle heure est mon réveil de demain', 'à quelle heure est le réveil demain matin', 'à quelle heure mon réveil sonne demain', 'à quelle heure je me réveille demain', 'mon réveil de demain est à quelle heure', 'mon réveil est à quelle heure demain'],
        'réveils lundi': ['à quelle heure est mon réveil lundi', 'à quelle heure est le réveil de lundi'],
        'réveils any': ['Ai-je un réveil ?', 'est-ce que mon réveil est réglé', 'est-ce que mon réveil est bien programmé', 'est-ce que mon rêvé est réglé', 'est-ce que mon réveil réglé', 'est-ce que j’ai mis le réveil', 'est-ce que j’ai un réveil de prévu', 'mon réveil est-il réglé'],
        'réveils any demain': ['Ai-je un réveil demain ?', 'est-ce que j’ai un réveil demain', 'est-ce qu’il y a un réveil demain matin', 'y a-t-il un réveil demain', 'est-ce que j’ai bien mis un réveil pour demain', 'est-ce que le réveil est réglé pour demain', 'est-ce que le réveil de demain est activé', 'dis-moi si j’ai un réveil demain', 'est-ce que tu me réveilles demain', 'est-ce que j’ai une alarme demain', 'a-t-on un réveil demain', 'et je réveille demain'],
        'réveils any samedi': ['ai-je un réveil samedi'], 'réveils any après-demain': ['est-ce que j’ai un réveil après-demain'], 'réveils any aujourd’hui': ['ai-je un réveil aujourd’hui'],
    })) for (const phrase of phrases) assert.equal(prevoir(phrase), attendu, phrase);
});

test('demander le prochain horaire : tous, une ambiance, ou le robot', () => {
    for (const [attendu, phrases] of Object.entries({
        horaires: ['À quelle heure est le prochain horaire ?', 'quel est le prochain horaire', 'quand est le prochain horaire', 'c’est quand le prochain horaire', 'quels sont les prochains horaires', 'quels sont les horaires prévus', 'quels horaires sont programmés', 'qu’est-ce qui est prévu', 'dis-moi ce qui est programmé'],
        'horaires demain': ['quels sont les horaires de demain', 'qu’est-ce qui est prévu demain', 'qu’est-ce qu’il est prévu demain'], 'horaires aujourd’hui': ['qu’est-ce qui est programmé ce soir', 'qu’est-ce qu’il y a de prévu aujourd’hui'],
        'horaires any demain': ['est-ce qu’il y a un horaire demain', 'y a-t-il un horaire prévu demain', 'est-ce qu’il y a quelque chose de prévu demain'],
        'horaires nuit': ['À quelle heure est bonne nuit ?', 'à quelle heure se lance bonne nuit', 'à quelle heure se lance l’ambiance bonne nuit', 'quand est-ce que l’ambiance bonne nuit se lance', 'à quelle heure bonne nuit est prévu', 'c’est à quelle heure bonne nuit'],
        'horaires nuit aujourd’hui': ['à quelle heure est bonne nuit ce soir'],
        'horaires robot': ['À quelle heure passe l’aspirateur ?', 'quand passe le robot', 'à quelle heure est-ce que l’aspirateur démarre', 'à quelle heure est le ménage', 'à quelle heure l’aspirateur part-il'], 'horaires robot samedi': ['à quelle heure passe l’aspirateur samedi'],
    })) for (const phrase of phrases) assert.equal(prevoir(phrase), attendu, phrase);
});

test('parler de l’heure, d’un réveil ou d’un horaire sans le demander à la maison : rien', () => {
    for (const phrase of [
        // Des constats.
        'j’ai un réveil demain', 'mon réveil est à sept heures', 'mon réveil est réglé', 'le réveil est demain', 'il y a un réveil demain', 'tu me réveilles demain', 'bonne nuit est à vingt-trois heures', 'l’aspirateur passe à dix heures', 'le prochain horaire', 'si j’ai un réveil demain', 'l’heure du réveil', 'mes alarmes',
        // Autre chose que cette maison.
        'quelle heure est-il', 'à quelle heure on mange', 'à quelle heure est le train', 'à quelle heure est le film', 'à quelle heure passe le bus', 'à quelle heure passe la radio', 'quand passe le facteur', 'ai-je un rendez-vous demain', 'est-ce que j’ai un message', 'à quelle heure est mon rendez-vous', 'à quelle heure tu manges', 'à quelle heure ouvre la porte', 'à quelle heure je me lève', 'c’est quand Noël', 'quels sont les horaires du train',
        // Coupées, ou avec autre chose au bout.
        'à quelle heure', 'à quelle heure est', 'à quelle heure est mon', 'ai-je un', 'et je réveille', 'je réveille demain', 'ai-je un réveil de', 'à quelle heure est mon réveil et éteins tout', 'à quelle heure est mon réveil annule le réveil', 'ai-je un réveil demain à sept heures', 'est-ce que mon réveil n’est pas réglé', 'à quelle heure est bonne nuit et éteins tout', 'ai-je un réveil ce week-end', 'à quelle heure éteins le salon', 'quand allume le chevet', 'ai-je éteint le salon', 'à quelle heure lance l’aspirateur maintenant et demain',
    ]) assert.equal(prevoir(phrase), null, phrase);
    // Les noms de la maison passent d'abord, et une ambiance du même nom que le robot aussi.
    assert.equal(comprendre('Quand sonne le réveil', { ...CAPTEURS, ambiances: [{ id: 'aube', name: 'Quand sonne le réveil' }] }), 'aube');
    assert.equal(prevoir('À quelle heure est le ménage', { ...CAPTEURS, ambiances: [{ id: 'menage', name: 'Ménage' }] }), 'horaires menage');
});

// « alertes well », « alertes any cold » ; null : rien. Un ordre, ou une autre question, fait échouer le test.
const signaler = (phrase, maison = CAPTEURS) => {
    const ordre = understand(phrase, maison);
    if (ordre.type === 'refused') return null;
    assert.deepEqual([ordre.type, ordre.about], ['question', 'alerts'], `${phrase} : ${ordre.type}`);
    return ['alertes', ordre.asked, ordre.only].filter(Boolean).join(' ');
};

test('demander si tout va bien, ou s’il y a une alerte', () => {
    for (const [attendu, phrases] of Object.entries({
        'alertes well': ['Est-ce que tout va bien ?', 'est-ce que tout va bien à la maison', 'est-ce que tout va bien dans la maison en ce moment', 'est-ce que tout va bien chez moi', 'est-ce que ça va bien', 'est-ce que la maison va bien', 'est-ce que tout fonctionne bien', 'est-ce que tout est normal', 'est-ce que tout est en ordre',
            'tout va-t-il bien', 'dis-moi si tout va bien', 'peux-tu me dire si tout va bien, s’il te plaît'],
        'alertes any': ['Y a-t-il une alerte ?', 'y a-t-il des alertes', 'et a-t-il une alerte', 'est-ce qu’il y a une alerte', 'est-ce qu’il y a des alertes en cours', 'est-ce qu’il y a un problème', 'y a-t-il un problème à la maison', 'est-ce que j’ai une alerte', 'ai-je une alerte', 'y a-t-il d’autres alertes', 'est-ce qu’il y a encore une alerte',
            'est-ce qu’il y a un souci', 'est-ce qu’il y a quelque chose d’anormal', 'est-ce que quelque chose ne va pas', 'est-ce qu’il y a quelque chose qui ne va pas'],
        alertes: ['Quelles sont les alertes ?', 'quelles sont les alertes en cours', 'combien y a-t-il d’alertes', 'qu’est-ce qui ne va pas', 'dis-moi ce qui ne va pas', 'dis-moi les alertes', 'comment va la maison'],
        'alertes well card': ['Est-ce que les cartes répondent ?', 'est-ce que toutes les lampes répondent', 'est-ce que les lampes sont en ligne', 'est-ce que les cartes sont connectées'], 'alertes any card': ['Y a-t-il une lampe qui ne répond plus ?', 'est-ce qu’il y a une carte muette', 'est-ce qu’une carte est hors ligne'], 'alertes card': ['quelles lampes ne répondent plus', 'quelles cartes sont hors ligne'],
        'alertes well silent': ['Est-ce que les capteurs répondent ?', 'est-ce que tous les capteurs fonctionnent'], 'alertes any silent': ['Y a-t-il un capteur muet ?', 'est-ce qu’il y a des capteurs en panne', 'est-ce qu’un capteur est débranché'], 'alertes silent': ['quels capteurs sont muets', 'quel capteur ne répond pas'],
        'alertes any cold': ['Est-ce qu’une pièce est trop froide ?', 'y a-t-il une pièce trop froide', 'est-ce qu’il fait trop froid quelque part', 'est-ce qu’il fait trop froid dans la maison'], 'alertes cold': ['quelles pièces sont trop froides'],
        'alertes any hot': ['Est-ce qu’une pièce est trop chaude ?', 'y a-t-il une pièce trop chaude', 'est-ce qu’il fait trop chaud quelque part', 'est-ce qu’il fait trop chaud dans la maison'], 'alertes hot': ['quelles pièces sont trop chaudes'],
        'alertes any humid': ['Est-ce qu’une pièce est trop humide ?', 'y a-t-il des pièces trop humides'], 'alertes humid': ['quelle pièce est trop humide'],
        'alertes any drop': ['Est-ce qu’une fenêtre est ouverte ?', 'y a-t-il une fenêtre ouverte', 'est-ce qu’une fenêtre est restée ouverte', 'est-ce qu’il y a une fenêtre restée ouverte', 'est-ce qu’une fenêtre est couverte', 'est-ce qu’il y a encore une fenêtre ouverte',
            'est-ce que la fenêtre est ouverte', 'les fenêtres sont-elles ouvertes', 'est-ce que j’ai laissé une fenêtre ouverte', 'est-ce que j’ai oublié de fermer une fenêtre', 'dis-moi si une fenêtre est ouverte dans la maison'],
        'alertes drop': ['quelle fenêtre est ouverte', 'quelles fenêtres sont restées ouvertes'], 'alertes well drop': ['Est-ce que les fenêtres sont fermées ?', 'est-ce que toutes les fenêtres sont bien fermées', 'les fenêtres sont-elles fermées', 'est-ce que la fenêtre est fermée'],
    })) for (const phrase of phrases) assert.equal(signaler(phrase), attendu, phrase);
    assert.equal(comprendre('Est-ce que tout va bien', { ...CAPTEURS, ambiances: [{ id: 'zen', name: 'Est-ce que tout va bien' }] }), 'zen', 'le nom d’une ambiance passe avant');
});

test('dire que tout va bien, parler d’un problème ou demander autre chose avec : rien', () => {
    for (const phrase of [
        // Des constats.
        'tout va bien', 'tout va bien à la maison', 'ça va bien', 'ça va', 'il y a une alerte', 'il y a un problème', 'j’ai un problème', 'une alerte', 'alerte', 'les alertes', 'quelque chose ne va pas', 'ça ne va pas', 'tout ne va pas bien', 'si tout va bien', 'il fait trop froid', 'il fait trop chaud', 'il fait trop chaud dans la maison', 'la chambre est trop humide', 'la chambre est trop chaude', 'un capteur est muet', 'une fenêtre est ouverte', 'la fenêtre est fermée', 'les fenêtres sont fermées', 'si une fenêtre est ouverte', 'j’ai laissé une fenêtre ouverte', 'les lampes répondent', 'ce qui ne va pas',
        // Autre chose que cette maison, ou une pièce : la réponse ne parle que de toute la maison.
        'est-ce que tu vas bien', 'comment vas-tu', 'comment ça va', 'est-ce que maman va bien', 'est-ce que ça va', 'est-ce que tout va bien au travail', 'est-ce que tout va bien dans la voiture', 'est-ce que tout va bien dans le salon', 'est-ce qu’il fait trop froid', 'est-ce qu’il fait trop froid dehors', 'est-ce qu’il fait trop chaud', 'est-ce qu’il fait trop chaud dehors', 'est-ce que l’eau est trop chaude', 'est-ce que la fenêtre de la voiture est ouverte', 'est-ce qu’une fenêtre est cassée', 'est-ce que la boutique est ouverte', 'est-ce qu’il fait trop chaud éteins tout', 'est-ce qu’il y a un problème avec la voiture',
        'y a-t-il une lettre', 'y a-t-il un message', 'y a-t-il du lait', 'est-ce qu’il y a une alerte météo', 'quels sont les problèmes de maths', 'est-ce que le train est en panne', 'est-ce que la radio marche',
        // Coupées, ou avec un ordre au bout.
        'est-ce que tout', 'est-ce que tout va', 'y a-t-il', 'y a-t-il une', 'est-ce que tout va bien éteins tout', 'est-ce que tout va bien et éteins le salon', 'y a-t-il une alerte éteins le chevet', 'est-ce que tout va bien demain', 'est-ce qu’une fenêtre', 'est-ce qu’une fenêtre est', 'est-ce qu’une fenêtre est ouverte éteins tout', 'est-ce qu’une fenêtre est ouverte et ouvre la porte', 'éteins tout est-ce que tout va bien', 'est-ce que tout ne va pas bien',
        // Des ordres qui y ressemblent, mal dits.
        'ouvre la fenêtre', 'ferme les fenêtres', 'alerte la maison', 'arrête les alertes', 'coupe l’alerte', 'oublie la carte',
    ]) assert.equal(signaler(phrase), null, phrase);
    assert.match(understand('Tout va bien', CAPTEURS).reason, /est-ce que tout va bien/);
    assert.match(understand('La fenêtre est ouverte', CAPTEURS).reason, /est-ce qu'une fenêtre est ouverte/);
    // Ce qui se demandait déjà ne change pas.
    assert.equal(demander('Est-ce que tout est éteint'), 'lampes off');
    assert.equal(demander('Est-ce que toutes les lampes sont allumées'), 'lampes on');
});

// « robot stuck », « serrure answers » ; null : rien. Un ordre fait échouer le test.
const interroger = (phrase, maison = CAPTEURS) => {
    const ordre = understand(phrase, maison);
    if (ordre.type === 'refused') return null;
    assert.deepEqual([ordre.type, ordre.about], ['question', 'device'], `${phrase} : ${ordre.type} ${ordre.about}`);
    return `${ordre.device} ${ordre.asked}`;
};

test('demander si le robot est bloqué, ou si la serrure répond', () => {
    for (const [attendu, phrases] of Object.entries({
        'robot stuck': ['Est-ce que le robot est bloqué ?', 'est-ce que l’aspirateur est coincé', 'est-ce que le robot aspirateur est encore bloqué', 'est-ce que le robot s’est bloqué', 'le robot est-il bloqué', 'le robot a-t-il bloqué', 'dis-moi si le robot l’est bloqué', 'l’aspirateur est-il coincé quelque part', 'dis-moi si le robot est bloqué', 'peux-tu me dire si l’aspirateur est bloqué, s’il te plaît'],
        'robot answers': ['Est-ce que le robot répond ?', 'est-ce que l’aspirateur répond toujours', 'le robot répond-il'], 'robot silent': ['est-ce que le robot ne répond plus', 'est-ce que l’aspirateur est hors ligne'],
        'robot trouble': ['est-ce que l’aspirateur est en panne', 'y a-t-il un problème avec le robot', 'le robot est-il en panne'], 'robot well': ['est-ce que le robot va bien', 'est-ce que l’aspirateur fonctionne', 'est-ce que tout va bien avec le robot'],
        'serrure answers': ['Est-ce que la serrure répond ?', 'est-ce que la serrure répond bien en ce moment', 'est-ce que le verrou répond', 'est-ce que la série répond', 'la série répond-elle', 'la serrure répond-elle', 'la serrure répond-elle toujours', 'dis-moi si la serrure répond', 'est-ce que la serrure de la porte d’entrée répond'],
        'serrure silent': ['est-ce que la serrure est muette', 'est-ce que la serrure ne répond plus', 'est-ce que la serrure est déconnectée'], 'serrure trouble': ['est-ce que la serrure est en panne', 'est-ce qu’il y a un problème avec la serrure'], 'serrure well': ['est-ce que la serrure marche', 'est-ce que la serrure fonctionne bien'],
    })) for (const phrase of phrases) assert.equal(interroger(phrase), attendu, phrase);
    assert.equal(comprendre('Est-ce que le robot est bloqué', { ...CAPTEURS, ambiances: [{ id: 'panne', name: 'Est-ce que le robot est bloqué' }] }), 'panne', 'le nom d’une ambiance passe avant');
});

test('dire que le robot est bloqué, ou demander autre chose avec : rien', () => {
    for (const phrase of [
        // Des constats.
        'le robot est bloqué', 'l’aspirateur est coincé', 'le robot s’est bloqué', 'le robot répond', 'la serrure répond', 'la serrure ne répond plus', 'la serrure est muette', 'si le robot est bloqué', 'que le robot est bloqué', 'il est bloqué', 'le robot bloqué', 'il y a un problème avec le robot',
        // Autre chose, ou ce que la serrure et le robot ne disent pas.
        'est-ce que la voiture est bloquée', 'est-ce que la porte est bloquée', 'est-ce que la serrure est bloquée', 'est-ce que maman répond', 'est-ce que la série marche', 'est-ce que la série est en panne', 'la série répond', 'est-ce que le téléphone répond', 'est-ce que l’aspirateur marche', 'est-ce que l’aspirateur est cassé', 'est-ce que le robot de cuisine est bloqué', 'est-ce que la serrure du garage répond',
        'est-ce que le robot est bloqué dans le salon', 'est-ce que le robot n’est pas bloqué', 'est-ce que le robot sera bloqué demain', 'pourquoi le robot est bloqué',
        // Coupées, ou avec un ordre au bout.
        'est-ce que le robot', 'est-ce que le robot est', 'est-ce que la serrure', 'est-ce que le robot est bloqué arrête le robot', 'est-ce que le robot est bloqué et éteins tout', 'est-ce que la serrure répond ouvre la porte', 'est-ce que la serrure répond et verrouille la porte',
        // Des ordres qui y ressemblent.
        'débloque le robot', 'bloque le robot', 'débloque la serrure', 'bloque la serrure', 'réponds',
    ]) assert.equal(interroger(phrase), null, phrase);
    assert.match(understand('Le robot est bloqué', CAPTEURS).reason, /est-ce que le robot est bloqué/);
    assert.match(understand('La serrure ne répond plus', CAPTEURS).reason, /est-ce que la serrure répond/);
    // Ce qui se demandait ou se commandait déjà ne change pas.
    assert.equal(understand('Est-ce que la serrure est verrouillée', CAPTEURS).about, 'door');
    assert.equal(understand('Verrouille la serrure', CAPTEURS).action, 'lock');
    assert.equal(faire('arrête le robot'), 'stop');
    assert.equal(understand('Est-ce que tu peux arrêter le robot ?', CAPTEURS).action, 'stop');
});

test('ce qui ressemble à une question, sans en être une d’ici, ne fait rien', () => {
    for (const phrase of [
        // Des constats : ni une question, ni surtout un ordre.
        'la porte est fermée', 'la porte est verrouillée', 'la porte est déverrouillée', 'la porte fermée', 'porte fermée', 'j’ai fermé la porte', 'j’ai verrouillé la porte', 'et fermez la porte', 'que la porte est verrouillée', 'est-ce que la porte verrouillée',
        'le chevet est allumé', 'le chevet allumé', 'que le chevet est allumé', 'la lampe de chevet est éteinte', 'la bande éteinte', 'la bande était', 'le chevet et la bande étaient', 'la lampe de chevet était', 'les lumières étaient', 'tout était', 'les lumières sont allumées', 'les lumières sont éteintes', 'tout est éteint', 'tout est allumé', 'j’ai éteint le chevet', 'j’éteins le chevet', 'il a éteint le chevet', 'j’ai tout éteint',
        'ce qui est allumé', 'si la porte est fermée', 'si le chevet est allumé', 'il reste dix minutes', 'la minuterie du salon', 'il y a de la lumière',
        // Autre chose que cette maison.
        'est-ce que la télé est allumée', 'est-ce que le four est éteint', 'est-ce que la cuisine est allumée', 'est-ce que le ballon est allumé', 'qu’est-ce qui est allumé dans la cuisine', 'est-ce que le chevet est cassé', 'est-ce que le chevet est rouge',
        'est-ce que la porte du garage est fermée', 'est-ce que la fenêtre du garage est ouverte', 'est-ce que le garage est fermé', 'est-ce que la banque est ouverte', 'est-ce que la chambre est fermée', 'quelle porte est ouverte',
        'combien de temps il reste avant le film', 'combien de temps il reste à vivre', 'combien de temps reste-t-il avant mon réveil', 'combien de temps dure le film', 'combien il reste de lait', 'dans combien de temps le train part', 'dans combien de temps le four s’éteint', 'où en est le film', 'quand est-ce qu’on mange',
        // Demain, un refus, deux choses à la fois.
        'est-ce que le chevet sera allumé demain', 'est-ce que le chevet n’est pas allumé', 'est-ce que le chevet est allumé et éteins le salon', 'est-ce que la porte est fermée et éteins tout', 'qu’est-ce qui est allumé éteins tout', 'est-ce que le chevet est', 'est-ce que la bande était', 'est-ce que tout était', 'est-ce que le salon allumé', 'est-ce que la porte est', 'est-ce que', 'est-ce que le est allumé',
    ]) assert.equal(demander(phrase), null, phrase);
    // Demander un ordre poliment en reste un.
    assert.deepEqual(comprendre('Est-ce que tu peux allumer le chevet ?', CAPTEURS), allumer('chevet'));
    assert.equal(understand('Est-ce que tu peux verrouiller la porte ?', CAPTEURS).action, 'lock');
    const maison = { ...CAPTEURS, ambiances: [{ id: 'fete', name: 'Quand est-ce qu’on mange' }] };
    assert.equal(comprendre('Quand est-ce qu’on mange', maison), 'fete', 'le nom d’une ambiance passe avant');
});

test('une question mal entendue ne devient jamais un ordre à la seconde écoute', async () => {
    await apprendre(lea, LEA);
    await serrure.unlock();
    for (const [phrase, ensuite] of [
        ['Est-ce que le chevet est à l’humeur', 'Allume le chevet'], ['La lampe de chevet est-elle à l’hume', 'Allume la lampe de chevet'], ['Est-ce que la porte est vers où il est', 'Verrouille la porte'],
        ['Qu’est-ce qui est à l’humeur', 'Allume tout'], ['Est-ce que tout va bientôt', 'Éteins tout'], ['Et a-t-il une lampe alerte', 'Allume la lampe de chevet'], ['Tout va bien', 'Allume tout'],
        ['Est-ce que le robot est bloc', 'Lance le robot'], ['Est-ce que la serrure est pont', 'Verrouille la serrure'], ['La serrure répond-elle à l’humeur', 'Verrouille la serrure'], ['Le robot est bloqué', 'Lance le robot'],
        ['Combien de temps reste la mine', 'Éteins tout dans le salon dans dix minutes'],
    ]) {
        reentendu = ensuite;
        assert.equal((await dire(phrase)).status, 422, phrase);
    }
    assert.deepEqual([await allumees(), (await serrure.read()).isLocked, Minuterie.findAll()], [[], false, []]);
    assert.equal(robot.read().status, 'docked');
    reentendu = 'Est-ce que le robot est bloqué';
    assert.match((await dire('Est-ce que le robot est bloc')).done, /^Non, le robot aspirateur n'est pas bloqué\./);
    reentendu = 'Est-ce que le chevet est allumé';
    assert.equal((await dire('Est-ce que le chevet est à l’humeur')).done, 'Non, éteint : Lampe de chevet.');
    // « Éteins tout », mal entendu, n'est pas une question.
    reentendu = 'Éteins tout';
    assert.match((await dire('Est-il tout')).done, /^Éteint/);
});

// Ce que demande une phrase : « 07:00 demain chevet », « annule demain », « arrête » ; null : rien. Un autre ordre fait échouer le test.
const JOURS = { tomorrow: 'demain', after: 'après-demain', 1: 'lundi', 2: 'mardi', 3: 'mercredi', 4: 'jeudi', 5: 'vendredi', 6: 'samedi', 7: 'dimanche' };
const reveiller = (phrase, maison = CAPTEURS) => {
    const ordre = understand(phrase, maison);
    if (ordre.type === 'refused') return null;
    assert.equal(ordre.type, 'alarm', `${phrase} : ${ordre.type}`);
    if (ordre.action === 'stop') return 'arrête';
    if (ordre.action === 'cancel') return `annule ${JOURS[ordre.day] ?? 'le prochain'}`;
    const heure = [Math.floor(ordre.minute / 60), ordre.minute % 60].map((n) => String(n).padStart(2, '0')).join(':');
    return [heure, JOURS[ordre.day], ordre.targets?.map(({ lamp, room }) => room ?? lamp.id).join('+')].filter(Boolean).join(' ');
};

test('régler un réveil à la voix : l’heure, le jour, la lampe', () => {
    for (const [phrase, attendu] of [
        ['Réveille-moi à 7 heures.', '07:00'], ['Réveille-moi à sept heures', '07:00'], ['Réveille-moi à cette heures', '07:00'], ['Éveille-moi le dit à neuf heures', '09:00 lundi'], ['Veille-moi à six heures', '06:00'], ['Réveille-moi la six heures', '06:00'], ['Réveille-moire à sept heures', '07:00'], ['réveil moi à sept heures', '07:00'], ['réveillez-moi à sept heures, s’il vous plaît', '07:00'], ['Réveille-nous à huit heures', '08:00'],
        ['Peux-tu me réveiller à sept heures ?', '07:00'], ['est-ce que tu peux me réveiller à sept heures', '07:00'], ['je voudrais que tu me réveilles à sept heures', '07:00'],
        ['Mets le réveil à six heures', '06:00'], ['règle mon réveil sur six heures', '06:00'], ['mets un réveil pour six heures demain', '06:00 demain'], ['mets le réveil de demain à six heures', '06:00 demain'],
        ['Régler une alarme pour six heures du matin', '06:00'], ['mets une alarme demain à huit heures', '08:00 demain'], ['je voudrais un réveil à sept heures demain matin', '07:00 demain'], ['programmer un réveil pour dix heures du matin', '10:00'], ['Réveille mois demain matin à dix heures', '10:00 demain'],
        ['réveille-moi à 7h30', '07:30'], ['réveille-moi à sept heures trente', '07:30'], ['réveille-moi à sept heures et demie', '07:30'], ['réveille-moi à sept heures et quart', '07:15'], ['réveille-moi à sept heures moins le quart', '06:45'],
        ['réveille-moi à sept heures moins dix', '06:50'], ['réveille-moi à six heures quarante-cinq', '06:45'], ['réveille-moi à six trente', '06:30'], ['réveille-moi à une heure', '01:00'], ['réveille-moi à vingt et une heures', '21:00'],
        ['réveille-moi à midi', '12:00'], ['réveille-moi à minuit et demi', '00:30'], ['réveille-moi à neuf heures du matin', '09:00'], ['réveille-moi à neuf heures du soir', '21:00'], ['réveille-moi à trois heures de l’après-midi', '15:00'],
        ['Réveille-moi demain à sept heures', '07:00 demain'], ['réveille-moi demain matin à sept heures', '07:00 demain'], ['réveille-moi à sept heures demain matin', '07:00 demain'], ['réveille-moi après-demain à sept heures', '07:00 après-demain'],
        ['réveille-moi lundi à sept heures', '07:00 lundi'], ['réveille-moi à sept heures dimanche', '07:00 dimanche'],
        ['réveille-moi à sept heures avec la lampe de chevet', '07:00 chevet'], ['réveille-moi demain à sept heures avec la bande', '07:00 demain bande'], ['réveille-moi à sept heures dans la chambre', '07:00 Chambre'],
    ]) assert.equal(reveiller(phrase), attendu, phrase);
});

test('couper un réveil à la voix : un jour, le prochain, ou celui qui monte', () => {
    for (const [phrase, attendu] of [
        ['Pas de réveil demain.', 'annule demain'], ['pas de réveil demain matin s’il te plaît', 'annule demain'], ['pas de réveil samedi', 'annule samedi'], ['pas de réveil pour lundi', 'annule lundi'], ['pas de réveil après-demain', 'annule après-demain'],
        ['Ne me réveille pas demain', 'annule demain'], ['Pas du réveil demain', 'annule demain'], ['Annule leur réveil de demain', 'annule demain'], ['À nul de réveil de demain', 'annule demain'], ['Arrête lui réveille', 'arrête'], ['me réveille pas dimanche', 'annule dimanche'],
        ['Annule le réveil', 'annule le prochain'], ['coupe mon réveil', 'annule le prochain'], ['peux-tu désactiver le réveil', 'annule le prochain'], ['annule le réveil de demain', 'annule demain'], ['annule les réveils de demain', 'annule demain'], ['supprime le réveil de lundi', 'annule lundi'], ['annuler l’alarme pour demain', 'annule demain'],
        ['Arrête le réveil', 'arrête'], ['éteins le réveil', 'arrête'], ['stop le réveil', 'arrête'], ['arrête le réveil de demain', 'annule demain'],
    ]) assert.equal(reveiller(phrase), attendu, phrase);
});

test('un réveil dont on parle, une heure ou un jour pas sûrs : rien n’est réglé ni coupé', () => {
    for (const phrase of [
        // Des constats, des souvenirs, quelqu'un d'autre.
        'je me réveille à sept heures', 'je me suis réveillé à sept heures', 'il m’a réveillé à sept heures', 'je dois me réveiller à sept heures', 'me réveiller à sept heures', 'tu me réveilles à sept heures', 'réveille-la à sept heures', 'réveille maman à sept heures',
        'le réveil est à sept heures', 'mon réveil sonne à sept heures', 'mais le réveil est à sept heures', 'réveil à sept heures', 'j’ai mis le réveil à sept heures', 'j’ai réglé le réveil à sept heures', 'réglé le réveil à sept heures', 'annulé le réveil', 'j’ai annulé le réveil',
        'il n’y a pas de réveil demain', 'je n’ai pas de réveil demain', 'demain pas de réveil', 'le réveil n’a pas sonné', 'le réveil',
        // Une heure absente, coupée ou impossible.
        'réveille-moi', 'réveille-moi demain', 'réveille-moi à', 'réveille-moi à sept', 'réveille-moi à guitare', 'réveille-moi à sept heures et', 'réveille-moi à vingt-cinq heures', 'réveille-moi à sept heures soixante', 'réveille-moi à quinze heures du matin', 'réveille-moi demain matin à quinze heures',
        'réveille-moi vers sept heures', 'réveille-moi avant sept heures', 'réveille-moi dans dix minutes', 'réveille-moi quand il fait jour', 'réveille-moi tôt', 'réveille-moi à sept heures ou huit heures', 'réveille-moi à sept heures et à huit heures', 'réveille-moi à sept heures sauf demain',
        // Plusieurs jours : la page Règles.
        'réveille-moi tous les jours à sept heures', 'réveille-moi à sept heures en semaine', 'réveille-moi le lundi à sept heures', 'réveille-moi à sept heures chaque matin', 'réveille-moi demain à sept heures lundi', 'pas de réveil ce week-end', 'pas de réveil cette semaine',
        // Une lampe ou une pièce inconnue, ou toutes.
        'réveille-moi à sept heures avec la radio', 'réveille-moi à sept heures dans la cuisine', 'réveille-moi à sept heures avec toutes les lumières', 'réveille-moi à sept heures et éteins tout',
        // Couper : quel jour ?
        'pas de réveil', 'ne me réveille pas', 'ne me réveille pas à sept heures', 'pas de réveil demain à sept heures', 'pas de réveil sauf demain', 'annule les réveils', 'n’annule pas le réveil', 'n’arrête pas le réveil', 'annule le réveil et allume tout', 'coupe', 'annule l’alarme', 'arrête l’alarme', 'mets l’alarme', 'je veux un réveil', 'pas de révision demain', 'pas de pain demain', 'annule le rendez-vous de demain',
    ]) assert.equal(reveiller(phrase), null, phrase);
    assert.match(understand('réveille-moi tous les jours à sept heures', CAPTEURS).reason, /page Règles/);
    assert.match(understand('réveille-moi à guitare', CAPTEURS).reason, /l’heure/);
    // Les noms de la maison passent d'abord.
    assert.equal(comprendre('Réveille-moi à sept heures', { ...CAPTEURS, ambiances: [{ id: 'aube', name: 'Réveille-moi à sept heures' }] }), 'aube');
    const lampes = [...CAPTEURS.lamps, lampe('aube', 'Réveil')];
    assert.deepEqual(comprendre('Éteins le réveil', { ...CAPTEURS, lamps: lampes }), eteindre('aube'));
});

test('un réveil mal entendu ne devient rien d’autre à la seconde écoute, et un « pas de réveil » jamais un réveil', async () => {
    await apprendre(lea, LEA);
    for (const [phrase, ensuite] of [
        ['Réveille-moi à guitare', 'Allume le salon'], ['Réveille-moi à guitare', 'Éteins le salon dans sept heures'], ['Pas de réveil de main', 'Réveille-moi demain à sept heures'], ['Pas de réveil de main', 'Allume tout'],
        ['Est-ce que le réveil est à guitare', 'Réveille-moi à sept heures'],
    ]) {
        reentendu = ensuite;
        assert.equal((await dire(phrase)).status, 422, phrase);
    }
    assert.deepEqual([await allumees(), Reveil.findAll(), Minuterie.findAll()], [[], [], []]);
    // Demander l'heure, mal entendu, ne règle, ne coupe ni n'arrête rien ; bien entendu ensuite, la réponse.
    for (const phrase of ['À quelle heure est mon réveil mal', 'Ai-je un réveil de main', 'Est-ce que j’ai rêvé demain', 'Quelle heure est mon rive']) {
        for (reentendu of ['Arrête le réveil', 'Annule le réveil', 'Réveille-moi à sept heures', 'Bonne nuit', 'Éteins tout']) assert.equal((await dire(phrase)).status, 422, `${phrase}, ${reentendu}`);
        reentendu = 'À quelle heure est mon réveil';
        assert.equal((await dire(phrase)).done, 'Aucun réveil prévu.');
    }
    reentendu = 'Réveille-moi demain à sept heures avec la bande';
    assert.match((await dire('Réveille-moi à guitare')).done, /^Réveil .* à 7 h : Bande LED\. À confirmer\.$/);
});

// Un mardi d'hiver, 22 h à Paris.
const MARDI_SOIR = '2030-01-15T21:00:00Z';
const alHeure = (t, date) => {
    mock.timers.enable({ apis: ['Date'], now: Date.parse(date) });
    t.after(() => mock.timers.reset());
};
// Une lampe de chevet à intensité réglable, ce que la carte de démo n'a pas.
async function reglerChevet() {
    Object.assign(carte.lamps.find(({ id }) => id === 'chevet'), { brightness: 70 });
    await carte.sync();
}
// Un ordre de réveil, puis « Confirmer » dans la page. Rend la proposition et ce qui est fait.
async function confirmer(phrase) {
    const { done, proposal } = await dire(phrase);
    assert.ok(proposal, `${phrase} : ${done}`);
    const avant = JSON.stringify(Reveil.findAll());
    const res = await fetch(`${url}/api/v1/reveils/confirm`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...jeton(lea) }, body: JSON.stringify(proposal) });
    assert.equal(res.status, 200, phrase);
    return { done, fait: (await res.json()).done, avant };
}
const prevus = () => Reveil.findAll().map(({ lamp, time, date, skipped }) => [lamp.id, time, date, skipped]);
const HABITUEL = { lamp: { card: 'demo', id: 'bande' }, brightness: 40, minutes: 20, time: '06:45', days: [1, 2, 3, 4, 5] };

test('« réveille-moi à 7 heures » : rien avant de confirmer, puis une seule fois, à la place du réveil habituel de ce jour-là', async (t) => {
    alHeure(t, MARDI_SOIR);
    await apprendre(lea, LEA);
    await reglerChevet();
    assert.equal((await dire('Réveille-moi à sept heures', INCONNU)).status, 403);
    // Deux lampes à intensité réglable, dont une seule dans une chambre.
    assert.deepEqual(await dire('Réveille-moi à sept heures'), {
        status: 202, text: 'Réveille-moi à sept heures', person: 'Léa', done: 'Réveil demain, mercredi 16 janvier, à 7 h : Lampe de chevet. À confirmer.',
        proposal: { action: 'set', lamp: { card: 'demo', id: 'chevet' }, date: '2030-01-16', time: '07:00' }, missed: [], isDoorLocked: null, needsPhone: false,
    });
    assert.deepEqual(prevus(), []);
    assert.equal((await confirmer('Réveille-moi à sept heures')).fait, 'Réveil réglé pour demain, mercredi 16 janvier, à 7 h : Lampe de chevet.');
    assert.deepEqual(prevus(), [['chevet', '07:00', '2030-01-16', []]]);
    const encore = await dire('Réveille-moi à sept heures');
    assert.deepEqual([encore.proposal, encore.done], [undefined, 'Réveil déjà réglé pour demain, mercredi 16 janvier, à 7 h : Lampe de chevet.']);
    assert.equal((await confirmer('Réveille-moi à sept heures et demie')).done, 'Réveil demain, mercredi 16 janvier, à 7 h 30 : Lampe de chevet. À la place de 7 h. À confirmer.');
    assert.deepEqual(prevus(), [['chevet', '07:30', '2030-01-16', []]]);

    await Reveil.clear();
    const { id } = await Reveil.create(HABITUEL);
    assert.equal((await dire('Réveille-moi à sept heures')).done, 'Réveil demain, mercredi 16 janvier, à 7 h : Bande LED. À la place de 6 h 45. À confirmer.');
    assert.deepEqual(prevus(), [['bande', '06:45', null, []]], 'pas confirmé : l’habituel reste');
    await confirmer('Réveille-moi à sept heures');
    assert.deepEqual(prevus(), [['bande', '06:45', null, ['2030-01-16']], ['bande', '07:00', '2030-01-16', []]]);
    const [, unique] = Reveil.findAll();
    assert.deepEqual([unique.brightness, unique.minutes, unique.days], [40, 20, [3]], 'réglé comme d’habitude');
    // Finalement, l'heure habituelle : il reprend, et l'autre s'en va.
    assert.match((await confirmer('Réveille-moi demain à six heures quarante-cinq')).done, /À la place de 7 h\. À confirmer\.$/);
    assert.deepEqual(prevus(), [['bande', '06:45', null, []]]);
    assert.equal(Reveil.findAll()[0].id, id);
    // Gardés après un redémarrage.
    await confirmer('Réveille-moi samedi à neuf heures');
    await Reveil.flush();
    await Reveil.load();
    assert.deepEqual(prevus(), [['bande', '06:45', null, []], ['bande', '09:00', '2030-01-19', []]]);
    const { events } = await Journal.read({ id: String(lea._id), isAdmin: true });
    assert.deepEqual(events.filter(({ text }) => /samedi/.test(text)).map(({ text, how, person }) => [text, how, person]), [['Réveil réglé pour samedi 19 janvier à 09:00 : Bande LED', 'À la voix', 'Léa']]);
});

test('le jour d’un réveil : celui qui vient, même passé minuit', async (t) => {
    alHeure(t, MARDI_SOIR);
    await apprendre(lea, LEA);
    for (const [date, phrase, attendu] of [
        [MARDI_SOIR, 'à sept heures', '2030-01-16 07:00'], [MARDI_SOIR, 'à vingt-trois heures', '2030-01-15 23:00'], [MARDI_SOIR, 'demain à sept heures', '2030-01-16 07:00'], [MARDI_SOIR, 'après-demain à sept heures', '2030-01-17 07:00'],
        [MARDI_SOIR, 'mercredi à sept heures', '2030-01-16 07:00'], [MARDI_SOIR, 'mardi à sept heures', '2030-01-22 07:00'], [MARDI_SOIR, 'lundi à sept heures', '2030-01-21 07:00'],
        // 0 h 30 mercredi : « demain », c'est au réveil.
        ['2030-01-15T23:30:00Z', 'demain à sept heures', '2030-01-16 07:00'], ['2030-01-15T23:30:00Z', 'mercredi à sept heures', '2030-01-16 07:00'], ['2030-01-15T23:30:00Z', 'à sept heures', '2030-01-16 07:00'],
        ['2030-01-16T01:00:00Z', 'demain à une heure', '2030-01-17 01:00'], ['2030-01-16T01:00:00Z', 'mercredi à une heure', '2030-01-23 01:00'],
        // Cinq heures : la journée a commencé.
        ['2030-01-16T04:00:00Z', 'demain à sept heures', '2030-01-17 07:00'], ['2030-01-16T06:00:00Z', 'à sept heures', '2030-01-17 07:00'],
        // La sieste : à préciser. Le soir et le matin, non.
        ['2030-01-16T12:15:00Z', 'à deux heures', null], ['2030-01-16T16:00:00Z', 'à sept heures', null], ['2030-01-16T17:30:00Z', 'à sept heures', '2030-01-17 07:00'], ['2030-01-16T12:15:00Z', 'à sept heures', '2030-01-17 07:00'],
        ['2030-01-16T12:15:00Z', 'à quatorze heures', '2030-01-16 14:00'], ['2030-01-16T12:15:00Z', 'à deux heures de l’après-midi', '2030-01-16 14:00'], ['2030-01-16T12:15:00Z', 'à deux heures du matin', '2030-01-17 02:00'], ['2030-01-16T12:15:00Z', 'demain à deux heures', '2030-01-17 02:00'],
        // La nuit du passage à l'heure d'été.
        ['2030-03-30T22:00:00Z', 'demain à sept heures', '2030-03-31 07:00'],
    ]) {
        mock.timers.setTime(Date.parse(date));
        await carte.sync();
        const { status, message, proposal } = await dire(`Réveille-moi ${phrase}`);
        assert.equal(proposal ? `${proposal.date} ${proposal.time}` : null, attendu, `${phrase}, ${date}`);
        assert.equal(status, attendu ? 202 : 422);
        if (!attendu) assert.match(message, /du matin, ou (14|19) h \?/);
    }
});

test('quelle lampe : celle des réveils, celle qui est dite, ou il demande', async (t) => {
    alHeure(t, MARDI_SOIR);
    await apprendre(lea, LEA);
    await reglerChevet();
    const refus = async (phrase) => { const { status, message } = await dire(phrase); return `${status} ${message}`; };
    assert.match(await refus('Réveille-moi à sept heures avec le plafonnier'), /^422 .*intensité réglable, pas : Plafonnier/);
    assert.match((await dire('Réveille-moi à sept heures dans le salon')).done, /Bande LED\. À confirmer\.$/, 'la seule du salon qui le puisse');
    await Reveil.create(HABITUEL);
    await Reveil.create({ ...HABITUEL, lamp: { card: 'demo', id: 'chevet' } });
    assert.match(await refus('Réveille-moi à sept heures'), /^422 .*Quelle lampe : Bande LED, Lampe de chevet \?/);
    assert.match((await confirmer('Réveille-moi à sept heures avec le chevet')).done, /: Lampe de chevet\. À la place de 6 h 45\./);
    assert.deepEqual(prevus()[0], ['bande', '06:45', null, []], 'l’autre lampe garde le sien');
    await Absence.set({ isActive: true, simulates: false, cleans: false });
    mock.timers.tick(60_000);
    assert.match((await dire('Réveille-moi à huit heures avec le chevet')).done, /Sa carte est hors ligne en ce moment\. Le mode absence est activé/);
});

test('« pas de réveil demain » saute ce jour-là seulement ; « annule le réveil », deux fois, n’en saute pas deux', async (t) => {
    alHeure(t, MARDI_SOIR);
    await apprendre(lea, LEA);
    await carte.sync();
    assert.equal((await dire('Annule le réveil')).done, 'Aucun réveil prévu.');
    await Reveil.create(HABITUEL);
    assert.equal((await dire('Pas de réveil demain', INCONNU)).status, 403);
    assert.equal((await dire('Pas de réveil samedi')).done, 'Aucun réveil prévu samedi 19 janvier.');
    const demain = await dire('Pas de réveil demain');
    assert.equal(demain.done, 'Pas de réveil demain, mercredi 16 janvier (6 h 45) ; les autres jours ne changent pas. À confirmer.');
    assert.deepEqual(prevus(), [['bande', '06:45', null, []]], 'pas confirmé : il sonnera');
    assert.equal((await confirmer('Pas de réveil demain')).fait, 'Pas de réveil demain, mercredi 16 janvier.');
    assert.equal((await dire('Annule le réveil')).done, 'Aucun réveil prévu demain, mercredi 16 janvier.');
    assert.deepEqual(prevus(), [['bande', '06:45', null, ['2030-01-16']]]);
    await confirmer('Pas de réveil vendredi');
    await Reveil.flush();
    await Reveil.load();
    assert.deepEqual(prevus(), [['bande', '06:45', null, ['2030-01-16', '2030-01-18']]]);

    await confirmer('Réveille-moi à sept heures');
    assert.match((await confirmer('Annule le réveil')).done, /\(7 h\)/);
    assert.deepEqual(prevus(), [['bande', '06:45', null, ['2030-01-16', '2030-01-18']], ['bande', '07:00', '2030-01-16', ['2030-01-16']]]);
    assert.equal((await dire('Arrête le réveil')).status, 409, 'aucun ne monte');
});

const suspendre = (phrase, maison = CAPTEURS) => {
    const ordre = understand(phrase, maison);
    if (ordre.type === 'refused') return null;
    assert.equal(ordre.type, 'pause', `${phrase} : ${ordre.type}`);
    const pieces = Array.isArray(ordre.rooms) ? ordre.rooms.join('+') : ordre.rooms ?? 'la seule';
    return `${ordre.action === 'set' ? ordre.minutes : 'reprend'} ${pieces}`;
};

test('mettre en pause les règles d’une pièce : la pièce et la durée, dites de bien des façons', () => {
    for (const [phrase, attendu] of [
        ['Pas d’automatismes au salon pendant deux heures.', '120 Salon'], ['pas d’automatisme dans le salon pendant 2h', '120 Salon'], ['pas de règles dans la chambre pendant une heure et demie', '90 Chambre'], ['Pas d’automatismes pendant deux heures au salon', '120 Salon'],
        ['Pendant deux heures, pas d’automatismes au salon', '120 Salon'], ['aucun automatisme au salon pour trente minutes, s’il te plaît', '30 Salon'],
        ['Mets les règles du salon en pause pendant deux heures', '120 Salon'], ['Mais les règles du salon en pause pendant une demi-heure', '30 Salon'], ['mets en pause les règles du salon pendant deux heures', '120 Salon'], ['Peux-tu mettre en pause les automatismes du salon pour une heure ?', '60 Salon'],
        ['Coupe les automatismes du salon pendant deux heures', '120 Salon'], ['arrête les règles de la chambre pendant une heure', '60 Chambre'], ['suspends les règles du salon pendant dix minutes', '10 Salon'], ['désactive les règles automatiques du salon pendant deux heures', '120 Salon'], ['stop les automatismes au salon pendant une heure', '60 Salon'],
        // Tel qu'il s'entend.
        ['Mais les règles du salon en posent pendant deux heures', '120 Salon'], ['Mets en pose les règles de la chambre pendant une heure', '60 Chambre'], ['Mais on pose les règles de la chambre pendant une heure', '60 Chambre'], ['Pâte d’automatisme au salon pendant deux heures', '120 Salon'], ['Peux-tu couper l’automatisme de la chambre pendant quatre heures', '240 Chambre'],
        ['pas d’automatismes au salon et dans la chambre pendant deux heures', '120 Salon+Chambre'], ['coupe les règles de la salle de bains pendant une heure', '60 Salle de bain'], ['coupe les règles de l’entrée pendant une heure', '60 Entrée'], ['pas d’automatismes dans la chambre d’amis pendant une heure', '60 Chambre d’amis'],
    ]) assert.equal(suspendre(phrase), attendu, phrase);
    // Une pièce qui n'a plus ni lampe ni capteur en vue, mais des règles.
    assert.equal(suspendre('coupe les règles du grenier pendant une heure', { ...CAPTEURS, rooms: ['Grenier'] }), '60 Grenier');
    const deux = { lamps: [lampe('a', 'A', { room: 'Bureau et atelier' }), lampe('b', 'B', { room: 'Chambre' })], ambiances: [] };
    assert.equal(suspendre('coupe les règles du bureau et atelier et de la chambre pendant une heure', deux), '60 Bureau et atelier+Chambre');
});

test('reprendre les règles : celles d’une pièce, la seule en pause, ou toutes', () => {
    for (const [phrase, attendu] of [
        ['Reprends les règles du salon.', 'reprend Salon'], ['reprend les règles du salon', 'reprend Salon'], ['reprendre les automatismes dans la chambre', 'reprend Chambre'], ['Peux-tu reprendre les règles du salon ?', 'reprend Salon'], ['relance les automatismes du salon', 'reprend Salon'], ['réactive les règles du salon', 'reprend Salon'],
        ['remets les règles du salon en marche', 'reprend Salon'], ['Annule la pause du salon', 'reprend Salon'], ['annule la pause des règles du salon', 'reprend Salon'], ['Annule la pose du salon', 'reprend Salon'], ['Annu la pose du salon', 'reprend Salon'], ['termine la pause de l’entrée', 'reprend Entrée'], ['reprends les règles du salon et de la chambre', 'reprend Salon+Chambre'],
        ['Reprends les règles', 'reprend la seule'], ['arrête la pause', 'reprend la seule'], ['reprends toutes les règles', 'reprend all'], ['Reprends toutes tes règles', 'reprend all'], ['Ractive les règles du salon', 'reprend Salon'], ['annule toutes les pauses', 'reprend all'],
    ]) assert.equal(suspendre(phrase), attendu, phrase);
});

test('des règles dont on parle, une pièce ou une durée pas sûres : rien n’est mis en pause ni repris', () => {
    for (const phrase of [
        // Des constats, des souvenirs, le contraire.
        'les règles du salon sont en pause pendant deux heures', 'il n’y a pas d’automatismes au salon pendant deux heures', 'je n’ai pas de règles au salon pendant deux heures', 'les règles du salon en pause pendant deux heures', 'j’ai coupé les règles du salon pendant deux heures', 'coupé les règles du salon pendant deux heures',
        'il coupe les règles du salon pendant deux heures', 'je reprends les règles du salon', 'on reprend les règles du salon', 'les règles du salon reprennent', 'n’arrête pas les règles du salon pendant deux heures', 'ne coupe pas les automatismes du salon pendant une heure', 'ne reprends pas les règles du salon', 'n’annule pas la pause du salon', 'ne mets pas les règles du salon en pause pendant une heure',
        'des actives les règles du salon', 'active les règles du salon', 'remets les règles du salon', 'est-ce que les règles du salon sont en pause', 'annulé la pause du salon', 'j’ai annulé la pause',
        // Pas de durée, ou pas sûre.
        'pas d’automatismes au salon', 'coupe les règles du salon', 'mets les règles du salon en pause', 'pas d’automatismes au salon pendant', 'pas d’automatismes au salon pendant la soirée', 'pas d’automatismes au salon pendant une lame', 'pas d’automatismes au salon pendant deux', 'pas d’automatismes au salon pendant une heure ou deux', 'coupe les automatismes du salon pendant huit cent trente minutes', 'coupe les automatismes du salon pendant cent trente minutes', 'on pose les règles du salon pendant une heure',
        'pas d’automatismes au salon jusqu’à vingt-deux heures', 'pas d’automatismes au salon dans deux heures', 'pas d’automatismes au salon à deux heures', 'pas d’automatismes au salon ce soir', 'pas d’automatismes au salon pendant deux heures demain', 'pas d’automatismes au salon pendant deux jours', 'pas d’automatismes au salon pendant une heure et dans la chambre pendant deux heures', 'pas d’automatismes au salon pendant plus de deux heures',
        // Pas de pièce, ou inconnue.
        'pas d’automatismes pendant deux heures', 'coupe les règles pendant deux heures', 'coupe toutes les règles pendant deux heures', 'pas d’automatismes à la cuisine pendant deux heures', 'pas d’automatismes au ballon pendant deux heures', 'pas d’automatismes au salon et à la cuisine pendant deux heures', 'pas d’automatismes au salon sauf la bande pendant deux heures', 'pas d’automatismes partout pendant deux heures',
        'reprends les règles du jeu', 'reprends les règles de la cuisine', 'reprends les règles du salon dans dix minutes', 'reprends les règles du salon pendant dix minutes', 'reprends toutes les règles du salon', 'reprends les règles du salon et éteins tout', 'reprends', 'reprends le salon', 'annule la pause café',
        // Autre chose.
        'pas de bruit au salon pendant deux heures', 'pas de lumière au salon pendant deux heures', 'pas de réglisse au salon pendant deux heures', 'mets le salon en pause pendant deux heures', 'mets la musique du salon en pause pendant deux heures', 'mets le film en pause', 'coupe le son du salon pendant deux heures', 'éteins le salon pendant deux heures', 'une pause de deux heures', 'les règles du salon', 'pause',
    ]) assert.equal(suspendre(phrase), null, phrase);
    const raison = (phrase) => understand(phrase, CAPTEURS).reason;
    assert.match(raison('coupe les règles du salon'), /^Pendant combien de temps/);
    assert.match(raison('pas d’automatismes au salon pendant la soirée'), /^Pendant combien de temps/);
    assert.match(raison('pas d’automatismes pendant deux heures'), /^Dans quelle pièce/);
    assert.match(raison('coupe les règles de la cuisine pendant une heure'), /pas de pièce « de la cuisine »/);
    // « Règles le chevet » reste un réglage mal écrit ; une ambiance garde son nom ; le robot, sa pause.
    assert.equal(understand('règles le chevet', CAPTEURS).isPause, undefined);
    assert.equal(comprendre('Pause des règles', { ...CAPTEURS, ambiances: [{ id: 'jeu', name: 'Pause des règles' }] }), 'jeu');
    assert.equal(faire('mets le robot en pause'), 'stop');
});

test('des règles mal entendues ne deviennent rien d’autre à la seconde écoute, et une pause jamais une reprise', async () => {
    await apprendre(lea, LEA);
    await regler('salon', 'plafond');
    const enPause = () => Pause.findAll().map(({ room, minutesLeft }) => [room, minutesLeft]);
    await pauser('Pas d’automatismes au salon pendant une heure');
    for (const [phrase, ensuite] of [
        ['Coupe les règles du ballon', 'Éteins le salon'], ['Reprends les règles du ballon', 'Allume le salon'], ['Pas d’automatismes au salon pendant une lame', 'Reprends les règles du salon'], ['Pas d’automatismes au ballon', 'Reprends les règles du salon'],
        ['Coupe les règles du salon pendant', 'Annule la pause'], ['Est-ce que les règles du salon', 'Reprends les règles du salon'], ['Éteins le salon dans une lame', 'Reprends les règles du salon'], ['Réveille-moi à guitare', 'Reprends les règles du salon'],
    ]) {
        reentendu = ensuite;
        assert.equal((await dire(phrase)).status, 422, phrase);
    }
    assert.deepEqual([await allumees(), enPause()], [[], [['Salon', 60]]]);
    reentendu = 'Pas d’automatismes au salon pendant deux heures';
    assert.equal((await dire('Pas d’automatismes au salon pendant une lame')).done, 'Règles en pause pendant 2 h : Salon. À confirmer.');
    ecoutes = 0;
    assert.equal((await dire('N’arrête pas les règles du salon pendant une heure')).status, 422);
    assert.equal(ecoutes, 1, 'un « pas » entendu ne se perd pas en réécoutant');
});

// Une règle de la démo : entrer là où est le capteur allume la lampe.
const regler = (capteur, id) => Regle.create({ sensor: { card: 'demo', id: capteur }, lamp: { card: 'demo', id }, offAfterMinutes: 5 });

// Une pause demandée, puis « Confirmer » dans la page.
const confirmerPause = (proposal, entetes = jeton(lea)) =>
    fetch(`${url}/api/v1/regles/pause/confirm`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...entetes }, body: JSON.stringify(proposal) });
async function pauser(phrase) {
    const { done, proposal } = await dire(phrase);
    assert.ok(proposal, `${phrase} : ${done}`);
    const res = await confirmerPause(proposal);
    assert.equal(res.status, 200, phrase);
    return { done, fait: (await res.json()).done };
}

test('mettre en pause puis reprendre à la voix : comme dans la page Règles, et noté au journal', async () => {
    await apprendre(lea, LEA);
    const enPause = () => Pause.findAll().map(({ room, minutesLeft }) => [room, minutesLeft]);
    const sans = await dire('Pas d’automatismes au salon pendant deux heures');
    assert.deepEqual([sans.status, sans.message], [409, 'Aucune règle active : Salon.']);
    assert.equal((await dire('Reprends les règles')).done, 'Aucune règle en pause.');
    await regler('salon', 'plafond');
    await regler('chambre', 'chevet');

    assert.equal((await dire('Pas d’automatismes au salon pendant deux heures', INCONNU)).status, 403);
    assert.deepEqual(enPause(), []);
    assert.deepEqual(await dire('Pas d’automatismes au salon pendant deux heures.'),
        { status: 202, text: 'Pas d’automatismes au salon pendant deux heures.', person: 'Léa', done: 'Règles en pause pendant 2 h : Salon. À confirmer.',
            proposal: { action: 'pause', rooms: ['Salon'], minutes: 120 }, missed: [], isDoorLocked: null, needsPhone: false });
    assert.deepEqual(enPause(), [], 'pas confirmée : les règles tiennent');
    assert.equal((await pauser('Pas d’automatismes au salon pendant deux heures.')).fait, 'Règles en pause pendant 2 h : Salon.');
    assert.deepEqual(enPause(), [['Salon', 120]]);
    await Pause.load();
    assert.deepEqual(enPause(), [['Salon', 120]], 'gardée après un redémarrage');
    assert.equal((await pauser('Coupe les règles du salon pendant une heure et demie')).fait, 'Règles en pause pendant 1 h 30 : Salon.');
    assert.deepEqual(enPause(), [['Salon', 90]], 'la dernière demandée remplace');
    const long = await dire('Coupe les règles du salon pendant vingt-cinq heures');
    assert.deepEqual([long.status, long.message], [422, "25 h : une pause va jusqu'à 24 h."]);
    assert.equal((await dire('Reprends les règles de la chambre')).done, 'Règles pas en pause : Chambre. En pause : Salon.');
    assert.equal((await pauser('Pas d’automatismes dans la chambre et la salle de bain pendant une heure')).done, 'Règles en pause pendant 1 h : Chambre. Aucune règle active : Salle de bain. À confirmer.');

    const laquelle = await dire('Reprends les règles');
    assert.equal(laquelle.status, 409);
    assert.match(laquelle.message, /Plusieurs pièces en pause : Chambre, Salon/);
    assert.equal((await dire('Reprends les règles du salon', INCONNU)).status, 403);
    assert.equal((await dire('Reprends les règles du salon')).done, 'Les règles reprennent : Salon.');
    assert.deepEqual(enPause(), [['Chambre', 60]]);
    assert.equal((await dire('Annule la pause')).done, 'Les règles reprennent : Chambre.');
    await pauser('Pas d’automatismes au salon et dans la chambre pendant une heure');
    assert.equal((await dire('Reprends toutes les règles')).done, 'Les règles reprennent : Chambre, Salon.');
    assert.deepEqual(enPause(), []);
    const { events } = await Journal.read({ id: String(lea._id), isAdmin: true });
    for (const texte of ['Règles en pause pendant 2 h : Salon', 'Pause des règles annulée : Salon']) {
        assert.deepEqual(events.filter(({ text }) => text === texte).map(({ how, person }) => [how, person])[0], ['À la voix', 'Léa'], texte);
    }

    // Ce qui revient du navigateur est relu, et une pièce sans règle n'en met aucune en pause.
    const bonne = { action: 'pause', rooms: ['Salon'], minutes: 60 };
    for (const [corps, statut] of [
        [{}, 400], [{ ...bonne, action: 'set' }, 400], [{ ...bonne, rooms: [] }, 400], [{ ...bonne, rooms: 'Salon' }, 400], [{ ...bonne, rooms: [3] }, 400], [{ ...bonne, minutes: null }, 400],
        [{ ...bonne, minutes: 0 }, 400], [{ ...bonne, minutes: 1441 }, 400], [{ ...bonne, minutes: '60' }, 400], [{ ...bonne, rooms: ['Salon', 'Cave'] }, 409],
    ]) assert.equal((await confirmerPause(corps)).status, statut, JSON.stringify(corps));
    assert.equal((await confirmerPause(bonne, {})).status, 401);
    assert.deepEqual(enPause(), []);
});

test('le prochain réveil : son jour, son heure, sa lampe, et les jours où il n’y en a pas', async (t) => {
    alHeure(t, MARDI_SOIR);
    await apprendre(lea, LEA);
    await carte.sync();
    const demande = async (phrase) => { const { status, done, proposal } = await dire(phrase); assert.deepEqual([status, proposal], [202, undefined], phrase); return done; };
    assert.equal(await demande('À quelle heure est mon réveil ?'), 'Aucun réveil prévu.');
    assert.equal(await demande('Ai-je un réveil demain ?'), 'Non, aucun réveil prévu demain, mercredi 16 janvier.');
    await Reveil.create(HABITUEL);
    assert.equal((await dire('À quelle heure est mon réveil ?', INCONNU)).status, 403, 'une voix inconnue ne sait pas quand la maison se lève');
    assert.equal(await demande('À quelle heure est mon réveil ?'), 'Prochain réveil demain, mercredi 16 janvier, à 6 h 45 : Bande LED.');
    assert.equal(await demande('Est-ce que mon réveil est réglé ?'), 'Oui, prochain réveil demain, mercredi 16 janvier, à 6 h 45 : Bande LED.');
    assert.equal(await demande('Ai-je un réveil demain ?'), 'Oui, réveil demain, mercredi 16 janvier, à 6 h 45 : Bande LED.');
    assert.equal(await demande('À quelle heure est mon réveil vendredi ?'), 'Réveil vendredi 18 janvier, à 6 h 45 : Bande LED.');
    assert.equal(await demande('Ai-je un réveil samedi ?'), 'Non, aucun réveil prévu samedi 19 janvier. Prochain réveil demain, mercredi 16 janvier, à 6 h 45 : Bande LED.');
    assert.match(await demande('Ai-je un réveil aujourd’hui ?'), /^Non, aucun réveil prévu aujourd'hui, mardi 15 janvier\. Prochain/);

    // Coupé demain : le dire, et donner le suivant.
    Reveil.skipDay('2030-01-16', { how: 'À la voix' });
    assert.equal(await demande('À quelle heure est mon réveil demain ?'), 'Aucun réveil prévu demain, mercredi 16 janvier. Coupé ce jour-là : 6 h 45. Prochain réveil jeudi 17 janvier, à 6 h 45 : Bande LED.');
    assert.equal(await demande('À quelle heure est mon réveil ?'), 'Prochain réveil jeudi 17 janvier, à 6 h 45 : Bande LED.');
    await Reveil.setOnce({ lamp: { card: 'demo', id: 'bande' }, moment: '2030-01-16 07:30' }, { how: 'À la voix' });
    assert.equal(await demande('Ai-je un réveil demain ?'), 'Oui, réveil demain, mercredi 16 janvier, à 7 h 30 : Bande LED.');
    await Reveil.create({ ...HABITUEL, time: '08:00' });
    assert.equal(await demande('À quelle heure est mon réveil ?'), 'Prochains réveils demain, mercredi 16 janvier : 7 h 30 (Bande LED), 8 h (Bande LED).');
    assert.equal(await demande('Ai-je un réveil demain ?'), 'Oui, réveils demain, mercredi 16 janvier : 7 h 30 (Bande LED), 8 h (Bande LED).');

    // Une fois par semaine, et les deux prochaines sautées : trois semaines plus tard.
    await Reveil.clear();
    await Reveil.create({ ...HABITUEL, days: [3], skipped: ['2030-01-16', '2030-01-23'] });
    assert.match(await demande('À quelle heure est mon réveil ?'), /^Prochain réveil mercredi 30 janvier, à 6 h 45/);
    await Reveil.replace(Reveil.findAll()[0].id, { ...HABITUEL, isEnabled: false });
    assert.equal(await demande('Ai-je un réveil ?'), 'Non, aucun réveil prévu.');
});

test('demander l’heure du réveil pendant qu’il monte, en absence, ou sa carte débranchée', async (t) => {
    alHeure(t, MARDI_SOIR);
    await apprendre(lea, LEA);
    await Reveil.create(HABITUEL);
    mock.timers.setTime(Date.parse('2030-01-16T05:35:00Z'));
    await carte.sync();
    Reveil.run();
    assert.equal((await dire('À quelle heure est mon réveil ?')).done, 'Prochain réveil aujourd\'hui, mercredi 16 janvier, à 6 h 45 : Bande LED, la lumière monte.');
    // À 5 h 35 UTC, il est 6 h 35 : « demain » est jeudi.
    assert.equal((await dire('Ai-je un réveil demain ?')).done, 'Oui, réveil demain, jeudi 17 janvier, à 6 h 45 : Bande LED.');
    assert.equal(Reveil.findAll()[0].isRising, true, 'demander ne l’arrête pas');
    await Reveil.flush();
    await Reveil.clear();
    await Reveil.create(HABITUEL);
    await Absence.set({ isActive: true, simulates: false, cleans: false });
    mock.timers.tick(60_000);
    assert.equal((await dire('Ai-je un réveil demain ?')).done,
        'Oui, réveil demain, jeudi 17 janvier, à 6 h 45 : Bande LED. Le mode absence est activé : tant qu’il dure, aucun réveil ne se lance. Carte hors ligne en ce moment : Bande LED.');
});

test('le prochain horaire : une ambiance, le robot, le soleil, et ceux qu’on demande', async (t) => {
    alHeure(t, MARDI_SOIR);
    t.mock.property(config, 'POSITION', { latitude: 48.85, longitude: 2.35 });
    await apprendre(lea, LEA);
    await carte.sync();
    const demande = async (phrase) => (await dire(phrase)).done;
    assert.equal(await demande('Quel est le prochain horaire ?'), 'Aucun horaire prévu.');
    const lampes = [{ card: 'demo', id: 'plafond', isActive: false }];
    const { id: nuit } = await Ambiance.create({ name: 'Bonne nuit', lamps: lampes });
    const { id: soir } = await Ambiance.create({ name: 'Soir', lamps: lampes });
    const TOUS = [1, 2, 3, 4, 5, 6, 7];
    await Horaire.create({ ambiance: nuit, time: '23:00', days: TOUS });
    await Horaire.create({ action: 'robot', time: '10:00', days: [6] });
    assert.equal(await demande('Quel est le prochain horaire ?'), "Prochain horaire aujourd'hui, mardi 15 janvier, à 23 h : Bonne nuit.");
    assert.equal(await demande('À quelle heure passe l’aspirateur ?'), 'Prochain horaire samedi 19 janvier, à 10 h : robot aspirateur.');
    assert.equal(await demande('À quelle heure passe l’aspirateur demain ?'), 'Aucun horaire prévu pour le robot aspirateur demain, mercredi 16 janvier. Prochain horaire samedi 19 janvier, à 10 h : robot aspirateur.');
    assert.equal(await demande('À quelle heure se lance soir ?'), 'Aucun horaire prévu pour Soir.');
    await Horaire.create({ ambiance: soir, time: 'sunset+15', days: TOUS });
    assert.match(await demande('Qu’est-ce qui est prévu demain ?'), /^Horaires demain, mercredi 16 janvier : 17 h \d\d \(Soir, 15 min après le coucher du soleil\), 23 h \(Bonne nuit\)\.$/);
    assert.match(await demande('À quelle heure est bonne nuit demain ?'), /^Horaire demain, mercredi 16 janvier, à 23 h : Bonne nuit\.$/);
    // Sauté depuis la page Règles : la voix le sait.
    const [{ id }] = Horaire.findAll();
    await Horaire.setSkipped(id, { day: '2030-01-15', isSkipped: true }, {});
    assert.equal(await demande('À quelle heure est bonne nuit aujourd’hui ?'),
        "Aucun horaire prévu pour Bonne nuit aujourd'hui, mardi 15 janvier. Coupé ce jour-là : 23 h. Prochain horaire demain, mercredi 16 janvier, à 23 h : Bonne nuit.");
    await Horaire.setSkipped(id, { day: '2030-01-15', isSkipped: false }, {});
    // Lancé : le suivant est celui de demain.
    mock.timers.setTime(Date.parse('2030-01-15T22:00:30Z'));
    assert.match(await demande('À quelle heure est bonne nuit ?'), /demain, mercredi 16 janvier, à 23 h/);
    await Absence.set({ isActive: true, simulates: false, cleans: false });
    assert.match(await demande('À quelle heure est bonne nuit ?'), /aucun horaire ne se lance\.$/);
    assert.equal((await dire('Quel est le prochain horaire ?', INCONNU)).status, 403);
    assert.equal(Horaire.findAll().length, 3);
});

test('une ambiance ne se lance que sur un ordre : ni sur une question coupée, ni sur un constat ou un bout de phrase', () => {
    for (const [phrase, attendu] of [
        ['Bonne nuit.', 'nuit'], ['mode soirée film', 'film'], ['l’ambiance bonne nuit', 'nuit'], ['mets-moi soirée film', 'film'], ['lance la soirée film', 'film'], ['passe en mode soirée film', 'film'], ['passe en soirée film', 'film'],
        ['Est-ce que tu peux lancer bonne nuit ?', 'nuit'], ['est-ce que tu peux mettre l’ambiance bonne nuit, s’il te plaît', 'nuit'], ['Peux-tu me mettre soirée film ?', 'film'], ['pourriez-vous lancer bonne nuit', 'nuit'], ['est-ce que tu pourrais lancer bonne nuit', 'nuit'],
        ['je voudrais l’ambiance soirée film', 'film'], ['j’aimerais lancer soirée film', 'film'], ['il faut lancer bonne nuit', 'nuit'], ['bonne nuit, s’il te plaît', 'nuit'], ['bonne nuit, merci', 'nuit'], ['maintenant bonne nuit', 'nuit'], ['lance bonne nuit maintenant', 'nuit'],
        ['active la scène soirée film', 'film'], ['lancez l’ambiance de bonne nuit', 'nuit'], ['et bonne nuit', 'nuit'],
    ]) assert.equal(comprendre(phrase), attendu, phrase);

    // Chaque phrase est dite entière, puis coupée après chaque mot. « Bonne nuit » ou « lance bonne nuit », une fois coupés, sont des ordres entiers.
    for (const ambiance of ['bonne nuit', 'soirée film', 'soirée fine']) {
        for (const phrase of [
            `est-ce que ${ambiance} est prévu`, `est-ce que ${ambiance} est lancé`, `est-ce que l’ambiance ${ambiance} est active`, `est-ce que tu as mis ${ambiance}`, `est-ce que c’est ${ambiance}`, `qu’est-ce que ${ambiance} allume`, `qu’est-ce que fait l’ambiance ${ambiance}`,
            `${ambiance} est lancé`, `${ambiance} est-il lancé`, `l’ambiance ${ambiance} est lancée`, `la ${ambiance} est ratée`, `ma ${ambiance} est ratée`, `j’ai lancé ${ambiance}`, `je lance ${ambiance} tous les soirs`, `tu mets ${ambiance} tous les soirs`,
            `${ambiance} à toi`, `${ambiance} et à demain`, `je te donne une ${ambiance}`, `je veux que ${ambiance} soit prévu`, `pour ${ambiance} il faut éteindre`, `dans ${ambiance} il y a le chevet`,
            `lance ${ambiance} dans dix minutes`, `mets ${ambiance} à dix heures`, `mets ${ambiance} et éteins le chevet`,
        ]) {
            const mots = phrase.split(' ');
            for (let fin = 1; fin <= mots.length; fin++) {
                const bout = mots.slice(0, fin).join(' ');
                if (!new RegExp(`^(?:(?:lance|mets|l’ambiance) )?${ambiance}$`).test(bout)) assert.equal(comprendre(bout), null, bout);
            }
        }
    }
    const question = understand('est-ce que bonne nuit est', MAISON);
    assert.deepEqual([question.isAsked, question.reason], [true, 'Pour lancer cette ambiance, dites « lance l’ambiance Bonne nuit ».']);
    // Une ambiance qui porte le nom d'autre chose ne cache pas la question.
    assert.equal(understand('est-ce que mon réveil est mis', { ...MAISON, ambiances: [{ id: 'reveil', name: 'Réveil' }] }).about, 'alarms');
});

test('une lampe : ni un constat sur sa couleur ou son intensité, ni une phrase coupée ne la règlent', () => {
    for (const phrase of [
        'le chevet est bleu', 'le chevet bleu', 'le chevet les bleus', 'la bande est en rouge', 'la bande est à vingt pour cent', 'la lumière est au maximum', 'les lampes sont en vert', 'tout est en bleu', 'la bande et le chevet sont en bleu',
        'allume le chevet est', 'allume le chevet est-ce que', 'éteins tout est-ce', 'éteins la bande il',
    ]) assert.equal(comprendre(phrase), null, phrase);
    for (const phrase of ['la bande en bleu', 'mets la bande est bleue', 'la bande couleur bleue']) assert.deepEqual(comprendre(phrase), { bande: { ...ON, color: '#0000ff' } }, phrase);
});

test('une question coupée qui nomme une ambiance ne lance rien, même si la seconde écoute n’entend que son nom', async () => {
    await apprendre(lea, LEA);
    await carte.sync();
    await Ambiance.create({ name: 'Bonne nuit', lamps: [{ card: 'demo', id: 'plafond', isActive: true }] });
    for (const phrase of ['Est-ce que bonne nuit est', 'Qu’est-ce que bonne nuit', 'Bonne nuit et à', 'J’ai lancé bonne nuit', 'Lance bonne nuit dans']) {
        reentendu = 'Bonne nuit';
        assert.equal((await dire(phrase)).status, 422, phrase);
    }
    assert.deepEqual(await allumees(), []);
});

// « saute nuit today evening », « rétablit robot tomorrow » ; null : rien. Un autre ordre fait échouer le test.
const sauter = (phrase, maison = MAISON) => {
    const ordre = understand(phrase, maison);
    if (ordre.type === 'refused') return null;
    assert.equal(ordre.type, 'skip', `${phrase} : ${ordre.type}`);
    return [ordre.action === 'skip' ? 'saute' : 'rétablit', ordre.what?.id ?? ordre.what?.action ?? 'tout', ordre.day ?? 'prochain', ordre.part].filter(Boolean).join(' ');
};

test('sauter un horaire une seule fois, ou le rétablir : ce qui se lance et son jour', () => {
    for (const [phrase, attendu] of [
        ['Pas de Bonne nuit ce soir.', 'saute nuit today evening'], ['Pas d’aspirateur demain', 'saute robot tomorrow'], ['pas de ménage lundi', 'saute robot 1'], ['Ce soir, pas de bonne nuit', 'saute nuit today evening'], ['Demain, pas d’aspirateur, s’il te plaît', 'saute robot tomorrow'],
        ['Ne lance pas bonne nuit ce soir', 'saute nuit today evening'], ['ne passe pas l’aspirateur demain matin', 'saute robot tomorrow morning'], ['ne lance pas l’ambiance soirée film samedi soir', 'saute film 6 evening'], ['pas d’aspirateur aujourd’hui', 'saute robot today'], ['pas d’aspirateur cet après-midi', 'saute robot today afternoon'],
        ['Saute bonne nuit ce soir', 'saute nuit today evening'], ['Sauté l’aspirateur demain', 'saute robot tomorrow'], ['Peux-tu annuler l’aspirateur de demain ?', 'saute robot tomorrow'], ['annule l’horaire de bonne nuit pour après-demain', 'saute nuit after'], ['supprime l’horaire de l’aspirateur de mercredi', 'saute robot 3'], ['coupe l’aspirateur demain', 'saute robot tomorrow'],
        ['Saute le prochain horaire', 'saute tout prochain'], ['pas d’horaire demain', 'saute tout tomorrow'], ['saute tous les horaires de demain', 'saute tout tomorrow'],
        ['Rétablis bonne nuit ce soir', 'rétablit nuit today evening'], ['rétablir l’aspirateur demain', 'rétablit robot tomorrow'], ['Remets l’aspirateur samedi', 'rétablit robot 6'], ['rétablis les horaires de demain', 'rétablit tout tomorrow'], ['rétablis l’horaire', 'rétablit tout prochain'],
        // Tel qu'il s'entend.
        ['Pas d’aspirateur de main', 'saute robot tomorrow'], ['Fas de soirée film demain', 'saute film tomorrow'], ['Pas de ménage le dit', 'saute robot 1'], ['Sauf d’aspirateur demain', 'saute robot tomorrow'], ['Ne danse pas bonne nuit ce soir', 'saute nuit today evening'],
        ['L’établit l’aspirateur de main', 'rétablit robot tomorrow'], ['Premier bonne nuit ce soir', 'rétablit nuit today evening'], ['Promet l’aspirator demain', 'rétablit robot tomorrow'],
    ]) assert.equal(sauter(phrase), attendu, phrase);
    // Une ambiance du même nom que le robot passe avant.
    assert.equal(sauter('pas de ménage demain', { ...MAISON, ambiances: [{ id: 'menage', name: 'Ménage' }] }), 'saute menage tomorrow');
});

test('un horaire dont on parle, sans jour ou sans nom sûrs : rien n’est sauté, et surtout rien n’est lancé', () => {
    for (const phrase of [
        // Des constats, des souhaits, le contraire.
        'je n’ai pas d’aspirateur demain', 'il n’y a pas de bonne nuit ce soir', 'ne saute pas bonne nuit ce soir', 'n’annule pas l’aspirateur demain', 'annule pas l’aspirateur demain', 'ne rétablis pas l’aspirateur demain', 'j’ai annulé l’aspirateur de demain', 'annulé l’aspirateur de demain', 'on saute bonne nuit ce soir', 'je n’ai pas passé l’aspirateur ce matin',
        'bonne nuit à demain', 'bonne nuit et à ce soir', 'bonne nuit ce soir', 'mets bonne nuit ce soir', 'lance l’aspirateur demain', 'désactive l’aspirateur demain', 'est-ce que pas d’aspirateur demain',
        // Sans jour, ou plus d'un.
        'pas de bonne nuit', 'pas d’aspirateur', 'saute bonne nuit', 'remets bonne nuit', 'rétablis l’aspirateur', 'ne lance pas l’aspirateur', 'pas d’horaire', 'saute les horaires', 'pas d’aspirateur le lundi', 'pas de bonne nuit le lundi', 'pas de bonne nuit tous les soirs', 'pas d’aspirateur ce week-end', 'pas d’aspirateur demain ni lundi', 'demain pas d’aspirateur lundi', 'pas de bonne nuit ce soir et demain',
        // Avec autre chose au bout, ou une condition.
        'pas de bonne nuit ce soir sauf la bande', 'pas d’aspirateur demain si je suis là', 'pas d’aspirateur demain et éteins tout', 'pas d’aspirateur demain à dix heures',
        // Rien de la maison.
        'pas de pain demain', 'pas de film ce soir', 'pas de lumière ce soir', 'annule le rendez-vous de demain', 'saute le repas de ce soir', 'remets la table demain', 'coupe le salon demain', 'éteins tout sauf la bande',
        // Coupés : le contraire d'un lancement, ou un souhait.
        'de bonne nuit', 'passe une bonne nuit', 'il passe une bonne nuit',
    ]) assert.equal(sauter(phrase), null, phrase);
    const raison = (phrase) => understand(phrase, MAISON).reason;
    for (const phrase of ['pas de bonne nuit', 'saute bonne nuit', 'remets bonne nuit', 'rétablis les horaires']) assert.match(raison(phrase), /^Quel jour \?/, phrase);
    assert.match(raison('pas de bonne nuit le lundi'), /page Règles/);
    assert.match(raison('pas de pain demain'), /« pain » entendu/);
    // Ce qui se disait déjà n'a pas changé.
    for (const phrase of ['mets l’ambiance bonne nuit', 'mais l’ambiance bonne nuit', 'mets bonne nuit', 'passe bonne nuit', 'une bonne nuit']) assert.equal(comprendre(phrase), 'nuit', phrase);
    assert.equal(understand('coupe l’aspirateur', MAISON).type, 'robot');
    assert.deepEqual([understand('pas de réveil demain', MAISON).type, understand('annule la minuterie', MAISON).type], ['alarm', 'timer']);
});

test('un horaire à sauter, mal entendu, ne lance rien à la seconde écoute, et un « pas » ne rétablit rien', async (t) => {
    alHeure(t, MARDI_SOIR);
    await apprendre(lea, LEA);
    await carte.sync();
    const { id: ambiance } = await Ambiance.create({ name: 'Bonne nuit', lamps: [{ card: 'demo', id: 'plafond', isActive: true }] });
    await Horaire.create({ ambiance, time: '23:00', days: [1, 2, 3, 4, 5, 6, 7] });
    for (const [phrase, ensuite] of [
        ['Pas de bonne nuit', 'Bonne nuit'], ['Pas de bonne huile ce soir', 'Bonne nuit'], ['Saute bonne nuit', 'Bonne nuit'], ['Remets bonne nuit', 'Mets bonne nuit'], ['Pas d’aspirateur', 'Passe l’aspirateur'], ['Pas de bonne huile ce soir', 'Rétablis bonne nuit ce soir'],
        ['De bonne nuit', 'Bonne nuit'], ['De bonne nuit', 'Mais bonne nuit'], ['Remets bonne nuit', 'Mais bonne nuit'], ['Saute bonne nuit', 'Mais bonne nuit'], ['Pas de pain ce soir', 'Éteins le salon'], ['Est-ce que le chevet est à l’humeur', 'Pas de bonne nuit ce soir'], ['Coupe les règles du ballon', 'Pas de bonne nuit ce soir'],
    ]) {
        reentendu = ensuite;
        const { status, proposal } = await dire(phrase);
        assert.deepEqual([status, proposal], [422, undefined], `${phrase}, puis ${ensuite}`);
    }
    assert.deepEqual([await allumees(), (await robot.read()).status], [[], 'docked']);
    reentendu = 'Pas de bonne nuit ce soir';
    assert.equal((await dire('Pas de bonne huile ce soir')).proposal.action, 'skip');
    reentendu = 'Pas de réveil demain';
    assert.equal((await dire('Pas de rêve demain')).done, 'Aucun réveil prévu demain, mercredi 16 janvier.');
});

const RETOUR = 'Pour dire que vous rentrez, « je suis de retour » s’entend mieux.';
const LANCER = (nom) => `Pour cette ambiance, « lance l’ambiance ${nom} » s’entend mieux.`;
// Le conseil donné pour redire `phrase`, entendue `ensuite` à la seconde écoute ; null : aucun.
const conseiller = async (phrase, ensuite = phrase, maison = MAISON) => {
    const { order } = await hear({ listen: async (samples, { isSecond = false } = {}) => ({ text: isSecond ? ensuite : phrase, print: LEA }) }, null, maison);
    assert.equal(order.type, 'refused', phrase);
    return order.advice ?? null;
};

test('une phrase à redire : la tournure qui s’entend mieux, pour un retour ou une ambiance', async () => {
    for (const phrase of ['Je s’y rentrais', 'Je s’y entrais', 'Je s’y entré', 'je rentrais', 'Je sais rentrer']) assert.equal(await conseiller(phrase), RETOUR, phrase);
    for (const phrase of ['La nuit', 'Donne-lui s’il te plaît', 'Donne-nous, s’il te plaît', 'Lavande la bonne nuit', 'Peux lui danser bonne nuit']) assert.equal(await conseiller(phrase), LANCER('Bonne nuit'), phrase);
    assert.equal(await conseiller('Le lit', 'La nuit'), LANCER('Bonne nuit'), 'entendu à la seconde écoute seulement');
    assert.equal(await conseiller('Peux lui danser bonne mute', 'Peux-tu dans si bonne nuit'), LANCER('Bonne nuit'), 'un « si » qui n’est qu’un bruit');
    assert.match(await conseiller(''), /^Deux mots seuls se perdent parfois : .*« lance l’ambiance », puis son nom/);
    assert.equal(await conseiller('', undefined, { ...MAISON, ambiances: [] }), null);
    assert.equal(await conseiller('Donne-lui', undefined, { ...MAISON, ambiances: [MAISON.ambiances.find(({ id }) => id === 'film')] }), null, 'pas d’ambiance « Bonne nuit » ici');
    // Le nom est celui de la maison.
    assert.equal(await conseiller('le calme', undefined, { ...MAISON, ambiances: [{ id: 'c', name: 'Grand calme' }] }), LANCER('Grand calme'));
});

test('aucun conseil quand la phrase parle d’autre chose, le dit déjà ainsi, ou porte un « pas », une question ou un temps', async () => {
    for (const phrase of [
        'je suis rentré tard', 'je suis rentré dans le mur', 'elle est rentrée', 'je ne suis pas rentré', 'je cite de repos', 'je parle', 'éteins la radio', 'bonne idée', 'il a fait froid la nuit', 'donne-lui la lampe', 'je vais rentrer', 'le soir il rentrait', 'si je rentrais', 'si bonne nuit',
        'pas de bonne nuit', 'alors de la bonne nuit', 'remets bonne nuit', 'de bonne nuit', 'est-ce que bonne nuit est', 'bonne nuit dans dix minutes', 'bonne nuit demain', 'lance l’ambiance donne nuit la', 'est-ce que je suis rentré',
    ]) assert.equal(await conseiller(phrase), null, phrase);
    assert.equal(await conseiller('La nuit', 'Pas de bonne nuit'), null, 'un « pas » à la seconde écoute');
    assert.equal(await conseiller('La nuit', undefined, { ...MAISON, ambiances: [{ id: 'a', name: 'Bonne nuit' }, { id: 'b', name: 'Douce nuit' }] }), null, 'deux ambiances possibles');
});

test('le conseil arrive sous la raison du refus, pour une voix connue, et rien n’est fait', async () => {
    await apprendre(lea, LEA);
    await Ambiance.create({ name: 'Bonne nuit', lamps: [{ card: 'demo', id: 'plafond', isActive: true }] });
    const { status, message } = await dire('La nuit');
    assert.deepEqual([status, message.split('\n')], [422, ['« La nuit » : Je ne connais pas « nuit ».', LANCER('Bonne nuit')]]);
    assert.equal((await dire('La nuit', INCONNU)).message, 'Voix non reconnue : rien n’a été fait.');
    await Absence.set({ isActive: true }, { how: 'À la main', user: lea._id });
    assert.equal((await dire('Je s’y rentrais')).message.split('\n')[1], RETOUR);
    assert.equal(Absence.isActive(), true);
    assert.deepEqual(await allumees(), []);
});

const confirmerAmbiance = (proposal, entetes = jeton(lea)) =>
    fetch(`${url}/api/v1/ambiances/confirm`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...entetes }, body: JSON.stringify(proposal) });

test('« mais bonne nuit » n’est pas sûr : « mais » ou « une » juste avant le nom, ou un nom à peu près que rien n’annonce', () => {
    const lu = (phrase) => {
        const { type, id, isUnsure = false } = understand(phrase, MAISON);
        return type === 'ambiance' ? [id, isUnsure] : type;
    };
    for (const [phrase, id] of [['Mais bonne nuit.', 'nuit'], ['mais bonne nuit, s’il te plaît', 'nuit'], ['et mais bonne nuit', 'nuit'], ['mais soirée film', 'film'], ['mais soirée fine', 'film']]) {
        assert.deepEqual(lu(phrase), [id, true], phrase);
    }
    // « Passe une bonne nuit » et « bonne nuit et à », tels qu'ils s'entendent parfois ; un nom ressemblant que rien n'annonce.
    for (const [phrase, id] of [['une bonne nuit', 'nuit'], ['bon de nuit', 'nuit'], ['soirée fine', 'film']]) assert.deepEqual(lu(phrase), [id, true], phrase);
    assert.deepEqual(lu('mets soirée fine'), ['film', false]);
    for (const phrase of ['mets bonne nuit', 'bonne nuit', 'bonne nuite', 'mais l’ambiance bonne nuit', 'lance bonne nuit']) assert.deepEqual(lu(phrase), ['nuit', false], phrase);
    for (const phrase of [
        'pas de bonne nuit', 'mais pas de bonne nuit', 'de bonne nuit', 'remets bonne nuit', 'mais bonne nuit à demain', 'mais bonne nuit ce soir', 'mais bonne nuit et', 'mais bonne nuit est lancé', 'est-ce que mais bonne nuit', 'mais bonne nuit dans dix minutes', 'mais bonne nuit pendant dix minutes', 'mais passe une bonne nuit',
    ]) assert.equal(lu(phrase), 'refused', phrase);
});

test('« mets bonne nuit » entendu « mais bonne nuit » : rien avant de confirmer, puis lancée comme à la voix', async () => {
    await apprendre(lea, LEA);
    await carte.sync();
    const { id } = await Ambiance.create({ name: 'Bonne nuit', lamps: [{ card: 'demo', id: 'plafond', isActive: true }, { card: 'grenier', id: 'spot', isActive: true }] });
    // Même si la seconde écoute était sûre d'elle.
    reentendu = 'Mets bonne nuit';
    assert.equal((await dire('Mais bonne nuit', INCONNU)).status, 403);
    const proposal = { action: 'launch', ambiance: id };
    assert.deepEqual(await dire('Mais bonne nuit.'), {
        status: 202, text: 'Mais bonne nuit.', person: 'Léa', missed: [], isDoorLocked: null, needsPhone: false, proposal, done: 'Lancer l’ambiance « Bonne nuit » ? À confirmer.',
    });
    assert.deepEqual(await allumees(), [], 'pas confirmé : rien ne part');
    const lancements = async () => (await Journal.read({ id: String(lea._id), isAdmin: true })).events.filter(({ text }) => /^Ambiance/.test(text)).map(({ text, how, person }) => [text, how, person]);
    assert.deepEqual(await lancements(), []);

    assert.equal((await confirmerAmbiance(proposal, {})).status, 401);
    for (const faux of [{ action: 'skip', ambiance: id }, { action: 'launch' }, { action: 'launch', ambiance: { $ne: null } }]) assert.equal((await confirmerAmbiance(faux)).status, 400);
    assert.deepEqual(await allumees(), []);

    const res = await confirmerAmbiance(proposal);
    const { missed, ...fait } = await res.json();
    assert.deepEqual([res.status, fait, missed.map(({ card }) => card)], [202, { done: 'Ambiance « Bonne nuit » lancée.', isDoorLocked: null }, ['grenier']]);
    assert.deepEqual(await allumees(), ['plafond']);
    assert.deepEqual(await lancements(), [['Ambiance « Bonne nuit » lancée', 'À la voix', 'Léa']]);

    await Ambiance.remove(id);
    assert.equal((await confirmerAmbiance(proposal)).status, 404, 'supprimée entre-temps');
});

// Ce que donne `phrase`, entendue `ensuite` à la seconde écoute : [ambiance, à confirmer], ou le type de l'ordre.
const ecouter = async (phrase, ensuite = phrase, maison = MAISON) => {
    const { order } = await hear({ listen: async (samples, { isSecond = false } = {}) => ({ text: isSecond ? ensuite : phrase, print: LEA }) }, null, maison);
    return order.type === 'ambiance' ? [order.id, order.isUnsure ?? false] : order.type;
};

test('le nom ou le verbe d’une ambiance un peu déformé : elle est proposée, jamais lancée', async () => {
    for (const [phrase, id] of [
        ['Peux-tu danser bonne nuit ?', 'nuit'], ['Feux-tu lancer bonne nuit ?', 'nuit'], ['Peux-tu lances bonne nuit', 'nuit'], ['danse bonne nuit', 'nuit'],
        ['Mais bonne mute', 'nuit'], ['lance bonne mute', 'nuit'], ['Bleu nuit', 'nuit'], ['mets bleu nuit', 'nuit'],
        ['Face en mode soirée film', 'film'], ['Face en mode soirée fine', 'film'], ['Passent en mode soirée film', 'film'], ['Passe un monde soirifisme', 'film'], ['Passe un monde, soit réflé', 'film'],
        ['Est-ce que tu peux mettre l’ambiance sur les films ?', 'film'], ['Est-ce que tu peux mettre l’ambulance soirée film ?', 'film'],
    ]) assert.deepEqual(await ecouter(phrase), [id, true], phrase);
    assert.deepEqual(await ecouter('Passe un nombre', 'Passe un monde soirifisme'), ['film', true], 'à la seconde écoute seulement');
    // Bien entendue à l'une des deux écoutes, elle se lance comme avant.
    assert.deepEqual(await ecouter('Bleu nuit', 'Bonne nuit'), ['nuit', false]);
});

test('rien à proposer : deux mots déformés, un souhait, un « pas », un temps, une autre phrase', async () => {
    const autres = [
        'danse bonne mute', 'je te souhaite une bonne nuit', 'ils passent une bonne nuit', 'face une bonne nuit', 'dis bonne nuit', 'j’ai dit bonne nuit', 'bonne nuit maman', 'bonne nuit à toi', 'elle danse bonne nuit', 'tu danses bien bonne nuit',
        'bonne mute', 'bonne année', 'mais bonne journée', 'mais bonne idée', 'mets bonne humeur', 'soirée foot', 'mets soirée foot', 'cette nuit', 'boîte de nuit', 'le chevet en bleu nuit', 'mets le chevet en bleu nuit', 'allume en bleu nuit',
        'mets un bon film', 'lance le film', 'passe en mode avion', 'est-ce que l’ambiance est bonne', 'est-ce que danser bonne nuit est',
        'ne danse pas bonne nuit', 'pas de bleu nuit', 'peux-tu danser bonne nuit demain', 'mais bonne mute ce soir', 'danse bonne nuit dans dix minutes', 'si bleu nuit', 'remets bonne nuit', 'de bonne nuit',
    ];
    for (const phrase of autres) assert.equal(await ecouter(phrase), 'refused', phrase);
    assert.equal(await ecouter('Bleu nuit', 'pas de bleu nuit'), 'refused', 'un « pas » à la seconde écoute');
    assert.equal(await ecouter('Peux-tu danser bonne nuit', 'Remets bonne nuit'), 'refused');
    const jumelles = { ...MAISON, ambiances: [{ id: 'a', name: 'Bonne nuit' }, { id: 'b', name: 'Bande nuit' }] };
    assert.equal(await ecouter('bleu nuit', undefined, jumelles), 'refused', 'deux ambiances possibles');
    assert.equal(await ecouter('peux-tu danser bonne nuit', undefined, { ...MAISON, ambiances: [] }), 'refused');
});

test('« bonne nuit » dit seul et entendu « donne-lui » ou « m’ennuie » : proposée, jamais lancée', async () => {
    for (const phrase of ['Donne-lui.', 'Donne-nous', 'Donne-nou', 'M’ennuie', 'L’ennui', 'L’ennuie', 'Le nuit', 'Le nuit et', 'De nuit', 'Bleu de nuit', 'Bon unie']) {
        assert.equal(understand(phrase, MAISON).type, 'refused', `${phrase} : jamais un ordre`);
        assert.deepEqual(await ecouter(phrase), ['nuit', true], phrase);
    }
    for (const [phrase, ensuite] of [['Donne-lui', 'De nuit'], ['', 'Le nuit'], ['Donne-lui', '']]) assert.deepEqual(await ecouter(phrase, ensuite), ['nuit', true], `${phrase}, ${ensuite}`);
    assert.deepEqual(await ecouter('L’ennuie', 'Bonne nuit'), ['nuit', false], 'bien entendue une fois, elle se lance comme avant');
});

test('« donne-lui la lampe », « je m’ennuie » : une vraie phrase ne propose pas « Bonne nuit »', async () => {
    for (const phrase of [
        'donne-lui la lampe', 'donne-lui à boire', 'donne-lui des', 'donne-lui ça ce soir', 'il donne lui-même', 'donne-nous la lampe', 'donne', 'donne-moi', 'dis-lui', 'demande-lui', 'c’est lui', 'et lui', 'lui',
        'je m’ennuie', 'je m’ennuie ce soir', 'il m’ennuie', 'tu m’ennuies', 'ça m’ennuie', 'on s’ennuie', 's’ennuie', 't’ennuie', 'il s’ennuie', 'quel ennui', 'l’ennui c’est le bruit', 'm’ennuie pas', 'ennui',
        'la nuit', 'cette nuit', 'minuit', 'une nuit', 'il fait nuit', 'de nuit il fait froid', 'boîte de nuit', 'table de nuit', 'vos nuits', 'pas de nuit', 'de bonne nuit', 'de bonnes nuits', 'bonne idée', 'bonne année', '',
    ]) assert.equal(await ecouter(phrase), 'refused', phrase);
    // Chaque écoute compte : un mot de plus dans une seule suffit.
    for (const [phrase, ensuite] of [['Donne-lui', 'Donne-lui la lampe'], ['Donne-lui la lampe', 'Donne-lui'], ['M’ennuie', 'Je m’ennuie'], ['Donne-lui', 'Ne donne pas'], ['De nuit', 'Pas de bonne nuit']]) {
        assert.equal(await ecouter(phrase, ensuite), 'refused', `${phrase}, ${ensuite}`);
    }
    const sans = (ambiances) => ecouter('Donne-lui', undefined, { ...MAISON, ambiances });
    assert.equal(await sans([{ id: 'film', name: 'Soirée film' }]), 'refused', 'pas d’ambiance « Bonne nuit » ici');
    assert.equal(await sans([{ id: 'a', name: 'Douce nuit' }]), 'refused', 'une autre nuit s’entend autrement');
    assert.equal(await sans([{ id: 'a', name: 'Bonne nuit' }, { id: 'b', name: 'Douce nuit' }]), 'refused', 'deux ambiances possibles');
});

test('« donne-lui » : rien ne part avant de confirmer', async () => {
    await apprendre(lea, LEA);
    await carte.sync();
    const { id } = await Ambiance.create({ name: 'Bonne nuit', lamps: [{ card: 'demo', id: 'plafond', isActive: true }] });
    assert.equal((await dire('Donne-lui', INCONNU)).status, 403);
    assert.equal((await dire('Donne-lui la lampe')).status, 422);
    const { status, text, done, proposal } = await dire('Donne-lui');
    assert.deepEqual([status, text, done, proposal], [202, 'Donne-lui', 'Lancer l’ambiance « Bonne nuit » ? À confirmer.', { action: 'launch', ambiance: id }]);
    assert.deepEqual(await allumees(), [], 'pas confirmé : rien ne part');
    assert.equal((await confirmerAmbiance(proposal)).status, 202);
    assert.deepEqual(await allumees(), ['plafond']);
});

test('« peux-tu danser bonne nuit » : rien ne part avant de confirmer', async () => {
    await apprendre(lea, LEA);
    await carte.sync();
    const { id } = await Ambiance.create({ name: 'Bonne nuit', lamps: [{ card: 'demo', id: 'plafond', isActive: true }] });
    assert.equal((await dire('Peux-tu danser bonne nuit', INCONNU)).status, 403);
    const { status, text, done, proposal } = await dire('Peux-tu danser bonne nuit');
    assert.deepEqual([status, text, done], [202, 'Peux-tu danser bonne nuit', 'Lancer l’ambiance « Bonne nuit » ? À confirmer.']);
    assert.deepEqual(await allumees(), [], 'pas confirmé : rien ne part');
    assert.equal((await confirmerAmbiance(proposal)).status, 202);
    assert.deepEqual(await allumees(), ['plafond']);
});

const confirmerPiece = (proposal, entetes = jeton(lea)) =>
    fetch(`${url}/api/v1/lumos/confirm`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...entetes }, body: JSON.stringify(proposal) });
// Les pièces proposées après deux écoutes, ou le type de l'ordre.
const proposer = async (phrase, ensuite = phrase, maison = PIECES) => {
    const { order } = await hear({ listen: async (samples, { isSecond = false } = {}) => ({ text: isSecond ? ensuite : phrase, print: LEA }) }, null, maison);
    return order.type === 'roomsOff' ? order.rooms : order.type;
};

test('« éteins le salon » entendu « il sent le salon » : la pièce est proposée, jamais éteinte', async () => {
    for (const [phrase, ...pieces] of [
        ['Il sent le salon.', 'Salon'], ['Et ça, le salon', 'Salon'], ['Et ça le salon, s’il te plaît', 'Salon'], ['il sent la chambre', 'Chambre'], ['Et ça les lumières du salon', 'Salon'],
        ['il sent le salon et la chambre', 'Salon', 'Chambre'], ['et ça la salle de bain', 'Salle de bain'], ['et ça l’entrée', 'Entrée'],
        ...['Il teint', 'Il tint', 'Il tend', 'Il éteint', 'Il était', 'Il streint', 'Et saint', 'Et sint', 'Essin', 'Essaint', 'Éseint', 'Ésind', 'Écint', 'Isaint', 'Éteinge', 'État'].map((debut) => [`${debut} le salon`, 'Salon']),
        // « Éteins » bien entendu, et un petit mot de trop ou à la place d'un autre.
        ['Éteint le salon et', 'Salon'], ['Éteint au salon', 'Salon'], ['Éteint de salon', 'Salon'], ['éteins le salon et la chambre et', 'Salon', 'Chambre'],
    ]) {
        assert.equal(understand(phrase, PIECES).type, 'refused', `${phrase} : jamais un ordre`);
        assert.deepEqual(await proposer(phrase), pieces, phrase);
    }
    assert.deepEqual(await proposer('Il sent le savant', 'Il sent le salon'), ['Salon'], 'à la seconde écoute seulement');
    assert.equal(await proposer('Il sent le salon', 'Éteins le salon'), 'lamps', 'bien entendue une fois, elle se fait comme avant');
});

test('un constat, un « pas », un temps ou une autre phrase : ni éteint, ni proposé', async () => {
    for (const phrase of [
        'il était dans le salon', 'il sent bon', 'ça sent bon', 'ça sent bon dans le salon', 'il sent bon dans le salon', 'il sent le savon', 'il sent le ballon', 'il sent le café dans le salon', 'il sent la cuisine', 'et ça',
        'et ça c’est le salon', 'c’était le salon', 'il est dans le salon', 'il range le salon', 'il aime le salon', 'il attend dans la chambre', 'elle était dans la chambre', 'on est au salon', 'et le salon', 'et dans le salon',
        'et ça le salon et le chevet', 'il sent le salon en rouge', 'il sent le salon et', 'et ça dans le salon', 'il sent tout', 'et ça toute la maison', 'est-ce qu’il sent le salon',
        'éteint le ballon et', 'éteins au ballon', 'éteins le salon et le chevet et', 'éteins le salon dans', 'éteins dans le salon', 'éteins de la cuisine', 'et sans le salon', 'il tient le salon', 'il a éteint le salon', 'j’ai éteint le salon', 'il peint le salon', 'il teint ses cheveux', 'il était une fois',
        'il ne sent pas le salon', 'il sent le salon ce soir', 'il sent le salon dans dix minutes', 'il sent le salon quand je cuisine',
    ]) assert.equal(await proposer(phrase), 'refused', phrase);
    for (const ensuite of ['n’éteins pas le salon', 'il sent le salon demain', 'éteins le salon dans une lame minute']) assert.equal(await proposer('il sent le salon', ensuite), 'refused', ensuite);
    assert.equal(await proposer('il sent le salon', undefined, MAISON), 'refused', 'aucune pièce de ce nom');
});

test('« il sent le salon » : rien ne s’éteint avant de confirmer', async () => {
    await apprendre(lea, LEA);
    await carte.sync();
    await dire('Allume tout');
    const avant = await allumees();
    assert.ok(avant.includes('plafond'));
    assert.equal((await dire('Il sent le salon', INCONNU)).status, 403);
    assert.equal((await dire('Il sent bon')).status, 422);
    const proposal = { action: 'off', rooms: ['Salon'] };
    assert.deepEqual(await dire('Il sent le salon'), {
        status: 202, text: 'Il sent le salon', person: 'Léa', missed: [], isDoorLocked: null, needsPhone: false, proposal, done: 'Éteindre Salon ? À confirmer.',
    });
    assert.deepEqual(await allumees(), avant, 'pas confirmé : rien ne s’éteint');

    assert.equal((await confirmerPiece(proposal, {})).status, 401);
    for (const faux of [{ ...proposal, action: 'launch' }, { action: 'off' }, { action: 'off', rooms: [] }, { action: 'off', rooms: [{ $ne: null }] }]) assert.equal((await confirmerPiece(faux)).status, 400);
    assert.equal((await confirmerPiece({ action: 'off', rooms: ['Grenier'] })).status, 404);
    assert.deepEqual(await allumees(), avant);

    const res = await confirmerPiece(proposal);
    const salon = Lumos.findAll().filter(({ room }) => room === 'Salon');
    assert.deepEqual([res.status, await res.json()], [202, { done: `Éteint : ${salon.map(({ name }) => name).join(', ')}.`, missed: [] }]);
    assert.deepEqual(await allumees(), avant.filter((id) => !salon.some((lamp) => lamp.id === id)), 'le salon seulement');
});

// « éteindre chevet », ce qui est proposé après deux écoutes ; sinon le type de l'ordre.
const APPAREILS = { ...PIECES, plugs: PRISES.plugs };
const basculer = async (phrase, ensuite = phrase, maison = APPAREILS) => {
    const { order } = await hear({ listen: async (samples, { isSecond = false } = {}) => ({ text: isSecond ? ensuite : phrase, print: LEA }) }, null, maison);
    if (order.type !== 'switch') return order.type;
    assert.ok(order.meant.orders.every(({ isActive }) => isActive === order.isActive));
    return `${order.isActive ? 'allumer' : 'éteindre'} ${order.meant.orders.map(({ id }) => id).join(' ')}`;
};

test('une lampe ou une prise, le verbe mal entendu : proposée, jamais allumée ni éteinte', async () => {
    for (const [phrase, attendu] of [
        ['Il sent le chevet.', 'éteindre chevet'], ['Et ça, la bande', 'éteindre bande'], ['Et ça la bande, s’il te plaît', 'éteindre bande'], ['Il streint nos chevets', 'éteindre chevet'], ['et ça le plafonnier du salon', 'éteindre plafond'],
        ['Est-elle la lampe du chevet ?', 'éteindre chevet'], ['Était-elle la lampe de chevet ?', 'éteindre chevet'], ['il sent le chevet et la bande', 'éteindre bande chevet'], ['Éteins la bande et', 'éteindre bande'],
        ['Il sent le ventilateur', 'éteindre ventilateur'], ['Et ça le ventilateur du salon', 'éteindre ventilateur'], ['Est-elle déshumidificateur ?', 'éteindre sec'], ['était-elle des humidificateurs', 'éteindre sec'],
        ['Éteinte le déshumidificateur', 'éteindre sec'], ['Éteint de déshumidificateur', 'éteindre sec'], ['Et était de déshumidificateur', 'éteindre sec'],
        ...['Allule', 'Alllule', 'Alue', 'Alu', 'Ahume', 'Amume', 'Adule', 'Adlume', 'Adam', 'À l’homme'].map((debut) => [`${debut} la bande`, 'allumer bande']),
        ['Allule le ventilateur', 'allumer ventilateur'], ['Adam le ventilateur', 'allumer ventilateur'], ['Allume la bande et', 'allumer bande'], ['Allule le déshumidificateur de la salle de bain', 'allumer sec'],
        // Un constat qui dit la même chose : une question, au plus.
        ['Il allume la bande', 'allumer bande'], ['Il éteint le chevet', 'éteindre chevet'], ['Il teint nos chevets', 'éteindre chevet'], ['Il allume le ventilateur', 'allumer ventilateur'], ['Il éteint le ventilateur', 'éteindre ventilateur'],
        ['Il éteint tout', 'éteindre plafond bande plafond2 chevet'], ['Il était tout', 'éteindre plafond bande plafond2 chevet'], ['Il allume toutes les lumières', 'allumer plafond bande plafond2 chevet'],
    ]) {
        const attendus = attendu.split(' ').sort();
        assert.equal(understand(phrase, APPAREILS).type, 'refused', `${phrase} : jamais un ordre`);
        const propose = await basculer(phrase);
        // Toutes les lampes de la maison d'essai, quel que soit leur nombre.
        if (/tout/.test(phrase)) assert.equal(propose.split(' ').length, 1 + APPAREILS.lamps.length, phrase);
        else assert.deepEqual(propose.split(' ').sort(), attendus, phrase);
    }
    assert.equal(await basculer('Il sent le savant', 'Il sent le chevet'), 'éteindre chevet', 'à la seconde écoute seulement');
    assert.equal(await basculer('Il sent le chevet', 'Éteins le chevet'), 'lamps', 'bien entendue une fois, elle se fait comme avant');
    for (const [phrase, ensuite, attendu] of [['Il allume la bande', 'Allume la bande', 'allumer bande'], ['Il éteint le ventilateur', 'Éteins le ventilateur', 'éteindre ventilateur']]) {
        assert.equal(await basculer(phrase, ensuite), attendu, 'le « il » perdu à la seconde écoute : toujours à confirmer');
    }
});

test('un constat, un « pas », un temps ou une autre phrase : aucune lampe, aucune prise, et rien de proposé', async () => {
    for (const phrase of [
        'il était sur la bande', 'il était dans la bande', 'il est sur le chevet', 'il sent la banque', 'il sent le cheval', 'il sent la lampe', 'il sent tout', 'et ça tout', 'et la bande', 'et le ventilateur', 'c’était la bande', 'c’était le ventilateur',
        'il tient la lampe de chevet', 'il aime la bande', 'il a allumé la bande', 'il a lu la bande', 'il a lu la bande dessinée', 'il répare le ventilateur', 'il attend le plafonnier', 'il était devant le ventilateur', 'elle allume la bande', 'on éteint le ventilateur',
        'à l’homme', 'donne à l’homme la bande', 'Adam', 'Adam aime la bande', 'Adam est sur la bande', 'j’allume la bande', 'j’ai allumé la bande', 'la bande est allumée', 'est-ce qu’il allume la bande', 'allume l’humidificateur', 'il sent l’humidificateur', 'il sent le radiateur',
        'il met la bande en bleu', 'il règle le chevet à vingt pour cent', 'il baisse la bande', 'il allume la bande en rouge', 'allule la bande en bleu', 'il sent la bande en bleu', 'et ça la bande et le ventilateur', 'il n’allume pas la bande', 'il allume la bande ce soir',
        'il sent le chevet dans dix minutes', 'il allume la bande quand je rentre', 'allule le ventilateur pendant dix minutes', 'il allume le salon', 'allule le salon',
    ]) assert.equal(await basculer(phrase), 'refused', phrase);
    for (const ensuite of ['n’éteins pas le chevet', 'il sent le chevet demain', 'éteins le chevet dans une lame minute', 'allule le chevet', 'il sent la bande']) assert.equal(await basculer('il sent le chevet', ensuite), 'refused', ensuite);
    assert.equal(await basculer('Il met la bande en bleu', 'Mets la bande en bleu'), 'refused', 'rien à proposer : à redire');
    assert.equal(await basculer('il sent le ventilateur', undefined, PIECES), 'refused', 'aucune prise de ce nom');
    for (const phrase of ['allume la bande, s’il te plaît', 's’il vous plaît, éteins le chevet', 'il faut allumer la bande', 'il me faut la bande en bleu']) assert.equal(await basculer(phrase), 'lamps', phrase);
});

test('« il sent le chevet », « à l’homme la bande » : rien ne change avant de confirmer', async () => {
    await apprendre(lea, LEA);
    carte = new SimulatedCard({ url, key: KEY, id: 'demo', plugs: PLUGS });
    await carte.sync();
    const prises = () => Prise.findAll().filter(({ isActive, wanted }) => wanted?.isActive ?? isActive).map(({ id }) => id);
    await dire('Allume tout');
    const avant = await allumees();
    assert.ok(avant.includes('chevet'));
    assert.equal((await dire('Il sent le chevet', INCONNU)).status, 403);
    assert.equal((await dire('Il était sur la bande')).status, 422);
    const chevet = { action: 'switch', isActive: false, kind: 'lamps', items: [{ card: 'demo', id: 'chevet' }] };
    assert.deepEqual(await dire('Il sent le chevet'), {
        status: 202, text: 'Il sent le chevet', person: 'Léa', missed: [], isDoorLocked: null, needsPhone: false, proposal: chevet, done: 'Éteindre Lampe de chevet ? À confirmer.',
    });
    assert.equal((await dire('Il éteint tout')).done, 'Éteindre toutes les lampes ? À confirmer.');
    const ventilateur = await dire('Allule le ventilateur');
    assert.deepEqual([ventilateur.done, ventilateur.proposal], ['Allumer Ventilateur ? À confirmer.', { action: 'switch', isActive: true, kind: 'plugs', items: [{ card: 'demo', id: 'ventilateur' }] }]);
    assert.deepEqual([await allumees(), prises()], [avant, []], 'pas confirmé : rien ne change');

    assert.equal((await confirmerPiece(chevet, {})).status, 401);
    for (const faux of [{ isActive: 'non' }, { kind: 'door' }, { kind: 'constructor' }, { items: [] }, { items: 'chevet' }, { items: [null] }, { items: [{ card: 'demo', id: { $ne: null } }] }]) {
        assert.equal((await confirmerPiece({ ...chevet, ...faux })).status, 400, JSON.stringify(faux));
    }
    for (const kind of ['lamps', 'plugs']) assert.equal((await confirmerPiece({ ...chevet, kind, items: [{ card: 'demo', id: 'inconnu' }] })).status, 409);
    assert.deepEqual([await allumees(), prises()], [avant, []]);

    const eteint = await confirmerPiece(chevet);
    assert.deepEqual([eteint.status, await eteint.json()], [202, { done: 'Éteint : Lampe de chevet.', missed: [] }]);
    assert.deepEqual(await allumees(), avant.filter((id) => id !== 'chevet'), 'le chevet seulement');
    const allume = await confirmerPiece(ventilateur.proposal);
    assert.deepEqual([allume.status, await allume.json(), prises()], [202, { done: 'Allumé : Ventilateur.', missed: [] }, ['ventilateur']]);
});

const confirmerSaut = (proposal, entetes = jeton(lea)) =>
    fetch(`${url}/api/v1/horaires/confirm`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...entetes }, body: JSON.stringify(proposal) });

test('« pas de Bonne nuit ce soir » : rien avant de confirmer, puis ce soir-là seulement, et rétabli de même', async (t) => {
    alHeure(t, MARDI_SOIR);
    await apprendre(lea, LEA);
    await carte.sync();
    assert.equal((await dire('Pas de bonne nuit ce soir')).status, 422, 'aucune ambiance de ce nom');
    const { id: ambiance } = await Ambiance.create({ name: 'Bonne nuit', lamps: [{ card: 'demo', id: 'plafond', isActive: true }] });
    assert.deepEqual([(await dire('Pas de bonne nuit ce soir')).done, (await dire('Saute le prochain horaire')).done, (await dire('Rétablis l’horaire')).done],
        ["Aucun horaire prévu pour Bonne nuit aujourd'hui, mardi 15 janvier au soir.", 'Aucun horaire prévu.', 'Aucun horaire sauté.']);
    const TOUS = [1, 2, 3, 4, 5, 6, 7];
    const { id } = await Horaire.create({ ambiance, time: '23:00', days: TOUS });
    await Horaire.create({ action: 'robot', time: '10:00', days: [6] });
    const sautes = () => Horaire.findAll().map(({ skipped }) => skipped);

    assert.equal((await dire('Pas de bonne nuit ce soir', INCONNU)).status, 403);
    const proposal = { action: 'skip', horaires: [{ id, day: '2030-01-15' }] };
    assert.deepEqual(await dire('Pas de bonne nuit ce soir.'), {
        status: 202, text: 'Pas de bonne nuit ce soir.', person: 'Léa', missed: [], isDoorLocked: null, needsPhone: false, proposal,
        done: "Sauter une seule fois : aujourd'hui, mardi 15 janvier, à 23 h : Bonne nuit. Les autres jours ne changent pas. À confirmer.",
    });
    assert.deepEqual(sautes(), [[], []], 'pas confirmé : l’horaire tient');
    const res = await confirmerSaut(proposal);
    assert.deepEqual([res.status, await res.json()], [200, { done: "Sauté une seule fois : aujourd'hui, mardi 15 janvier, à 23 h : Bonne nuit." }]);
    assert.deepEqual(sautes(), [['2030-01-15'], []]);
    await Horaire.load();
    assert.deepEqual(sautes(), [['2030-01-15'], []], 'gardé après un redémarrage');
    // Dit deux fois : le suivant ne saute pas aussi.
    for (const phrase of ['Pas de bonne nuit ce soir', 'Saute le prochain horaire']) {
        const { done, proposal: autre } = await dire(phrase);
        assert.deepEqual([done, autre], ["Déjà sauté : aujourd'hui, mardi 15 janvier, à 23 h : Bonne nuit.", undefined], phrase);
    }

    const retour = await dire('Rétablis bonne nuit ce soir');
    assert.deepEqual([retour.done, retour.proposal], ["Rétablir : aujourd'hui, mardi 15 janvier, à 23 h : Bonne nuit. À confirmer.", { ...proposal, action: 'restore' }]);
    assert.deepEqual((await dire('Rétablis l’horaire')).proposal, retour.proposal);
    assert.deepEqual(await (await confirmerSaut(retour.proposal)).json(), { done: "Rétabli : aujourd'hui, mardi 15 janvier, à 23 h : Bonne nuit." });
    assert.deepEqual(sautes(), [[], []]);
    assert.equal((await dire('Rétablis bonne nuit ce soir')).done, "Rien à rétablir, c’est bien prévu : aujourd'hui, mardi 15 janvier, à 23 h : Bonne nuit.");
    const { events } = await Journal.read({ id: String(lea._id), isAdmin: true });
    assert.deepEqual(events.filter(({ text, how }) => /mardi 15 janvier/.test(text) && how === 'À la voix').map(({ text, how, person }) => [text.split(',')[0], how, person]),
        [['Horaire rétabli', 'À la voix', 'Léa'], ['Horaire sauté', 'À la voix', 'Léa']]);

    // Sauté pour de vrai : rien ne s'allume à 23 h, et demain soir, si.
    await confirmerSaut(proposal);
    mock.timers.setTime(Date.parse('2030-01-15T22:00:30Z'));
    await carte.sync();
    await Horaire.run();
    assert.deepEqual(await allumees(), []);
    assert.equal((await confirmerSaut({ ...proposal, action: 'restore' })).status, 409, 'trop tard : il partirait aussitôt');
    mock.timers.setTime(Date.parse('2030-01-16T22:00:30Z'));
    await carte.sync();
    await Horaire.run();
    assert.deepEqual(await allumees(), ['plafond']);
});

test('le jour d’un horaire à sauter : le robot un autre jour, matin ou soir, plusieurs à la fois, passé minuit', async (t) => {
    alHeure(t, MARDI_SOIR);
    await apprendre(lea, LEA);
    const TOUS = [1, 2, 3, 4, 5, 6, 7];
    const { id: ambiance } = await Ambiance.create({ name: 'Bonne nuit', lamps: [{ card: 'demo', id: 'plafond', isActive: false }] });
    const { id: matin } = await Horaire.create({ action: 'robot', time: '10:00', days: TOUS });
    const { id: soir } = await Horaire.create({ action: 'robot', time: '19:00', days: [3, 6] });
    const { id: nuit } = await Horaire.create({ ambiance, time: '00:30', days: TOUS });
    const propose = async (phrase) => (await dire(phrase)).proposal?.horaires.map(({ id, day }) => [{ [matin]: 'matin', [soir]: 'soir', [nuit]: 'nuit' }[id], day.slice(8)].join(' '));
    assert.deepEqual(await propose('Pas d’aspirateur demain'), ['matin 16', 'soir 16']);
    assert.deepEqual(await propose('Pas d’aspirateur demain matin'), ['matin 16']);
    assert.deepEqual(await propose('Pas d’aspirateur demain soir'), ['soir 16']);
    assert.deepEqual(await propose('Pas d’aspirateur samedi'), ['matin 19', 'soir 19']);
    // Un mardi, « mardi » est le prochain ; et la nuit appartient au soir d'avant.
    assert.deepEqual(await propose('Pas d’aspirateur mardi'), ['matin 22']);
    assert.deepEqual(await propose('Pas de bonne nuit ce soir'), ['nuit 16']);
    assert.deepEqual(await propose('Pas d’horaire demain'), ['matin 16', 'soir 16', 'nuit 17']);
    assert.equal((await dire('Pas d’aspirateur ce soir')).done, "Aucun horaire prévu pour le robot aspirateur aujourd'hui, mardi 15 janvier au soir. Le prochain : demain, mercredi 16 janvier, à 10 h : robot aspirateur.");
    assert.equal((await dire('Pas d’aspirateur demain')).done,
        'Sauter une seule fois : demain, mercredi 16 janvier, à 10 h : robot aspirateur, à 19 h : robot aspirateur. Les autres jours ne changent pas. À confirmer.');
    // Seul le matin est déjà sauté : il ne reste que le soir à proposer.
    assert.equal((await confirmerSaut({ action: 'skip', horaires: [{ id: matin, day: '2030-01-16' }] })).status, 200);
    assert.deepEqual(await propose('Pas d’aspirateur demain'), ['soir 16']);
    assert.deepEqual(await propose('Rétablis l’aspirateur demain'), ['matin 16']);

    // À 0 h 10, « ce soir » est la soirée qui finit ; à 0 h 40, plus rien n'y reste, c'est celle qui vient.
    mock.timers.setTime(Date.parse('2030-01-15T23:10:00Z'));
    assert.deepEqual(await propose('Pas de bonne nuit ce soir'), ['nuit 16']);
    assert.deepEqual(await propose('Pas d’aspirateur demain soir'), ['soir 16']);
    mock.timers.setTime(Date.parse('2030-01-15T23:41:00Z'));
    assert.deepEqual(await propose('Pas de bonne nuit ce soir'), ['nuit 17']);
    // L'absence les fait déjà taire : le dire.
    await Absence.set({ isActive: true, simulates: false, cleans: false });
    assert.match((await dire('Pas de bonne nuit ce soir')).done, /mode absence est activé.*À confirmer\.$/);
});

test('ce qui revient du navigateur pour un horaire est relu : tous ou aucun', async (t) => {
    alHeure(t, MARDI_SOIR);
    const { id } = await Horaire.create({ action: 'robot', time: '10:00', days: [3] });
    const [bon, inconnu] = [{ id, day: '2030-01-16' }, { id: '0'.repeat(24), day: '2030-01-16' }];
    for (const [corps, statut] of [
        [{}, 400], [{ action: 'set', horaires: [bon] }, 400], [{ action: 'skip' }, 400], [{ action: 'skip', horaires: [] }, 400], [{ action: 'skip', horaires: [null] }, 400], [{ action: 'skip', horaires: [{ id }] }, 400],
        [{ action: 'skip', horaires: [{ id: 3, day: '2030-01-16' }] }, 400], [{ action: 'skip', horaires: [{ id, day: '2030-02-30' }] }, 400], [{ action: 'skip', horaires: Array(101).fill(bon) }, 400],
        [{ action: 'skip', horaires: [bon, inconnu] }, 409], [{ action: 'skip', horaires: [{ id, day: '2030-01-17' }] }, 409], [{ action: 'skip', horaires: [{ id, day: '2030-03-06' }] }, 409],
    ]) assert.equal((await confirmerSaut(corps)).status, statut, JSON.stringify(corps).slice(0, 90));
    assert.equal((await confirmerSaut({ action: 'skip', horaires: [bon] }, {})).status, 401);
    assert.deepEqual(Horaire.findAll()[0].skipped, []);
});

test('ce qui est allumé : la réponse suit la maison, sans rien y changer', async () => {
    await apprendre(lea, LEA);
    const demande = async (phrase) => (await dire(phrase)).done;
    assert.deepEqual(await dire('Qu’est-ce qui est allumé ?'),
        { status: 202, text: 'Qu’est-ce qui est allumé ?', person: 'Léa', done: 'Tout est éteint.', missed: [], isDoorLocked: null, needsPhone: false });
    assert.equal(await demande('Est-ce que tout est éteint ?'), 'Oui, tout est éteint.');
    assert.equal(await demande('Est-ce que le salon est allumé ?'), 'Non, éteint : Plafonnier, Bande LED.');
    await dire('Allume la bande et le chevet');
    await allumees();
    assert.equal(await demande('Qu’est-ce qui est allumé ?'), 'Allumé : Lampe de chevet (Chambre), Bande LED (Salon).');
    assert.equal(await demande('Qu’est-ce qui est allumé dans le salon ?'), 'Allumé : Bande LED.');
    assert.equal(await demande('Est-ce que tout est éteint ?'), 'Non, allumé : Lampe de chevet (Chambre), Bande LED (Salon).');
    assert.equal(await demande('Est-ce que le salon est éteint ?'), 'Non, allumé : Bande LED.');
    assert.equal(await demande('Est-ce que toutes les lampes du salon sont allumées ?'), 'Non, allumé : Bande LED ; éteint : Plafonnier.');
    assert.equal(await demande('Est-ce que le plafonnier et la bande sont allumés ?'), 'Allumé : Bande LED ; éteint : Plafonnier.');
    assert.equal(await demande('Est-ce que le chevet est allumé ?'), 'Oui, allumé : Lampe de chevet.');
    assert.equal((await dire('Qu’est-ce qui est allumé ?', INCONNU)).status, 403, 'une voix inconnue ne sait pas ce qui se passe dans la maison');
    await carte.sync();
    assert.deepEqual([await allumees(), Lumos.findAll().every((l) => l.wanted === null)], [['chevet', 'bande'], true]);
});

test('une carte muette : la réponse ne prétend pas que tout est éteint', async () => {
    await apprendre(lea, LEA);
    const entetes = jeton(lea);
    mock.timers.enable({ apis: ['Date'], now: Date.now() + 6000 });
    try {
        const demande = async (phrase) => (await dire(phrase, LEA, { entetes })).done;
        assert.equal(await demande('Est-ce que tout est éteint ?'), 'Carte hors ligne, état inconnu : Plafonnier (Salon), Lampe de chevet (Chambre), Bande LED (Salon).');
        const autre = new SimulatedCard({ url, key: KEY, id: 'autre' });
        await autre.sync();
        assert.match(await demande('Est-ce que tout est éteint ?'), /^Rien d'allumé ailleurs\. Carte hors ligne, état inconnu : Plafonnier/);
        assert.match(await demande('Est-ce que le chevet est allumé ?'), /^Éteint : Lampe de chevet\. Carte hors ligne/);
    } finally {
        mock.timers.reset();
    }
});

test('ce qui est allumé : les prises en marche aussi, sans rien allumer ni éteindre', async () => {
    await apprendre(lea, LEA);
    const entetes = jeton(lea);
    carte = new SimulatedCard({ url, key: KEY, id: 'demo', plugs: PLUGS });
    await carte.sync();
    const etat = () => JSON.stringify([carte.lamps, carte.plugs].map((liste) => liste.map(({ id, isActive }) => [id, isActive])));
    const verifier = async (attendus) => {
        const avant = etat();
        for (const [phrase, attendu] of attendus) {
            const { status, done } = await dire(phrase, LEA, { entetes });
            assert.deepEqual([status, done], [202, attendu], phrase);
            assert.ok([...Prise.findAll(), ...Lumos.findAll()].every(({ wanted }) => wanted === null), `« ${phrase} » a donné un ordre`);
        }
        await carte.sync();
        assert.equal(etat(), avant);
    };
    // Un ordre fait et confirmé.
    const faire = async (phrase) => {
        assert.equal((await dire(phrase, LEA, { entetes })).status, 202, phrase);
        await carte.sync();
        await carte.sync();
    };

    await verifier([['Qu’est-ce qui est allumé ?', 'Tout est éteint.'], ['Est-ce que tout est éteint ?', 'Oui, tout est éteint.'], ['Est-ce que les lumières sont éteintes ?', 'Oui, aucune lampe allumée.'],
        ['Qu’est-ce qui est allumé dans le salon ?', 'Éteint : Plafonnier, Bande LED, Ventilateur.']]);

    // Demandé, pas encore confirmé par la carte : déjà en marche, comme pour une lampe.
    assert.equal((await dire('Allume le ventilateur', LEA, { entetes })).status, 202);
    assert.equal((await dire('Est-ce que tout est éteint ?', LEA, { entetes })).done, 'Non, aucune lampe allumée, mais en marche : Ventilateur (Salon).');
    await carte.sync();
    await carte.sync();
    await verifier([
        ['Qu’est-ce qui est allumé ?', 'Aucune lampe allumée, mais en marche : Ventilateur (Salon).'],
        ['Est-ce que tout est éteint ?', 'Non, aucune lampe allumée, mais en marche : Ventilateur (Salon).'],
        ['Est-ce qu’il y a quelque chose d’allumé ?', 'Oui, aucune lampe allumée, mais en marche : Ventilateur (Salon).'],
        ['Est-ce que tout est allumé ?', 'Non, aucune lampe allumée, mais en marche : Ventilateur (Salon).'],
        ['Qu’est-ce qui est allumé dans le salon ?', 'Aucune lampe allumée, mais en marche : Ventilateur.'],
        ['Est-ce que tout est éteint dans la chambre ?', 'Oui, éteint : Lampe de chevet.'],
        ['Est-ce que les lumières sont éteintes ?', 'Oui, aucune lampe allumée.'],
        ['Est-ce que le salon est éteint ?', 'Oui, éteint : Plafonnier, Bande LED.'],
    ]);

    await faire('Allume le chevet');
    await verifier([
        ['Qu’est-ce qui est allumé ?', 'Allumé : Lampe de chevet (Chambre) ; en marche : Ventilateur (Salon).'],
        ['Est-ce que tout est éteint ?', 'Non, allumé : Lampe de chevet (Chambre) ; en marche : Ventilateur (Salon).'],
        ['Quelles lampes sont allumées ?', 'Allumé : Lampe de chevet (Chambre).'],
        ['Qu’est-ce qui est allumé dans le salon et dans la chambre ?', 'Allumé : Lampe de chevet ; en marche : Ventilateur ; éteint : Plafonnier, Bande LED.'],
    ]);
    // « Tout est allumé » parle des lampes, comme « allume tout » : une prise à l'arrêt n'y change rien.
    await faire('Allume tout');
    await faire('Éteins le ventilateur');
    await verifier([['Est-ce que tout est allumé ?', 'Oui, allumé : Plafonnier (Salon), Lampe de chevet (Chambre), Bande LED (Salon).']]);

    // Sa carte muette : ni « tout est éteint », ni oui ou non.
    await faire('Éteins tout');
    await faire('Allume le ventilateur');
    mock.timers.enable({ apis: ['Date'], now: Date.now() + 6000 });
    try {
        const perdu = 'Carte hors ligne, état inconnu : Plafonnier (Salon), Lampe de chevet (Chambre), Bande LED (Salon), Ventilateur (Salon), Déshumidificateur (Salle de bain).';
        const demande = async (phrase) => (await dire(phrase, LEA, { entetes })).done;
        assert.equal(await demande('Est-ce que tout est éteint ?'), perdu);
        await new SimulatedCard({ url, key: KEY, id: 'autre' }).sync();
        assert.equal(await demande('Est-ce que tout est éteint ?'), `Rien d'allumé ailleurs. ${perdu}`);
        // Seules les prises se taisent.
        Lumos.clear();
        await new SimulatedCard({ url, key: KEY, id: 'autre' }).sync();
        assert.equal(await demande('Est-ce que tout est éteint ?'), "Rien d'allumé ailleurs. Carte hors ligne, état inconnu : Ventilateur (Salon), Déshumidificateur (Salle de bain).");
        assert.equal(await demande('Est-ce que les lumières sont éteintes ?'), 'Oui, aucune lampe allumée.');
    } finally {
        mock.timers.reset();
    }
});

test('« éteins tout » dit les prises encore en marche, et ne les arrête pas', async () => {
    await apprendre(lea, LEA);
    const entetes = jeton(lea);
    carte = new SimulatedCard({ url, key: KEY, id: 'demo', plugs: PLUGS });
    const prises = new SimulatedCard({ url, key: KEY, id: 'prises', lamps: [], plugs: [{ ...PLUGS[1], id: 'cave', name: 'Déshumidificateur', room: 'Cave' }] });
    await carte.sync();
    const LAMPES = 'Éteint : Plafonnier, Lampe de chevet, Bande LED.';
    const faire = async (phrase) => {
        const { status, done } = await dire(phrase, LEA, { entetes });
        assert.equal(status, 202, phrase);
        await carte.sync();
        await carte.sync();
        return done;
    };
    const enMarche = () => carte.plugs.filter(({ isActive }) => isActive).map(({ id }) => id);

    assert.equal(await faire('Éteins tout'), LAMPES, 'rien ne tourne : rien à ajouter');
    await faire('Allume le ventilateur');
    await faire('Allume tout');
    assert.equal(await faire('Éteins toutes les lumières'), LAMPES);
    assert.equal(await faire('Éteins le salon'), 'Éteint : Plafonnier, Bande LED.');
    assert.equal(await faire('Éteins tout dans la chambre'), 'Éteint : Lampe de chevet.', 'il tourne ailleurs');
    assert.equal(await faire('Éteins tout dans le salon'), 'Éteint : Plafonnier, Bande LED. Toujours en marche : Ventilateur.');
    assert.equal(await faire('Éteins tout'), `${LAMPES} Toujours en marche : Ventilateur (Salon).`);
    assert.equal(await faire('Allume tout'), 'Allumé : Plafonnier, Lampe de chevet, Bande LED.');
    await faire('Allume le déshumidificateur');
    assert.equal(await faire('Éteins tout'), `${LAMPES} Toujours en marche : Ventilateur (Salon), Déshumidificateur (Salle de bain).`);
    assert.deepEqual(enMarche(), PLUGS.map(({ id }) => id));
    assert.ok(Prise.findAll().every(({ wanted }) => wanted === null), 'aucun ordre à une prise');

    // Déjà commandée, pas encore confirmée : elle s'arrête.
    await faire('Éteins le déshumidificateur');
    assert.equal((await dire('Éteins le ventilateur', LEA, { entetes })).status, 202);
    assert.equal(await faire('Éteins tout'), LAMPES);

    // Une prise dont la carte se tait : on ne sait pas, et on le dit.
    await prises.sync();
    mock.timers.enable({ apis: ['Date'], now: Date.now() + 6000 });
    try {
        await carte.sync();
        assert.equal(await faire('Éteins tout'), `${LAMPES} Carte hors ligne, état inconnu : Déshumidificateur (Cave).`);
    } finally {
        mock.timers.reset();
    }
});

test('la porte : son état, le verrouillage à venir, et une serrure muette', async (t) => {
    await apprendre(lea, LEA);
    const demande = async (phrase) => (await dire(phrase)).done;
    await serrure.lock();
    assert.equal(await demande('Est-ce que la porte est verrouillée ?'), 'Oui, la porte est verrouillée.');
    assert.equal(await demande('Est-ce que la porte est ouverte ?'), 'Non, la porte est verrouillée.');
    await serrure.unlock();
    assert.equal(await demande('Est-ce que la porte est fermée ?'), "Non, la porte n'est pas verrouillée.");
    assert.equal(await demande('Quel est l’état de la porte ?'), "La porte n'est pas verrouillée.");
    assert.equal((await dire('Est-ce que la porte est verrouillée ?', INCONNU)).status, 403, 'une voix inconnue ne sait pas si la maison est ouverte');
    assert.equal((await serrure.read()).isLocked, false, 'demander ne verrouille pas');
    t.mock.method(console, 'error', () => {});
    Porte.use({ name: 'Muette', isSimulated: true, read: async () => { throw new Error('muette'); } });
    assert.match(await demande('Est-ce que la porte est verrouillée ?'), /^La serrure ne répond pas/);
});

test('« est-ce que tout va bien ? » : les cartes, les capteurs et les pièces, à mesure que ça change', async (t) => {
    const DEBUT = '2030-01-15T11:00:00Z';
    alHeure(t, DEBUT);
    await apprendre(lea, LEA);
    const demande = async (phrase = 'Est-ce que tout va bien ?') => {
        const { status, done, missed, proposal } = await dire(phrase);
        assert.deepEqual([status, missed, proposal], [202, [], undefined], phrase);
        return done;
    };
    const mesures = (id, temperature, humidity) => ({ id, room: id[0].toUpperCase() + id.slice(1), presence: false, temperature, humidity });
    const haut = new SimulatedCard({ url, key: KEY, id: 'haut', lamps: [{ id: 'applique', name: 'Applique', isActive: true }], sensors: [] });
    // Une carte sans lampe : ses capteurs seuls préviennent.
    const cave = { sync: async () => fetch(`${url}/api/v1/card/sync`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Card-Key': KEY }, body: JSON.stringify({ protocol: 1, card: 'cave', lamps: [], sensors: climat }) }) };
    let climat = [mesures('cave', 18, 50), mesures('cellier', 18, 50)];
    const passer = async (minutes, ...cartes) => {
        for (let i = 0; i < minutes; i++) {
            mock.timers.tick(60_000);
            for (const une of cartes) await une.sync();
            await Promise.all([Alerte.run(), Carte.run()]);
        }
    };
    Lumos.clear();
    Capteur.clear();
    assert.equal(await demande(), "Je ne sais pas : aucune carte ni aucun capteur ne s'est encore annoncé.");

    assert.equal((await cave.sync()).status, 200);
    await passer(1, haut, cave);
    assert.equal(await demande(), 'Oui, aucune alerte.');
    assert.equal(await demande('Y a-t-il une alerte ?'), 'Non, aucune alerte.');
    assert.equal(await demande('Quelles sont les alertes ?'), 'Aucune alerte.');
    assert.equal(await demande('Est-ce que les cartes répondent ?'), 'Oui, aucune carte de lampes muette.');
    assert.equal(await demande('Est-ce qu’une pièce est trop froide ?'), 'Non, aucune pièce signalée trop froide.');
    assert.equal(await demande('Est-ce qu’une pièce est trop chaude ?'), 'Non, aucune pièce signalée trop chaude.');
    const AUCUNE = "Je ne vois pas les fenêtres, mais aucune pièce ne s'est refroidie d'un coup.";
    for (const phrase of ['Est-ce qu’une fenêtre est ouverte ?', 'Est-ce que les fenêtres sont fermées ?', 'Quelle fenêtre est ouverte ?']) assert.equal(await demande(phrase), AUCUNE);

    // Deux minutes de silence : pas encore une alerte, mais plus « oui ».
    await passer(2, cave);
    assert.equal(await demande(), 'Aucune alerte. Sans nouvelles en ce moment : carte « haut ».');
    await passer(8, cave);
    assert.equal(await demande(), 'Non, 1 alerte. Carte « haut » : ne répond plus depuis 12 h 01 (Applique).');
    assert.equal(await demande('Est-ce qu’il y a un capteur muet ?'), 'Non, aucun capteur muet. Mais 1 autre alerte : Carte « haut » : ne répond plus depuis 12 h 01 (Applique).');

    climat = [mesures('cave', 12.5, 80), mesures('cellier', null, 50)];
    await passer(31, haut, cave);
    assert.equal(await demande('Y a-t-il une alerte ?'),
        'Oui, 4 alertes. Cave : fenêtre peut-être ouverte depuis 12 h 12 (de 18 °C à 12,5 °C). Cave : trop froid depuis 12 h 12 (12,5 °C, 15 °C au moins). Cave : trop humide depuis 12 h 12 (80 %, 70 % au plus). Cellier : capteur muet depuis 12 h 11 (pas de mesure : température).');
    assert.equal(await demande('Quelles pièces sont trop humides ?'),
        '1 alerte. Cave : trop humide depuis 12 h 12 (80 %, 70 % au plus). Et 3 autres alertes : Cave : fenêtre peut-être ouverte depuis 12 h 12 (de 18 °C à 12,5 °C). Cave : trop froid depuis 12 h 12 (12,5 °C, 15 °C au moins). Cellier : capteur muet depuis 12 h 11 (pas de mesure : température).');
    assert.match(await demande('Est-ce qu’une fenêtre est ouverte ?'), /^Peut-être : 1 alerte\. Cave : fenêtre peut-être ouverte depuis 12 h 12 \(de 18 °C à 12,5 °C\)\. Et 3 autres alertes : /);
    assert.match(await demande('Est-ce que les fenêtres sont fermées ?'), /^Peut-être pas : 1 alerte\. Cave : /);
    assert.equal(await demande('Est-ce que la fenêtre de la cave est ouverte ?'), "Peut-être. Cave : la température a chuté à partir de 12 h 12 (de 18 °C à 12,5 °C) et n'est pas remontée.");
    assert.equal(await demande('Est-ce que la fenêtre du cellier est fermée ?'),
        "Je ne sais pas. Cellier : le capteur n'arrive pas à lire la température. Ailleurs : Cave : fenêtre peut-être ouverte depuis 12 h 12 (de 18 °C à 12,5 °C).");
    assert.equal((await dire('Est-ce que tout va bien ?', INCONNU)).status, 403, 'une voix inconnue ne sait pas ce qui se passe dans la maison');

    climat = [mesures('cave', 18, 50), mesures('cellier', 31.5, 50)];
    await passer(31, haut, cave);
    assert.equal(await demande(), 'Non, 1 alerte. Cellier : trop chaud depuis 12 h 43 (31,5 °C, 28 °C au plus).');
    assert.equal(await demande('Quelles pièces sont trop chaudes ?'), '1 alerte. Cellier : trop chaud depuis 12 h 43 (31,5 °C, 28 °C au plus).');
    assert.equal(await demande('Est-ce qu’une pièce est trop froide ?'), 'Non, aucune pièce signalée trop froide. Mais 1 autre alerte : Cellier : trop chaud depuis 12 h 43 (31,5 °C, 28 °C au plus).');

    // Débranchée jusqu'au lendemain : une phrase pour ses deux capteurs, avec le jour.
    climat = [mesures('cave', 18, 50), mesures('cellier', 18, 50)];
    await passer(1, haut, cave);
    assert.equal(await demande(), 'Oui, aucune alerte.');
    await passer(5, haut);
    assert.equal(await demande(), 'Aucune alerte. Capteur sans réponse en ce moment : Cave, Cellier.');
    await passer(10, haut);
    mock.timers.setTime(Date.parse(DEBUT) + 24 * 60 * 60_000);
    await passer(1, haut);
    assert.equal(await demande(), 'Non, 2 alertes. Cave, Cellier : capteur muet depuis mardi 15 janvier, 13 h 14.');
    assert.equal(Alerte.findAll().length + Carte.findAll().length, 2, 'demander ne ferme aucune alerte');
    assert.equal(Lumos.findAll().find(({ id }) => id === 'applique').isActive, true, 'ni n’éteint une lampe');
    // Aucune phrase entendue, aucune question au journal.
    await Journal.flush();
    const { events } = await Journal.read({ id: String(lea._id), isAdmin: true });
    assert.equal(events.some(({ text }) => /tout va bien/i.test(text)), false);
});

test('« est-ce que le robot est bloqué ? », « est-ce que la serrure répond ? » : l’appareil demandé, tout de suite puis en alerte', async (t) => {
    alHeure(t, '2030-01-15T11:00:00Z');
    await apprendre(lea, LEA);
    const demande = async (phrase) => (await dire(phrase)).done;
    const [BLOQUE, REPOND] = ['Est-ce que le robot est bloqué ?', 'Est-ce que la serrure répond ?'];
    const passer = async (minutes) => {
        for (let i = 0; i < minutes; i++) {
            mock.timers.tick(60_000);
            await carte.sync();
            await Promise.all([Alerte.run(), Appareil.run(), Carte.run()]);
        }
    };
    const muets = new Set();
    const parler = (qui, faire) => () => { if (muets.has(qui)) throw new Error('muet'); return faire(); };
    Porte.use({ name: 'Essai', isSimulated: true, read: parler('serrure', () => ({ isLocked: true })) });
    Robot.use({ name: 'Essai', isSimulated: true, read: parler('robot', () => robot.read()) });
    await passer(1);
    assert.equal(await demande(BLOQUE), "Non, le robot aspirateur n'est pas bloqué.");
    assert.equal(await demande(REPOND), 'Oui, la serrure répond.');
    assert.equal(await demande('Est-ce que le robot va bien ?'), "Oui, le robot aspirateur répond et n'est pas bloqué.");
    assert.equal(await demande('Est-ce que la serrure est en panne ?'), 'Non, la serrure répond.');

    robot.block('brosse coincée');
    muets.add('serrure');
    assert.equal(await demande(BLOQUE), 'Oui, le robot aspirateur est bloqué en ce moment (brosse coincée).');
    assert.equal(await demande(REPOND), 'Non, la serrure ne répond pas en ce moment.');
    await passer(10);
    // Une alerte de l'autre appareil se dit aussi, et chacun la sienne une seule fois.
    assert.equal(await demande(BLOQUE), 'Oui, le robot aspirateur est bloqué depuis 12 h 01 (brosse coincée). Et 1 autre alerte : Serrure : ne répond plus depuis 12 h 01.');
    assert.equal(await demande(REPOND), 'Non, la serrure ne répond plus depuis 12 h 01. Et 1 autre alerte : Robot aspirateur : bloqué depuis 12 h 01 (brosse coincée).');
    assert.match(await demande('Est-ce que la serrure est muette ?'), /^Oui, la serrure ne répond plus depuis 12 h 01\./);
    assert.match(await demande('Est-ce que le robot répond ?'), /^Oui, le robot aspirateur répond, mais il est bloqué depuis 12 h 01 \(brosse coincée\)\./);
    assert.match(await demande('Est-ce que le robot va bien ?'), /^Non, le robot aspirateur est bloqué/);
    assert.equal(robot.read().status, 'error', 'demander ne commande rien');

    // Muet après avoir été bloqué : on ne sait plus.
    muets.add('robot');
    muets.delete('serrure');
    assert.equal(await demande(BLOQUE), 'Je ne sais pas : le robot aspirateur ne répond pas en ce moment. Au dernier contact, il était bloqué (brosse coincée).');
    assert.match(await demande(REPOND), /^Oui, la serrure répond\. Mais 1 autre alerte : Robot aspirateur : bloqué/);
    // Dégagé entre-temps : la réponse le sait dès son retour.
    robot.release();
    muets.clear();
    assert.equal(await demande(BLOQUE), "Non, le robot aspirateur n'est pas bloqué.");
    assert.equal((await dire(BLOQUE, INCONNU)).status, 403, 'une voix inconnue n’en sait rien');
});

test('« est-ce que tout va bien ? » dit aussi le robot bloqué et la serrure muette, tout de suite puis en alerte', async (t) => {
    alHeure(t, '2030-01-15T11:00:00Z');
    await apprendre(lea, LEA);
    const demande = async (phrase = 'Est-ce que tout va bien ?') => (await dire(phrase)).done;
    const passer = async (minutes) => {
        for (let i = 0; i < minutes; i++) {
            mock.timers.tick(60_000);
            await carte.sync();
            await Promise.all([Alerte.run(), Appareil.run(), Carte.run()]);
        }
    };
    await passer(1);
    assert.equal(await demande(), 'Oui, aucune alerte.');
    let estMuette = true;
    const parler = (faire) => () => { if (estMuette) throw new Error('muette'); return faire(); };
    Porte.use({ name: 'Muette', isSimulated: true, read: parler(() => ({ isLocked: true })) });
    robot.block('brosse coincée');
    assert.equal(await demande(), 'Aucune alerte. Sans nouvelles en ce moment : serrure. Robot aspirateur : bloqué en ce moment (brosse coincée).');
    await passer(10);
    assert.equal(await demande(), 'Non, 2 alertes. Serrure : ne répond plus depuis 12 h 01. Robot aspirateur : bloqué depuis 12 h 01 (brosse coincée).');
    assert.equal(await demande('Est-ce que les lampes répondent ?'),
        'Oui, aucune carte de lampes muette. Mais 2 autres alertes : Serrure : ne répond plus depuis 12 h 01. Robot aspirateur : bloqué depuis 12 h 01 (brosse coincée).');
    assert.equal(robot.read().status, 'error', 'demander ne commande rien');
    // Dégagé à l'instant : la réponse le sait déjà.
    robot.release();
    assert.equal(await demande('Y a-t-il une alerte ?'), 'Oui, 1 alerte. Serrure : ne répond plus depuis 12 h 01.');
    // Aucune carte ni capteur : la serrure se dit quand même.
    await Promise.all([Alerte.clear(), Carte.clear()]);
    assert.equal(await demande(), "Je ne sais pas : aucune carte ni aucun capteur ne s'est encore annoncé. Mais 1 alerte : Serrure : ne répond plus depuis 12 h 01.");
    estMuette = false;
    assert.equal(await demande(), "Je ne sais pas : aucune carte ni aucun capteur ne s'est encore annoncé.");
});

test('beaucoup d’alertes : les premières, puis combien il en reste', async (t) => {
    alHeure(t, '2030-01-15T11:00:00Z');
    await apprendre(lea, LEA);
    Lumos.clear();
    const cartes = Array.from({ length: 7 }, (_, i) => new SimulatedCard({ url, key: KEY, id: `carte-${i}`, lamps: [{ id: 'une', name: `Lampe ${i}`, isActive: false }], sensors: [] }));
    for (const une of cartes) await une.sync();
    await Carte.run();
    mock.timers.tick(10 * 60_000);
    await Carte.run();
    const { done } = await dire('Est-ce que tout va bien ?');
    assert.match(done, /^Non, 7 alertes\. Carte « carte-0 » : ne répond plus depuis 12 h \(Lampe 0\)\. .*Et 2 de plus dans les pages Lumos et Capteurs\.$/);
    assert.equal(done.match(/ne répond plus/g).length, 5);
});

test('le temps qui reste : la minuterie de la lampe, de sa pièce, ou toutes', async () => {
    await apprendre(lea, LEA);
    const demande = async (phrase) => (await dire(phrase)).done;
    assert.equal(await demande('Combien de temps reste-t-il à la minuterie ?'), 'Aucune minuterie en cours.');
    await dire('Allume tout');
    await allumees();
    await dire('Éteins le salon dans une heure et demie');
    assert.equal(await demande('Combien de temps reste-t-il à la minuterie ?'), "Salon : s'éteint dans 1 h 30.");
    assert.equal(await demande('Dans combien de temps la bande s’éteint ?'), "Salon : s'éteint dans 1 h 30.", 'la bande s’éteint avec sa pièce');
    assert.equal(await demande('Dans combien de temps le chevet s’éteint ?'), "Pas de minuterie pour Lampe de chevet. En cours : Salon : s'éteint dans 1 h 30.");
    await dire('Éteins le chevet dans cinq minutes');
    assert.equal(await demande('Combien de temps il reste ?'), "Salon : s'éteint dans 1 h 30 ; Lampe de chevet : s'éteint dans 5 min.");
    assert.equal(await demande('Combien de temps il reste dans la chambre ?'), "Lampe de chevet : s'éteint dans 5 min.");
    assert.equal((await dire('Combien de temps il reste ?', INCONNU)).status, 403);
    assert.equal(Minuterie.findAll().length, 2);
});

test('apprendre sa voix, phrase par phrase, puis l’effacer', async () => {
    const debut = await lire(lea);
    assert.deepEqual(debut, { isInstalled: true, phrases: Voix.PHRASES, learned: 0, voices: 0 });
    assert.equal(reveils, 1, 'ouvrir la page charge les modèles');
    entendu = { text: null, print: LEA };
    const res = await appeler('POST', '/phrases', { corps: wav() });
    assert.equal(res.status, 201);
    assert.equal((await res.json()).learned, 1);
    entendu = { text: null, print: TOM };
    const autre = await appeler('POST', '/phrases', { corps: wav() });
    assert.equal(autre.status, 422);
    assert.match((await autre.json()).message, /ne ressemble pas aux précédentes/);

    entendu = { text: null, print: LEA };
    const ensemble = await Promise.all(Array.from({ length: 6 }, () => appeler('POST', '/phrases', { corps: wav() })));
    assert.deepEqual(ensemble.map((r) => r.status).sort(), [201, 201, 201, 201, 409, 409]);
    assert.deepEqual([(await lire(lea)).learned, (await lire(lea)).voices, (await lire(tom)).learned], [5, 1, 0]);

    assert.equal((await appeler('DELETE', '', { compte: tom })).status, 204);
    assert.equal((await lire(lea)).learned, 5, 'chacun n’efface que la sienne');
    assert.equal((await appeler('DELETE', '')).status, 204);
    assert.deepEqual([(await lire(lea)).learned, (await lire(lea)).voices], [0, 0]);
});

test('en base, des empreintes seulement : ni son, ni texte', async () => {
    await apprendre(lea, LEA);
    await dire('Allume le plafonnier');
    const [voix] = await mongoose.connection.collection('voix').find().toArray();
    assert.deepEqual(Object.keys(voix).sort(), ['__v', '_id', 'prints', 'speakerModel', 'user']);
    assert.deepEqual(voix.prints[0], LEA);
});

test('un ordre d’une voix connue : dit qui parle, et les lampes suivent', async () => {
    await apprendre(lea, LEA);
    await apprendre(tom, TOM);
    assert.deepEqual(await dire('Allume le plafonnier.'),
        { status: 202, text: 'Allume le plafonnier.', person: 'Léa', done: 'Allumé : Plafonnier.', missed: [], isDoorLocked: null, needsPhone: false });
    assert.deepEqual(await allumees(), ['plafond']);
    // La voix décide, pas le compte connecté : un seul micro pour toute la maison.
    assert.equal((await dire('Mets la bande en bleu à vingt pour cent', TOM)).person, 'Tom');
    await carte.sync();
    const { isActive, color, brightness } = carte.lamps.find((l) => l.id === 'bande');
    assert.deepEqual({ isActive, color, brightness }, { isActive: true, color: '#0000ff', brightness: 20 });

    await Ambiance.create({ name: 'Bonne nuit', lamps: [...['plafond', 'bande'].map((id) => ({ card: 'demo', id, isActive: false })), { card: 'grenier', id: 'spot', isActive: false }] });
    const nuit = await dire('Bonne nuit.');
    assert.deepEqual([nuit.done, nuit.missed.map((l) => l.card)], ['Ambiance « Bonne nuit » lancée.', ['grenier']]);
    assert.deepEqual(await allumees(), []);
});

test('une voix inconnue, à moitié apprise, effacée ou d’un compte supprimé ne commande rien', async () => {
    const sansVoix = await dire('Allume le plafonnier');
    assert.equal(sansVoix.status, 409);
    assert.match(sansVoix.message, /Aucune voix apprise/);

    await apprendre(tom, TOM);
    entendu = { text: null, print: LEA };
    await appeler('POST', '/phrases', { corps: wav() });
    for (const print of [INCONNU, LEA, [NaN, NaN, NaN]]) {
        const refus = await dire('Allume le plafonnier', print, { compte: tom });
        assert.equal(refus.status, 403);
        assert.doesNotMatch(refus.message, /plafonnier/i, 'ne répète pas ce qui a été dit');
    }
    const parti = await User.createUser('parti@exemple.test', 'Parti', 'x');
    await apprendre(parti, INCONNU);
    await User.deleteUser(parti.id ?? parti._id);
    assert.equal((await dire('Allume le plafonnier', INCONNU)).status, 403);
    assert.ok(Lumos.findAll().every((l) => l.wanted === null));
});

test('compte supprimé pendant l’écoute d’une phrase : aucune empreinte ne reste', async () => {
    const parti = await User.createUser('parti@exemple.test', 'Parti', 'x');
    const entetes = jeton(parti);
    Voix.use({
        isInstalled: () => true, wake: () => {}, listen: async () => {
            await User.deleteUser(parti.id, null, () => Voix.forget(String(parti.id)));
            return { text: null, print: INCONNU };
        },
    });
    assert.equal((await appeler('POST', '/phrases', { corps: wav(), entetes })).status, 401);
    assert.equal(await mongoose.connection.collection('voix').countDocuments({ user: String(parti.id) }), 0);
});

test('un ordre pas compris ou impossible : rien ne bouge, et dit pourquoi', async () => {
    await apprendre(lea, LEA);
    const inconnu = await dire('Éteins la radio');
    assert.deepEqual([inconnu.status, inconnu.message], [422, '« Éteins la radio » : Je ne connais pas « radio ».']);
    const entetes = jeton(lea);
    mock.timers.enable({ apis: ['Date'], now: Date.now() + 6000 });
    try {
        const horsLigne = await dire('Allume le plafonnier', LEA, { entetes });
        assert.equal(horsLigne.status, 409);
        assert.match(horsLigne.message, /joignable/);
    } finally {
        mock.timers.reset();
    }
    assert.ok(Lumos.findAll().every((l) => l.wanted === null));
});

test('une phrase pas comprise est réécoutée une fois avant de la faire redire', async () => {
    await apprendre(lea, LEA);
    ecoutes = 0;
    reentendu = 'Éteins tout';
    assert.equal((await dire('Allume le plafonnier')).text, 'Allume le plafonnier');
    assert.equal(ecoutes, 1, 'un ordre compris n’est pas rediscuté');
    assert.deepEqual(await allumees(), ['plafond']);

    const rattrape = await dire('Et là tous');
    assert.deepEqual([rattrape.status, rattrape.text, rattrape.person, ecoutes], [202, 'Éteins tout', 'Léa', 3]);
    assert.deepEqual(await allumees(), []);
    assert.equal((await dire('Et là tous', INCONNU)).status, 403, 'la voix compte toujours');

    reentendu = 'Allume le';
    assert.match((await dire('Allume la radio')).message, /« Allume la radio » : Je ne connais pas « radio »/);

    reentendu = 'Éteins la bande';
    ecoutes = 0;
    assert.equal((await dire('Éteins tout sauf la bande')).status, 422);
    assert.equal(ecoutes, 1, 'un « sauf » entendu ne se perd pas en réécoutant');
});

test('le robot obéit à une voix connue, et dit s’il ne peut pas', async () => {
    await apprendre(lea, LEA);
    const etat = async () => (await Robot.get()).status;
    assert.equal((await dire('Lance l’aspirateur', INCONNU)).status, 403);
    assert.equal(await etat(), 'docked');
    assert.deepEqual(await dire('Lance l’aspirateur.'),
        { status: 202, text: 'Lance l’aspirateur.', person: 'Léa', done: 'Robot aspirateur lancé.', missed: [], isDoorLocked: null, needsPhone: false });
    assert.equal(await etat(), 'cleaning');
    assert.equal((await dire('Lance l’aspirateur')).done, 'Le robot aspirateur nettoie déjà.');
    assert.equal((await dire('Arrête l’aspirateur')).done, 'Robot aspirateur arrêté.');
    assert.equal(await etat(), 'idle');
    assert.equal((await dire('Renvoie le robot à sa base')).done, 'Le robot aspirateur rentre à sa base.');
    assert.equal(await etat(), 'returning');

    robot.block('une chaussette');
    const bloque = await dire('Lance l’aspirateur');
    assert.deepEqual([bloque.status, bloque.message], [409, 'Robot bloqué : une chaussette']);
    assert.match((await dire('Arrête l’aspirateur')).done, /bloqué/);
    Robot.use(new SimulatedRobot({ battery: 10 }));
    assert.match((await dire('Lance l’aspirateur')).message, /Batterie trop faible/);
});

test('une prise obéit à une voix connue ; « allume tout » n’y touche pas', async () => {
    await apprendre(lea, LEA);
    carte = new SimulatedCard({ url, key: KEY, id: 'demo', plugs: PLUGS });
    await carte.sync();
    const enMarche = async () => {
        await carte.sync();
        return carte.plugs.filter((p) => p.isActive).map((p) => p.id);
    };
    assert.equal((await dire('Allume le ventilateur', INCONNU)).status, 403);
    assert.equal((await dire('Allume tout')).status, 202);
    assert.equal((await dire('Allume le salon')).status, 202);
    assert.deepEqual(await enMarche(), []);
    assert.deepEqual(await dire('Allume le ventilateur.'),
        { status: 202, text: 'Allume le ventilateur.', person: 'Léa', done: 'Allumé : Ventilateur.', missed: [], isDoorLocked: null, needsPhone: false });
    assert.deepEqual(await enMarche(), ['ventilateur']);
    assert.equal((await dire('Éteins tout')).done, 'Éteint : Plafonnier, Lampe de chevet, Bande LED. Toujours en marche : Ventilateur (Salon).');
    assert.deepEqual(await enMarche(), ['ventilateur'], '« éteins tout » : les lampes seulement');
    assert.deepEqual(await allumees(), []);
    assert.equal((await dire('Éteins le ventilateur et le déshumidificateur')).done, 'Éteint : Ventilateur, Déshumidificateur.');
    assert.deepEqual(await enMarche(), []);

    // Mal entendus, un temps, une question ou un « pas » ne deviennent jamais un ordre immédiat à la seconde écoute.
    reentendu = 'Allume le ventilateur';
    for (const phrase of ['Allume le ventilateur dans une lame', 'Est-ce que le ventilateur est à l’humeur', 'Pourquoi le ventilateur touche', 'Le ventilateur tourne', 'N’allume pas le ventilateur']) assert.equal((await dire(phrase)).status, 422, phrase);
    assert.deepEqual(await enMarche(), []);

    const entetes = jeton(lea);
    mock.timers.enable({ apis: ['Date'], now: Date.now() + 6000 });
    try {
        const horsLigne = await dire('Allume le ventilateur', LEA, { entetes });
        assert.deepEqual([horsLigne.status, horsLigne.message], [409, 'Cette prise ne répond pas (carte hors ligne) : rien n’a été fait.']);
    } finally {
        mock.timers.reset();
    }
    assert.ok(Prise.findAll().every(({ wanted }) => wanted === null));
});

test('à la voix, une minuterie pour une prise : gardée, dite, annulée, jamais un arrêt immédiat', async () => {
    await apprendre(lea, LEA);
    carte = new SimulatedCard({ url, key: KEY, id: 'demo', plugs: PLUGS });
    await carte.sync();
    const encours = () => Minuterie.findAll().map(({ plug, room, minutesLeft }) => [plug?.id ?? room, minutesLeft]);
    const tourne = async () => { await carte.sync(); return carte.plugs.filter((p) => p.isActive).map((p) => p.id); };
    const arrete = await dire('Éteins le ventilateur dans dix minutes');
    assert.deepEqual([arrete.status, arrete.message], [409, 'Ventilateur : déjà éteint.']);
    await dire('Allume le ventilateur');
    await dire('Allume le salon');
    assert.deepEqual(await tourne(), ['ventilateur']);
    assert.equal((await dire('Éteins le ventilateur dans trente minutes', INCONNU)).status, 403);
    assert.deepEqual(await dire('Éteins le ventilateur dans trente minutes'),
        { status: 202, text: 'Éteins le ventilateur dans trente minutes', person: 'Léa', done: "S'éteint dans 30 min : Ventilateur.", missed: [], isDoorLocked: null, needsPhone: false });
    assert.deepEqual([encours(), await tourne()], [[['ventilateur', 30]], ['ventilateur']], 'rien ne s’arrête tout de suite');
    assert.equal((await dire('Arrête le ventilateur et le déshumidificateur dans une heure')).done, "S'éteint dans 1 h : Ventilateur. Déshumidificateur : déjà éteint.");
    assert.equal((await dire('Combien de temps reste-t-il à la minuterie ?')).done, "Ventilateur : s'éteint dans 1 h.");
    assert.equal((await dire('Dans combien de temps le ventilateur s’arrête ?')).done, "Ventilateur : s'éteint dans 1 h.");
    assert.equal((await dire('Combien de temps il reste dans le salon ?')).done, "Ventilateur : s'éteint dans 1 h.", 'la pièce demandée contient ses prises');
    assert.equal((await dire('Dans combien de temps la bande s’éteint ?')).done, "Pas de minuterie pour Bande LED. En cours : Ventilateur : s'éteint dans 1 h.");
    assert.equal((await dire('Dans combien de temps le déshumidificateur s’éteint ?')).done, "Pas de minuterie pour Déshumidificateur. En cours : Ventilateur : s'éteint dans 1 h.");
    await dire('Éteins le salon dans vingt minutes');
    assert.equal((await dire('Annule la minuterie du salon')).done, 'Minuterie annulée : Salon.');
    assert.deepEqual(encours(), [['ventilateur', 60]]);

    // Mal entendu, un temps ne devient jamais un arrêt immédiat ; réécouté, il peut donner la minuterie.
    reentendu = 'Éteins le ventilateur';
    for (const phrase of ['Éteins le ventilateur dans une lame', 'Éteins le ventilateur dans', 'Arrête le ventilateur dans dix']) assert.equal((await dire(phrase)).status, 422, phrase);
    assert.deepEqual(await tourne(), ['ventilateur']);
    reentendu = 'Éteins le ventilateur dans dix minutes';
    assert.equal((await dire('Éteins le ventilateur dans une lame')).done, "S'éteint dans 10 min : Ventilateur.");
    assert.equal((await dire('Annule la minuterie du ventilateur')).done, 'Minuterie annulée : Ventilateur.');
    assert.deepEqual([encours(), await tourne()], [[], ['ventilateur']]);
});

test('à la voix, allumer une prise pour un temps : allumée, dite, et jamais sans son arrêt', async () => {
    await apprendre(lea, LEA);
    carte = new SimulatedCard({ url, key: KEY, id: 'demo', plugs: PLUGS });
    await carte.sync();
    const encours = () => Minuterie.findAll().map(({ plug, minutesLeft }) => [plug.id, minutesLeft]);
    const tourne = async () => { await carte.sync(); return carte.plugs.filter((p) => p.isActive).map((p) => p.id); };
    // Mal entendu, un temps ne devient jamais un allumage sans fin.
    reentendu = 'Allume le ventilateur';
    for (const phrase of ['Allume le ventilateur pendant une lame', 'Allume le ventilateur pendant', 'Allume le ventilateur pour', 'Éteins le ventilateur pendant dix minutes']) assert.equal((await dire(phrase)).status, 422, phrase);
    assert.equal((await dire('Allume le ventilateur pendant trente minutes', INCONNU)).status, 403);
    assert.equal((await dire('Allume le ventilateur pendant treize heures')).message, "13 h : une minuterie va jusqu'à 12 h.");
    assert.deepEqual([encours(), await tourne()], [[], []]);
    assert.deepEqual(await dire('Allume le ventilateur pendant trente minutes'),
        { status: 202, text: 'Allume le ventilateur pendant trente minutes', person: 'Léa', done: 'Allumé pour 30 min : Ventilateur.', missed: [], isDoorLocked: null, needsPhone: false });
    assert.deepEqual([encours(), await tourne()], [[['ventilateur', 30]], ['ventilateur']]);
    await carte.sync();
    assert.equal(Prise.howOf({ card: 'demo', id: 'ventilateur' }), 'voice');
    reentendu = 'Allume le ventilateur pendant dix minutes';
    assert.equal((await dire('Allume le ventilateur pendant dix lames')).done, 'Allumé pour 10 min : Ventilateur.');
    assert.deepEqual(encours(), [['ventilateur', 10]]);
});

test('à la voix, une prise dit pourquoi et depuis quand elle tourne, comme la page Lumos, sans rien commander', async () => {
    await apprendre(lea, LEA);
    carte = new SimulatedCard({ url, key: KEY, id: 'demo', plugs: PLUGS });
    await carte.sync();
    // Le tour de l'horloge, qui voit la prise éteinte, puis allumée.
    const tour = async () => { await carte.sync(); Air.run(false); };
    const reponse = async (phrase) => {
        const { status, done, missed } = await dire(phrase);
        assert.deepEqual([status, missed], [202, []], phrase);
        assert.ok([...Prise.findAll(), ...Lumos.findAll()].every(({ wanted }) => wanted === null), `« ${phrase} » a donné un ordre`);
        return done;
    };
    await tour();
    assert.equal(await reponse('Pourquoi le ventilateur tourne ?'), "À l'arrêt : Ventilateur.");
    assert.equal(await reponse('Est-ce que le déshumidificateur est allumé ?'), "Non, à l'arrêt : Déshumidificateur.");
    assert.equal(await reponse('Est-ce que le déshumidificateur est éteint ?'), "Oui, à l'arrêt : Déshumidificateur.");
    assert.equal((await dire('Pourquoi le ventilateur tourne ?', INCONNU)).status, 403);

    const entetes = jeton(lea);
    assert.equal((await dire('Allume le ventilateur')).status, 202);
    assert.equal((await dire('Pourquoi le ventilateur tourne ?')).done, 'Ventilateur : vient de démarrer.');
    // La carte prend l'ordre, puis dit qu'il est fait.
    await tour();
    await tour();
    assert.equal(await reponse('Pourquoi le ventilateur tourne ?'), "Ventilateur : à la voix, depuis moins d'une minute.");
    const vrai = Air.explain;
    const tourne = (running) => { Air.explain = (plug) => ({ ...plug, running: plug.isActive ? { by: 'rule', measure: null, room: null, isPaused: false, minutes: 40, ...running } : null }); };
    try {
        for (const [running, attendu] of [
            [{ measure: 'temperature', room: 'Salon' }, 'trop chaud, salon, depuis 40 min'], [{ measure: 'humidity', room: 'WC', minutes: 65 }, 'trop humide, WC, depuis 1 h 05'],
            [{ measure: 'humidity' }, 'trop humide, depuis 40 min'], [{ measure: 'humidity', room: 'Salon', isPaused: true }, 'par une règle, en pause, depuis 40 min'],
            [{}, 'par une règle, depuis 40 min'], [{ by: 'hand', minutes: 3 * 1440 + 5 }, 'à la main, depuis 3 jours'], [{ by: 'hand', minutes: null }, 'à la main'],
        ]) {
            tourne(running);
            assert.equal(await reponse('Pourquoi le ventilateur tourne ?'), `Ventilateur : ${attendu}.`);
            assert.equal(await reponse('Est-ce que le ventilateur est allumé ?'), `Oui, en marche. Ventilateur : ${attendu}.`);
        }
        assert.equal(await reponse('Depuis quand le ventilateur tourne ?'), 'Ventilateur : à la main, je ne sais pas depuis quand.');
        assert.equal(await reponse('Est-ce que le ventilateur est éteint ?'), 'Non, en marche. Ventilateur : à la main.');
        assert.equal(await reponse('Est-ce que le ventilateur et le déshumidificateur sont allumés ?'), "Ventilateur : à la main. À l'arrêt : Déshumidificateur.");
    } finally {
        Air.explain = vrai;
    }
    mock.timers.enable({ apis: ['Date'], now: Date.now() + 6000 });
    try {
        assert.equal((await dire('Est-ce que le ventilateur est allumé ?', LEA, { entetes })).done, 'Carte hors ligne, état inconnu : Ventilateur.');
    } finally {
        mock.timers.reset();
    }
    await carte.sync();
    assert.deepEqual(carte.plugs.filter((p) => p.isActive).map((p) => p.id), ['ventilateur']);
    // Mal entendue, puis réécoutée : une réponse, comprise à la seconde écoute.
    reentendu = 'Pourquoi le ventilateur tourne';
    assert.match((await dire('Pourquoi le ventilateur touche')).done, /^Ventilateur : à la voix/);
});

test('« je m’en vais » : tout s’éteint, la porte se verrouille et le robot part, une seule fois', async () => {
    await apprendre(lea, LEA);
    await serrure.unlock();
    await dire('Allume tout');
    assert.equal((await allumees()).length, 3);
    assert.equal((await dire('Je m’en vais', INCONNU)).status, 403);
    assert.equal(Absence.isActive(), false);

    const depart = await dire('Je m’en vais.');
    assert.deepEqual([depart.status, depart.person, depart.missed, depart.isDoorLocked], [202, 'Léa', [], null]);
    assert.match(depart.done, /Mode absence activé/);
    assert.equal(Absence.isActive(), true);
    assert.deepEqual(await allumees(), []);
    for (let i = 0; i < 100 && ((await Robot.get()).status !== 'cleaning' || !(await serrure.read()).isLocked); i++) await new Promise((resolve) => setTimeout(resolve, 10));
    assert.deepEqual([(await Robot.get()).status, (await serrure.read()).isLocked], ['cleaning', true]);

    robot.stop();
    assert.equal((await dire('Mode absence')).done, 'Le mode absence est déjà activé.');
    assert.equal((await Robot.get()).status, 'idle', 'le robot ne repart pas');
    assert.match((await dire('Je suis rentré')).done, /mode absence terminé/);
    assert.equal(Absence.isActive(), false);
    assert.equal((await dire('Je suis rentré')).done, "Le mode absence n'est pas activé.");
    assert.equal((await serrure.read()).isLocked, true, 'revenir n’ouvre pas la porte');
});

test('partir avec une lampe allumée sur une carte muette : la réponse la nomme', async () => {
    await apprendre(lea, LEA);
    await dire('Allume le plafonnier');
    await allumees();
    await carte.sync();
    const entetes = jeton(lea);
    mock.timers.enable({ apis: ['Date'], now: Date.now() + 6000 });
    try {
        assert.deepEqual((await dire('Je m’en vais', LEA, { entetes })).missed, [{ card: 'demo', id: 'plafond', message: 'Carte hors ligne' }]);
    } finally {
        mock.timers.reset();
    }
});

test('« il fait combien dans la chambre ? », « est-ce que la salle de bain est humide ? » : les mesures et les seuils, capteur muet compris, sans rien commander', async (t) => {
    alHeure(t, '2030-01-15T11:00:00Z');
    await apprendre(lea, LEA);
    let climat = { salon: [20.4, 45.2], cuisine: [29.5, 78], cellier: [12, null] };
    const envoyer = async () => {
        const sensors = Object.entries(climat).map(([id, [temperature, humidity]]) => ({ id, room: id[0].toUpperCase() + id.slice(1), temperature, humidity }));
        const res = await fetch(`${url}/api/v1/card/sync`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Card-Key': KEY }, body: JSON.stringify({ protocol: 1, card: 'airs', lamps: [], sensors }) });
        assert.equal(res.status, 200);
    };
    const passer = async (minutes, repond) => {
        for (let i = 0; i < minutes; i++) {
            mock.timers.tick(60_000);
            if (repond) await envoyer();
            await Alerte.run();
        }
    };
    const demande = async (phrase) => {
        const { status, done, missed, proposal } = await dire(phrase);
        assert.deepEqual([status, missed, proposal], [202, [], undefined], phrase);
        return done;
    };
    Lumos.clear();
    Prise.clear();
    await Capteur.clear();
    await envoyer();
    // Avant même que les alertes aient vu ces capteurs : les seuils par défaut.
    assert.equal(await demande('Est-ce que la cuisine est humide ?'), "Oui, Cuisine : 78 % d'humidité, trop humide (seuil : 70 %).");
    await Alerte.run();
    assert.equal(await demande('Il fait combien dans le salon ?'), 'Salon : 20,4 °C.');
    assert.equal(await demande('Quelle est la température et l’humidité du salon ?'), "Salon : 20,4 °C et 45 % d'humidité.");
    assert.equal(await demande('Est-ce que le salon est humide ?'), "Non, Salon : 45 % d'humidité (seuil : 70 %).");
    assert.equal(await demande('Est-ce qu’il fait froid dans le cellier ?'), 'Oui, Cellier : 12 °C, trop froid (seuil : 15 °C).');
    assert.equal(await demande('Est-ce qu’il fait chaud dans le salon et dans la cuisine ?'), 'Oui, Salon : 20,4 °C (seuil : 28 °C) ; Cuisine : 29,5 °C, trop chaud (seuil : 28 °C).');
    // Une mesure que le capteur n'arrive pas à lire : ni oui ni non.
    assert.equal(await demande('Est-ce que le cellier est humide ?'), "Je ne sais pas. Cellier : le capteur n'arrive pas à lire l'humidité.");
    assert.equal(await demande('Température et humidité du cellier'), "Cellier : 12 °C, le capteur n'arrive pas à lire l'humidité.");
    assert.equal(await demande('Est-ce que le salon et le cellier sont humides ?'), "Salon : 45 % d'humidité (seuil : 70 %) ; Cellier : le capteur n'arrive pas à lire l'humidité.");

    await Alerte.replace('airs', 'salon', { minTemperature: 21, maxTemperature: 28, maxHumidity: null });
    assert.equal(await demande('Est-ce que le salon est froid ?'), 'Oui, Salon : 20,4 °C, trop froid (seuil : 21 °C).');
    assert.equal(await demande('Est-ce que le salon est humide ?'), "Salon : 45 % d'humidité (aucun seuil réglé).");

    // La carte se tait : jamais « oui » ni « non » d'après une vieille mesure.
    await passer(2, false);
    assert.equal(await demande('Est-ce que la cuisine est humide ?'), "Je ne sais pas. Cuisine : le capteur ne répond pas en ce moment (à la dernière mesure : 78 % d'humidité).");
    await passer(10, false);
    assert.equal(await demande('Il fait combien dans la cuisine ?'), 'Cuisine : le capteur ne répond plus depuis 12 h (à la dernière mesure : 29,5 °C).');

    // L'API redémarre, la carte ne revient pas : la pièce est encore connue, sa mesure non.
    await Capteur.clear();
    await Alerte.load();
    await Alerte.run();
    assert.equal(await demande('Il fait combien dans la cuisine ?'), 'Cuisine : le capteur ne répond plus depuis 12 h.');
    assert.equal(await demande('Est-ce que la cuisine est humide ?'), 'Je ne sais pas. Cuisine : le capteur ne répond plus depuis 12 h.');

    climat = { salon: [20, 45], cuisine: [20, 50], cellier: [18, 50] };
    await envoyer();
    await Alerte.run();
    assert.equal(await demande('Est-ce que la cuisine est humide ?'), "Non, Cuisine : 50 % d'humidité (seuil : 70 %).");

    assert.equal((await dire('Il fait combien dans le salon ?', INCONNU)).status, 403, 'une voix inconnue ne sait pas ce qui se passe dans la maison');
    assert.equal((await dire('Quelle est la température de la cave ?')).status, 422);
});

test('« où fait-il le plus chaud ? » : la pièce de l’instant, les capteurs muets laissés de côté et nommés', async (t) => {
    alHeure(t, '2030-01-15T11:00:00Z');
    await apprendre(lea, LEA);
    const envoyer = async (card, climat) => {
        const sensors = Object.entries(climat).map(([id, [temperature, humidity, room = id[0].toUpperCase() + id.slice(1)]]) => ({ id, room, temperature, humidity }));
        const res = await fetch(`${url}/api/v1/card/sync`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Card-Key': KEY }, body: JSON.stringify({ protocol: 1, card, lamps: [], sensors }) });
        assert.equal(res.status, 200);
    };
    const demande = async (phrase) => {
        const { status, done, missed, proposal } = await dire(phrase);
        assert.deepEqual([status, missed, proposal], [202, [], undefined], phrase);
        return done;
    };
    Lumos.clear();
    Prise.clear();
    await Capteur.clear();
    await Alerte.load();
    const bas = { salon: [20.4, 45], chambre: [17.5, 60], cellier: [12, null] };
    await envoyer('bas', bas);
    await envoyer('haut', { grenier: [29.5, 78] });
    await Alerte.run();
    assert.equal(await demande('Où fait-il le plus chaud ?'), 'Grenier : 29,5 °C, la plus chaude des 4 pièces mesurées.');
    assert.equal(await demande('Où fait-il le plus froid ?'), 'Cellier : 12 °C, la plus froide des 4 pièces mesurées.');
    assert.equal(await demande('Quelle est la pièce la plus humide ?'), "Grenier : 78 % d'humidité, la plus humide des 3 pièces mesurées. Capteur laissé de côté : Cellier (n'arrive pas à lire l'humidité).");

    // Le grenier se tait : sa vieille mesure, la plus haute, ne compte plus.
    mock.timers.tick(60_000);
    await envoyer('bas', bas);
    assert.equal(await demande('Où fait-il le plus chaud ?'), 'Salon : 20,4 °C, la plus chaude des 3 pièces mesurées. Capteur laissé de côté : Grenier (ne répond pas en ce moment).');
    for (let i = 0; i < 12; i++) {
        mock.timers.tick(60_000);
        await envoyer('bas', bas);
        await Alerte.run();
    }
    assert.match(await demande('Quelle est la pièce la plus humide ?'), /^Chambre : 60 % d'humidité, la plus humide des 2 pièces mesurées\. Capteurs laissés de côté : .*Grenier \(ne répond plus depuis 12 h\)/);

    // Égalité telle qu'elle se lit, puis deux capteurs dans la même pièce.
    await envoyer('bas', { salon: [20.41, 45], chambre: [20.44, 60], cellier: [12, 50] });
    assert.match(await demande('Où fait-il le plus chaud ?'), /^Salon et Chambre : 20,4 °C, les plus chaudes des 3 pièces mesurées\./);
    await envoyer('bas', { salon: [20, 45], chambre: [20, 45], cellier: [20, 45] });
    assert.match(await demande('Où fait-il le plus froid ?'), /^Salon, Chambre et Cellier : 20 °C, pareil dans les 3 pièces\./);
    await envoyer('bas', { salon: [20, 45], fenetre: [23, 45, 'Salon'], cellier: [21, 45] });
    assert.match(await demande('Où fait-il le plus chaud ?'), /^Salon : 23 °C, la plus chaude des 2 pièces mesurées\./);
    await envoyer('bas', { salon: [20, 45] });
    assert.match(await demande('Où fait-il le plus chaud ?'), /^Salon : 20 °C, la seule pièce mesurée en ce moment\./);

    // L'API redémarre et aucune carte ne revient : rien à comparer.
    await Capteur.clear();
    await Alerte.load();
    assert.match(await demande('Où fait-il le plus chaud ?'), /^Je ne sais pas\. Capteurs laissés de côté : .*Grenier \(ne répond plus/);
    assert.equal((await dire('Où fait-il le plus chaud ?', INCONNU)).status, 403);
});

// Un point toutes les 5 minutes, sauf dans les trous ; mesures(minutes depuis le début).
const noterPasse = (id, de, a, mesures, trous = []) => {
    const points = [];
    for (let at = Date.parse(de); at < Date.parse(a); at += 300_000) {
        if (!trous.some(([debut, fin]) => at >= Date.parse(debut) && at < Date.parse(fin))) points.push({ card: 'passe', id, at: new Date(at), ...mesures((at - Date.parse(de)) / 60_000) });
    }
    return mongoose.model('mesures').insertMany(points);
};

test('« combien a-t-il fait cette nuit dans la chambre ? » : le plus bas, le plus haut, leur heure, et les trous', async (t) => {
    alHeure(t, '2030-01-15T10:02:00Z');
    await apprendre(lea, LEA);
    const demande = async (phrase) => {
        const { status, done, missed, proposal } = await dire(phrase);
        assert.deepEqual([status, missed, proposal], [202, [], undefined], phrase);
        return done;
    };
    const aller = (date) => mock.timers.setTime(Date.parse(date));
    const envoyer = async () => {
        const sensors = ['chambre', 'salon', 'cellier', 'grenier'].map((id) => ({ id, room: id[0].toUpperCase() + id.slice(1), temperature: 19, humidity: 50 }));
        const res = await fetch(`${url}/api/v1/card/sync`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Card-Key': KEY }, body: JSON.stringify({ protocol: 1, card: 'passe', lamps: [], sensors }) });
        assert.equal(res.status, 200);
    };
    Lumos.clear();
    Prise.clear();
    await Capteur.clear();
    // À Paris, une heure de plus : la nuit va de 21 h à 7 h en temps universel. Plus froid juste avant et plus chaud juste après : hors de la nuit.
    const NUIT = ['2030-01-14T21:00:00Z', '2030-01-15T07:00:00Z'];
    await noterPasse('chambre', '2030-01-14T20:00:00Z', NUIT[0], () => ({ temperature: 5, humidity: 50 }));
    await noterPasse('chambre', ...NUIT, (m) => ({ temperature: m === 520 ? 16.2 : m === 65 ? 19.5 : 18, humidity: m < 300 ? 50 : 60 }));
    await noterPasse('chambre', NUIT[1], '2030-01-15T10:00:00Z', (m) => ({ temperature: m === 60 ? 25 : 18, humidity: 50 }));
    await noterPasse('salon', ...NUIT, () => ({ temperature: 20, humidity: null }), [['2030-01-15T01:00:00Z', '2030-01-15T02:30:00Z'], ['2030-01-15T04:00:00Z', '2030-01-15T04:05:00Z']]);
    await noterPasse('cellier', '2030-01-14T23:00:00Z', NUIT[1], (m) => ({ temperature: m < 60 ? 12 : 11, humidity: m < 120 ? null : 70 }));
    await envoyer();

    assert.equal(await demande('Combien a-t-il fait cette nuit dans la chambre ?'), 'Cette nuit, de 22 h à 8 h. Chambre : au plus bas 16,2 °C (6 h 40), au plus haut 19,5 °C (23 h 05).');
    assert.equal(await demande('Quelle a été l’humidité de la chambre cette nuit ?'), "Cette nuit, de 22 h à 8 h. Chambre : au plus bas 50 % d'humidité (22 h), au plus haut 60 % d'humidité (3 h).");
    // Un point manquant seul ne se dit pas, un vrai trou si.
    assert.equal(await demande('Combien a-t-il fait cette nuit dans le salon ?'), 'Cette nuit, de 22 h à 8 h. Salon : toujours 20 °C. Pas de mesure de 2 h à 3 h 30.');
    assert.equal(await demande('Température et humidité du salon cette nuit'), "Cette nuit, de 22 h à 8 h. Salon : toujours 20 °C ; aucune mesure d'humidité. Pas de mesure de température de 2 h à 3 h 30.");
    assert.equal(await demande('Température et humidité du cellier cette nuit'), "Cette nuit, de 22 h à 8 h. Cellier : au plus bas 11 °C (1 h), au plus haut 12 °C (minuit) ; toujours 70 % d'humidité. Pas de mesure de température de 22 h à minuit. Pas de mesure d'humidité de 22 h à 2 h.");
    assert.equal(await demande('Combien a-t-il fait cette nuit dans le grenier et dans la chambre ?'), 'Cette nuit, de 22 h à 8 h. Grenier : aucune mesure de température. Chambre : au plus bas 16,2 °C (6 h 40), au plus haut 19,5 °C (23 h 05).');
    // Aujourd'hui, le point en cours compris.
    assert.equal(await demande('Combien a-t-il fait aujourd’hui dans la chambre ?'), "Aujourd'hui, depuis minuit. Chambre : au plus bas 16,2 °C (6 h 40), au plus haut 25 °C (9 h).");
    assert.match(await demande('Combien a-t-il fait aujourd’hui dans le grenier ?'), /Grenier : toujours 19 °C\. Pas de mesure de minuit à 11 h\.$/);

    // L'API redémarre et la carte ne revient pas : le passé reste.
    await Alerte.run();
    for (const id of ['chambre', 'salon', 'cellier', 'grenier']) Capteur.forget('passe', id);
    assert.match(await demande('Combien a-t-il fait cette nuit dans la chambre ?'), /Chambre : au plus bas 16,2 °C \(6 h 40\)/);

    // À 23 h 30, la dernière nuit finie ; à 2 h, celle en cours, et la carte muette depuis.
    aller('2030-01-15T22:30:00Z');
    assert.match(await demande('Combien a-t-il fait la nuit dernière dans la chambre ?'), /^Cette nuit, de 22 h à 8 h\. Chambre : au plus bas 16,2 °C/);
    await noterPasse('chambre', '2030-01-15T21:00:00Z', '2030-01-16T00:00:00Z', () => ({ temperature: 17 }), ['21:10', '21:40', '22:10', '22:40'].map((debut) => [`2030-01-15T${debut}:00Z`, `2030-01-15T${debut.slice(0, 3)}${Number(debut.slice(3)) + 10}:00Z`]));
    aller('2030-01-16T01:00:00Z');
    assert.equal(await demande('Combien a-t-il fait cette nuit dans la chambre ?'), 'Cette nuit, depuis 22 h. Chambre : toujours 17 °C. Pas de mesure de 22 h 10 à 22 h 20, de 22 h 40 à 22 h 50, de 23 h 10 à 23 h 20 et 2 autres fois.');
    aller('2030-01-16T02:00:00Z');
    assert.match(await demande('Combien a-t-il fait aujourd’hui dans la chambre ?'), /^Aujourd'hui, depuis minuit\. Chambre : toujours 17 °C\. Pas de mesure depuis 1 h\.$/);

    // Le passage à l'heure d'été : une nuit de neuf heures, sans trou inventé.
    aller('2030-03-31T09:00:00Z');
    await noterPasse('chambre', '2030-03-30T21:00:00Z', '2030-03-31T06:00:00Z', () => ({ temperature: 18 }));
    assert.equal(await demande('Combien a-t-il fait cette nuit dans la chambre ?'), 'Cette nuit, de 22 h à 8 h. Chambre : toujours 18 °C.');

    assert.equal((await dire('Combien a-t-il fait cette nuit dans la chambre ?', INCONNU)).status, 403);
});

test('« est-ce qu’il a fait froid cette nuit ? » et « combien a-t-il fait hier ? » : d’après les seuils réglés, trous dits', async (t) => {
    alHeure(t, '2030-01-15T10:02:00Z');
    await apprendre(lea, LEA);
    const demande = async (phrase) => {
        const { status, done, missed, proposal } = await dire(phrase);
        assert.deepEqual([status, missed, proposal], [202, [], undefined], phrase);
        return done;
    };
    Lumos.clear();
    Prise.clear();
    await Capteur.clear();
    await Alerte.clear();
    // À Paris, une heure de plus : hier va du 13 à 23 h au 14 à 23 h en temps universel, la nuit du 14 à 21 h au 15 à 7 h.
    const [HIER, MINUIT, NUIT, MATIN] = ['2030-01-13T23:00:00Z', '2030-01-14T23:00:00Z', '2030-01-14T21:00:00Z', '2030-01-15T07:00:00Z'];
    // La veille et ce matin, bien plus froids : hors de tout ce qui est demandé.
    await noterPasse('chambre', '2030-01-13T20:00:00Z', HIER, () => ({ temperature: 2, humidity: 99 }));
    await noterPasse('chambre', HIER, NUIT, (m) => ({ temperature: m === 600 ? 30 : 20, humidity: 50 }));
    // Froid de 4 h à 6 h 30.
    await noterPasse('chambre', NUIT, MATIN, (m) => ({ temperature: m === 430 ? 13.2 : m >= 360 && m < 510 ? 14 : 18, humidity: 50 }));
    // Trois fois trop humide ; un point manquant seul ne coupe pas le deuxième moment.
    await noterPasse('salon', NUIT, MATIN, (m) => ({ temperature: 20, humidity: (m >= 60 && m < 90) || (m >= 120 && m < 180) || m >= 570 ? 80 : 50 }), [['2030-01-14T23:30:00Z', '2030-01-14T23:35:00Z']]);
    await noterPasse('cellier', NUIT, MATIN, () => ({ temperature: 16 }), [['2030-01-15T01:00:00Z', '2030-01-15T02:30:00Z']]);
    const sensors = ['chambre', 'salon', 'cellier', 'grenier'].map((id) => ({ id, room: id[0].toUpperCase() + id.slice(1), temperature: 19, humidity: 50 }));
    const res = await fetch(`${url}/api/v1/card/sync`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Card-Key': KEY }, body: JSON.stringify({ protocol: 1, card: 'passe', lamps: [], sensors }) });
    assert.equal(res.status, 200);
    await Alerte.run();

    const FROID = 'Chambre : trop froid de 4 h à 6 h 30, au plus bas 13,2 °C (5 h 10), seuil : 15 °C.';
    assert.equal(await demande('Est-ce qu’il a fait froid cette nuit dans la chambre ?'), `Oui. Cette nuit, de 22 h à 8 h. ${FROID}`);
    assert.equal(await demande('Est-ce qu’il a fait froid cette nuit dans le salon ?'), 'Non. Cette nuit, de 22 h à 8 h. Salon : au plus bas 20 °C (22 h), seuil : 15 °C.');
    assert.equal(await demande('Est-ce que le salon a été humide cette nuit ?'), "Oui. Cette nuit, de 22 h à 8 h. Salon : trop humide 3 fois, 2 h en tout : de 23 h à 23 h 30, de minuit à 1 h et de 7 h 30 à 8 h, au plus haut 80 % d'humidité (23 h), seuil : 70 %.");
    // Un trou : le plus froid y était peut-être. Aucune mesure : on ne sait pas.
    assert.equal(await demande('Est-ce qu’il a fait froid cette nuit dans le cellier ?'), "Pas d'après les mesures. Cette nuit, de 22 h à 8 h. Cellier : au plus bas 16 °C (22 h), seuil : 15 °C. Pas de mesure de 2 h à 3 h 30.");
    assert.equal(await demande('Est-ce qu’il a fait froid cette nuit dans le grenier ?'), 'Je ne sais pas. Cette nuit, de 22 h à 8 h. Grenier : aucune mesure de température.');
    assert.equal(await demande('Est-ce qu’il a fait froid cette nuit dans le grenier et dans le salon ?'), "Pas d'après les mesures. Cette nuit, de 22 h à 8 h. Grenier : aucune mesure de température. Salon : au plus bas 20 °C (22 h), seuil : 15 °C.");
    assert.match(await demande('Est-ce qu’il a fait froid cette nuit dans la maison ?'), /^Oui\. .*Chambre : trop froid.*Grenier : aucune mesure/);

    assert.equal(await demande('Combien a-t-il fait hier dans la chambre ?'), 'Hier, de minuit à minuit. Chambre : au plus bas 18 °C (22 h), au plus haut 30 °C (10 h).');
    assert.equal(await demande('Est-ce qu’il a fait chaud hier dans la chambre ?'), 'Oui. Hier, de minuit à minuit. Chambre : trop chaud de 10 h à 10 h 05, au plus haut 30 °C (10 h), seuil : 28 °C.');
    assert.match(await demande('Combien a-t-il fait hier dans le cellier ?'), /^Hier, de minuit à minuit\. Cellier : toujours 16 °C\. Pas de mesure de minuit à 22 h\.$/);
    assert.match(await demande('Est-ce qu’il a fait froid aujourd’hui dans la chambre ?'), /^Oui\. Aujourd'hui, depuis minuit\. Chambre : trop froid de 4 h à 6 h 30, .* Pas de mesure de 8 h à 11 h\.$/);

    // Les seuils réglés comptent, ceux d'aujourd'hui.
    await Alerte.replace('passe', 'chambre', { minTemperature: 13, maxTemperature: 28, maxHumidity: null });
    assert.match(await demande('Est-ce qu’il a fait froid cette nuit dans la chambre ?'), /^Non\. .*au plus bas 13,2 °C \(5 h 10\), seuil : 13 °C\.$/);
    assert.equal(await demande('Est-ce que la chambre a été humide cette nuit ?'), "Cette nuit, de 22 h à 8 h. Chambre : au plus haut 50 % d'humidité (22 h), aucun seuil réglé.");
    // Encore en cours : « depuis ».
    await Alerte.replace('passe', 'chambre', { minTemperature: 19.5, maxTemperature: 28, maxHumidity: null });
    assert.match(await demande('Est-ce qu’il a fait froid aujourd’hui dans la chambre ?'), /trop froid 2 fois, 8 h 02 en tout : de minuit à 8 h et depuis 11 h, /);

    // L'API redémarre et la carte ne revient pas : le passé et les seuils restent.
    for (const { id } of sensors) Capteur.forget('passe', id);
    await Alerte.replace('passe', 'chambre', { minTemperature: 15, maxTemperature: 28, maxHumidity: null });
    assert.equal(await demande('Est-ce qu’il a fait froid cette nuit dans la chambre ?'), `Oui. Cette nuit, de 22 h à 8 h. ${FROID}`);

    // Hier au passage à l'heure d'été : 23 heures, sans trou inventé.
    mock.timers.setTime(Date.parse('2030-04-01T09:00:00Z'));
    await noterPasse('chambre', '2030-03-30T23:00:00Z', '2030-03-31T22:00:00Z', () => ({ temperature: 18 }));
    assert.equal(await demande('Est-ce qu’il a fait froid hier dans la chambre ?'), 'Non. Hier, de minuit à minuit. Chambre : au plus bas 18 °C (minuit), seuil : 15 °C.');
    assert.equal((await dire('Est-ce qu’il a fait froid cette nuit dans la chambre ?', INCONNU)).status, 403);
});

test('demander ce qui s’est passé : aujourd’hui, hier ou en mon absence', () => {
    const periode = (phrase) => { const { about, period, type, isAsked } = understand(phrase, MAISON); return about === 'journal' ? period : type === 'refused' && isAsked ? 'à redire' : type; };
    for (const [attendu, phrases] of Object.entries({
        today: ['Qu’est-ce qui s’est passé aujourd’hui ?', 'qu’est-ce qu’il s’est passé aujourd’hui', 'que s’est-il passé aujourd’hui', 'Qu’est-ce qui c’est passé aujourd’hui ?', 'dis-moi ce qui s’est passé aujourd’hui', 'raconte-moi ce qui s’est passé aujourd’hui',
            'qu’est-ce que la maison a fait aujourd’hui', 'qu’a fait la maison aujourd’hui', 'quoi de neuf aujourd’hui', 'est-ce qu’il s’est passé quelque chose aujourd’hui', 'aujourd’hui, qu’est-ce qui s’est passé', 'qu’est-ce qui s’est passé dans la maison aujourd’hui',
            'raconte-moi la journée', 'résume la journée', 'fais-moi le résumé de la journée', 'qu’est-ce qui s’est passé dans la journée', 'qu’est-ce que tu as fait aujourd’hui',
            'Et ce qui s’est passé au jour de lui', 'est-ce qui s’est passé quelque chose aujourd’hui', 'Qu’est-ce que la maison à faire aujourd’hui'],
        yesterday: ['Qu’est-ce qui s’est passé hier ?', 'que s’est-il passé à la maison hier', 'raconte-moi la journée d’hier', 'Qu’est-ce qui s’est passé d’hier'],
        away: ['Qu’est-ce qui s’est passé en mon absence ?', 'que s’est-il passé pendant mon absence', 'qu’est-ce que la maison a fait en mon absence', 'qu’est-ce qui s’est passé pendant que j’étais parti', 'qu’est-ce qui s’est passé quand je n’étais pas là',
            'quoi de neuf depuis mon départ', 'en mon absence, que s’est-il passé', 's’est-il passé quelque chose en notre absence', 'qu’est-il arrivé pendant notre absence', 'Que s’était passé pendant mon absence', 'qu’est-ce qui s’est passé à mon absence', 'Est-ce que la maison a fait en mon absence'],
        // Rien de dit, un autre moment ou un autre lieu : pas de réponse à côté, et la seconde écoute ne peut donner qu'une réponse.
        'à redire': ['Qu’est-ce qui s’est passé ?', 'qu’est-ce qui s’est passé au travail aujourd’hui', 'que s’est-il passé lundi', 'qu’est-ce qui s’est passé avant-hier', 'quoi de neuf', 'qu’est-ce qui s’est passé en mon absence au bureau'],
        refused: ['il s’est passé quelque chose', 'la journée', 'j’ai passé une bonne journée', 'aujourd’hui', 'en mon absence', 'raconte-moi une histoire', 'ça s’est bien passé aujourd’hui', 'la maison a fait des travaux', 'c’était hier', 'la maison a fait du bruit aujourd’hui', 'mode absence hier', 'pendant que j’étais parti'],
    })) for (const phrase of phrases) assert.equal(periode(phrase), attendu, phrase);
    assert.equal(comprendre('Quoi de neuf aujourd’hui', { ...MAISON, ambiances: [{ id: 'neuf', name: 'Quoi de neuf aujourd’hui' }] }), 'neuf', 'le nom d’une ambiance passe avant');
});

test('demander si quelqu’un est passé, et où : une question sur l’absence, jamais un ordre', () => {
    const maison = { ...CAPTEURS, sensors: [...CAPTEURS.sensors, capteur('Bureau', 20, { measures: {} })] };
    const lire = (phrase) => {
        const { type, about, asked, sensors, isAsked } = understand(phrase, maison);
        return about === 'visits' ? [asked, ...(sensors ?? []).map(({ room }) => room)].join(' ') : type === 'refused' && isAsked ? 'à redire' : type;
    };
    for (const [attendu, phrases] of Object.entries({
        any: ['Est-ce que quelqu’un est passé en mon absence ?', 'quelqu’un est-il passé en mon absence', 'est-ce que quelqu’un est venu pendant mon absence', 'est-ce que quelqu’un est entré chez moi en mon absence', 'en mon absence, est-ce que quelqu’un est passé',
            'est-ce que quelqu’un est passé', 'est-ce que quelqu’un est passé en mon absence, et où', 'est-ce que quelqu’un est passé à la maison pendant que j’étais parti', 'dis-moi si quelqu’un est passé en mon absence', 'est-il passé quelqu’un en mon absence',
            'est-ce qu’il y a eu quelqu’un en mon absence', 'y a-t-il eu du passage en mon absence', 'y a-t-il eu une visite pendant mon absence', 'est-ce que j’ai eu de la visite en mon absence', 'est-ce que tu as vu quelqu’un en mon absence', 'as-tu vu quelqu’un depuis mon départ',
            'dis-moi s’il y a eu quelqu’un en mon absence', 'est-ce que des gens sont venus en mon absence', 'est-ce que quelqu’un est passé quand je n’étais pas là',
            'Est-ce que quelqu’un est passé dans mon absence?', 'Est-ce que quelqu’un est passé en en absence?', 'Y a-t-il quelqu’un en mon absence', 'Est-il quelqu’un en mon absence'],
        who: ['Qui est passé en mon absence ?', 'qui est venu pendant mon absence', 'qui est-ce qui est passé en mon absence', 'dis-moi qui est passé en mon absence'],
        where: ['Où est-ce que quelqu’un est passé en mon absence ?', 'dans quelle pièce est-ce que quelqu’un est passé', 'dans quelles pièces quelqu’un est passé en mon absence', 'où quelqu’un est-il passé en mon absence', 'par où est passé quelqu’un', 'Dans quelle pièce est-ce que quelqu’un dépassé?', 'Dans quelle pièce est-ce que quelqu’un n’est passé?'],
        when: ['À quelle heure est-ce que quelqu’un est passé ?', 'quand est-ce que quelqu’un est passé en mon absence', 'quand quelqu’un est-il venu', 'À quelle heure est-ce que quelqu’un de passait'],
        'any Entrée': ['est-ce que quelqu’un est passé dans l’entrée en mon absence', 'est-ce que quelqu’un est passé en mon absence dans l’entrée', 'en mon absence, quelqu’un est-il passé dans l’entrée'],
        'any Entrée Bureau': ['est-ce que quelqu’un est passé dans l’entrée et dans le bureau en mon absence'],
        // Un autre moment, une pièce sans capteur de présence, un constat : la seconde écoute ne peut donner qu'une réponse.
        'à redire': ['est-ce que quelqu’un est passé hier', 'est-ce que quelqu’un est passé cette nuit', 'est-ce que quelqu’un est passé dans le salon', 'est-ce que quelqu’un est passé au bureau de poste', 'quelqu’un est passé en mon absence', 'quelqu’un est passé',
            'est-ce que quelqu’un est passé éteins tout', 'est-ce que le facteur est passé', 'est-ce que quelqu’un va passer', 'est-ce que quelqu’un', 'qui est passé éteindre le salon', 'quelqu’un a éteint le salon'],
        refused: ['en mon absence, éteins le salon', 'le facteur est passé', 'personne n’est passé en mon absence', 'je suis passé au salon', 'passe en mon absence'],
    })) for (const phrase of phrases) assert.equal(lire(phrase), attendu, phrase);
    assert.match(understand('est-ce que quelqu’un est passé dans le salon', maison).reason, /^Pas de capteur de présence de ce nom\. Les pièces : .*Entrée/);
    assert.match(understand('est-ce que quelqu’un est passé hier', maison).reason, /que pendant une absence/);
});

test('demander s’il y a quelqu’un en ce moment : une question, jamais un ordre', () => {
    const vu = (room) => capteur(room, undefined, { measures: { presence: false } });
    const maison = { ...PIECES, sensors: [vu('Salon'), vu('Chambre'), vu('Salle de bain'), vu('Entrée'), capteur('Bureau', 20, { measures: {} }), capteur('Cave', 12, { measures: { temperature: 12 } })] };
    const lire = (phrase) => {
        const { type, about, asked, sensors, isAsked } = understand(phrase, maison);
        return about === 'presence' ? [asked, ...(sensors ?? []).map(({ room }) => room)].join(' ') : about ?? (type === 'refused' && isAsked ? 'à redire' : type);
    };
    for (const [attendu, phrases] of Object.entries({
        any: ['Y a-t-il quelqu’un ?', 'y a-t-il quelqu’un dans la maison', 'est-ce qu’il y a quelqu’un à la maison', 'est-ce qu’il y a quelqu’un chez moi en ce moment', 'est-ce que quelqu’un est là', 'est-ce qu’il y a encore quelqu’un ici', 'est-ce qu’il y a du monde à la maison',
            'dis-moi s’il y a quelqu’un à la maison', 'est-ce que tu vois quelqu’un', 'à la maison, est-ce qu’il y a quelqu’un', 'est-ce que la maison est occupée', 'Et a-t-il quelqu’un à la maison', 'Est-il quelqu’un dans la maison', 'est-ce qu’il y a un intrus dans la maison'],
        'any Salon': ['Y a-t-il quelqu’un dans le salon ?', 'est-ce qu’il y a quelqu’un dans le salon', 'est-ce qu’il y a quelqu’un dans le salon en ce moment', 'est-ce que quelqu’un est dans le salon', 'quelqu’un est-il dans le salon', 'est-ce que quelqu’un est encore au salon', 'dans le salon, y a-t-il quelqu’un',
            'est-ce que le salon est occupé', 'le salon est-il occupé', 'vois-tu quelqu’un dans le salon', 'peux-tu me dire s’il y a quelqu’un dans le salon, s’il te plaît'],
        'any Salle de bain': ['est-ce qu’il y a quelqu’un dans la salle de bain', 'est-ce que la salle de bain est occupée'], 'any Entrée': ['y a-t-il quelqu’un dans l’entrée'], 'any Bureau': ['y a-t-il quelqu’un dans le bureau'],
        'any Salon Chambre': ['y a-t-il quelqu’un dans le salon et dans la chambre'],
        none: ['est-ce qu’il n’y a personne', 'est-ce que la maison est vide', 'la maison est-elle vide', 'n’y a-t-il personne à la maison', 'est-ce qu’il n’y a plus personne à la maison'],
        'none Chambre': ['est-ce que la chambre est vide', 'est-ce qu’il n’y a personne dans la chambre', 'dis-moi si la chambre est vide'],
        where: ['Où y a-t-il quelqu’un ?', 'où est-ce qu’il y a quelqu’un', 'dans quelle pièce y a-t-il quelqu’un', 'dans quelles pièces est-ce qu’il y a quelqu’un', 'quelles pièces sont occupées'],
        who: ['Qui est là ?', 'qui est à la maison'], 'who Salon': ['qui est dans le salon', 'qui y a-t-il dans le salon'],
        // Au passé, c'est l'absence.
        visits: ['y a-t-il quelqu’un en mon absence', 'est-ce qu’il y a eu quelqu’un dans l’entrée en mon absence', 'est-ce que quelqu’un est passé'],
        // Un lieu sans capteur de présence, un autre moment, un constat, un ordre au bout.
        'à redire': ['y a-t-il quelqu’un dans la cave', 'y a-t-il quelqu’un dans la cuisine', 'y a-t-il quelqu’un à la porte', 'y a-t-il quelqu’un dans le ballon', 'y a-t-il quelqu’un dans le salon hier', 'il y a quelqu’un', 'il y a quelqu’un dans le salon', 'quelqu’un est dans le salon', 'il n’y a personne', 'il n’y a personne dans la chambre',
            'y a-t-il quelqu’un dans le salon éteins tout', 'est-ce qu’il y a quelqu’un dans le salon et éteins la chambre', 'y a-t-il quelqu’un qui dort', 'est-ce que quelqu’un est malade', 'est-ce que la ligne est occupée', 'est-ce que le bac est vide', 'est-ce que quelqu’un', 'quelqu’un', 'dans quelle pièce est-ce que quelqu’un est', 'quand il y a quelqu’un dans le salon'],
        refused: ['il y a quelqu’un à la porte', 'le salon est vide', 'personne', 's’il y a quelqu’un allume le salon', 'je suis dans le salon', 'vide le salon', 'il y a quelqu’un dans le salon éteins tout'],
    })) for (const phrase of phrases) assert.equal(lire(phrase), attendu, phrase);
    assert.match(understand('y a-t-il quelqu’un dans la cave', maison).reason, /^Pas de capteur de présence de ce nom\. Les pièces : Salon, .*Bureau\.$/);
    assert.match(understand('y a-t-il quelqu’un dans le salon', { ...maison, sensors: [] }).reason, /^Aucun capteur de présence/);
    assert.match(understand('il y a quelqu’un dans le salon', maison).reason, /est-ce qu’il y a quelqu’un dans le salon/);
    assert.equal(comprendre('Y a-t-il quelqu’un', { ...maison, ambiances: [{ id: 'fete', name: 'Y a-t-il quelqu’un' }] }), 'fete', 'le nom d’une ambiance passe avant');
});

test('demander si la fenêtre d’une pièce est ouverte : une question, jamais un ordre', () => {
    const maison = { ...CAPTEURS, sensors: [...CAPTEURS.sensors, capteur('Bureau', 20, { measures: {} })] };
    const lire = (phrase) => {
        const { type, about, asked, sensors, only, isAsked } = understand(phrase, maison);
        if (type === 'question') return [about === 'windows' ? 'fenêtre' : `${about} ${only}`, asked, ...(sensors ?? []).map(({ room }) => room)].filter(Boolean).join(' ');
        return type === 'refused' && isAsked ? 'à redire' : type;
    };
    for (const [attendu, phrases] of Object.entries({
        'fenêtre any Salon': ['Est-ce que la fenêtre du salon est ouverte ?', 'est-ce que la fenêtre du salon est restée ouverte', 'est-ce que la fenêtre est ouverte dans le salon', 'la fenêtre du salon est-elle ouverte', 'est-ce qu’une fenêtre est ouverte dans le salon', 'est-ce que la fenêtre du salon est toujours ouverte',
            'y a-t-il une fenêtre ouverte dans le salon', 'est-ce qu’il y a une fenêtre du salon qui est restée ouverte', 'est-ce que j’ai laissé la fenêtre du salon ouverte', 'est-ce que j’ai laissé une fenêtre ouverte dans le salon', 'est-ce que j’ai oublié de fermer la fenêtre du salon', 'ai-je une fenêtre ouverte dans le salon',
            'dis-moi si la fenêtre du salon est ouverte', 'dans le salon, est-ce que la fenêtre est ouverte', 'est-ce que les fenêtres du salon sont ouvertes', 'est-ce que la porte-fenêtre du salon est ouverte', 'peux-tu me dire si la fenêtre du salon est encore ouverte, s’il te plaît',
            'La fenêtre du salon n’est-elle ouverte?', 'La fenêtre du salon m’est-elle ouverte?', 'La fenêtre du salon était-elle ouverte', 'Et moi, si la fenêtre du salon est ouverte'],
        'fenêtre Salon': ['quelle fenêtre est ouverte dans le salon'],
        'fenêtre well Chambre': ['Est-ce que la fenêtre de la chambre est fermée ?', 'est-ce que la fenêtre de la chambre est bien fermée', 'la fenêtre de la chambre est-elle fermée', 'est-ce que toutes les fenêtres de la chambre sont fermées', 'Est-ce que la fenêtre de la chambre fermée', 'Et que la fenêtre de la chambre est fermée'],
        'fenêtre any Salle de bain': ['est-ce que la fenêtre de la salle de bain est ouverte'], 'fenêtre any Bureau': ['est-ce que la fenêtre du bureau est ouverte'], 'fenêtre any Chambre d’amis': ['est-ce que la fenêtre de la chambre d’amis est ouverte'],
        'fenêtre any Salon Chambre': ['est-ce que les fenêtres du salon et de la chambre sont ouvertes'],
        'alerts drop any': ['est-ce que la fenêtre est ouverte', 'est-ce que les fenêtres de la maison sont ouvertes', 'est-ce que j’ai laissé une fenêtre ouverte à la maison'],
        'alerts drop well': ['est-ce que les fenêtres de la maison sont fermées'],
        // Une pièce sans capteur de température, un constat : la seconde écoute ne peut donner qu'une réponse.
        'à redire': ['est-ce que la fenêtre de la voiture est ouverte', 'est-ce que la fenêtre du garage est ouverte', 'est-ce que la fenêtre de l’entrée est ouverte', 'la fenêtre du salon est ouverte', 'la fenêtre de la chambre est fermée',
            'est-ce que la fenêtre du salon', 'est-ce que la fenêtre du salon est cassée', 'est-ce que la fenêtre du salon est ouverte éteins tout', 'est-ce que la fenêtre est ouverte dans le salon et éteins la chambre', 'est-ce que la fenêtre du salon est ouverte et ouvre la porte'],
        refused: ['ouvre la fenêtre du salon', 'ferme la fenêtre du salon', 'ferme la fenêtre de la chambre', 'j’ai ouvert la fenêtre du salon', 'j’ai laissé la fenêtre du salon ouverte', 'si la fenêtre du salon est ouverte', 'la fenêtre du salon', 'la fenêtre de la voiture est ouverte'],
    })) for (const phrase of phrases) assert.equal(lire(phrase), attendu, phrase);
    assert.match(understand('est-ce que la fenêtre de l’entrée est ouverte', maison).reason, /^Pas de capteur de température de ce nom\. Les pièces : Salon, /);
    assert.match(understand('est-ce que la fenêtre du salon est ouverte', { ...maison, sensors: [] }).reason, /^Aucun capteur de température/);
    assert.match(understand('la fenêtre du salon est ouverte', maison).reason, /est-ce que la fenêtre du salon est ouverte/);
    assert.equal(comprendre('Est-ce que la fenêtre du salon est ouverte', { ...maison, ambiances: [{ id: 'air', name: 'Est-ce que la fenêtre du salon est ouverte' }] }), 'air', 'le nom d’une ambiance passe avant');
});

test('demander si une fenêtre est restée ouverte cette nuit, aujourd’hui ou hier : une question, jamais un ordre', () => {
    const maison = { ...CAPTEURS, sensors: [...CAPTEURS.sensors, capteur('Bureau', 20, { measures: {} })] };
    const lire = (phrase) => {
        const { type, about, asked, span, sensors, isAsked } = understand(phrase, maison);
        if (about === 'windows') return [span, asked, sensors.length > 3 ? 'partout' : sensors.map(({ room }) => room).join(' ')].filter(Boolean).join(' ');
        return about ?? (type === 'refused' && isAsked ? 'à redire' : type);
    };
    for (const [attendu, phrases] of Object.entries({
        'night any Salon': ['Est-ce que la fenêtre du salon est restée ouverte cette nuit ?', 'est-ce que cette nuit la fenêtre du salon est restée ouverte', 'cette nuit, est-ce que la fenêtre du salon est restée ouverte', 'cette nuit, la fenêtre du salon est-elle restée ouverte',
            'la fenêtre du salon est-elle restée ouverte la nuit dernière', 'est-ce que la fenêtre est restée ouverte cette nuit dans le salon', 'est-ce que la fenêtre du salon est restée ouverte toute la nuit', 'est-ce que la fenêtre du salon est restée ouverte pendant la nuit',
            'est-ce que la fenêtre du salon est restée ouverte toute la nuit dernière', 'est-ce que la fenêtre du salon était ouverte cette nuit', 'la fenêtre du salon était-elle ouverte cette nuit', 'est-ce que la fenêtre du salon a été ouverte cette nuit', 'la fenêtre du salon a-t-elle été ouverte cette nuit',
            'est-ce que j’ai laissé la fenêtre du salon ouverte cette nuit', 'ai-je laissé la fenêtre du salon ouverte cette nuit', 'est-ce qu’on a oublié de fermer la fenêtre du salon cette nuit', 'y a-t-il eu une fenêtre ouverte dans le salon cette nuit', 'est-ce qu’il y avait une fenêtre ouverte dans le salon cette nuit',
            'est-ce qu’une fenêtre est restée ouverte dans le salon cette nuit', 'dis-moi si la fenêtre du salon est restée ouverte cette nuit, s’il te plaît', 'dans le salon, est-ce que la fenêtre est restée ouverte cette nuit', 'est-ce que les fenêtres du salon sont restées ouvertes cette nuit'],
        'today any Chambre': ['Est-ce que la fenêtre de la chambre est restée ouverte aujourd’hui ?', 'est-ce que la fenêtre de la chambre est restée ouverte toute la journée', 'aujourd’hui, est-ce que la fenêtre de la chambre est restée ouverte', 'est-ce que la fenêtre de la chambre est restée ouverte dans la journée'],
        'yesterday any Salle de bain': ['Est-ce que la fenêtre de la salle de bain est restée ouverte hier ?', 'la fenêtre de la salle de bain était-elle ouverte hier', 'est-ce que la fenêtre de la salle de bain est restée ouverte toute la journée d’hier', 'hier, est-ce que la fenêtre de la salle de bain était ouverte'],
        'night well Chambre': ['Est-ce que la fenêtre de la chambre est restée fermée cette nuit ?', 'est-ce que la fenêtre de la chambre est bien restée fermée cette nuit', 'la fenêtre de la chambre est-elle restée fermée cette nuit', 'est-ce que la fenêtre de la chambre était bien fermée cette nuit'],
        'night any Salon Chambre': ['est-ce que les fenêtres du salon et de la chambre sont restées ouvertes cette nuit'],
        'night any Bureau': ['est-ce que la fenêtre du bureau est restée ouverte cette nuit'],
        'night any partout': ['Est-ce qu’une fenêtre est restée ouverte cette nuit ?', 'est-ce que la fenêtre est restée ouverte cette nuit', 'est-ce qu’une fenêtre est restée ouverte cette nuit dans la maison', 'est-ce que j’ai laissé une fenêtre ouverte cette nuit'],
        'night partout': ['quelle fenêtre est restée ouverte cette nuit'],
        'night well partout': ['est-ce que les fenêtres sont restées fermées cette nuit'],
        // Maintenant, ou la nuit passée ? Un autre moment, une autre fenêtre, un constat, une phrase coupée ou qui continue.
        'à redire': ['est-ce que la fenêtre du salon est ouverte cette nuit', 'est-ce que la fenêtre du salon est fermée cette nuit', 'la fenêtre du salon est restée ouverte cette nuit', 'la fenêtre est restée ouverte hier', 'est-ce que la fenêtre du salon est restée ouverte hier soir', 'est-ce que la fenêtre du salon est restée ouverte avant-hier',
            'est-ce que la fenêtre du salon est restée ouverte ce matin', 'est-ce que la fenêtre du salon est restée ouverte lundi', 'est-ce que la fenêtre de la voiture est restée ouverte cette nuit', 'est-ce que la fenêtre du garage est restée ouverte hier', 'est-ce que la fenêtre du salon cette nuit', 'est-ce que la fenêtre du salon est cassée cette nuit',
            'est-ce que la fenêtre du salon est restée ouverte cette nuit éteins tout', 'est-ce que la fenêtre du salon est restée ouverte cette nuit et ouvre la porte', 'est-ce que la porte du garage est restée ouverte cette nuit'],
        refused: ['ouvre la fenêtre du salon cette nuit', 'ferme la fenêtre du salon cette nuit', 'j’ai laissé la fenêtre du salon ouverte cette nuit', 'laisse la fenêtre du salon ouverte cette nuit', 'si la fenêtre du salon est restée ouverte cette nuit'],
    })) for (const phrase of phrases) assert.equal(lire(phrase), attendu, phrase);
    assert.match(understand('est-ce que la fenêtre du salon est ouverte cette nuit', maison).reason, /est restée ouverte cette nuit/);
    assert.match(understand('est-ce que la fenêtre du salon est restée ouverte hier soir', maison).reason, /« cette nuit », « aujourd’hui » ou « hier »/);
    assert.match(understand('est-ce que la fenêtre du garage est restée ouverte hier', maison).reason, /^Pas de capteur de température de ce nom/);
    assert.match(understand('est-ce que la fenêtre du salon est restée ouverte hier', { ...maison, sensors: [] }).reason, /^Aucun capteur de température/);
    // Le reste du passé ne change pas.
    assert.equal(understand('est-ce qu’il y a eu de l’humidité cette nuit dans la salle de bain', { ...maison, sensors: [capteur('Salle de bain', 20, { measures: { temperature: 20, humidity: 60 } })] }).about, 'climate');
});

test('demander l’air d’une pièce n’allume ni n’éteint rien, prises comprises', async () => {
    await apprendre(lea, LEA);
    carte.feel('salle-de-bain', { humidity: 90 });
    await carte.sync();
    const avant = JSON.stringify([carte.lamps, carte.plugs]);
    for (const phrase of ['Est-ce que la salle de bain est humide ?', 'Il fait combien dans la chambre ?', 'Est-ce qu’il fait chaud dans le salon ?', 'Où fait-il le plus chaud ?', 'Quelle est la pièce la plus humide ?', 'Combien a-t-il fait cette nuit dans la chambre ?', 'Combien a-t-il fait aujourd’hui dans le salon ?', 'Est-ce qu’il a fait froid cette nuit dans la chambre ?', 'Est-ce que la salle de bain a été humide hier ?', 'Est-ce que la fenêtre de la chambre est restée ouverte cette nuit ?']) assert.equal((await dire(phrase)).status, 202, phrase);
    await carte.sync();
    assert.equal(JSON.stringify([carte.lamps, carte.plugs]), avant);
    assert.ok([...Lumos.findAll(), ...Prise.findAll()].every(({ wanted }) => wanted === null));
    assert.deepEqual(Minuterie.findAll(), []);
});

test('un enregistrement illisible, trop long ou vide est refusé', async () => {
    await apprendre(lea, LEA);
    const coupe = wav().subarray(0, 4000);
    for (const [nom, corps, status, type] of [
        ['pas un WAV', Buffer.from('x'.repeat(100)), 400], ['vide', Buffer.from('RIFF'), 400], ['sans données', wav().subarray(0, 36), 400],
        ['stéréo', wav({ canaux: 2 }), 400], ['44,1 kHz', wav({ taux: 44100 }), 400], ['8 bits', wav({ bits: 8 }), 400],
        ['compressé', wav({ format: 85 }), 400], ['autre type', wav(), 400, 'audio/webm'], ['JSON', '{}', 400, 'application/json'],
        ['11 secondes', wav({ secondes: 11 }), 413], ['énorme', wav({ secondes: 60 }), 413],
        ['silence', wav({ volume: 0 }), 422], ['souffle', wav({ volume: 0.002 }), 422], ['coupé trop tôt', coupe, 422],
    ]) {
        for (const chemin of ['/ordre', '/phrases']) {
            const res = await appeler('POST', chemin, { corps, type });
            assert.equal(res.status, status, `${nom} ${chemin}`);
        }
    }
    assert.equal((await lire(lea)).learned, 5);
});

test('sans connexion valable : rien ne s’apprend, ne s’efface ni ne se commande', async () => {
    await apprendre(lea, LEA);
    entendu = { text: 'Allume le plafonnier', print: LEA };
    for (const entetes of [{}, jeton(lea, { expiresAt: Date.now() - 1 }), jeton(lea, {}, 'autre-secret'), { 'X-Card-Key': KEY }]) {
        for (const [method, chemin, corps] of [['GET', ''], ['POST', '/phrases', wav()], ['DELETE', ''], ['POST', '/ordre', wav()]]) {
            assert.equal((await appeler(method, chemin, { corps, entetes })).status, 401, `${method} ${chemin}`);
        }
    }
    assert.equal((await lire(lea)).learned, 5);
    assert.ok(Lumos.findAll().every((l) => l.wanted === null));
});

test('modèles pas installés : la page le sait, le reste de l’API marche', async () => {
    installe = false;
    assert.equal((await lire(lea)).isInstalled, false);
    assert.equal(reveils, 0);
    const res = await appeler('POST', '/phrases', { corps: wav() });
    assert.equal(res.status, 409);
    assert.match((await res.json()).message, /voix:installer/);
    assert.equal(new LocalEar().isInstalled(), false);
});

test('des modèles qui plantent : une erreur, pas un arrêt de l’API', async (t) => {
    await apprendre(lea, LEA);
    t.mock.method(console, 'error', () => {});
    // Le vrai processus d'écoute, sans modèles : il s'arrête aussitôt.
    const vraie = new LocalEar();
    Voix.use({ isInstalled: () => true, wake: () => {}, listen: (samples) => vraie.listen(samples) });
    for (let i = 0; i < 2; i++) assert.equal((await appeler('POST', '/ordre', { corps: wav() })).status, 500);
    assert.equal((await appeler('GET', '')).status, 200);
    vraie.stop();
});

test('« est-ce que tout va bien ? » : une prise oubliée se dit, avec sa pièce et depuis quand', async (t) => {
    alHeure(t, '2030-01-15T11:00:00Z');
    await apprendre(lea, LEA);
    carte = new SimulatedCard({ url, key: KEY, id: 'demo', plugs: PLUGS });
    const tour = async () => {
        for (let i = 0; i < 2; i++) await carte.sync();
        await Air.run(false);
        await Oubli.run();
    };
    await tour();
    await Carte.run();
    await Oubli.replace({ hours: 1 });
    carte.press('ventilateur');
    await tour();
    mock.timers.tick(61 * 60_000);
    await tour();
    assert.match((await dire('Est-ce que tout va bien ?')).done, /^Non, 1 alerte\. Ventilateur \(Salon\) : toujours en marche depuis 12 h \(à la main\)\./);
    assert.equal(carte.plugs.find(({ id }) => id === 'ventilateur').isActive, true, 'demander n’arrête rien');
});
