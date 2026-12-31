// Tous les réglages de la maison en un seul objet, à garder dans un fichier et à remettre plus tard, sur la même base ou sur une neuve.
// Chaque champ enregistré est nommé ici (`fields`), exprès : ni compte, ni mot de passe, ni téléphone, ni voix, ni position de la maison, ni
// journal ne peut y entrer par mégarde. Ce qui ne vaut qu'un moment n'y est pas non plus : pauses, minuteries, jours sautés, réveils d'une seule fois.
const { isDeepStrictEqual } = require('node:util');
const fail = require('../helpers/fail');
const Absence = require('./absence.model');
const Air = require('./air.model');
const Alerte = require('./alerte.model');
const Ambiance = require('./ambiance.model');
const Horaire = require('./horaire.model');
const Journal = require('./journal.model');
const Lumos = require('./lumos.model');
const Oubli = require('./oubli.model');
const Passage = require('./passage.model');
const Porte = require('./porte.model');
const Regle = require('./regle.model');
const Reveil = require('./reveil.model');

const TYPE = 'maison-reglages';
// À augmenter si un fichier d'avant ne se comprend plus tel quel. Une partie de plus : l'accepter absente, sinon ces fichiers seraient refusés.
const VERSION = 1;

// Comme du JSON : un champ absent et un champ undefined sont pareils.
const plain = (value) => JSON.parse(JSON.stringify(value));
const isSame = (a, b) => isDeepStrictEqual(plain(a), plain(b));
const only = (source, fields) => Object.fromEntries(fields.map((field) => [field, source?.[field]]));

// Les listes. isAbout : deux éléments différents qui parlent de la même chose ; l'un remplace alors l'autre au lieu d'être supprimé puis recréé,
// et ce que la maison en retient (réveil déjà passé, prise allumée, jours sautés) reste. isNear : s'il y en a plusieurs, ceux à associer d'abord ;
// sinon un réveil qui monte pourrait prendre les réglages d'un autre de la même lampe, et repartir de zéro.
const LISTS = {
    ambiances: {
        model: Ambiance, label: 'Ambiance', fields: ['name', 'lamps', 'plugsOff', 'locksDoor'],
        isAbout: (a, b) => Ambiance.isSameName(a.name, b.name),
    },
    regles: {
        model: Regle, label: 'Règle', fields: ['sensor', 'lamp', 'room', 'brightness', 'color', 'offAfterMinutes', 'from', 'to', 'isEnabled'],
        isAbout: (a, b) => isSame([a.sensor, a.lamp, a.room], [b.sensor, b.lamp, b.room]),
        isNear: (a, b) => a.from === b.from && a.to === b.to,
    },
    air: {
        model: Air, label: 'Règle de prise', fields: ['sensor', 'plug', 'measure', 'above', 'isEnabled'],
        isAbout: (a, b) => isSame([a.sensor, a.plug, a.measure], [b.sensor, b.plug, b.measure]),
    },
    // ambiance : son nom dans le fichier, car son identifiant n'existe que dans cette base.
    horaires: {
        model: Horaire, label: 'Horaire', fields: ['action', 'ambiance', 'time', 'days', 'isEnabled'],
        isAbout: (a, b) => a.action === b.action && a.ambiance === b.ambiance,
        isNear: (a, b) => a.time === b.time,
        // Une ambiance renommée « bonne nuit » est la même : l'horaire n'a pas changé.
        align: (item, { ambiances }) => ({ ...item, ambiance: ambiances.find(({ name }) => item.ambiance && Ambiance.isSameName(name, item.ambiance))?.name ?? item.ambiance }),
    },
    reveils: {
        model: Reveil, label: 'Réveil', fields: ['lamp', 'brightness', 'minutes', 'time', 'days', 'isEnabled'],
        isAbout: (a, b) => isSame(a.lamp, b.lamp),
        isNear: (a, b) => a.time === b.time,
    },
};
const SENSOR_FIELDS = ['card', 'id', 'room', 'minTemperature', 'maxTemperature', 'maxHumidity', 'maxDrop'];
const ABSENCE_FIELDS = ['simulates', 'cleans'];
const PARTS = [...Object.keys(LISTS), 'seuils', 'absence', 'porte'];

const keyOf = ({ card, id }) => `${card}/${id}`;
let isRestoring = false;

// Ce que la maison a en ce moment : { ambiances: [{ id, item }], … }, item tel qu'il s'écrit dans le fichier.
async function findCurrent() {
    const found = {
        ambiances: await Ambiance.findAll(), regles: Regle.findAll(), air: Air.findAll(), horaires: Horaire.findAll(),
        reveils: Reveil.findAll().filter(({ date }) => date === null),
    };
    const names = new Map(found.ambiances.map(({ id, name }) => [id, name]));
    // undefined : une ambiance qui n'existe plus.
    found.horaires = found.horaires.map((horaire) => ({ ...horaire, ambiance: horaire.action === 'ambiance' ? names.get(horaire.ambiance) : null }));
    return Object.fromEntries(Object.entries(LISTS).map(([part, { fields }]) =>
        [part, found[part].map((one) => ({ id: one.id, item: only(one, fields) }))]));
}

