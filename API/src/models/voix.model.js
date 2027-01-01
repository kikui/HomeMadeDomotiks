// Les voix de la maison, une par compte, et les ordres qu'elles donnent. En base : les empreintes seulement (des nombres dont on ne
// refait pas une voix), jamais un enregistrement ni ce qui a été dit.
const mongoose = require('mongoose');
const fail = require('../helpers/fail');
const { readWav, soundSeconds } = require('../helpers/wav');
const { tellMinutes } = require('../voix/durees');
const { hear } = require('../voix/entendre');
const { answer: answerOff } = require('../voix/eteindre');
const { answer: answerAmbiance } = require('../voix/lancer');
const { LocalEar } = require('../voix/local');
const { SPEAKER_MODEL } = require('../voix/modeles');
const { answer: answerQuestion, tellStillRunning } = require('../voix/repondre');
const { answer: answerAlarm } = require('../voix/reveiller');
const { answer: answerSkip } = require('../voix/sauter');
const { answer: answerPause } = require('../voix/suspendre');
const Absence = require('./absence.model');
const Alerte = require('./alerte.model');
const Ambiance = require('./ambiance.model');
const Capteur = require('./capteur.model');
const Journal = require('./journal.model');
const Lumos = require('./lumos.model');
const Minuterie = require('./minuterie.model');
const Porte = require('./porte.model');
const Prise = require('./prise.model');
const Regle = require('./regle.model');
const Robot = require('./robot.model');
const User = require('./user.model');

// À lire à voix haute pour apprendre une voix ; des phrases de la longueur d'un ordre, puisque c'est ce qu'il faudra reconnaître.
const PHRASES = [
    'Allume toutes les lumières de la maison',
    'Éteins la lampe de chevet dans la chambre',
    'Baisse un peu la lumière du salon, s’il te plaît',
    'Mets la bande en bleu à cinquante pour cent',
    'Lance l’ambiance soirée film',
];
// Ressemblance minimale (cosinus) entre un ordre et la voix apprise. Mesuré par `npm run voix:mesurer` (voir README.md).
const SAME_VOICE = 0.5;
// Pendant l'apprentissage, une phrase trop différente des précédentes : quelqu'un d'autre a parlé, ou du bruit.
const SAME_LESSON = 0.3;
const MIN_ORDER_SECONDS = 0.3;
const MIN_LESSON_SECONDS = 0.8;

const Voix = mongoose.model('voix', new mongoose.Schema({
    user: { type: String, required: true, unique: true },
    speakerModel: { type: String, required: true },
    prints: [[Number]],
}), 'voix');

let ear = new LocalEar();
// Pour les tests et la mesure : { isInstalled(), wake(), listen(samples, options) }.
exports.use = (other) => { ear = other; };
exports.init = () => Voix.init();
exports.clear = () => Voix.deleteMany({});
exports.PHRASES = PHRASES;
exports.SAME_VOICE = SAME_VOICE;

const unit = (vector) => {
    const norm = Math.hypot(...vector);
    return vector.map((x) => x / norm);
};
// Une voix : la moyenne de ses phrases.
const average = (prints) => unit(prints.map(unit).reduce((sum, print) => sum.map((x, i) => x + print[i])));
const cosine = (a, b) => a.reduce((sum, x, i) => sum + x * b[i], 0);

// voices : [{ prints, … }]. Rend la plus ressemblante et son score, ou null si aucune ne ressemble assez.
exports.recognize = function (print, voices) {
    const heard = unit(print);
    const [best] = voices.map((voice) => ({ voice, score: cosine(heard, average(voice.prints)) })).sort((a, b) => b.score - a.score);
    return best?.score >= SAME_VOICE ? best : null;
};

const current = { speakerModel: SPEAKER_MODEL };
// Une voix sert quand toutes ses phrases sont apprises.
const learned = { ...current, [`prints.${PHRASES.length - 1}`]: { $exists: true } };

exports.read = async function (user) {
    const isInstalled = ear.isInstalled();
    // La page vient de s'ouvrir : un ordre va suivre.
    if (isInstalled) ear.wake();
    const mine = await Voix.findOne({ user, ...current }).lean();
    return { isInstalled, phrases: PHRASES, learned: mine?.prints.length ?? 0, voices: await Voix.countDocuments(learned) };
};

function readSound(wav, minSeconds) {
    if (!ear.isInstalled()) fail(409, "La commande vocale n'est pas installée sur ce serveur (npm run voix:installer)");
    const samples = readWav(wav);
    if (soundSeconds(samples) < minSeconds) fail(422, "Je n'ai pas bien entendu, recommencez plus près du micro.");
    return samples;
}

