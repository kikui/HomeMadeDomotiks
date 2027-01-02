// Allumer ou éteindre une lampe ou une prise dont le verbe a été mal entendu : « il sent le chevet », « à l'homme la bande », ou « il allume la bande », qui se dit vraiment.
// Elle n'est que proposée (rapprocher.js), et rien ne change avant qu'on l'ait lue et confirmée.
const fail = require('../helpers/fail');
const Lumos = require('../models/lumos.model');
const Prise = require('../models/prise.model');

const MAX_ITEMS = 512;

// Une prise dont la carte ne répond pas n'empêche pas les autres. orders : [{ card, id, isActive }].
exports.orderPlugs = function ({ orders, done }) {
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
};

const KINDS = { lamps: Lumos, plugs: Prise };
const namesOf = (kind, items) => items.map(KINDS[kind].nameOf).join(', ');

// Comme guessSwitch() le rend. Rend { done, proposal } : la question, et ce que confirm() attend.
exports.answer = function ({ isActive, meant: { type: kind, orders, targets } }) {
    const items = orders.map(({ card, id }) => ({ card, id }));
    const what = kind === 'lamps' && targets.length === 0 ? 'toutes les lampes' : namesOf(kind, items);
    return { done: `${isActive ? 'Allumer' : 'Éteindre'} ${what} ? À confirmer.`, proposal: { action: 'switch', isActive, kind, items } };
};

// proposal : comme answer() l'a rendue, mais elle revient du navigateur. Rend { done, missed }.
exports.confirm = function (proposal) {
    const { action, isActive, kind, items } = proposal ?? {};
    if (action !== 'switch' || typeof isActive !== 'boolean') fail(400, "action : 'switch', isActive : true ou false");
    if (kind !== 'lamps' && kind !== 'plugs') fail(400, "kind : 'lamps' ou 'plugs'");
    if (!Array.isArray(items) || items.length === 0 || items.length > MAX_ITEMS || !items.every((item) => Lumos.isId(item?.card) && Lumos.isId(item.id))) fail(400, `items : de 1 à ${MAX_ITEMS} { card, id }`);
    const orders = items.map(({ card, id }) => ({ card, id, isActive }));
    const done = `${isActive ? 'Allumé' : 'Éteint'} : ${namesOf(kind, items)}.`;
    if (kind === 'plugs') return exports.orderPlugs({ orders, done });
    const { ordered, missed } = Lumos.orderAll(orders);
    if (ordered === 0) fail(409, `${namesOf(kind, items)} : aucune de ces lampes n'est joignable.`);
    return { done, missed };
};
