// Le robot aspirateur bloqué ou qui ne répond plus, la serrure qui ne répond plus : les alertes des appareils que l'API interroge elle-même.
// Les cartes, elles, l'appellent (carte.model.js). En base et recopié en mémoire (load) : un redémarrage n'annonce rien deux fois.
const mongoose = require('mongoose');
const Journal = require('./journal.model');
const Porte = require('./porte.model');
const Robot = require('./robot.model');

const RETRY_MS = 60_000;
// En minutes. Un vrai appareil peut passer par Internet : pas de question chaque seconde.
const READ_MINUTES = 0.5;
// Après un démarrage, un appareil coupé avec l'API a une minute pour revenir, comme une carte.
const WAIT_MINUTES = 1;

// Ce qui peut clocher. minutes : l'attente avant de prévenir ; une coupure de réseau, ou une brosse dégagée aussitôt, ne préviennent personne.
const FAULTS = {
    silent: { minutes: 10, label: 'ne répond plus', over: 'répond à nouveau' },
    stuck: { minutes: 2, label: 'bloqué', over: 'débloqué' },
};
// read() rend { isOnline, isStuck, problem } sans jamais lever d'erreur. lost : ce que le journal dit d'un silence.
const DEVICES = [
    {
        id: 'serrure', kind: 'lock', name: 'Serrure', lost: "La porte ne peut être ni verrouillée ni ouverte depuis l'application",
        read: async () => ({ isOnline: (await Porte.look()).isOnline, isStuck: false }),
    },
    {
        id: 'robot', kind: 'robot', name: 'Robot aspirateur', lost: 'Aucune nouvelle du robot',
        read: async () => {
            const { isOnline, status, problem } = await Robot.get();
            return { isOnline, isStuck: status === 'error', problem };
        },
    },
];

const faultSchema = new mongoose.Schema({ since: Date, detail: String, isAlert: Boolean }, { _id: false });
const Watch = mongoose.model('appareils', new mongoose.Schema({
    _id: String,
    faults: Object.fromEntries(Object.keys(FAULTS).map((fault) => [fault, faultSchema])),
}, { versionKey: false }));

// id → { device, faults: Map(fault → { since, detail, isAlert }), heardAt (la dernière réponse), isOnline, isDirty }. isAlert : annoncé, et pas encore fini.
const watched = new Map();
let minuteMs = 60_000;
let loadedAt = 0;
let readAt = 0;
let reading = null;
let flushing = null;
let retryAt = 0;

function reset(saved = []) {
    for (const device of DEVICES) {
        const faults = saved.find(({ _id }) => _id === device.id)?.faults ?? {};
        watched.set(device.id, {
            device, heardAt: Date.now(), isOnline: true, isDirty: false,
            faults: new Map(Object.keys(FAULTS).filter((fault) => faults[fault]).map((fault) => {
                const { since, detail = null, isAlert } = faults[fault];
                return [fault, { since: since.getTime(), detail, isAlert }];
            })),
        });
    }
    readAt = 0;
}
reset();

exports.load = async function () {
    reset(await Watch.find().lean());
    loadedAt = Date.now();
};

// La démo passe une minute en une seconde, comme pour les autres alertes.
exports.use = ({ minuteMs: ms }) => { minuteMs = ms; };

function begin(watch, fault, since, detail) {
    const known = watch.faults.get(fault);
    if (known && known.detail === detail) return;
    watch.faults.set(fault, { since: known?.since ?? since, detail, isAlert: known?.isAlert ?? false });
    watch.isDirty = true;
}
function end(watch, fault) {
    const known = watch.faults.get(fault);
    if (!known) return;
    watch.faults.delete(fault);
    watch.isDirty = true;
    if (known.isAlert) Journal.note({ text: `${watch.device.name} : ${FAULTS[fault].over}` });
}
function warn(watch, fault) {
    const known = watch.faults.get(fault);
    const now = Date.now();
    if (!known || known.isAlert || now - known.since < FAULTS[fault].minutes * minuteMs) return;
    if (fault === 'silent' && now - loadedAt < WAIT_MINUTES * minuteMs) return;
    known.isAlert = true;
    watch.isDirty = true;
    const { name, lost } = watch.device;
    Journal.note({ text: `${name} : ${FAULTS[fault].label}`, problem: fault === 'silent' ? lost : known.detail && known.detail[0].toUpperCase() + known.detail.slice(1) });
}