// Apprend la phrase suivante de cette voix.
exports.learn = async function (user, wav) {
    const { print } = await ear.listen(readSound(wav, MIN_LESSON_SECONDS), { needsText: false });
    // D'un autre modèle : plus rien à comparer.
    await Voix.deleteOne({ user, speakerModel: { $ne: SPEAKER_MODEL } });
    const mine = await Voix.findOne({ user }).lean();
    if (mine && cosine(unit(print), average(mine.prints)) < SAME_LESSON) {
        fail(422, 'Cette phrase ne ressemble pas aux précédentes : parlez seul, sans bruit autour.');
    }
    try {
        // La condition est dans l'écriture : deux envois à la fois ne dépassent pas le compte.
        await Voix.updateOne({ user, [`prints.${PHRASES.length - 1}`]: { $exists: false } },
            { $push: { prints: print }, $setOnInsert: current }, { upsert: true });
    } catch (err) {
        if (err.code === 11000) fail(409, 'Votre voix est déjà apprise ; effacez-la pour recommencer.');
        throw err;
    }
    // Le compte a pu être supprimé pendant l'écoute : ne garder aucune empreinte de quelqu'un qui est parti.
    if (!await User.access(user)) {
        await exports.forget(user);
        fail(401, 'Ce compte n’existe plus.');
    }
    return exports.read(user);
};

exports.forget = (user) => Voix.deleteOne({ user });

// L'ordre donné au robot, sauf s'il le suit déjà. Lève un refus s'il ne peut pas (batterie, bloqué, injoignable).
const ROBOT_ORDERS = {
    start: { done: 'Robot aspirateur lancé.', already: { cleaning: 'Le robot aspirateur nettoie déjà.' } },
    stop: {
        done: 'Robot aspirateur arrêté.',
        already: {
            docked: 'Le robot aspirateur est sur sa base.', idle: 'Le robot aspirateur est déjà arrêté.',
            error: 'Le robot aspirateur est déjà arrêté : il est bloqué.',
        },
    },
    dock: { done: 'Le robot aspirateur rentre à sa base.', already: { docked: 'Le robot aspirateur est déjà sur sa base.' } },
};
async function orderRobot(action) {
    const { done, already } = ROBOT_ORDERS[action];
    const { status, isOnline } = await Robot.get();
    if (isOnline && already[status]) return { done: already[status] };
    await Robot[action]();
    return { done };
}

// Partir ou revenir, comme les boutons de la page Règles. Un départ déjà fait ne recommence pas : le robot repartirait.
async function setAbsence(isActive, user) {
    if (Absence.isActive() === isActive) return { done: isActive ? 'Le mode absence est déjà activé.' : "Le mode absence n'est pas activé." };
    const { stillOn, doorProblem } = await Absence.set({ isActive }, { how: 'À la voix', user });
    if (!isActive) return { done: 'Bon retour : mode absence terminé.' };
    const missed = stillOn.filter(({ card }) => !Lumos.isCardOnline(card)).map(({ card, id }) => ({ card, id, message: 'Carte hors ligne' }));
    // La serrure et le robot répondent après, et réessaient seuls : la page Règles dit ce qui les empêche.
    return { done: 'Mode absence activé : tout s’éteint et la porte se verrouille.', missed, isDoorLocked: doorProblem ? false : null };
}

const { nameOf } = Minuterie;
const namesOf = (targets) => [...new Set(targets.map(nameOf))].join(', ');

// Une minuterie par lampe, pièce ou prise dite ; celle qui ne peut pas (déjà éteinte, hors ligne) n'empêche pas les autres.
// turnsOn : ces prises s'allument tout de suite, pour ce temps.
async function setTimers({ minutes, targets, turnsOn = false }) {
    if (minutes > Minuterie.MAX_MINUTES) fail(422, `${tellMinutes(minutes)} : une minuterie va jusqu'à ${tellMinutes(Minuterie.MAX_MINUTES)}.`);
    const kept = [];
    const refused = [];
    for (const target of targets) {
        try {
            await Minuterie.create({ ...target, minutes, turnsOn }, 'voice');
            kept.push(target);
        } catch (err) {
            if (!err.status) throw err;
            refused.push({ status: err.status, text: `${nameOf(target)} : ${err.message.toLowerCase()}.` });
        }
    }
    const problems = refused.map(({ text }) => text).join(' ');
    if (kept.length === 0) fail(refused[0].status, problems);
    return { done: `${turnsOn ? 'Allumé pour' : "S'éteint dans"} ${tellMinutes(minutes)} : ${namesOf(kept)}.${problems && ` ${problems}`}` };
}

function cancelTimers(targets) {
    const running = Minuterie.findAll();
    if (running.length === 0) return { done: 'Aucune minuterie en cours.' };
    if (targets === null && running.length > 1) {
        fail(409, `Plusieurs minuteries : ${namesOf(running)}. Dites laquelle, ou « annule toutes les minuteries ».`);
    }
    const chosen = Array.isArray(targets) ? running.filter((timer) => targets.some((target) => Minuterie.isSameTarget(timer, target))) : running;
    if (chosen.length === 0) fail(409, `Pas de minuterie pour ${namesOf(targets)}. En cours : ${namesOf(running)}.`);
    chosen.forEach(({ id }) => Minuterie.remove(id));
    return { done: `${chosen.length > 1 ? 'Minuteries annulées' : 'Minuterie annulée'} : ${namesOf(chosen)}.` };
}

