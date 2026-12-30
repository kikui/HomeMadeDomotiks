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
const app = require('../src/app');
const Absence = require('../src/models/absence.model');
const Ambiance = require('../src/models/ambiance.model');
const Capteur = require('../src/models/capteur.model');
const Lumos = require('../src/models/lumos.model');
const Minuterie = require('../src/models/minuterie.model');
const Porte = require('../src/models/porte.model');
const Robot = require('../src/models/robot.model');
const User = require('../src/models/user.model');
const Voix = require('../src/models/voix.model');
const { SimulatedRobot } = require('../src/robots/simule');
const { SimulatedLock } = require('../src/serrures/simule');
const { understand } = require('../src/voix/comprendre');
const { LocalEar } = require('../src/voix/local');
const { SimulatedCard } = require('../scripts/carte-simulee');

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
    await Promise.all([Absence, Ambiance, Capteur, Minuterie, Porte, Voix].map((modele) => modele.clear()));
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

test('des mots mal entendus, qui ne peuvent vouloir dire autre chose', () => {
    for (const [phrase, attendu] of [
        ['Allume le cheval', { chevet: ON }], ['Et steint nos chevets', { chevet: OFF }], ['Il eint le chevet', { chevet: OFF }],
        ['Éteint la banque', { bande: OFF }], ['Et Tintou', { plafond: OFF, chevet: OFF, bande: OFF, bain: OFF }],
        ['Mais la bande en verre', { bande: { ...ON, color: '#00ff00' } }], ['Mais l’abandon rouge', { bande: { ...ON, color: '#ff0000' } }],
        ['Daisse la bande', { bande: { ...ON, brightness: 35 } }], ['Lance ou ambiance soirée film', 'film'], ['Lance l’ambiance ou bonne nuit', 'nuit'],
    ]) assert.deepEqual(comprendre(phrase), attendu, phrase);
    // Ces mots-là existent : sans verbe d'ordre, ils gardent leur sens.
    for (const phrase of [
        'La banque est fermée', 'Mais la banque est fermée', 'Le cheval est blanc', 'C’était le cheval', 'Et c’est tout', 'un verre', 'l’abandon',
        'Éteintouf la bande', 'éteins tout sauf le cheval', 'vers où il va', 'l’ambiance ou la lumière',
    ]) assert.equal(comprendre(phrase), null, phrase);
    const lamps = [lampe('c', 'Cheval'), lampe('d', 'Chevet')];
    assert.deepEqual(comprendre('allume le cheval', { lamps, ambiances: [] }), { c: ON }, 'le vrai nom d’abord');
    assert.equal(understand('allume le cheval gris', MAISON).reason, 'Je ne connais pas « cheval gris ».', 'le refus répète ce qui a été entendu');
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
        'Je verrouille la porte', 'Des verrouille la porte', 'Vers où il apporte et éteins tout',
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
    return { robot: ordre.action, absence: ordre.isActive ? 'départ' : 'retour', temperature: ordre.rooms?.join(), refused: null }[ordre.type];
};

test('le robot aspirateur : lancer, arrêter, renvoyer à sa base', () => {
    for (const [action, phrases] of Object.entries({
        start: ['Lance l’aspirateur.', 'Démarrez l’aspirateur', 'Passe l’aspirateur', 'Peux-tu lancer l’aspirateur, s’il te plaît ?', 'Veux-tu lancer l’aspirateur ?', 'lance le robot', 'lance le robot aspirateur maintenant',
            'Mets l’aspirateur en marche', 'mais en route le robot', 'allume l’aspirateur', 'fais le ménage', 'lance le nettoyage de la maison'],
        stop: ['Arrête l’aspirateur.', 'stop l’aspirateur', 'arrêtez le robot', 'éteins l’aspirateur', 'mets l’aspirateur en pause', 'arrête le ménage'],
        dock: ['Renvoie l’aspirateur à sa base.', 'Renvoie à l’aspirateur à sa balle', 'Envoie l’aspirateur à sa base', 'ramène le robot à la base', 'mets le robot en charge'],
    })) for (const phrase of phrases) assert.equal(faire(phrase), action, phrase);
    for (const phrase of [
        'l’aspirateur', 'j’ai passé l’aspirateur', 'passé l’aspirateur', 'j’ai lancé l’aspirateur', 'n’arrête pas l’aspirateur', 'l’aspirateur est cassé', 'où est l’aspirateur',
        'lance l’aspirateur demain', 'lance l’aspirateur dans dix minutes', 'lance l’aspirateur dans le salon', 'lance l’aspirateur et éteins tout', 'range l’aspirateur',
        'répare l’aspirateur', 'passe-moi l’aspirateur', 'renvoie l’aspirateur', 'renvoie l’aspirateur au magasin', 'renvoie la balle', 'envoie l’aspirateur', 'il faut passer l’aspirateur', 'lance la balle', 'arrête la musique',
        'il fait le ménage', 'c’était l’aspirateur', 'lance le robot de cuisine', 'arrête', 'lance',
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

test('la température d’une pièce qui a un capteur', () => {
    for (const [phrase, pieces] of [
        ['Quelle est la température du salon ?', 'Salon'], ['Quelle température fait-il dans la chambre ?', 'Chambre'], ['Il fait combien dans le salon ?', 'Salon'],
        ['combien fait-il dans le salon', 'Salon'], ['Combien de degrés il y a dans la chambre', 'Chambre'], ['température salon', 'Salon'], ['donne-moi la température de la chambre d’amis', 'Chambre d’amis'],
        ['quelle est la température de la salle de bains', 'Salle de bain'], ['Quelle est la température dans le salon en ce moment ?', 'Salon'], ['température du salon et de la chambre', 'Salon,Chambre'],
        ['quelle est la température de la maison', 'Salon,Chambre,Salle de bain,Chambre d’amis'],
    ]) assert.equal(faire(phrase), pieces, phrase);
    for (const phrase of [
        'quelle est la température', 'il fait combien', 'quelle est la température dehors', 'quelle est la température à Paris', 'quelle est la température de la cuisine', 'température du ballon',
        'quelle est la température de l’entrée', 'quelle sera la température du salon demain', 'quelle est la température du salon demain', 'baisse la température du salon',
        'mets la température du salon à vingt', 'il fait chaud dans le salon', 'la température du salon est bonne', 'j’ai de la température', 'combien de temps dans le salon', 'quelle est la température du',
    ]) assert.equal(faire(phrase), null, phrase);

    const dire = (phrase, maison = CAPTEURS) => { const { done, reason } = understand(phrase, maison); return done ?? reason; };
    assert.equal(dire('température du salon et de la chambre'), 'Salon : 20,4 °C ; Chambre : 18 °C.');
    assert.equal(dire('température de la salle de bain'), 'Salle de bain : le capteur n\'arrive pas à la lire.');
    assert.match(dire('température de la chambre d’amis'), /15,5 °C à la dernière mesure, le capteur est hors ligne/);
    assert.match(dire('quelle est la température'), /Dans quelle pièce/);
    assert.match(dire('quelle est la température de la cuisine'), /Les pièces : Salon, Chambre/);
    assert.match(dire('température du salon', MAISON), /Aucun capteur/);
});

test('les noms de la maison passent d’abord : une ambiance ou une lampe qui s’appelle comme un ordre', () => {
    const maison = { ...CAPTEURS, ambiances: [{ id: 'depart', name: 'Je m’en vais' }, { id: 'menage', name: 'Ménage' }], lamps: [lampe('prise', 'Aspirateur')] };
    assert.deepEqual([comprendre('Je m’en vais', maison), comprendre('lance le ménage', maison)], ['depart', 'menage']);
    assert.deepEqual(comprendre('allume l’aspirateur', maison), { prise: ON });
    assert.equal(faire('lance l’aspirateur', maison), 'start');
    assert.equal(faire('mode absence', maison), 'départ');
});

// Ce que fait une phrase de minuterie : « 30 Salon », « annule toutes » ; null : rien.
const minuter = (phrase, maison = CAPTEURS) => {
    const ordre = understand(phrase, maison);
    if (ordre.type === 'refused') return null;
    assert.equal(ordre.type, 'timer', `${phrase} : ${ordre.type}`);
    const cibles = Array.isArray(ordre.targets) ? ordre.targets.map(({ lamp, room }) => room ?? lamp.id).join('+') : ordre.targets ?? 'la seule';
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
    const cibles = ordre.targets?.map(({ lamp, room }) => room ?? lamp.id).join('+');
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

test('ce qui ressemble à une question, sans en être une d’ici, ne fait rien', () => {
    for (const phrase of [
        // Des constats : ni une question, ni surtout un ordre.
        'la porte est fermée', 'la porte est verrouillée', 'la porte est déverrouillée', 'la porte fermée', 'porte fermée', 'j’ai fermé la porte', 'j’ai verrouillé la porte', 'que la porte est verrouillée', 'est-ce que la porte verrouillée',
        'le chevet est allumé', 'le chevet allumé', 'que le chevet est allumé', 'la lampe de chevet est éteinte', 'la bande éteinte', 'les lumières sont allumées', 'les lumières sont éteintes', 'tout est éteint', 'tout est allumé', 'j’ai éteint le chevet', 'j’éteins le chevet', 'il a éteint le chevet', 'j’ai tout éteint',
        'ce qui est allumé', 'si la porte est fermée', 'si le chevet est allumé', 'il reste dix minutes', 'la minuterie du salon', 'il y a de la lumière',
        // Autre chose que cette maison.
        'est-ce que la télé est allumée', 'est-ce que le four est éteint', 'est-ce que la cuisine est allumée', 'est-ce que le ballon est allumé', 'qu’est-ce qui est allumé dans la cuisine', 'est-ce que le chevet est cassé', 'est-ce que le chevet est rouge',
        'est-ce que la porte du garage est fermée', 'est-ce que la fenêtre est ouverte', 'est-ce que le garage est fermé', 'est-ce que la banque est ouverte', 'est-ce que la chambre est fermée', 'quelle porte est ouverte',
        'combien de temps il reste avant le film', 'combien de temps il reste à vivre', 'combien de temps reste-t-il avant mon réveil', 'combien de temps dure le film', 'combien il reste de lait', 'dans combien de temps le train part', 'dans combien de temps le four s’éteint', 'où en est le film', 'quand est-ce qu’on mange',
        // Demain, un refus, deux choses à la fois.
        'est-ce que le chevet sera allumé demain', 'est-ce que le chevet n’est pas allumé', 'est-ce que le chevet est allumé et éteins le salon', 'est-ce que la porte est fermée et éteins tout', 'qu’est-ce qui est allumé éteins tout', 'est-ce que le chevet est', 'est-ce que la porte est', 'est-ce que', 'est-ce que le est allumé',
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
        ['Qu’est-ce qui est à l’humeur', 'Allume tout'], ['Combien de temps reste la mine', 'Éteins tout dans le salon dans dix minutes'],
    ]) {
        reentendu = ensuite;
        assert.equal((await dire(phrase)).status, 422, phrase);
    }
    assert.deepEqual([await allumees(), (await serrure.read()).isLocked, Minuterie.findAll()], [[], false, []]);
    reentendu = 'Est-ce que le chevet est allumé';
    assert.equal((await dire('Est-ce que le chevet est à l’humeur')).done, 'Non, éteint : Lampe de chevet.');
    // « Éteins tout », mal entendu, n'est pas une question.
    reentendu = 'Éteins tout';
    assert.match((await dire('Est-il tout')).done, /^Éteint/);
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
    const inconnu = await dire('Éteins le ventilateur');
    assert.deepEqual([inconnu.status, inconnu.message], [422, '« Éteins le ventilateur » : Je ne connais pas « ventilateur ».']);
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
    assert.match((await dire('Allume le ventilateur')).message, /« Allume le ventilateur » : Je ne connais pas « ventilateur »/);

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

test('demander la température ne change rien dans la maison', async () => {
    await apprendre(lea, LEA);
    const { measures: { temperature } } = Capteur.findAll().find(({ room }) => room === 'Salon');
    const reponse = await dire('Quelle est la température du salon ?');
    assert.deepEqual([reponse.status, reponse.done], [202, `Salon : ${String(temperature).replace('.', ',')} °C.`]);
    assert.equal((await dire('Quelle est la température du salon ?', INCONNU)).status, 403);
    assert.equal((await dire('Quelle est la température de la cave ?')).status, 422);
    assert.ok(Lumos.findAll().every((l) => l.wanted === null));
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
