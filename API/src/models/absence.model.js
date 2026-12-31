// Le mode absence : tout s'éteint, les règles se taisent, et le soir une lampe à la fois s'allume, comme si quelqu'un
// passait d'une pièce à l'autre. La porte se verrouille et le robot aspirateur part, une fois, au départ. En base : un redémarrage de l'API
// pendant les vacances n'arrête pas l'absence et ne relance pas le robot.
const crypto = require('node:crypto');
const mongoose = require('mongoose');
const { houseTime } = require('../helpers/clock');
const fail = require('../helpers/fail');
const Journal = require('./journal.model');
const Lumos = require('./lumos.model');
const Porte = require('./porte.model');
const Regle = require('./regle.model');
const Robot = require('./robot.model');

const ONLY_ID = 'maison';
// D'abord tout éteindre, sans rien rallumer sous les yeux de celui qui part.
const QUIET_MS = 15 * 60_000;
// La soirée simulée, en minutes depuis minuit : début et fin varient chaque jour d'autant de minutes au plus.
const EVENING = { start: 18 * 60, end: 22 * 60 + 30, vary: 45 };
// Le temps passé dans une pièce.
const STAY_MINUTES = 40;
// Au retour, une lampe simulée dont la carte se tait est éteinte dès qu'elle reparle ; passé ce délai, quelqu'un a vécu là, elle est à lui.
const LEFT_ON_MS = 12 * 60 * 60_000;
// Un retour plus ancien ne se raconte plus tout seul ; la question à la voix, elle, répond toujours.
const BACK_MS = 24 * 60 * 60_000;
// Le robot n'a pas pu partir (batterie, bloqué, injoignable) : réessayer après ce délai.
const ROBOT_RETRY_MS = 60_000;

const Absence = mongoose.model('absences', new mongoose.Schema({
    _id: String,
    isActive: { type: Boolean, required: true },
    simulates: { type: Boolean, required: true },
    // Lancer le robot au départ.
    cleans: { type: Boolean, default: true },
    // Il n'est pas encore parti.
    robotDue: { type: Boolean, default: false },
    since: { type: Date, default: null },
    // La dernière absence finie, pour raconter ce qui s'y est passé (raconter.js).
    last: { type: { _id: false, from: Date, to: Date }, default: null },
    // Tiré au sort à chaque départ : sans lui, personne ne peut prévoir quelle lampe s'allumera.
    seed: { type: String, default: null },
    // Voir reached, plus bas : sans lui, un redémarrage éteindrait la lampe de qui vient arroser les plantes.
    reached: { type: [[mongoose.Schema.Types.Mixed]], default: [] },
    // Voir leftOn, plus bas.
    leftOn: { type: [[mongoose.Schema.Types.Mixed]], default: [] },
}, { versionKey: false }));

const AT_HOME = { isActive: false, simulates: true, cleans: true, robotDue: false, since: null, seed: null, last: null };
let state = AT_HOME;
// « card/id » → l'état que la lampe a déjà pris pendant cette absence. Une fois pris, il n'est plus imposé jusqu'au
// prochain changement : qui vient arroser les plantes peut allumer. null : l'ordre d'allumer est parti, la carte ne l'a pas confirmé.
const reached = new Map();
// Après le retour, « card/id » → { until, refusals, isLate } : les lampes de la présence simulée pas encore vues éteintes, à éteindre jusqu'à
// l'instant until. Seul until est en base : un redémarrage ne doit pas les oublier.
const leftOn = new Map();
// Le lancement du robot : un essai à la fois. problem : pourquoi le dernier a échoué, ou null.
let launch = { isRunning: false, nextTryAt: 0, problem: null };

const listLeftOn = () => [...leftOn].map(([key, { until }]) => [key, until]);
const remembered = () => JSON.stringify({ reached: [...reached], leftOn: listLeftOn() });
// Ce qui est déjà en base de reached et de leftOn, en texte, et l'enregistrement en cours.
let savedText = remembered();
let saving = null;
let hasFailed = false;

const keyOf = ({ card, id }) => `${card}/${id}`;
function targetOf(key) {
    const [card, id] = key.split('/');
    return { card, id };
}

// Un nombre de 0 à 1 (exclu), toujours le même pour les mêmes mots.
const draw = (...words) => crypto.createHash('sha256').update([state.seed, ...words].join('|')).digest().readUInt32BE() / 2 ** 32;

// La lampe allumée en ce moment par la présence simulée, ou null.
function simulated(lamps) {
    if (!state.simulates || lamps.length === 0 || Date.now() < state.since + QUIET_MS) return null;
    const { day, minute } = houseTime();
    const start = EVENING.start + draw(day, 'début') * EVENING.vary;
    const end = EVENING.end + draw(day, 'fin') * EVENING.vary;
    if (minute < start || minute >= end) return null;
    const stay = Math.floor((minute - start) / STAY_MINUTES);
    // Le plus grand tirage gagne : une carte qui se débranche ne change pas le choix entre les autres lampes.
    const draws = lamps.map((lamp) => ({ key: keyOf(lamp), value: draw(day, stay, keyOf(lamp)) }));
    return draws.reduce((best, one) => (one.value > best.value ? one : best)).key;
}