// Une prise dont la carte ne répond pas n'empêche pas les autres.
function orderPlugs({ orders, done }) {
    const missed = [];
    for (const { card, id, isActive } of orders) {
        try {
            Prise.order(card, id, { isActive }, 'voice');
        } catch (err) {
            if (!err.status) throw err;
            missed.push({ card, id, message: err.message });
        }
    }
    if (missed.length === orders.length) fail(409, `${orders.length > 1 ? 'Ces prises ne répondent' : 'Cette prise ne répond'} pas (${missed[0].message.toLowerCase()}) : rien n’a été fait.`);
    return { done, missed };
}

// Écoute un ordre et le fait, si la voix est celle d'un compte de la maison. Rend ce qui a été entendu, par qui, et ce qui est fait ;
// needsPhone : rien n'est encore fait, le téléphone doit confirmer ; isDoorLocked : null si l'ordre ne verrouille pas la porte ;
// proposal : un réveil, une pause, un horaire à sauter, une ambiance ou une pièce à éteindre mal entendues, à confirmer dans la page (POST /reveils/confirm,
// /regles/pause/confirm, /horaires/confirm, /ambiances/confirm, /lumos/confirm), rien n'est encore fait.
// Seul « verrouille la porte » est accepté de n'importe quelle voix.
// account : le compte connecté (req.user). La voix commande, mais ce qui touche à l'ouverture de la porte ne se dit que si les deux sont d'un administrateur : une voix
// s'enregistre, et la réponse s'affiche chez ce compte.
exports.order = async function (wav, account) {
    const samples = readSound(wav, MIN_ORDER_SECONDS);
    const { text, print, order } = await hear(ear, samples,
        { lamps: Lumos.findAll(), ambiances: await Ambiance.findAll(), sensors: [...Capteur.findAll(), ...Alerte.findUnheard()], plugs: Prise.findAll(), rooms: Regle.findRooms().map(({ room }) => room) });
    if (order.type === 'door' && order.action === 'lock') {
        await Porte.lock({ how: 'À la voix' });
        return { text, person: null, done: 'Porte verrouillée.', missed: [], isDoorLocked: true, needsPhone: false };
    }

    const voices = await Voix.find(learned).lean();
    if (voices.length === 0) fail(409, "Aucune voix apprise : apprenez d'abord la vôtre.");
    const known = exports.recognize(print, voices);
    const person = known && mongoose.isObjectIdOrHexString(known.voice.user) ? await User.findById(known.voice.user) : null;
    // Un compte supprimé n'a plus de voix.
    if (!person) {
        if (order.type === 'door') Journal.note({ text: 'Ouverture de la porte demandée', how: 'À la voix', problem: 'Voix non reconnue', isPrivate: true });
        fail(403, 'Voix non reconnue : rien n’a été fait.');
    }

    if (order.type === 'refused') fail(422, `« ${text} » : ${order.reason}${order.advice ? `\n${order.advice}` : ''}`);
    if (order.type === 'door') {
        await Porte.request(person);
        return { text, person: person.pseudo, done: 'Confirmez sur votre téléphone, dans la minute.', missed: [], isDoorLocked: null, needsPhone: true };
    }
    const answer = { text, person: person.pseudo, missed: [], isDoorLocked: null, needsPhone: false };
    if (order.type === 'ambiance') return { ...answer, ...await answerAmbiance(order, { how: 'À la voix', user: person._id }) };
    if (order.type === 'roomsOff') return { ...answer, ...answerOff(order) };
    if (order.type === 'question') return { ...answer, ...await answerQuestion(order, { isAdmin: person.isAdmin === true && account.isAdmin === true }) };
    if (order.type === 'robot') return { ...answer, ...await orderRobot(order.action) };
    if (order.type === 'plugs') return { ...answer, ...orderPlugs(order) };
    if (order.type === 'timer') return { ...answer, ...(order.action === 'set' ? await setTimers(order) : cancelTimers(order.targets)) };
    if (order.type === 'alarm') return { ...answer, ...answerAlarm(order) };
    if (order.type === 'pause') return { ...answer, ...await answerPause(order, { how: 'À la voix', user: person._id }) };
    if (order.type === 'skip') return { ...answer, ...await answerSkip(order) };
    if (order.type === 'absence') return { ...answer, ...await setAbsence(order.isActive, person._id) };
    const { ordered, missed } = Lumos.orderAll(order.orders);
    if (ordered === 0) fail(409, `« ${text} » : aucune de ces lampes n'est joignable.`);
    // « Éteins tout » n'arrête aucune prise : dire celles qui tournent encore.
    const still = order.withPlugs ? tellStillRunning(order.targets.length > 0 ? order.targets : null) : '';
    return { ...answer, done: order.done + still, missed };
};
