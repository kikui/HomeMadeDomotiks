// Les lampes, telles que les cartes les annoncent (voir PROTOCOLE-CARTE.md). Rien en base : la carte fait foi, et elle
// redonne tout à sa prochaine synchronisation, une seconde après un redémarrage de l'API.
const NEXT_SYNC_MS = 1000;
// Sans nouvelles depuis ce délai, la carte est hors ligne.
const OFFLINE_AFTER_MS = 5000;
// Un ordre jamais confirmé est oublié : une lampe ne doit pas s'allumer seule au retour d'une carte, des heures après.
const ORDER_LIFETIME_MS = 5000;
const MAX_CARDS = 32;
const MAX_LAMPS = 16;
const ID = /^[a-z0-9-]{1,32}$/;

// card id → { lastSeen, lamps: Map(lamp id → { name, isActive, order: null | { isActive, expiresAt } }) }
const cards = new Map();

function fail(status, message) {
    throw Object.assign(new Error(message), { status });
}

const isId = (value) => typeof value === 'string' && ID.test(value);
const isOnline = (card) => Date.now() - card.lastSeen < OFFLINE_AFTER_MS;

function pendingOrder(lamp) {
    if (lamp.order && Date.now() >= lamp.order.expiresAt) lamp.order = null;
    return lamp.order;
}

const toLumos = (cardId, card, lampId, lamp) => ({
    card: cardId,
    id: lampId,
    name: lamp.name,
    isActive: lamp.isActive,
    wanted: pendingOrder(lamp)?.isActive ?? null,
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
        if (typeof lamp.isActive !== 'boolean') fail(400, 'lamps.isActive : true ou false');
    }
}

// La carte donne l'état réel de ses lampes ; rend les ordres qu'il lui reste à exécuter.
exports.sync = function (message) {
    checkSync(message);
    const known = cards.get(message.card);
    if (!known && cards.size >= MAX_CARDS) fail(409, `${MAX_CARDS} cartes au plus`);

    const orders = [];
    const lamps = new Map();
    for (const { id, name, isActive } of message.lamps) {
        const before = known?.lamps.get(id);
        let order = before ? pendingOrder(before) : null;
        if (order?.isActive === isActive) order = null; // exécuté
        if (order) orders.push({ id, isActive: order.isActive });
        lamps.set(id, { name, isActive, order });
    }
    cards.set(message.card, { lastSeen: Date.now(), lamps });
    return { orders, nextSyncMs: NEXT_SYNC_MS };
};

exports.findAll = () =>
    [...cards].flatMap(([cardId, card]) => [...card.lamps].map(([id, lamp]) => toLumos(cardId, card, id, lamp)));

// Dépose un ordre que la carte prendra à sa prochaine synchronisation.
exports.order = function (cardId, lampId, isActive) {
    if (typeof isActive !== 'boolean') fail(400, 'isActive : true ou false');
    const card = cards.get(cardId);
    const lamp = card?.lamps.get(lampId);
    if (!lamp) fail(404, 'Lampe inconnue');
    if (!isOnline(card)) fail(409, 'Carte hors ligne');
    // Même déjà dans cet état, l'ordre est gardé : la carte peut être en train d'en exécuter un contraire.
    lamp.order = { isActive, expiresAt: Date.now() + ORDER_LIFETIME_MS };
    return toLumos(cardId, card, lampId, lamp);
};

exports.clear = () => cards.clear();
