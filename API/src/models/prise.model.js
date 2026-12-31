// Les prises commandées (ventilateur, déshumidificateur), telles que les cartes les annoncent (voir PROTOCOLE-CARTE.md). À part des lampes,
// exprès : « tout allumer », une ambiance ou la présence simulée ne doivent jamais lancer un appareil (une ambiance peut en éteindre) ; à la voix, il faut le nommer (src/voix/prises.js). Rien en base, comme les lampes.
const fail = require('../helpers/fail');
const Lumos = require('./lumos.model');

const MAX_PLUGS = 16;
// Comme pour une lampe : un ordre jamais confirmé est oublié, un appareil ne démarre pas seul au retour d'une carte.
const ORDER_LIFETIME_MS = exports.ORDER_LIFETIME_MS = 5000;
// Ce qu'une prise peut porter, et les mesures qui peuvent la lancer. Jamais un chauffage : allumé sans personne, il peut mettre le feu.
// Un déshumidificateur réchauffe la pièce : une pièce trop chaude ne le lance pas.
const KINDS = exports.KINDS = {
    fan: { measures: ['temperature', 'humidity'] },
    dehumidifier: { measures: ['humidity'] },
};

// card id → Map(plug id → { name, room, kind, isActive, how, order: { value, expiresAt, how } ou null, heardAt })
// how : le dernier allumage vu, 'hand' (l'appli, le bouton) ou 'voice' ; null si elle l'était déjà quand l'API l'a découverte.
const cards = new Map();
// « card/id » → le numéro du dernier ordre d'allumer refusé faute de carte : quelqu'un la voulait en marche (rattrapage.js). Les plus anciens s'en vont.
const refusals = new Map();
const MAX_REFUSALS = 1024;
let refusalCount = 0;

const wanted = ({ order }) => (order && Date.now() < order.expiresAt ? { isActive: order.value } : null);
const toPrise = (card, id, plug) => ({
    card, id, name: plug.name, room: plug.room, kind: plug.kind, isActive: plug.isActive, wanted: wanted(plug), isOnline: Lumos.isCardOnline(card),
});

// Les prises d'un message de carte, vérifiées ; aucune si la carte n'en a pas.
exports.read = function ({ plugs = [] }) {
    if (!Array.isArray(plugs) || plugs.length > MAX_PLUGS) fail(400, `plugs : liste de ${MAX_PLUGS} prises au plus`);
    const seen = new Set();
    return plugs.map((plug) => {
        const { id, name, room = null, kind, isActive } = plug ?? {};
        if (!Lumos.isId(id)) fail(400, 'plugs.id : 1 à 32 caractères parmi a-z, 0-9 et -');
        if (seen.has(id)) fail(400, `plugs.id : « ${id} » en double`);
        seen.add(id);
        if (typeof name !== 'string' || name.trim() === '' || name.length > 40) fail(400, 'plugs.name : 1 à 40 caractères');
        if (room !== null && !Lumos.isRoom(room)) fail(400, 'plugs.room : 1 à 40 caractères, ou rien');
        if (typeof kind !== 'string' || !Object.hasOwn(KINDS, kind)) fail(400, `plugs.kind : ${Object.keys(KINDS).join(' ou ')}, jamais un chauffage`);
        if (typeof isActive !== 'boolean') fail(400, 'plugs.isActive : true ou false');
        return { id, name, room: room?.trim() ?? null, kind, isActive };
    });
};

// Note l'état réel des prises rendues par read() ; rend les ordres qu'il reste à la carte à exécuter.
exports.record = function (card, plugs) {
    const known = cards.get(card);
    const orders = [];
    const next = new Map();
    for (const { id, ...plug } of plugs) {
        const before = known?.get(id);
        const order = before?.order;
        const isLeft = order && Date.now() < order.expiresAt && order.value !== plug.isActive;
        const isStarting = before && !before.isActive && plug.isActive;
        const how = isStarting ? (order?.value ? order.how : 'hand') : before?.how ?? null;
        next.set(id, { ...plug, how, order: isLeft ? order : null, heardAt: Date.now() });
        if (isLeft) orders.push({ id, isActive: order.value });
    }
    cards.set(card, next);
    return orders;
};

exports.findAll = () => [...cards].flatMap(([card, plugs]) => [...plugs].map(([id, plug]) => toPrise(card, id, plug)));

// Son nom, même si sa carte ne l'annonce plus.
exports.nameOf = ({ card, id }) => cards.get(card)?.get(id)?.name ?? `${id} (carte ${card})`;

// Quand sa carte l'a annoncée pour la dernière fois ; 0 : jamais.
exports.heardAt = ({ card, id }) => cards.get(card)?.get(id)?.heardAt ?? 0;

exports.howOf = ({ card, id }) => cards.get(card)?.get(id)?.how ?? null;

function noteRefusal(key) {
    refusals.delete(key);
    refusals.set(key, ++refusalCount);
    if (refusals.size > MAX_REFUSALS) refusals.delete(refusals.keys().next().value);
}
exports.refusalsOf = ({ card, id }) => refusals.get(`${card}/${id}`) ?? 0;

// Dépose un ordre que la carte prendra à son prochain échange.
exports.order = function (card, id, { isActive } = {}, how = 'hand') {
    if (typeof isActive !== 'boolean') fail(400, 'isActive : true ou false');
    if (isActive && Lumos.isId(card) && Lumos.isId(id) && !(cards.get(card)?.has(id) && Lumos.isCardOnline(card))) noteRefusal(`${card}/${id}`);
    const plug = cards.get(card)?.get(id) ?? fail(404, 'Prise inconnue');
    if (!Lumos.isCardOnline(card)) fail(409, 'Carte hors ligne');
    // Même déjà dans cet état, l'ordre est gardé : la carte peut être en train d'en exécuter un contraire.
    plug.order = { value: isActive, expiresAt: Date.now() + ORDER_LIFETIME_MS, how };
    return toPrise(card, id, plug);
};

// Une carte retirée de la maison.
exports.forgetCard = (card) => cards.delete(card);
exports.clear = () => {
    cards.clear();
    refusals.clear();
};