function toFile(current) {
    const lists = Object.fromEntries(Object.entries(current).map(([part, list]) => [part, list.map(({ item }) => item)]));
    return plain({
        type: TYPE, version: VERSION, savedAt: new Date(), ...lists,
        horaires: lists.horaires.filter(({ ambiance }) => ambiance !== undefined),
        seuils: Alerte.findSensors().map((sensor) => only(sensor, SENSOR_FIELDS)),
        absence: only(Absence.get(), ABSENCE_FIELDS),
        porte: Porte.getSettings(),
        prises: Oubli.getSettings(),
        passages: Passage.getSettings(),
    });
}

exports.save = async () => toFile(await findCurrent());

// Vérifie un élément du fichier, et dit lequel est refusé.
async function readOne(label, index, read) {
    try {
        return await read();
    } catch (err) {
        if (!err.status) throw err;
        fail(err.status, `${label} n° ${index + 1} du fichier : ${err.message}`);
    }
}

async function readList(list, max, label, read) {
    if (list.length > max) fail(400, `${label} : ${max} au plus, le fichier en a ${list.length}`);
    const items = [];
    for (const [index, source] of list.entries()) items.push(await readOne(label, index, () => read(source, items)));
    return items;
}

function readSensor(source, before) {
    const { card, id, room } = source ?? {};
    if (!Lumos.isId(card) || !Lumos.isId(id)) fail(400, 'card et id : 1 à 32 caractères parmi a-z, 0-9 et -');
    if (!Lumos.isRoom(room)) fail(400, 'room : 1 à 40 caractères');
    if (before.some((one) => keyOf(one) === keyOf(source))) fail(400, `capteur « ${keyOf(source)} » en double`);
    return { card, id, room, ...Alerte.read(source) };
}

// Tout le fichier, vérifié par les mêmes règles que chaque page. Rien n'est changé avant que tout soit bon.
async function read(file) {
    if (file?.type !== TYPE) fail(400, "Ce fichier n'est pas un fichier de réglages de la maison");
    if (!Number.isInteger(file.version) || file.version < 1) fail(400, 'Fichier de réglages abîmé : version inconnue');
    if (file.version > VERSION) fail(400, "Ce fichier vient d'une version plus récente de l'application");
    for (const part of PARTS) {
        const isList = part in LISTS || part === 'seuils';
        if (isList ? !Array.isArray(file[part]) : file[part] === null || typeof file[part] !== 'object') fail(400, `Fichier de réglages abîmé : il manque « ${part} »`);
    }
    const wanted = {};
    const readPart = async (part, check) => {
        const { model, label, fields } = LISTS[part];
        wanted[part] = await readList(file[part], model.MAX, label, async (source, before) => only(await check(only(source, fields), before), fields));
    };
    await readPart('ambiances', (source, before) => {
        const ambiance = Ambiance.read(source);
        if (before.some(({ name }) => Ambiance.isSameName(name, ambiance.name))) fail(400, `« ${ambiance.name} » en double`);
        return ambiance;
    });
    const nameIn = (name) => wanted.ambiances.find((one) => Ambiance.isSameName(one.name, name))?.name;
    await readPart('regles', Regle.read);
    await readPart('air', Air.read);
    await readPart('horaires', async (source) => {
        const horaire = await Horaire.read(source, (name) => nameIn(name) !== undefined);
        return { ...horaire, ambiance: horaire.ambiance && nameIn(horaire.ambiance) };
    });
    await readPart('reveils', Reveil.read);
    wanted.seuils = await readList(file.seuils, Alerte.MAX, 'Seuils', readSensor);
    wanted.absence = only(file.absence, ABSENCE_FIELDS);
    for (const field of ABSENCE_FIELDS) if (typeof wanted.absence[field] !== 'boolean') fail(400, `Mode absence, ${field} : true ou false`);
    wanted.porte = await Porte.readSettings(file.porte);
    // Absente des fichiers d'avant : la durée ne change pas.
    wanted.prises = file.prises === undefined ? Oubli.getSettings() : Oubli.readSettings(file.prises);
    // De même : les pièces écoutées pendant une absence.
    wanted.passages = file.passages === undefined ? Passage.getSettings() : Passage.readSettings(file.passages);
    return wanted;
}

// Ce qu'il faut faire pour passer d'une liste à l'autre. same : combien ne bougent pas.
function compare(current, wanted, isAbout, isNear = () => false) {
    const left = [...current];
    const take = (matches) => {
        const index = left.findIndex(({ item }) => matches(item));
        return index < 0 ? null : left.splice(index, 1)[0];
    };
    const others = wanted.filter((item) => !take((one) => isSame(one, item)));
    const changed = [];
    const added = [];
    const near = new Map(others.map((item) => [item, take((one) => isAbout(one, item) && isNear(one, item))]));
    for (const item of others) {
        const known = near.get(item) ?? take((one) => isAbout(one, item));
        if (known) changed.push({ id: known.id, item });
        else added.push(item);
    }
    return { same: wanted.length - others.length, changed, added, removed: left.map(({ id }) => id) };
}