// isLate : elle ne s'éteindra pas à l'instant du retour, le journal le dira.
const follow = (key, until, isLate) => leftOn.set(key, { until, refusals: Lumos.refusalsOf(targetOf(key)), isLate });

// Repart de ce qui est en base : après un redémarrage, l'instant du retour est passé.
function recall({ reached: known = [], leftOn: left = [] } = {}) {
    reached.clear();
    for (const [key, isActive] of known) reached.set(key, isActive);
    leftOn.clear();
    for (const [key, until] of left) follow(key, until, true);
    savedText = remembered();
    launch = { isRunning: false, nextTryAt: 0, problem: null };
}

exports.load = async function () {
    const saved = await Absence.findById(ONLY_ID).lean();
    // AT_HOME d'abord : une absence enregistrée par une version plus ancienne n'a pas tous les champs.
    const { reached: known, leftOn: left, ...rest } = saved ?? {};
    state = { ...AT_HOME, ...rest, since: rest.since ? rest.since.getTime() : null,
        last: rest.last ? { from: rest.last.from.getTime(), to: rest.last.to.getTime() } : null };
    recall(state.isActive ? { reached: known } : { leftOn: left });
};

async function save() {
    if (mongoose.connection.readyState !== mongoose.ConnectionStates.connected) return;
    const { since } = state;
    try {
        for (let text; state.since === since && (text = remembered()) !== savedText;) {
            await Absence.updateOne({ _id: ONLY_ID, since }, { $set: JSON.parse(text) });
            if (state.since === since) savedText = text;
        }
        hasFailed = false;
    } catch (err) {
        // Une seule fois au journal du serveur, pas à chaque essai.
        if (!hasFailed) console.error("Les lampes de l'absence ne sont pas encore en base :", err.message);
        hasFailed = true;
    }
}

// Enregistre ce qui a changé. Ne lève jamais d'erreur ; base arrêtée, l'échange suivant réessaie.
exports.flush = () => saving ??= save().finally(() => { saving = null; });

// L'absence en cours (to : null), sinon la dernière : { from, to } en ms, ou null.
exports.findLast = () => (state.isActive ? { from: state.since, to: null } : state.last);

exports.isActive = () => state.isActive;

// Le dernier retour, s'il est récent et que personne n'est reparti ; sinon null.
exports.backAt = () => (!state.isActive && state.last && Date.now() - state.last.to < BACK_MS ? new Date(state.last.to).toISOString() : null);

exports.get = () => ({
    isActive: state.isActive,
    simulates: state.simulates,
    cleans: state.cleans,
    since: state.since && new Date(state.since).toISOString(),
    // De quoi savoir s'il y a un résumé à demander (GET /absence/resume).
    backAt: exports.backAt(),
    // Pas encore éteintes depuis le départ : la carte n'a pas répondu, ou est hors ligne.
    stillOn: state.isActive
        ? Lumos.findAll().filter((lamp) => lamp.isActive && !reached.has(keyOf(lamp))).map(({ card, id, name }) => ({ card, id, name }))
        : [],
    // Ce qui empêche le robot de partir, ou null.
    robotProblem: state.robotDue ? launch.problem : null,
    // Ce qui empêche la porte de se verrouiller, ou null.
    doorProblem: state.isActive ? Porte.lockProblem() : null,
});

// Au départ, une lampe allumée dont la carte ne répond plus reste allumée.
function unreachable() {
    const lamps = Lumos.findAll().filter((lamp) => lamp.isActive && !lamp.isOnline);
    return lamps.length > 0 ? `Encore allumé, carte hors ligne : ${lamps.map(({ name }) => name).join(', ')}` : null;
}

// Les lampes que la présence simulée a allumées, ou allait allumer, au format de la base. Même jamais annoncées : l'API a pu redémarrer.
const findLeftOn = () => [...reached].filter(([, isActive]) => isActive !== false).map(([key]) => [key, Date.now() + LEFT_ON_MS]);

// Où en est une lampe de leftOn : rend true si elle n'est plus à suivre. isFirst : à l'instant du retour.
function isSettled(key, entry, lamp, isFirst) {
    if (Date.now() >= entry.until) return true;
    if (!lamp?.isOnline) {
        entry.isLate = true;
        return false;
    }
    // Quelqu'un l'a voulue allumée pendant que sa carte se taisait, en dernier : elle est à lui. Voulue éteinte, elle le sera.
    if (Lumos.refusalsOf(targetOf(key)) !== entry.refusals && Lumos.isWished(targetOf(key))) return true;
    const wanted = lamp.wanted?.isActive;
    if (wanted === false) return false;
    // À l'instant du retour, l'ordre d'allumer vient de la présence simulée ; ensuite, de quelqu'un, d'une ambiance ou d'un réveil.
    if (wanted === true && !isFirst) return true;
    if (!lamp.isActive && !wanted) return true;
    if (Regle.adopt(lamp)) return true;
    Lumos.order(lamp.card, lamp.id, { isActive: false });
    // Personne n'est devant l'appli à cet instant : le journal dit pourquoi elle s'est éteinte.
    if (entry.isLate) Journal.note({ text: `Éteint : ${lamp.name}`, how: 'Allumé par la présence simulée, carte revenue' });
    entry.isLate = false;
    return false;
}

