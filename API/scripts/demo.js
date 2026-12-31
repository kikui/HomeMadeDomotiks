// L'API sans rien installer : un MongoDB jetable en mémoire, deux comptes, deux ambiances, une règle, un horaire et une
// semaine de mesures d'exemple, une carte et un robot aspirateur simulés, perdus à l'arrêt. Les essais de bout en bout (../E2E) la lancent aussi.
const crypto = require('node:crypto');
const { MongoMemoryServer } = require('mongodb-memory-server');

const COMPTES = [
    { email: 'admin@exemple.test', pseudo: 'admin', isAdmin: true },
    { email: 'membre@exemple.test', pseudo: 'membre', isAdmin: false },
];
const MOT_DE_PASSE = 'demo';
const AMBIANCES = [
    {
        name: 'Soirée film', lamps: [
            { card: 'demo', id: 'plafond', isActive: false },
            { card: 'demo', id: 'chevet', isActive: false },
            { card: 'demo', id: 'bande', isActive: true, color: '#5a2ca0', brightness: 20 },
        ],
    },
    {
        name: 'Bonne nuit', lamps: ['plafond', 'chevet', 'bande'].map((id) => ({ card: 'demo', id, isActive: false })),
        plugsOff: [{ card: 'demo', id: 'ventilateur' }], locksDoor: true,
    },
];
// Quelqu'un entre au salon : le plafonnier s'allume ; éteint 5 minutes après son départ.
const REGLE = { sensor: { card: 'demo', id: 'salon' }, lamp: { card: 'demo', id: 'plafond' }, offAfterMinutes: 5 };
// Une douche : le déshumidificateur se lance, puis s'arrête une fois l'air redevenu sec.
const AIR = { sensor: { card: 'demo', id: 'salle-de-bain' }, plug: { card: 'demo', id: 'deshumidificateur' }, measure: 'humidity', above: 65 };
// Tous les soirs, « Bonne nuit » part seule.
const HORAIRE = { ambiance: 'Bonne nuit', time: '23:00', days: [1, 2, 3, 4, 5, 6, 7] };

// Rend la carte simulée : les essais y font entrer quelqu'un (walk).
async function main() {
    const mongo = await MongoMemoryServer.create();
    process.env.MONGO_URL = mongo.getUri('api');
    process.env.TOKEN_SECRET ||= crypto.randomBytes(32).toString('hex');
    process.env.CARD_KEY ||= crypto.randomBytes(32).toString('hex');
    // Mot de passe public : ne pas écouter le réseau, sauf demande explicite.
    process.env.HOST ||= '127.0.0.1';
    // Une maison inventée, au centre de Paris.
    process.env.POSITION ||= '48.85,2.35';

    for (const signal of ['SIGINT', 'SIGTERM']) {
        process.once(signal, async () => {
            await mongo.stop();
            process.exit(0);
        });
    }

    const bcrypt = require('bcryptjs');
    const Air = require('../src/models/air.model');
    const Alerte = require('../src/models/alerte.model');
    const Ambiance = require('../src/models/ambiance.model');
    const Appareil = require('../src/models/appareil.model');
    const Capteur = require('../src/models/capteur.model');
    const Carte = require('../src/models/carte.model');
    const Horaire = require('../src/models/horaire.model');
    const Marche = require('../src/models/marche.model');
    const Minuterie = require('../src/models/minuterie.model');
    const Oubli = require('../src/models/oubli.model');
    const Passage = require('../src/models/passage.model');
    const Pause = require('../src/models/pause.model');
    const Regle = require('../src/models/regle.model');
    const Robot = require('../src/models/robot.model');
    const User = require('../src/models/user.model');
    const { SimulatedRobot } = require('../src/robots/simule');
    // Une minute de robot passe en une seconde : un nettoyage entier se voit en moins d'une minute.
    Robot.use(new SimulatedRobot({ minuteMs: 1000 }));
    // De même pour les alertes : une pièce trop humide depuis 30 secondes prévient déjà.
    Alerte.use({ minuteMs: 1000 });
    Carte.use({ minuteMs: 1000 });
    Appareil.use({ minuteMs: 1000 });
    // Et pour les minuteries, les pauses et les prises : « dans 30 min » se voit en 30 secondes.
    Minuterie.use({ minuteMs: 1000 });
    Pause.use({ minuteMs: 1000 });
    Air.use({ minuteMs: 1000 });
    Oubli.use({ minuteMs: 1000 });
    Passage.use({ minuteMs: 1000 });
    const listening = require('../server');
    for (const { email, pseudo, isAdmin } of COMPTES) {
        await User.createUser(email, pseudo, await bcrypt.hash(MOT_DE_PASSE, 10), isAdmin);
        console.log(`Compte d'exemple : ${email} / ${MOT_DE_PASSE}`);
    }

    for (const ambiance of AMBIANCES) await Ambiance.create(ambiance);
    const { id } = (await Ambiance.findAll()).find(({ name }) => name === HORAIRE.ambiance);
    await Horaire.create({ ...HORAIRE, ambiance: id });
    await Regle.create(REGLE);
    await Air.create(AIR);
    const { SimulatedCard, SENSORS, PLUGS } = require('./carte-simulee');
    for (const { id, read } of SENSORS) await Capteur.fillPast('demo', id, read);
    // Le déshumidificateur a tourné après chaque douche, comme sa règle le demande.
    const { read } = SENSORS.find(({ id }) => id === AIR.sensor.id);
    let isOn = false;
    await Marche.fillPast('demo', PLUGS.find(({ id }) => id === AIR.plug.id), (date) => {
        const { humidity } = read(date);
        return isOn = isOn ? humidity > AIR.above - 5 : humidity > AIR.above;
    });

    const { address, port } = (await listening).address();
    const host = address === '0.0.0.0' || address === '::' ? '127.0.0.1' : address;
    const url = `http://${host.includes(':') ? `[${host}]` : host}:${port}`;
    const card = new SimulatedCard({ url, key: process.env.CARD_KEY, id: 'demo', plugs: PLUGS, log: (line) => console.log('Carte :', line) });
    await card.sync();
    card.start();
    console.log('Carte simulée en ligne :', card.id);
    return card;
}

if (require.main === module) {
    main().catch((err) => {
        console.error(err);
        process.exit(1);
    });
}

module.exports = { main };