async function check(watch) {
    const { isOnline, isStuck, problem } = await watch.device.read();
    watch.isOnline = isOnline;
    if (!isOnline) {
        // Bloqué ou pas, on ne sait plus : ce qui était su reste, et reprend ou finit au retour.
        begin(watch, 'silent', watch.heardAt, null);
        return warn(watch, 'silent');
    }
    watch.heardAt = Date.now();
    end(watch, 'silent');
    if (!isStuck) return end(watch, 'stuck');
    begin(watch, 'stuck', Date.now(), problem || null);
    return warn(watch, 'stuck');
}

// Une seule lecture à la fois : un appareil muet fait attendre plusieurs secondes.
const readAll = () => reading ??= (async () => {
    readAt = Date.now();
    await Promise.all([...watched.values()].map(check));
})().finally(() => { reading = null; });

// Appelé chaque seconde par server.js ; n'interroge les appareils que toutes les trente.
exports.run = async function () {
    if (reading || Date.now() - readAt < READ_MINUTES * minuteMs) return;
    await readAll();
    await exports.flush();
};

async function write() {
    if (Date.now() < retryAt || mongoose.connection.readyState !== mongoose.ConnectionStates.connected) return;
    for (const watch of [...watched.values()].filter(({ isDirty }) => isDirty)) {
        watch.isDirty = false;
        try {
            await Watch.updateOne({ _id: watch.device.id }, { $set: { faults: Object.fromEntries(watch.faults) } }, { upsert: true });
        } catch (err) {
            watch.isDirty = true;
            retryAt = Date.now() + RETRY_MS;
            console.error('Alertes des appareils pas encore enregistrées :', err.message);
            return;
        }
    }
}

// Met en base ce qui a changé. Ne lève jamais d'erreur.
exports.flush = () => flushing ??= write().finally(() => { flushing = null; });

// Une au plus par appareil : muet, il n'est plus dit bloqué, quelqu'un a pu le dégager.
const alertOf = ({ faults }) => Object.keys(FAULTS).find((fault) => faults.get(fault)?.isAlert);

// Les alertes en cours, sous la même forme que celles des cartes et des capteurs, avec le nom de l'appareil en plus.
exports.findAll = () => [...watched.values()].filter(alertOf).map((watch) => {
    const fault = alertOf(watch);
    const { since, detail } = watch.faults.get(fault);
    const { id, kind, name } = watch.device;
    return { card: null, id, room: null, kind, name, label: FAULTS[fault].label, detail, since: new Date(since).toISOString(), canForget: false };
});

// Interroge les appareils à l'instant, et rend ce qui cloche depuis trop peu de temps pour prévenir : dire « tout va bien » l'oublierait.
exports.look = async function () {
    await readAll();
    const fresh = [...watched.values()].filter((watch) => !alertOf(watch));
    return {
        quiet: fresh.filter(({ isOnline }) => !isOnline).map(({ device }) => device.name),
        stuck: fresh.filter(({ isOnline, faults }) => isOnline && faults.has('stuck')).map(({ device, faults }) => ({ name: device.name, detail: faults.get('stuck').detail })),
    };
};

// Un seul appareil, interrogé à l'instant : { isOnline, silent, stuck }, silent et stuck à null ou { since, detail, isAlert }. Muet, stuck date du dernier contact.
exports.lookAt = async function (id) {
    await readAll();
    const { isOnline, faults } = watched.get(id);
    const tell = (fault) => {
        const known = faults.get(fault);
        return known ? { ...known, since: new Date(known.since).toISOString() } : null;
    };
    return { isOnline, silent: tell('silent'), stuck: tell('stuck') };
};

exports.init = () => Watch.init();
exports.clear = async function () {
    await reading;
    await flushing;
    minuteMs = 60_000;
    loadedAt = 0;
    retryAt = 0;
    reset();
    await Watch.deleteMany({});
};
