const fail = require('../helpers/fail');

// Les lampes, telles que les cartes les annoncent (voir PROTOCOLE-CARTE.md). Rien en base : la carte fait foi, et elle
// redonne tout à sa prochaine synchronisation, une seconde après un redémarrage de l'API.
const NEXT_SYNC_MS = 1000;
// Sans nouvelles depuis ce délai, la carte est hors ligne.
const OFFLINE_AFTER_MS = 5000;
// Un ordre jamais confirmé est oublié : une lampe ne doit pas s'allumer seule au retour d'une carte, des heures après.
const ORDER_LIFETIME_MS = 5000;
// Après un démarrage de l'API, le temps que toutes les cartes se soient annoncées : elles réessaient toutes les 5 s.
exports.WAIT_CARDS_MS = 7000;
const MAX_CARDS = 32;
const MAX_LAMPS = 16;
const ID = /^[a-z0-9-]{1,32}$/;

// Ce qui se règle sur une lampe. Toutes ont isActive ; une lampe a les autres réglages que sa carte annonce.
const SETTINGS = {
    isActive: { isValid: (value) => typeof value === 'boolean', expected: 'true ou false' },
    color: { isValid: (value) => typeof value === 'string' && /^#[0-9a-f]{6}$/.test(value), expected: '#rrggbb, en minuscules' },
    brightness: { isValid: (value) => Number.isInteger(value) && value >= 1 && value <= 100, expected: 'entier de 1 à 100' },
};
const SETTING_NAMES = Object.keys(SETTINGS);

// card id → { lastSeen, lamps: Map(lamp id → { name, room, state: { isActive, color?, brightness? }, orders }) }
// orders : réglage → { value, expiresAt }, chacun confirmé ou oublié séparément.
const cards = new Map();
// « card/id » → { count, isWished } : le numéro du dernier ordre refusé faute de carte, et s'il la voulait allumée. Un peu plus que toutes les lampes possibles, les plus anciens s'en vont.
const refusals = new Map();
const MAX_REFUSALS = 2 * MAX_CARDS * MAX_LAMPS;
let refusalCount = 0;

const isId = (value) => typeof value === 'string' && ID.test(value);
const isRoom = (value) => typeof value === 'string' && value.trim() !== '' && value.length <= 40;
const isOnline = (card) => Date.now() - card.lastSeen < OFFLINE_AFTER_MS;

// Les réglages demandés et pas encore confirmés, sinon null.
function wanted(lamp) {
    const pending = Object.entries(lamp.orders).filter(([, order]) => Date.now() < order.expiresAt);
    return pending.length > 0 ? Object.fromEntries(pending.map(([setting, { value }]) => [setting, value])) : null;
}

// Les réglages présents dans un message, vérifiés.
function readSettings(source, prefix = '') {
    const settings = {};
    for (const name of SETTING_NAMES) {
        const value = source?.[name];
        if (value === undefined) continue;
        if (!SETTINGS[name].isValid(value)) fail(400, `${prefix}${name} : ${SETTINGS[name].expected}`);
        settings[name] = value;
    }
    return settings;
}

const toLumos = (cardId, card, lampId, lamp) => ({
    card: cardId,
    id: lampId,
    name: lamp.name,
    room: lamp.room,
    isActive: lamp.state.isActive,
    color: lamp.state.color ?? null,
    brightness: lamp.state.brightness ?? null,
    wanted: wanted(lamp),
    isOnline: isOnline(card),
});

function checkSync({ protocol, card, lamps }) {
    if (protocol !== 1) fail(400, 'protocol : 1 attendu');
    if (!isId(card)) fail(400, 'card : 1 à 32 caractères parmi a-z, 0-9 et -');
    if (!Array.isArray(lamps) || lamps.length > MAX_LAMPS) fail(400, `lamps : liste de ${MAX_LAMPS} lampes au plus`);
    const seen = new Set();
    for (const lamp of lamps) {
        if (!isId(lamp?.id)) fail(400, 'lamps.id : 1 à 32 caractères parmi a-z, 0-9 et -');
        if (seen.has(lamp.id)) fail(400, `lamps.id : « ${lamp.id} » en double`);
        seen.add(lamp.id);
        if (typeof lamp.name !== 'string' || lamp.name.trim() === '' || lamp.name.length > 40) {
            fail(400, 'lamps.name : 1 à 40 caractères');
        }
        const { room = null } = lamp;
        if (room !== null && !isRoom(room)) fail(400, 'lamps.room : 1 à 40 caractères, ou rien');
        if (readSettings(lamp, 'lamps.').isActive === undefined) fail(400, 'lamps.isActive : true ou false');
    }
}

// La carte donne l'état réel de ses lampes ; rend les ordres qu'il lui reste à exécuter.
exports.sync = function (message) {
    checkSync(message);
    const known = cards.get(message.card);
    if (!known && cards.size >= MAX_CARDS) fail(409, `${MAX_CARDS} cartes au plus`);

    const orders = [];
    const lamps = new Map();
    for (const { id, name, room, ...rest } of message.lamps) {
        const state = readSettings(rest);
        // Reste à faire : ni oublié, ni exécuté, ni sur un réglage que la lampe n'a plus.
        const left = Object.entries(known?.lamps.get(id)?.orders ?? {}).filter(([setting, { value, expiresAt }]) =>
            Date.now() < expiresAt && setting in state && state[setting] !== value);
        const lamp = { name, room: room?.trim() ?? null, state, orders: Object.fromEntries(left) };
        if (left.length > 0) orders.push({ id, ...wanted(lamp) });
        lamps.set(id, lamp);
    }
    cards.set(message.card, { lastSeen: Date.now(), lamps });
    return { orders, nextSyncMs: NEXT_SYNC_MS };
};

exports.findAll = () =>
    [...cards].flatMap(([cardId, card]) => [...card.lamps].map(([id, lamp]) => toLumos(cardId, card, id, lamp)));

function noteRefusal(key, { isActive }) {
    refusals.delete(key);
    // Une couleur ou une intensité seule : quelqu'un s'en sert.
    refusals.set(key, { count: ++refusalCount, isWished: isActive !== false });
    if (refusals.size > MAX_REFUSALS) refusals.delete(refusals.keys().next().value);
}
// Change à chaque ordre refusé faute de carte : quelqu'un a voulu autre chose de cette lampe, même sans être suivi.
exports.refusalsOf = ({ card, id }) => refusals.get(`${card}/${id}`)?.count ?? 0;
// Le dernier ordre refusé la voulait-il allumée ?
exports.isWished = ({ card, id }) => refusals.get(`${card}/${id}`)?.isWished ?? false;

// Dépose un ordre que la carte prendra à sa prochaine synchronisation. Un réglage absent ne change pas.
exports.order = function (cardId, lampId, changes) {
    const settings = readSettings(changes);
    const names = Object.keys(settings);
    if (names.length === 0) fail(400, `Au moins un réglage attendu : ${SETTING_NAMES.join(', ')}`);
    const card = cards.get(cardId);
    const lamp = card?.lamps.get(lampId);
    if (!lamp || !isOnline(card)) noteRefusal(`${cardId}/${lampId}`, settings);
    if (!lamp) fail(404, 'Lampe inconnue');
    const missing = names.find((name) => !(name in lamp.state));
    if (missing) fail(400, `${missing} : cette lampe n'a pas ce réglage`);
    if (!isOnline(card)) fail(409, 'Carte hors ligne');
    // Même déjà dans cet état, l'ordre est gardé : la carte peut être en train d'en exécuter un contraire.
    const expiresAt = Date.now() + ORDER_LIFETIME_MS;
    for (const name of names) lamp.orders[name] = { value: settings[name], expiresAt };
    return toLumos(cardId, card, lampId, lamp);
};

// Plusieurs lampes d'un coup : [{ card, id, …réglages }]. Une lampe injoignable n'empêche pas les autres : elle est rendue dans `missed`.
exports.orderAll = function (orders) {
    const missed = [];
    for (const { card, id, ...settings } of orders) {
        try {
            exports.order(card, id, settings);
        } catch (err) {
            if (!err.status) throw err;
            missed.push({ card, id, message: err.message });
        }
    }
    return { ordered: orders.length - missed.length, missed };
};

// Les cartes entendues depuis le démarrage, même sans lampe.
exports.findCards = () => [...cards].map(([id, card]) => ({
    card: id, isOnline: isOnline(card), lamps: [...card.lamps].map(([lampId, { name, room }]) => ({ id: lampId, name, room })),
}));
// Une carte retirée de la maison. En ligne, elle reste : elle reviendrait à l'échange suivant.
exports.forgetCard = function (cardId) {
    if (!exports.isCardOnline(cardId)) cards.delete(cardId);
};

// Le nom d'une lampe, même si sa carte ne l'annonce plus.
exports.nameOf = ({ card, id }) => cards.get(card)?.lamps.get(id)?.name ?? `${id} (carte ${card})`;

// Les capteurs viennent des mêmes cartes.
exports.isCardOnline = (cardId) => cards.has(cardId) && isOnline(cards.get(cardId));

// Deux cartes peuvent servir la même pièce, « Salon » ou « salon ».
const roomKey = exports.roomKey = (room) => room?.trim().toLocaleLowerCase('fr');
exports.isInRoom = (lamp, room) => roomKey(lamp.room) === roomKey(room);

// Les ambiances et les règles décrivent leurs lampes avec les mêmes règles.
exports.isId = isId;
exports.isRoom = isRoom;
exports.readSettings = readSettings;

exports.clear = () => {
    cards.clear();
    refusals.clear();
};