async function plan(file) {
    const wanted = await read(file);
    const current = await findCurrent();
    const once = Reveil.findAll().length - current.reveils.length;
    if (wanted.reveils.length + once > Reveil.MAX) fail(409, `${Reveil.MAX} réveils au plus, avec ceux d'une seule fois : en supprimer d'abord`);
    const todo = Object.fromEntries(Object.entries(LISTS).map(([part, { isAbout, isNear, align = (item) => item }]) =>
        [part, compare(current[part].map(({ id, item }) => ({ id, item: align(item, wanted) })), wanted[part], isAbout, isNear)]));

    // Un capteur que le fichier ne connaît pas garde ses seuils : il est arrivé depuis.
    const sensors = new Map(Alerte.findSensors().map((sensor) => [keyOf(sensor), sensor]));
    const isKept = ({ room, ...sensor }) => {
        const { room: _, ...known } = sensors.get(keyOf(sensor));
        return isSame(known, sensor);
    };
    const added = wanted.seuils.filter((sensor) => !sensors.has(keyOf(sensor)));
    const changed = wanted.seuils.filter((sensor) => sensors.has(keyOf(sensor)) && !isKept(sensor));
    if (sensors.size + added.length > Alerte.MAX) fail(409, `${Alerte.MAX} capteurs au plus`);
    todo.seuils = { same: wanted.seuils.length - added.length - changed.length, changed, added, removed: [] };

    const single = (now, item) => (isSame(now, item) ? { same: 1, changed: [], added: [], removed: [] } : { same: 0, changed: [item], added: [], removed: [] });
    todo.absence = single(only(Absence.get(), ABSENCE_FIELDS), wanted.absence);
    todo.porte = single(Porte.getSettings(), wanted.porte);
    todo.prises = single(Oubli.getSettings(), wanted.prises);
    todo.passages = single(Passage.getSettings(), wanted.passages);
    return { todo, before: toFile(current) };
}

// { ambiances: { same, changed, added, removed }, … }, des nombres.
const count = (todo) => Object.fromEntries(Object.entries(todo).map(([part, { same, changed, added, removed }]) =>
    [part, { same, changed: changed.length, added: added.length, removed: removed.length }]));

exports.look = async (file) => count((await plan(file)).todo);

// Déjà supprimé par quelqu'un d'autre entre-temps : c'est ce qu'on voulait.
async function removeAll(model, ids) {
    for (const id of ids) {
        try {
            await model.remove(id, { isRestored: true });
        } catch (err) {
            if (err.status !== 404) throw err;
        }
    }
}

// Supprimer d'abord : la place est faite pour ce qui arrive.
async function apply({ model }, { changed, added }, toSource = (item) => item) {
    for (const { id, item } of changed) await model.replace(id, toSource(item), { isRestored: true });
    for (const item of added) await model.create(toSource(item));
}

async function applyAll(todo) {
    // Les horaires avant les ambiances qu'ils lancent, puis après elles.
    for (const part of ['horaires', 'ambiances', 'regles', 'air', 'reveils']) await removeAll(LISTS[part].model, todo[part].removed);
    for (const part of ['ambiances', 'regles', 'air', 'reveils']) await apply(LISTS[part], todo[part]);
    const ambiances = await Ambiance.findAll();
    const idOf = (name) => ambiances.find((one) => Ambiance.isSameName(one.name, name))?.id;
    await apply(LISTS.horaires, todo.horaires, (item) => ({ ...item, ambiance: item.ambiance && idOf(item.ambiance) }));
    for (const sensor of [...todo.seuils.changed, ...todo.seuils.added]) await Alerte.restore(sensor);
    for (const settings of todo.absence.changed) await Absence.set({ isActive: Absence.isActive(), ...settings });
    for (const settings of todo.porte.changed) await Porte.setLockAfter(settings, Absence.isActive());
    for (const settings of todo.prises.changed) await Oubli.replace(settings);
    for (const settings of todo.passages.changed) await Passage.replace(settings);
}

// Remplace tous les réglages par ceux du fichier. Rend ce qui a changé, et before : les réglages d'avant, pour y revenir.
// by : comment et par qui, pour le journal.
exports.restore = async function (file, by) {
    if (isRestoring) fail(409, 'Des réglages sont déjà en train d’être remis');
    isRestoring = true;
    try {
        const { todo, before } = await plan(file);
        const changes = count(todo);
        const text = 'Réglages remis depuis un fichier';
        try {
            await applyAll(todo);
        } catch (err) {
            // Tout était vérifié : la base s'est arrêtée, ou quelqu'un a changé la même chose au même moment. Recommencer finit le travail.
            console.error(err);
            const problem = 'Une partie seulement des réglages est remise : recommencer avec le même fichier';
            Journal.note({ ...by, text, problem });
            fail(409, problem);
        }
        if (Object.values(changes).some(({ changed, added, removed }) => changed + added + removed > 0)) Journal.note({ ...by, text });
        return { changes, before };
    } finally {
        isRestoring = false;
    }
};