function settle(isFirst) {
    const lamps = new Map(Lumos.findAll().map((lamp) => [keyOf(lamp), lamp]));
    for (const [key, entry] of leftOn) if (isSettled(key, entry, lamps.get(key), isFirst)) leftOn.delete(key);
    exports.flush();
}

// Au retour, la lampe de la présence simulée ne doit pas rester allumée toute la nuit : personne ne l'a voulue. Celle d'une pièce
// qui a sa règle attend que la pièce soit vide, au cas où quelqu'un est dessous ; les autres s'éteignent. Suivies jusqu'à ce que la carte
// confirme : elle peut se taire à cet instant, ou l'API venir de redémarrer. Appelé chaque seconde (horloge.js).
exports.handBack = function () {
    if (leftOn.size > 0) settle(false);
};

exports.LEFT = 'Départ : mode absence activé';
exports.BACK = 'Retour : mode absence terminé';
// by : comment et par qui, pour le journal.
exports.set = async function (source, by) {
    const { isActive, simulates = state.simulates, cleans = state.cleans } = source ?? {};
    if (typeof isActive !== 'boolean') fail(400, 'isActive : true ou false');
    if (typeof simulates !== 'boolean') fail(400, 'simulates : true ou false');
    if (typeof cleans !== 'boolean') fail(400, 'cleans : true ou false');
    // Déjà parti : changer un réglage ne recommence pas l'absence, et le robot ne repart pas.
    const isSame = isActive === state.isActive;
    // Seulement ce qui change : le robot peut partir pendant l'enregistrement.
    const changes = {
        isActive, simulates, cleans,
        ...(!isSame && { since: isActive ? Date.now() : null, seed: isActive ? crypto.randomUUID() : null, reached: [], leftOn: isActive ? [] : findLeftOn() }),
        ...(!isSame && !isActive && { last: { from: state.since, to: Date.now() } }),
        ...((!isSame || !cleans) && { robotDue: isActive && cleans }),
    };
    await Absence.updateOne({ _id: ONLY_ID }, { $set: changes }, { upsert: true });
    const { reached: _, leftOn: __, ...kept } = changes;
    if (!isSame) {
        // Relu maintenant : une lampe a pu s'allumer pendant l'enregistrement.
        const left = isActive ? [] : findLeftOn();
        recall({ leftOn: changes.leftOn });
        for (const [key, until] of left) follow(key, until, false);
    }
    state = { ...state, ...kept };
    if (!isSame && !isActive) settle(true);
    if (!isSame) {
        Journal.note({ ...by, ...(isActive ? { text: exports.LEFT, problem: unreachable() } : { text: exports.BACK }) });
    }
    if (isActive && !isSame) await Porte.leave();
    if (isActive) exports.run();
    return exports.get();
};

async function launchRobot() {
    const mine = launch;
    if (!state.robotDue || mine.isRunning || Date.now() < mine.nextTryAt) return;
    mine.isRunning = true;
    const { since } = state;
    try {
        await Robot.start();
        Journal.note({ text: 'Robot aspirateur lancé', how: 'Au départ' });
        // Parti entre-temps pour une autre absence, ou rentré : ce lancement ne la regarde pas.
        if (mine === launch) state = { ...state, robotDue: false };
        await Absence.updateOne({ _id: ONLY_ID, since }, { $set: { robotDue: false } });
    } catch (err) {
        // Sans status : la base, pas le robot. Il est parti.
        if (!err.status) return console.error(err);
        // Il réessaie chaque minute : seul le premier échec va au journal.
        if (!mine.problem) Journal.note({ text: 'Robot aspirateur pas lancé', how: 'Au départ', problem: err.message });
        mine.problem = err.message;
        mine.nextTryAt = Date.now() + ROBOT_RETRY_MS;
    } finally {
        mine.isRunning = false;
    }
}

// Donne à chaque lampe l'état voulu, jusqu'à ce que sa carte le confirme, et lance le robot. À chaque échange
// avec une carte.
exports.run = function () {
    launchRobot();
    const lamps = Lumos.findAll().filter((lamp) => lamp.isOnline);
    const chosen = simulated(lamps);
    for (const lamp of lamps) {
        const key = keyOf(lamp);
        const target = key === chosen;
        if (reached.get(key) === target) continue;
        const wanted = lamp.wanted?.isActive;
        if (wanted === undefined && lamp.isActive === target) reached.set(key, target);
        else {
            if (target) reached.set(key, null);
            if (wanted !== target) Lumos.order(lamp.card, lamp.id, { isActive: target });
        }
    }
    exports.flush();
};

exports.clear = async function () {
    state = AT_HOME;
    recall();
    await saving;
    await Absence.deleteMany({});
};
